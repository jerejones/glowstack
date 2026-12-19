# GlowScript Implementation Plan (Spec v0.6)

This plan turns [glowscript-spec.md](glowscript-spec.md) (Draft v0.6) into concrete, verifiable work packages inside Glowstack. It gives full engineering detail for **Phases 1–4** (the core end-to-end delivery path: language frontend, Wasm compiler/runtime + stateful shows, built-in effect parity, and `timeline` + `ShowEditor` integration) and right-sized scope and extension seams for **Phases 5–7**.

---

## 0. Architecture & Package Layout

### 0.1 Dependency DAG (Zero Import Cycles)

Because `internal/effects` embeds `scripts/*.glow` in Phase 3 while declarative `compose` and `timeline` lower to `effects.Composite` and `effects.Show`, `internal/glowscript/...` **must never import `internal/effects`**. Instead:

```text
internal/color, internal/units, internal/palette, internal/config, internal/render
        ▲
        ├── internal/glowscript/syntax   (lexer, tokens, CST, LL(2) parser)
        ├── internal/glowscript/fmt      (canonical glowfmt on CST)
        ├── internal/glowscript/types    (type/unit checker, ConstExpr, HostPred, init-reads)
        ├── internal/glowscript/wasmgen  (direct Wasm 1.0 binary emitter + embedded kernels)
        ├── internal/glowscript/runtime  (wazero Effect/Closer/Resetter wrapper, ABI, palettes)
        └── internal/glowscript          (façade: Format, Parse, Check, Compile, LowerTimeline, EmitTimeline, PatchTimeline)
                ▲
                ├── internal/effects     (embeds scripts/*.glow; lowers compose → Composite, timeline → Show)
                ├── internal/app         (loads /config/scripts & /data/scripts, atomic scripts.meta.json)
                ├── internal/uiapi       (script format/check + ShowEditor code tab)
                └── cmd/glowstack        (`glowstack fmt [-w | --check]`)
```

`glowscript.Compile` returns a discriminated `Compiled` value:
- `KindEffect` → `*render.Def` backed by `runtime` (`fn pixel` or `fn frame`) + WLED binding metadata (`WLEDMeta`)
- `KindCompose` → `ComposeSpec` (ID, Name, WLED metadata, Parts with `Name`, `EffectID`, `Blend`, `Opacity`, `Params`, plus optional Phase 5 `On`/`Via`)
- `KindTimeline` → `TimelineResult` (`config.Show` + WLED metadata + CST handle)

`internal/effects` provides a small `RegisterScript` / layered script-set registration helper that resolves effective IDs across sources, preserves Glowstack's existing clean layering (**leaf effects → composites [leaves & composites only, rejecting `Def.Show` children] → shows [leaves, composites, & shows]**), topologically orders within composites and within shows, and lowers `KindCompose` via `effects.Composite` and `KindTimeline` via `effects.BuildShows`. Keeping shows out of `compose` (shows already compose via `timeline` cues) preserves Glowstack's existing `RegisterComposites` → `RegisterShows` invariant and keeps `stack.ShowCopy` pinning 100% lossless with zero `state.json` schema churn.

### 0.2 Guardrails & Repo Invariants

- **`internal/archcheck`**: register `glowscript` and all 5 subpackages (`syntax`, `fmt`, `types`, `wasmgen`, `runtime`) in `coreDomain` in `internal/archcheck/arch_test.go` as each package lands.
- **Dependencies**:
  - Phase 1 adds **zero** new Go dependencies.
  - Phase 2 adds **`github.com/tetratelabs/wazero`** (pure Go, zero cgo, zero transitive deps, compatible with `distroless/static` on `amd64`/`arm64`).
  - Phase 4 adds **zero** new npm dependencies (respects `ui/tools/deps.ts`'s enforced 4-runtime-dep allowlist, enforced `ui/tools/first-load.ts` chunk checks, and advisory 300 kB gzipped first-load target).
- **Determinism**: `internal/effects` continues to pass `TestEffectsDeterministic` (no `time.Now()`, no `math/rand`).
- **Storage**: all `/data` writes go through `internal/storage` (`TestStorageWritesThroughStore`).
- **Checks**: every Go file carries the MPL-2.0 Exhibit A header with a blank line before `package`. Phase 3 extends `scripts/check-license-headers.sh` to `.glow` files, adds a `.glow` pass/fail fixture to `TestCheckScripts` (noting `scripts/check-no-site-data.sh` already scans `.glow` via its skip-list), and verifies `glowfmt` canonical formatting of embedded scripts via a Go test (run automatically by `scripts/check.sh` without requiring a prebuilt binary).

---

## Phase 1 — Lexer, CST Parser, Type Checker & `glowfmt`

**Goal:** Parse, type-check, unit-check, and canonically format the complete v0.6 grammar with zero new dependencies. Make all four Spec §10 examples executable golden fixtures.

### 1.1 `internal/glowscript/syntax`
- **Source & spans**: normalize `\r\n` → `\n` (reject UTF-8 BOM with clear diagnostic), track byte offsets + line/column index (`Pos`, `Span`), structured `Diagnostic{Span, Message, Hint}`.
- **Lexer**:
  - Reserved keywords (exact 29-word list in §2.2), standalone `_`, `IDENT`, `FIELD_NAME` helper.
  - Trivia tokens: whitespace/newlines, `///` doc comments (not `////`), `//` line comments, `/* ... */` non-nesting block comments.
  - Numeric/quantity literals: 2-char lookahead for `0..n`, post-single-dot integer lexing (`a.0.1`), exponent-before-unit (`1e-2m`), compound `/[num]unit` with zero whitespace, reject leading `.5`, `1_`, `1__2`, `0x1m`, `10foo`, and zero divisors (`15ft/0s`).
  - Color literals: `#` scans contiguous `[A-Za-z0-9_]` (and optional `/[A-Za-z0-9_]+`) and validates exact `{3, 6, 8}` (+ `2` after `/`) hex lengths immediately.
  - String literals: `\"`, `\\`, `\n`, `\t`, `\r`; reject unescaped newlines.
- **Concrete Syntax Tree (CST) & LL(2) Parser**:
  - Lossless CST preserving exact token spans and attached leading/trailing/floating comments so both `glowfmt` and Phase 4's `ShowEditor` CST patching operate on one tree.
  - Full §3 EBNF coverage: `meta`, `wled`, `param`, `struct`, `enum`, `use`, `asset`, `area`, `mapping`, `const`, `state`, `compose`, `fn`, `timeline` (`act`, `cue`, compile-time `if`/`for`), `match`, `curve`, `RecordBlock` / `RecordVal`, `ParamPath` supporting quoted `STRING_LIT` segments (`"solid-2".color`, `"1".2.color` — first segment is `FIELD_NAME | STRING_LIT` so leading digits never lex as `FLOAT_LIT`), named args (`LL(2)` peek `FIELD_NAME ':'`), bitwise precedence above comparisons (`flags & 1 == 0`).
  - Targeted parse/lex hints (e.g. `2/s` → `"write '2 / s' with spaces for division"`).
  - Error recovery at declaration/statement boundaries (`;`, `}`) so editors and CLI report multiple diagnostics in one pass.

### 1.2 `internal/glowscript/fmt` + `glowstack fmt`
- Operates directly on the CST:
  - 2-space indent, LF, single trailing `\n`, no trailing spaces, blank-line rules (§9.2).
  - Canonical literals: lowercase hex (`#FF8000` → `#ff8000`, `#000000c0` → `#000000/c0`, `#f0a` → `#ff00aa`), stripped `.0` before units (`1.0m` → `1m`), elided `/1unit` (`15ft/1s` → `15ft/s`), float trailing-zero normalization (`0.80` → `0.8`, `1.00` → `1.0`), unquoted valid-`IDENT` cue names (quoting reserved-keyword cue names like `cue "for":` consistently so `cue for:` and `cue "for":` share one canonical form) and position-valid `ParamPath` segments (`FIELD_NAME` in segment 0; `FIELD_NAME` or `INT_LIT` in segment ≥ 1 — preserving quotes whenever unquoting would change tokenization, e.g. `"solid-2".color` and `"1".2.color`).
  - Author-intent line wrapping at 100-column soft width (single-line vs multi-line lists/records/cues with required trailing comma/semicolon when multi-line).
  - Single-pass column alignment (§9.6) applied *after* line wrapping and only when every line in the group stays ≤ 100 cols — guaranteeing single-pass fixed-point idempotence `fmt(fmt(x)) == fmt(x)`.
  - Preserves top-of-file `//` license headers separated by 1 blank line above `///` module doc comments (and works identically for headerless files such as the §10 golden fixtures under `testdata/`).
- Wire `glowstack fmt [-w | --check] [files...]` in `cmd/glowstack/main.go` (alongside existing `ctl` and `anchors` subcommands).

### 1.3 `internal/glowscript/types`
- **Separate type & value namespaces** (§2.2): `param color color = #ffa000;` and `color(r, g, b)` resolve cleanly without collision.
- **Declaration validation**:
  - Primary mode exclusivity (`fn pixel` vs `fn frame` vs `compose` vs `timeline`); reject `state`/`fn init`/`trail_*` with `fn pixel` or `meta { stateful: false; }`.
  - `param` checks: required default, no collision with `render.CommonParams`, `enum` / `struct` (`TList`) field validation (synthesizing canonical zero defaults for omitted struct field defaults), `unsigned` only on `speed`, `moves` only on `rate`/`f64`/`duration`, `reach` sibling `duration` check, `palette` `default_palette` + `colors` auto-binding.
  - Preserve authored `units.Color` representation (including `HasW` for `#808080/00` vs `#808080`) when emitting `Param.Default` raw strings.
  - `wled` checks: valid `ParamPath` resolution into declared `param`s (and `use` parts once resolved in Phase 2), curve bounds dimension-checked against target param type.
- **Physical unit algebra & `ConstExpr` evaluator** (§4.3):
  - Propagate `(L, T, A, px_pow)` through `+`, `-`, unary `-`, `*`, `/`.
  - Verify target dimension for `param` defaults, `wled` bounds, and `timeline` durations.
  - Set `render.Param.Measure = render.MeasurePhysical` whenever `{ measure: physical; }` is declared on a `length` param or `TList` struct field (matching `noise.go:37` and `burst.go:39`, so unsuffixed overrides and WLED slider writes inherit physical measure and catalog metadata stays exact).
  - Emit canonical spaced raw strings (`0m/s` → `"0 m/s"`, `2px` → `"2 px"`, `1px/8s` → `"1 px/8s"`) and validate emitted `Param.Default` / `Binding.{Min,Max}` through `render.Resolve` (or `internal/units` prior to any `render.parseLength` measure suffix).
- **Static analyses stored on typed `Program`**:
  - **Transitive `fn init` param reads**: call-graph walk from `fn init` collecting every `param` read transitively (used by Phase 2 runtime to decide when edits trigger `gs_init` vs preserving simulation state).
  - **Feature usage bitmask**: tracks whether the script uses `x/y/z`, `spill`, `trails`, `state`, `fn init`, `travel`/`way`/`travel_since`, `palette`, `libm` functions, `perlin`/`fbm`, etc. (enforces §4.5 zero-overhead guarantees).
  - **Safety rules**: forbid rebinding slice-typed `state` outside `fn init`, forbid nested slices (`[[T]]`), slice-typed struct fields, `state string`, mutating `param` slices, and calling `fn frame`-only framebuffer/pixel-array builtins (`pixel_info`, `pixel_at`, `set_pixel`, `add_pixel`, `clear`, `draw_*`, `trail_*`, `emit_trail`, `composite_trail`) transitively from `fn init`.
  - **`HostPred` & `GapsSpec` lowering**:
    - Validate `coords` and `gaps` predicates against declared `bool`/`enum` params.
    - Lower `gaps: never` → zero `render.Gaps{}`, `gaps: always` → `render.Gaps{Always: true}`, and single-param `gaps: when <bool_param>` → **`render.Gaps{When: "<bool_param>"}`** (preserving `Def.GapsRule()` returning `("setting", name)` in catalogs). Gate compound `gaps: when ...` expressions to Phase 5 (`render.Gaps{Func: ...}`).
    - Build `Def.Coords` (evaluated on defaults) and optional `Def.CoordsFor` closure when `coords:` has `when` clauses.
  - **Phase 5–7 feature gate**: explicit, clean diagnostics (`"<feature> is not yet supported in this version"`) for `CoordPixel`, `meta.fuel`/`meta.memory`, `p.u_in`/`p.in_area`, `compose` `on`/`via`, `array(..., cap:)`, `push`/`pop`/`swap_remove`/`clear_list`, `fn(...)` values, compound `gaps` predicates, `reads_below`/`below`, `draw_sphere`/`draw_box`/`draw_plane`/`draw_disc_xy`/`draw_line_3d`/`emit_trail_3d`, `asset`/`param asset`, `param string`/`draw_text`, `param effect`, `bus_*`, `run_*`, `curve(...)`, `timeline` `for`/`if`, `ctx.wall`/`ctx.audio`/`signal(...)`, and hybrid `timeline`+`fn frame`.

### Phase 1 Exit Criteria
- `go test -race ./internal/glowscript/... ./internal/archcheck/...` passes.
- All four §10 examples (`solid`, `glitter`, `bulbs`, `night-market`) live in `testdata/` as golden fixtures that parse, type-check cleanly, and satisfy `glowfmt(src) == src`.
- Property & fuzz tests verify `glowfmt(glowfmt(x)) == glowfmt(x)`, AST equivalence before/after formatting, comment preservation (both with and without MPL-2.0 file headers), and no panics on arbitrary fuzz inputs.
- `scripts/check.sh` passes.

---

## Phase 2 — Wasm Compiler, `wazero` Runtime & Stateful Show Lifecycle

**Goal:** Compile Phase 1–4 GlowScript leaf effects (`fn pixel`, stateless/stateful `fn frame`, `fn init`) to Wasm 1.0 executed by `wazero`, lower `compose` to `effects.Composite`, wire resource cleanup & `Def.Show`, and upgrade `effects.Show` for deterministic stateful cue seeking.

### 2.1 Glowstack Core Plumbing (Before Wasm Runtime)
Small, surgical changes to existing packages:
1. **`internal/render/effect.go` & `internal/render/layer.go` & `internal/render/compositor.go`**:
   - Add `Show bool` to `render.Def`.
   - Add `type Resetter interface { Reset() }` and `func CloseEffect(e Effect)` (calls `io.Closer.Close()` if implemented).
   - Add `Gen uint64` to `render.Geometry`, stamped monotonically via `atomic.Uint64` in `render.BuildGeometry`.
   - Add `GeoGen uint64` and `CatchupBudget *int` to `render.Context`:
     - `Compositor.renderEffect` sets `ctx.GeoGen = g.Gen` for **every** layer (whether or not `L.Def.Extra != nil`), so ordinary stateful leaves like `bulbs.glow` always receive geometry generations.
     - `strip.drawStrip` sets a constant non-zero `GeoGen = 1` for its virtual strip.
     - `effects.show.Render` derives `child.GeoGen = hash(ctx.GeoGen, uint64(k), revBit)` so toggling a cue's `reverse` or switching cues invalidates stateful cue geometry cleanly (Spec §5.2).
2. **`internal/render/wled.go` (`/00` white-channel round-trip)**:
   - In `GetWLED` for `SliderColor0..2`, resolve the authored raw color string using the exact same fallback hierarchy as `Resolve` (`internal/render/params.go:291-432`, treating present-but-`nil` raw map values identically to unset keys): look up `pp` in `v.raw` first; if the top-level param is unset/`nil` in `v.raw`, descend into `map[string]any{pp.top.Name: pp.top.Default}`; for `TList` elements where the element exists in `v.raw` but omits (or has `nil` for) the target field (e.g. `bands.0.color`), fall back to the struct field's `pp.leaf.Default` (matching `Resolve(p.Fields, m, env)` rather than the top-level list default). Parse that raw string with `units.ParseColor` and set `authored.HasW = true` on `c.Authored()` when `rawColor.HasW && c.W == 0`. Add unit tests covering standalone `#808080/00`, unset `colors.0` default, and a partial `TList` element whose struct field default and top-level list default disagree on `HasW`.
3. **Replace `d.Extra != nil` show checks with `d.Show`**:
   - Set `Show: true` in `internal/effects/show.go:81`.
   - Update all 10 show-classification sites: `internal/api/catalog.go:78`, `internal/uiapi/describe/describe.go:137`, `internal/uiapi/gaps_test.go:65`, `internal/uiapi/site/site.go:95`, `internal/uiapi/thumbs.go:41,75,127`, `internal/uiapi/travel.go:359`, `internal/describe/describe.go:69,276,319`.
   - Keep `internal/strip/strip.go:144` as `if def.Show || def.Extra != nil` so virtual strip sprites still reject site-dependent effects.
   - Keep `internal/engine/engine.go:418,456` and `internal/render/compositor.go:282` checking `def.Extra != nil` (they solve extra mappings/areas).
4. **Merge child `Def.Extra` in `internal/effects/composite.go`**:
   - In `Composite(...)`, reject `p.Effect.Show` parts with an error (shows nest inside shows via `timeline`, never inside `compose`), and when any non-show part has `p.Effect.Extra != nil` (Phase 5 leaf effects), allocate `d.Extra` and merge deduplicated `Mappings` and `Areas` (matching `show.go:172-184`). Leave `d.Extra == nil` when no part uses `Extra` (so ordinary composites like `glitter` incur zero overhead).
5. **Explicit `io.Closer` & `render.Resetter` lifecycle across all instantiation sites**:
   - `internal/engine/engine.go`:
     - Have `build` return `reused bool` (based on `prev != nil && prev.layer != nil && prev.layer.Def == def` — **never** comparing `render.Effect` interfaces with `!=`, which panics on uncomparable `render.Func`!).
     - Stamp a monotonic `Gen() uint64` counter on `render.Registry` (bumped under the registry's write lock on `Register`, `Replace`, `Remove`, and `Sync` whenever definitions change) and key `Engine.copies` on `(c.Version, registryGen)` so hot-replacing a leaf or composite (individually or via batch `Sync`) invalidates cached pinned-show builds for newly created layers (while already-built layers intentionally keep `prev.layer.Def` in memory per Spec §11.1).
     - In `ResolveWith`, call `render.CloseEffect(prev.layer.Effect)` on cache eviction, on `build` error replacing a prior layer, and whenever `!reused` with a prior layer.
     - Add `Engine.Close()` strictly scoped to closing/clearing `e.cache` (never mutating `e.copies`/`e.inline`/`e.places` or shared fields so a concurrent `ReanchorFrom(old.Engine, ...)` in `reload.go:307` stays race-free).
     - Add tests covering: parameter edit on `render.Func` (`Solid`) without panic, replacement/eviction of a close-counting effect, pinned-show `e.copies` refresh after leaf `Registry.Replace` and `Registry.Sync`, and asserting `Check`/`Inspect`/`Reanchor`/`Travels` (`full=false`) never call `Def.New()`.
   - `internal/effects/composite.go` & `internal/effects/show.go`:
     - Implement `Close() error` and `Reset()` forwarding to every child `fx[k]`.
   - `internal/strip/strip.go:283`: `defer render.CloseEffect(eff)` in `drawStrip`.
   - `internal/uiapi/tryfeed.go`: close old `d.eng` when `d.gen != v.Gen`, and `defer` close `d.eng` on `tryDraw.run` exit. (Private-builder engines in `privCurrent` only call `Check`/`Inspect` and never resolve effects, so they hold no effect instances.)
   - `internal/app/app.go`:
     - Because only the frame loop calls `ResolveWith` on `a.Engine` (`internal/app/sent.go:24`), track `frameEng *engine.Engine` owned exclusively by the frame-loop goroutine. When `RenderFrame` observes `eng != a.frameEng`, close the previous `a.frameEng` and update `a.frameEng = eng`. In `App.Close()` (called after the frame loop exits), close `a.frameEng`.
6. **Stateful Cue Lifecycle in `effects.Show` (Spec §8.3)**:
   - Allocate per-cue tracking (`active bool`, `lastLap uint64`, `lastT float64`), a `quota []int` slice, a `catchupCursor int` rotating cursor, and a fallback `budget int` field on `effects.show` only when `d.Stateful` is true (zero cost for stateless shows).
   - **Single layer-level budget (`const maxCatchupSteps = 160`):** `Compositor.renderEffect` initializes `c.catchupBudget = maxCatchupSteps` and sets `ctx.CatchupBudget = &c.catchupBudget` once per layer frame (so even custom Go code composing multiple stateful shows shares one 160-step layer budget); `effects.show.Render` falls back to its own `s.budget = maxCatchupSteps` only when called directly in tests with `ctx.CatchupBudget == nil`.
   - Exact per-cue rules:
     - Inactive (`op <= 0`): set `active = false`.
     - Active (`op > 0`, `childT = t - tm.at`):
       - Reset via `render.Resetter` **only** when `!active`, `child.Lap != lastLap`, or `childT < lastT - 1e-4`.
       - Clamp tiny `[-1e-4, 0)` float jitter to `childDt = 0` without reset.
       - Before running cues, identify active stateful cues needing catch-up — either a stateful leaf/composite with `childDt > 0`, OR a nested `effects.show` child with `childDt > 0 || pendingCatchup()` (checked via a tiny unexported `pendingCatchup() bool` method on `*show`). Distribute `*budget` across those cues into `s.quota` starting from `s.catchupCursor` (rotating `s.catchupCursor` past the last funded cue whenever runnable cues outnumber available steps, so even >160 simultaneous stateful cues all make steady progress across frames without starving, while preserving bottom-first blend order!).
       - Pass each stateful cue its slice of budget via a local `cueBudget := s.quota[k]` (`child.CatchupBudget = &cueBudget`), then roll unused steps forward to subsequent cues / back to `*budget` so total steps across the whole tree stay strictly `<= 160`.
       - **Nested `effects.show` cues do NOT sub-step or spend a step on container dispatch**: because a show is a clock/dispatcher rather than a leaf simulation, call a nested `*show` **once** directly at `child.T = child.LayerT = childT` with `child.CatchupBudget = &cueBudget` (calling `Reset()` first on re-entry/lap/backward seek) and record `lastT = childT`. The nested show passes all of `cueBudget` straight to its own stateful leaf cues — so even with 160 active cues and a 1-step quota, a nested leaf advances on every funded turn without container overhead!
       - **Leaf/composite stateful cues**:
         - **Always render at least once**: if `childDt == 0` OR `cueBudget == 0`, render once with `child.Dt = 0` at `child.T = child.LayerT = simT` (so a budgeted-out cue still presents its last simulated state and never disappears!).
         - When `childDt > 0` and `cueBudget > 0`: advance `simT` from `startT` (`0` after reset, else `lastT`; clamped to `max(startT, childT - 10.0)`) toward `childT` in sub-steps `<= 0.025s`, decrementing `cueBudget`, and save `lastT = simT` (the actual cursor reached so catch-up finishes smoothly on subsequent frames even while paused).
   - `show.Reset()` clears `active`/`lastLap`/`lastT`/`catchupCursor` before forwarding `Reset()` to children.
   - Unit tests: pause (`dt == 0`), forward play, backward seek, loop wrap, cue re-entry, >10 s warmup clamp, two simultaneous stateful cues (one nested higher-rate show) across a large seek + pause asserting the **inner leaf** reaches its target and both stay visible, 160+ simultaneous stateful cues including a nested show during continuous playback asserting rotating progress of the nested leaf under the 160-step cap, single layer-level budget cap, plus `TestEffectsDeterministic`.

### 2.2 `internal/glowscript/wasmgen`
Direct pure-Go Wasm 1.0 binary encoder (no external toolchain, single-pass typed-AST emitter with structured locals, block stack, and dead-code-eliminated stdlib kernels):
- **Minimal binary writer**: LEB128 varints, IEEE 754 `f32`/`f64`, Wasm sections (Type, Import, Function, Memory, Global, Export, Code, Data).
- **Type lowering**:
  - Scalars/handles: `i32`, `i64`, `u64`, `f32`, `f64`, `bool` (`i32`), `enum` (`i32`), `palette` (`i32`), slice handle (`i32` ptr to `{len: i32, cap: i32, data...}`).
  - Value aggregates (`color` = 5×`f32` / 20 B, `vec2` = 16 B, `vec3` = 24 B, `length` = `{meters: f64, physical: i32}` / 16 B aligned, user `struct`, fixed `[T; N]`): lowered via shadow-stack slots or multi-local scalars (keeping `color` and `length` in Wasm locals where possible for fast register allocation in `wazero`).
- **Linear Memory Layout & Growth Protocol (§7.2)**:
  - **Fixed-offset `Static` staging (prevents `gs_init` overlap):** place `FrameHeader` (~208 B), `Strip` (40 B), AND the compile-time-sized `travels` (`16 * num_moving` B) and `ways` (`24 * num_moving` B) tables at **fixed offsets in `Static`** (before `Params` and `Persist`), and populate `FrameHeader` + `travels`/`ways` before calling `gs_init` as well as `gs_render`. Thus `fn init` can legally read `ctx`, `strip`, `travel(...)`, and `way(...)` while growing the persistent arena across Wasm page boundaries without ever overwriting its inputs.
  - **Region order:**
    - Stateless: `[Static (FrameHeader + fixed travels/ways tables) | Params | Frame I/O arrays | Scratch]`
    - Stateful: `[Static (FrameHeader + Strip + fixed travels/ways tables + State slots) | Params slab (64 KiB initial; rare overflow advances params_end & triggers gs_init) | Persistent arena (grows during gs_init, frozen at __persist_end) | Frame I/O arrays (placed at align8(__persist_end) after gs_init) | Scratch arena]`
  - Exported offset globals (`__frame_hdr_base`, `__strip_base`, `__travels_base`, `__ways_base`, `__params_base`, `__persist_end`, `__io_base`, `__mem_cap`) and exported functions `gs_ensure_mem(bytes: i32) -> i32`, `gs_set_params(params_ptr: i32) -> i32`, `gs_init(frame_ptr: i32, strip_ptr: i32) -> i32`, `gs_render(frame_ptr: i32, n: i32) -> i32`.
  - After `gs_init` returns `0`, the host reads `__persist_end`, computes `io_base = align8(__persist_end)`, calls `gs_ensure_mem(io_base + io_bytes)`, and writes variable-length per-pixel arrays (`u`, `u_order`, `x/y/z`, `out`, `trail`, etc.) there before calling `gs_render`.
- **Safety instrumentation (§4.4)**:
  - Trap-free integer div/rem (`rhs == 0` → `0`, signed `INT_MIN / -1` → `INT_MIN`, `INT_MIN % -1` → `0`).
  - Float `%` lowered to exact IEEE FDLIBM `fmod` in embedded pure-Wasm libm (with explicit `y == 0.0` → `0.0` guard, preserving exact remainder on large finite inputs like `1e20 % 3 == 1`).
  - Float → int casts emit Wasm non-trapping `trunc_sat` (`0xFC` opcodes).
  - Bounds-checked indexing (OOB read → zero, OOB write → no-op), 64-bit overflow-safe `array(count, init)` allocator, `cap > 0` guard on mutating slice ops, inclusive `lo..=hi` loop guard against `INT_MAX` wrap, collection loop `len` snapshot.
  - Compiler-injected `__fuel: i32` global reset to **5,000,000** at the start of every `gs_init` and `gs_render` call, decremented at every loop back-edge (including generated `fn pixel` loop and embedded stdlib inner loops) and function entry, plus `__depth: i32` recursion cap (32). Exhaustion unwinds cleanly returning `FUEL_EXHAUSTED` (`1`).
  - Scratch arena reset at the end of every `gs_render` call AND after each pixel iteration inside the compiler-generated `fn pixel` loop.
  - Output color `NaN`/`Inf` sanitization to `0.0` before return.
- **Dead-code-eliminated embedded pure-Wasm kernels (§6)**:
  - Emit only reachable helpers: `sin`, `cos`, `tan`, `atan2`, `sqrt` (native Wasm), `cbrt`, `pow`, `exp`, `log`, `hypot`, `hash`, `unit`, `perlin`, `fbm`, `hsv`, `perceived`, `covered`, `wrap`, `mod_i`, `smoothstep`, `ease_in_out_cubic`, `bell`, `pal.at`, `blend_color`, `shuffled_bags`, `draw_crisp`, `draw_smooth`, `trail_decay`, `emit_trail`, `composite_trail`.
  - **1D drawing complexity & trail semantics (`draw_crisp`, `draw_smooth`, `emit_trail`, `trail_decay`, `composite_trail`)**: `effects.Show`'s `gatherCue` emits **descending** `u` for reversed cues and **unsorted** `u` for remapped (`via`) cues, AND stateless layers under partial-pixel culling receive changing visible subsets while `GeoGen` stays constant. For scripts that use 1D drawing (zero cost for all other scripts), treat the wrapper's cached `u_order []int32` permutation as a hint validated in one `O(n)` pass while reading `ctx.U` (computing `min_stretch` over **effective** per-pixel stretch — substituting `1.0` for any pixel with `stretch <= 0` or when `ctx.Stretch == nil`, matching `Length.InU` — and `max_footprint` in the same pass):
    - If `len(ctx.U) <= 1` or `ctx.U` is already ascending → `FrameHeader.u_order_ptr = 0` (zero extra copy or indirection).
    - Else if `len(u_order) == len(ctx.U)` and `ctx.U[u_order[k]] <= ctx.U[u_order[k+1]]` for all `k` (note `u_order` is always a valid permutation of `0..n-1`) → reuse `u_order` with zero sorting.
    - Else rebuild `u_order` (`O(n)` reverse if descending with ties, else `O(n log n)` argsort) and upload it at `FrameHeader.u_order_ptr`.
    `draw_crisp`, `draw_smooth`, and `emit_trail` ALWAYS binary-search `[center - half_bound, center + half_bound]` (`half_bound = (width.physical ? width.meters / min_stretch : width.meters) * 0.5 + max_footprint`) directly on `u` (when `u_order_ptr == 0`) or via `idx = u_order[k]` (when `u_order_ptr != 0`), evaluating each candidate pixel with its exact `width.in_u(p.stretch)` and writing to its original output slot `idx` — guaranteeing **`O(log n + span)`** on normal, reversed, remapped, and partially-culled stateless layers alike (~30k touches/frame on 22k-pixel `bulbs.glow`, well inside the 5M fuel budget and <1 ms!).
    - Carry `bulbStationaryLit`'s sub-pixel tie-breaker (`center + 0.00314159 * pixStep`, `bulbs.go:881`) in `draw_crisp` so `"2 px physical"` on `float32` lattices lights strictly 2 LEDs.
    - `trail_decay` decays premultiplied `RGBWA` toward `0` (flushing `< 1e-4` to transparent) and `composite_trail` un-premultiplies, preventing `A = 1` black scars under `overlay: true`.
    - Compute `Strip.{u_min, u_max}` via `min/max(ctx.U)` (never `ctx.U[0]`/`ctx.U[n-1]`, which are inverted/unsorted on reversed/`via` cues).
  - **Libm accuracy**: standard Cephes/FDLIBM-style `f64` range-reduced polynomial kernels in pure Wasm, unit-tested against Go `math.*` across edge cases (negatives, large Unix-epoch inputs, `0`, `Inf`/`NaN`).
- **Zero-host-call fast paths**:
  - `travel(param, ctx.t, ctx.layer_t)` and `travel(param, ctx.layer_t, ctx.layer_t)` read directly from `FrameHeader.travels_ptr` (`[num_moving]{at_t, at_age}` — 0 host calls).
  - `way(param)` reads directly from `FrameHeader.ways_ptr` (`[num_moving]{dir, weight, anchored, _pad}` — 0 host calls).
  - Host imports limited strictly to cold paths: `gs.travel`, `gs.travel_since`, `gs.diag_warn`.

### 2.3 `internal/glowscript/runtime`
- **Shared runtime, lazy compilation & safe `CompiledModule` lifetime**:
  - One shared `wazero` compiler runtime + `wazero.NewCompilationCache()`.
  - Syntax, typecheck, and Wasm byte generation run eagerly at compile/registration time (failing fast on errors), while `wazero.CompileModule` runs lazily on first `Def.New()` so test suites that call `effects.Register` without rendering every effect stay fast under `-race`.
  - Wrap each module in a mutex-guarded `moduleHandle{mu, wasmBytes, mod, refs}`: `Def` owns an initial ref released via `runtime.AddCleanup(def, ...)` and each live `Effect` holds a ref (`New()` acquires/increments, `Close()` decrements; closing `mod` and setting `mod = nil` when `refs == 0`). If `Def.New()` runs concurrently with `AddCleanup` after a `Registry.Replace`, acquiring the mutex simply recompiles lazily from `wasmBytes` (hitting `CompilationCache`) when `mod == nil` — completely eliminating any stack-liveness cleanup race!
- **Wasm `Effect` wrapper** implementing `render.Effect`, `io.Closer`, and `render.Resetter`:
  - Keys geometry on `(ctx.GeoGen, ctx.Seed)` when `ctx.GeoGen != 0`, falling back to `(len(Pixels), Count, Pitch, u_min, u_max, firstPx, lastPx, ctx.Seed)` only when `ctx.GeoGen == 0`.
  - Tracks `lastParams *render.Values`, `lastInitVals` (snapshot of params transitively read by `fn init`), `needsReinit`, and `initFailed`.
  - Runs `gs_set_params` before `gs_init` whenever both are dirty; recomputes `io_base` from `__persist_end` and calls `gs_ensure_mem` after `gs_init`.
  - Manages one `palette.Cache` per `param palette` (bound to `default_palette` and backing `colors`/`color` param); re-uploads stop table whenever `cache.Resolve` returns a new `*palette.Palette` (handling `"* Random Cycle"` seamlessly).
  - Copies only pixel arrays declared/used by the script; bulk-copies `out` (`[n]color`, 20 B/px) back into Go's `out []color.Color`.
  - On `FUEL_EXHAUSTED` or residual Wasm trap: renders transparent for that frame, logs a rate-limited warning, sets `needsReinit = true` (or latches `initFailed` if `gs_init` failed, until inputs or `Reset()` change).
- **WLED binding resolution & atomic batch publication** (used consistently at startup, reload, and `Replace`):
  - Three-pass FX assignment across a batch before publishing atomically via a small `Registry.Sync(defs []*Def)` helper (preserving `Def.Internal` / externally registered non-batch effects such as `internal/calibrate`, validating final batch uniqueness, and bumping `Registry.Gen()` under the registry lock before swapping `r.defs`/`r.byID`, so swapping explicit IDs like `A:240, B:241 → A:241, B:240` on reload never hits a transient collision and pinned-show caches invalidate cleanly!):
    - Pass 1: reserve all explicit numeric `wled { fx: N; }` IDs across the batch.
    - Pass 2: for existing `fx: auto` (or default `timeline`) scripts whose `old.WLED.FX` is NOT in Pass 1's reserved set, retain and reserve `old.WLED.FX` first so newcomer registration order never displaces an unchanged effect.
    - Pass 3: allocate remaining `fx: auto` newcomers and displaced scripts from free custom FX slots `240..255`.
  - Leaf effect without `wled { ... }` → `Def.WLED = nil`; explicit `wled { fx: N; ... }` keeps exact FX `N`, optional `name`, and exact authored `Bindings`; `fx: auto` preserves authored `Bindings` when present and falls back to `autoBindings(def)` only when 0 explicit bindings were authored.

### Phase 2 Exit Criteria
- `solid.glow` and `bulbs.glow` (from Spec §10) compile and render through `wazero` end-to-end; `glitter.glow` lowers through `effects.Composite` (zero Wasm) and renders cleanly via `render.Registry` with mixed Go/Wasm children.
- Safety & ABI tests verify: infinite loop trips `FUEL_EXHAUSTED` and recovers cleanly on next frame; deep recursion trips depth cap; OOB indexing and division by zero never trap; `gs_init` allocating across a 64 KiB Wasm page boundary still reads `strip`, `travel(...)`, and `way(...)` cleanly and places `Frame I/O` after `__persist_end`; 16 MiB cap enforced; 5M fuel counter resets per call; per-pixel scratch rewinds across 22k pixels; `init` OOM/fuel-exhaust latches `initFailed`; `Close()` releases instances with zero leaks; `CompiledModule` remains valid when a replaced `Def` with 0 live instances calls `New()`.
- `effects.Show` stateful cue lifecycle tests pass with `-race` (including two simultaneous stateful cues + nested show seek/pause convergence, >160 simultaneous stateful cues rotating without starvation, and single layer-level 160-step cap).
- Phase 2 benchmarks & 1D drawing tests on available fixtures (22k pixels): `solid.glow`, a synthetic `perlin`/math shader fixture, `bulbs.glow` (using the existing 22k-pixel geometry from `internal/effects/bulbs_test.go`, tested in normal, **reversed cue**, and **remapped `via` cue** orders — asserting completed, visibly lit frames well within the 5M fuel budget and ≤ 1.5× native Go / well inside 25 ms), plus a **stateless `draw_crisp` layer under a changing partially-covering opaque layer** verifying `u_order` never goes stale across culled pixel subsets.
- `scripts/check.sh` passes.

---

## Phase 3 — Conformance Port of All 10 Built-in Effects + `glitter`

**Goal:** Port all 10 built-in leaf effects plus `glitter` to embedded `.glow` scripts under `internal/effects/scripts/*.glow` with full behavioral, WLED, and performance conformance, and retire the duplicate Go production implementations into a test-only differential oracle.

### 3.1 Tooling & Guardrails First
- Extend `scripts/check-license-headers.sh` to include `\.glow$` in `SOURCE_EXT` AND enforce the post-MPL blank-line check on `.glow` files (alongside `.go`, preventing `///` doc comments from attaching to the license header).
- Add `.glow` pass/fail fixtures to `internal/archcheck/arch_test.go`'s `TestCheckScripts` for both `check-license-headers.sh` and `check-no-site-data.sh` (which already scans `.glow` files via its skip-list).
- Add a Go test (`internal/effects/scripts_fmt_test.go`) asserting every embedded `internal/effects/scripts/*.glow` passes `glowfmt(src) == src` (runs automatically in `scripts/check.sh` without needing a prebuilt binary).
- Preserve exact `effects.Register` order (`effects.go:35`), `Default`, `Doc`, and `Measure` metadata (or explicitly update `ui/src/kit/testdata/catalog.json` via `GLOWSTACK_UPDATE_CATALOG=1` for any intentional `bulbs.glow` doc/measure changes) so `TestCatalogFixtureIsCurrent` stays green.

### 3.2 Effect Port Order & Oracle Transition
Port effects in order of increasing complexity, switching `effects.Register` to load the embedded `scripts/*.glow` bundle once all 11 pass, and moving the 9 stateless Go leaf implementations + `Glitter()` into `internal/effects/ref_test.go` as a permanent test-only differential regression oracle (zero dead production code carried into Phase 4/5):

1. **`solid.glow`**: baseline stateless `fn pixel`, WLED fx 0, `gaps: never`.
2. **`breathe.glow`**: `moves: true` on `duration`, uses `way(period).anchored` to match Go's `v.Anchored("period")` exact phase behavior, WLED fx 2.
3. **`gradient.glow`**: `palette` with `default_palette: "rainbow"`, `colors: colors`, physical vs flow `span`, WLED fx 65.
4. **`noise.glow`**: conditional `coords: u when space == .u, xy when space == .xy;`, `perlin`, `evolve` (`moves: true`), `default_palette: "party"`, WLED fx 107.
5. **`sparkle.glow`**: `gaps: always;`, Poisson inverse-CDF loop, `p.id`/`p.dl`, `default_palette: "color-1"`, `colors: color`, WLED fx 20.
6. **`chase.glow`**: `gaps: when overlay;`, `way(speed)`, `p.spill`, `covered(...)`, multi-color footprint averaging, WLED fx 28.
7. **`bands.glow`**: `param [Band] bands` (`TList`), hard/soft/smooth averaging, WLED fx 83 (`bands.0.width`, `bands.1.width`, `bands.0.color`, `bands.1.color`).
8. **`burst.glow`**: stateless `fn frame(ctx: Frame)` hoisting up to 64 shells via `travel_since(speed, t0)` + `cbrt`, `gaps: always;`, `Def.WLED == nil`.
9. **`spatial-field.glow`**: `coords: xy;`, `travel(speed, ctx.layer_t, ctx.layer_t)` (0 host calls via `at_age` header slot), 7 modes via `match`, `Def.WLED == nil`.
10. **`glitter.glow`**: declarative `compose` lowering to native `effects.Composite`, stateless/cullable, WLED fx 87.
11. **`bulbs.glow`**: stateful `fn init` + `fn frame`, `gaps: when overlay;`, `Def.WLED == nil`, `shuffled_bags`, `draw_crisp`, `draw_smooth`, `trail_decay`/`emit_trail`/`composite_trail`, all 14 parameters (`order`, `swap_style`, `swap_cue` including `.halo`, etc.).

### 3.3 Verification & Conformance Suite
- **Differential tests (9 stateless leaf effects + `glitter`)**: compare `ref_test.go` Go oracle vs `.glow` outputs across default params, randomized param sweeps, `smooth: true/false`, stretched/physical/flow lengths, anchored speed changes, route `spill`, `#808080/00` `HasW` round-trips, and WLED slider `SetWLED`/`GetWLED` round-trips — asserting **≤ 1 LSB after 8-bit LED quantization**.
- **Stateful `bulbs.glow` behavioral suite**: replaces the legacy stateless `internal/effects/bulbs_test.go` (whose `testCtx` helper left `Dt == 0` for stateless seek-replay) with a dedicated stateful behavioral test suite stepping real frame `Dt` deltas (e.g. `1/40s`) per Spec §7.4 — testing all 14 parameters, swap spawning/completion timing under stateful `spawn_accum`, `fn init` re-init on `order`/`colors`/`spacing`/`seed`/geometry change vs state preservation on `twinkle`/`swaps` edit, trail persistence, and show rehearsal playhead seeking (forward, pause, backward seek, loop wrap).
- **Performance benchmarks**: 22k-pixel frame benchmark for every ported effect asserting ≤ 1.5× native Go (and well inside 25 ms / 40 fps budget).
- **Full existing test suite**: `internal/effects`, `internal/wled` (including `python-wled`), `internal/strip`, `internal/uiapi`, and `scripts/check.sh` pass with `.glow` effects registered by default.

---

## Phase 4 — `timeline` Lowering, Atomic Script Storage & `ShowEditor` Integration

**Goal:** Support `.glow` shows end-to-end — lowering declarative `timeline` scripts to canonical `config.Show`, persisting saved scripts atomically through `internal/storage`, loading `/config/scripts/*.glow`, and adding a Code tab to `ShowEditor` with `glowfmt` format-on-save.

### 4.1 Lossless `timeline` ↔ `config.Show` Lowering & Key-Aware CST Patching
In `internal/glowscript`:
- **`LowerTimeline(prog)` → `config.Show`**:
  - Implements exact Spec §8.1 table (`///` → `Describe.Line`, `tags` → `Describe.Tags`, `main` → `Describe.Main`, `rate` ↔ `Speed`, `act "Name" A..B` ↔ `ShowAct{Name, At, For}`, `area`/`mapping`/`use` alias resolution, cue clauses + merged `Params`).
  - Canonicalizes durations and defaults identically to `internal/uiapi/show.go` (`durText`: `0` → `""`, non-zero → `"<g> s"`; `Hold: true` → `nil`; `Speed: 1` → `nil`; `Blend: "over"` → `""`; `Opacity: 1` → `nil`; `Describe: nil` when doc/tags/main are empty) so `app.ShowHash` and `effects.ClosureVersion` match identically after `ShowEditor` edits.
  - Rejects duplicate cue names, dots in cue names, and reserved names matching `effects.Show` (`length`, `loop`, `rate`, `background`, `overlay`, plus `hold` **only when `hold: false`** — preserving legacy default-holding shows with a cue named `hold`, including parent overrides like `hold.color`, during migration and lowering; `ShowEditor` continues rejecting `hold` for newly created cues).
- **`EmitTimeline(show config.Show)` → formatted `.glow` source**: generates canonical `.glow` source for new shows created in `ShowEditor` or migrated from `shows.saved.yaml`.
- **`PatchTimeline(src []byte, updated config.Show, cueKeys, actKeys []string, prevCueKeys, prevActKeys []string)` → formatted `.glow` source**:
  - Uses `ShowEditor`'s existing stable per-cue/per-act keys (`draftState.cues`, `draftState.acts`) to match moved or renamed cues/acts back to their original CST nodes so leading/trailing comments follow them across renames and reorders!
  - Preserves top-of-file comments, floating comments, and existing `area`/`mapping`/`use` aliases while updating modified `meta`, `timeline(...)` options, `act`, and `cue` declarations, then formats through `glowfmt`.

### 4.2 Atomic Script Storage, Unified Dependency Registration & Migration
- **Extend `internal/storage`** (preserving `Store` compatibility and `TestStorageWritesThroughStore`):
  - Add a focused `BlobStore` interface implemented by both `storage.Dir` and `storage.Memory`:
    - `ReadBlob(dir, name string) ([]byte, error)`
    - `WriteBlob(dir, name string, data []byte) error` (temp file + fsync + rename inside `<root>/<dir>/`, validating `filepath.IsLocal` on both `dir` and `name` with no path separators)
    - `SyncDir(dir string) error`
    - `ListBlobs(dir string) ([]string, error)`
    - `RemoveBlob(dir, name string) error`
- **Script storage model (`/data/scripts/<sha>.glow` + `scripts.meta.json`)**:
  - `scripts.meta.json`: schema version + map `id → { file, sha256, original_sha256, kind }`.
  - **Layered script resolution & dependency ordering**:
    - Resolve effective script IDs across embedded `internal/effects/scripts/*.glow` → `/config/scripts/*.glow` (read-only) → `/data/scripts/` + `scripts.meta.json` (plus YAML `composites:`/`shows:` from `presets.yaml`).
    - Register in Glowstack's clean layered order: **leaf effects → composites (topologically sorted; rejects `Def.Show` children and cycles) → shows (topologically sorted; rejects cycles)**, reserving explicit WLED FX IDs across the batch before assigning `fx: auto` slots (§2.3).
    - **Wire `/config/scripts/*.glow` timeline shows into `Config.Shows`**: in both `App.New` and `App.prepareReload`, lower `/config/scripts/*.glow` `KindTimeline` scripts and merge them + their `.glow` source/SHA into `cfg.Shows` (e.g. `cfg.WithConfigShows(...)`, rejecting duplicate IDs against `presets.yaml` `shows:`), so `cfg.ShowsInEffect()`, `cfg.ConfigShow(id)`, `App.PinShow`/`ShowCopy`, `ShowEditor`, `show.put_on`, `show.restore`, and `show.delete`'s `config_show` guard work identically for `.glow` and YAML config shows, and `fromLibrary` seeds from the config `.glow` CST on first fork.
    - **Stage reload registry cleanly**: in `App.prepareReload` (`reload.go:149`), build and validate the candidate script + YAML composite + show registry before running `checkPresets` against a temporary engine (leaving live `a.Effects` untouched if reload fails), then commit `a.Effects.Sync(...)` inside `publish` after `FreezePreset` while binding the published `p.eng` to `a.Effects` so subsequent `SetSavedShow` updates remain visible to `a.Engine`.
  - **Atomic commit protocol** under lock order **`LockData` → `app.showMu`**:
    1. When `Create: true` (Save As), assign the final show ID via `freeShowID` under lock first. On **every** `SetSavedShow` write (both `Create: true` and `Create: false`), patch `meta.id == e.ID` (and `meta.name`) into the script via `PatchTimeline`, format via `glowfmt`, and validate parse/typecheck/lowering and closure consistency so a blob's `meta.id` never disagrees with its `scripts.meta.json` key.
    2. Hash the exact formatted bytes, write content-addressed blob(s) `/data/scripts/<sha>.glow` via `BlobStore.WriteBlob`, then `BlobStore.SyncDir("scripts")`.
    3. Commit `scripts.meta.json` in a single atomic rename via `h.Keep("scripts.meta.json", ...)` (preserving `ErrKeptChanged` concurrency protection, `ShowChange.More` multi-show closure saves, undo/redo marks with those exact checkpointed bytes, and `stack.ShowCopy` pinning). Update `shows.go:351`'s `DataDir == ""` guard to `a.opts.DataDir == "" && a.opts.Store == nil` so `storage.Memory` tests commit cleanly through `SetSavedShow`.
  - `show.delete` and `show.restore` update only `scripts.meta.json` (single atomic rename; blobs stay intact so persisted `undo` restores comments and aliases).
  - **Manifest-first loading (cycle-free & store-agnostic) & one-shot startup migration**:
    - Initialize `a.Store` before `config.Load` in `App.New` (with optional `app.Options.Store` so `storage.Memory` startup tests work cleanly alongside `storage.Dir`).
    - Probe `a.Store.Read("scripts.meta.json")` **once** in `internal/app` (shared helper used identically by `App.New` and `App.prepareReload`, working identically on both `storage.Dir` and `storage.Memory` with zero import cycle in `internal/config`).
    - When `scripts.meta.json` exists in `a.Store`: suppress legacy YAML loading via an explicit skip-saved-shows option on `config.Load` / `config.LoadOver` (leaving `shows.saved.yaml` unread), read the referenced blobs from `a.Store` via `BlobStore`, lower each timeline script via `glowscript.LowerTimeline`, and attach the loaded shows + `scriptSHA`s to `cfg` via `cfg.WithSavedShows(...)`. Fail closed identically to `config/shows.go:85-113` if `scripts.meta.json` is corrupt/unreadable or references a missing/invalid `.glow` blob (record `SavedShowsErr` + `SavedShowsRead` and warn rather than crashing startup/reload or overwriting).
    - On startup (under `LockData`), if `scripts.meta.json` does NOT exist in `a.Store` and `shows.saved.yaml` DOES exist (and `SavedShowsErr == nil`; skip migration if legacy YAML is unreadable): decode `shows.saved.yaml`, convert every show via `EmitTimeline` (using quoted `ParamPath` segments like `"solid-2".color` or `"1".2.color` when nested shows override non-identifier cue names, and accepting legacy cue name `hold` on default-holding shows), validate all conversions before writing, **preserve each show's existing `Originals[id]` hash from `shows.saved.yaml` verbatim** (never recomputing against a potentially updated `presets.yaml`), write all blobs + `SyncDir("scripts")`, then atomically write `scripts.meta.json`.
    - Leave `shows.saved.yaml` untouched on disk (note: rolling back to an older pre-Phase-4 binary will read that pre-migration `shows.saved.yaml` and will not see show edits saved after migration).
  - **Startup orphan pruning (preserving `.prev` recovery)**:
    - On startup only, collect referenced blob filenames from **both** `scripts.meta.json` AND `scripts.meta.json.prev` (if present, kept by `storage.Dir.Replace`), and remove only unreferenced `*.glow` files in `/data/scripts/`.

### 4.3 `ShowEditor` Source Identity & Code Tab (`internal/uiapi` + `ui/src/show`)
- **Source-aware draft, conflict & undo identity**:
  - Carry canonical formatted `script []byte` + `scriptSHA string` (distinct from the existing `draftState.source` `"config"`/`"saved"`/`"new"` provenance field!) alongside `spec config.Show` on `draftState`, on the library's loaded show entries, and on `app.SavedShowEntry`, `app.ShowEdit`, **inline root `app.ShowChange` fields** (not only `ShowChange.More`!), and `uiapi` undo `showItem`.
  - **`unsaved()` & closure saves**: treat a draft as dirty when EITHER `showHash(spec)` OR `scriptSHA` differs from the library, so comment-only and alias-only edits save cleanly through `show.save` and `ShowChange.More`.
  - **`revision()` / `base` / `expect`**: include `scriptSHA` for `.glow`-backed shows so concurrent source-only edits between two editors trigger conflict detection cleanly.
  - **Playback pinning untouched**: `effects.ClosureVersion` continues hashing ONLY the lowered `config.Show` so `stack.ShowCopy` pinning and active house playback are completely unaffected by comment/alias edits.
  - **Save-As & Undo/redo**: after `SetSavedShow` returns `now`, copy the finalized `script`/`scriptSHA` from `now[i]` into the post-save draft state (`uiapi/showlib.go:311-319`) so a Save-As ID collision (`foo` → `foo-2`) stays clean rather than immediately dirty. Draft edits integrate with private `show.undo`/`show.redo` (adding the new `editOp.kind` to `editWords` in `internal/uiapi/editundo.go`), while persisted library undo/redo (`showUndoStep` in `internal/uiapi/showlib.go:507`) passes the checkpointed `Script` / `ScriptSHA` back through `ShowChange`/`ShowEdit{Exact: true}` so deleting or restoring a show and undoing recovers the exact `.glow` comments and aliases.
- **UI API commands & codegen** (under existing `internal/uiapi` command/topic architecture):
  - Expose the show's formatted `.glow` source on the show draft/detail payload (generated via `PatchTimeline` / `EmitTimeline` from `draftState` so visual and code views stay 100% synchronized).
  - Add `show.script.set` and `show.script.format` (with formatted source/diagnostics on `CommandReply`), register new actions in `ui/tools/senders.ts` (`COMPLETED_ACTIONS`), and regenerate `ui/src/api/types.gen.ts` via `go run ./internal/uiapi/tsgen` (`TestTypesGenerated`).
- **Web UI (`ui/src/show/`)**:
  - Add a **Visual | Code** view toggle inside `ShowEditor.tsx` (lazy-loaded chunk to keep initial bundle lean; **zero new npm dependencies**; colors and typography strictly from `tokens.css` per `ui/tools/style.ts` — clean accessible monospace `<textarea>` with line-number gutter, Format shortcut/button, and inline diagnostic list with line jump).
  - Visual edits update Code view; valid Code edits update Visual timeline and live rehearsal immediately; `Save` formats with `glowfmt` and commits through the existing `show.save` flow.

### Phase 4 Exit Criteria
- Round-trip tests verify: `ShowEditor` save → reload → `ShowHash` / `ClosureVersion` equality; comment-only & alias-only edits dirty detection, conflict (`base`/`expect`), root + closure saves, Save-As ID collision patching (`meta.id` matches manifest ID and post-save draft stays clean), non-Save-As `meta.id` consistency, viewing/forking/restoring a `/config/scripts/*.glow` show (preserving comments/aliases), and draft + persisted undo/redo; renamed/reordered cue/act comment preservation via stable keys in `PatchTimeline`.
- Migration & pruning tests verify: startup migration with a pre-existing fork whose `presets.yaml` upstream already changed (preserving recorded `Originals[id]`), a legacy default-holding show with a cue named `hold` (plus parent override `hold.color`), AND a nested show overriding hyphenated/numeric cue params (`"solid-2".color`, `"1".2.color`); fail-closed handling on corrupt `scripts.meta.json`, missing blobs, or unreadable legacy `shows.saved.yaml`; restart after `show.delete` retaining blobs referenced by `scripts.meta.json.prev`; atomic `scripts.meta.json` commit & `ErrKeptChanged` refusal on both `storage.Dir` and `storage.Memory`, across both startup (via `Options.Store`) and `App.Reload()` (updating existing kept-file test assertions from `shows.saved.yaml` to `scripts.meta.json`).
- Registration tests verify: show containing a composite, `compose` rejecting a show with a clear diagnostic, cycle rejection, 3-pass WLED FX assignment + atomic `Registry.Sync` (preserving `Def.Internal`, swapping `A:240, B:241 → A:241, B:240` on reload, retaining unchanged auto IDs ahead of newcomers, displacing an auto script when its slot is explicitly claimed), staged reload validation leaving `a.Effects` untouched on failure, authored WLED binding preservation on reload/replace, `#808080/00` `HasW` round-trip on standalone, `colors.0`, and partial `TList` elements (including `nil` raw entries), and parent rebuild when a child leaf script changes.
- All existing `internal/app`, `internal/uiapi`, and UI show editor tests pass; `ui/tools/deps.ts` and `ui/tools/first-load.ts` pass cleanly.
- `scripts/check.sh` passes.

---

## Phases 5–7 — Planned Evolution (Scope & Extension Seams)

Phases 5–7 build cleanly on Phases 1–4 without requiring rewrites of the parser, formatter, storage model, or Wasm ABI. Detailed designs for Phases 6–7 will be finalized only as each phase begins so we avoid premature complexity.

### Phase 5 — Core Language Extensions & Legacy Cleanup
- **Legacy cleanup**: keep YAML `presets.yaml` read compatibility for existing installations while removing any temporary Phase 3–4 compatibility scaffolding (note: production Go leaf effects are already retired in Phase 3, keeping `ref_test.go` as the permanent test oracle, and keeping `internal/calibrate/effect.go`, `effects.Composite`, and `effects.Show` in Go).
- **Unlock low-friction language features** (already parsed in Phase 1, gated in `types`):
  - `pixel` coord (`CoordPixel`), `meta.fuel` / `meta.memory` ceilings (clamped by server config).
  - `Def.Extra` `area`/`mapping` queries in leaf effects (`p.u_in`, `p.in_area`) and declarative `compose` (`on`/`via`).
  - Opt-in dynamic slices: `array(count, init, cap: N)` + `push`/`pop`/`swap_remove`/`clear_list` (memory header already has `{len, cap, data}` from Phase 2).
  - Compound `GapsSpec` predicates lowering to `render.Gaps{Func: ...}`.
  - Function-reference (`fn(A) -> R` via Wasm `call_indirect`) and `effect`-argument combinators (`render_child`/`blend_child` host imports).

### Phase 6 — 2D/3D Spatial Rendering, Assets, Text, Topology & Post-Processing
- Compositor `reads_below: true` (`below(i)`) and cross-layer numeric `bus_read`/`bus_write` (gated by `FrameHeader.under_ptr`, zero cost when unused).
- Lazily-built 2D/3D spatial grid index (`FrameHeader.grid_ptr`) + `draw_sphere`/`draw_box`/`draw_plane`/`draw_disc_xy`/`draw_line_3d`/`emit_trail_3d`.
- `asset` / `param asset` (`TAsset`) image/GIF/video decoding (`sample_uv`, `sample_xy`, `frame`) and `param string` (`TString`) + embedded bitmap/SDF `draw_text`.
- Layout run/junction topology (`FrameHeader.topo_ptr` → `p.run`, `p.run_u`, `p.run_len`, `run_count`, `run_info`).
- Dynamic `param effect` (`TEffect`) with lifted child parameters.

### Phase 7 — Advanced Shows & Live Host Feeds
- Keyframe `curve(...)` parameter automation on `ShowCue` (omitted from JSON when empty so existing `ClosureVersion` hashes are untouched) + keyframe editing in `ShowEditor`.
- Compile-time `for`/`if` `cue` expansion in `timeline` with draft-only read-only badges in `ShowEditor` linking back to the Code tab.
- Reactive `fn frame` shows (`meta { show: true; }`) and hybrid `timeline` + `fn frame` overlays (pinned in `state.json` via optional `Script string` on `stack.ShowCopy`).
- Opt-in read-only external host feeds (`ctx.wall`, `ctx.audio`, `signal(...)` for OSC/MQTT/sensors — gated by `FrameHeader.wall_ptr`/`audio_ptr`).

---

## Key Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Circular imports between `internal/effects` and `internal/glowscript` | `glowscript` never imports `effects`; `Compile` returns `KindEffect` / `KindCompose` / `KindTimeline` and `effects` lowers `ComposeSpec`/`config.Show` locally. |
| Wasm `wazero` memory/module leaks or `render.Func` interface-compare panics | Close effects based on `build`'s `reused` flag (never `!=` on `render.Effect`); close at all instantiation sites (`engine`, `composite`/`show`, `strip`, `tryDraw`, frame-loop `frameEng`); ref-count `CompiledModule` with `runtime.AddCleanup` on `Def`. |
| Pure-Wasm `libm` ULP drift or `bulbs.glow` O(sockets × pixels) fuel exhaustion | Test embedded libm against Go `math.*` in Phase 2; binary-search sorted `u` in `draw_crisp`/`draw_smooth`/`emit_trail` (`O(log n + span)`); run differential ≤ 1 LSB checks across all 9 stateless leaf ports + `glitter` in Phase 3. |
| Stateful `bulbs.glow` glitching, vanishing, or starving on show rehearsal seek | Land `effects.Show` deterministic cue clock + shared fair 160-step catch-up budget (always rendering active cues at least once) in Phase 2 *before* porting `bulbs.glow` in Phase 3. |
| `ShowEditor` save losing comments/aliases or skipping source-only edits | Carry `scriptSHA` through `unsaved()`, `revision()`, closure saves, and undo entries while keeping `ClosureVersion` strictly on lowered `config.Show`; patch CST by stable cue/act keys in `PatchTimeline`. |
| UI code editor bloating bundle or violating `ui/tools/deps.ts` | Zero new npm dependencies; lazy-loaded lightweight accessible monospace editor backed by server-side `glowfmt` and diagnostics. |
