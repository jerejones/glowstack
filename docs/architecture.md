# Glowstack architecture

How the code is laid out, and where the work that isn't done yet belongs.
`docs/design.md` is the spec and defines the vocabulary; this document maps
it to packages. Read the package docs (`go doc ./internal/<pkg>`) for the
details.

## Data flow

```text
config dir ──► config.Load ──► layout.Build ──► layout.SolveMappings
data dir ───┘   (YAML, file:line errors)  (pixel table)   (flows, spatial)
                                                 │
 API / WLED devices / CLI ──► stack.Stack ──► engine.Engine ──► render.Compositor
                               │ state.json      (presets, mapping,   (layers → Buffer,
                               ▼                  params, geometry)    linear RGBW)
                         storage.Saver                                    │
                                                    app.OnFrame ◄─────────┤ (live map)
                                                                          ▼
                                                  output.Stage ──► output.Sink (DDP)
```

`app.App` wires all of it. `clock.Ticker` drives `App.RenderFrame` once per
frame. Everything up to the stack is built at start and again by
`App.Reload`. The sink in production is `wire.Outputs` (DDP senders and
health checks); the HTTP server carries the control API and the live map.

## Packages

| Package | What it holds |
|---|---|
| `internal/units` | Parsing and printing of lengths (`m cm mm ft in px`), speeds, durations, rates, densities, angles, fractions and `#rrggbb[/ww]` colors. `px` stays symbolic until a pitch is known. |
| `internal/config` | The YAML schema for every config file plus the data-folder `anchors.yaml` and `presets.saved.yaml`; the loader; validation with defaults; `config.Errors` naming file and line. |
| `internal/plan` | SVG plans: paths, polylines, polygons and lines flattened to polylines in plan units, with transforms and `data-nodes` vertex labels. |
| `internal/scene` | The scene model: reads a `.glb`'s JSON chunk, checks its stated frame, and returns each run's shape (`glowstack_run` extras, converted to meters with Z up) and the drawing layers. Mesh data is left to the live map. |
| `internal/layout` | The solver. `Layout` is the immutable pixel table (global id, controller, index, run, edge, distances, dl, position x/y/z), runs with solved anchors, nodes, edges and areas. `Mapping` is per-pixel `u` and stretch. `SolveFlow` and `SolveSpatial` make them. |
| `internal/clock` | `Source` (injectable time), `Manual` for tests, `Preview` (pause, seek, speed) for the live map, `Ticker` for pacing, `Frame`; `Anchor`, which keeps a pattern in place across a change of the rate it moves at (E2b). |
| `internal/color` | Linear-light RGBW with straight alpha; gamma decode of authored colors. |
| `internal/palette` | Palettes, the palette registry and `Builtins`: WLED's 73 fixed palettes (`wled.go`, ported) and the special palettes 0–5 with `Resolve` and `Cache` (`special.go`). |
| `internal/render` | The `Effect` interface, `Def` and registry, the typed parameter schema with WLED bindings and their curves (`SetWLED`, `GetWLED`), common layer params, `Layer` and `Geometry`, `Buffer`, `Blend` and the `Compositor` (with `Top`, the layer showing per pixel). |
| `internal/effects` | Effect implementations, one file each: `solid`, `bands`, `gradient`, `sparkle`, `chase`, `noise`, `breathe`, `burst`, composites (`Composite`, built-in `glitter`, `RegisterComposites` for config) and shows (`Show`, `RegisterShows` for config `shows:`). `WLEDEffects`/`WLEDEffectNames` give the `/json/eff` order. |
| `internal/preset` | Presets as layer specs: the effective `Library` (saved presets shadow configured ones), `Expand`/`Apply` with overrides, `Check` against the effects, palettes and mappings (`App.PresetWarnings`). |
| `internal/journal` | Who changed what: `By` (kind, label, session) for every change, and `Journal`, the bounded history in `history.json`. |
| `internal/stack` | The layer stack: push, edit (a layer's place included) in place, remove with fades, lifetimes, owners, `Prune` and `SetFades` for reloads, `PutBack`, who changed each layer last, `OnEvent`, `state.json`. A layer's place (`place.go`): one area, or a set of areas less some. |
| `internal/engine` | Stack layers to render layers: presets, places resolved to pixels (sets cached by content), mapping precedence, params at the place's pitch, geometry, caching (an edit of a parameter's value keeps the geometry: E2c.1). |
| `internal/storage` | `Store` (atomic file writes in the data folder, or memory) and the debounced `Saver`. |
| `internal/output` | `Stage` and `Sink`, the controller `Frame`, `Pipeline` (the production stage: white handling, power limiting, dithering, quantising; `Power()` reports current estimates, `LightScales()` the scale each light got (E3b.1); `Rebuild` after a reload), `Quantize` (a minimal stage), `Discard`, `Multi`, `Check` (wire-time and power-config warnings), `Select` (`--output`). |
| `internal/output/ddp` | DDP packets (`Packets`, `Parse`) and `Sink`: one sender goroutine per controller over UDP, newest frame wins, `max_fps` pacing, `Stats`. |
| `internal/output/health` | Read-only controller checks: polls `/json/info`, reads `/json/cfg`, reports reboots, firmware changes and realtime-setting mismatches. `SetTargets` after a reload. |
| `internal/output/wire` | The program's link to its controllers: `Outputs` is the DDP sink plus the health monitor for the `--output` selection (and `--loopback`), rebuilt on reload, reporting health and DDP counters to the API. |
| `internal/fakewled` | A fake WLED controller: DDP receiver with WLED's semantics, `/json/info`, `/json/cfg`, a pixel page. |
| `internal/app` | Wiring, the frame loop, `Summary`, master and zone brightness (`brightness.json`, who set them in `dimmers.json`), the journal's sentences, config reload, frame stats, the preview stack, and the seams below. |
| `internal/httpserver` | The one HTTP server and shared HTTP helpers (`WriteJSON`, `WritePrettyJSON`, `Source`). Features register routes through a `Mount` (and background work with `Go`); it runs as an `app.Service` on `--http` and shuts down gracefully. `Authorize` is the auth hook (none for now: LAN only). |
| `internal/strip` | Offscreen virtual-strip sprite renderer (`Strips`, `Sprite`, `Sequence`, `StripLight`) shared by the native API's `strip.png` endpoints and `internal/uiapi`'s thumbnails and show cues. |
| `internal/api` | The native control API under `/api/v1/` (routes in the package doc). |
| `internal/ctl` | The command-line client for the API: `glowstack ctl …` or `glowctl …`. |
| `internal/calibrate` | Calibration mode: the session `Manager` (targets, cursors, the calibration layers), the internal `calibration` effect, `anchors.yaml` reads and writes, and its API under `/api/v1/calibration/` (routes in `http.go`). |
| `internal/wled` | The zones' WLED devices for Home Assistant: one HTTP server per `device:` (WLED's JSON API and `/ws`, routes in the package doc), mapping segments to layers owned by `stack.WLEDOwner`, device `on`/`bri` to zone brightness, presets to stable WLED ids (`wled.json`, gated through `App.LockData()`), and the optional mDNS responder. |
| `internal/mapview` | The live map at `/map/`: the embedded page (`static/`, plain JS modules, no build step: `app.js` boots it, `scene.js` is the 3-D view of a scene model on three.js, vendored in `static/third_party/three/`, `plan.js` the 2-D plan, `sheet.js` the panel's frame and `panel/` its tabs), geometry and inspect JSON under `/api/map/`, the websocket frame stream (its frames and message are `internal/frames`'), the preview clock, power figures. |
| `internal/frames` | The frame feed for screens: `Frame` (a rendered frame as display RGB, the layer showing per pixel, the power estimate) and `Capture`; the binary frame message (`Encode`); `Range`s of a subscription; `Feed`, the newest frame of each stream with shared frame numbers; `Pacer`, when one viewer gets its next frame. The live map uses it, and the new UI's socket sends the same message. |
| `internal/uiapi` | The new web UI (see "The new UI" below): the page at `/v2/`, embedded from `static/app` (the build of `ui/`), with `<base href>` and the API meta tag rewritten per path; HTTP/WS routes, command dispatch, sessions, undo/marks, try-on, schedule, show, and travel commands under `/api/ui/v1/`. |
| `internal/uiapi/wire` | Leaf package holding all UI API wire DTO structs, `Wire` catalog, and `SettingLabels` shared across `uiapi` subpackages and `tsgen`. |
| `internal/uiapi/site` | Site document builder, place/column/group/ladder graph, binary `GSG1` geometry encoder, and structural place coverage (`PlaceShows`). |
| `internal/uiapi/hub` | Generic versioned topic publication hub (`Hub[S]`), dirty tracking, journal change/touch ring buffers, per-session private topic invalidation, and periodic rereads. |
| `internal/uiapi/power` | Frame-loop power-limit sampler (`Sampler`) feeding `claim.Store` and computing delivered look/controller brightness figures. |
| `internal/uiapi/health` | Controller reachability, 60-minute frame-rate history, power draw estimates, and strip condition model (`Model`). |
| `internal/uiapi/describe` | Kept-file store for saved look descriptions (`descriptions.json`) and derived look description/travel-kind helpers. |
| `internal/uiapi/claim` | Per-light composition measurement records and windows (`Store`, `Snap`, `Window`) backing coverage and light-path explanations. |
| `internal/uiapi/tsgen` | Writes `wire.Wire` as TypeScript to `ui/src/api/types.gen.ts` (`go run ./internal/uiapi/tsgen`); its test fails when the file is stale. |
| `internal/archcheck` | Tests only: AST-based architectural guardrails enforcing Go package layering (`uiapi` decoupled from `api`, `api` decoupled from `wled`, `uiapi/*` subpackage isolation and leaf `uiapi/wire`, core domain isolation), stdlib `cmp.Or`, and canonical HTTP helpers. |
| `ui/` | The new UI's front end: Vite, React 19, strict TypeScript (`noUnusedLocals`), with static architecture and style checks (`ui/tools/arch.ts`, `ui/tools/style.ts`). Not Go: `ui/go.mod` is an empty module so the Go tools never walk `node_modules`. |
| `internal/compat` | Tests only: this build against one built from tag `v1-ui-final` (API, WLED and glowctl replies, the live map's replies and frames; each reads the other's data folder). |
| `cmd/glowstack` | The program: `--config`, `--data`, `--fps`, `--check`, `--http` (required, default `:8080`), `--output` (`all`, `none` or ids; default `none`, or `all` with `--loopback`), `--loopback=PORT`, `--wled-bind` (move the WLED devices, e.g. `127.0.0.1:0`; `off` for none), `--mdns`; `glowstack ctl …` runs the client. SIGHUP reloads the config. |
| `cmd/glowctl` | The client on its own. |
| `cmd/fakewled` | Fake controllers on loopback, from flags, a YAML list or a Glowstack config folder. `--skip` leaves named fakes unstarted; `--stoppable` names fakes that SIGUSR1 stops and SIGUSR2 starts again. |
| `examples/fictional-large/gen` | Writes `examples/fictional-large`, the development site (see "Example sites" under Decisions). Its test fails when the committed copy is stale. |

## Seams

These are the interfaces other work plugs into. Keep them small, and
change them in one place when they need to grow.

- **`render.Def` / `render.Effect`.** An effect declares its id, the
  coordinates it reads (`CoordU`, `CoordXY`, `CoordIndex`), a parameter
  schema, whether it's stateful and an optional WLED binding. `Render(ctx,
  out)` gets aligned slices (`Pixels`, `U`, `X`, `Y`, `Dl`, `Stretch`,
  `Index`) and writes one color per pixel. Stateless effects may get any
  subset of their target (pixels covered from above are skipped).
  Randomness must be hashed from seed, pixel id and time, never drawn from a
  generator. See the `render` package doc.
- **`render.Def.Extra`.** An effect that reads more than the layer's own
  mapping and target (a show, whose cues each have their own) lists the
  mappings (by id or inline, keyed by `render.MappingKey`) and areas it
  needs. The engine checks them when the layer is validated and solves
  them into `Geometry.Extra` and `Geometry.Masks`, aligned with the
  geometry's pixels; `Context.Geometry` hands them to the effect, which
  indexes them with `Context.Index`.
- **`render.Def.WLED`.** Bindings from WLED controls to parameter paths,
  with curves. `Def.SetWLED` applies a control value (slider position,
  option, color or palette id) to a layer's raw params, and `Def.GetWLED`
  reads one back. `effects.WLEDEffectNames` and `palette.Registry.WLEDList`
  give `/json/eff` and `/json/pal` order.
- **`render.Param`.** Typed parameters. `Resolve` turns raw values into
  meters, m/s and so on at the layer's pitch. `Length` keeps its `Measure`
  (`flow` = along u, `physical` = along the strip; convert with `InU`).
- **`output.Stage` / `output.Sink`.** A stage turns the linear buffer into
  wire bytes per controller (power limiting, white, dithering,
  quantising). A sink delivers them. `app.Options.Stage` and
  `app.Options.Sink` (or `NewSink`, called once the layout exists) choose
  them. `App.Stage()` is the stage in use; the default `output.Pipeline`
  is an `output.PowerReporter`.
- **`app.Service`.** `func(ctx, *App) error`, run for the life of
  `App.Run`. The HTTP server (with the API and the live map), the health
  monitor and the WLED-compatible devices are services. They reach the
  stacks, validation, the layout and the registries through the App.
- **`app.App.OnFrame` and `Observed`.** Per-frame observer on the frame
  goroutine. It gets the linear buffer and must copy what it needs and
  return quickly. Inside it, `App.Observed()` gives the view and
  compositor that frame was rendered with (after a reload, `Current` may
  already be newer).
- **`app.App.Current` and `Reload`.** `Reload` re-reads the config and
  data folders and swaps in a new config, layout, mappings, palettes and
  engine between frames. Code on other goroutines reads those through
  `Current()` (a consistent `View` with a generation `Gen`), not the
  exported fields, which `Reload` replaces. `OnReload` tells services
  afterwards. An output stage or sink that depends on the layout
  implements `app.Rebuilder`; it's called on the frame loop before the
  next frame (`output.Pipeline` and `wire.Outputs` do).
- **Brightness.** `App.SetMaster`, `App.SetZoneBrightness` and
  `App.Brightness` are safe from any goroutine; the frame loop turns them
  into `Compositor.Master` and `Compositor.Gain`. Don't set those
  directly. The WLED devices should use these for `bri`. Setting takes a
  `journal.By`; `App.OnBrightness` is told of each change, and
  `App.Dimmers` says who set each dimmer last.
- **Who changed what.** Every stack mutation (`Push`, `Edit`, `Remove`,
  `Clear`, `Prune`, `Reinstate`, `PutBack`, `FreezePreset`) and every
  brightness or library change takes a `journal.By`. `Stack.OnEvent`
  tells listeners what each change did (`journal.What`) and who did it:
  `Event.Layers` are the layers it put on, changed or put back, `Event.Off`
  the ones it took off, each with its `stack.Place` so it can be put
  back. Listeners are called after the lock is released, so two changes
  made at the same moment can arrive in either order: order by
  `Event.Version`, not by arrival (the journal's `Seq` is arrival order).
  The app turns house-stack, brightness and library changes into
  `journal.Entry`s with a sentence and records them in `App.Journal`
  (`OnRecord` for listeners).
- **`app.App.Preview`.** The one preview stack, for "try before
  applying". It's validated like the real one and never saved or sent to
  the lights; the live map renders it on its preview clock. Push with
  `App.PushPreview`. The API's `preview: true` routes and the map's
  preview panel both use it.
- **`httpserver.Mount`.** `func(*app.App, *httpserver.Server) error`. A
  feature registers its routes on the shared server (the API owns
  `/api/v1/`, the live map `/map/` and `/api/map/`), and background work
  with `Server.Go`.
- **`output.HealthReporter`** (also `api.HealthReporter`). An output sink
  or stage returns `Health() map[string]output.ControllerHealth`. The API
  fills in unmonitored controllers and wraps the map as `health.controllers`
  in `/api/v1/status` and `/api/v1/controllers`; each controller listing
  also has its own `health` object. `wire.Outputs` reports reachability, firmware,
  reboots, setting mismatches and DDP counters per controller.
- **`mapview.PowerReport`.** The output stage's power figures for the
  map. `mapview.Options.Power` supplies it; by default it's
  `FromStage(App.Stage().(output.PowerReporter).Power())`.
- **`storage.Store`.** Everything Glowstack writes goes through it:
  `state.json`, `brightness.json`, `dimmers.json`, `history.json` and
  `presets.saved.yaml` now, and `anchors.yaml` later.
- **`App.SavePreset` / `App.DeletePreset`.** Write `presets.saved.yaml`
  (atomically, through the Store) and reload. The API uses them; the WLED
  devices should too, for HA's preset saves. `App.PresetWarnings` lists
  presets that can't be used.

## Conventions

- **Global pixel ids.** Controllers take consecutive id ranges in
  `controllers.yaml` order (`Layout.Controllers[i].Base`). Everything inside
  Glowstack uses global ids, and per-controller indices appear only in
  the API, the map and output. Config files never store one (see 62).
- **Positions along a run** are in pixel cells: the run starts at 0, pixel
  *k*'s center is at *k* + ½, the run ends at its pixel count. Anchors sit
  at pixel centers and run ends at run ends.
- **Units inside the code** are SI: meters, seconds, radians. `u` is meters
  for flows and spatial mappings and 0–1 for `index`.
- **Linear light.** Colors are decoded from authored hex with gamma 2.8
  (WLED's default), and compositing and brightness happen in linear light.
  The output stage must not apply gamma again.
- **Time.** `Frame.T` is Unix seconds (float64), shared by every layer, so
  restarts continue patterns. Effects do phase maths in float64. A rate's
  motion is `render.Values.Travel` (E2b.1), never `speed × T` by hand.
- **Black is a color.** A pixel inside a layer's target but outside its
  mapping's domain (for example `unreached: dark`) is painted opaque black.

## Decisions

Choices the design left open, recorded so they can be revisited. One
list, numbered in the order they were made.

### The core

1. **`glowstack.yaml`** is a new optional config file: `fps` (default 40),
   `boot` (`restore` | `dark`) and default `fade: { in: 300 ms, out: 500 ms }`.
2. **Explicit anchor offsets are never moved**, whatever their `source`.
   Anchors without an offset are estimated from the drawing piecewise
   between explicit anchors, and only the drawing's labeled vertices are
   used as knots. With neither an offset nor a drawing, it's an error.
3. **Measured lengths** go in a run-level `lengths:` list (`from`, `to`,
   `length`) for a stretch between consecutive path nodes.
4. **Plan scale** is estimated as total pixel length ÷ total drawn length
   when `scale` isn't given. Plan coordinates are stored in meters.
5. **`pace`** reconciles only parallel chains between the same two break
   points. `pace: reference` with no reference chain in a bundle falls back
   to `average`. Other cycles are handled by `loops`.
6. **Pins act as extra origins.** A span between two different pins is
   always stretched, never met.
7. **A ring whose ends get the same `u`** is met in the middle, with a
   warning, even under `loops: stretch`.
8. **`unreached: dark`** gives those pixels NaN `u`. Layers using the flow
   paint them black (they're in the target but have no coordinate).
9. **The `index` mapping** is a global ordering. The renderer turns it into
   0–1 across the layer's own place (its target, or all of a set), which
   matches WLED's per-segment index.
10. **`int` and `number`** parameter types were added for unitless counts.
11. **Zone brightness** is a per-pixel `Compositor.Gain` array, and master
    brightness is `Compositor.Master`. The frame loop sets them from
    `App.SetMaster` and `App.SetZoneBrightness`.
12. **Areas may include other areas** with `{ area: id }`.
13. **`local`, `index` and `plan`** are built-in mapping ids and are
    reserved.
14. **Stateful effects keep running** when fully covered, so their state
    stays continuous. Stateless ones are skipped.
15. **Removed layers** leave `List` at once and are left out of
    `state.json`, but keep rendering until their fade-out ends.
16. **Layer ids** are small integers as strings unless the caller picks one.
    The layer seed is random at push time and persisted.
17. **Layer pitch** (for `px` params) is the most common pitch among the
    target's runs.

### Effects

18. **Effects read u or x,y by parameter.** `Def.CoordsFor` lets `noise`
    choose with `space: u|xy`; the engine builds geometry from
    `Def.CoordsOf`.
19. **Sub-pixel edges** are a box filter: a pixel's color is the average
    of the pattern over its footprint along u (`dl / stretch`). `smooth:
    false` samples the pixel center.
20. **Sparkle** slots are one sparkle long, and counts per slot are
    Poisson-distributed (design.md "Randomness").
21. **Perceptual fades.** Sparkle decay, chase tails and breathing fade
    evenly to the eye: a perceptual level is raised to the decode gamma.
22. **Composites** are built from `render.Values.Sub` and `render.Blend`.
    They're registered after the built-ins, from `presets.yaml`'s
    `composites:` (and `presets.saved.yaml`'s), and may nest.
23. **WLED palettes** are ported with WLED's authored values and decoded
    like any authored color (gamma 2.8). WLED's main branch pre-corrects
    these palettes for its own 2.2 default, so they look a little deeper
    here than on a current WLED.
24. **`white: none`** drops W; `explicit` keeps authored W only.
25. **Phase maths** reduces the travel (`speed × T`, plus the layer's
    anchor if its speed changed: E2b.1) modulo the pattern period in
    float64 before adding u, so patterns stay precise at Unix-epoch times.

### Shows

65. **A show is an effect**, not a scheduler. `effects.Show` builds a
    `render.Def` from a timeline of cues the way `Composite` builds one
    from parts: parameters flattened under the cue's name (plus `at`,
    `for`, `fade_in`, `fade_out`, `blend`, `opacity`, `reverse`), seeds
    per cue, cues blended bottom first with `render.Blend`. Its clock is
    `Context.LayerT × rate` (as travel, so a change of rate is anchored:
    E2b.1), so a show starts when pushed, scrubs in the
    preview and holds its last frame (or loops). Each cue's effect gets
    `T` and `LayerT` counted from the cue's start, so motion starts at
    phase zero when a cue comes in. A show's time is never below zero: a
    change of rate made just after the start leaves travel a hair below
    zero at age 0, which a frame's age (from Unix-epoch seconds) can
    round to (`TestAShowsTimeIsNeverNegative`).
66. **Per-cue mappings and targets** go through `render.Def.Extra`: the
    engine solves each mapping once per layer build (inline ones through
    the same cache as the `mapping` param) and masks each target area
    over the layer's geometry. A pixel outside a cue's mapping (NaN u) or
    target is left to the cues below rather than painted black. A show
    inside a show gets the layer's geometry too, which holds every inner
    show's mappings and masks (`Show` merges each show's `Extra` into the
    one around it), with each of the cue's pixels' place in it
    (`render.Context.At`; `Index` is ranked anew for the cue's own
    pattern), so an inner cue's place and mapping resolve as an outer
    cue's do (`TestACueInsideAShowInsideAShowDraws`). There is no depth
    limit in drawing: shows nest as deep as the config and the app's shows
    nest them, and a show inside itself is refused at load and at save.
    Only the pictures stop: a show's thumbnail and a cue's own light read
    the show and four levels of shows inside it, and leave anything deeper
    out of the picture.
67. **Angular mapping** (`kind: angular`) joins the spatial kinds in
    `layout.SolveSpatial`: u is the bearing around `center` scaled to
    `lap` meters per turn, stretch the circumference per lap at the
    pixel's radius. On a plan (no scene) y is flipped, as for `axis`.
68. **Burst** keeps no state: live shells are recomputed each frame from
    the time slots within `life` of now, hashed like sparkle's.

### Output

26. **Power policy** lives in `glowstack.yaml`: `power: { group, release }`
    (default `global`, `2 s`). `dither` (default on) is there too.
27. **White handling comes before power limiting**, because current
    depends on the channels actually driven. RGB controllers, and RGBW
    ones with `white: auto`, get W folded into R, G and B (W sent as 0).
28. **Limit groups.** Every pixel gets the lowest scale among the limits
    of its own output and controller and every limit touching any group
    it's in. A controller total therefore always covers the whole
    controller, even with `group: output`. With `group: zone`, pixels in
    no zone get only their own limits.
29. **Smoothing.** A tighter limit takes effect in the same frame (never
    over budget); recovery is exponential with time constant `release`.
30. **Dithering** carries each channel's rounding error to the next frame.
    The error stays within ±½, so 0 and 255 are exact and never flicker.
31. **DDP sequence numbers** advance per frame, not per packet, so WLED's
    optional out-of-sequence check accepts frames of any size.
32. **`http_port`** (default 80) is the controller's JSON API port, for
    health checks. `--loopback=PORT` sends controller *i* to
    `127.0.0.1:PORT+i` (DDP and HTTP), matching `fakewled --from-config`.
33. **The DDP sink never blocks rendering.** `Send` copies the frame; each
    controller's goroutine sends the newest one, at most `max_fps`, with
    100 µs between a frame's packets.

### Control API

34. **Reload re-solves everything** every time (it takes milliseconds), so
    there's no separate "hot" path: palettes, presets and mappings change
    in place, and layout, area and controller changes rebuild the pixel
    table. Every layer is resolved again, so stateful effects restart.
    Layers that no longer validate are dropped at once, without a fade.
    The fps and default fades from `glowstack.yaml` are applied; the
    effect registry is code and doesn't change.
35. **Zone brightness multiplies** where zones overlap, and master and zone
    brightness persist in `brightness.json` in the data folder.
36. **Preview layers get ids `p1`, `p2`, …** (`App.PushPreview`, used by
    the API and the live map), so they can't be mistaken for real layers.
37. **API edits merge params**; `null` removes an override and `replace`
    swaps the whole set. Switching effect in an edit drops the old
    effect's parameters (common ones stay). In an edit, `for` counts from
    now, not from the layer's creation.
38. **`use`** in a push or edit names an effect or a preset; an effect
    wins if both have the id. The CLI's `push <area> <name>` uses it.
39. **No auth.** Glowstack is LAN-only for now; `httpserver.Server.Authorize`
    is the hook for adding it.

### Integration

40. **Edits bump a `Revision`**, not `Updated`. The engine rebuilds a
    layer when either changes, so two edits within one clock reading
    still take effect, and `Updated` stays the true clock time. A
    rebuild keeps the geometry when the edit left what it is built from
    alone (E2c.1).
41. **One HTTP server**, with `Mount`s. The live map registers through
    `mapview.Mount` and runs its preview renderer with `Server.Go`, so it
    starts and stops with the server.
42. **One preview stack**, `App.Preview`, replaces the map's private one.
    Preview layers keep the house's default fades in the stack, but the
    map shows them at full fade. The frame loop advances the preview
    stack with the house clock (lifetimes end, removed layers free their
    ids); the outputs never render it. The map's "clear" removes every
    preview layer, whoever pushed it. In the preview pass, preview layers
    are renamed `preview:<id>` and house layers `house:<id>`, so arbitrary
    caller-chosen ids cannot clash in the preview engine's cache.
43. **Reload rebuilds the output in place.** `output.Pipeline.Rebuild`
    keeps the same stage object, so the API and the map can hold it; its
    power smoothing and dither state restart. `wire.Outputs` re-selects
    controllers by the same `--output` value, restarts the DDP senders
    only if their addresses changed, and keeps health status for
    controllers that stay. `--loopback` ports follow layout order, so
    adding a controller shifts the ones after it (as `fakewled
    --from-config` does).
44. **`--output=none` still makes a `wire.Outputs`**, with no targets.
    The default is `none`: sending to real controllers takes over their
    lights, so it needs an explicit `--output=all` or `--output=<ids>`.
    With `--loopback` (local fakes only) the default is `all`.
45. **The ticker's wall clock is injectable** (unexported), so the
    late-frame test runs on a fake clock and doesn't depend on load.

### Config gaps

46. **Exclusive area range ends.** `after` and `before` step one pixel
    along the walk from the range's start to its end, not along the run,
    so a range written against the run direction means the same thing.
    Start and end stay optional (the run's ends); a range left empty is an
    error.
47. **Inline mappings** are parsed by `config.ParseInlineMapping` (the same
    decoder and checks as `mappings.yaml`, errors without positions) when
    the `mapping` param resolves, and solved by `Engine.Inline`, cached by
    content hash (at most `engine.MaxInline`, then the cache restarts).
    Flow warnings (such as `max_stretch`) aren't reported for them;
    `strict: true` turns those into errors.
48. **Saved presets.** `PUT /api/v1/presets/{id}` saves a preset from an
    effect and params or from a layer (`from_layer`, with `preview` for a
    preview layer); a layer showing a preset is saved expanded, so the new
    preset doesn't depend on the old one. Presets in `presets.yaml` are
    read-only through the API (409): saving under a configured id would
    silently shadow the hand-edited one, so pick another id. A saved
    preset that already shadows one (written by hand) can be replaced or
    deleted, and deleting it brings the configured one back. Every save is
    checked first, then the file is rewritten whole (comments in it are
    lost; it's machine-written) and the config reloaded; if the reload
    fails, the old file is put back. Layers naming a deleted preset are
    dropped by the reload and listed in the reply. Preset ids are letters,
    digits, `.`, `_` and `-`. Composites in the file are kept, but the API
    doesn't save them, and composites added to the file take a restart
    (composites aren't registered again at a reload; shows are: E9b.3).

### Calibration

49. **Calibration layers are real layers**, owner `calibration`, marked
    `Ephemeral`: `state.json` never holds them and `Restore` drops any it
    finds. The `calibration` effect is a `render.Def` with `Internal` set,
    so `Registry.All` (the effect lists) leaves it out. It reads
    global pixel ids (`base` turns them into controller indices).
50. **Implicit areas** `run:<id>` and `controller:<id>` exist for every
    run and controller, through `Layout.Area`, but aren't listed in
    `Layout.Areas`. They let a layer cover exactly what calibration needs,
    and so light only the controllers involved. `all` (every pixel on a
    run) is the map's top selection; see 64.
51. **The calibration layers stay on top.** A 500 ms tick in
    `calibrate.Mount` re-pushes them if anything went above them, and
    edits them in place when the cursor moves. Ending the session removes
    them (and any other `calibration` layer).
52. **Confirm checks before it writes.** The new `anchors.yaml` is loaded
    with the config in a scratch data folder (config, layout, mappings);
    only if that passes is it written through `storage.Dir` and the app
    reloaded. The measurement becomes a knot in the piecewise estimate,
    so the reload re-estimates its neighbors; the map reloads when it
    sees the new config generation.
53. **`anchors.yaml` grew `ends`, `gaps` and `dead`**, applied by
    `config.Load` over `layout.yaml` with errors at their own lines. The
    file is regenerated whole from the loaded measurements, one flow-style
    line per entry in layout order, so it diffs cleanly.
54. **Calibration never widens `--output`.** The session reports, per
    controller it lights, whether `wire.Outputs` sends to it (`Sends`),
    and warns when it doesn't; the map still shows the pattern.

### WLED devices

55. **One server per device, one service for all.** `wled.Devices` is one
    `app.Service`; it starts an HTTP server per zone `device:` and follows
    reloads (a device whose name, mac, ip or port changed restarts).
    `--wled-bind=HOST:PORT` gives device i PORT+i (PORT 0: free ports),
    and each device's address is logged as `wled device listening`.
56. **State is derived, not mirrored.** The device reads its state from
    the stack (a segment is on iff its owner has a layer), the zone
    brightness and `Engine.Inspect` + `Def.GetWLED`, so changes made
    through the native API show up. What WLED has that Glowstack doesn't
    (unbound sliders, a segment's look while it's off, `sel`, `cct`) is
    kept in memory; the last device brightness and preset ids in
    `wled.json`.
57. **Pushes.** `Stack.OnChange` and reloads signal the service, which
    sends each websocket client the state when it differs from what it
    last sent (debounced 20 ms). `App.OnBrightness` signals it too, so
    zone brightness set through the native API is pushed at once (it was
    a one-second tick before the hook existed; see E1.5).
58. **The python-wled test** (`internal/wled/pywled_test.go`) builds
    glowstack, runs it on the fictional example with `--wled-bind
    127.0.0.1:0` and runs `test/pywled/test_pywled.py`, which patches
    python-wled's URL builder to reach the loopback ports (it hard-codes
    port 80). It's skipped without a Python that has `wled` installed.
59. **The map keeps two feeds,** house frames and preview frames, and
    each viewer picks one (`show`: auto or house), so a dashboard can show
    the lights while someone previews. Both feeds share one frame number,
    so a client that switches always gets a new frame. Each feed is only
    rendered while someone wants it. The last preview frame is dropped
    when the preview ends, so the next preview doesn't open on a stale
    frame.
60. **Push to live copies, then removes.** `Map.Promote` pushes each
    preview layer onto the house stack (bottom first, keeping order, look,
    lifetime and seed) and only then removes it from the preview, so a
    failure part-way leaves nothing lost. A `for` lifetime restarts, since
    the house layer is new.
61. **The scene is a drawing.** It takes slot 0 of `Layout.Plans` with
    scale 1, so pixels, runs and nodes keep pointing at their drawing by
    index and the solver is unchanged. With a scene, `plans:` and runs'
    `plan:` aren't loaded at all. `plan.Point` gained `Z`; SVG points have
    `Z = 0` and pixels on a plan get the plan's `z:`. A scene run that no
    `model:` names is a warning, since it usually means a renamed run.

### The new UI

Numbered by slice, so slices built side by side never collide.

- **F1a.1. The page finds everything through `<base>`.** The server rewrites
  `<base href>` and the API meta tag per request, with relative paths
  only, and the client builds no absolute path. A proxy's prefix
  survives because nothing names it. `/v2` without the slash redirects
  with a relative `Location`. A missing file under `assets/` is a 404,
  never the page, so a stale tab fails loudly rather than parsing HTML
  as a script.
- **F1a.2. Types are generated by reflection** from `uiapi.Wire` (the
  top-level types; the ones they refer to follow). The JSON encoding
  decides the shape: omitempty or omitzero makes a field optional;
  without them a pointer, slice or map is `T | null`, because the encoder
  sends null for a nil one; `time.Time` is a string. A test marshals the
  zero value of every wire type and checks each null against the types.
  A type may not take the name of a TypeScript built-in (`Error`,
  `Location`, …), which would hide it in the client, nor have its own
  `MarshalJSON` or `MarshalText`, whose fields are not what is sent.
- **F1a.3. No `@types/node`.** The dev dependencies are fixed at six, so the
  few Node APIs the tests, tools and Vite config use are declared in
  `ui/types/node.d.ts`. Add to it when a test needs another.
- **F1a.4. The first-load size** is everything the built `index.html` makes
  the browser fetch before the page runs (the page, its module script,
  the modules Vite preloads with it and its stylesheets), gzipped, with
  every font file those stylesheets give for Latin text at its size on
  disk. Code behind `import()` does not count. It is a number to watch,
  not a limit (decision 23, the owner: "only as a trigger that we may
  want to look at code duplication or efficiency"): `ui/tools/first-load.ts`
  prints it on every run, and past 300 kB adds a line that it is worth a
  look for duplicated or eagerly loaded code, which `check.sh` carries
  into its last line; the size alone never fails. The check that fails is
  `ui/tools/chunks.ts`, run in the same step, on the mistake itself: the
  desktop, the show editor, the Workshop, /kit and the house load only
  when used, and three.js only in the house's chunk.
- **F1a.5. End-to-end tests and `dev.sh` never write to `examples/`.** Each
  copies the site's data folder into a temporary directory and deletes
  it afterwards. They pick free ports at start, so several runs can
  share a machine, and they reach only fakes on loopback or nothing.
- **F3a.1. The frame feed is `internal/frames`.** The frame message, the
  capture into display RGB, subscription ranges, the newest-frame feed
  and the per-viewer pacing moved out of `internal/mapview` unchanged, so
  the new UI's socket sends exactly the bytes `/api/map/ws` sends. The
  live map keeps `Snapshot`, `Range` and `OutputPower` as aliases, and its
  preview render. The house-frame capture is `frames.CaptureHouse` (slice
  F3b moved it out of the live map): each feed has one, on `App.OnFrame`,
  with its own rule for who wants frames, so the new UI gets house frames
  with no old page open. The compatibility test compares the live map's
  replies and frames with the last release's.
- **F3a.2. The site document is worked out from lights.** `GET
  /api/ui/v1/site` (`uiapi.Site`) is built once per config generation.
  Places, strips and zones are compared by the lights they hold, so two
  places with the same lights are one. A place is named by the target a
  look takes (an area id, `run:<strip>` for a strip that is no named
  place, `all`), and "everything" is the named place with every strip's
  lights if there is one. Bookkeeping areas (`status-…`, `_…`) are left
  out. Every place id the document gives (a place, a column, a rung, a
  strip's own place) is one a look's place set takes in `Targets` or
  `Except` (E0), and the engine's lights for it are its `spans`. The
  document says nothing about where looks are; the client reads a look's
  set and these places. Each place carries its lights as id ranges
  (`spans`), the only exact account of a place that is part of a strip;
  such a place lists that strip under `partial`, and is a place to put a
  look but never a column or a rung.
  - *Ladder.* A strip's ladder is the strip, the named places made of
    whole strips that hold all of it and lie inside its zone (the
    smallest zone it is wholly in), the zone, any zone holding that zone,
    then everything, smallest first, places with the same lights merged
    into one rung, and each rung holding every light of the rung before.
    So a tap only widens: a place with part of any strip is never a rung
    (a rung's lights are whole strips), nor a place that spans zones, nor
    one that overlaps a smaller rung without holding it. The strip's
    column is always on its
    ladder unless the column reaches outside the strip's zone (such a
    place can't lie between the strip and its zone): a place that neither
    lies inside the column nor holds it is left out of that strip's
    ladder, so the chain goes through the column.
  - *Columns.* One division of the whole house's strips, so a place that
    spans zones is a column under every zone it touches or under none:
    the candidates are named places made of whole strips that hold no
    zone whole, taken smallest first (places inside one zone before ones
    that span zones, then fewer strips, fewer lights, config order) unless
    they share a strip with one already taken. A strip left over is a
    column of its own. `Site.columns` is the whole division, in strip
    order, so a strip in no zone has a column too; each zone lists the
    columns with strips in it, in strip order. The places overlay (E7)
    will be able to override this.
  - *Zone of a strip.* The smallest zone it is wholly in, else the
    smallest with some of its lights.
  - *Stand-ins.* A controller or strip whose id starts `unassigned-` is a
    config's stand-in for strips no controller feeds yet; it is named
    without the prefix and marked `unassigned`.
  - *Condition.* A strip's condition is the scene model's status:
    `inop` is `not_wired`, `repair` and `replace` are themselves, none (or
    no scene model) is `working`, and anything else recorded is read as
    `not_wired`, as the live map hides it too.
- **F3a.3. Generation-pinned reads.** The site, geometry and scene take
  `?gen=N` and answer 409 `gen_changed` once the config has been
  reloaded past N, so a client never pairs one generation's geometry with
  another's site. Each reply has an ETag from its content and
  `Cache-Control: no-cache`; generations restart at 0 with the server,
  so a generation number alone is no cache key. `If-None-Match` is
  compared weakly and may list tags. A reload changes the scene's URL
  and the geometry's generation field, so the site document names their
  content too (`scene.version`, each plan's `version`,
  `geometry_version`, the last without the generation field): a client
  that already holds that content skips fetching it again. Drawings are
  read once per generation, so `/scene` serves what that generation was
  built from. A site document that can't be encoded (a NaN in the
  config, say) answers 500 `site_unencodable` and is logged once per
  generation.
- **F1b.1. One file of tokens.** Every color, type size, spacing step,
  radius and duration is a custom property in `ui/src/styles/tokens.css`,
  ported from the mockup system (`ui.css`, `desk.css`) with its names.
  Nothing else writes a color or a font size; a component names a token.
  A color that comes from data (a look's own colors) reaches CSS through
  a custom property set inline, never as an inline `color` or
  `background`.
- **F1b.2. The style rules are a check, not a convention.**
  `ui/tools/style.ts` runs in `check.sh`: no color literal outside
  `tokens.css`, no font size outside the six styles, no faded text.
  - A font size or line height names a `--type-…` token that exists in
    `tokens.css`, and only `tokens.css` declares one (or a `--weight-…`,
    `--text` or `--display`); `tokens.test.ts` pins what that file may
    hold. A family is `var(--text)` or `var(--display)`; a weight is one
    of the three `--weight-…` tokens.
  - Text is drawn in an opaque text or meaning token (`--t1`…`--t3`,
    `--step-…`, `--dis-text`, `--on-…`, `--real`, `--screen`, `--warn`,
    `--bad`, `--ok`), `inherit` or `currentColor`, and one of those is
    redefined in a scope only as another of them. `opacity` (and
    `fill-`, `stroke-`, `stop-opacity`) under 1, any `filter` but `none`,
    `var(--hover)` and `var(--press)`, an SVG `fill` or `stroke` in a token
    with alpha (SVG text takes its color from `fill`), and a `color` in any
    other token (an icon in `--idle`) need a `/* not text: … */` comment saying what
    they dim or draw, because the review's `measure.js` reads a text's own
    color and cannot see a fade. The escape is on trust: a slice review
    runs `grep -rn 'not text' ui/src` and reads each one.
  - In TypeScript the one inline style is `style={vars({ '--name': v })}`
    (`ui/src/styles/vars.ts`): custom properties only, used by the
    stylesheet with tokens. `el.style` is written only with
    `setProperty('--…')`. An SVG paint, opacity or type attribute is
    `none`, `currentColor` or `url(#…)`; anything else is styled from the
    element's stylesheet. A color from data is built with `cssColor()`
    (`ui/src/styles/color.ts`, the one file allowed a color function).
    The renderer reads a token with
    `parseColor(getComputedStyle(el).getPropertyValue('--lit'))`, never a
    `0xffb62e`. A gradient of fixed colors, such as a hue wheel, is a
    token in `tokens.css`.
  - `base.css` puts every bare element on the scale and in the tokens
    (`small`, `h6`, `kbd`, a link, a placeholder, a disabled `select`, …)
    and leaves a bare control with no surface of its own and `--real` as
    its accent; an end-to-end test checks some sixty elements as Chrome
    computes them. No italic is shipped, so `em`, `i`, `sub` and `sup`
    draw as the text around them; emphasis is semibold.
  - Living with the rules: a component may have props named `color`,
    `fill` or `opacity` (`<Chip color="warn">`), since the attribute rule
    reads elements (lowercase tags) only. A property named `style` on an object
    (`look.style`) is fine; writing `el.style.x` or `el.style[…]` is not.
    A number like `0x100000` that is not a color still reads as one;
    write it in decimal. A transition's start state that fades words for
    a moment (a sheet fading in) takes the comment and names the
    transition: `/* not text: the sheet's entrance, --dur-sheet */`.
  - Disabled is a quieter surface and a reason, never faded words.
- **F1b.3. No `font` shorthand.** It resets `font-feature-settings`, and
  with them the tabular numbers the page turns on. The six styles in
  `type.module.css` are longhands; a component uses a class or
  `composes:` one.
- **F1b.4. The fonts ship with the app.** Inter and Red Hat Display, from
  their own releases (`ui/third_party/fonts/README.md`), loaded with
  `url()` only, never `local()`, so every device draws the same letters
  and no request leaves the host. Inter is split by `unicode-range` into a
  Latin file and a rest file, so a first load fetches about 22 kB per
  weight; Red Hat Display, whose license reserves its name, is shipped
  unmodified. Three weights: Inter 400 and 600, Red Hat Display 700.
- **F1b.5. Type in rem, spacing in px.** The six styles scale with the
  user's text size; the layout's spacing does not. Under reduced motion
  every duration token is `0s` and pressed does not scale, so code must
  not wait for a `transitionend` that will not come.
- **F1b.6. Mockup sizes outside the six.** The mockups' components use
  14, 16 and 18 px and lines of 15, 16 and 17 px, and some pages larger
  display sizes; the build uses the six styles only. The controls kit (F6)
  builds from this table; its review compares widths with `d-states.png`
  and accepts a few pixels.

  **Heights.** A line of text inside a control of fixed height (a 32 px
  chip, a 44 px token, a 52 px row, a 124 px tile) takes its style's own
  line height, and the control keeps its height: the box sets the height,
  not the line. So `m`'s 18 px line in a 32 px chip, `d2`'s 28 px line in
  a 44 px token and `d1`'s 34 px line in a 110 px button change no
  height. Text that flows or wraps outside such a box (a legend, a
  paragraph) takes the style's line, and may sit a pixel or two looser
  than drawn.

  | Mockup | Where | Build as |
  |---|---|---|
  | 600 16/20 | the 52 px button (`.btn`) | `b` size and line (15/20), semibold |
  | 600 14 | the 36 px button (`.btn.sm`) | `m` (13/18), semibold, like a chip |
  | 600 14/18 | a favorite (`.fv`); a list row's name (`.lrow .nm`); the Health page's side list (`.nav a`) | `m`, semibold |
  | 600 13/16 | a chip, a pill button, a segment, the where-it-goes line (`.ctx`), a travel tile (`.tvg .tv`): one line in a fixed-height control | `m`, semibold, in the control's height |
  | 400 13/16 | a list row's second line (`.lrow .sub`), the studio's legends (`.dock .lgd`, `.stagekey`), which wrap | `m` (13/18) |
  | 13/17, 13/15 | the stack's names (`.sgrid .nm`) | `m`; two lines fit the 34 px row with `line-height: 1` |
  | 500 12/14, 12/18 | the stack's column names (`.sgrid .al`), small captions | `cap` size and line (12/16), without its case and tracking |
  | 400 14/18 | a look on one line, the red line, the command bar, a look card's second line | `m`, in `--t1` where the mockup has it |
  | 700 14/18 display | the percentage on a look on one line (`.lk1 .pct`) | `m` size and line, with `.num` |
  | 600 16/22 | a look card's name (`.lk .nm`) | `h` (17/22) |
  | 400 14/22 | "on Porch" beside it (`.lk .on`) | `m`, on the card's 24 px row |
  | 700 16/22 display | a card's percentage (`.lk .br .pct`) | `h` size and line, with `.num` |
  | 700 18/22 display | the brand | `h` size and line in the display face, bold |
  | 700 in the text face | `.wm` | 600 |
  | 500, any size | `.over`, `.sgrid .al`, seven pages | 400, or 600 where it is a label |
  | 20/24, 24/28, 26/30 display | try-on's sentence tokens, Health's tiles, the state sheet's titles | `d2` (22/28), inside their fixed boxes |
  | 34/36 display | Calibrate | `d1` (30/34), inside its fixed box |

  Any style may be set in any of the three weights and either family;
  12 px text that is not a capital label uses the `cap` size and line
  without its case and tracking. Try-on's tokens grow about 10% wider at
  22 px: P3a shows that sentence with the 40-character look name. Eyes
  up's 96 px and 44 px numbers (P6b) need a named exception: a new size in
  `tokens.css`, with `tokens.test.ts` changed and the reason written
  there, decided in that slice and never in a component.
- **F1b.7. Tokens F6 still has to place.** The mockups' control heights
  (52, 44 and 36 px buttons, a 32 px chip, 40 and 52 px rows), icon sizes
  (18, 22 and 26 px at a 1.75 stroke), and the state treatments of a
  picture of light (grayscale at half opacity when disabled or stale, a
  covered cell at half, a not-wired cell's dots at 0.32, a ribbon's glow
  at 0.38) are not tokens yet. F6 makes them tokens, and each use still
  carries its `not text:` comment: a filter or an opacity dims whatever is
  inside, so the comment says it is a picture and not words.
- **F1b.8. Where the static rules stop.** The style rules and the
  dependency check read the source as written. They guarantee that no
  color, size, weight or family is written as a value outside
  `tokens.css`, that every `var()` names something that exists, that text
  colors are opaque text or meaning tokens, that every fade or filter
  says what it dims, that inline style is custom properties only, and
  that nothing is imported or loaded from outside the four packages and
  this host. What they do not see falls in two groups:
  - **The rendered sweep catches** (`ui/e2e/sweep`, slice F4c) exactly
    what F4c.2 lists, each with the planted rows that prove it: among
    them a size or color set at run time, text under 12 px, contrast
    against the pixels painted under the words, faded, filtered and
    scaled text, and a font file outside the Latin set. What it does not
    see is F4c.6.
  - **Neither sees**, so the slice review looks by name: text or color
    drawn on a canvas or in WebGL (`ctx.font = '600 14px Inter'`,
    `new Color('white')`), `mix-blend-mode`, and a mask over words. F4b's
    and any canvas slice's reviewer greps `new Color(`, `.font =`,
    `globalAlpha` and `mix-blend-mode`.

  Each case found by deliberate effort is a review finding, not a reason
  to grow the checker without end.

- **F4a.1. One route table, one small router.** `ui/src/app/routes.ts`
  is every path in plan 3.4 with how each shell shows it (the phone: a
  tab, a screen, a sheet, a task screen or "a desk job"; the desktop: the
  studio, the show editor or a Workshop page), its parent for closing,
  the ids it names and the query it reads. `paths.ts` splits a URL into
  segments and decodes each on its own, so an id with a slash survives
  and a malformed escape never throws. `router.ts` is `pushState`,
  `popstate` and `useSyncExternalStore`; links are React Aria's `Link`
  through its `RouterProvider`, so a modified click is the browser's. No
  router library.
- **F4a.2. `<base>` is pinned at boot.** The server writes `<base href>`
  relative to the URL it served ("../../" at `/v2/look/12/more`).
  Read against the next `pushState` URL it would point somewhere else,
  so `startRouter()` rewrites it once to the absolute mount. Every link,
  API call and lazy chunk then resolves the same at any depth and under
  any proxy prefix, and `navigate("/looks")` cannot leave the mount.
- **F4a.3. History knows its depth.** Each entry the router makes carries
  `idx` (0 is where the app was opened) and the scroll it was left at. A
  sheet or task screen closes with `history.back()` when the app opened
  it and replaces itself with its parent when it was opened from a link,
  so closing never leaves the app; Back restores the scroll. Going where
  the app already is (a tap on the current tab) replaces the entry, as a
  browser does for a link to the current page.
- **F4a.4. Focus follows the screen, not the data.** Moving to another
  screen (a new path whose screen differs; a sheet keeps the screen under
  it) asks for focus on the new screen's `Heading`, which takes it when it
  mounts, so a lazy screen that arrives late still gets it. A page that
  learns after loading that its id does not exist does not move focus.
  The document title is the page's name, then "Glowstack".
- **F4a.5. Two shells, the desktop lazy.** `app/App.tsx` picks the shell
  from `(min-width: 900px)` and `?shell=` (kept in `sessionStorage` for
  the tab). The phone shell is in the first load; `studio/DesktopShell`
  is `lazy()`, and inside it `show/` and `workshop/` are lazy again. The
  narrow and full desktop arrangements are one component under a 1280 px
  media query. `/card` and `/kit` have no shell.
- **F4a.6. The connection is one seam.** The shells read the connection
  through one function, `useLink()` in `ui/src/api/connection.ts`:
  `connecting`, `open` or `lost`, and since when. `LightsGate` and the
  reconnecting bar call nothing else. It reads the socket's store
  (`api/store.ts`, its status), as plan 3.4 says ("the store says so"):
  the socket (`api/socket.ts`, slice F3b) is the only thing that sets it,
  and it keeps the moment the link was lost across its tries. Until F3b
  landed, a stand-in asked `GET /server` with a 5 s limit; F3b replaced
  it and kept the limit, on the request for a session (F3b.11).
- **F4a.7. Nothing a route draws is outside the gate.** `LightsGate` is
  the provider, and `App.tsx` puts it around both shells and the routes
  with none, so a sheet (a `<dialog>`, in the top layer) is inside it like
  everything else. `useLights()` gives `live`, `stale` and a `reason`, and
  throws outside the provider. A control that changes the lights renders
  disabled with the reason when `live` is false, so a change is never
  queued or sent late. A route's content (a screen's `<main>`, a sheet's
  panel, the card) is wrapped in `GateRegion`, which reads the gate, takes
  the stale treatment (`--t1` to `--step-t1`, and `color` set again so
  inherited text steps down too) and marks itself `data-gate`. The
  end-to-end test checks on every route, in both shells, that the screen
  and any open sheet are inside a live gate. `ConnectionBar` is a live
  region that is always on the page and sticks to the top of the window;
  an open sheet has its own at its top, since the modal backdrop covers
  the column's.
- **F4a.8. Ids are checked where they can be.** `app/check.ts` looks up
  a place or strip in the site document (fetched only by a route that
  names one) and a view in the fixed list; a miss is the not-found screen
  for that kind. Looks, shows and health tiles come with the socket's
  topics, and their screens check them when built.
- **F4a.9. Placeholders have shapes.** A route whose screen is not built
  draws its name, one line and its loading shape (`app/Shape.tsx`), and
  nothing links to it (the end-to-end test checks every link on every
  route). Later slices replace a placeholder with the screen and keep the
  shape as its loading state.
- **F4c.1. The sweep is `measure.js`, never weaker.** The review
  skill's `measure.js` is where the council's measured facts come from,
  and it is private, so the sweep is a port of it, not an import:
  `ui/e2e/sweep/inspect.mjs` carries its in-page checks (sideways scroll,
  clipped text, contrast, text under 12 px, small controls, unnamed
  controls, Tab stops with no ring) with its logic, and every number in
  `THRESHOLDS`. The version ported is the one of 2026-11-10 that came
  with the review's second rubric: it measures each route as it first
  loads, after 2.5 s, at 390 × 844 with touch and 1440 × 900.
  `ui/e2e/sweep/thresholds.test.mjs` holds that version's numbers and
  fails if the sweep's are looser (a smaller minimum, a larger slack, a
  shorter wait), and fails if a check writes a number of its own; it runs
  on every commit without a browser. On F4a's routes at 390 and 1440 the
  sweep's counts equal `measure.js`'s, column by column (62 screens, 744
  counts, at F4c). When `measure.js` changes, port the change and update
  the test's copy in the same commit.
- **F4c.2. What the sweep guarantees, and the rows that prove it.** The
  sweep measures every route at 390 and 768 (touch, 44 px controls) and
  1024 and 1440 (24 px), each at 100% and 130% root size, with and
  without reduced motion; at the edges 320, 899, 900, 1279, 1280 and
  1920, at 100% and 130%; and loaded under 130% and reduced motion from
  the start, at 390 and 1440. Its test table is
  `ui/e2e/sweep/plants.mjs`: each row is one thing planted (or nothing),
  and the exact screens, by width and setting, where each check must
  report it. `ui/e2e/sweep-planted.test.mjs` fails if a check is reported
  anywhere else, or missing from any listed screen. A row found
  everywhere whose defect stays in its own subtree is measured in a box
  of its own on one tall board, at 390 and 1440 in all four settings,
  each finding attributed to its box, nothing allowed outside a box; a
  row whose findings depend on the screen goes through every width,
  setting, edge and load from the start, alone on its page; a row about
  the page as a whole is alone at one screen. Each row's verdict agreed
  with the one-page-per-row test it replaced, and the sideways and faded
  checks taken out turned the same rows red in both. And
  `ui/e2e/sweep/guarantees.test.mjs` fails if a sentence below names a
  row that does not exist or a row is named by no sentence. Each
  sentence below holds wherever its rows say, and nowhere is more
  claimed: a miss on one of them is a defect in the sweep. Everything
  else is F4c.6's, and the reviewer's to look at.
  1. A page with nothing wrong reports nothing at any screen: text and
     controls on the thresholds (12 px, 4.56 to 1, a 44 px link), black
     words over a white canvas, picture or layer inside a black box,
     light words on a dark gradient, over a dark canvas and in a
     `color-mix()` color, a word with its own background inside a
     paragraph, turned and upside-down words, hidden words (small and dark,
     and over shown ones), words running under a bar at the bottom of a
     page that scrolls, motion that stops under reduced motion beside
     light that does not, and a tall gallery of controls in every state
     (words on fills with icons, captions, disabled words, spinners that
     turn, fills that change with a transition, a chip whose color pulses
     under its words), measured beside the other rows, which on the GPU
     read as low contrast before C3. Rows: `clean`, `cleanCanvas`,
     `cleanImage`, `cleanLayer`, `cleanPixels`, `cleanInline`,
     `cleanRotated`, `cleanHidden`, `cleanBottomBar`, `calm`,
     `cleanGallery`.
  2. A page wider than the window it was given is reported at every
     screen where it is wider, including where a touch browser widens its
     layout viewport to the page or shrinks the page to fit, which
     `measure.js` misses. Rows: `sideways`, `narrow`, `shrunk`,
     `shrunkContrast`.
  3. Text cut off by its own box is reported, whether by overflow, an
     ellipsis or a line clamp, and only at 130% when only 130% cuts it.
     Rows: `clipped`, `ellipsis`, `clamp`, `clipped130`.
  4. Text under a `clip-path` is reported, whether the clip path is the
     text's own or a block's around inline words (how much it hides is not
     judged). Rows: `clipPath`, `clipPathAncestor`.
  5. Text something is drawn over as the page loads is reported: a bar
     at the top of the window, a panel, another text. Something is drawn
     over words only where it hides them: other words' glyphs, or an
     element that paints solid there (an opaque background color, or
     gradients whose every stop is opaque) or blurs what is behind it
     (a backdrop filter), with nothing up to the root making it
     see-through. A transparent box over words is no cover. Only the part
     of a line its overflow clips leave painted is looked at (as in 19):
     words scrolled out of a panel are not covered by what lies beyond
     it, nor is a sliver of two pixels or less left at a scroller's edge
     (WP8). Rows: `stickyTop`, `covered`, `overlap`, `clearOverTop`,
     `scrolledAboveCrossed`, `scrolledSliver`.
  6. Sibling texts that overlap are reported, each text by the part its
     overflow clips leave painted (WP8: a panel or the stack scrolls
     beside other text). Rows: `overlap`, `scrolledAbove`,
     `scrolledAboveCrossed`.
     What is drawn above words removes from their reading exactly the
     region where it hides them (item 5's test), in both dimensions; what
     it does not hide is still read. So a narrow element over low-contrast
     words leaves them reported, words whose foot runs under a tab bar
     are read from the rest (WP4 review 1, M6), and a transparent or
     partly transparent footer over low-contrast words leaves them read
     and reported; an opaque one over all of them leaves nothing read
     (review 2, R3). Paint that cannot be told (an image, a color not
     parsed, a sized background) hides nothing, so the words are kept.
     Rows: `narrowOver`, `cleanFootUnderBar`, `footerClear`,
     `footerHalfClear`, `footerOverFoot`, `footerOverAll`.
  7. Text under 4.5 to 1, or 3 to 1 when large, is reported, judged
     against the pixels painted under its words with every text hidden,
     whatever painted them: a solid color, a color set by a script, a
     `color-mix()` color, a gradient (at 4.496 to 1, and large text at
     2.9998 to 1), a canvas, a picture, a layer that takes no pointer
     events, a pseudo-element. Only the pixels each line of the text's own
     words covers are read, rounded inward, so a child's background
     between its runs is not taken for its own, and only from pictures
     that pass the consistency check of sentence 18. The comparison is
     before any rounding. A line its ancestors' overflow cuts is read as one the
     window's edge cuts: where its words show in the pictures (any ink of
     theirs appears and goes), the part left is read, however small, and a
     low one is reported. A cut text none of whose ink shows in any picture
     (only the space above its letters is left) is not judged at all, by
     its pixels or by its styles, whatever they say (WP8; review 1, M2;
     review 2, S1). Words drawn in their backdrop's color, not cut, are
     still reported low. Where a touch browser has shrunk the page, the pixels
     are not read: the other screens still report it, and on the shrunk
     screen `measure.js`'s estimate from styles decides. Rows: `contrast`,
     `light`, `runtime`, `mixOpaque`, `gradient`, `gradientEdge`,
     `gradientLarge`, `canvas`, `image`, `layer`, `pseudo`, `inline`,
     `shrunkContrast`, `shrunkStyle`, `alpha`, `alpha20`, `mixAlpha`,
     `scrolledSliverTop`, `scrolledInkLow`, `scrolledInkGood`,
     `scrolledBlankLow`, `sameColorLow`.
  8. Faded text is reported whatever contrast it keeps: an opacity of its
     own or an ancestor's, or a color with alpha. Rows: `faded`,
     `fadedOwn`, `fadedAncestor`, `alpha`, `alpha20`, `alpha80`,
     `mixAlpha`.
  9. Text under a `filter`, its own or an ancestor's, is reported. Rows:
     `filtered`, `filteredOwn`.
  10. Text drawn smaller than its size in either axis is reported: a
      transform's scale, `scaleX`, `scaleY`, the `scale` property, `zoom`;
      a rotation is not a shrink. Rows: `scaled`, `scaledX`, `scaledY`,
      `scaleProperty`, `zoomed`, `cleanRotated`.
  11. Text under 12 px is reported, including text a page makes small only
      when it starts under reduced motion, on the two loads made that way.
      Rows: `small`, `small11`, `smallAtBoot`.
  12. A control under 44 px at the phone widths, or 24 px at the desk
      widths, is reported where it is that small, and a 30 px one only at
      the phone widths. Rows: `target`, `targetPhone`, `targetMid`.
  13. A control with no name, a button or a link, is reported. Rows:
      `unnamed`, `unnamedLink`.
  14. A Tab stop with no visible ring is reported in every setting at
      every width, and only at 130% when only 130% loses it, among the
      first 60 Tab stops of a route (`THRESHOLDS.tabStops`, as
      `measure.js` walks them): a stop after the sixtieth is not read.
      `/kit` has about 180, and its whole walk is `kit.test.mjs`'s, at
      390 and 1440 px, by the same reading of a ring. A ring is
      visible only when its color has alpha and reaches 3 to 1 against
      what is behind it, so a transparent ring, or one the color of the
      page, is none; a ring drawn as a box shadow is one; the browser's
      own ring (outline-style auto) is one while its color has alpha.
      Rows: `ring`, `ringClear`, `ringUnseen`, `ringAutoClear`,
      `ringShadow`, `ring130`. Its limits: an auto ring is held by its
      alpha alone, so an author's auto ring in the page's own color
      passes; what is behind a ring is a flat fill, the parent's (a ring
      outside) or the element's own (a ring inside), so a ring that
      straddles the element's edge, one over a sibling, an image or a
      gradient is not read as drawn; and the read waits out a transition
      of the ring itself, not one of the fill behind it.
  15. Under reduced motion, a running animation of anything outside
      `[data-light]`, a canvas included, is reported, at every screen
      measured under reduced motion. Rows: `moving`, `movingCanvas`,
      `calm`.
  16. A font file outside the Latin set, and a console error, are
      reported for every load, the two loads made under settings from the
      start included. Rows: `rest`, `error`.
  17. A screen is measured only once it has rendered: before a load is
      first measured, the sweep waits, at most 8 s, until the page shows a
      text or a control and its structure has held still for 300 ms. A
      page whose content arrives late is measured with it; a screen with
      no text and no control, and the first screen of a load whose page
      shows content but has not held still in time, are reported
      incomplete, which fails the run. Rows: `delayed`, `empty`,
      `unsettled`.
  18. Measuring contrast changes nothing a page shows but its words
      and whatever is drawn in their `color`, whose reading is therefore
      not evidence (C3.2, its limit): no transition or animation is started, ended, paused,
      resumed or restarted, whatever state it is in, and each is read as
      it stands at that moment. The words are hidden and the window is
      pictured; shown and pictured; hidden and pictured again. A text is
      read from the last picture only where the pictures followed both
      changes under its words, a consistency check (C3.1): it catches a
      picture that lags behind the words, not a fault that keeps the same
      wrong tile under them while they come and go (F4c.6). One that
      fails is tried again, up to three times, and then its screen is
      reported incomplete (which fails the run) and it keeps its style
      estimate. Words that show in no picture are read only to be
      reported low: if they read well, the screen is incomplete, unless
      the window's edge cuts them off, which leaves them unread like
      words off the window. A transition of the words' own color would be
      ended by hiding them, so then nothing is changed, the screen is
      incomplete, and its contrast is judged from styles. White words on
      a backdrop a transition or an animation is slowly taking from white
      to black are reported low at every screen, read from the pixels as
      it stands, and every other state (running, paused, delayed,
      finished, endless, stopped by reduced motion, on the words' own
      element) is `ui/e2e/sweep-motion.test.mjs`'s, which also checks that
      every animation on the page is the same before and after. A
      backdrop a script repaints every frame is read as it was pictured;
      words that move while they are read (the page reflows), from the
      moment they are measured to the last picture, are read again where
      they then are;
      words wholly under a layer that takes no pointer events show in no
      picture, read well, and make the screen incomplete; and the
      gallery, with its transitions, spinners and pulsing chip, is read
      clean. On the GPU every page is measured in a browser of its own.
      Rows: `midAnimation`, `midTransition`, `repainted`, `reflowed`,
      `reflowedOnMeasure`, `layeredOver`, `cleanGallery`.
  19. Text none of whose words is painted is not on screen, and is
      treated exactly as text scrolled out of the window: not measured,
      not a finding, and not counted as a passed reading. A fragment of
      its words (one of its text's client rects) is not painted only
      when it is wholly outside the window, or when an ancestor that
      really clips (its computed overflow on that axis is not visible)
      leaves none of it inside the clip: the
      padding box, grown by overflow-clip-margin where the overflow is
      clip, placed through the transforms from the box the browser
      reports. A clip that cannot be placed as a rectangle (under a
      rotation, a skew, a flip or a 3-D transform) is not applied, so a
      doubt keeps text measured. Inline and table-part boxes, the root,
      and a body whose overflow goes to the window do not clip; an
      absolutely positioned box escapes the clips inside its containing
      block, and a fixed one escapes them all. Text partly painted is
      measured on the part that shows. Anything else over or near the
      words (a fixed strip one pixel across) changes nothing here. The
      two copies of this test, for what is counted and for the pixels
      read, are the same code (`ui/e2e/sweep/shown.test.mjs`). Each way
      it is planted has a low-contrast row and a fine one: past a box
      that does not clip, in a clipping box scaled twice, inside a grown
      clip, crossed by a fixed strip, partly inside a scroller (all
      measured), and wholly clipped by a scroller, a scaled box and a
      grown clip (skipped). The text's own box is not one of its clips:
      the visually-hidden label's one-pixel box would leave a pixel that
      shows nothing (Tonight's sweep). Rows: `scrollerHidden`, `scrollerShown`,
      `scrollerHalf`, `scrollerFine`, `paintedVisibleLow`,
      `paintedVisibleFine`, `paintedScaledLow`, `paintedScaledFine`,
      `paintedMarginLow`, `paintedMarginFine`, `overlappedLow`,
      `overlappedFine`, `unpaintedScaled`, `unpaintedMargin`.
  20. Every control is measured for size the whole page down, not only
      in the window, and a disabled one too: a control is as large
      whether or not it is enabled. Stricter than `measure.js`, which
      measures the enabled controls in the window. Rows: `targetDisabled`,
      `targetBelow`.
  21. A disabled control, anywhere on the page, says why: its
      `aria-describedby` names elements with words in them. A disabled
      group (`aria-disabled`) and a visually hidden native input count; a
      control waiting for what it asked (`data-pending`, `aria-busy`) is
      busy, not disabled for a reason. It cannot tell a wrong reason from
      the right one. Rows: `undescribed`, `undescribedGroup`,
      `undescribedEmpty`, `cleanDisabled`.
  22. The document's title is the one the route should have, exactly,
      and so is the heading shown (an open sheet's, else the screen's
      first `h1`), where the caller names one: the sweep is told what
      each screen should say by `expect` (for the app, `ui/e2e/sweep/app.mjs`,
      from the app's own route table and page rule), and refuses to run
      without it. Rows: `untitled`, `misheaded`.
  23. Every link that leaves the page (a link to a place in the page is
      not) goes where the caller allows: for the app, only to the screens
      built so far. A screen that must lead on shows the link it needs,
      saying what it should: for the app, a screen that is not there, and
      a desk job on the phone, lead back to the mount in their shell's
      words. Rows: `deadLink`, `noWayOn`, `wayOn`, `wayOnHidden`,
      `wayOnWords`.
  24. The screen (`main`) and an open sheet's heading are inside the
      gate (`[data-gate]`); that the gate opens is the readiness wait's
      (guarantee 17). Rows: `ungated`.
  25. A screen is read, not the owner-tools-off gate in its place:
      the gate shown on a route that did not ask for it (`?tools=off`)
      is a finding (FX3b: a setting kept on the device once showed the
      gate where Calibrate was asked for, and the sweep read the gate as
      Calibrate's screen). Every load starts in a fresh browser context, so no
      setting is kept from one route to the next. Rows: `toolsGated`.

  Not in the table, so not guaranteed: a text color the browser gives in
  a form nothing here reads is reported as such (no color has been found
  to plant), and every route's errors from failed and 4xx requests, as
  `measure.js` collects them.

  `measure.js`'s own contrast check (from styles) is kept as it is, and
  its facts are the ones compared with `measure.js` (F4c.1); the sweep's
  verdict is the pixel reading, and the style estimate only where the
  pixels are not read (guarantee 7, and F4c.6).

  Each sentence was checked by removing what it claims, one change at a
  time, and running its rows: each change turned a row red (F4c review
  3's audit, listed in the slice's report; for sentence 18 and
  `cleanGallery`, C3's report). `cleanGallery` turns red without the
  browsers of their own only on the GPU, where the stale tiles are.
- **F4c.3. How the sweep runs, and what it costs.** Each route is loaded
  once per width in a fresh context, and measured once it says it is
  ready (`inspect.mjs`, `atRest`: fonts loaded, the gate live, the house
  drawn on a frame of the server's with nothing pending), not after
  `measure.js`'s fixed 2.5 s (changed in the UI tests' second pass, after
  a run with each way gave the same findings and the same facts on all
  1,020 screens); then measured in each of the four settings in place (the root font
  size, and reduced motion through the browser's emulation, which media
  queries and `matchMedia` listeners both see). The same load is then
  resized to the edges near its width (320 from 390, 899 from 768, 900
  and 1279 from 1024, 1280 and 1920 from 1440), which needs no new wait;
  the shell does not change across any of those resizes. A screen that
  reads reduced motion or the text size only as it starts would be caught
  by two extra loads under 130% and reduced motion from the start (the
  planted rows prove the sweep can); Glowstack's screens cannot be one:
  they ask for reduced motion only through `ui/src/styles/motion.ts`,
  whose answers follow it as it changes, and read layout only where they
  follow it, both held by `ui/tools/style.ts`. So the sweep of Glowstack's
  routes makes no such loads (since the UI tests' second pass; before,
  all 68 were measured and each equalled its in-place twin).
  The focus walk runs in every setting at every width, over a route's
  first 60 Tab stops: the first, at
  100% with motion, is `measure.js`'s own (its count is the Tab stops
  reported); each later one starts from the top of the page or of the
  open modal sheet, and every scroll is put back after it. Eight pages
  are measured at once (half the machine's threads, 2 to 8;
  `SWEEP_JOBS`), two to a browser (C2.6, C3.1): the sweep is given one
  browser and starts the others through the launch helper in the same
  mode, checks that each names the same renderer, and closes them after.
  In software mode, which is CPU-bound, they share the one browser. Each
  page has its own context, closed before the next starts.
  Every screen is screenshotted three times for its contrast (sentence
  18), and twice more for each further round of the check it needs. On the 31 paths
  of F4c's tip (930 screens) it took about 97 s on Chromium alone, about
  3.1 s a route, and grows linearly with routes; C3's report has the
  cost before and after C3. It runs
  inside `scripts/check.sh`'s end-to-end step, on the large site with its
  twelve standard looks on. For the inner loop, `SWEEP_ROUTES=looks,look/*`
  runs the test on some routes, and `ui/e2e/sweep/cli.mjs URL --routes …`
  runs them against `scripts/dev.sh --built --busy`; every item must
  match a route and a run with none fails, so a typo cannot turn the
  sweep off. A failure is the report: each finding once, with every
  width and setting it was seen at. WebKit is not run (Playwright here
  has none); `check.sh`'s last line says so.

  **Sessions.** Every page the sweep and `shots.sh` open is a screen to
  the server, and once the client holds a socket each is a session.
  Each tool holds at most **eight** at once: `parallel()` is half the
  machine's threads, at least 2 and never more than 8, whatever
  `SWEEP_JOBS` asks for, and each page's context is closed before the
  next opens. In `check.sh` every end-to-end file starts its own server,
  so no server sees more than eight from it; `check.sh` as a whole may
  hold about 25 pages across its separate servers (the sweep's 8, the
  planted table's 8 and the other end-to-end files'). Against one shared
  server (F3b's cap is 16 open sessions), one tool at a time leaves eight for
  a developer's and a reviewer's browsers; the sweep and `shots.sh` run
  against the same server at once would take all sixteen, so run them
  one after the other there.
- **F4c.4. `scripts/routes.sh` is the route table, filled.** It prints
  every concrete path for a running instance, from `ui/tools/routes.ts`,
  which reads `app/routes.ts` itself: one path per row with real ids
  (the longest-named place and strip, the longest-named look that is on,
  the first show), a row's query filled in as a second path when every
  key has a value, every view, `/?tools=off` and `/device?tools=off`, and
  one unknown path for the not-found screen. A new row is listed the day
  it lands; a row with a parameter or query the lister cannot fill fails
  it, so no screen escapes the sweep. It reads the server's documents as
  loosely as a real installation sends them: an entry with no name or an
  empty one is called by its id, as the app calls it; a missing list is
  empty; ids with spaces, slashes, commas or letters outside ASCII are
  one encoded segment each. With no look on, the look routes use an id
  that is not on (the "that look has ended" screen); with no show, the
  show route uses one that is not a show; with no saved look, the try-on
  query is left out. Health tiles are `power` until the health topic
  lists them. `--csv` is `measure.js`'s `--routes`.
- **F4c.5. `scripts/shots.sh` shows what moved.** `shots.sh BASE..TIP
  OUT` builds each commit in a throwaway clone, runs it on its own large
  site with the standard looks on, and takes every path `routes.sh`
  lists at the sweep's four widths (100% text, reduced motion, CSS
  animations stopped, full page) into `OUT/before` and `OUT/after`. It
  then compares the two in the browser, pixel by pixel (a channel must
  move by more than 8 of 255), and writes `OUT/changes.md`: the changed
  screens first, each with the share of pixels that moved and a picture
  of the change, then the new, gone and unchanged ones. The route table
  is this checkout's, but each commit's ids come from its own instance,
  so a row whose chosen id differs (another longest name, another first
  show) shows as one path gone and one new; read those pairs as one
  screen. Every shot's page clock says the same time (`SHOT_TIME`), so a
  sentence built from "now" is the same in every capture, and an element
  marked `data-volatile` (a time or count from the server) is painted
  over. A mask covers the element and not the room it takes: a value
  whose width changes still moves what follows it, so give it a fixed
  width or account for the change. With those, two captures of one build
  are identical, pixel for pixel. A screen that draws the live house will
  differ in its canvas; the picture of the change shows where.
- **F4c.6. What the sweep does not see.** A clean sweep says what F4c.2
  lists and nothing more. These are the reviewer's to look at by hand,
  and `measure.js` remains the measure the council uses:
  - **Anything after an action:** a hover, a press, a tap, typing, a
    sheet or menu opened by a tap, an error after a command, a state that
    comes later over the socket. Each route is measured as it first draws
    after loading and settling; that is why sheets are routes and `/kit`
    shows every state.
  - **Below the fold.** Only the visible window is measured; the sweep
    does not scroll a long page or `/kit`.
  - **A setting read once at start-up,** except on the two loads made
    under 130% and reduced motion, at 390 and 1440.
  - **Motion a script drives frame by frame,** which is not an animation.
  - **How much a `clip-path` or a mask hides:** a clip path is reported
    whatever it hides; a mask is not seen at all.
  - **A picture the GPU gets wrong the same way three times.** The
    consistency check (sentence 18) catches a picture that lags behind
    the words, but not a compositor that keeps the same wrong tile under
    them while they come and go. That was
    seen only with several pages measured at once in one browser
    rasterizing on the GPU, which the sweep's browsers no longer do
    (C2.6, C3.1); a browser given to the sweep from elsewhere is not
    checked for other pages.
  - **A layer drawn over the words that takes no pointer events:** the
    test for something drawn over text hit-tests, so such a layer is not
    seen as a cover. Where it hides the words wholly they show in no
    picture and the screen is incomplete (sentence 18); where it lets
    them through, its pixels are read as if they were behind the words.
  - **A backdrop that changes over time** (an animation, a transition, a
    script) is read at the moment it is pictured, not at its worst
    (C3.2).
  - **Text clipped by an ancestor's overflow** rather than its own box.
  - **The contrast of text under an open modal sheet or under something
    drawn over it:** its pixels are not read, and its style estimate is
    not proven by any row.
  - **A page whose structure is still changing after 8 s** is reported
    incomplete; one that shows a placeholder and keeps it still for
    300 ms before its content arrives is measured as the placeholder.
  - **Text in a pseudo-element, a placeholder, an image or a canvas, or
    drawn in WebGL**, and `mix-blend-mode` (F1b.8).
  - **`measure.js`'s guesses:** an accessible name is guessed from
    attributes and text, not read from the accessibility tree; any
    outline or box shadow counts as a focus ring.
  - **WebKit and real devices.** Chromium only.
- **C2.1. Every browser starts through one helper, with WebGL on the GPU.**
  `ui/e2e/launch.mjs` starts Chromium for the end-to-end harness, the
  sweep, `scripts/shots.sh`, `scripts/keyboard-check.js` and
  `ui/tools/icons.mjs`, and is the only file that names Chrome's GL
  flags (`ui/tools/gl-flags.test.ts` fails on a copy anywhere else, docs
  included). `GLOWSTACK_GL=gpu`, the default, asks ANGLE for hardware
  WebGL, then reads the unmasked renderer of a WebGL context: if none is
  made, or the renderer is a CPU one (SwiftShader, llvmpipe and the
  like), it closes the browser, starts it again in software and says
  why. `GLOWSTACK_GL=software` asks for SwiftShader outright. Every
  launch prints one line on standard error naming the mode and the
  renderer (`GL: gpu (gl-egl); renderer ANGLE (…)`); the sweep's report
  prints it under its summary, and each set of shots records it. A
  machine with no GPU, such as CI, needs no setting: it falls back. The
  review skill's `measure.js` and the mockup check in the private repo
  carry the same flags and switch in a copy of their own, since
  `measure.js` must run against any commit of this repo. Software WebGL
  was the rule before this; it cost the CPU every browser's drawing, and
  nothing needed it.
- **C2.2. gl-egl, by measurement.** Both ANGLE backends give hardware
  WebGL headless on an NVIDIA card (`GLOWSTACK_GL_BACKEND=gl-egl|vulkan`
  picks one). One full sweep in each mode, each alone, 31 routes and 930
  screens, on a machine with a load average near 50 from other work:

  | Mode | Wall | CPU, all | CPU, browser | Browser memory (PSS, peak) |
  |---|---|---|---|---|
  | software | 138 s | 912 s | 827 s | 1,161 MB |
  | gpu, gl-egl | 86 s | 209 s | 153 s | 804 MB |
  | gpu, vulkan | 97 s | 262 s | 194 s | 903 MB |

  gl-egl took a fifth of software's CPU and a fifth less than Vulkan's,
  with the least memory, so it is the default. The findings were the
  same in all three, fact for fact, the contrast read from pixels
  included. Two sweeps started at the same moment on gl-egl both passed
  with the same facts as one alone, in 97 s for the pair and 531 s of
  CPU between them (two alone: 172 s and 418 s).
- **C2.3. The one forced-software test.** `ui/e2e/gl.test.mjs` is the
  only place that renders in software on purpose: under
  `GLOWSTACK_GL=software` a WebGL canvas draws, read back from the
  screen (a context that drew nothing fails); with WebGL disabled
  outright, a page that needs it shows its fallback rather than a blank
  frame; and gpu mode on a machine with no GPU (the GPU process off, or
  Mesa's CPU renderer as the only GL) falls back and says so. The page
  is Tonight on the large site (F4b.10): the house draws its light in
  software, and with WebGL off it is the list of places and a line
  saying the picture needs WebGL.
- **C2.4. Screenshots compared with each other come from one mode.**
  Software and GPU rendering differ in antialiasing and rounding, so
  `shots.sh --compare` refuses two sets taken in different modes, or a
  set that does not record its mode; two renderers in one mode are
  compared, with a warning at the top of `changes.md`. Review evidence is
  taken in the default mode.
- **C2.5. Browsers may run side by side.** One tool holds one browser
  and opens a fresh context per page, at most eight at once (F4c.3); the
  sweep, on the GPU, holds up to four browsers with two pages each
  instead (C2.6, C3.1); the
  end-to-end files each start their own. Nothing serializes sweeps
  across checkouts: on the GPU two at once finish together in about the
  time of one, for about a quarter more CPU than two alone (C2.2).
- **C2.6. On the GPU, WebGL only: the page is drawn on the CPU.** In gpu
  mode the launch helper turns GPU rasterization and GPU compositing off:
  the house's WebGL draws on the card, the rest of the page is
  rasterized and composited on the CPU, and each launch's line says so
  (`gpu (gl-egl), pages drawn on the CPU`). The card's memory was the
  reason. Several work packages run their checks at once on one machine,
  and three full end-to-end runs at once exhausted the NVIDIA driver's
  memory and froze the desktop on it. GPU raster held every page's tiles
  and every screenshot's buffers on the card. Measured per browser
  (its GPU process): `/kit` at 1440 px held 128 MiB, and holds 11; full-page
  screenshots of it 310, now 11; the house at 390 px 29, now 15; eight
  pages in eight browsers 1,159, now 88. A full run, every file at once,
  rose 3.1 GB over the desktop's own and now rises about 1 GB (the
  sweep's pages two to a browser, C3.1), for about as much CPU.
  The sweep's facts are the same as on GPU raster, fact for fact on all
  952 screens and 136 loads. `SWEEP_VERIFY_STYLES=1` finds one
  disagreement it did not on GPU raster: a cool button pressed on
  `/kit`, whose wash (`--screen-press`, 6% over the surface) the CPU
  blends one step darker in green and blue than the styles compute
  (pixels 10.03 to 1, styles 9.98; the check allows 0.05). The normal
  sweep judges that text from its styles, the lower of the two. Sets of
  shots record where their pages were rasterized, and two sets that
  differ in it are not compared (C2.4).
- **C3.1. The sweep's pixels: one page per browser, and a consistency
  check.**
  On the GPU, F4c's sweep reported low contrast on honest screens, a
  different set each run (F6's `/kit`: 19, then 16). The cause: with
  several pages measured at once in one browser, GPU rasterization on
  ANGLE's GL-EGL backend sometimes leaves a tile showing what that page
  drew several changes earlier (an earlier text size or scroll, words
  not yet hidden, a button's fill missing), and keeps it across
  pictures. The evidence, on a copy of `/kit` as a static page:
  - One page at a time, or each page in a browser of its own: no wrong
    reading, and every text passed the check at the first try.
  - Two or three pages in one browser: 27 to 55 wrong readings a run.
    The pictures show a band 256 px tall (one row of tiles) holding the
    page's earlier layout. Pictured again at once, after two frames and
    after 500 ms, the same band.
  - The same, with GPU rasterization turned off by its switch
    or on ANGLE's Vulkan backend: none. Partial raster off, or
    out-of-process raster off: as many as before. So it lies in GPU
    raster (or in capturing it) on GL-EGL, and was seen only with pages
    sharing one browser. Which part of Chromium, ANGLE or the driver is
    at fault was not found.
  - The pages it was seen on all had a running animation (it never
    showed under reduced motion; `/kit`'s spinners, the gallery's) and
    inline SVG icons (with the icons removed, none). Those are the
    conditions observed, not shown to be the only ones.
  - Pictures taken in sequence cannot catch it: the stuck tile showed
    the same wrong content in the hidden pictures before and after a
    sentinel that was drawn correctly over all of it (the sentinel was
    C3's first check, since replaced; C3.2).

  So the sweep does two things. It never shares a browser between pages
  measured at once on the GPU: that removes the one condition the fault
  was seen under, which the evidence supports but does not prove is the
  only one. And it reads a text's pixels only from pictures that pass a
  consistency check (F4c.2, sentence 18), so a picture that lags or
  keeps an older state is reported incomplete, not read; a fault that
  repeats the same wrong tile in every picture passes the check, and the
  separate browsers kept that one away. Over a backdrop that moves
  (the house behind a try-on) every picture differs from the next, so
  opaque words are also judged by the pixels of their own color: they
  came and went only if the picture of them shown has more of it than
  either hidden one. A picture that lagged behind the hide on a busy GPU
  passed on differences alone and read the words as their own backdrop. The check uses the
  words themselves, shown and hidden, since C3.2 allows no other change.
  The GL flags and the
  backend are C2's and unchanged. In software mode, which has no GPU
  raster and was never wrong here, the pages still share one browser;
  the check is the same in both modes. Not changed here: `shots.sh` still takes several
  pages at once in one browser, and its pictures may show the same stale
  tiles on the GPU.

  Since C2.6 no browser the launch helper starts rasterizes on the GPU,
  so the condition the fault was seen under is gone, and the sweep's
  pages share browsers again, two to a browser (`PAGES_PER_BROWSER`, for
  speed: one browser's compositor is one thread). The evidence for
  sharing, on CPU raster: three runs of the full sweep with every page in
  one browser and `SWEEP_VERIFY_STYLES=1` (every text read from its
  pixels), each the same, fact for fact on all 952 screens and 136 loads,
  as the same run with a browser per page; and the normal sweep shared,
  the same as before C2.6 with a browser per page on GPU raster. A
  browser started otherwise that rasterizes on the GPU still gets a
  browser per page (`lanes`).
- **C3.2. The sweep never changes what a page is showing in order to
  measure it.** Hiding the words to read what is behind them is the one
  change allowed, and it starts, ends, pauses, resumes or restarts no
  transition or animation, whatever state each is in: running, paused,
  delayed, finished, endless, or stopped by reduced motion. C3's first
  answer paused animations and turned transitions off for its pictures,
  which ended a transition the page was showing midway and read the
  backdrop it was heading for (reviews 1 and 2). Hiding the words does
  change one more thing: whatever the page draws in their `color` (the
  limit below). Now:
  - The words' color is overridden (`!important`), which hides an
    animation of it without touching the animation.
  - While the texts are marked, their elements' transition durations
    and delays are 0 s, so hiding or showing the words starts no
    transition. A duration changes no transition already running, which
    keeps its own timing. The words are shown again before the
    durations go back, so that starts none either.
  - A transition of the words' own color (or fill, shadow or stroke)
    would be ended by hiding them, so then nothing is changed: the
    screen is incomplete, judged from styles.
  - Nothing is held still, so the check uses the words: hidden, shown,
    hidden (F4c.2, sentence 18). A moving backdrop is read as it stood
    in the last picture.

  `ui/e2e/sweep-motion.test.mjs` is the test of the rule: for each state,
  white words that are low only because of what the transition or
  animation is showing must be reported, and dark ones must not, at 390
  and 1440 px with and without reduced motion; every animation on the
  page must be the same object, in the same state, before and after (a
  paused one at the same time, a running one with the same start). It
  fails on C3's first answer.

  **The limit (C3 review 3).** The words are hidden by making their
  `color` transparent (F4c's way, unchanged by C3). That changes anything
  else drawn in the words' `color`: a background, border, outline, fill or
  stroke set to `currentColor` on the marked element or inside it. So a
  backdrop that depends on `currentColor` is misread: it is read with
  that part gone, so a screen can pass with real low contrast. For such an
  element the sweep's contrast reading is not evidence; the reviewer
  judges it by eye or from styles. "Changes nothing but the words" means
  nothing but the words' `color` and what is drawn in it.
- **F3b.1. One socket per screen, state and frames on it.** A screen's
  connection is its session (`POST /api/ui/v1/sessions`) and one
  WebSocket (`/api/ui/v1/ws?session=S`): state as text, frames as binary,
  so "lost the connection" has one meaning. The contract is in "The
  socket" below.
- **F3b.2. Topics are read, never counted.** The app's listeners (stack
  events, the dimmers' hook, the history's records, a reload) only mark
  topics and wake the hub, since some run on the frame loop. The hub reads
  each marked topic whole from the app, sends it only if its encoding
  changed, and raises one version `v` for all of them. The changes it
  lists come from the history (`journal.Entry`, with its sentence). The
  history records a change after it is made but before the other
  listeners hear of it, the hub's own included, so taking an entry marks
  the topic it is in (`hub.record`, in the same step): the update that
  publishes a change always rebuilds its topic: when a change is listed,
  the state already holds its effect, from this message or an earlier one
  (`TestChangeIsPublishedWithItsEffect` runs an update in that gap). A
  change's `v` is the version it was listed at; its effect may have
  arrived a version earlier, and by the time it is listed its look may
  already have changed again or gone, so a screen never assumes the look
  a change names is still there. Topics are read whole, so two changes at
  the same moment leave the state right whichever order they reached the
  listeners in (E1); only their two sentences may be listed in either
  order. An event with nothing in it (an undo that only reorders) still
  raises `v`, because the house's order changed. Changes made before the
  hub listened (looks a start drops) are already in the stack and the
  history the first state is read from.

  The order contract, all a screen may rely on: a change's effect is in
  the message that lists it or an earlier one, never a later one; a
  write's touch is listed with the value it describes (the update that
  takes it builds its topics) and may be listed again (a write that lands
  while a build is under way is listed on both sides of it). The
  change and its effect are not promised one message: when the house is
  built before the history records the change (the write's touch woke the
  hub first, or something else had already marked the house), the effect
  comes a message ahead and the change's own message carries no house,
  its bytes unchanged. A test reads what arrived as a screen holds it,
  message by message, and never waits for one message holding both
  (`TestAChangeAndItsEffectInEveryOrder` forces each order against a real
  stack write; `TestStateAheadOfAFrameOnItsWay` reads the socket so; K2d
  review 3, M2). The one screen that reads changes, the others' marks
  (`app/useOthers.ts`), keys them by look or dimmer and needs only the
  effect not to be later.
- **F3b.3. At most one frame is on its way.** The client acknowledges each
  frame as it arrives (`{"type":"ack"}`), and the server sends the next
  only then; every frame it could not send is dropped and the next is the
  newest. A state message therefore waits behind at most one frame,
  however slow the link or deep the buffers between (a proxy's included),
  which pacing by write completion can't promise: the kernel and any
  proxy take a frame long before the phone has it. A frame whose lights
  and flags equal the last one sent is not sent. `TestStateAheadOfFramesOnASlowLink`
  holds a change to under 0.9 s on a link that carries two frames a
  second; without the window it never arrives within 10 s.
- **F3b.4. The session id is a secret; screens are named in public.**
  Whoever holds a session id acts as that screen, so it is never sent to
  another screen: a change's source carries the session's public name
  (`screen`, "s3") and its label. A screen with no name is named by its
  kind and the lowest number free among the known screens of that kind
  ("Phone 3"), so names stay short however long the server runs. The id
  does travel in the socket's URL, so a reverse proxy's access log holds
  it: acceptable on a home network, where the proxy is the owner's.
- **F3b.5. At most 16 sockets.** Measured with
  `TestLoadPerScreen` on the large site (27,711 lights, chase on every
  light, 20 frames a second, 64-core workstation): each screen that takes
  every light costs the server about 0.6% of a core and 1.66 MB/s; 16
  screens add 10% of a core to the frame loop's 47% and send 27 MB/s. The
  network, not the server, is the limit, so the cap is set where a home's
  Wi-Fi gives out. A 17th socket is closed with code 4429 and the
  sentence "Glowstack is already open on 16 screens, the most it serves
  at once. Close it on another screen; this one keeps trying."; its
  session is kept and its client tries again every 10 seconds.
- **F3b.6. The command gate lives with the session.** The plan's rules
  (the id before the epoch; only replies to commands that took effect
  are remembered; `seq` per object) are `sessions.admit`, `remember` and
  `inOrder`, built and tested here for F5a's commands. A session
  remembers its last 1,024 command ids rather than every id for its
  whole life: a screen has a few in flight, and a session can live for
  days of drags. For F5a: `admit` and `remember` are two steps, so two
  requests with the same id that overlap would both run; a command must
  hold its id while it runs. And a command must call `hub.update()`
  before it replies, so the `v` in its reply is one the hub has
  published (the pending rule waits for it). And every command carries
  its freshness, which `admit` checks (F3b.10).
- **F3b.7. One house-frame capture per feed.** `frames.CaptureHouse` is
  the live map's old capture, moved; the new UI's socket has its own,
  wanted while a socket asks for frames, so a screen gets frames with no
  old page open. A screen's own frames (F5b.2) are a second stream of
  the same feed; with nothing of its own drawn, `show: "mine"` gets the
  house's frames, not marked as the screen's own.
- **F3b.8. The link is live only on an answer to a question the screen
  asked.** Decided in `decisions.md`, section 8, after reviews 3 and 4
  found the client's judgment of a live link failing three ways (a clock
  jump, a grace that renewed itself, and messages buffered before an
  outage read as proof after a resume). The only evidence is a `pong` to
  a numbered `ping` this client sent after its last uncertainty, counted
  from when the ping was sent on the client's monotonic clock; the gate
  is open only while that ping was sent less than 3 s ago, and is checked
  again at every press. Any uncertainty (a new socket, a resume, the page
  shown, or the wall clock running more than 2 s ahead of the monotonic
  clock) shuts the gate and raises a floor below which no pong counts. A
  check that runs late is no uncertainty (changed in the UI tests' second
  pass): the monotonic clock ran meanwhile, so the evidence's age is exact
  and the 3 s rule alone shuts the gate when it grows old; a busy device
  keeps its presses. A sleep the monotonic clock did not count is the
  tripwire's. A backward clock jump is no uncertainty: the evidence
  stays valid until it is 3 s old on the monotonic clock. A person sees Checking (controls off, at
  most 1.5 s) or Lost (the house grays, the bar says it is
  reconnecting). The timing model and its bounds are "The socket",
  section 8: a link that dies on a running page shows live for at most
  3.25 s and the bar is up 1.5 s later, plus any lateness of the page's
  timers; a page resumed onto a dead link opens no control. The client pings every 0.5 s, not every second as
  the decision first said: with 1 s pings a link delaying 1 s each way
  holds evidence between 2 and 3.0 s old, exactly the limit, and the
  decision requires that link to stay live. The receipt-age watchdog,
  the resume grace and the server's `beat` are gone.
- **F3b.9. A live tab is not taken for a dead one.** A takeover's ping
  would wait behind frames already sent, in the kernel's buffers and any
  proxy's, so before it pings the server holds the old socket's frames
  back and waits up to 3 seconds for the one on its way to be
  acknowledged. A link that can't deliver it in that time is taken over
  as dead. The socket taken over is closed with 4409, and its client says
  its session was lost (its try-on and undo are the other socket's now)
  and starts a new one. A second tab is refused before it is made a
  session when 16 sockets are open, so a tab retrying over the limit
  evicts nobody's session.
- **F3b.10. A change is never applied late: safety rests on the hub
  alone.** The client's gate is a courtesy; the hub decides, on its own
  monotonic clock. The rule for F5a's commands:

  > Every command carries `fresh: {n, at, ago}`, read from
  > `Connection.stamp()` at the moment of the press: the newest pong this
  > screen counted (its ping's number `n` and the hub's time `at`) and
  > `ago`, the client's monotonic ms from sending that ping to the press.
  > `stamp()` is null while the screen is Checking or Lost; a control is
  > then disabled and nothing is sent. `sessions.admit` refuses as
  > `stale`, before the command runs and without remembering its id, a
  > command whose `(n, at)` is not a pong the hub sent on the session's
  > current socket, or whose `ago` is negative or 3 s or more, or for
  > which more than 4 s have passed on the hub's clock since `at`. It
  > returns the command's deadline, `at + 4 s`; F5a checks it again at
  > the moment the change is made, and if it has passed nothing changes
  > and the reply says so. Nothing is queued after admission. The client
  > never sends a command again by itself: a command with no reply within
  > 5 s shows "We couldn't confirm it went on. Checking…", never "nothing
  > changed", and then the screen shows what the state says; only the
  > person's "Try again" sends it again, with the same id and a new
  > stamp, and a command that did take effect answers that with its
  > first reply.

  A press comes after its pong arrived, so the time from the press to the
  change is never more than the time since `at`, whatever the client's
  clocks did: no change is applied more than 4 s after its press. An
  unchanged stamp can be sent again within its 4 s; doing a thing twice
  is prevented by the command's id, not the stamp. `POST
  /api/ui/v1/do/check` runs this gate and nothing else, and remembers
  nothing; F5a's commands run the same gate first.
- **F3b.11. Asking for a session has a time limit.** A `POST sessions`
  sent while the link was down can ride TCP's retransmission backoff for
  a minute or more after the link is back. The client gives it 5 s (the
  limit F4a's stand-in had), counts it a failed try, and asks again on
  the usual schedule; `nudge()` (the page shown again, the device back
  online) abandons a request or a socket that has not answered yet and
  starts at once.
- **F4b.1. The house renderer is one imperative module, its API frozen.**
  `ui/src/house/house.ts` is three.js with no React: `createHouse(canvas,
  options)` returns `setSite(geometry, scene, site)`, `setFrame(rgb,
  ranges)`, `setStrips(states)`, `setMode(live | tryOn | view)`,
  `setChosen(place)`, `setHighlight(place)`, `setCamera(name | pose)`,
  (with `prepare` / `commit` / `release` beside `setSite`, F4b.11),
  `resetView()`, `resize()`, `pick(x, y)`, `project(points)`,
  `unproject(x, y, onto)`, `on('pick' | 'hover' | 'camera' | 'key')` and
  `dispose()`, as plan 3.4 lists them, and adds `setLink(live | frozen |
  lost)`, `stats()`, `looks()`, `key()`,
  `colorAt(pixel)` and `moved`. From here a slice that needs more adds a
  method and changes none. `setSite` takes the site document's strips,
  places, cameras and layers beside the light table and the scene,
  because picking, choosing a place and the states need them. The pure
  parts are separate modules with `node --test` tests: `geometry.ts`
  (the light table), `frame.ts` (a frame onto the colors), `states.ts`
  (the six states and the key), `pick.ts` (tolerances, taps and holds),
  `camera.ts` (fitting a view, thinning the outline's rings).
- **F4b.2. What is drawn.** Every light, at every zoom (FX9): one quad
  drawn once for each light (an instanced geometry), colored by the
  frame (3 bytes a light, uploaded once a frame and nothing more; the
  color buffer is read three ways, a light apart, so each light also
  sees its neighbors'). The quad lies along its strip on the screen and
  is cut to the light's own share of it, halfway to each neighbor: a lit
  light is a dot with a glow, a dead one nothing. **A dot is never
  smaller than the light** (FX13, the owner: "They are about 1cm round
  dots in reality. They should never render smaller than that."): its
  diameter is the larger of the pixel floor (`DOT_PX`) and 1 cm
  projected at the light's depth, solid to its edge; its glow, the
  outline round it and a dead light's gap grow with it. **A dark light
  is a black dot** (FX13, the owner: "black leds should render as black.
  Not grey, not transparent. Not missing."): the same opaque disc, black,
  no glow, over the house's lines and anything behind. A strip with
  nothing lit draws no line, only its black dots, far off a black line
  (the owner: "Don't show a line. Just show black leds. Black leds are
  clickable."); picking goes by every placed light, lit or dark, so it is
  found as a lit one is. A view's ink, not-wired strips and dead lights are drawn as
  before. Where lights stand apart on the screen (the step between them
  more than the dot) each is exactly a round disc; only once the dots
  would touch does it join its neighbors, as the capsule along the
  half-segments toward each, so a strip far off is an unbroken line with
  no lens shapes on the way. The line ends at a strip's last light (a
  round end, the dot's radius past its center) and its legs meet at a
  corner with neither running on (FX13; before, each light drew a slab
  across the chord between its neighbors, which ran past an end and
  out of a corner). As the lights
  close up a lit light's glow goes; the lights round a dead one stop 3 CSS px short of it,
  so a dead light's gap is seen far off (`shaders.ts`, `LIGHTS_VERTEX`).
  Each share is bounded square to the step to each neighbor, so shares
  meet at a corner too.
  A pixel shows one light's color: the closest light's (FX12; the
  owner, 2026-11-17: "Far off color mixing: Show the closest color for
  that pixel.", replacing FX9's mixture by shares). A light is drawn
  only where its own share reaches the pixel, and of the marks that
  reach a pixel (a strip's lights about it, other strips', a strip
  lying over itself) the one whose light's center on the screen is
  nearest the pixel's center is kept. The lights are drawn on a layer of their own (a render
  target the drawing buffer's size, 8-bit color and a 32-bit float
  depth) with no blending: each mark writes its color at its own
  strength (premultiplied), and as its depth its distance from the
  pixel's center over 32 buffer pixels (the light's center not
  interpolated: the same at every pixel, however its quad is laid), so
  the depth test keeps the closest light's, in any order. The pixel's center is taken 0.0123 and 0.0047
  of a buffer pixel off its true center, so two lights the same distance
  from it (as on a regular grid) are told apart by where they stand,
  never by the order they are drawn in or how they are numbered; and a
  light stands a hundredth of a pixel further for each meter it is
  further off, so lights at one point on the screen (many far off, to
  the float's last place) go by their depth, the nearer kept; two at
  one place (a strip out and back over itself) go by their colors, lit
  before off, then red, green and blue weighed 3, 2 and 1 (under a
  hundred-thousandth of a pixel). So "closest" is closest to within a
  hundredth of a pixel for each meter between two lights' depths, a
  stated limit too small to see. A lit light is kept over a dark one
  wherever both reach a pixel (FX13, settling FX12's "lit or off as it
  is" the other way: the layer's depth is in four bands, in front lit,
  in front dark, behind another strip lit, behind dark), so a sparse
  look far off stays seen, never a dimmer color; and a lone lit
  light among dark ones is seen while its strip's lights stand a device
  pixel or more apart, and closer than that only where it is the
  closest light to a pixel's center (with its strip's lights p device
  pixels apart, a pixel center falls in its share about p of the time
  along a straight run). Far off, which light is closest changes as the
  view moves by part of a pixel, and the colors along a strip shift with
  it; nothing smooths that over time. A repeating pattern far off can
  alias: at exactly three lights to a pixel, red, green and blue in turn,
  every pixel's center falls closest to the same one of the three, and a
  long stretch reads one color; a little off that spacing the color
  drifts through all three along the strip. A strip's edge and a strip thinner
  than a pixel still cover a pixel in part over what is behind: that is
  one light's color at its own hue and a part strength, never a blend of
  two lights. A pixel here is the drawing buffer's: on a screen past
  ratio 2 (a phone at 3) the buffer is at 2 and the browser scales it up
  by half again, smoothing as it does, so a screen pixel between two
  buffer pixels of different lights can show their blend (a stated
  limit: the browser's scaling, not the drawing; on such a phone, red,
  green and blue in turn far off read with some of each pair between).
  Where strips cross the nearer shows: first a layer of depth alone (a
  32-bit float depth texture and two bytes a pixel of color), with
  every light's core, lit or off, where a light and
  its strip's lights on its nearer side (nearer by the depth the depth
  buffer orders by, along the view's axis) fill the pixel (FX9 review 4,
  R4-M3), each stood 5 mm off; its color holds which strip that is.
  Drawing the colors, a light behind another strip's core there is kept
  after the lights in front; one behind only its own strip's is not, so a strip seen end-on or lying
  over itself is one place in depth and its closest light shows. A strip
  nearer than another by more than 5 mm hides it however little nearer,
  in either order (FX9's allowance of up to 0.5 m, inside which a
  farther strip was mixed in at about half, is gone). The lights behind
  another strip follow the same rule among themselves on the same layer,
  their depth in the second half of its range, so a light in front is
  always kept over them. **The house's surfaces hide no light** (FX13,
  the owner: "I'm there to see the LEDs. Don't shade them because there
  is a part of the house between me and it."): every light, an off
  light's dot, a dead light's gap and every strip's marks are drawn at
  full strength wherever the house stands; FX12's quarter-strength pass
  through the house is gone. There is one way of drawing
  the lights. A device that will not make the two layers at the
  buffer's size (a framebuffer not complete, checked at every draw, a
  resize's and a restored context's too; FX9 review 4, R4-M2: a layer
  refused once blacked out the picture) has them at half the size each
  way, then a quarter, from then on: the lights drawn the same way in
  the smaller layer's pixels, their sizes scaled so, and the layer laid
  over the picture enlarged, read nearest, so each of its pixels is a
  block of 2 or 4 by 2 or 4 of one light's color (coarser, never
  blended: a stated limit of a device that short of memory; so a dark
  stretch shorter than two of its pixels, 4 buffer pixels at half size,
  may go to the lit lights about it far off). One that will make them
  at no size, at the first draw or any later one (a resize, a restored
  context), shows no picture as the lights' picture: the house tells
  the stage (`nolights`), and the house's place lists the places and
  says why in plain words ("This device can't draw the house's lights,
  so there's no picture of them"), as for a browser with no WebGL
  (FX12 review 1, M2; never a black picture, and never a house shown
  as lit with no lights in it). FX9's 8-bit layer and its drawing of the lights in the
  picture itself are gone, and with them their limits (hue drift of up
  to 12 levels on half floats and about 55 on bytes, a half-lit end-on
  strip too bright, a farther strip within 0.5 m mixed in at half, a
  lone light falling to about 7 levels). The
  layers cost 14 bytes a buffer pixel (the colors' 4 and their depth's
  4, the depth layer's 4 and its strip's 2): at the phone's 780 by 520
  about 5.7 MB, at the studio's widest, 4264 by 2138, about 128 MB
  (FX9's half floats: 20 bytes, 8.1 and 182 MB). A draw is three renders
  (the lights' depth, their colors, the picture). A strip that is not wired, needs repair or is to be
  replaced is a one-pixel dashed line (no dots), its dashes measured on
  the screen when the view moves so they are the same length near and
  far; a repair or replace strip has a short upright tick at its middle,
  amber or red; a strip whose controller did not answer its last check
  has a chain of amber rings around it (thinned to about a ring apart,
  the ones between fading as they close up, so none appears at a step); in a try-on (`tryOn`) a strip not
  wired shows faint dots where the try-on lights it. The model (the
  layers the site document lists that this device draws: FX8, below) is
  drawn as the old view drew it (FX13): a layer of surfaces draws its
  faces only and a layer of lines its lines, so FX8's switches say
  exactly what is seen (the owner: "I only have surfaces shown. Why do I
  still see edge lines?"); its surfaces a faint tint
  (`--house-face`, `#3f5a86` at 0.1) and its lines quiet (`--house-line`,
  `#d9e8ff` at 0.28), neither testing nor writing depth, and both at 0.4
  of that while any light is lit. **Marking never changes a light's
  rendered color** (FX13, the owner: "the current method highlights them
  which changes the rendered colors of the lights"): the chosen place is
  a thin outline around its strips' path (`--house-outline`, 1.5 px, 2 px
  clear of every light, as the old view's `OUTLINE`), and a place pointed
  at from a list or walked to by the keys the same at half strength;
  nothing is laid over a light or its glow, and no light steps back. It
  is drawn in the picture's GL: the stencil is marked around every light
  drawn, then each outline only where it is clear, once a pixel
  (`OUTLINE_FRAGMENT`). Pointing at the house paints nothing; the words
  at the pointer say what a click will do (FX13: highlighted means
  selected). Every color is a token read from the canvas's computed
  style (`--off-dot`, `--blueprint`, `--warn`, `--bad`, `--house-face`,
  `--house-line`, `--house-outline`, and `--house-edge` for a plan's
  lines); the config's own layer colors are not used, so the building
  recedes and the light is the only color.
- **F4b.3. Drawn only when something changed.** Nothing runs a render
  loop. A frame that changes a byte, a move of the view, a state, a
  choice or a resize asks for one animation frame; with nothing changing
  no animation frame is asked for and nothing is drawn
  (`drawing.test.ts` counts both). A frame identical to the last is
  not drawn (the server does not resend one either). Hidden, the page
  asks for 0 frames a second; a picture that is gone asks for none
  (`api/feed.ts`). The pixel ratio is capped at 2. Every frame given is
  drawn as it comes, reduced motion or not (FX13: the lights are what the
  page is for; a desktop whose animations are set to instant reports
  reduced motion and saw two frames a second). Reduced motion governs the
  interface's own motion only. A site's
  `auto_rotate` is not honored: it would draw every frame forever.
- **F4b.4. The cost of a frame, counted.** On the large site (27,711
  lights) a frame uploads 27,711 colors, their lone counts and the runs
  before each, 166,266 bytes, and is drawn in three renders (the lights'
  depth, their colors, then the picture) and a draw call per pass and
  per layer of the model (FX13 dropped the surfaces' depth pass; the
  counts before were 35 at a desk and 42 on the phone),
  never per light or per strip; applying it is one pass over its bytes
  (about 0.2 ms on this machine, reported by `frame.test.ts`, not
  asserted). `stats()` counts draws, draw calls, frames given, drawn,
  identical and ignored, points and bytes uploaded.
- **F4b.5. The view.** A site's first camera (from and to, or a direction
  with the distance fitted) frames every light and the model's surfaces,
  using 92% of the canvas; with no camera, the house from the front, a
  little to the left and above. Until the view is moved it stays fitted
  as the canvas resizes. Orbit, pan and zoom are three's `OrbitControls`
  (zoom toward the pointer), with no limits of ours (FX13, the owner:
  "Can we remove the camera limits? If I want to look at the house from
  below, i should be able to do that"): the tilt goes the whole way from
  straight above to straight below, short of the poles only by what the
  orbit's math needs, and nothing stops it at the ground; the eye comes
  as near (a millimeter) and goes as far as it likes, the near plane
  following it in (a twentieth of its distance) and the far plane out
  (twice its distance and the site's size), so nothing is clipped away;
  a plan's zoom likewise. Reset view and 0 bring the home view back;
  with the canvas focused, arrow keys turn it, Shift and an arrow move
  it, plus and minus zoom and 0 puts it back, and Tab goes on. A person
  moving it sets `moved`, and "Reset view" appears at the left end of
  the key line only then; the renderer's own fitting does not count.
- **F4b.6. A plan is the same renderer, flat.** With a plan and no model
  (`scene.kind` "plan", `examples/fictional`) the plan drawing is laid
  at its height as a texture whose own colors are dropped (its ink drawn
  in `--house-edge`), seen from straight above through an orthographic
  camera, y down as the drawing is; the view pans and zooms and does not
  turn. With no positions at all (`none`), and with no WebGL, the places
  are listed instead with a line saying why (F4b.8).
- **F4b.7. Picking.** A tap picks the light nearest it within 22 px on a
  phone or 8 px at a desk (a press that moves 6 px is a drag), and says
  which strip; of two as near, the one nearer the camera. Holding still
  for 500 ms picks the same, marked `hold`. The pointer over a strip at
  a desk says `hover`. Choosing a place without pointing is the list of
  places, a named control (P1, P5): the renderer's part is
  `setChosen(place)`, which that list calls.
- **F4b.8. Where the picture is, and its fallbacks.** `app/HouseStage.tsx`
  puts the picture on Tonight (and under its sheets) and in the studio,
  in place of the gray outline in the loading shape. It imports
  `house/house.ts`, and with it three.js (its own chunk, about 167 kB
  gzipped), after the page has drawn, so three.js is never in the first
  load; the gray outline stands until the house is drawn. When no WebGL
  context is made it lists the places with "The picture of the house
  needs WebGL, which this browser has turned off.", never a blank frame;
  the same list stands for a site with no positions or a picture that
  could not be loaded. The canvas is a named image (`role="img"`) whose
  name says how to move it and, while the link is lost, when the picture
  is from.
- **F4b.8a. A load that never comes, and asking again** (HS and its
  review 1). The site document is one shared request (`api/site.ts`),
  and its fate is every screen's of the page: on its way, slow once it is not
  answered within 20 s (`SITE_BOUND_MS`), failed, or answered
  (`siteStatus`, `useSiteStatus`). A screen that waits for it (its gray
  shape, `<Shape site>`) says when it is slow or failed, with Try again
  (`retrySite`), which asks again for every screen of the page at once.
  Another browser tab has its own request and its own Try again; nothing
  is told between tabs. A 409 (the server reloaded past what was asked
  for) is no failure, and the bound runs on through it: if the newer
  generation comes late or never, the screen is slow at the bound, with
  Try again. A body that is not a site document is a failure. When a
  later load fails after a picture was drawn, the picture gives way to
  the list. The picture's
  own load (`HouseStage`) has the same bound (`LOAD_MS`) and its own Try
  again, which asks afresh for the site, the light table and the scene.
  Either Try again is busy while its request is on its way, and asks
  nothing more until that is answered or reaches the bound. A request
  that a newer one replaced is not cancelled. The browser lets it finish,
  and its answer is never taken: the shared request takes only the
  newest one's, and the picture only its newest load's (`loads.ts`). A
  slow request that is still the newest is taken when it comes. The list
  of places that stands in for the picture is drawn in the picture's own
  room and scrolls there; a room under 180 px (the show editor's
  pictures at 1024 by 768) has no list, only why and Try again, and its
  words do not say the places are listed. Where the screen's job is to
  choose a place
  (Tonight, a place, the studio), a row does what a tap on that place
  would. Each state is said politely, without moving focus.
- **F4b.8b. A screen's own view, and what it draws over the picture**
  (HS2, HS3). `HouseStage`'s `home` is the picture's own view: a box of
  the site, or `'lights'`. `covered` is how much of the picture's box,
  at each edge, the screen draws over, in CSS px: `{ top, right, bottom,
  left }`. The fit keeps its subject (the home, else the site's box) in
  what is left, centered there, at the same 92% of it
  (`camera.ts`'s `fitPoints` with a `Clear`, `clearWindow`; a plan
  drawing's `planView` with the clear part's share). It applies to the
  first pose, Reset view, a resize while unmoved, and either kind of home.
  A new value, by value, refits a picture not moved. A moved one stays,
  and Reset view fits the current value. Not given, the picture is fitted
  as it always was.
  - *By value* is the four edges in one order, a missing edge 0
    (`coveredKey`): a cover written in another order, or with its zeros,
    refits nothing.
  - *The clear part is the one really there,* however small. Under 1 px
    (`LEAST_CLEAR`), the fit is made for 1 px about its middle, so a
    growing cover only ever makes the subject smaller.
  - *No automatic refit moves the picture under a person's press.* A new
    cover or home, or a resize while unmoved, waits for the controls'
    `end` from their `start`. Then it is made if the person did not
    move the picture.
  - *A resize at the size already applied* changes nothing.
- **F4b.11. One place decides what the picture shows** (reviews 1 to 4).
  Loading the picture waits on the site document, the light table, the
  scene and its drawing, and the model parsed from it, and a reload or a
  restart can land during any of them; four reviews each found another
  interleaving, so the rule is built into the shape:
  - *Loading touches nothing on screen.* A load fetches and prepares its
    site off screen: `house.prepare()` parses and builds the model or
    plan and makes its programs, held by nothing the scene draws.
  - *One function decides.* `app/loads.ts` starts each load under a
    token (generation, server boot, a number, newest highest). Every
    outcome of a load, success or failure (`prepared`, `none`, `failed`,
    `stale`), goes with its token to `decide`, which alone changes what
    is shown (the picture, the list of places with why, which frames are
    drawn) and ignores every outcome whose token is not the newest.
  - *Attaching is the decision's own step.* The newest load's prepared
    site is committed (`house.commit()`, synchronous: model, lights,
    camera and strips at once) in the same step as it is shown; every
    older load's is released, never attached. `setSite` remains, built
    from the two, for callers that want both.
  - *Frames follow the decision.* While a newer load is on its way the
    picture on screen stays, and no frame arriving after that load began
    is taken until it is in; then only its generation's.
  - *Checked two ways.* `loads.test.ts` checks `decide` against an
    independent model after every single event (show calls, commits,
    releases, the view and which frames are taken), over every end of
    two and three overlapping loads (a site prepared, its commit
    throwing, the site failing, a later step failing, no WebGL, no
    positions, answered from a later generation), in every order, with
    generations rising or reset to 0 across new boots, with and without
    a cancel: 882 and 41,160 orders. It proves the rule's transitions,
    not pixels. The browser tests check the pixels, including a real
    parse held past a newer load's start (the served renderer gated
    after `parseAsync`) and a frame held back under reduced motion past
    a newer load's start.
  - *Frames, and when they are decided.* Whether a frame is taken is
    decided when it arrives: it is taken only if the view on screen takes
    its generation. A frame taken before a newer load began may still be
    drawn once, on the picture it was taken for (its colors are already
    in the buffers when the next animation frame draws them); that frame
    was true of the lights when it came. Nothing arriving after a newer
    load began is applied until that load commits, and nothing from an
    older load survives the newer load's commit: the commit replaces the
    site, the light buffers and the camera, and drops a frame held back
    under reduced motion. The rule rests on the behavioral tests and the
    enumeration above; no source check claims to enforce it.

  The site cache hands an in-flight request only to a caller asking for
  its own generation and boot, and asks for the site at its generation
  (`site?gen=N`); a file kept by content version and asked for at another
  generation is fetched again if the request it shared is refused for
  its own. A lost WebGL context that comes back draws the picture again,
  changing or not; the stage stays in the page, hidden, under the list of
  places, so the renderer keeps its canvas.
- **F4b.9. The gate.** While the link is Checking the picture is frozen
  (frames are ignored); while it is Lost it is frozen and gray, glow and
  color gone, and the reconnecting bar says when it is from. Live again,
  the newest frame is drawn at once. Nothing in `house/` sends anything;
  the stage only asks for frames.
- **F4b.10. Tests.** The picture has no browser file (FX13: the owner's
  eye on a copy is its test). Its math and its passes are unit-tested in
  Node on stand-ins (`ui/src/house/*.test.ts`: the camera, the frame, the
  draws and their cost, picking, the states). `gl.test.mjs` (C2.3), on
  request with the other end-to-end files, checks that a WebGL context
  is made in software. The page's read-only window onto the picture is
  `window.glowstack.house()` (`app/houseDiag.ts`).

- **F6.1. Disabled is a reason.** A kit control is disabled by giving
  it the words that say why (`disabled="Nothing is on here"`), never a
  bare flag; the reason is drawn under it in `--t2` and linked with
  `aria-describedby` (`kit/control.tsx`, `Reasoned`). A line drawn for a
  group (a chip row, a seed's field and its button, a length's parts, a
  typed number's field and Apply) shares its id through context
  (`useSharedReason`). Each disabled control in the group with no line of
  its own is described by it, and so is the group, so one visible line
  still reaches assistive technology for every control (F6 review 1, M3).
  And every control takes its guard from `useGated` (F6.12): an action
  needs a permit from its own gesture, a busy or read-only control is
  inert as a disabled one is, and `report(fn)` is the one way a control
  reports a change. A refused change is not kept to be sent
  later. A control that
  changes the lights takes `changesLights` and is disabled with
  `useLights()`'s reason while the connection is not live; a screen's own
  reason wins. Without a reason the wrapper is `display: contents`, so a
  control keeps its place, and its focus, when a reason comes and goes.
- **F6.2. Sizes follow the shell.** `App.tsx` writes the shell to
  `<html data-shell>`, and a kit control drawn smaller than 44 px in a
  desktop mockup (a 36 px pill or small button, a 32 px chip) takes its
  phone form under `data-shell="phone"`: the newer phone mockups' 44 px
  forms (ui.css's `.lg`), so on the phone what is drawn is what is hit.
  The rule is the shell's, not a media query, so `?shell=phone` in a wide
  window still gets thumb sizes.
- **F6.3. Pointer-over and pressed are fills, and /kit draws them.**
  Each steps the control's surface one tone (`--s4`, `--real-hover`,
  `--real-press`, `--chosen-hover`, …, each with its words at 4.5 to 1 in
  `tokens.test.ts`), not a `filter`, so the words keep their color. A
  control's `demo` prop sets `data-demo` to draw a transient state
  (pointer over it, pressed, keyboard focus) beside React Aria's own data
  attributes; only `/kit` passes it. Pressed also shrinks to
  `--press-scale` on the phone while a finger is down; `/kit`'s pressed
  cells are drawn without the shrink, which the sweep would read as text
  drawn small.
- **F6.4. One sheet.** The sheet is `kit/Sheet.tsx`, the shell's frame
  moved into the kit unchanged in behavior; its down arrow is the kit's
  icon button, and its panel, a scroller Chrome makes a Tab stop, shows
  the ring inside its edge. `SheetFrame` draws the panel in place for
  `/kit`. Nothing builds a second sheet. The other things that open over
  a screen are `kit/Overlays.tsx`: a menu (React Aria's `MenuTrigger`;
  an action that cannot be done is disabled with its reason as its
  second line; K2f: Enter's or Space's first down on one of its lines is
  the kit's, run there for that key's own gesture, `useGated`'s `keyed`,
  on the line it went down on, and stopped before the line's own handler,
  so React Aria's click on itself is never made and a script's click,
  during a key or after it, stays refused), a tip on pointer-over and focus, the confirmation that
  asks first (a modal; Escape is the way out) and a task screen's top.
  Each draws inside a `GateRegion`, so it goes stale with the screen.

- **F6.5. Sliders are native ranges; the ring goes around the whole
  slider.** The slider, the speed slider and the brightness strip are each
  an `<input type="range">` the height of their row (44 px on the phone),
  so the element with focus is the control and the keys are the
  browser's. Their track and thumb are drawn on the range's
  pseudo-elements. The painted part is inset from the row by the same
  `--p` on every side (the input's padding at its ends equals the room
  above and below the thumb), so an outline at `3px - --p` sits 3 px
  outside the slider as painted, track and thumb together, and never
  around the hit box. By the orchestrator's decision on F6 review 1, N1
  (`decisions.md`, section 10): the ring goes around the whole slider
  control, as for every other control. It does not follow the thumb.
  The outline is on the visible range input, where `measure.js` reads
  it. The fill and the lit LEDs are painted to the thumb's center from a
  fraction the component sets (`--hi`, `--at`), and the dots are a grid
  of holes over the look's own colors (`--look`, built with
  `cssColor()`).

  *A pointer moves it through the row, not the input* (F6 reviews 1 and
  2, M1; `kit/rangeInput.ts`). A native range jumps to a touch the moment
  it lands and commits it even when the touch turns into a scroll, so the
  input takes no pointer events and the row around it (`touch-action:
  pan-y`) takes them.
  - **Mouse:** down sets the value under it, then drags.
  - **Touch:** who owns the touch is the browser's decision, not the
    kit's. Chrome sends no `touchmove` until the finger leaves its own
    slop, and decides once, on that first `touchmove`: it takes the touch
    for a vertical scroll, saying so with `pointercancel`, or it declines
    it for the rest of the touch, however the finger moves afterwards.
    This was measured: a touch that starts sideways then goes up does not
    scroll; one that goes up inside the slop does.
  - **What the slider does with the decision:** it reports nothing until
    the browser has decided. A `pointermove` after the first `touchmove`
    with no `pointercancel` means declined, so the touch is the slider's,
    captured, and the value follows. A `pointercancel` means taken, and
    nothing was reported. A lift with no `touchmove` is a tap, and sets
    the value under it.

  There is no direction threshold of the kit's own, and no undo: a
  gesture is a scroll or a drag, never both.

  *Reporting.* A slider reports every movement (`onChange`) and once more
  when a drag ends or a key's step ends (`onChangeEnd`, which is the
  change event for keys); it holds no value of its own. A slider's
  `aria-valuetext` is words a person would say (`spoken`, `units.ts`).

  *What a screen sends.* A screen whose slider moves real lights shows
  the dragged value at once and sends with three limits together:
  - at most one command in flight per object and setting;
  - commands at most 30 a second (E2b's limit), a new one only when
    both the reply has come back and 1/30 s has passed since the last
    send, carrying the newest value at that moment, and none for a value
    already sent;
  - on `onChangeEnd`, the last value, in order after the one in flight.

  So a drag sends throughout, never more than 30 a second, and always
  ends on the value let go. The network code is F5a's and P6a's. This is
  the contract the kit's reports are made for.

- **F6.6. Choices are buttons in a ToggleButtonGroup; the switch is a
  Button.** The choice of a few, the place ladder and a row you choose are
  React Aria `ToggleButton`s in a `ToggleButtonGroup` with one selection
  (a radio group to assistive technology; arrows move, Space chooses); a
  filter chip is a lone `ToggleButton`. Chosen is a fill with a check;
  focus is the ring and both show at once. The switch is React Aria's
  `Button` through its `render` prop, which adds `role="switch"` and
  `aria-checked`; its box is 64 × 44 and the switch is drawn 6 px in from
  every side, so its ring at −3 px follows what is drawn. `ChipRow` is the
  one row that scrolls sideways (standing difference 6): where there is
  more, a mask fades that edge and cuts the last chip; at a desk an arrow
  scrolls it. The sweep does not see masks (F4c.6), so the cut chip at
  the edge is the reviewer's to look at; it is reachable by scrolling and
  by Tab, which scrolls it into view. A chip draws no reason of its own:
  its row's one line says why.

- **F6.7. What is not a control, and what is drawn in gray.** A tag,
  the two context lines (warm: changes show on the house as you make
  them; cool: trying on, this screen only) and a notice (the red line,
  the amber power note, the practice bar) are words, never controls, and
  `kit/Notes.tsx` draws each. Loading keeps the shape: `Skeleton` draws a
  control's shape in a still gray gradient (nothing moves while
  loading, so reduced motion has nothing to stop). A ribbon is a look's
  still picture in dots; disabled or stale it takes `--pic-off-filter`
  and `--pic-off-opacity` with its `not text:` comment. The tab's states
  are drawn by the phone's own `Tab` (`phone/TabBar.tsx`); a tab is never
  disabled. The kit test measures 3 to 1 for opaque outlines and tracks;
  a translucent border is a filled control's hairline (a card, a tile),
  which is known by its fill and words.

- **F6.8. The kinds of setting, and what is left for their screens.**
  `kit/Settings.tsx` holds the travel tiles (the six pictograms with their
  words, three to a line, the check in the chosen tile's corner), the
  swatches (a 44 px circle in a color from data; chosen is a ring inside
  the edge and a check on a dark disc; the W on a color that uses the
  white LED; the last swatch, `--hue-wheel`, opens the wheel), the
  stepper (holding a button repeats; at its least the minus is disabled
  with the reason), seed (the number and Shuffle), length (a slider and
  all three units at once, `kit/units.ts`; the chosen unit is filled, and
  "Type it in …" types the number in that unit) and the try-on
  sentence's token. A control in a group whose one line says why takes
  `reasonElsewhere`. The color wheel, the angle dial, the bands strip and
  the palette list are WP5's (WP5.1 to WP5.12), and are on `/kit`.

- **F6.9. What review 1 changed.**
  - A typed number is `NumberEditor`. The field takes focus with its
    number selected. **Apply** (or Enter) sets the number when it reads,
    and **Cancel** (or Escape) leaves it. Escape is stopped there, so it
    never also closes the sheet around it. Focus goes back to what
    opened the editor. Fractional units use the decimal keyboard and
    whole numbers the numeric one.
  - The stepper's number is the button that opens the editor, and its
    least and most each say why when reached.
  - The check of a chosen chip, segment, rung, tile or swatch is the
    icon family's one size exception: `--icon-xs`, 14 px with a 2.5
    stroke, as the state sheet draws it. It replaces four local
    overrides.
  - A menu line's ring is 3 px outside it, with room between lines for
    it.
  - A disabled token is a flat fill with no ring. A token is filled
    when enabled.
  - A disabled row's picture is dimmed once, by the row.
  - The sheet ignores a `close` event that arrives while it is open
    again. React's development mode mounts each effect twice, and the
    first mount's queued close used to shut it as it opened. Production
    was not affected.

- **F6.10. What review 2 changed.**
  - A slider's touch is the browser's to decide (F6.5).
  - Every change a control reports passes `report` (F6.1). A typed
    number's editor takes its parent's reason: while it is set, Apply is
    disabled with that reason and Enter applies nothing; Cancel and
    Escape still leave.
  - A held stepper stops when the stepper is disabled, and does not
    start again.
  - `/kit` draws the stepper's and the length's pointer-over, pressed and
    focus. It says where a state has no form of its own (a stepper or a
    length has no loading form: its screen shows the loading shape until
    the number is known). Composite controls get wide cells.

- **F6.11. Two properties of the whole kit, held below the browser.**
  The kit's two properties were held by walking `/kit` in a browser (four
  files and `ui/e2e/kitwalk.mjs`, F6 reviews 4 to 7). The walks are gone;
  each defect they caught, and each the reviews found, is held where it
  is decided, and was red there and in a walk when planted (the sixth
  pass of the UI tests' report has the runs):

  - **A disabled control reports nothing, ever.** Whether a gesture may
    act is `ui/src/kit/gestures.ts`'s rule, with no DOM and no React;
    `gestures.test.ts` drives it through every sequence the walks pressed
    (React Aria's delayed click, a press begun enabled and cut while
    held, a key held across the cut, a part at its own limit, a permit's
    age). Why a control is disabled is `reasonOff`'s (`gestures.test.ts`);
    that a control which changes the lights is told the link is lost is
    `restart.test.mjs`'s (a card's brightness off while the server is gone,
    its reason in the reconnecting bar). That every
    control in `ui/src/kit` is wired through its guard is
    `tools/style.ts`'s `guardProblems`, which fails closed: a control is
    one of the kit's own gated components, sits inside a placed guard in
    a component that calls `useGated`, or is listed with why it changes no
    light (`UNGUARDED`, by component and element; `PARTS`, drawn only
    inside a guard). It reads TypeScript's own tree with each name bound
    by TypeScript's checker (`tools/ast.ts`), so a report is the one
    `useGated` gives, not anything named `report`, and `useGated` is the
    kit's. A callback is used only in the listed ways (a test of it being
    there, never `||` or `??`, which hand it on; an argument of that
    report; called inside a function the report is handed; beside the
    report in `useRangeInput`'s object): anything else is a problem, as
    are a callback renamed, props not destructured, a guard handed to
    another element, spread or used elsewhere, and a control the rule
    cannot read.
  - **A scroll never changes a value.** The browser decides a scroll from
    the touch-action around a part: a range's grip is `pan-y`, and every
    other part of the kit pans and pinches as the page does (`auto`, or
    `manipulation`, which React Aria gives a pressable element at run
    time). The browser holds it: `kit.test.mjs` reads every element's
    computed `touch-action` on `/kit` at 390 and 1440 px, and C1
    (`tryon.test.mjs`) the try-on's canvas, hold button and strip
    (`harness.mjs`, `touchActions`); the same reads hold, as computed, the
    rings of a range (the demos, and three sliders with keyboard focus at
    both widths), a switch (its demo, and the live one off and on) and a
    menu line, the disabled token and chip, chosen and focused, edges and
    tracks at 3 to 1, a row of buttons, the pointer's and the keyboard's
    states against their demos, the type scale at 100% and 130% at both
    widths, the motion tokens and the sheet with and without reduced
    motion at both widths, the card's pulse, and the ranges' spoken
    words at each end; and
    it walks every Tab stop on `/kit` at both widths, each ring read by
    the sweep's `focusState` and held solid or another drawn style, at
    least 2 px (the sweep reads only a route's first 60). What
    `tools/kitcss.test.ts` reads of the source is a lint for pages no
    case loads: every `touch-action` declared anywhere in the tree is one
    of four. An inline style cannot set it (`tools/style.ts`). No script takes a
    scroll from the browser: a touch listener is passive, but where
    `HOLDS_TOUCH` says why (the stepper's claimed hold), and a wheel is
    never listened to. Every stylesheet is held to a grammar with no
    `all`, no `!important`, no escape and no property twice in a rule
    (`grammarProblems`), every reader of a stylesheet reading the one
    tree `tools/css.ts` makes, so none can disagree with another about
    where a string or a rule ends; and every `addEventListener` as a call on TypeScript's tree, its
    options written in with `passive` once (`sourceProblems`). The rules
    that govern an API (timers, listeners, every place a URL is used) find
    it by its name, and `accessProblems` holds all of `ui/src` to that: a
    member reached by name, never `x['name']`; a governed API only called,
    tested, declared or in a type, never held, passed, spread or
    destructured; `ontouchstart` and `ontouchmove` never named; no `eval`.
    Each exception is in `ROUNDABOUT` with why. A gesture the browser cancels clicks nothing
    (`gestures.test.ts`). One real touch case stays in the browser:
    `kit.test.mjs`'s scroll or drag on a slider, which also guards the
    recorded traces the slider's unit tests replay.

  **The harness.** The harness's `socketSwitch` closes both ends of a cut
  socket, the server's first, passing close codes on. Before, the
  server's end stayed open, and after 16 cuts a page could not get back
  in.

- **F6.12. An action needs a permit from its own gesture** (F6 reviews 5
  to 7; `kit/control.tsx`). Whether a gesture may act is decided when it
  starts, for that gesture only, and never revised upward.

  **Gestures.** A gesture is one pointer's press, from its pointerdown to
  its lift; one key, from its keydown (repeats included) to its keyup;
  focus entering a text field; or an activation with no pointer or key
  behind it (assistive technology). Each is numbered in the order it
  started. Listeners on the document, in the capture phase, see every
  event before any control does and record the gesture it belongs to:
  - a pointer event, that pointer's (by `pointerId`);
  - a key event, that key's;
  - a trusted click with no pointer behind it (`detail` 0): the
    activation of the key that makes one (Enter going down, Space coming
    up) when that was the last key event, and otherwise no origin;
  - a pointer's click, or a script's or a library's (React Aria's delayed
    fallback): matched by the control it lands on to the one pointer
    sequence that ended there last, with the main button. It is accepted
    only if that sequence had a permit and has had no click accepted yet;
    a newer pointer, there or elsewhere, lends it nothing, and one that
    cannot be matched is dropped;
  - a form submit, and every report made while an event is handled: the
    gesture of that event.

  **One predicate.** A control is **inert** when it is disabled for a
  reason (the lost link included), busy (a button's `busy`), or
  read-only (`inert()` in `control.tsx`). The guard writes it as
  `data-inert`, and the walks read it (F6.11).

  **The permit.** A gesture has a permit on a control when the control is
  not inert, the gesture started after the control last became able to
  act (so it has been able ever since), and, for a pointer, it went down
  on the control, on a part that did not look unavailable (natively
  disabled, `aria-disabled`, waiting, read-only). A press begun on a
  stepper's minus at its least is refused for its whole life, whatever
  the value becomes; each bound also has a guard of its own, inert at its
  limit, so a press under way is voided when its bound is reached. Becoming inert voids every permit; becoming able again
  does not restore one: a new gesture is needed. A gesture with no origin
  gets a permit only if no pointer gesture on the control is held, or was
  refused since its last accepted action. So no gesture can lend its
  permit to another: a Shift pressed while a refused finger is held
  authorizes nothing that finger does.

  **What needs the permit:**
  - **A report.** `report(fn)` calls `fn` only if the gesture of the event
    being handled has a permit. `take()` binds a report to the gesture of
    the moment, for what it causes later: a held stepper's repeats.
  - **A click** (native, a form's implicit one, a library's synthetic
    one) is judged by its own gesture, and without a permit is stopped in
    the capture phase, before the control or the browser's default (a
    form submit).
  - **A form submit** inside the control, the same way.

  There are no timers and no "is it disabled now?" checks. A part that
  stays usable while its control is inert is marked `data-stays-live`,
  and its clicks are its own: a typed number's Cancel and the field
  holding its pending number. `data-gated` marks a control the lights
  gate disables, for the walks.

  **Through the guard.** Every kit control reports through it: Menu's
  `onAction`, and the typed number's submit too.

  **The stepper's hold** (design: "Holding a button repeats") is an
  adjustment or a scroll, decided once:
  - A finger steps nothing when it lands.
  - A tap steps once.
  - A finger held still 450 ms claims the hold. From then until it lifts,
    a non-passive `touchmove` on the button prevents the pan. This holds
    even after the finger has left the button and React Aria has ended
    the press.
  - A touch the browser takes for a scroll is cancelled first.
  - Every step reports with the permit of the press it belongs to,
    taken when the press starts.

- **WP5.1. Every kind of setting has its one control, and the settings
  screen is generated.** `kit/settings.ts` turns a pattern's schema and
  the settings every look has into sections of rows (the look's own, a
  part's by the prefix before a setting's last dot, then "Every look"),
  one row per setting, a kind per type (docs/design.md, "Every kind of
  setting"); a look's or a part's `blend` and `opacity` are one
  See-through row. `read` reads a row's value from a look's settings over
  the pattern's defaults, in plain units (`kit/quantity.ts`, a port of
  `internal/units`, which keeps the form a value came in: lights stay
  lights, a flow or physical mark is kept). `kit/SettingsColumn.tsx`
  draws the rows. `settings.test.ts` and `catalog.test.ts` walk the
  catalog (the large fictional site's, as the server gives it, kept in
  `kit/testdata/catalog.json`, which `internal/uiapi`'s
  `TestCatalogFixtureIsCurrent` holds current): every setting of every
  pattern is covered by exactly one row, and every saved look's every
  value reads. `kit.test.mjs` reads `/kit` drawing a control for each row
  of one pattern (Chase).
- **WP5.1a. A compact column at a desk** (K-dense, for the studio's
  panel, FX2d). `SettingsColumn` takes `density`: `'regular'` (the
  default, as always) or `'compact'`. Compact is a desk's only (its
  styles are under `html[data-shell='desktop']`), so a phone draws
  the regular column to the pixel whatever a caller passes. At a desk:
  - the rows are 12 px apart, not 20;
  - a list row (`ListRow`'s `density`) is 40 px (`--h-row-sm`), not 52,
    still growing with wrapped words;
  - a length's units and its "Type it in" are on one line (`Length`'s
    `density`). The line wraps where the column is narrower than the
    two together (about 339 px at 130% text). So the saving depends on
    the caller's width: at 318 px a compact length is the regular
    height at 130% text, and at 262 px even at 100% (K-dense review 1,
    N1). A caller measures its own width.

  `titles={false}` draws each section without its title, its name kept as
  the section's `aria-label`, for a screen that names its sections itself.
  Every control keeps the desk's 24 px least, its name, its focus ring and
  its keys. `kit.test.mjs` draws the Chase column both ways on `/kit` at
  a desk and on a phone, at 100% and 130% text. It holds the regular one
  to `main`'s figures as measured before the option was built (each
  section's padding, gap and title, each row's height). It holds the
  compact one to:
  - its rows 12 px apart and its list rows 40 px;
  - a length's units and button on one line;
  - nothing under 24 px and nothing cut;
  - the rows as always on a phone.
- **WP5.2. A row that opens something opens a screen with an address.**
  `look/{id}/setting?name=…` (`&band=N` for a band's color) is Color,
  Bands, the palette list, a long choice, the travels, See-through or a
  list of parts, named for the setting (`routes.ts`, `settingTitle`;
  the names are `kit/labels.ts`, small, because the route table is in
  the first load). Its parent is More settings. `scripts/routes.sh`
  lists it with `name=see-through`, which every look has; a band's color
  (`band`, an optional query key) is not listed. Both screens are lazy.
- **WP5.3. A setting changed on a look that is on.**
  `phone/settings/useLookEdit.ts` sends `look.change` with the settings
  changed (See-through's two together). One visit to a look's settings is
  one undo group (`phone/settings/visit.ts`): from its first screen
  (Adjust, More settings, a setting's own screen, a band's color) until
  the screen is on none of that look's screens (review 1, M3). One command
  in flight per setting with only the newest waiting (`commands.ts`'s
  `newest`), at most one every 34 ms while a control is dragged
  (`api/paced.ts`); the end of a gesture is sent at once in place of
  anything held, and a value held when the screen goes is sent as it
  goes, never later (M7). An end that repeats the value its gesture just
  gave is not sent again; that memory ends with the gesture, so the same
  value pressed later is sent (review 2, R1). A setting that decides when
  random events happen goes only on release (`releaseOnly`: Sparkle's
  decay, Burst's rate). It holds no copy of the house's values: `values`
  is the house's (WP5.11). A refusal or no answer leaves a line saying
  why under the row. The screens reach the commands through
  `api/live.ts`, which `main.tsx` fills.
- **WP5.4. A look on the house says the settings it plays with.**
  `house`'s `HouseLook.values` is its saved look's settings with its own
  (`settings`) over them (`Engine.Expand`); a setting not there plays at
  its pattern's default. A screen reads values, never `settings`, to
  show what is playing.
- **WP5.5. See-through, as the list writes and reads it.**
  `kit/seeThrough.ts` is decision 3 of the build's records with its
  addendum: Off writes `replace` at 1; Mixes with it from Off writes
  `over` at 0.5; the other three keep 1; changing among the four keeps the
  amount; `replace` below 1 is never written and reads as Mixes with it
  (E2.1, `internal/describe/seethrough.go`). A look reads by the house
  topic's own answer (`see_through.gaps`); a part of a pattern has none,
  and reads as painting every light. The row chosen is kept while the
  house reads as that row, strength included; the one exception is the
  person's own Mixes with it while the house has `over`, so dragging it to
  100% leaves it chosen. A blend or strength changed elsewhere (`replace`
  at 1 to 0.5 is Off to Mixes with it), or a choice refused, moves the row
  to what the house has, and the amount writes that blend (`reconcile`;
  review 1, M5; review 2, R4).
- **WP5.6. Thumbs a finger can hit, rings round what is drawn.** The
  wheel's and the dial's thumbs are a 44 px box (32 px at a desk for the
  dial) that takes the keyboard, with the drawn circle inside it, and the
  ring drawn 3 px outside the circle, as the switch does it. A band
  handle's 44 px box reaches away from its band, and its ring is on that
  box: a ring on the drawn bar alone would be on an element with no
  focus. The wheel draws its dots on a canvas from `ledColor.ts`, reading
  `--off-dot` for its gray; it is lazy and never in the first load.
- **WP5.7. Palette favorites are this device's.** No command keeps a
  palette favorite yet, so the star is kept in `localStorage`
  (`glowstack.palettes.favorites`); it changes no light and stays live
  while the link is lost. A settings screen whose site document cannot be
  read says so with Try again, and reads it again when the config's
  generation moves past it (review 1, S2). A palette written as its own
  stops (`[[0, "#401000"], …]`, as `internal/palette` takes it) reads as
  the look's own: its row shows its strip and "This look's own colors",
  and the palette list shows it first, chosen, above the named palettes.
  Nothing rewrites the stops unless a named palette is chosen; Undo then
  gives them back exactly (review 4, N1). An editor for stops is not
  built.
- **WP5.8. Lights are the renderer's.** `house`'s `HouseLook.pitch` is
  the meters a light of the look takes as the renderer resolves a length
  in lights (`render.Layer.Pitch`: the pitch of the run holding most of
  its lights, the engine's `areaPitch`). The settings screens read lights,
  meters and feet with it and nothing else; while it is unknown they wait.
  `TestHouseLookPitchIsTheRenderers` checks it on every strip of the large
  site, a place of mixed pitches, part of a strip and a look on two places
  (review 1, M6).
- **WP5.9. A drag that is not a native range: `usePointerDrag`.** The
  color wheel, the dial, the band handles and the bands use one hook,
  which applies F6.5's rule (`kit/arbiter.ts`): the element has
  `touch-action: pan-y`, the browser decides a touch on its first
  touchmove, nothing is reported until it has declined it, a lift with no
  move is a tap, a mouse drags at once. A finger that starts up or down
  scrolls and changes nothing (review 1, M2); F6.11's walks find these
  controls on `/kit`, whose live demos are gated by the link. A slider's
  scale is held for the length of its gesture (`settings.ts`, `steady`)
  and each kind has its own ceiling (25 m/s for a speed, 250 for one
  already past it), so a finger held still near an end never runs away
  (M1). Length's control has `onChangeEnd`. Each of these controls hands
  F6.12's guard to its wrapper, so it reports only with a permit from its
  own gesture; a palette's star and a band row's header change no light
  and are `data-stays-live`. A disabled band strip keeps its handles in
  the page, unseen and out of reach, so its values do not come and go
  with the link. A setting's end that repeats the value just given (a
  key's step, then its change event) is not sent again: a second copy
  could land after an undo.
- **WP5.10. A band edit changes only the field edited.** Each band
  carries the engine's entry it was read from (`bands.ts`): writing back
  changes its color, or its width in its own unit, precision and mark,
  and nothing else; order, removal and a copy keep entries whole
  (review 1, M4).

- **WP5.11. A control shows the server's value, except during its own
  gesture; the gesture's end, by any route, clears everything it held**
  (reviews 2 and 3; since decision 29, P6.3). A control's value is its
  setting's (`kit/setting.ts`, made by `kit/useSetting.ts`):
  `kit/heldValue.ts` is its rule of what is shown, the server's value
  except while a gesture holds one of its own. The screen gives each
  control its setting in place of a change, an end and a cancel: the rows
  of the generated screen (slider, length, speed, angle, brightness), Seed,
  Color, a band's color, Bands and See-through. A press the control claims
  feeds it (P6.3); with `send` it sends each step (not for a release-only
  setting) and the end. A press's one ending lapses it: unless its end was
  sent, it clears the local value and tells the sender `'cancel'` before
  anything is drawn: `api/sender.ts`, the one sender (P6.2), then forgets
  its memory of what the gesture last sent and retires every step of it
  not yet sent: the one its pacer holds back and the one waiting behind
  the command in flight (`newest`'s `retire`; an end the person let go of,
  pushed back by later steps, waits again in its place). Leaving the
  screen retires the same way; a command already sent is not undone, and
  abandoning sends nothing (review 4, M1). A setting has one live binding:
  a press bound to it is the only one that feeds it, and once ended it is
  inert. A key's step, a typed value applied and a choice are completed
  changes (`complete`); a typed field (Seed) holds its own typed value,
  abandoned by the window's blur and the lost link, and its next change is
  taken at once, typed, pasted or dictated. A refusal arrives after its
  gesture has ended, so there is nothing left to clear. Controls that hold
  no value of their own (a choice, a switch, a palette row, a travel) need
  no setting: they show the server's value and a press is one completed
  step. What only a browser shows of it is read on `/kit` (`kit.test.mjs`,
  `settingKinds`: Seed, and a release-only row ended by a lost capture and
  by the link) and, wired to the house, in `tryon.test.mjs`'s settings
  case.
- **FX2.1. A completed change is shown until its own command is
  settled** (FX2, S50; review 1, M1). Ten quick arrow presses stepped
  each from the server's value, not yet moved, so they moved a look 1%.
  Now `complete` shows its value in place of the server's until that
  change's own command is settled, and the next key steps from it. Which
  command is its own is the commands' fact: `api/commands.ts`'s
  `collectPresses` gives the ids a send pressed, and `answerOf` the
  answer of one once it fires (never firing it; a command replaced in
  its queue never fires, and its waiter lets go). Settled is the store's
  fact (`api/settle.ts`: done once the state holds the reply's version,
  or refused, unconfirmed, restarted). Another hand's write is the state
  message's (decision 34): a write listed with another source, of one of
  the setting's things (`things`, the server's names, from
  `kit/members.ts`'s `useValueThings`: `look:<id>/settings/<key>` for a
  look on the house, none for a try-on's own value, unknown and so any
  other hand's write without a subject), or a gap, ends the showing at
  once, so the next key steps from the other hand's value. A gesture
  beginning, the control going inert, the window's blur, the lost link
  (`lapse`, `lapseAll`) and unmounting end it too. Nothing compares
  values, and nothing waits for a time; `shown` changes nothing.
  `kit/useSetting.ts` gives the store's facts (`storeAnswers`); a setting
  made without them shows the server's value at once, as before.
- **FX2.2. What Put on sends is seen before it goes** (S5, S7; review 1,
  M2). Put on puts on everything waiting (decision 30), and the list of
  it (`studio/Sends.tsx`, from `sends.ts`) is beside each button that
  sends it: the settings panel's foot and the command bar's panel. Each
  list on screen says whether it is wholly in view
  (`studio/sendsSeen.ts`: every row inside every ancestor that clips it
  and the window, read by a ResizeObserver and a scroll of what clips
  it). Every way to send (the button, Enter, Ctrl Enter, the bar's
  Enter) asks `sendsInView()`; when no list is wholly in view it opens
  Put on's question (`studio/SendsAsk.tsx`), the list whole, and only its
  Put on sends. The question fits the window (its list scrolls inside
  it), and its Put on waits until the list is acknowledged: all of it in
  view at once, or brought to its end by scrolling or End (`seenToEnd`),
  a deliberate act on the whole list, not proof that every row was read.
  Opened by the command bar's Enter, it is the bar's own: the bar's look
  is in it, and Cancel, Escape or its backdrop leave the bar as it was. The panel's foot shrinks to the room the panel has, its
  list part first (it scrolls), never its buttons.
- **FX2.3. A typed field's Enter is the field's press** (review 1, M3).
  `kit/TextField.tsx`'s `onEnter` with `enterOffer` reports Enter as the
  field's own action (`report('enter', …, offer)`), judged by its guard
  and given the offer drawn with it, kept at the key's down; a key's
  repeat sends nothing more. The studio's typed time (`Panel.tsx`'s
  `TypedTime`) uses it, with its button's press, both giving one offer:
  the lifetime parsed and the panel's subject. No form's submit sends a
  command.
- **FX2.4. The studio's other additions** (FX2). A time typed in the bar's
  forms (`studio/typedTime.ts`, the bar's reader with no names) beside
  the presets; the row menu's "Take off on one place…" with no place
  chosen (`studio/row.ts`), sending the existing `look.take_off {look,
  place}`; the bar's `why` act and "take X off Y" (`reader.ts`); a row's
  line when its look does not show, or shows in part (`stack.ts`'s
  `whyLine`, from `not_showing` and `cant_light`), and a chosen place's
  over the picture when Looks is not shown; a result cell dark at 0%
  opening its place's light path; the desk routes `look-time`,
  `try-more`, `try-setting` and `why-place` opening the studio in the
  state that covers them (`studio/subRoute.ts`). None adds a command.
- **FX2.5. The chosen row holds still, and the settings get their room**
  (FX2b; FX2b-room, the council's arrangement). With its settings panel
  open the chosen row has no line of tools: its brightness is the panel's
  Brightness (the row's strip and its twin code are gone), its Take off the
  panel's (`Take off {look}`, sending `look.take_off` alone), and its menu
  button (`Stack.tsx ChosenMenu`) sits at the end of its last line, which
  keeps the button's room. Choosing a row gives it one values line
  (`studio/rowWords.ts`: the house's value, and beside it the room of the
  value waiting, a box as wide as "100% waiting", held unseen until one
  waits), so nothing a first change brings takes height: no heading is held
  or brought over an edited row (the try-on's headings, title and line come
  with a new look), the cool note is the panel's foot's, and the stack
  (`onNeed`) counts what it draws and a few pixels under the last row;
  with a row chosen the chosen row's need stands for the stack's least
  (`--stack-least` 0). The key's marks a first change can bring, and every
  mark it has drawn since the row was chosen, are held unseen
  (`data-key-reserved`), each in its mark's own place (`stack.ts`
  `KEY_ORDER`), so a mark that comes or goes moves no other entry, the
  key wrapped on a row of its own too. Its limit: with the key on a row
  of its own, a mark absent when the row was chosen and not one a first
  change brings (Covered, Not wired, a gap) arriving from another hand
  adds its entry and may add a line, moving the rows (T-main review 1,
  N1: 71.8 to 99.2 px at 1440 and 130%). Under 1280 px the key stays
  beside the title and wraps in its own column. The settings' foot before a first
  change holds the buttons' height, and its list, given all its room to
  the control just used, is not drawn. The panel's lead: the why line,
  the full line where it and the way to Travels beside it fit two lines,
  else its count (`app/tryon.ts conditionShort`) with the full line as its
  tip and "Why?"; the sentence at the panel's body size, its tokens 28 px;
  in Travels the tiles come before the travel's name, so a tile pressed
  changes only words under it. A chosen row's bar is level with its last
  line, beside its menu; a place waiting on the chosen row is said by its
  bar, the panel's sentence and its spoken name, not by a line of its own
  (no room can be held for a name of any length). The place names' keys
  line comes with keyboard focus only (a click focusing a name under
  1280 px took the title a line taller and moved the name under the
  pointer).
  While the row's handles or menu hold focus or a press, `bring()` does not
  scroll, and a layout effect puts the row back if anything above it
  moved. The row last brought (`brought`) is brought again at each resize
  of the rows (the studio settling, a row's why arriving) until it is let
  go: with its choice, or at a scroll the stack did not make (T-menu). The
  stack's own scrolls (`bring`, `keepTop`, the held row, a row gone) record
  where they left `scrollTop` (`ownTop`); a scroll event anywhere else is
  the person's (a wheel, a key, a count pressed, or a script's scroll into
  view) and lets it go, so a later resize no longer moves the rows the
  person put in view. Kept past that, a resize brought the chosen row back
  and moved a bar out from under the pointer between a look at it and a
  right-click (WP9's menu, about one whole try-on run in six). A row taller than the rows' window (the house at its floor) is
  brought with its bottom at the window's bottom: its last line, menu and
  bar whole. `bring()` works in whole pixels (review 1, M3), and the
  menu's tip is a portal, fixed beside it, so hovering it changes no size
  the stack reads. With the settings panel open the row draws no amber
  line (choice (c)): the panel's lead has it. The handles' lock reason is
  their tip and a description that takes no height. `stack.ts`'s `mostOf`
  names a look only where it shows (showing "all" or "part"), lit on more
  than half of the house's places that have lights and not dark at 0%,
  with no tie.
- **FX2.6. Darkness is said only of the lights known dark** (FX2b,
  review 1, M6; FX1c's PT5 rule). `claim.Lights` counts the lights not
  known that are on strips recorded as not working (`Unwired`) apart from
  those that could light and are not measured (`Unmeasured`); `Why()` is
  `StripNotWorking` only when every light not known is unwired.
  `LookHere`, `Summary` and `House` say each group once with its own
  reason ("It stays dark" only when all of them cannot light); `House`
  takes the lights' reasons, not the path's aggregate. The desk's
  `whyHeading` heads a look dark for strips only when no controller step
  stops lights too.
- **WP5.12. A mouse click is a click.** `arbiter.ts`: a mouse press
  starts a drag only once it has moved more than `SLACK` (4 px); a release
  before that is a tap. A band's drag carries its own middle by how far
  the pointer has gone, so it passes a neighbor only when that middle
  passes the neighbor's, and a drag that never left its place writes
  nothing (review 2, R2). Every dialog `/kit` opens is gated by the link,
  and an opener that opens one says so (`aria-haspopup`), so F6.11's
  walks open it (S1).

- **F5a.1. A command is gated, guarded, then published.** `POST
  /api/ui/v1/do/{command}` takes the command's fields and
  `CommandRequest`'s in one object (an unknown field is refused). A
  command with a session passes `sessions.begin`: `admit` (F3b.6,
  F3b.10) and, in the same step, its id is held until it finishes, so a
  second request with that id while it runs is refused as `busy`, never
  run too. It runs, and every change it makes is guarded (F5a.2). If it
  took effect the hub publishes (`hub.update`) before the reply, so the
  reply's `v` is one the screen will be sent; the reply is remembered
  under its id; what undoes it joins the session's undo. A refusal is
  never remembered, so the person's "Try again", the same id with a new
  stamp under the new epoch, can still do it (plan review 2, B1).
  Nothing is retried or queued by the server, and nothing logs a refusal:
  it is routine. A command that has no answer to give a screen is a
  refusal with a stable `code`, the server's sentence and often a `fix`.
- **F5a.2. The deadline is checked at the moment of change.** The
  deadline `admit` returns is checked again by a guard run with the
  lock held, at the instant the change would be made, after any wait for
  the lock (`stack.Guarded`, and the guard of `App.SetDimmers`, which sets
  several dimmers all or none). If it has passed nothing changes and the
  reply is `stale`. `TestALateChangeNeverReachesTheLights` holds the
  stack's lock past a command's deadline with fake controllers on
  loopback: the change is refused and no frame ever shows it;
  `TestTheHubsDeadlineIsFourSecondsFromThePong` holds the 4 s itself, a
  command refused 4.1 s after its pong and done 3.9 s after. A guarded change also returns the layer as it was and
  its place (`stack.Was`), read in the same step, which is what its
  inverse needs.
- **F5a.3. Without a session.** A call with no session (a script,
  `busy.sh`) has no socket, epoch or stamp to check, so it is judged by
  the one time the hub knows: it must be done within 4 s of arriving
  (taken before any wait for the command lock), by the same guard. Its id, if it gives one, is remembered as a screen's
  is. It is the command line's when its User-Agent starts with `glowctl`,
  the API's otherwise; its changes reach every screen like any other; it
  has no undo, and `undo`, `conflict.settle` and the try-on form of
  `dimmer.raise` answer `needs_session`.
- **F5a.4. Order is kept per value.** A command that sets values obeys
  `seq` for each object and field on its own: each of a look's settings,
  its place, its lifetime, each dimmer. An older value is skipped (the
  reply says `skipped`); newer values in the same command still apply.
  The client keeps one command in flight per value while dragging
  (`newest()` in `commands.ts`), each value stamped at its own press, so
  a value held back is refused rather than done late.
- **F5a.5. Undo is by inverses, a screen's own.** Each command records,
  for each look and dimmer it changed, how it was before and how it
  left it. A session's commands with the same `group` are one step,
  however they interleave with others (the step then counts as the
  newest); a step keeps how each thing was before the group and how it is
  now. A group keeps the earliest "before" of each thing it touches, and
  nothing a later command of the group does removes it: a look put on
  stays put on; a look taken off keeps its first take-off's snapshot and
  order key, however often someone puts it back and the group edits or
  takes it off again; a value keeps its first before (one first set
  after the group took the look off takes it from that snapshot); a
  dimmer keeps its first level (review 12, R17). A session keeps 20 steps (plan decision 9). Each step has an id,
  kept while it lives and never used twice within a boot; every reply
  gives the newest step's text (`undo`) and id (`undo_step`). `undo
  {step}` names the step the screen showed (decision 19): if the newest
  step is not that one it is refused as `changed`, inside the
  transaction, and nothing changes. It takes back the newest: the
  dimmers set back, each look changed back in place, taken off, or put
  back with its id, seed, owner and order key (`PutBack`). A look's
  place in the stack is a key it keeps (decision 18, addendum): a pair
  of an exact position, which can always be divided again, and a serial
  from one counter never reused, compared position first, so no two keys
  are ever equal, on or off (review 11, R16). A look put on gets a
  position above every one given before, one someone reorders a
  position between its new neighbors (`Event.Reordered`), each with a
  fresh serial; a look put back goes above every look on with a smaller
  key and below every one with a larger, so
  removals undone in any order, by one screen or several, come back in
  their original order (reviews 9 and 10, R14 and N10). A reorder while a
  look is off marks the take-off's item.
  Nothing the step did not touch is changed. If anyone else touched
  what the step covers, `undo` answers `needs_confirm` with who and what
  and is sent again with `confirm` (F5a.12). Another source's mere
  reorder is not a touch: E1 doesn't stamp a look that only moved
  (E1.6). `conflict.settle` answers "Changed
  on another screen": `theirs` takes the look out of this screen's undo,
  `mine` puts this screen's version back, as a step of its own.

  | Command | Its inverse |
  |---|---|
  | `look.change` (settings, place, lifetime) | the look changed back in place, its owner too |
  | `look.change` leaving the place empty, which takes it off | `PutBack`, set and all |
  | `look.take_off` | `PutBack` where it was |
  | `look.take_off` with a place | the place set as it was (or `PutBack`, if that was its last place) |
  | `quick_light` | taken off |
  | `dimmer.set`, `dimmer.raise` | each dimmer set back |
  | `conflict.settle` `mine` | the other change put back; `theirs` has none and is not undone |
  | `undo` | none: it removes the step |

  The library's commands (F5c.1) each have an inverse too, deleting a
  saved look included: the look's entry as it was. So no command has to
  ask first for want of an undo; a screen still asks before a delete
  (P9a), and the try-on commands have no undo of their own (they change
  nothing on the house; `tryon.put_on` is one step).
- **F5a.6. The owner rule.** A look keeps its owner when a screen changes
  its settings, brightness or lifetime. A change of its place hands a WLED
  device's look to whoever changed it (`screen`, `cli` or `api`), and
  the device's segment reads off; undo gives it back
  (`stack.Guarded.EditOwner`). A quick light is the screen's.
  `TestTheOwnerRuleThroughUndo` reads the device's `/json/state` after
  each command and each undo.
- **F5a.7. Places, by decision E0.9.** `look.take_off` with a place adds
  it to `except`, so what is underneath shows; a place where
  `Engine.Showing` is 0 is refused (`not_here`). After any change of
  place the targets are put in `Engine.LitFirst`'s order, so `target`,
  the default travel and every old reader name a place the look still
  lights. A new place, or a target of a new set, that would light nothing
  because it lies inside a place taken off is refused
  (`lights_nothing`), with the place to put it back on instead; the
  command never rewrites `except` into smaller areas. An edit that leaves
  the place empty takes the look off (`stack.ErrTakenOff`) and is undone
  with `PutBack`. Sentences name places by `App.PlaceWord`, so a strip's
  own id reads as the strip and a zone's area as the zone.
- **F5a.8. `dimmer.raise`.** For a look on the house, or (with a
  session) this screen's try-on (F5b.1), leaving out the looks on the
  house the try-on changes; with no try-on it answers `no_tryon`. It raises only the dimmers at 0% that keep any
  of the lights dark: each zone holding one, and the whole house (the
  plan's extension of the owner's decision), to the level it had before
  it was last set to 0 (`App.LastLit`, kept in `dimmers.json`), else
  100%, all at once. The reply lists what it raised and the other looks
  that raising them lit (`raiseFor`, which takes any lights, for F5b's
  `mine` and E3c's light path). It is a change of dimmers, never a power
  command.
- **F5a.9. Who changed it, in the history.** A screen is recorded by its
  public name and the server's instance (`journal.By.Session` is
  `s3@…`), never by the session id that is its credential, so neither
  `history.json` nor `state.json` holds a secret; the hub names it
  `screen` only while that screen of this run is known. A command's
  `group` is the source's `Step`, and the history keeps one entry for a
  step's run of changes to the same thing: a drag of a dimmer or a
  brightness is one entry, saying where it ended (E1 review 1, N4). A
  listener still hears every change.
- **F5a.10. The client sends once.** `ui/src/api/commands.ts` stamps a
  command at the press (`Connection.stamp()`; with none, nothing is sent)
  and ends in `done` (with the reply; pending until the store's `v`
  reaches its `v`), `refused` (the server's words) or `unconfirmed` (no
  answer in 5 s, or none that says anything for sure). It never sends a
  command again by itself; "Try again" is the screen sending the same id.
  No state or data-fetching library; `crypto.getRandomValues` for ids,
  since `randomUUID` needs a secure page.

- **F5a.11. A command is one transaction** (after review 1; it replaces
  the parts of F5a.1, F5a.2, F5a.4 and F5a.5 that say otherwise). One
  place, `ui.do` in `commands.go`, runs every command, `undo` included,
  in this order, holding the UI's one command lock (`ui.commands`) from
  the first step to the last:

  1. **Admit.** First the boot: a command made for another start of the
     server is refused (`restarted`) before its id is looked at, so an id
     that ran before a restart can never run after it (F5a.14). Then the
     id: one already recorded answers with its first reply if it asks the
     same thing (`id_reused` otherwise); one older than the session's
     records is refused as `expired`, never run as new. Then the gate (a
     gone socket or a late stamp is `stale`), or, with no session, the
     arrival deadline (F5a.3).
  2. **Change, as one.** The command reads and changes the house inside
     one house transaction (`App.Change`): the dimmers' lock and the
     stack's lock are held together, the command works on a staged copy
     of both, and every read it makes (what a look is now, which dimmers
     are at 0%, whether someone else changed what an undo would take
     back) is of the house as it is at the write. Sequence order
     (`seq`) is checked here, against what this session last applied to
     each value.
  3. **Commit, or nothing.** With both locks still held, the deadline is
     checked once more, at the moment of the write; then the staged
     stack and dimmers replace the live ones together. If the deadline
     has passed, or the command refuses, nothing changes: not a dimmer,
     not a look. Another hand (the API, a WLED device, a timer) writes
     either before the transaction or after it, never inside it.
  4. **Record.** What is recorded is prepared inside the transaction,
     before the commit (the undo list on a copy, the reply's undo text), so
     a failure there changes nothing. `App.Change` commits and returns
     its listeners without running them; the command first records its
     outcome (the reply under its id, the seq of each value, the undo
     list) by assignments, then tells the listeners (the history, the hub,
     the WLED devices; each contained, so one that fails neither undoes
     the change nor stops the others), then publishes and puts the
     published version into the record. A reply never names a version
     from before the command: if publishing fails, the command answers
     `unconfirmed` (a 503, which the client takes as "couldn't confirm"),
     and its id, sent again, finalizes it then. So a command that changed the
     house is always recorded as done and its id never runs again. Still
     under the command lock,
     the session records the command's id with its reply, the seq of
     each value it set, and its inverses in its undo, all from the same
     result. Listeners (the history, the hub, the WLED devices) are told
     after the locks are let go.
  5. **Answer.** The reply is written after the lock is let go; it is
     exactly what was recorded.

  So a command is either all done and recorded, or not done and not
  recorded: an id cannot run twice (a duplicate waits for the lock and
  finds the reply), a value set out of order cannot land after a newer
  one, and undo never sees a step half-changed. `undo` changes back
  what it can all at once; a part it cannot take back (a place a reload
  removed) is left out and named in its reply ("…. Some of it could not
  be taken back: …"), never reported as "nothing changed". The ids and
  replies are behind one small interface (`commandMemory`, `memory.go`),
  so where they are kept can change without touching the transaction.
- **F5a.12. Undo asks if anyone else touched it** (decision 18). Each
  undo item (a value, a look put on or taken off, a dimmer) has a
  footprint (a value and its look's presence; a whole look; a zone) and
  a sticky mark. Every change by any source passes one point with the
  lock held (`Stack.Watch`, `App.WatchDimmers`) and marks, with who and
  what, each other screen's item it overlaps; a command's marks are
  registered at its commit, inside its guard with the locks held (none
  for a command not committed), and let go with their items (a step
  undone, dropped or past 20, a session evicted). A session's state
  (live, dropped or gone) is decided under the marks' lock by eviction
  and by a socket bringing it back, and read there by a command at its
  start and at its commit: a command whose session was evicted on its
  way is refused as `no_session` and registers nothing, whichever comes
  first. A group keeps its marks. Undo asks (`needs_confirm`) if any item of the step is
  marked; otherwise, or confirmed, it applies the inverses to whatever is
  there, says what could not apply, and the step goes. Nothing is kept
  outside the steps. The price: it asks even when the other change was
  reverted, and a Home Assistant dimmer write makes a dimmer undo ask.
- **F5a.12a. Redo** (decision 33; package E-redo). Applying a step's
  inverses, by an undo or a redo, replaces values; what each replaced is
  kept as the step that takes it back (`run.inverse`): for a look taken
  off, the look as it was with its key; for a look put back, the look; for
  values, the values replaced; for a dimmer, its level; for a kept file's
  entry, the entry its write replaced (a look, a show, a places value, a
  timed look), read under the write's locks. An undo's goes on the
  screen's redo list, a redo's back on its undo list, as a step of its
  own: a new id, a mark of its own, and the inverse's footprint, which
  includes the undone step's (a put-on's inverse, putting the look back
  by its key, also depends on the order of the looks), registered at the
  command's commit with the rest. So a redo is an
  ordinary step: `redo` names the newest entry (`step`, decision 19,
  refused `changed` for another), asks first (`needs_confirm`) when
  another source changed what it covers since the undo, and is applied by
  the path an undo of its kind takes (the house's transaction, or the data
  gate for a kept file, decision 25). This screen's next change of its own
  (any step it registers that is not an undo or a redo) empties its redo
  list; other screens' changes only mark. Several undos give several
  redos, put back newest first. Nothing of it is on disk.

  A redo says what it will apply, from the inverse it holds, wherever it
  is offered (the mine topic's `redo`, `redo_step`, and every reply's),
  asked about (`needs_confirm`) and reported as applied (decision 33,
  addendum). The original command is never replayed. A step keeps its
  command's words, without who (`undoStep.did`). A command whose step
  registers inside its write (a saved look's, a show's, the schedule's)
  sets them before it (`run.did`), since its reply is made after. When
  the inverse puts back exactly what the undone step left
  (`exactInverse`: every item has its inverse, and each restores the
  value its item set), the redo says the step's words (`undoStep.say`,
  "Put White on Porch"). Otherwise someone else's change was replaced,
  or a part was not taken back, and its words come from what it holds:
  - **the house's:** its values (`redoItemText`: "Set Porch to 70%",
    "Move Solid to Shed", "Change Solid on Porch: Brightness 70% and
    Color blue"). They are in the screens' words: a setting by the name
    the screens show it by, from the one dictionary (`SettingLabels` in
    `types.go`, which tsgen writes to `types.gen.ts` for
    `ui/src/kit/labels.ts`), and its value as the house says it where the
    house has a word for it: a share as a percentage, a travel or a
    palette by its name, a color by its name, an exact length of time.
    Blend and opacity are See-through. Any other value is not said: the
    setting alone says it changes. Never a raw value or an id;
  - **a saved look's:** its entries (`libText`);
  - **the other kept files':** the step's words, that they are as they
    were at the undo, a name it puts back, and the changes that marked
    it (`asLeft`: "Renamed Yard to Garden, as it was when you undid it:
    named Lawn, after B renamed Garden").

  The same holds for a redo's inverse on the undo list. A refusal
  shared with undo names Redo (`cannot_redo`, "so nothing was put
  back"). The specific codes of a kept file's write stay as an undo has
  them (`places_unreadable`, `places_changed`, `library_changed`,
  `no_data`, `schedule_unreadable`, `not_saved`).
- **F5a.12b. Labels: a step said as what was done** (package E-words,
  rule 1). A step's label names what it did, in the design's form (what
  a person calls the thing, then a past participle: "Warm white put
  on", "Porch set to 70%", "Glitter renamed Sparkles", "Timed Aurora
  drift off"), so it reads after "Undo:", "Undone:", "Redo:" and
  "Redone:". It has two forms: the label for the button, and the full
  form with where, for the line said once it is done ("Warm white put on
  Porch"). It is worked out from the step's items (`labels.go`), never
  from a command's sentence: on the undo list from each item's before to
  its after, what was done; on the redo list from after (what is there)
  to before (what the redo applies), what it will do. So a redo always
  says what it will apply (decision 33's addendum), and a redo put back
  on the undo list is said as what the redo did.
  - **Settings** are said in the screens' words: "Solid changed:
    Brightness 70%" (`valueText`, from the one dictionary).
  - **Several parts:** looks of one kind are said together ("Red comet
    and Warm white put on"; past two, "3 looks put on"); past one kind,
    the first part and how many more.
  - **On the wire (additive):** `undo_label`, `undo_full`, `redo_label`
    and `redo_full`, on the mine topic and every reply. `undo` and
    `redo`, an undo's reply, its question and the journal are as they
    were.
  - **No label has a fixed bound.** A palette's name, which the config
    does not bound, can be a setting's value, and the full form adds the
    look's place line. Even with names at their limits (a look 60
    characters, a place, group or travel 40) and no palette there is no
    stated maximum: one example is two looks put on together, 132
    characters, and two taken off are 135. The server never cuts a name
    to fit.
- **F5a.12c. One adjustment, one step** (decision 36; package E-words).
  The screen says which adjustment a command belongs to, by its `group`,
  as it does for a drag. The server joins by group only. A command with a
  group joins that group's step on the screen's undo list (`addStep`,
  decision 18 unchanged: the earliest before, the footprints' union,
  every mark kept). A command with no group is a step of its own, which
  is all the old interfaces send.
  - **Where a group is kept:** for the house's commands and the places'.
    The travels' commands are discrete (`run.discrete`, so `travel.move`
    and the others drop a group), and so are the other commands outside
    the house (the library's, the schedule's: `do` clears their group).
    `groupClash` refuses a group that would put a kept file's change and
    the house's in one step. The server does not judge which kinds of
    house command may join one group.
  - **No clock, and no rule of the server's own:** what ends an
    adjustment is the screen's to see (decision 36, items 2 to 5). A key
    sent before the news of another hand's write joins the marked step,
    as a drag crossed by another hand does.
  - **A step a redo puts back carries no group** (`inverse` makes it
    with none), so a stale group never rejoins it.
  - **The raise target** (item 7): a grouped command that leaves a dimmer
    at 0 keeps, for the light path's raise, the before-level of the step
    it landed in, when that is above 0 and nothing has marked the step
    (`keepStepLit`, `House.KeepLastLit`). Otherwise the level stays as
    tracked: the one before the write that reached 0.
- **F5a.13. What "never late" means.** It is the hub's own deadline at
  the moment the change is made to the stack or the dimmers (decision 8
  in the build's records, items 5 and 6): a command changes the house
  only if, on the hub's monotonic clock at that moment, it is no more
  than 4 s since the pong its stamp names. It is not a promise about when
  a frame reaches a controller: the frame loop draws the changed stack on
  its next frame, and the output stage has no command deadlines. A
  command with no session has only a deadline from its arrival (F5a.3),
  as the plan allows.

- **F5a.14. A restart forgets commands, and refuses theirs** (the build's
  decisions, section 11). Nothing about commands is written to disk:
  sessions, ids, replies and undo live in memory, and the stack, dimmers
  and library survive a restart as before. Every command from a screen
  carries the server's `boot` (from `POST sessions` or `GET server`), and
  one whose boot is not the server's is refused as `restarted` before
  anything else. Within a boot, an id is answered with its first reply
  while it is among the session's last 1,024; past that it is refused as
  `expired`. A screen's id begins with its seq (`<seq>-…`, checked against
  the command's seq), so its age goes with it: "Try again" sends the id
  with the seq it was made with, and the server, keeping the highest seq
  it has forgotten, refuses it once forgotten; the same id with another
  seq is refused. The client keeps its seq with the session, across
  reloads. A tab copied earlier can resume the session with a lower
  counter, so the server keeps the highest seq each session's commands
  have brought this boot (`session.taken`, raised before anything can
  refuse the command) and gives it on the socket's first message
  (`StateMessage.seq`, read under the same lock as the epoch's rise);
  the client raises its counter to it (`Commands.floor`, only up) before
  that message makes the screen live, so no press stamps below a mark or
  the low water it did not make (review 5, M2). A command with no session has no seq: every id it forgets is
  kept, as expired, for the rest of the boot, and once 65,536 are kept a
  new id is refused rather than one forgotten ever being run (fail
  closed). `glowctl do` fetches the boot once per run (or takes `--boot`):
  within a run it never sends a command after a restart; to send one
  again from another run, give the same `--id` and the same `--boot`,
  since a new run with only `--id` takes the new boot and runs it again.
  A script that calls the endpoint without `boot` is done at most once
  within one start of
  the server only. On a screen open across a restart, the client ends
  every command still waiting as `restarted`, never sends an id from
  before again, and says what it was left with
  (`WORDS.restartedUndo`, `restartedPending`; "Nothing to undo"), for
  the screens that send commands to show; a press made before the
  restart and fired after (a drag's held value) is dropped, not sent.

- **F5b.1. A try-on is the screen's own stack.** Each session has an
  ordered list of looks waiting to be put on (`tryon.go`), at most 12: new
  looks (`t1`, `t2`, …) and changes to looks on the house (`e<id>`),
  which the house never sees. A try-on is one immutable value
  (`tryState`), replaced whole: a command builds the next value, each look
  in it checked by the engine, inside the house transaction, and stages
  it with `House.Also`, which puts it in place at the commit, after the
  deadline is checked with the house's locks held, or not at all (review
  1, R1 and R2). So a refused or late command leaves the try-on exactly
  as it was, and the hub and the frames read a whole value without a lock
  (R4). A change to a look on the house records which values the try-on
  sets (undo.go's value keys); everything else follows the house as
  others change it, by a re-anchored copy, so the pattern keeps its place
  (a reader's catching up is kept only if no command replaced the value
  meanwhile). A look
  taken off the house leaves its change `gone`: not drawn, and Put on
  refused (`gone`) until it is dropped. Lifetimes are kept beside the
  looks, not on them, so a look that would end while tried is still
  drawn. Its looks are drawn on the try-on's own clock (a
  `clock.Preview` following the house; a rehearsal has a clock of its own, E9a.2),
  and a speed change made in a try-on is anchored at that clock's time,
  as `stack.SetDrawnClock` does for a stack (E2b's report). `tryon.start`,
  `add`, `change`, `drop` and `clear` never touch the house stack (its
  version is unchanged; `TestATryOnIsThisScreensOwn`); they obey the
  deadline (checked at their commit, since `House.Also` makes a private
  change a change) and `seq` like any command, and have no undo. `tryon.put_on`
  is one house transaction and one undo step: each change made in place
  by look.change's rules (the owner rule included), each new look pushed
  on top in order with the seed it was tried with, and, with `only`,
  every other look taken off; the try-on is cleared in the same commit.
  The try-on has a version (`mine.tryon.version`, an opaque string) that
  covers everything Put on and a try-on Raise read: the try-on's own
  counter (every command that changes it, and a look it changes leaving
  the house), the house stack's version, the dimmers' version and the
  config generation (WP1 reviews 6 and 7). They are read in the command's
  transaction with the stack's and the dimmers' locks held, and a reload
  publishes its new config holding the stack's lock too (WP1 review 8,
  R12c), so nothing the version covers can change between the comparison
  and the commit: every writer of the four comes wholly before or wholly
  after. A change to
  any of them, by anyone, makes a press naming the older version a
  `changed` refusal: spurious at times (a fade ending, a dimmer Put on
  doesn't read), never missed. The topic reads the four before what they
  cover, so the version a screen is shown is never newer than what it is
  shown, and every change to the house stack sends each screen its new
  version. `tryon.put_on` and `dimmer.raise` with `tryon` carry
  the version the screen showed (`expect`, required from a screen) and
  are refused as `changed` inside the transaction, changing nothing, when
  it is not the try-on's now (the build's decision 19): the server never
  chooses, after the press, which try-on goes on. A reload drops the try-on looks the new config can't draw.
  Nothing about a try-on is kept across a restart.
- **F5b.2. A try-on's own frames.** A screen watching `show: "mine"`
  while it has a try-on is sent frames drawn for it alone (`tryfeed.go`):
  the house's live looks with its try-on applied (its changes in place,
  its new looks on top), without the dimmers (decision O2), with flag bit
  0. Each is drawn by a goroutine of its own, with its own engine and
  compositor, at the screens' 20 frames a second, so the house's frame
  loop never waits for one. Only the drawer a screen's stream belongs to
  may publish it, checked under the lock that stops the drawer and drops
  the stream, so a frame drawn while the try-on was cleared never comes
  back after the house's frames took over (review 1, R3); it is a second stream of the socket's feed,
  so the socket's pacing, acks and dropping are the house's. At most 8
  are drawn at once (`maxTryFeeds`), kept in the order the screens
  asked; the ninth is told in its mine topic (`tryon.too_many`) and sent
  the house's frames, unflagged, until a place is free. A screen with no
  try-on, no socket, or watching the house costs no drawing. Measured on
  the large site with busy.sh's twelve looks and a moving look on
  everything (`go test -run '^$' -bench Frame -count 5
  ./internal/uiapi`, medians): the house's own frame 6.92 ms and 6
  allocations; one try-on's frame 3.98 ms, 263 kB and 57 allocations
  (mostly the captured frame); eight try-ons' frames 35.7 ms. At 20 a
  second, eight try-ons cost about 0.7 of a core, on goroutines apart
  from the frame loop.
- **F5b.3. `mine`, the private topic.** One per screen with a socket,
  sent to it alone (`hub.setPrivate`): its try-on (with its version) (each look with its
  place and settings, the dimmers at 0% that would keep it dark with the
  level `dimmer.raise` would set, the other looks raising them affects,
  and the looks it goes on top of), its undo text and the id of the step it names (`undo_step`, which `undo` carries), the saved path its Undo would bring back, when that Undo would bring back one deleted path (`undo_of`, read-only, its exact name: W6b.4), and a conflict (an item of its newest step another hand has marked, decision F5a.12): a look
  its newest step changed that another hand changed since. It is rebuilt
  when the house, the dimmers or the library change and when its screen's
  own command changes it; a change to it raises `v` like any topic, and
  a command records the screen's own state before the hub publishes, so
  the reply's `v` covers its effect on `mine` too. A new socket watches
  it with the shared six; no other screen's messages ever hold it.

- **F5c.1. The library's commands are one entry each.** `looks.save`
  (from a try-on's look or a look on the house; a new look named, or one
  replaced), `rename`, `duplicate`, `delete`, `favorite` and `restore`
  each set one look's entry in the data folder's `presets.saved.yaml`
  (its saved version and its pin) through `app.Held.SetSavedLook`, one
  write, recorded in the history. So each one's inverse is that entry as
  the write replaced it, which undo puts back, asking first
  (`needs_confirm`) when its item is marked (K1.4). They write a file, so
  they run outside `App.Change`, with the data gate held (K1.1), in the
  same command transaction (`ui.do`, its lock, admission and record), and
  they change the library and nothing else (F5c.3). `SetSavedLook`:
  first everything that can fail, with no lock on the house (the library
  as last published decoded, the new version checked, the new library
  made with `config.WithSaved`, `library.json` staged beside the old one);
  then one `Keep` of `presets.saved.yaml` (K1.2: the deadline, the
  comparison with the bytes last read, the rename, the moment the change
  is made); and the new library put in use
  in memory (`App.Config`), which every interface reads: the engine takes
  a look nobody owns yet from it (`Engine.Catalog`), and `/api/v1` gives
  a layer its base from it when it gives it a look, so a look saved here
  is put on by `/api/v1`, `glowctl` and the WLED devices at once.
  `library.json` is written so that it is right whenever the saved file
  is: a hash it gains goes in before the saved file's rename (at the
  deadline, and put back if that rename is refused), a hash it loses
  only after it. A refusal before the
  rename deletes the staged files and leaves nothing. A write that
  reports an error once it is in place is a change made
  (`storage.Landed`). The rename is the last check an application can
  make: the system's rename is not promised never to stall.

  Tests, and what they cover. `TestEveryNewCommandIsRefusedWhenLate`
  holds each of the 14 new commands, in one world and with one successful
  set of fields, past its deadline at each point it can block: after
  admission, waiting for the house's locks or the library's (reached by
  a pause, not observed at the lock), just before the house commit,
  inside the staging of each file, and at the commit of the saved file
  just before its rename, each refused and leaving the world as it was.
  (The point "at the saved file's last read" went with K1: a library
  command reads no file before its write.)
  `TestEveryRefusalChangesNothing` and `TestARefusalLeavesNothingBehind`
  run 57 refusals; the second runs each in one world and not in its twin
  and then both through another screen's library change, a reconnect of
  the same session, a Put on and a restart.
  `TestNoLibraryCommandChangesWhatPlays` is F5c.3's property.
- **F5c.2. A look from the config files** (decision O4). The config
  files are never written. Changing such a look (save over it, rename)
  saves the app's version in its place, which the `looks` topic marks
  `shadows` ("Changed here"); the original's hash is kept then in the
  data folder's `library.json` (a new file; `presets.saved.yaml` keeps
  its schema), and `original_changed` says when the file's original no
  longer matches it. It has no delete (`config_look`, with why);
  `looks.restore` takes the app's version away so the original shows
  again, and is undone like the rest.
- **F5c.3. A look on the house owns its settings; the library never
  changes the lights** (the build's decision 17, after the council; it
  replaces the freeze at a save, its record and its recovery, which four
  reviews found wanting). A layer that names a saved look carries a
  hidden copy of it, its base (`stack.Layer.Base`: the look's id, name,
  pattern and settings as they were when the layer took it), which the
  layer's own `params` override. The stack fills it (`Stack.Fill`, from
  the library as it is then) when a layer is put on or given another
  look, never in validation; it is saved beside the layer in `state.json`
  as `base` (no schema change; an older binary ignores it); and it is
  carried through edits, undo (a change of look puts back its base),
  transactions, previews, try-ons and the WLED devices' memory.
  `Engine.Expand`, through which rendering, validation and re-anchoring
  reach a look's settings, reads only the base. So a library command
  takes no lock on the house, writes nothing to `state.json` and swaps no
  engine, compositor or pattern state, and still nothing that plays, on
  the house, fading out, in a preview or a try-on, changes; a look put on
  afterwards is given the new version.
  - **A start.** A layer plays its base. A `state.json` from before bases
    is given them from the library loaded at that start, as every start
    did, and is written so before any library command is accepted
    (`App.migrateBases`). It fails closed: if the state file can't be
    written, or is there but can't be read or understood, the library's
    commands are refused with the reason, and the file is left as it is. One change for the owner: a look edited in the config files
    while Glowstack is stopped no longer changes what was playing at the
    next start; it applies to looks put on afterwards, or at once through
    a reload while running.
  - **What the old interfaces show** (`App.Shown`). A layer shows
    `preset: X` only while the library's X is the version it owns (two
    versions are compared as one canonical JSON encoding of their
    settings, so the library's YAML ints and `state.json`'s floats are the
    same look);
    otherwise it is shown as the old program showed a look it kept as it
    was: its pattern and settings written in, named as the look was.
    `/api/v1`, `glowctl`, the WLED devices' `ps` and the live map show it
    so, and an `/api/v1` edit of such a layer edits it as it is shown.
  - **The old entry points keep today's behavior, explicitly.** A reload
    (a hand edit, `/api/v1/reload`, and `/api/v1` saving or deleting a
    look without the library flag, which reload) gives the layers that
    showed a look it changed the new version, and drops those that showed
    a look it removed, as its own work in `settle` (`followed`); a layer
    the library had already moved away from is left as it is. Saving with
    the library flag still writes the look into the layers that show it
    (`FreezePreset`). `internal/compat` passes unchanged.

  Tested by `TestNoLibraryCommandChangesWhatPlays`: a house with a config
  look on the porch, a saved look with its own override on the shed and
  in another screen's try-on, and a saved look fading out (each checked
  to be there, `TestTheLookWorldIsWhole`), through twelve seeded runs of
  six library commands, each starting with a save over one of the looks
  that are on, with a stop copied at a step of that save, which passes
  every step. After every command the fakes' frames, the try-on's own
  frames and every look as the engine expands it are as before; started
  again from the stop, the house plays what the same house plays started
  from before any command. With the library's version planted back into
  the live looks after each command, eight of the twelve runs fail (the
  other four start on the look fading out, which that plant leaves).
  `TestLooksPutOnDuringSavesKeepTheirVersion` puts looks on through
  `/api/v1` during saves. A frame costs the same: `BenchmarkHouseFrame`
  on the large site, the two trees run in turn, medians of ten, 7.80 ms
  before and 7.68 ms after.
- **P1.1. One function writes where a look is** (`ui/src/app/placeLine.ts`).
  It arranges the names the server sends and makes none: a set whose
  lights are exactly one listed place's is that place; a group the owner
  made (none until the places overlay) stands for its members; the phone
  joins with "and" ("Shed and Porch steps", "Fence, except Cart gate and
  Loft eave"), the stack with commas. P4a and D1b use it.
- **P1.2. Tonight's fold.** Up to three looks are full cards (p-tonight
  draws three); beyond that the newest two stay whole and the rest fold
  to one line each, under "on top of N more". Nothing is cut with an
  ellipsis: a long name or place wraps.
- **P1.3. The favorites are at the end of Tonight, in the flow,** not
  pinned over the cards: on a short screen they sit above the tabs (the
  screen fills the column), on a long one after the last card, which ends
  at least 16 px above them at every count (standing difference 2;
  `restart.test.mjs` reads it as drawn, on a screen too short for the favorites to be pushed down). With no favorites the row is
  "Looks" and the first six (plan 3.7; "Choose favorites" comes with
  managing looks, P9a).
- **P1.4. A card's brightness is its strip from the first paint**
  (P4a.1). Nothing links to Adjust (a placeholder until P6a).
- **P2.1. Thumbnails are drawn from the sprite** (`api/thumbs.ts`,
  `app/Thumb.tsx`): a tile is a grid of dots, each row the strip one
  frame later, so the pattern's movement reads as it travels; one
  animation loop draws every thumbnail on screen at the sprite's rate,
  none off screen or hidden, and the resting row under reduced motion. A
  still picture (a favorite, a folded card, the try-on's strip) takes the
  resting row's colors. Tiles are laid out whole from the start: a
  guessed height (`content-visibility`) grew the list as cells first
  drew, moving the page under a reader; off screen a thumbnail draws
  nothing.
- **P3a.1. A try-on is seeded by its link** (`/try?look=` or `?pattern=`,
  `&on=`) only when the screen has none (plan decision 8); with `&swap=1`
  (Looks adds it while a try-on is open) the look tapped takes the place
  of the one in the sentence. The link is then replaced by plain `/try`,
  so a reload does not start it again.
- **P3a.2. The place list is a task screen of its own,** `/try/place`
  (the first form of the list of places): it has a URL like every sheet,
  and closing it with the down arrow goes back to the try-on. Everything
  first, then each zone with its places (a place that names no zone sits
  under the zone whose lights hold its own), and a place of more than one
  strip opens to its strips, each choosable (`run:{strip}`). Each row
  says why it cannot light by its strips' own condition ("Not wired
  yet", "Needs repair", "To be replaced"), never all as not wired.
  Choosing on the picture is P5's (the ladder), and the list does not
  offer it. The time sheet is a sheet over the try-on at `/try/time`, so
  Back closes it to the sentence.
- **P3a.3. Leaving keeps the try-on; the X drops it.** Back, a tab or a
  link leaves the try-on on the server, and every screen with the tab
  bar shows the cool bar above the tabs, which opens it again. The X
  sends `tryon.clear` and leaves once that is settled; refused, it stays
  and says why.
- **P3a.4. Put on, and what Back does after.** Done and settled (P3b.3),
  the screen goes to Tonight in the try-on's own history entry (a
  replace), so Back from
  Tonight never returns to a try-on that is gone, and the session's undo
  (Ctrl Z at a desk; the phone has none, FX11) takes it back. "Put on, and take everything else off" is in the menu
  beside the button; holding the button for it is not built.
- **P3b.1. Could not confirm, then the truth.** With no reply (5 s, or an
  answer that says nothing), the red line says "We couldn't confirm
  {look} went on. Checking…" under the alert icon from the start (the
  first moment is already a failure of the reply, if not of the look),
  the button waits, and the sentence stays frozen (P3b.3: the plan let
  the try-on's controls stay live while checking; the review's rule,
  that what is shown is what Put on does, keeps them still). The screen
  knows the truth once the hub has answered a ping sent after the
  command gave up (`api/client.ts`, `heardSince`): the hub sends pending
  state ahead of that answer, and refuses any command older than its
  deadline, so the try-on still there means it did not go on. Then "Try
  again" sends the same id once; gone means it went on. A restart gives
  `restarted` and the restart's line, never "Try again".
- **P3b.2. Undo's words are the server's** (`mine.undo`, `undo_full`),
  so a reload keeps them. After a restart Ctrl Z says the restart's line
  (`restartedUndo`) until the next change. A try-on lost with the session
  is said once, by name, in the bar above the tabs until dismissed
  (`api/mine.ts`, `useLostTryOn`). A key pressed while an earlier key's
  answer is unsettled (P3b.3) does nothing; that answer is said when it
  comes.
- **P3b.3. One rule: what is shown at the press is what the command does,
  and the screen says on only what the house confirmed** (WP3 reviews 1
  to 4; the build's decision 19).
  - *Bound on the server.* `tryon.put_on` names the try-on's version on
    screen (`expect`, read from `mine.tryon.version` at the press);
    `undo` names the step its words describe (`step`, from
    `mine.undo_step`), the confirmation the same step. The server does
    exactly that or refuses with `changed` and changes nothing; the screen
    then says "That changed." at once, and "That changed. Here is what it
    is now." only once the state that carries the change has arrived (the
    try-on's version, or the undo step, is no longer the one pressed),
    never over what was pressed; the person presses again. An Undo whose
    answer is lost says to check what is on, not that its label is what
    it would take back now. "Try again" after no answer sends
    the same id with the same `expect`. Whatever happens between the press
    and the answer (an edit whose answer was lost and lands late, a start
    still on its way, Back and another look, a link, another command, a
    second screen) can only make the server refuse, never act on something
    the screen did not show.
  - *The raise* carries its whole meaning: the zones at 0% and the levels
    its button names, read at the press, sent as `dimmer.set` in one undo
    group (`app/lock.ts`), so it needs no version. Its words say what
    it sets: "Raise Porch to 80%" for one dimmer; for more, "Raise 3
    dimmers", with each dimmer and its level on a line of its own under
    the button (and in the button's accessible name). The line above it
    says which dimmers are at 0% (two named, more counted) and which other
    looks are on them, from the try-on's `also` ("Also on Porch: Hearth
    glow and Quiet blue on Shed."): where they are, never that they will
    be lit (decision 20). After the raise, what is lit is what the house
    measures. The words, then the button, then the list stack in one
    column, so at 320 px and 130% text with every dimmer at 0% nothing
    goes sideways and the button never covers its words (WP3 review 5,
    R5.1; `tryon.test.mjs` checks it against the visible width, and the
    sweep's dark pass sweeps a try-on on the whole house).
  - *Settled answers* (`api/settle.ts`). The screen acts on an answer
    only once it is settled: "done" means the store holds the state at the
    reply's version (or a new boot's first state). Tonight is entered on
    that, never on the reply alone; Undo and the raise wait the same way.
  - *What the screen keeps, to read well.* The sentence shows `mine`'s
    try-on; a part being changed shows the person's value only while its
    change is unanswered (the brightness under a thumb), then the server's,
    with a refusal or "couldn't confirm" said at that part
    (`app/edits.ts`). Put on waits while a change is unanswered, so the
    sentence it names is not one the person is still changing. From the
    press of Put on until its answer the sentence holds still: it shows
    the try-on as it was pressed (`app/putting.ts`, `useShownTryOn`),
    whatever state arrives meanwhile, and the new state shows with the
    answer (one line under it says why). The list of places, the time
    sheet and the cool bar read the same. Nothing else is locked: the locks built for
    reviews 1 and 2 are gone, since the server's check makes them
    unnecessary. The Put-on state lives in `app/putting.ts`, so Back
    does not drop it; the cool bar says "Putting on…" or "Checking…".
  - *Tested as a rule* in `ui/e2e/sentence.test.mjs`: each part (look,
    place, time, brightness) against a refused change, an unanswered one,
    one pending at the press and one attempted while Put on is pending;
    Put on with the reply before the state, the state before the reply,
    and refused; Put on pending, answered and lost, against Back and
    another look, an in-app link and a second source changing the house;
    review 3's three reproductions (a first start landing after Put on is
    pressed for a second; an edit whose answer is lost landing after Put
    on is pressed; Undo with a lost answer and a stale label, and Undo
    pending while another look is put on); review 4's two (a state
    arriving while Put on is unanswered leaves the sentence as pressed; a
    `changed` refusal ahead of its state says only "That changed."); the
    raise against the place changed meanwhile. Each checks the command named what was on screen,
    and that the house holds exactly that or nothing new, read from the
    server.

- **WP8.1. The studio is one screen, laid out to the window.** At a desk
  every route the studio shows (`/`, `/try` and its place and time,
  `/look/{id}` and its settings and place, `/looks`) is the same screen
  in another state, so moving between them keeps the keyboard where it
  is. A route whose desk view a later package builds (`/place/…`,
  `/light/…`, `/places`, `/dimmers`, `/device`, `/why/…`: the desk form
  `later`, `app/routes.ts`) says at a desk what it is, that its view is
  not built there yet, and "Back to the studio" (`page.ts`, `notAtDesk`),
  never an unrelated studio (review 1, S4). The desktop shell is the
  window's height (at least 520 px, below which the page scrolls): the
  top bar, the state bars under it (Reconnecting, Practice mode), then
  the studio. The house keeps at least 240 px; the stack takes what it
  needs up to the rest and its rows scroll between the place names and
  the result row. With the settings panel open the band above the stack
  keeps 60% of the studio, so a long stack does not leave the panel no
  room (the design gives the panel no floor; this is the build's).
- **WP8.2. What the phone and the studio share is in `app/`.** The
  try-on's state and commands (`putting.ts`, `edits.ts`, `lock.ts`,
  `useSeed.ts`, `useBrightness.ts`), its sentence and words (`tryon.ts`,
  `tryWords.ts`), Looks' filters (`looks.ts`), the list of places
  (`places.ts`), Tonight's figures (`tonight.ts`), `useSite`, `later()`,
  Undo's rules (`undoing.ts`: what a key sends or says, and how long its
  line stands; the desk's keys and line are `studio/StepLine.tsx`) and one
  setting's editor (`SettingEditor.tsx`, the phone's setting screen and
  the studio's panel). The shells differ; the meaning does not.
- **WP8.3. At a desk an edit is tried on first, made by its first change**
  (`studio/useTryEdit.ts`, `studio/tryEdit.ts`; decisions 27 and 28).
  The panel's look is the chosen row's (`/look/{id}`) or the newest look
  tried on. Opening or closing a row's panel, another row and leaving
  the studio send nothing: a chosen row is drawn from the house topic,
  its controls ready, with nothing waiting (no Put on, no "this screen
  only") until `mine` holds its edit. Every change of a look that is on
  names the look, first step and later steps alike, through the one
  sender (`api/sender.ts`: one queue per setting, paced while dragged,
  its end sent once, an abandoned gesture's unsent steps retired, the
  panel's leaving retiring what was not sent while an end let go of
  still goes); no change depends on an earlier one having landed, and
  the client keeps no lifetime of the edit. The sender and the subject
  are keyed by the look's id, so the gesture that makes the edit keeps
  its queue, and an open setting stays open, when the edit appears. A
  new look's changes name its item, as the phone's do. A change the
  panel cannot send (a Put on unanswered) is the gesture's cancel, and
  its control says why (`guarded`).
  - **The panel's controls are on the press** (WP7's merge of WP8; P6.3).
    The brightness strip and every control of `SettingEditor` and
    `SettingsColumn` take a `setting` (`kit/useSetting.ts`), which a
    press the control claims feeds, as on the phone; none passes the
    three callbacks any more. `guarded` passes a press's claim of its key
    through without asking the lock (a claim sends nothing; its steps
    are asked), so the sender-level binding per key holds in the panel as
    everywhere: a second press on a key a live press holds is refused.
    The panel is drawn in one place whatever its subject, so when the
    edit appears under a drag its first change began, the strip, its
    press and its setting stay, and the drag's held value and queue with
    them (the desk case of `ui/e2e/tryon.test.mjs` holds the drag until
    the edit appears, then finishes it). While the lock holds
    (`app/lock.ts`: a Put on, a clear or a replacing start unanswered)
    the panel's controls are disabled by it (`controlsWait`, passed to
    `SettingEditor` as `disabled`), so they are inert: the render that
    shows the lock voids every permit (`gestures.draw`), a press under
    way ends at the next thing it is given, and at that render's commit
    if nothing comes first (P6.3's ending at commit). Before that, the
    lock's own source ends every gesture under way (review 7, N3):
    `ending()`, and a Put on's press (`putOn`), call the kit's
    `abandonEverywhere`, as the link's loss does, so a press ends in the
    task of the end's press, and what it left waiting in a queue (a step
    behind the one in flight) is retired then; only a command already in
    flight when the end was pressed can still be answered after. The
    phone's try-on settings screens take the same lock as `disabled`
    (`useTryScreen`'s `lock`).
  - **One subject per panel** (decision 31; P6.3's table). The studio
    opens the panel as a subject (`<Subject {...panelSubject(subject)}>`
    in `Studio.tsx`): kind `edit` with the look's id for a look on the
    house and for its edit alike, so decision 28's first-change drag keeps
    its instance, its queue and its held value when the edit appears;
    kind `item` for a new look, the bar's leftover too. Another row is
    another panel: the old one's unmount ends its presses, lapses its
    settings and leaves its sender (`openPanel.hold`'s cleanup, a layout
    effect), and the new one makes its own (`useEditSender` takes no
    subject: it reads the boundary's). So a drag begun on one row, with
    another row chosen by a click or by Enter while its pointer is down,
    sends nothing to the second look, which shows its own value (the
    desk case reads both).
  Each command is tracked with the
  try-on's other changes, the first one's too, so Put on waits for them
  and then names the try-on's version (decision 19); M1's rule is
  unchanged. Escape and Discard count a change still unanswered as
  something to discard: Discard retires the open panel's unsent steps
  (`studio/openPanel.ts`) and sends `tryon.clear`. The place and the
  time are one press each (`changeEdit`); a look pressed or dropped is
  `studio/actions.ts`'s. Nothing in the panel reaches the house but Put
  on and the amber line's raise. The server says a try-on's `values`,
  `pitch` and `see_through` as it says a look's on the house, so the
  panel shows every setting.
  - **The wire (additive):** `tryon.change` takes `edit` (a look on the
    house) in place of `item`, exactly one of the two, else
    `bad_request`. With `edit: L` it changes this session's edit of L,
    and if there is none it makes it (built as `tryon.add {edit}` builds
    it, `editItem`), applies the change and stages both as one state,
    appended, replacing nothing; it answers `item: "e"+L`. It refuses
    `not_found` (L not on the house), `too_many` at the cap, a swap
    (`bad_request`), and whatever the change is refused for: every
    refusal stages nothing and records no ordering state. It is not on
    Undo.
  - **The marks:** `tryon.clear` (also on an empty try-on, which it no
    longer refuses), `tryon.put_on` and a replacing `tryon.start` record
    their seq as the session's try-on mark, and `tryon.drop` records its
    seq for its item, each committed with its command and only rising
    (`run.mark`). A change naming `edit` whose seq is below either mark
    answers `skipped` and makes and applies nothing: pressed before a
    Discard, a Put on, a replacing start or its edit's drop, it never
    remakes the edit after. (Read for every `edit` form, not only one
    that would create: an edit there now was made after the mark, so an
    older change must not reach it either.) The `item` form, the phone's,
    reads no mark. `internal/uiapi/decision28_test.go` holds each path
    with explicit seqs on the manual clock.
  - **The other crossing, held at the screen:** the marks order a change
    pressed before an end; a change pressed after an end and arriving
    before it would be emptied by it, and the server cannot tell. So
    from the press of an end (`tryon.clear`, a replacing `tryon.start`;
    Put on has its own hold) the screen sends no change (`app/lock.ts`,
    `ending`), until the end's outcome is definite (done, a refusal the
    server's handler wrote, nothing sent, a restart) or, unconfirmed
    (the fetch rejected, an answer that is not JSON, a 5xx, the confirm
    timer), until `CONFIRM_MS` (5 s) after its press on the page's
    clock (`Outcome.pressed`). The server admits a command until
    `commandMaxAge` (4 s) after the pong its stamp names, which came
    before the press, so by then the end has been done or can never be
    (review 6, M1). The command itself is not stamped, sent or put off
    again. `app/lock.test.ts` plays each outcome against the clock.
  - **Tests that hold a command:** a browser test holds the answer,
    never the request (`ui/e2e/harness.mjs`, `commandAnswer` and
    `holdAnswer`: fetched at once, answered on release; a refusal or a
    request that never arrives is fabricated there too).
    `ui/tools/holds.test.ts` holds every test file to it.
- **WP8.4. Keys: one dispatcher, one table** (`studio/keys.ts`,
  `studio/useKeys.ts`; the build's decisions, section 4). Enter puts on
  what is waiting only where it has no other job (a slider, the house,
  no control); Ctrl Enter from anywhere but an open menu or dialog; Ctrl
  Z undoes and Ctrl Shift Z or Ctrl Y redo except in a text field
  (`pressUndo`, `pressRedo`: the top bar's line says what they did, FX11); Escape closes the innermost
  thing (a hold, an open setting, then everything waiting, then the
  chosen row); Space held shows what is on now from the house or no
  control. Put on has one rule, `putOnReady`: something waiting, Put on
  pressable (the lights live, no lock, not putting or checking) and no
  change to the try-on unanswered. Its key (`keyFor`), its button
  (enabled, else disabled with why) and its Enter cap (`enterHint`) all
  ask it. A press of its key while it is false does nothing, now or
  later (`notNow`; nothing is kept for when a change is answered), and
  says "Nothing was put on…" if the cap was showing (review 1, M1). The
  table is tested cell by cell for the six rules, a change unanswered
  among the facts (`keys.test.ts`), and with real key events in the
  desk case of `e2e/tryon.test.mjs` (a held `tryon.change` answered done
  and refused: no `tryon.put_on` follows).
- **WP8.5. A pointer that starts a try-on gives the keyboard to Put on.**
  A click on a look (or a look dropped on the house) starts the try-on
  and, once it is in the panel, focuses Put on the house, so "click it,
  Enter" presses that button. Space there presses it too (rule 2), so
  the hold chip shows no Space key cap then (rule 4); the cap shows only
  with the keyboard on the house or on no control.
- **WP8.6. The stack's model is pure** (`studio/stack.ts`). Columns are
  the site document's: each zone's own, a place across zones under each,
  then the columns in no zone. A look on the house has the server's cells
  and its measured `covered`; a look being tried on has its cells worked
  out from its lights. While something is tried on the result row is
  "After you put it on", worked out from the rows' places (which look
  covers which place: structure, not light); otherwise "The house
  shows" follows the measure. The lit count under the house is
  measured from the frames (`studio/lit.ts`): a light counts only on a
  strip that can light.
- **WP8.7. A phone on its side is still a phone** (decision 6,
  `app/shell.ts`): a touch device whose shorter side is under 600 px
  keeps the phone shell at any rotation.
- **WP8.8. The first load.** The studio's code is lazy from the desktop
  shell down, and three.js and the show editor stay out of the phone's
  first load. The first load is watched, not a limit (decision 23):
  257.5 kB at WP8's tip (WP6's additions in it). The phone's try-on bar is in it (a static
  import in `phone/PhoneShell.tsx`). The phone's sheet frame
  (`kit/Sheet.tsx`) is not: it is `later()`'s, fetched when a sheet is
  first shown or when the page is idle, as `main` had it; while it is on
  its way its Suspense boundary counts as loading (`Waiting`, WP8.12),
  so a sheet's route is not ready, and is not recorded, before its sheet
  is there (review 2, R1). Loading it with the shell would close that
  one gap only; counting every boundary closes it for every lazy part.
- **WP8.9. The settings panel** (`studio/Panel.tsx`). The sentence and
  the settings scroll together; the foot never scrolls: the amber line's
  consequence ("… at 0% now, so this won't show.") and its one-press
  raise, then Discard and Put on, so they stay beside Put on in a panel
  of any height. What the raise sets, dimmer by dimmer, and the other
  looks on those dimmers are first in the scroll (review 1, M4).
  See-through reads the try-on's own reading, which the server says for
  each look tried on (`TryOnLook.see_through`, the engine's from its own
  settings, as a house look's `About.SeeThrough`); the stack's row reads
  the same (`stack.ts`, `seenThrough`; review 1, M3).
- **WP8.10. The panel's open setting is in the address**
  (`studio/subRoute.ts`): a chosen row's setting and place on the
  phone's routes (`look/{id}/setting?name=…&band=…`, `look/{id}/place`),
  a try-on's on `try?setting=…&band=…`, `try/place` and `try/time`. The
  studio keeps the two in step, so a reload or a link opens the editor
  and Back closes it; a closed one gives the keyboard back to its row,
  or to its part of the sentence (review 1, S3).
- **WP8.11. A cut place name** in the stack (`FitName`, two lines then
  "…", never inside a word) is a stop of the keyboard: assistive
  technology reads it whole, and on focus or under the pointer the
  stack shows it whole above it (review 1, S1). The studio's heading
  draws no title, but shows where the keyboard is when navigation or
  "Skip to the screen" gives it focus (review 1, S2).
- **WP8.12. Ready means the route's own screen** (`app/ready.ts`,
  `window.glowstack.ready()`): its fonts are loaded, its shell has
  drawn, nothing on the way to it is still loading (every Suspense
  boundary's fallback counts while shown, whatever it draws: a loading
  `Shape` counts itself, `Waiting` draws nothing and counts;
  `ui/tools/suspense.test.ts` holds every boundary to one of them), its
  gates are live and its house is drawn with a server frame or absent.
  The sweep's `atRest`, which the shots also wait on, takes the app's
  word alone on the app's pages (review 1, S5; review 2, R1).

- **WP10.1. The command bar's reader is a pure function** (D4,
  `studio/reader.ts`, decision 4 in the build's records): typed text and
  the site's names (the library and the quick lights White and Dark;
  the places, zones and groups in the list's order; the looks on the
  house; the chosen place) give one of four results, `resolved`,
  `incomplete`, `ambiguous` or `invalid` (and `empty`). Nothing else
  decides what the bar does. It never guesses between names: list order,
  favorites and "a look before a place" settle nothing; only fewer pieces
  and a name typed in full do, and a tie asks ("Which eave?"). Numbers
  are taken out as a time or a level only in fixed forms (a number with
  `%`; a number and a time unit; `until` and a clock; a bare number right
  after `at` or `to`); any other number stays a word, so a name with a
  number in it can be typed. "house" typed whole is Everything; "the" is
  a small word. Its table is `reader.test.ts`, every sentence the mockup
  reviews tried, put in the large fictional site's names, then this
  slice's own collisions (93 rows). A strip cannot be typed.
- **WP10.2. The bar's try-on is one slot, set whole; Enter is the
  ordinary Put on** (decision 30). Each screen's try-on has at most one
  look of the bar's, with a fixed item (`b`). `tryon.bar` sets it whole
  (a saved look or a quick light on a place, with its settings and
  lifetime) or to none; one handler, one transaction, not on Undo; the
  item is built by the builder `tryon.add` uses (`newLayer`, `shape`) or,
  for a quick light, from `quickLayer`, which `quick_light` puts on too;
  it replaces the bar's item in place or is appended, never touching
  another, the cap counted only on insert. It is ordered as a whole by
  seq: a press below the bar's last (`tryon/b`, also marked by
  `tryon.drop` of it) or below the try-on's mark (a Discard, a Put on, a
  replacing start, decision 28) is skipped. None records its seq even with
  nothing there. A reading that cannot be tried on (a look that is gone, a
  place that lights nothing, the try-on full) answers done with `why`,
  removes the bar's look and keeps the order; malformed arguments refuse
  and record nothing. The item publishes `bar` and the `seq` that wrote
  it. On the client (`studio/barTry.ts`, `useBarTry.ts`) what the bar
  wants tried on is a pure function of what it reads (a tie: its
  highlighted candidate; anything not a look to put on: none), sent by one
  instance of the one sender made by the studio, key `bar`, each change a
  paced step; closing cancels the unsent steps in the same task and sends
  one completed none. Enter, the button and Ctrl Enter in the bar are the
  studio's ordinary Put on (`putOn`, naming the version shown) behind
  `barGate`: the reading resolved, the slot written by the bar's newest
  press, the bar's sender idle, nothing waiting unanswered, no Put on
  unanswered, the link live. The bar closes on the Put on's own outcome.
  Take off is `look.take_off`, Dim `dimmer.set`, Undo Ctrl Z's (`pressUndo`):
  one command each at Enter (`studio/actions.ts`, `runCommand`). An older
  clear arriving after a newer set (WP8 review 5) removes the bar's look;
  the gate then finds no slot written by the newest press and Enter stays
  disabled (`TestBarAnOlderClearArrivingAfterANewerSetRemovesIt…`). A look
  left by a lost "none" or a reload is an ordinary private item; opening
  the bar overwrites it. `tools/senders.ts`'s `barProblems` holds the
  sends.
- **WP10.3. The bar lives in the top bar, its reading in the studio.**
  The shell gives the studio its slot element (`studio/barSlot.ts`) and
  the studio draws the field there with a portal, so one component holds
  the reading for the field and its panel. While open, the panel takes
  Looks' place at the left and the settings panel steps aside, kept
  mounted (its gesture's sender too); the band above the stack grows to
  at least 440 px or 62% so the list has room for three rows. The panel
  counts as an open list for the key table (`[data-command-panel]`), so
  its keys are its own and Escape there closes the bar. Closing gives the
  keyboard back to where it was, or to no control.
- **WP10.4. The key table is a table** (`studio/keys.ts`, `TABLE`):
  `Record<Where, Record<Key, Cell>>`, every cell written out, an action
  or a rule over what the screen holds. A row or a key added without
  every cell is a type error and fails `keys.test.ts`'s "no empty cell".
  WP10 adds the bar's row, the keys Ctrl K (to the bar from everywhere but
  an open menu), Delete (the focused control's everywhere; D3a's row adds
  the one cell that takes a look off) and the arrows (the house's walk;
  everyone else's own), and the house's Enter (choose the strip the
  keyboard is on) and Escape (widen the chosen place, then stop the walk).
- **WP10.5. The house from the keyboard** (D5, `studio/walk.ts`): with
  the keyboard on the house an arrow moves to the nearest strip that way
  on the picture as it is drawn now (each strip's middle light,
  projected; `HouseStage`'s `stripPoints`), no more than 45° off the
  arrow's way. The strip is lit and named under the house; Enter chooses
  its own place (`/looks?for=…`, the chosen place Looks and the bar use),
  Escape widens it one rung of the strip's ladder, then lets it go, then
  ends the walk. At a desk Shift and an arrow move the picture, plus and
  minus zoom and 0 puts it back; **turning the picture is by pointer only
  there**, since the plain arrows walk.

- **WP20.1. The show editor draws a show with nothing sent** (`show/`,
  lazy: its own chunk, out of the phone's first load and the studio's;
  decision 32). `/shows/{id}` (`/shows/:new` is `:new`, the creation slot, disjoint from every saved id, `new` included (show/route.ts); `?in=show:cue,…`
  is the trail of the shows around one opened from inside them, each
  with the cue's key, since one show can be used twice) draws the show
  from this session's changes (`mine.editing.shows`) where there are any,
  else from the library's view (the `shows` topic, watched while the
  editor is open), else, for `:new`, the empty show the editor makes
  itself. **Nothing is sent when the editor opens or closes**: the first
  change makes the copy, naming the base the screen showed. Both pictures
  watch the rehearsal feed of the show in view (`watch.frames {show:
  "rehearsal", of}`; `api/feed.ts`'s `takes`: a rehearsal picture takes
  only its show's frames), so a copy or a rehearsal left behind changes
  nobody's picture. Opening a show inside a show is navigation; the row
  "The show around" (`show/around.ts`) draws the show directly around on
  its own scale. The editor, its stage, every cue, act and panel is one
  instance per subject, keyed by the show's id and the part's key
  (decision 31).
- **WP20.2. What each control sends** (`show/send.ts`; one function,
  `named`, names the show of every command). Only "Put the show on the
  house" (`show.put_on` of the show the editor was opened for, at the
  saved version shown, decision 19) reaches the house; it is enabled only
  by the engine's condition on that show (`show/closure.ts`,
  `putOnGate`: nothing unsaved in it or inside it, a saved version, and
  what is drawn being that version) and says which shows to save first.
  Save keeps every show of the opened show's closure with changes of its
  own, in one write, each named with its version and saved revision as
  shown; refused `changed` as a whole, it keeps nothing and loses
  nothing. "Throw away the changes" (`show.discard`) is an end, held by
  `ending()`, and a step of the editor's one undo list (`show.undo`,
  across every show). Every change asks the lock first.
- **WP20.3. The timeline is a pure function** (`show/timeline.ts`) of the
  show, the site's zones and the zoom: rows (Everything, then each zone;
  a cue sits in its place's zone's row, else Everything), lanes (a cue
  takes the first lane of its row whose last cue, drawn at least
  `MIN_W` wide, ends `GAP` before it), names cut to their cue with "…"
  and left out below `MIN_CHARS` (tipped whole on hover and focus), the
  ruler's step. Zoom and scroll are view state and send nothing; nothing
  listens to the wheel.
- **WP20.4. Every drag is an adapter of the one press** (`show/drags.ts`,
  decision 29): a cue's middle, ends and slopes and an act's middle and
  ends (release-only: one drag is one step of the draft's undo), and the
  playhead's scrub (paced steps to `rehearse at`, the end once). A blur,
  a lost link or the handle going ends the press: the scrub's unsent
  steps are retired, the moments already sent stand (the rehearsal stays
  where the server took it), and a cue's drag sends nothing. Every cue,
  act and handle is its own control, keyed by its draft and its id, and
  makes its own sender (decision 31); a press that adds, takes out or
  undoes members ends every press first.
- **WP20.5. One clock** (`show/playhead.ts`): the playhead is the
  server's rehearsal clock (`at`, `since`, `rate`) carried on with the
  server's time as this screen estimates it; both pictures draw this
  screen's own frames, which the server draws by that clock.
- **WP20.6. The editor's keys** (`studio/keys.ts`, `SHOW_TABLE`, one
  dispatcher `show/useShowKeys.ts`): Space plays and pauses from the
  timeline, the playhead, a handle, the house or nothing; Ctrl Z is the
  editor's undo and Ctrl Shift Z or Ctrl Y its redo (`show.undo`,
  `show.redo`, FX4), never the house's; Delete takes out a cue
  only from that cue; the arrows move the cue, handle, act or playhead
  the keyboard is on (Shift ten seconds, Alt a tenth); Escape lets go,
  then backs out of a show inside a show; Enter opens a chosen show
  inside the show; Ctrl Enter does nothing. No key puts anything on.
  The top bar's line is the editor's there (`studio/editorSlot.ts`,
  `EditorLine`).
  A held key's sequence is the kit's rule (`kit/heldKey.ts`,
  `listenHeld`: over on any focus movement); the dispatcher listens after
  it on the document's capture and keeps no record of its own.
- **WP20.7. Save never gets ahead of this screen's own work** (review 2,
  M1; `show/send.ts`, `useEditsUnsettled`; `show/closure.ts`,
  `saveHeld`): every edit this screen sends is counted until its answer
  comes, and every edit sender says whether it is idle. Save and Save as
  a new show wait while either is so, or while a drag is held in the
  editor (asked at the press), saying why once; at the press they name
  the closure as last drawn. Nothing is queued to save later.
- **WP20.8. A show's address is its id** (review 2, M2;
  `show/route.ts`, `showPath`): `/shows/{id}` for a saved show and
  `/shows/:new` for the creation slot, which no saved id can be (an id
  begins with a letter or a digit), so a show saved as "New" opens as
  itself. Every link to the editor goes through `showPath`.
- **WP20.9. The opened show, or that it is gone** (review 2, S4;
  `closure.ts`, `openedOf`): a root the screen has no view of holds Save
  and Put on and says so; it is never the show in view in its place.
  "The show around" is the row the opened cue plays in (`around.ts`,
  `inRowOf`), and where that block is shorter than the show inside, the
  inner timeline marks where the show around moves on (`movesOnOf`), the
  cues after it quiet (S5). A cue's button is at least `HIT_W` (24 px),
  reaching out evenly around a cue drawn narrower, and a row's lanes are
  laid out by those reaches (S2). The trail is measured again on the
  window's resize and a change of the text's size (S1).
- **FX4. The house says which saved version of a show it plays**
  (`uiapi.HouseLook.ShowVersion`, `show_version` on the house topic's
  looks): the pinned copy's version (`l.Show.Version`), not the
  library's, so a save or an undone save never relabels a show already
  on. The editor's foot reads it (`show/onhouse.ts`, `footWords`): the
  same version as saved now, or "a different saved version", since two
  versions' ids say they differ, never which is older (review 1, M3).
- **FX4. The editor's Undo and Redo are decision 35's**
  (`show/undo.ts`, `ShowEditor.tsx`'s `EditorLine`): they read
  `mine.editing.offers[root]` for the show the editor was opened for and
  send `show.undo` / `show.redo {within: root, step}`. Since FX11 they
  are keys only (Ctrl Z; Ctrl Shift Z, Ctrl Y: the table's `Redo`,
  `SHOW_TABLE`), and a text field keeps both (review 1, M2). The top
  bar's line (`SaidLine`, `studio/StepLine.tsx`) says what a key did, a
  refusal, or why it did nothing (`undoControl`'s `why`: nothing to
  undo, a loop), and stands while no edit has been sent since.
- **FX4. The panel's foot** (`show/Panels.tsx`, `Foot`) is fixed below
  what scrolls, under the settings and under Looks: Save, the line from
  the house with Take it off (`look.take_off`), Put on and its reason,
  and the status region of the press. The body keeps at least 100 px
  (`contain: size`, so its content never sizes the panel) and the
  pictures' row grows to the panel's need, taking the room from the
  timeline (review 1, M4).
- **FX4. What the layout promises, and what it does not** (review 2,
  R2-S1). The timeline is as tall as its rows, up to 58% of the editor;
  the rehearsal frame (both pictures with their captions, the transport
  and the key) keeps at least 300 px, which is the frame's, not a
  picture's: at 1024 x 768 the first picture is about 327 x 92. Every row
  is in view at 1440 x 900 only while each zone's cues sit in one lane
  and the panel's foot is short (Put on, perhaps Save). A longer foot (the
  house's line with Take it off, a held Put on and its reason) or more
  lanes take room from the timeline, whose lower rows then scroll.
- **FX4b. What a show put on now would go over** (`uiapi.House.UnderPutOn`,
  `under_put_on` on the house topic): the looks on the house with lights,
  top first, since a show goes on the whole house, on top (`underPlace`
  with no place). A look with no lights (an unwired place) is not in it,
  so the foot takes a different version of its own show from the house's
  looks (`show_version`), not from this list. `show.put_on` pushes a new
  layer and replaces nothing; whether a newer version should replace the
  older is the engine's question (FX4b review 1, M4).
- **FX4b. The foot is one pure function** (`show/onhouse.ts`, `footOf`):
  from what is saved, what is on the house, the gate, the refusals said
  and `compact` (Looks open, a window under 1280 px, or text above
  16.5 px), it gives Save and its refusal, the statement of what is on
  with Take it off, Put on or its reason, Put on's refusal, and `over`,
  what Put on goes over (or, on as saved, what it covers, from each
  look's `hidden_by`), said once with its names as a count and a tip.
  The statement is long only alone; a refusal's words take the place of
  `over`. Its table is `onhouse.test.ts`; the rendered table at four sizes
  is `tryon.test.mjs`'s walk, which waits for `[data-measured]` (the
  house's coverage arrived) before it reads the layout.
- **WP20b. A cue's own brightness** (`config.ShowCue.Brightness`,
  `effects/show.go`): each cue's light is scaled by it before the blend,
  as the compositor scales a layer's; the show declares
  `<cue>.brightness` only for a cue that has one, so a show written
  before lists the parameters it always did (the old interface's
  `/api/v1/effects` is unchanged). `show.cue.change` carries it (1 is
  written as none), the view says it, and the cue panel's strip sends it
  through the cue's own sender (`useCueBrightnessSender`). Its cost on the
  thirty-act rehearsal frame: none with no brightness set, about 4% with
  every cue dimmed (`BenchmarkRehearsalFrameDimmed`).
- **WP9.1. The chosen place is the studio's own** (`studio/state.ts`,
  `place`): a row and a place can be chosen together (the design's "A row
  and a place can be chosen together"), so they no longer share
  `/looks?for=`. `/looks?for=X` and `/place/X` choose it, `/looks` alone
  lets it go; with no row chosen the address follows it, and a row's
  address (`/look/{id}`) does not carry it, so a reload with a row chosen
  forgets the place. A place's or a zone's name over the columns is a
  button that chooses it, and the column takes a quiet band to the result
  row.
- **WP9.2. Working a row is pure** (`studio/row.ts`, `studio/placeSet.ts`):
  the bar's ends, where a handle may rest (outward anywhere, inward on the
  bar's places, never on a gap or past the other end), the chosen place's
  steps along the bar, and the row's menu (Take off here, Take off on a
  zone or group, Put back here on a gap, Take off). Take off here's line
  says what is so (decision 20; review 1, M3): where the look stays, the
  first look under it on the house there, and apart, what waits on this
  screen there; never what will show, which a dimmer or a look above can
  make dark (`onHere`). Both come from the facts (`aroundOf`): the house
  sentence from the house topic's looks, in their order, on their house
  places; the waiting one from this screen's try-on, a change to a house
  look named as "a change to …". Never from the stack's cells, which draw
  an edit waiting in its house row (review 2, M1). A change of a look's
  place set is made a place at a time and checked against the lights it
  must give; a change the set cannot say exactly is none, and nothing is
  offered. The handles are a press adapter (`studio/barEnd.ts`, decision
  29); a drag's setting goes to the house only on release, through the
  edit's sender, as `tryon.change {edit, place}`, tried on first. A handle
  let go where it began sends nothing. The row's place is a list written
  whole (decision 31's addendum; `kit/members.ts`'s `useWholeList`): while
  a handle is held (a pointer's press, an arrow key down on it), a place
  from the server the handles did not send ends every interaction on them,
  sending nothing, and draws them again on it, so a held arrow's repeats
  are over (`kit/heldKey.ts`) and the keyboard goes back on the same end;
  the next press starts from the new place (review 1, M1). While the lock
  disables them, the row's strip and handles are described by a line drawn
  in the row (K2b, item 8).
- **WP9.3. Take off here keeps this screen's edit, less that place**
  (`internal/uiapi/house.go`, `trimEdit`): `look.take_off` with a place also
  takes the place out of this session's edit of the look when the edit
  sets its own place, in the same transaction. An edit left on nothing is
  let go of alone, as `tryon.drop` would, the screen's other looks waiting
  kept: an edit on no place shows nothing to try and putting it on would
  take the look off everywhere; it is never widened to the house's place,
  where its change would show everywhere else (review 1, M2). The place
  algebra failing on the edit refuses the take-off, the house included.
  Another screen's try-on is never touched, and it is not on Undo.
- **WP9.4. The stack's keys** (`studio/keys.ts`): four more rows, the
  place names (the stack's one Tab stop: Left and Right along them, zone
  names included, Down to the top row), a row (Up and Down between rows;
  Left, Right and Delete do nothing; the menu key chooses it and opens its
  menu), the chosen row (Left and Right move the chosen place along its
  bar; Delete takes its look off) and a handle (Left and Right move its
  end, each a change tried on; Enter is Put on's), and one more key, the
  menu key or Shift F10. Delete takes a look off only with the keyboard on
  that look's own chosen row.
- **WP9.5. One subject per instance** (decision 31, ahead of K2): the
  settings panel is keyed by its look and makes its own sender; the chosen
  row's strip and its handles are mounted only while that row is chosen,
  each with its own sender; the studio keeps no sender across subjects.
  Discard retires every open sender's unsent steps (`openPanel.ts`). A
  take-off ends every press at its source before it sends.
- **WP9.6. A Looks click never discards waiting work.** With anything
  waiting, or a change of it unanswered, a look clicked in Looks is added
  to the try-on (`tryon.add`), as "Try another look with it" does (the
  panel's button opens Looks beside it); only with nothing waiting does it
  start one, which then replaces nothing.
- **WP9.7. Dimmers and the light path at a desk.** The stack's "Dimmers"
  button opens the phone's strips (`app/Dimmers.tsx`) in a popover at
  `/dimmers`: an open menu for the keys, Enter and Escape close it, and a
  dimmer is a house command that leaves the try-on and its lock alone.
  `/why/look/{id}` and `/why/strip/{id}` open the six steps
  (`app/WhyPath.tsx`) in the right-hand panel, the house outlining the
  strips named; a chosen row whose look shows nothing has the amber line
  with "Why?".
- **WP9.8. Other hands and managing looks at a desk.** A change by another
  hand pulses its row and tags it for a minute (`app/useOthers.ts`), and
  takes away no choice and no edit. The top bar's "who else is here"
  (`studio/who.ts`) lists the screens connected and the other hands of
  the last ten minutes from the presence topic. A chosen row's panel shows
  the conflict notice (`app/Conflict.tsx`). Each look in Looks has a menu
  with the phone's actions (`studio/manageMenu.ts`, `app/LookDialogs.tsx`).
- **WP9.9. One light's card at a desk** (`studio/LightCard.tsx`,
  `studio/lightCard.ts`): `/light/{pixel}` is the studio's, in its
  right-hand panel over the settings, as the light path is; a press and
  hold on a light of the house opens it (a click still chooses the strip's
  place). A tap and a hold on the picture, on both shells, are a press of
  the kit's one owner (`house/tapHold.ts`'s adapter, claimed by
  `app/HouseCanvas.tsx`), the hold's timer the press's own, so a release,
  a cancel, the window's blur, Escape or the stage going away leaves
  nothing to fire; `house.ts` keeps only the orbit and the hover, and
  `tools/pointers.ts` refuses a timer in a view's pointer listener
  (review 2, M2). It says what is known of the light (`GET /lights/{pixel}`) and
  what is on it by membership: the looks on the house whose place holds
  it, top first, apart from the looks waiting on this screen, and its
  dimmers' levels; never what it shows (decision 20). Why is it dark?
  opens the light path for its strip; Choose chooses its place. Its words
  are the desk's own (review 1, S1). Only the server's 404 says there is
  no such light; another failure says it couldn't be read, with Read it
  again; a read is shown only on the site's generation it was asked for
  (`lightFor`; review 2, S2 and S3). Take off here that lets go of a
  change waiting on that place only says so on the row's line, from the
  reply's `dropped` (review 2, S1). The row's brightness strip steps a
  tenth with Shift and an arrow (`kit/range.ts`'s `shiftStep`, a completed
  step like the input's own; the key table's `ShiftArrow` column is the
  control's everywhere; review 1, S2).

- **P4a.1. A card's controls are in Tonight's first load**
  (`phone/CardControls.tsx`): the strip and the menu draw with the card,
  never a still picture swapped for them a moment later. They were loaded
  after the first paint while the first load was held under 200 kB;
  decision 23 made the size watched, not a limit, and they came back
  (251.3 kB at WP4's tip after `main`'s merge of 2026-11-13). The house's
  frame (`phone/LazyHouse.tsx`) stays out of the first load, as three.js
  must, through WP3's `phone/later.ts` (a load that fails leaves the
  house's gray outline).
- **P4a.2. A dragged value** (`api/live.ts`, `app/useLive.ts`). The
  thumb's value is shown while it is down and until the store's version
  holds the last change sent. Since decision 27 the sending is the one
  sender's (P6.2): steps paced, at most one change in flight with the
  newest waiting (plan 3.2, "Order"), each pressed at its own moment, an
  end let go of always sent, and the gesture's endings delivered by its
  press (P6.3) to its setting. One drag is one undo group. A visit's keys
  are one too (decision 36, K2e): a stepped control (a slider's and a
  strip's arrows, Page, Home and End; a dial's arrows, Page and Home, its
  keys; a stepper's minus and plus, tapped or held, and its typed number)
  makes an adjustment identity at
  its first stepped value, on the control instance (`kit/adjustment.ts`,
  bound by `kit/useAdjustment.ts`), and sends it as the command's group
  with every later one; the server joins by group only. It ends on the
  instance unmounting, focus leaving its root, a pointer down outside it,
  a drag or a tap the press accepts as changing it (never a touch the
  browser takes for its scroll), a key on it that is not a step key, any other
  command the screen presses that does not carry it (`noteCommand`, at
  `api/commands.ts`'s press), another hand's write of what it shows, the
  page hidden, the window losing focus and the link lost; nothing is sent
  when it begins or ends. A value keeps the group it entered the queue
  with (`api/live.ts`). Only the kit's stepped-value code makes one
  (`tools/style.ts`, ADJUSTERS: the three capabilities imported only
  where they belong, and only called there). What that rule does not
  hold: that a consumer sends the identity it is given as the command's
  group (`live.ts` does; the phone's visit group deliberately does not).
  A dial's typed number, and a length's, are completed changes of their
  own, not stepped values. A refusal or no answer drops the local value once nothing is left
  to send, and says why under the control. A drag cut short (the link
  lost, a system cancel, the window blurred, the card gone) ends at once:
  nothing more of it is sent, a step waiting behind one in flight is
  retired, the server's value shows, and other hands' tags are no longer
  held back for it (`touching` counts a thumb while its gesture lasts;
  WP4 review 1, M3). The
  delivered figure is not shown as a number: the bolt says the power
  limit holds the look back, and its spoken value adds what the house
  shows, a sample up to half a second old.
- **P4a.3. A card's forms** (`phone/tonight.ts`, `cardForm`). From the
  look's `not_showing`: covered and `showing: hidden` is one line,
  "… · hidden under … · Take off"; strips not wired is one line with
  "Why?"; any other cause (a dimmer, power, a controller) keeps the card
  and puts one amber line, "Not showing: …", in place of its place,
  which opens the light path. A look covered in part is a card. The
  one-line forms count among the full cards when the fold is worked out;
  the fold itself is P1.2's.
- **P4a.4. Taking a look off from its card** is the menu's "Take off" or a
  swipe to the left from anywhere on the card but its controls and the
  screen's leftmost 24 px (the browser's Back). The swipe is a gesture as
  the kit's are (F6.11, F6.12; WP4 review 1, M1 and M2): one touch is one
  thing, decided once (a touch that starts on the card's brightness strip,
  its menu or any control, all marked `data-own-touch`, is never a swipe;
  one that goes up or down is a scroll for good), and it needs a permit
  from its own gesture through the kit's `useGated`: none for a touch that
  starts while the link is not live, and losing the link voids a swipe
  under way, so lifting after the link is back takes nothing off
  (`phone/swipe.ts`, unit-tested; the touch-action the browser computes
  and one drag and one swipe on a card are `tryon.test.mjs`'s WP4 case).
  The card collapses at
  once and stays collapsed until the house no longer has the look; a
  refusal brings it back with the words at the card. "Change where it
  is" opens the list of places in its second form (`/look/{id}/place`);
  "Save as a look" is the kit dialog with one text field (`looks.save`).
  The card's arrow to Adjust waits for P6a.
- **P4a.5. Built at the press** (decision 19). Every command these
  screens send carries its whole meaning in its own arguments, taken
  from what is on screen at the press: a card's look and value, a place
  and the time chosen, and the light path's fix as the exact `dimmer.set`
  of each dimmer the step shows (`WhyFix.raises`, from the same
  calculation `dimmer.raise` makes). So nothing read or changed after the
  press can change what it does, and no screen locks its editing while a
  command is unanswered. Undo, which acts on what the server holds,
  names the step the screen offers at the key (decision 19, item 1).
- **P4b.1. Other hands** (`app/others.ts`, `app/useOthers.ts`; moved from `phone/` by WP9, which shares them with the desk). A
  listed change by anyone but this screen (`by.screen`) marks each look
  or dimmer it names: `change`, `put_on` and `put_back` mark looks,
  `dimmer` marks dimmers ("" is the whole house, whose change names no
  zone). The whole house's mark tags the Dimmers pill on Tonight as well
  as its row in the sheet (WP4 review 1, S2). The card or row with
  that id pulses once (`--dur-pulse`) and carries "{Source} · just now"
  for one minute; with no such card nothing happens. A tag waits while
  any control on the screen is being dragged (`app/touching.ts`), so
  nothing moves under the thumb; the pulse moves nothing, so it plays.
- **P4b.2. The dimmers sheet** (`app/Dimmers.tsx`, `app/dimmers.ts`)
  says who set a dimmer at 0% and when, and "who set it is not known"
  when the server does not know, never a guess. A zone says how many
  looks show in it (`showing` all or part, whose lights reach the zone's
  place). Its under-screen is always its parent: opened from Looks it
  shows Tonight under it and closes back to Looks, as F4a's router does.
- **P5.1. A place is a screen with the tab bar,** not a sheet (p-place
  draws the tab bar and its own house). `/place/{place}?strip=` is a
  place, reached from the strip named; `/light/{pixel}` is one light.
  Both close to Tonight with the down arrow. The route is one screen
  while it widens (`screenKey`), so focus stays on the ladder, and
  widening replaces the history entry, so Back returns to where it was
  opened.
- **P5.2. Tapping the house** (`phone/place.ts`, `tapped`). A tap chooses
  the strip (its first rung); a tap on the same strip widens one rung of
  the site document's ladder, and Everything stays Everything; another
  strip starts again. Press and hold opens the light. The ladder is the
  strip's as the site document gives it, any number of rungs, in a
  scrolling row. A place reached from the list shows the ladder of the
  first of its strips that has it as a rung; a place made of part of a
  strip has none.
- **P5.3. What is on here** is the server's, with its kind (WP4 review 2,
  R1; decision 20). Which looks are on the place, top first, and whether
  looks above cover one, is worked out from their exact lights (`spans`)
  and see-through (`phone/place.ts`, `sample`): that is structure, and
  says nothing of light. What each look gives there is its own claim over
  exactly the place's lights (part of a strip included; for one light,
  that light): `GET /why?place=` or `?light=` (`internal/uiapi/why.go`,
  `whySelIn`) answers with each look's record of those lights alone
  (`claim.LookRecord.Sub`, `claim.LookHere`: "Shows here.", "Shows on 12
  of its 40 lights here.", "Dark here.", "Hidden here under the looks
  above.", or "Checking…" and why it is not known), never the place's
  count standing in for a look. The place's own line is the server's
  summary (`claim.Summary`: lit, part lit, not lit, or not known, with the
  first step that stops the light), with "Why is this dark?" (or "Why is
  this not known?") on a dark strip's path. The screen asks again
  whenever the house topic's `version` (every change to the looks or the
  dimmers) or the power topic's `measured` (each sample that adds to what
  is known; the house is never resent for a sample) changes,
  or a strip's state does, and shows an answer only while it is for the
  house as it is now (`app/claim.ts`); between a change and its answer
  every row says "Checking…". Nothing is worked out on the phone and
  nothing is kept from before a change. Each look not wholly covered
  there has "Take off here" (`look.take_off` with the place), which cuts
  at once, as the engine does for part of a place, while taking a look
  off entirely fades: this package keeps the engine's behavior (E0
  review 1, S1). A refusal (a look put back inside a place it was taken
  off) is said at the row.
- **P5.4. Quick light** starts at 10 minutes and keeps the last time
  chosen for the rest of the visit. White and Dark are `quick_light`.
- **P5.5. One light** is `GET /lights/{pixel}` (`internal/uiapi/lights.go`):
  its strip and number along it, the smallest named place that holds it
  (a place made of part of a strip included), its zone, controller,
  output, its number on that output (`output_light`, from 1 at the
  output's start; WP4 review 1, S1) and its index on the controller, and whether its position is measured (between two
  measured points, or at one) or estimated. Its screen is titled
  "{strip} · light {n}", with the core sample of that one light and a
  Details list. It offers nothing that changes the lights: no command acts
  on one light, and what a screen acts on is what its heading names (WP4
  review 1, M4). White, Dark, Take off here and choosing a look are its
  strip's, one explicit step away ("Go to {strip}"). A strip's screen has a "Light"
  field (1 to its count) that opens it, so the list reaches everything
  press and hold does.
- **P5.6. The list of places in three forms** (`phone/PlacePicker.tsx`):
  `try` (P3a.2), `look` (from a card: "{look} is on", the live house and
  the warm line, choosing moves the look at once) and `tonight` (from
  "Places" at the right end of Tonight's key line: a row opens that
  place and changes nothing, so it stays usable while the link is
  checking). The key line keeps the key centered while both ends fit; a
  key too wide for the line (the large site's six states) takes its own.
- **P8.1. The light path** (`phone/Why.tsx`) is read from `GET /why`
  as P5.3's claims are (`app/claim.ts`): again whenever the house
  topic's `version` or the power topic's `measured` changes, and shown only while it is for
  the house as it is now (WP4 review 2, R2). So after its fix it says
  "Checking…" until a measurement of the house after the fix arrives,
  then what that measurement says, without a reload. Its opening line is
  the server's (`Why.says`, from the same claim as the steps), never
  inferred from the absence of a blocking step. The warm line flows only
  on a measured answer, to the first step that blocks (to the house, when
  nothing is lit and no step is to blame), once (`--dur-path`); below,
  and while not known, the path is dashed. A
  blocking step's fix sends exactly the `dimmer.set` of each dimmer it
  shows (`WhyFix.raises`; decision 19, item 4), in one undo step, or is
  words with no button. The last step ("The house") reports what came of
  the others and is not drawn amber. Opened from a card's amber line or
  "Why?", and from a place's screen ("Why is this dark?") when it is dark
  or part dark as measured (P5.3). A look that has gone says so and leads
  to Tonight, with a 44 px target (review 2, S1).
- **P8.2. What the sweep reads, as these screens needed it**
  (`ui/e2e/sweep/inspect.mjs`, `sweep.mjs`; C3's check unchanged). A
  text's fragments are cut to what its ancestors' overflow leaves on
  screen (WP3's `shownOf`, which this package first did its own way and
  now uses), and whatever is drawn above the words removes exactly the
  region where it hides them, in both dimensions: only where it paints
  solid or blurs (F4c.2 items 5 and 6; words scrolling under the tab bar;
  after WP4 review 1, M6, an element over one pixel no longer drops the
  whole fragment; after review 2, R3, a transparent footer hides nothing.
  The text's own cover test, `coverOf`, which `main` took from the first
  element hit, uses the same rule); a piece a cover leaves 3 px
  or less across, or under 40% of its line's height, is not read,
  and a fragment keeps C3's mark that the window cuts it. `settle` also
  waits for the fonts a new text size asks for, and `ready` waits while
  anything says `aria-busy="true"` (the light path until its answer and
  its faces are in). The light path is read once the first state is in,
  and the key line under the house holds its 44 px while the house loads.

- **P6a.1. Adjust is the look's own screen** (`phone/Adjust.tsx`,
  `phone/adjust.ts`), at `/look/{id}`, a task screen. Top to bottom:
  the look's name, and its place as a button that opens the list of
  places in its second form (the live house, the warm line; P5.6); the
  warm line; the conflict notice when there is one; brightness (the big
  strip, with "Eyes up" on its line) and the power limit's own sentence
  (`power.looks[].held.text`) under it; the look's main settings
  (`HouseLook.main`, at most three, never brightness, travel or
  See-through, which have their own places), each with its one kit
  control, a color as the six swatches and the wheel (warm white is on
  Color's own screen); the six travels; See-through, Stays on and More
  settings as rows; Save as a look and Take off, which stay in reach.
  An id not on the house, and a look taken off while open, get "That
  look is no longer on" (`settings/Frame.tsx`'s `Gone`), as every screen
  of a look does.
- **P6a.1b. One look per screen** (decision 31, P6.4). The shell opens
  the route's look as the subject of Adjust, Eyes up, More settings and a
  setting's screen (`PhoneShell.tsx`), the setting's name and band inside
  it, and a try-on's screens by their resolved item (`TryItem`); the
  screens and their hooks (`useLookScreen`, `useLookEdit`,
  `useTryScreen`) take no id. A change of the route's look is another
  screen with its own sender: a control labeled with one look never
  changes another (review 8, M1), and the walk in `tryon.test.mjs` reads
  it on every phone route with an id.
- **P6a.2. One visit, one step.** Every command of every screen of a
  look's visit carries the visit's group (`settings/visit.ts`, WP5.3):
  brightness, each setting, the travel, the place chosen from Adjust's
  title, Stays on, Put mine back and Take off. One undo (Ctrl Z at a
  desk; the phone has no Undo, FX11) then takes the whole visit back. The visit's module loads with those screens; the
  shell tells it of every move with a dynamic import, in order.
- **P6a.3. What More settings leaves out** is `shownOnAdjust`: Adjust's
  own (brightness, mapping, blend, opacity) and the look's main settings.
  Between the two screens every setting has exactly one control
  (`adjust.test.ts`).
- **P6a.4. The six travels** are tiles, each choosing a travel of its
  kind (`travelTiles`): the look's own when it is of that kind, else the
  house's default, else the first the house has. A kind the house has
  none of is a disabled tile, and one line under the grid names those
  kinds (`TravelTiles`'s `missing`). A show has no travels: it plays its
  cues along their own.
- **P6a.5. Stays on** is a sheet over Adjust (`/look/{id}/time`): ten
  minutes or an hour from now, or until taken off (`look.change`'s
  `lifetime`, which counts from now). The sheet closes once the house has
  it, and says why otherwise. It does not open over a look that is not on.
- **P6a.6. Someone else's change** is `mine.conflict` for this look: the
  kit's notice, "Changed on {source}", with Keep theirs and Put mine back
  (`conflict.settle`).
- **P6a.7. "Try it on this screen first"** is in Adjust's menu. It
  starts this screen's try-on as an edit of the look (`tryon.start` with
  `edit`) and opens the try-on, where Put on puts the edit on the house.
  It is refused while another try-on is open, with the reason in the
  menu. It is an action, not a switch that changes how Adjust sends: the
  try-on screen is the place for changes that stay on this screen.
- **P6a.8. The way in from Tonight** is the card's arrow (p-tonight's
  ">"), beside the card's menu, which has Adjust first. The card's title
  is not a link, so a swipe can start anywhere on it.
- **P6b.1. Eyes up** (`phone/EyesUp.tsx`, `phone/eyesup.ts`), at
  `/look/{id}/eyes-up`: the whole window is the dimmer. A drag decides
  its axis once it has moved 10 px and keeps it: up and down is
  brightness (the window's height is the whole range), left and right is
  the look's main rate (`mainRate`: the first of its main settings that
  is a speed, rate, evolve, period or decay; else its shallowest speed,
  then rate). A speed moves by its slider's span across the window and
  goes through zero with no step; a rate or a duration is scaled, four
  times across the window, and a duration never reaches 0. Right is
  faster for all of them. Sparkle's decay and Burst's rate go when the
  finger lifts (WP5.3's `releaseOnly`); the rest go as they move, through
  `useLookEdit` (30 a second at most, the end at once), in the visit's
  step. A drag may begin anywhere, the arrows included: the surface
  listens in the capture phase, and a press that became a drag does not
  also step. The arrows are buttons (Brighter, Dimmer, Slower, Faster),
  and the arrow keys step on the focused surface. With the link not live
  the surface takes no drag and no key, and says why. It keeps the screen
  awake (`navigator.wakeLock`, asked again when the page is shown again)
  and the page does not scroll (`html[data-eyes-up]`).
- **P6b.2. Its colors and its number** are named exceptions in
  `tokens.css`: the night palette (`--night`, `--night-s`, `--night-off`,
  and the text colors `--night-t1` and `--night-t2`, which the style
  rule accepts and `tokens.test.ts` holds at 4.5 to 1 on both surfaces),
  and the type sizes `--type-eyes-…` (96 px) and `--type-eyespct-…`
  (44 px), outside the six for this one screen. The column shows the
  look's colors at full value, so a look whose still frame is mostly dark
  still shows its hue.
- **P6a.9. A conflict has a version** (decision 19; WP6 review 1, R2).
  `mine.conflict.version` names the conflict as the screen is sent it:
  the step, the look, and what the step left on it (every value it set,
  before and after, and the look as it left it), so it changes whenever
  what "Put mine back" would put back or "Keep theirs" would drop
  changes: a later command of the same step, a newer step, an undo.
  `conflict.settle` carries it as `expect` (required from a screen) and
  is refused `changed`, with nothing changed, when it is not the conflict
  there. Adjust sends the version it showed at the press.
- **P6a.10. Settings not read are said** (review 1, S2). Until the site
  document is in, Adjust shows the loading shape where its main controls
  and travels go; if it could not be read, that, why, and Try again
  (`settings/Frame.tsx`'s `Waiting`). Eyes up says speed could not be
  read, with Try again, and never that the look has no speed.
- **P6b.3. Nothing but the mode's own controls changes the lights**
  (review 1, R1). The surface hears only its own events (a dialog in a
  portal is under it in React's tree, not in the page). Its guard records
  gestures and judges no click. Eyes up has no Undo since FX11, so no
  question opens over it, and the kit's `ConfirmDialog` lost the
  `armAfter` it had for one.
- **P6b.4. What did not take is said in the mode's own line** (S1): a
  refused, unconfirmed or restarted change replaces the instructions,
  in the night palette's bright words, announced, until the next change
  takes. The column takes the middle, up to the mockup's 420 px, and less
  only where the screen has not the room (S3).
- **P6.2. One owner and one queue for every gesture that changes the
  house** (decision 27; WP6 review 3; since decision 29, P6.3). A pointer
  is a press, and a control's values reach the house only through its
  setting, which the press feeds and ends (P6.3); the setting gives the
  one sender (`api/sender.ts`, `createSender` over `newest`, which only it
  makes) a step, the end or `'cancel'`, whatever command it carries:
  `look.change` from a look's settings screens, Adjust and Eyes up
  (`useLookEdit`), and `look.change`, `dimmer.set` and `tryon.change` from
  Tonight's cards and dimmers and the try-on's brightness (`useLive`).
  Every ending but a release reaches the sender in the same task as its
  event, by the press's one ending: a system cancel, the window blurred,
  the link lost or the control inert, the control gone,
  the same pointer down again. A pointer's release gives the adapter its
  last word first, in the same listener. A stepper's press-and-repeat
  stops on the same endings and needs a fresh press to go on
  (`pressRepeat.ts`; its timer is the press's); its ticks are completed
  steps, ends, as a held arrow key's repeats are (decision 27's addendum,
  item 2), so one already made is sent. Tonight's swipe to take a look off
  is a release-only setting fed by its press: an abandoned swipe is void
  and a later lift does nothing; its take-off, and the menu's, go through
  a sender of their own, one queue per look. The sender's comment holds
  the specification, every ending by every state of the queue, one unit
  case a cell (`sender.test.ts`). The source check holds the path
  (`tools/senders.ts`, run by `tools/style.ts` over every script at once;
  review 4, R4-M3): the transport (`act`, `press`, `pressAct`, `send`,
  `newest`) is imported by name from its own module and only called by
  that name; nothing calls a send function except inside `createSender`'s
  or `useLive`'s arguments, or as a completed action listed in
  `COMPLETED_ACTIONS` by file, command and function, which no gesture's
  handler may reach (followed through names, imports and props across
  files; a gesture's handlers are a setting's hooks, a claim and
  press-and-repeat); `newest` is made only by the sender; and a component
  whose props take an end (read through local and imported types, or
  rejected) takes `onChangeCancel` and passes it to the child that takes
  it, or calls it.
- **P6.4. One subject per instance** (decision 31 and its addendum). A
  destination is named only by opening a subject, and opening a subject is
  keying: `<Subject kind id>` (`kit/subject.ts`) is a keyed fragment that
  provides what it opens, its key the path of every subject open above it
  and its own, so everything under it is one instance per subject. Every
  hook that owns a destination asks for its subject and throws without
  one, in every build, naming itself (`useSetting`, `usePressRepeat`,
  `useLive`, `useLookEdit`, `useLookScreen`, `useTryScreen`,
  `useEditSender`, `useTryEdit`); a sender hook takes its destination from
  the boundary (`useSubjectOf`), never from a prop, and makes its sender
  once, leaving it in a layout cleanup. **A completed press is under the
  rule too** (addendum, item 1): a component whose command names a look,
  an item, a place, a zone or a controller takes that id from its
  boundary. **A subject is what the screen resolved** (item 2): "the one
  named, or the first" is resolved above the boundary (`TryItem`), and a
  sentence named and gone is shown as gone, never replaced. Another
  subject is another instance: the old one's unmount ends its presses
  (`useGated`), lapses its settings and leaves its sender, and the new one
  makes its own. A list member with no id on the wire is a position in one
  shape of the list (`kit/members.ts`: rows keyed `gen:length:index`), a
  membership press ends every press at its source before it sends, and
  **a list written whole ends its interactions when another hand changes
  it** (item 3, `WholeList`): its boundary sits outside the held value, on
  the server's list, and another hand's value under a live interaction (a
  press inside it, a value held, focus in a field) ends the presses inside
  it and remounts the whole editor, strip and rows. **Whose write a list's
  value is, the server says** (decision 34): every write is listed at
  decision 18's marking point, with the lock held, as a touch (who made it:
  `Source.screen`, the session's public name, unique to a live session;
  the things it touched, as the marks name them; its command's seq), in
  each state message beside its changes (`touched`, oldest first, no later
  than the message whose topics hold it; an equal value written is still
  listed; a command skipped by its seq lists nothing), and a gap is said
  when writes since a socket's last message were dropped from the hub's
  record. A message that lists a write covering the list not made by this
  screen, or a gap, ends every interaction on it and remounts the editor
  on the server's list, live or not (`useWholeList`; `useListThings` names
  the list from its subject: a look's, the studio's edit, or the house
  look a try-on item edits). A foreign write is never hidden by one of this
  screen's own in the same message. Nothing on the client compares values
  or keeps what it sent; nothing subscribes to fired commands
  (`tools/senders.ts`). A try-on's lists change only by their session's
  commands (a reload's prune drops whole items, which unmounts them). The
  source rule (`tools/subjects.ts`) holds who makes a sender; that a
  sender's press and every command a component sends (`act`, `press`,
  `pressAct`, `changeTryOn`, `dropTryOn`, `addTryOn`) name the value
  `useSubjectOf` returned, or are listed with why; that no sender hook
  takes an id under any name it can read; that no kit list's row is keyed
  by its index alone; and lists every boundary with what its id is. It
  refuses what it cannot prove (K2c): a name made through a call (a helper
  may return anything) or from a name ever reassigned is not a subject's;
  a command's values are an object written there, a spread in it is read
  when it carries objects written there or a const's, and one it cannot
  read may not come after a destination nor be where the only destination
  would come from:

  | Boundary | Kind and id |
  |---|---|
  | Phone: Adjust (and under Stays on's sheet), Eyes up, More settings, a setting's screen | `look`: the route's look; then `setting`: the setting's name and band |
  | Phone: Stays on (its own sheet) and a look's place picker | `look`: the route's look |
  | Phone: a try-on's More settings, setting screen, For how long and place picker | `item`: the item named, or the first, resolved by `TryItem` above the boundary; then `setting` |
  | Phone: a try-on's sentence (its parts, its X, its save) | `item`: its item |
  | Phone: Tonight's cards and lines, the dashboard card's (their strip, swipe, menu, save) | `look`: its look |
  | Phone: the dimmers sheet's rows | `zone`: its zone |
  | Phone: a place's or a light's screen, below its house picture (kept, P5) | `place`: the place resolved (the one asked for, or the light's strip's); each look's Take off here, `look` inside it |
  | Phone: Manage looks' rows and their dialogs | `library`: the look in the library |
  | Studio: the settings panel (its controls, its place and time) | `edit`: the look's id (a look on the house and its edit); `item`: a new look's item (the bar's leftover too) |
  | Workshop: Health's open row, on the phone (its detail) and at the desk | `controller`: the row's controller (its Expected to be off switch, WP15) |
  | `/kit` | `demo`: the page; `demo-part`: the remount demo |
  | Bands' rows, ListEditor's parts, a band's color editor | a key, not a subject: `gen:length:index` (`memberKey`), inside `WholeList` |

  Why and the places list from Tonight are keyed by their path; they send
  nothing that a subject could change under them (Why's raise names the
  zones its step shows, read at the press). Not under a subject, and
  listed with why: the command bar's one slot (`createBarTry`, a fixed
  key, decision 30), and Tonight's take-offs (`useTakeOff`): a card is
  keyed and opened as its look, and its menu or swipe ends with that
  card's id, a completed value whose key is that id, with no gesture
  carried through the sender to another look (K2 review 1, N1). Commands
  that name nothing that can change under a mounted instance are listed in
  `COMMANDS`: Undo (the step offered at the key), Put on (the try-on shown, by
  version), the route's start, the studio's presses and drops on a look,
  the command bar's, Why's raise. Of the six identity cells of review 7,
  three were deleted; the three that hold guards decision 31 keeps (the
  destination fixed at the claim, the refusal of a key the lease never
  claimed, `leave()` with a lease live) stay.

  Held by the throw, the source rule, the walk (`tryon.test.mjs`: every
  phone route with an id, the place and the light at the part that owns
  their actions, on another id by history, is a new instance naming the
  new subject; a press held on Adjust across the change sends nothing
  once its control is gone, read in the page; Space held on a place's
  White across a change of place sends nothing; a time typed for the
  first sentence, that sentence dropped, sends nothing for the second),
  the band harness (`kit.test.mjs`: a hold through Remove, a hold through
  another hand's reorder, a drag through another hand's removal), and the
  owner's cells for typing, a membership press and `abandonWithin`.
  **What the sweep's throw cannot reach:** a nested subject missing under
  an ancestor that is open (the hook finds the ancestor's subject and does
  not throw: the source rule's reading of commands and the walk are what
  hold those), and a route's later states (a sentence dropped, a list
  changed elsewhere, a dialog opened), which no first render shows.
- **P6.5. A completed press runs what it went down on; a held key belongs
  to what it went down on** (decision 31's addendum, item 1; K2c). Both
  are the kit's, for every shell.
  - **What a press keeps** (`kit/committed.ts`, the press record;
    decision 34). A press keeps who and which action, never a closure. A
    control's render builds its own record (`report(name, fn, offer?)`:
    handlers by name, and an action's offer, the absolute value it said it
    would do, such as a switch's next state or a cue's key); one layout
    effect publishes it whole, with the control's permission
    (`gestures.draw`, at that commit), so a render React abandons publishes
    nothing and "drawn pressable" and "permitted" come from one commit. The
    down keeps plain data: the names offered then and their offers. Every
    later event of the press (the up, each repeat of a held key, each tick
    of a held stepper, each value an adapter gives) checks that the
    instance is mounted, the permit holds and the name was offered at the
    down, then runs the handler of that name committed now, given the offer
    kept at the down when the action has one. So a relative step steps from
    the committed value each time, and an absolute one does what the control
    showed when pressed. `useGated` asserts an instance's subject never
    changes. A render writes nothing else an event can reach: every value a
    handler, a timer or an effect reads of a render goes through a layout
    effect (`useCommitted`, or the record). `tools/style.ts` holds both: a
    report is made in the render (a `Reasoned`'s children draw in it; a
    `.map`'s row function does not), under a string name written there,
    once per gate; and no member is written, and no listed mutator called,
    in a component's or hook's body outside a nested function
    (`renderWriteProblems`).
  - **A held key** (`kit/heldKey.ts`, `listenHeld`, started with the
    guard). The document's keydowns, keyups and focus changes, in the
    capture phase, before any control or the browser's own action (a
    native range's step), feed one record whose subject is the focused
    element: a repeat on another subject, or after the keyboard moved
    (also when it came back), is stopped there, its default prevented and
    its propagation ended. A fresh press always acts, and a field's held
    key repeats where it went down. The desk dispatchers keep their own
    record, since they listen on the window before the document and must
    not act on such a repeat themselves.
  - **A control waiting for what it asked** (`busy`) is inert, and says so
    as the kit's Button does: React Aria's pending state (`aria-disabled`,
    `data-pending`, its announcement to a focused control) and the pending
    look; the sweep reads it as busy, not as disabled for no reason.
- **P6.3. One press per pointer owns the candidate, the value and the
  queue's ending** (decision 29; WP7 reviews 3 to 5, WP8 review 3). The
  owner is `kit/press.ts`, outside React, installed with the guard before
  any control takes input; its contract is the comment at its top.
  - A **press** is one pointer from its pointerdown to its end, made by the
    document's capture pointerdown, one per pointer id, with a generation
    no other press shares, its down point, its last point, whether it is
    over, its claim and its timers. Nothing else in the kit stores a
    pointer id. A pointerdown with the same id ends the old press
    (abandoned) and starts a new one from its own point.
  - A control's element keeps one pointer handler, `onPointerDown` (Eyes
    up's surface and a stepper's buttons: the capture form), which
    **claims** the press (`useGated`'s `claim`) for its adapter and the
    settings it feeds. The owner refuses a claim on a press that is over
    or claimed already (the innermost control claims first: a card's
    strip before its swipe; Eyes up claims in the capture phase, before
    its arrows), on a control with no permit (the guard's, `gestures.ts`),
    on a control that already has a live press (a second pointer takes
    nothing from the first), or when the adapter says the pointer is not
    its gesture. Each setting is **bound** at the claim, before any value.
    The binding is held where the queue is: the setting asks the sender
    behind it for its key (a `'claim'`, sent down its own send, which every
    consumer passes on as it is; `api/sender.ts`'s Lease), and **one
    gesture holds a sender's key at a time**, whatever settings feed it: a
    second finger on another field of the same list value (ListEditor's
    fields each write the list whole) is refused and does nothing until the
    first gesture ends (review 6, M1). An ended or refused binding gives
    nothing and retires nothing, on the setting or at the sender. A
    completed change (a key's step, a typed value, a stepper's tick) takes
    no binding: it goes as an end whatever holds its key, and an end
    survives that gesture's cancel. The claim also holds the guard's
    **permit** itself, a function, asked whenever the press acts.
  - **Delivery**: the owner's document capture listeners for move, up,
    cancel and lost capture look the press up and call its adapter, a pure
    reducer whose state is the press's (`rangeAdapter` over `rangeStep`,
    `dragAdapter` over `arbiter.ts`'s `step` for the wheel, the dial and
    the bands, `swipeAdapter`, `eyesAdapter`, `holdAdapter`). Controls
    have no move, up, cancel or lost-capture handler; the range and the
    drags pass on their passive `touchmove`, which carries no pointer id.
    The owner carries out the adapter's effects (a value for a setting,
    capture, focus, prevent, what the control draws, give up), checking
    after each that the press still lives: not over, and its permit
    holding. The same test stops its timers, and, through its settings'
    Leases, the sender's handing on of a paced step and the queue's firing
    of a waiting one; a delivery that finds the permit void ends the press
    there. An up reaches the adapter as
    inside (on the claimed element or the owner's capture) or not: a drag
    let go off its control before it began is no tap.
  - **The one ending**, `finish(press, how)`, idempotent: on the pointer's
    own release the adapter first gets the up; then the press is over, its
    timers stop, its adapter's state is dropped, and every setting it fed
    is lapsed (what it holds unsent retired, the sender told), and only
    once all have lapsed are their subscribers told (review 6, S2); last
    the control is told. An ended press keeps its claim as a tombstone
    until the next pointerdown sweeps it away, so that `over` is the one
    gate on its delivery. It is called for the pointer's own up, its
    cancel, the loss of the owner's capture while it lives, a mouse move
    with no button down, a same-id pointerdown, the window's blur (every
    press, and every typed value held), the link lost, a delivery that
    finds the permit void, and the claimant inert or unmounted.
  - **What holds at the source, and what at commit** (review 6, S3):
    - The link lost: at its source. The store's own transition calls the
      kit's ending (`store.onLinkDown`, one slot) when its status leaves
      open, before it tells any subscriber.
    - Inert from a render (a control's own `disabled`, `busy` or
      `readOnly`, a stepper's limit): at that
      render's commit (decision 34, which corrects decision 29 here: a
      render React abandons must not void a permit the screen still draws
      as able). The guard voids the press's permit in the layout effect that
      publishes the control's record (`draw`), and from then on nothing of
      the press is delivered, carried out, timed or sent (a waiting or paced
      step included); its next delivery ends it, and `useGated` ends the
      press in a layout effect.
    - A setting's own `inert` (`useSetting`'s; a row's, `useLive`'s) is seen
      at commit, in a layout effect: it lapses what the setting holds. Every
      such `inert` in the app comes with the same `disabled` on the control
      that feeds the setting, so its press has already stopped at the
      render.
    - Unmount: at commit, in a layout effect's cleanup (the control is
      gone; nothing of it can be delivered before).
    - A change of subject (decision 31): another subject is another
      instance, so it is an unmount, at commit; the old instance never
      renders the new subject. A press's destination is fixed at its
      claim all the same: its binding sends to the send its consumer gave
      then.
    - A change of a list's membership pressed on this screen (Remove,
      Add, a move; decision 31, item 4): at its source, before it sends
      (`membershipPress`, `abandonEverywhere`).
    - A try-on's lock (an end of this screen's work, a Put on): at its
      source, as the link's loss (`abandonEverywhere`, review 7, N3).
    - The screen's sender leaving (`leave()`): at its call. It revokes
      every Lease holding a key there, so those gestures give it nothing
      more, and their presses end at their next event.
    - An ending from inside the claim (review 7, S1): the claim asks the
      press again after each binding; ended, or a binding refused,
      everything bound is let go and the press is not claimed.
  - Tests: the owner's table (`kit/press.test.ts`) on plain EventTargets,
    a recording adapter and the real sender with its answers held: every
    stage (down unclaimed; claimed, nothing recognized; values given with
    one in flight and one waiting, held by the pacer or by the queue) by
    every ending, a second pointer and the same id, an ending from inside
    an effect, an old binding, two settings on one sender key, a permit
    voided before commit, the link's change before its subscribers, two
    settings on one press, a lost capture, a timer, typing; each cell
    asserts what the adapter heard afterwards, what the setting shows, and
    what fires once every answer is given. Each reducer's own suite
    (`rangeGesture.test.ts`, `arbiter.test.ts`, `swipe.test.ts`,
    `eyesup.test.ts`, `pressRepeat.test.ts`), and the setting's
    (`setting.test.ts`). The source check (`tools/pointers.ts`, in the style
    rules) holds the structure by absence, closed by construction (review
    7, M2): outside the owner's files and the listed views, (a) no name
    that can carry a pointer's later event or the window's blur is
    written (as an attribute, a key, a member, a binding, or a string,
    whatever it is given to), and (b) no property is given a name that is
    not written literally when what it is given may be a function (a
    computed key, `el[expr] =`, a listener or attribute named by an
    expression, `Reflect.set` or `defineProperty` without a literal name;
    `Object.assign`, `fromEntries` and the rest of `Reflect` are not
    called). Files whose computed keys carry data the rule cannot show to
    be plain are listed with a reason (`COMPUTED`), as are the studio's
    key dispatcher, whose blur ends a held key (`KEYS`), and the command
    bar, whose document pointerdown closes it (`OUTSIDE`); a stale listing
    fails. Every other pointerdown handler claims; the adapter a claim
    names comes from a module with no React, nothing that sends, no
    listener and no timer. Every guard of the owner and the setting is
    held by a cell of its own: planted out alone, each fails one (the
    report lists them).
- **P6.1. The first load** is watched, not a limit (decision 23). The
  squeezes this package once made for the old 200 kB number (the
  fallback screens and the icon family split off, setting titles in
  plain words, the settings visit loaded late) are undone. Adjust, its
  Stays on sheet and Eyes up load when first opened, as every phone
  screen but Tonight does.
- **P9a.1. Manage looks** (`/looks/manage`, `phone/ManageLooks.tsx`,
  `app/manage.ts`) opens from "Manage" at the right of Looks' header.
  One row per look: the looks on the house first in Tonight's order (a
  look's topmost layer decides), then the rest from A to Z; a search
  keeps that order. A tap anywhere on a row opens it and closes the one
  open. A saved look has Rename, Duplicate, Edit in a try-on and Delete;
  a config look has no Delete and says why; changed here (`shadows`) it
  is tagged "Changed here" and has Restore original. Delete and Restore
  original ask first; each says what stays on the house (decision 17:
  the library never changes the lights). Every command names the look
  by id and carries its whole meaning (decision 19, item 4). At a desk
  Ctrl Z takes a delete back, and the question says so; on the phone
  nothing does (FX11). The star is "Favorite, on/off: {name}".
- **P9a.2. Saving a try-on's look.** Each sentence of a try-on has a
  menu: "Save as a look" (`looks.save {item, name}`), and for a look from
  the library "Save the changes to {name}" (`looks.save {item, replace}`).
  "Edit in a try-on" on Manage looks starts the try-on of that look (or,
  with one open, puts it in the first sentence, as Looks does).
- **P9b.1. Several looks in one try-on.** Each item of `mine.tryon` is a
  sentence block, numbered from two up, with an X (`tryon.drop`). "Try
  another look with it" opens Looks with `?add=1`; the look tapped is
  `tryon.add`. Looks with `?swap={item}` replaces that sentence's look.
  The list of places and the time sheet take `?item=` (the first without
  it). From three sentences the house stays pinned at the top while they
  scroll under it. Put on names the try-on's version (decision 19) and
  puts every sentence on as one step. The edits of `phone/edits.ts` are
  keyed by part and item (`partOf`).
- **P9b.2. Until a time.** The time sheet's fourth row is a time of day:
  a native time field and "Until then", sending `lifetime.at` ("23:30"),
  the time the person chose. The server takes its next reading on its own
  clock, in the site's zone (the schedule's), by `schedule.Wall` (a
  repeated time is its first reading, a skipped one the moment the clock
  jumps over it), and keeps it as `until`, which the sentence then shows
  (`uiapi.nextAt`; WP7 review 1, R1). A phone whose date or zone is wrong
  cannot set a deadline of its own reckoning. The server also says the end
  as the site's clock reads it (`WallEnd`: the reading, its words, today,
  tomorrow or a date, the zone, and a skipped time said moved; on a
  try-on's sentence and on the house's looks), and the phone formats
  nothing in its own zone: the field holds the house's reading and sends
  it back unchanged, and a phone in another zone says "house time"
  (`app/wallEnd.ts`; review 2, M1). Time left ("9 min left", "ending now")
  is counted on the server's clock: every pong carries the server's time,
  and Tonight and Adjust count on it (`api/serverClock.ts`; review 2, N2).
  The sheet's states are
  `timeSheet` (its sentence, the try-on lost, nothing tried on), every hook
  drawn before any of them (R2).
- **P9b.3. A try-on's settings** (WP7 review 1, N1): More settings and a
  setting's own screen in their cool context, at `try/more?item=` and
  `try/setting?item=&name=`, opened from "Its settings" under each
  sentence. The same components as for a look that is on; what they send
  is `phone/settings/subject.ts` (`changeOf`: `tryon.change` for a
  try-on's sentence, `look.change` for a look that is on), and nothing
  reaches the house until Put on. Each sentence of `mine.tryon` carries
  `values`, `pitch` and `see_through`, as a look on the house does. The
  try-on's look plays as a strip from the try-on's own frames under the
  cool line (`TryStrip`, review 2, S2). Saving the sentence over its look
  ("Save the changes to …") keeps the settings in the library. Save
  follows Put on's rule (`putOnHeld`): not while a change to the try-on
  is unanswered or Put on is, with the reason; and `looks.save` names the
  try-on's version shown (`expect`), so one changed since is refused
  `changed` and nothing is saved (review 2, M2).
- **P9a.3. One Tab stop for a long list.** The wall of Looks is a grid
  list (React Aria's `GridList`, `layout="grid"`): one Tab stop, the arrow
  keys from look to look, Enter tries it on. Manage looks' rows are one
  stop too: the current row's button and star are in the Tab order, the
  others not, and Up, Down, Home and End move it (`manage.ts`, `rove`).
- **P10a.1. Practice mode** (`app/PracticeBar.tsx`): the cool bar,
  "Practice mode: the real lights are not connected", at the top of the
  phone's column on every route and under the card's first line; Eyes
  up, which covers the column, says it in its own night palette. The sweep and the end-to-end tests run Glowstack with no output,
  so every route is swept in practice mode, with and without reduced
  motion. The shell draws the bar for every route in one place
  (`phone/PhoneShell.tsx`); the WP7 case in `ui/e2e/tryon.test.mjs` reads
  it once, on the try-on.
- **P10a.2. Every topic from the first socket.** The client sends a
  `watch` for every topic (no frames) as it starts, so a screen that
  draws no house (the dashboard card, Manage looks opened by a link)
  still gets `mine` and `power`; a picture of the house adds frames.
- **P10b.1. The dashboard card** (`/card`, `phone/DashCard.tsx`): Tonight's
  cards and lines (`InCard` in `phone/Tonight.tsx` turns their arrows
  into ↗ links that open Glowstack in a window of its own, and the card
  menu into Take off and Open in Glowstack), Open, the Dimmers pill
  and the favorites, each ↗. No Undo (FX11). No house and no three.js.
  Reconnecting, it says so on its own line; its strips are off and Open
  stays. After a take-off that leaves nothing on, the keyboard goes to
  the line that says the house is dark (`data-house-dark`).
  The WP7 case in `ui/e2e/tryon.test.mjs` reads it inside an iframe of a
  page at another origin on the same machine (Chrome's local network
  checks refuse a loopback frame in a page that is not): Take off from its
  menu, the keyboard after it, no Undo, and the lost link.
- **P10b.2. This phone** (`/device`, `phone/ThisPhone.tsx`,
  `app/device.ts`, `app/deviceStore.ts`): owner tools (on for a new
  phone; `?tools=off` or `on` on any address is kept), this screen's name
  (POST sessions with `rename`: an empty name is the kind and a number
  again; every later session carries it), and "Try changes on screen
  first" (a card's arrow on Tonight then starts a try-on of the look as an
  edit). It is reached from the round button at the right of Tonight's
  header. The Workshop's tab arrives with W1, which shows it only with
  owner tools on.
- **P10b.3. The ten jobs, by role and name.** Each job's chain is held
  by its package's kept case in `ui/e2e/tryon.test.mjs`: E1 and E10 in
  C1's, E3, E7 and E9 in WP4's, E6 in WP6's, and E2 from a dark house
  (quick White on a place, its ten minutes, its Not showing line and the
  raise it leads to) in WP7's. Each step is found by role and name, as a
  screen reader finds it. E5 and E8 from a dark house are not run as one
  chain any more.
- **E1.1. `journal.By` is passed, never defaulted.** Every stack, brightness
  and library mutation takes one as its first argument, so a new path
  can't forget to say who it is. The native API records `api`, or `cli`
  when the User-Agent starts with `glowctl` (`journal.CLIUserAgent`,
  which glowctl sends); every WLED device records the one source
  `journal.HomeAutomation` (`automation`, "Home Assistant"): python-wled
  sends no User-Agent, so Home Assistant can't be told from another WLED
  client, and the zone is in the change's sentence; calibration's layers
  are `calibration`; a lifetime ending is `timer` (from the frame loop); a
  reload dropping or freezing looks is whoever caused it (the one who
  saved or deleted a preset), or `system` "Config reload" for a reload on
  its own; looks a start can't restore are `system` "Glowstack". The live
  map's preview and promote (`/api/map`) are a `screen` without a session;
  the old page's other changes go through `/api/v1` and are `api`.
- **E1.2. Nothing the old program reads changes schema.** Who last changed a
  layer is kept in `state.json` beside the layer's own fields
  (`changed_by`, `changed_at`), which older binaries ignore; the layer's
  own JSON, which `/api/v1` embeds, is unchanged. Who set each dimmer is
  a new file, `dimmers.json`, beside `brightness.json`, with the level
  each setter set: if `brightness.json` no longer has that level (an older
  Glowstack changed it), the setter is dropped on load. A missing or
  unreadable `dimmers.json` or `history.json` is a warning and starts
  empty: they're records, and must never stop the lights.
- **E1.3. The history is bounded** to seven days and 5,000 entries, trimmed
  on every record and load. Its `seq` survives restarts. Restoring
  `state.json` at start is not recorded, but what it drops is (`expire`
  for a lifetime that ended while the program was off, `drop` for a look
  the config can no longer show). Nor are changes to ephemeral
  (calibration) layers, whose pattern moves with every nudge; their
  stack events still carry `calibration`. Setting a dimmer to the level
  it has is not a change.
- **E1.4. `Stack.PutBack`** puts a taken-off layer back exactly (id, owner,
  seed, creation time, lifetime) directly above the layer that was
  beneath it, or above as many live layers as were beneath it if that
  one is gone, and always below calibration's layers. A copy still
  fading out gives way to it.
- **E1.5. The WLED devices' one-second tick is gone**, replaced by
  `App.OnBrightness`.
- **E1.6. `Reinstate` (the API's undo) stamps only what it changes.** A
  live layer already as the snapshot has it keeps who changed it last,
  even if it moves in the order; layers it puts back or changes are by
  the undoer. Its event lists those, and the layers it takes off.
- **E1.7. `internal/compat` can be required.** It skips without git or the
  `v1-ui-final` tag, and with `-short`. With `GLOWSTACK_REQUIRE_COMPAT=1`
  it runs even with `-short`, and a missing tag is a failure;
  `scripts/check.sh` sets it when the tag is there, and lists the test as
  skipped when it isn't. It sets aside values that differ
  from run to run (times, seeds, ids, the frame loop's measures and the
  current drawn, `pwr`), and compares WLED state after a fresh start of
  each binary, since a segment's look while off is kept only in memory.

### Example sites

`examples/fictional` is the small flat site the tests use, and
`examples/fictional-3d` is the same with a scene model. Neither changes.
`examples/fictional-large` is the development site for the new interface.
Decisions here are numbered by the slice that made them.

- **F2.1 Generated, not hand-written.** `examples/fictional-large/gen` writes
  the whole site: config (with `site.glb`), a data folder, `busy.sh` and
  `fake/fakewled.flags`. Run `go generate ./examples/fictional-large/...`
  after changing it; `TestCommittedSiteIsCurrent` compares the committed
  files with a fresh run, byte for byte. The output is deterministic.
- **F2.2 The same installation, grown into a worst case.** The shed (now
  with a loft eave, a ridge, gables, a door and windows), the tower (rings,
  legs, spire, beacon), the fence (sixteen sections round a U, four gates,
  three of them with arches) and the porch (rail, steps, posts, hoops under
  its roof and a fan-shaped awning over it): 10 controllers, 6 zones, 35
  places, 71 strips and about 28,000 lights, sized as a worst case for the
  interface. It has a nested place, overlapping places and places that
  cross zones, a strip of four fence sections fed by two outputs with six
  named points along it, a 40-character look name, a 42-character place
  name, 200 saved looks, a
  three-act and a thirty-act show, every kind of travel, and calibration
  points still estimated. `TestWorstCase` holds those facts.
- **F2.3 Controllers in every state.** Five light strips, one answers with
  nothing wired, three have nothing wired and their fakes are not started,
  and one (`awning`) stops answering on request. Most strips are not wired
  (`status: inop` in the scene), one needs repair and one is to be
  replaced. `fake/fakewled.flags` carries the `--skip` and `--stoppable`
  that match.
- **F2.4 Only fields the loader accepts.** The loader rejects unknown fields,
  so the site holds no field a later change adds. A change that adds an
  optional config field writes it from the generator unless `-bare` is
  given, and regenerates the site in the same commit; `TestLoadsCleanly`
  loads both forms and fails on any warning.
- **F2.5 Acts.** The config has no acts yet. The three-act show plays three
  shows as cues (a show inside a show); the thirty-act show is one show
  whose cues are named by act (`act-07-wave`). Shows and composites share
  sixteen custom WLED effect ids (240–255); the seventeenth loads with no
  id, and every one after it fails to load (an engine limit, not yet
  fixed). One of the long show's cues, 1.5 s long, has a 36-character name.
- **F2.6 Busy.** `busy.sh` first checks that the server lists this site's
  longest place, and stops with nothing changed if it doesn't. Then it
  takes everything off and puts twelve looks on through `glowctl`: the
  40-character one at the bottom, one fully covered, one on strips not
  wired yet, one owned by a WLED device, one timed, one on a place across
  zones and one see-through; then it puts one of them on a second place
  that makes no area with its first (the shed and the porch steps)
  through the UI's `look.change` (`glowctl do`), since `/api/v1` can't. `TestBusy` runs it against this site and
  `TestBusyRefusesOtherSites` against `examples/fictional`.

### Where a look is (slice E0)

- **E0.1. A layer's place is a set, stored so old readers still see an
  area.** `Target` alone when the place is one area with nothing taken
  off, exactly as before. Otherwise `Targets` (in order) and `Except`,
  with `Target` kept as the first of `Targets`. `Layer.SetPlace`,
  `SetTarget`, `AddArea` and `TakeOffArea` keep that form; the stack's
  check refuses a `Target` that differs from the first of `Targets` (a
  caller changed one and not the other), so a place is replaced with
  `SetTarget`, never by assigning `Target`. Both lists are omitted from
  JSON when empty, so a one-area layer's `state.json` entry and `/api/v1`
  reply are byte-for-byte what they were, and `state.json` keeps schema 1.
- **E0.2. The engine resolves a set once per content.** Pixels are the
  union of `Targets` less the union of `Except`; the pitch is the most
  common among those pixels (`areaPitch`), and geometry (so the pattern's
  coordinates, and an `index` mapping's 0–1) is built over the whole set,
  so a look on two places is one pattern across both. A look that names
  no mapping uses the default of its first place, as before. Resolved
  sets are cached by their content (`placeKey`), at most `MaxPlaces`
  (64), and shared by every layer on the same set; a one-area place uses
  the area itself, as before. Because the coordinates are the whole
  set's, a change of place leaves the rest of a look as it was for every
  travel but an `index` one, which renumbers what is left 0–1.
- **E0.3. Taking off part of a place adds to `Except`**, so what is
  underneath shows there; nothing is pushed. The areas stay in `Targets`,
  and the part is off wherever it overlaps the other places too.
  `SetPlace` puts targets that are also in `Except` behind the others, so
  `Target` names a place the look is still on: a look on the porch and
  the yard taken off the porch has `target: yard`, and its default travel
  is the yard's, as if it had been put on the yard. The stack can't see
  overlaps, so a first place covered by a *different* area taken off (a
  bigger place around it, or its strips one by one) stays first, dark,
  and its travel stays the default (`TestAFirstPlaceCoveredByAnotherAreaStaysFirst`
  records it); `Engine.LitFirst` gives the targets lit first, and the
  commands pass that order to `SetPlace` after every take-off. `AddArea` of an area taken off takes it out of
  `Except`. **`Except` always wins:** adding an area that lies inside one
  still taken off lights nothing (everything less the shed, plus the
  shed's north face, is still everything less the shed), and `AddArea`
  can't tell. `Engine.Showing(layer, area)` says how many of an area's
  pixels the place includes; a caller (F5a) checks it after adding an
  area and either takes the covering area out of `Except` or refuses with
  the reason, and checks it before a take-off, since taking off an area
  the look isn't on is stored all the same.
- **E0.4. An empty place takes the look off.** When `Stack.Edit` leaves a
  place with no area, or the engine finds nothing left of it
  (`stack.ErrEmptyPlace`), the layer is taken off as `Remove` does (a
  `take_off` event with its old place in the stack, so it can be put back
  set and all) and `Edit` returns it as it was with `stack.ErrTakenOff`.
  Pushing or restoring an empty place is refused.
- **E0.5. `/api/v1` reports a set and doesn't accept one.** Replies carry
  `targets` and `except` beside `target`; a request naming either is a
  400 that says to give `target`, which in an edit replaces the whole
  place. `glowctl layers` shows a set as `porch+yard` and `shed except
  shed-north`. The journal says it in words ("Solid on Porch and Yard",
  "on Shed, except Shed north"). An edit's `stack.Event` carries the
  layer as it was (`Was`), so an edit that changes only the place is said
  as what it did ("took Solid off Porch", "put Solid on Porch as well",
  or both) and an undo has the old place set to restore.
- **E0.6. An area of a set that a reload loses drops the look**, as it
  does a look on that area alone: the set no longer says where the look
  is.
- **E0.7. What `v1-ui-final` makes of it** (`internal/compat`,
  `TestPlacesAcrossVersions`). Started on a data folder this build wrote,
  it drops nothing and warns of nothing, and shows each look on its first
  place (`target`) alone: a look on the porch and the yard is on the porch
  only, a look taken off what was its first place is on its new first
  place (the north face and the porch, less the north face, is on the
  porch), and it ignores `except`, so it **lights parts the person took a
  look off**: a look on the shed less its north face is on the whole
  shed. The exception is a first place covered by a different area taken
  off (E0.3) and left first by its caller: the old binary then shows the
  look there, where this build shows it dark, and not on the places it is
  still on.
  Its `/api/v1` replies are this build's less `targets` and `except`;
  WLED device state is the same. Once it saves `state.json` it writes the
  layers without the sets, and this build then shows them as it did.
- **E0.8. The old page is unchanged.** It reads `target` (the first
  place) and still covers a part with a black look for "Remove from …";
  it goes at cutover. A WLED-owned look's owner is not changed by E0: the
  owner rule for a change of place is F5a's.
- **E0.9. For the commands slice (F5a).** After `look.take_off` with a
  place, reorder with `Engine.LitFirst` and `SetPlace` so `target` is a
  place the look still lights; before a take-off, refuse an area where
  `Engine.Showing` is 0; after adding a place, check `Engine.Showing` and
  either take the covering area out of `except` or refuse with the reason;
  expect `stack.ErrTakenOff` from `Edit` and undo it with `PutBack`, set
  and all, using `Event.Was` for an edit. `target` through `/api/v1`,
  `glowctl edit … target=` and the old page replaces a whole set without
  warning. Strips (`run:` ids) need their own names in sentences;
  `names.Humanize` gives "Run:shed eave".

### Speed changes keep their place (slice E2b)

- **E2b.1. A phase anchor per rate, on the layer.** Patterns move at
  `rate × t` (a speed in m/s, noise's `evolve`, a show's `rate`, a
  breath's period inverted), which keeps layers in step but makes a
  change of rate jump by the change times `t`. `clock.Anchor` adds back
  what each change would have moved: `travel(t) = r·t + Offset + (t −
  age)·Change`, with `Offset = Σ Δᵢ·aᵢ` and `Change = Σ Δᵢ` over the
  changes (Δ the rate before less after, a the layer's age then). Effects
  read motion through `render.Values.Travel(name, t, age)` with the time
  they use and the layer's age at it, so the one anchor serves an effect
  that reads `Context.T` and one that reads its age. Without an anchor
  `Travel` is `r × t`, the same floating-point operations as before: a
  look whose speed never changes draws bit for bit what it drew
  (`app.TestUnchangedLooksDrawAsBefore` holds hashes made on the commit
  before).
- **E2b.2. Which parameters.** Every `TSpeed`, and `render.Param.Moves`
  on a rate, number or duration (noise's `evolve`, a show's `rate`,
  breathe's `period`). `Param.Unsigned` marks burst's speed, whose sign
  doesn't matter. Not anchored, because they are not motion: sparkle's
  `decay` (WLED's speed slider for Sparkle) and burst's `rate` decide
  when random events happen, and changing them redraws the events;
  widths and spans change the pattern's size.
- **E2b.3. Ages, not wall time, so cues work.** A change is recorded at
  the age the part reading the parameter sees: the layer's age, or for a
  show's cue the show's time less the cue's `at` (`render.Def.PartAge`,
  which shows and composites set; `render.Reanchor` walks it). So a cue's
  speed is anchored on the show's clock, and a later change of the show's
  `rate` doesn't move it. In a loop each lap picks the cue up with the
  same offset.
- **E2b.4. The stack moves anchors; the engine computes them.**
  `Stack.Reanchor` (set to `Engine.Reanchor` by the app, like
  `Validate`) runs on every `Edit` and on `Reinstate` of a live layer
  (undo), after validation, with the layer as it was. The engine resolves
  both and moves the anchor of each rate that differs; an effect change
  clears them, and `Push` starts without (its age starts again). A reload
  that changes a look's speed in the library re-anchors through
  `Stack.Rebase` and `Engine.ReanchorFrom` (old engine to new); that is
  no one's change, so no event. A drag is many edits, and each is an
  ordinary change with its source, as before; grouping them into one undo
  step is F5a's. Anchors are made at the age the layer is drawn at: a
  stack drawn on another clock says so with `Stack.SetDrawnClock` (the
  live map's preview stack, on its preview clock, which can be paused
  and moved). A screen that draws a stack on a clock of its own (F5b's
  try-ons, P6a's "try on screen first") must do the same, or a change of
  speed there jumps by the change times the clocks' difference.
  `Engine.Reanchor` compares effects by id, so an effect registered again
  keeps its anchors (`app.TestReloadKeepsAnchors`).
- **E2b.5. `state.json` keeps schema 1.** Anchors are saved beside the
  layer as `phase` (by parameter path; not `anchors`, which in the data
  folder means calibration points), like `changed_by`, and are not in
  the layer's own JSON, so `/api/v1` replies don't change.
  `v1-ui-final` reads the folder with no warning and draws such a look as
  if its speed had always been the new one; once it saves, the anchors
  are gone (`compat.TestSpeedAnchorsAcrossVersions`).
- **E2b.6. The anchor is the state now, never a list of changes.** A
  drag is thousands of changes (one per reply on "Eyes up"), held for
  minutes. The first two versions rebuilt a chase's tail from a bounded
  list of past changes, and each time a long enough drag outran the list
  and the tail jumped (reviews 1 and 2, M1). Now what a frame draws
  depends only on the anchor and the rate now, and the anchor is carried
  forward from change to change, so there is no drag, however long or
  however many changes, whose start it has to remember.
  - Travel: `Offset` and `Change` (E2b.1).
  - A chase's tail: `Dir`, the way the pattern goes, and when it last
    turned round (`Turned`) the weight `From` its tail the new way had
    then. Each way's tail is drawn at its weight; the new way's grows to
    all of it over `clock.TurnTime` (0.5 s of age) and the old way's
    fades as it does. A turn round swaps the weights, so the frame is
    the same just after; at a rate of 0 the way is the way it last went.
    Three numbers, whatever came before.
  - A firework's shells: their size is the travel since each went off,
    so the burst's speed names its `life` as its reach
    (`render.Param.Reach`) and its anchor keeps a `Track` of the
    position over that much time: the first and last change of each
    step of life/1000 (at least 10 ms), so at most 2,000 points however
    many changes, off by at most a quarter step times the change of rate
    within one. It is the only rate that keeps one; it is in memory only
    (after a restart, which fades the look in, a shell in flight is
    sized at the current speed).

  Tested over 43,200 changes in `clock`
  (`TestAnchorHoldsUpOverTensOfThousandsOfChanges`: travel, tails and a
  shell continuous at every change, the tails no faster than a turn
  between, and no growth) and end to end with a thumb on the speed at
  frame rate on a chase, a firework and both as cues of a looping show
  (`app.TestFingerForMinutes`: each change, and every frame against the
  one before), and review 2's slow swings (`app.TestSlowSwings`). Since
  nothing depends on a drag's length, these drags last seconds, and run
  on the cases that reach the code.
- **E2b.7. In step, and not.** Looks never re-anchored stay in step on
  absolute time, as before. A look on several places is one layer and
  stays one pattern. Two layers whose speeds changed separately (two WLED
  devices moved one after the other) are each kept in place, so they are
  no longer in step with each other.
- **E2b.8. Laps.** A looping show starts its cues again each lap, so a
  cue's age goes back to 0. A show gives each lap of each cue its own
  `Context.Lap` (`render.ChildLap`, through nested shows too), and the
  anchor records the lap a change was made in: the tail's turn and the
  shells' track apply in that lap only, from the change on. Every later
  lap draws the look as it now is (`app.TestLaterLapsDrawTheLookAsItIs`
  scans three laps frame by frame against the show with the new speed
  from the start). Travel itself needs no lap: its offset is the same in
  every lap, so laps after a change are alike. A lap's start is a jump
  for a looping cue, as it always was.
- **E2b.9. A frame stamped before a change it draws.** The frame loop
  stamps a frame's time and then reads the stack, so a change can land in
  a frame stamped a little before it. The state applies to a frame up to
  `clock.Slack` (0.25 s) before the latest change, holding a turn at its
  start, so such a frame differs from the one drawn before the change
  only by the change of rate over its lead
  (`app.TestFrameStampedBeforeAChange`, at 5 and 30 ms, which fails with
  a slack of 1 ms). A clock moved back further than that past a change
  (a preview seeking) draws the look with no turn and no track until it
  passes the change again. `render.Param.Reach` must name a duration
  beside its rate; the registry checks it.

### A parameter edit does not rebuild the layer (slice E2c)

A phone drags a look's brightness, speed or color at up to 120 changes a
second. Every edit used to build the layer's geometry again, and on the
large site (about 28,000 lights) that cost 16 ms a frame during a drag.

- **E2c.1. The geometry is kept when what it is built from is.** The
  engine's cache keeps, beside each resolved layer, its `shape`: the
  mapping (by identity), the place's pixels, the coordinates the effect
  reads (`Def.CoordsOf`), `reverse`, `offset` and the effect's extra
  mappings. Those, the layout and the `Def` are everything
  `render.BuildGeometry`, `BuildExtra` and `BuildMask` read. An edit of
  the same effect with an equal shape gets the same `*render.Geometry`;
  anything else (a place, a part taken off, a travel, the direction, the
  offset, a parameter that changes the coordinates, another effect)
  builds it again. Geometry is never written after it is built, so
  sharing it is safe. Params, common params and anchors are still
  resolved on every edit (microseconds). An inline travel solved again
  after its cache started over is a new mapping and rebuilds; so does a
  place set resolved again after its cache started over, unless its
  pixels are equal.
- **E2c.2. Frames are the same, bit for bit.** Only what a frame costs
  changes. `app.TestParameterDragDrawsAsBefore` drags four looks for
  1,000 frames (a chase through zero on a place with a part taken off,
  fading in; a firework; a gradient; a show's cue and opacity), with
  place, direction, offset and travel changes, a save and restart, a
  take-off and a new look on the way, and compares the hashes with those
  drawn when every edit rebuilt. `app.TestLargeReplayDrawsAsBefore` does
  the same on the large site with six looks and 1,200 changes from a
  seeded generator, one in five of them to a place, a travel, the
  direction or the offset, with a save and restart and a take-off.
  `engine.TestParameterEditKeepsTheGeometry` lists which edits keep and
  which rebuild, and checks each against a fresh engine.
  `app.TestDragWhileRendering` changes values and places from another
  goroutine while frames render, briefly enough to run under `-race`.
- **E2c.3. A rebuild sorts without reflection.** `BuildGeometry` orders
  pixels along u, ties by pixel id, a total order, so `slices.SortFunc`
  gives the same order `sort.SliceStable` did, about four times faster.
  A change that does rebuild (a place dragged, the direction flipped)
  costs about 4 ms on the large site instead of 16.
- **E2c.4. Measured as CPU cost, against a stated criterion.** On the
  large site, by the medians of `go test ./internal/app -run XXX -bench
  '^Benchmark(DragFrame|ParameterEdit)$' -count 5`, a frame drawn while a
  look's parameter is dragged (three changes before every frame, 120 a
  second, between its value and one a hair away, so the frame is the
  same) costs no more than 1 ms and no more than 10% more than the same
  frame with the look left alone, for each of a chase, a firework, a
  gradient and a cue inside a show; `BenchmarkParameterEdit` gives the
  cost of one change by itself (the build's decision 7, restating E2c's
  criterion). Each benchmark draws the same ten seconds of its look
  however many frames it is asked for, so a show is in the same act in
  both conditions. A third condition, the finger's sweep, also changes
  what is drawn (a faster firework's shells light more lights) and is for
  information. At E2c's tip, at load 22 to 44, the medians were: chase
  13.89 ms left alone, 13.87 dragged; firework 11.14 and 11.29; gradient
  5.04 and 5.26; the show's cue 9.04 and 9.22, so every look meets it,
  the largest addition being the gradient's 0.21 ms (4.2%). At `559f82dc`
  the same frames cost 24 to 32 ms dragged. One change costs 0.03 to
  0.06 ms (0.17 ms for a show's cue), on the goroutine that makes it.
  These are CPU costs, but on a shared machine the medians still move by
  up to about 1 ms between one `-count 5` and the next.
  `app.TestLongDragHoldsItsMemory` (fictional site, once its show has
  played and the history is full) checks that a drag of 240 changes and
  80 frames leaves what the App reaches through its fields (bytes, and
  slices' and maps' entries), the goroutines Glowstack started, and the
  live objects Glowstack's code allocated (by allocation site, from the
  memory profile) as they were. It never reads the process's heap as a
  whole: the runtime's own caches (an OS thread's `m`, goroutines' `g`s,
  sudogs) grow to a high-water mark under load and are never freed,
  which moved a settled reading by 13 kB in a span that held nothing
  more. Each reading is deterministic, so its bounds are set by the
  smallest leak it must see. The structures a drag passes through are
  held one by one as well: the stack's entries
  (`stack.TestALongDragKeepsTheStackItsSize`), the engine's render
  layers and places (`engine.TestALongDragKeepsTheEngineItsSize`), the
  history's capacity (`journal.TestAFullHistoryKeepsItsSize`), an
  anchor's track (`clock.TestAnchorHoldsUpOverTensOfThousandsOfChanges`)
  and, on the ui's side, a session's records, its undo and its marks'
  footprints, the hub's changes and the socket's pongs
  (`uiapi.TestALongDragHoldsNothingPerChange`).

### Delivered brightness (slice E3b)

What the power limit lets through, for the screens that say so: the bolt
before a look's number, the line under its brightness ("You asked for
80%. The house shows 66%: the power supply is at its limit.") and the
power step of the light path. It is the `power` topic, built in
`internal/uiapi/power.go`.

- **E3b.1. Every figure is true of the light the controllers are sent.**
  A look's light is only stated where the look alone sets it:
  `render.Compositor.Sole` names, per light, the topmost layer that showed
  there when it also covered it, opaque at full opacity and fade, so
  nothing under it mixed in. There the light sent is exactly the look's
  color times its brightness, the dimmers' gain (`Compositor.Gains`:
  master times zones) and the power limit's scale
  (`output.Pipeline.LightScales`, the stage's own per-light figures, never
  recomputed). So:
  - `power.looks` lists, by id and top first, each look the sample has a
    figure for. Its `delivered` is brightness × gain × scale on the
    dimmest light the look alone sets, in whole percent. A look is not
    listed where it sets none: covered, mixing with another look (a
    see-through one, or one under it showing through), fading in or out,
    at part opacity, or put on since the sample. A zero dimmer gives 0,
    with no `held`.
  - `held` is set when the power limit visibly lowers some of those lights
    (brightness × gain × scale below brightness × gain in whole percent).
    `held.shows` is the figure on the dimmest of them, which can differ
    from `delivered` (the dimmest light of all, perhaps lowered by a
    dimmer alone: a look half on a zone at 2% and half held back by a
    supply has `delivered` 0.02 and `held.shows` 0.09). A screen that
    states the power limit uses `held`, and keeps "Part of it"; `held.by` is the
    limits at their limit that set their scale (another controller's
    when the power group shares one); `held.reason` is `supply` when a
    power supply is one of them.
  - `held.text` is exact in every case. When the dimmers lower the light
    there it names them, "You asked for 80% and the dimmers leave 40%.
    The house shows 34%: …", so the power supply is never blamed for what
    a dimmer does. It begins "Part of it shows" unless every light of the
    look is held back to the same figure, so a covered or mixing part is
    never described.
  - `power.controllers` is each controller's lowest scale and its own limits
    at their limit. It is the stage's calculation from the frame, not a
    measurement: a controller that does not answer still has one, and
    `at_limit` is the smoothed need, not a measured current. A screen
    combines it with the `strips` topic and the light path's order.
  A stage that does not report, or no sample yet, leaves `looks` empty
  and `controllers` null.
  (`TestTheLineIsTrueOfTheLight` checks each case against the bytes sent,
  within the figure's rounding and one 8-bit step of dithering.)
- **E3b.2. Their own topic: new figures at most twice a second.** The figures are not in `house`. A `house`
  message is sent for every change to the house (a drag sends one per
  change), so a figure carried in it would be sent as often, even
  unchanged; the ruling (decisions, section 10 in the records) is that
  the delivered figure changes on a screen at most twice a second, with
  no exception for a drag. So they are the seventh topic, `power`, and the
  only thing that marks it is a completed sample:
  - At every reread (`rereadEvery`, 0.5 s) the hub asks for a sample. A
    frame observer reads the compositor in the frame it is asked in, and
    the stage's scales for that same frame at the next (the stage runs
    after observers); then it marks `power`.
  - The hub publishes a topic only when it was marked and its encoding
    changed (F3b.2), so new figures are published only after a sample
    that moved one: at most one publication per reread, so at most twice
    a second. A reload marks every other topic, not `power`, which waits
    for its next sample.
  - A screen that starts watching `power` (its socket's first message,
    or a `watch` that adds it) is sent the current figures at once, as
    for any topic. That snapshot carries nothing new and is not counted
    against the limit, which is on how often the figures change.
  - Within F3b's contract: topics, one `v`, no second channel. `power`
    has no changes of its own in `changes`.
  - **What a client does:** watch `power` (a new socket watches every
    topic; the page's client lists it in `ALL_TOPICS`), and join it to
    `house` by look id. A look in `house` that `power` does not list has
    no figure; an id in `power` that `house` no longer has is a look taken
    off since the sample, and is ignored.
  - **Its age.** The figures are of the sampled frame. While a person
    drags, `delivered`, `held` and the "You asked for" in its line lag
    the `brightness` in `house` by up to the reread (0.5 s), plus up to
    two frames for the sample and the time to send it: about 550 ms at
    40 frames a second. There is no fixed bound when the frame loop
    stalls. A screen shows the thumb from `brightness` at once, the
    delivered figure when it comes, and never presents the line as in
    step with a thumb just moved or a look just put over it.
  `TestADragSendsDeliveredAtMostTwiceASecond` drags at frame rate for 20
  seconds of simulated time and counts every message two screens are sent
  (800 `house` messages each, 40 carrying a delivered figure, never more
  than 2 in a second). `TestADragOnTheSocket` does it on the running
  program: two screens, a drag through `/api/v1`, a WLED device's
  slider and a reload.
- **E3b.3. Cost.** A sample costs the frame loop about 140 µs twice a
  second and one atomic load on every other frame (230 kB in 10
  allocations for the two per-light slices; since E3c.3 a sample's frames
  carry more, measured by `BenchmarkFrames`). Computing the figures from it costs about 270 µs,
  once per sample (`BenchmarkPowerFigures`). A `house` built between
  samples costs what it did without them (`BenchmarkHouse`). Handing the
  scales over costs the stage one copy of a few dozen numbers a frame and
  no allocation (`BenchmarkPipeline`). The busy large site, CPU per
  operation, medians of five. `app.BenchmarkLargeFrame` is a whole frame
  of the large site (twelve overlapping half-opacity looks through the
  stack, engine, compositor, observers and output stage): the operation
  to compare when a change touches the render path.

### Looks describe themselves (slice E2)

What a look is like in a person's words, for every look in the library
and on the house: `About` in `house` and `looks`, built by
`internal/describe` and `internal/uiapi/describe.go`.

- **E2.1. Gaps are asked of the look; See-through is read by the
  engine's rule.** A pattern declares whether it leaves some lights
  transparent (`render.Def.Gaps`): never (most), always (Sparkle, and
  Burst, which has no `overlay` setting and paints only its bursts), when
  one setting is on (Chase's `overlay`), or by a function of the look's
  values: a composite unless a part at full opacity lights every light
  (blend replace, or a part that leaves no gaps); a show with `overlay`
  on unless cues on its whole place, at full opacity with no fades, that
  leave no gaps (or replace) play from its start to its end.
  `Def.LeavesGaps(values)` answers for a look; `Def.GapsRule` is what the
  site document's `Pattern.gaps` and `gaps_when` say ("never", "always",
  "setting", "depends"). `TestGapsAnswerIsWhatTheEngineDraws` renders
  every pattern of both example sites, and Chase and the shows with
  `overlay` on and off, and checks the answer against the lights the
  compositor found left transparent.
  The See-through reading (`describe.ReadSeeThrough`): `replace` at full
  strength is Off; `over` at full strength is Off when the look leaves no
  gaps and Mixes with it when it does; `add`, `max` and `multiply` are
  Adds its light, Keeps the brighter and Tints it. **`replace` below full
  strength reads Mixes with it**: the engine draws it as the look's color
  blended with what is under it by the amount (`render.Blend`:
  `Lerp(under, look, opacity)`), so what is under it shows. The interface
  never writes it.
- **E2.2. Each part comes from the first that sets it**: what
  `looks.describe` saved in the data folder (`descriptions.json`, a new
  file, so `presets.saved.yaml` keeps its schema), the config's optional
  `describe` on a preset or a show (`line`, `tags`, `main`; at most three
  main settings, checked by the loader), else what `internal/describe`
  works out. A main setting given that is not the pattern's is left out.
  `described` is set when any part was given.
- **E2.3. What is worked out** (section 3.7 of the plan, "a look's
  description"). The line is about how it moves: "Still warm white",
  "Drifts along Yard sweep" (the verb from the travel's kind and the
  fastest speed: drifts under 0.1 m/s, races from 1 m/s, sweeps on an
  axis, spreads from a point, turns around one), "Sparkles in blue",
  "Sparkle on rainbow" (a composite: its top part on its bottom one's
  colors), "Show · 6 min". Tags are moods and occasions: Calm or Lively
  (from its speed, and sparkle or not), Sparkly, Warm, Cool, White or
  Colorful (from its colors and palette), and a holiday named in its name
  with Holidays. Every look has one. A tag is never a pattern or a kind of
  travel (tested on `examples/fictional`). The main settings are the ones
  Home Assistant's WLED controls reach (color, speed, intensity, palette,
  in that order; never a background), then its colors and speed; a
  show's are its playback rate and loop. The travel kind is the kind of
  the travel it names (by id or inline), else its place's
  (`Engine.Mapping`); a show's is `show`. A library look is described as
  it would be put on Everything.
- **E2.4. Shows in the library, and their thumbnail.** The `looks` topic
  lists every look, then every show of the config that no look of the
  same id stands for (`show: true`, `pattern` its id). A show's thumbnail
  (`looks/{id}/thumb.png`, the same headers) is its cues' strips in the
  order they start, the frames shared out among them
  (`api.Strips.Sequence`); a show inside a show stands for its own cues,
  and the look's settings for a cue (`<cue>.<setting>`) apply to it.
- **`looks.describe`** (`{look, line?, tags?, main?}`) saves how a look or
  a show is described; with none of the three it removes what was saved.
  It changes no light and is not in the history. The file is written once
  the command's transaction commits (`run.write`), so a command refused
  late saves nothing. It has no undo step.

### Covered, and the cells (slice E3a)

- **E3a.1. Coverage is measured** (since review 2 of WP2; E3c.3). A
  look's light is covered when, in every sample of the window, something
  above it hid it: whatever its colors, the light would be sent the same.
  `showing` is `all`, `part`, `hidden`, `none` (no lights) or `unknown`
  (put on or changed since the last sample, at most half a second ago),
  and `hidden_by` lists, top first, the looks that hid its covered lights
  in the newest sample (each light's hider: the topmost look below which
  the light no longer depends on what is under it). A look's lights are
  its place set's (`Engine.Pixels`), never its `target`, so a look on a
  strip's own id, on an area the site document does not list, or with
  places taken off is counted exactly. Per column of the site document's
  `columns`, `cells` is `on` (its place holds all the column's lights),
  `part` or `off`, from its place set; and `covered` says how much of
  what it is on there was hidden (`none`, `part`, `all`, or `unknown`
  while it is not measured). A Sparkle over a solid look covers a light
  only for the instant a sparkle is at its height, so the solid one reads
  as showing: no light is covered in every sample.
- **E3a.2. Cost.** On the busy large site, medians of five (`go test
  -bench`, CPU per operation): building `house` costs about 0.9 ms (0.38
  ms before the measurement, 0.17 ms before E2 and E3a); `GET /why` for
  the bottom look about 0.47 ms (`BenchmarkWhy`); the `looks` topic of
  the large site's config about 0.95 ms (`BenchmarkLibrary`), built only
  when the library changes. A look's amber line stops at the first of its
  lights that shows; only a dark look is walked whole.

### Why is this dark (slice E3c)

- **E3c.1. The light path** (`internal/uiapi/path.go`, `GET /why`). Six
  steps in the design's order, each checked over every light of the look
  or the strip, whether or not a step above stopped it:
  1. **The look**, as measured (E3c.3): a light is `covered` when looks
     above hid it in every sample of the window, `no_light` when the look
     lit it in none (removing the look would change nothing sent there,
     or what is sent there is black: a black look, one at brightness 0,
     a tint that leaves nothing, a pattern's gaps, a dark moment of its
     animation). The words ("is at 0%", "sends no light here") follow the
     measurement and never decide it. For a strip, a light with no look on
     it is `no_look` ("No look covers this"); a light no sample lit is
     `no_light`, naming the topmost look nothing hid there.
     One light is neither (WP21, R2-M3): one the look covers, nothing
     hides and the house is sent lit, where removing the look changes
     nothing because what is under it gives the same light (the same look
     twice). By removal it is no contribution, and it is not darkness: the
     look shows there. It stops nothing at this step, its claim counts it
     lit, the house step never counts it dark, and the step and a place's
     line say it shows "the same as the look under it". The look under it
     is `covered`, as before.
  2. **Dimmers**: the whole house at 0% (`house_dimmer`), or a zone at
     0% holding the light (`zone_dimmer`). The text multiplies them out
     ("Look 80% × Porch 0% × Whole house 100%.").
  3. **Power**: the power limit's latest scale (E3b) at 0 for the light's
     controller (`power`); otherwise its line from `power`.
  4. **Controllers**: the controller has not answered its last check
     (`not_answering`), or answers and is not sent to (`not_sent`). What
     its lights show is then not known, never dark: it keeps whatever it
     last showed. Those lights are counted in `unknown`, and a strip with
     no light known to show and some not known is in `unknown_strips`,
     not `dark_strips`. In practice mode nothing is sent and this step is
     fine and says so. Not checked yet is not a cause.
  5. **Strips**: a strip not `working` (`not_wired`, `repair`,
     `replace`).
  6. **The house**: how many lights show through every step (`lit`), how
     many are not known (`unknown`), and the rest dark; `dark_strips` are
     the strips none of whose lights shows or may show. Its cause is
     `dark`, or `unknown` when no light is known to be dark.
  `first` is the first step that stops any light. A step that stops some
  is `blocking` with a `cause`, a `title` ("Dimmers: Porch is at 0%") and
  its `fix`: for a dimmer at 0% a `dimmer.raise` for the look (on a strip,
  the look that shows most of it), with words that say exactly what it
  sets ("Raise Porch to 100%", from the same `raiseFor` the command runs)
  and which other looks are on the dimmers it raises ("Also on Porch:
  Hearth glow and Quiet blue."; `also_looks`), never what will light
  (E3c.4); for a strip not working, an instruction ("Wire …", "Repair
  …", "Replace …").
  For everything else the fix is words saying what a person has to do. A
  fix is never a power command.
- **E3c.2. What the house says is what the lights are sent.**
  `TestWhatTheHouseSaysIsWhatTheLightsAreSent` holds the measurement to
  the bytes the fake controllers receive: the app's own frame loop sends
  through its output stage and a DDP sink to fakes on loopback, and the
  test reads their frames. What would have been sent otherwise comes
  from an oracle that shares none of the measurement's code: frames
  rendered again by the engine and the compositor at the sampled
  instants, with each look removed in turn and with each look replaced
  by opaque white (white LED included) and by opaque black, put through
  a fresh production output stage (`output.Pipeline`), which is first
  checked to send what the fakes received. Dithering and the power
  limit are off in this test, so a frame rendered again is sent exactly
  as the app sent it. 1,517 enumerated stacks on `examples/fictional`
  (an RGBW controller with explicit white and an RGB one that folds it):
  solids in every blend (over at full and half strength, replace at
  half, add, max, multiply), black, at brightness 0, at strength 0, near
  the last step of 8 bits, the white LED alone adding; a still chase
  with gaps (over nothing and over its black background), a chase dark
  at times, a breath whose top is 0, Sparkle, a gradient, a composite and
  a show; on three pairs of places, every pair of kinds in every order
  and a fixed sample of three; dimmers at 100%, at 50%, a zone at 0% and
  the whole house at 0%; some cases taking the top look off with a slow
  fade and measured while it fades out, some with a fake controller
  stopped (its frames dropped, its health not answering). It asserts for
  every look and light what the measurement says (lit, covered or
  neither), `showing`, `hidden_by`, the covered cells, the amber line,
  `/why?look`'s `lit`, `unknown` and `dark_strips`; for every strip its
  `lit` and `unknown` lights against the fakes, `dark_strips` and
  whether a step blocks; and the dimmer fix as E3c.4 says.
  `TestLitIsWhatTheFakesShow` keeps the site's dithering and
  power limit and holds lit claims to the fakes' bytes (a light near the
  last step, a house dimmer of 1%, a white base under the white LED on
  an RGB controller, Sparkle). `TestTheCaptureSendsWhatTheStageSent`
  checks that the stage's capture works out exactly the bytes it sent,
  on the busy large site with dithering and its limits at a quarter.
  `TestASampleIsAWholeFrame` asks for a sample in the middle of a frame.
  `TestWhyAgreesWithTheFakes` and `TestWhyAnOfflineController` keep the
  reviews' reproductions; `TestPowerIsReadFromWhatIsSent` (a scale under
  half a percent; one output at its limit) and
  `TestTheRaiseIsReadAtItsLevels` (another dimmer left low; a low level
  remembered) review 4's, against the fakes. The generated test runs a
  second configuration with one output limited below its idle current,
  and generates dimmer cases with another zone at 0.1% and a low
  remembered level. Its instants and seeds are fixed, and it reads each
  fake once the fake has shown as many frames as were sent to it, so
  every run draws and reads the same frames.
  A look on the house whose lights all stop somewhere has `not_showing`
  in `house`: the first step, its cause and the amber line ("Porch is at
  0%", "hidden under Northern veil", "Gable east south isn't wired yet");
  when some of its lights are on a controller that does not answer or is
  not sent to, the line says so ("Yard isn't answering, so whether it
  shows is not known") and never that it is dark.
- **E3c.3. Measured from what is sent.** What `house` and `/why` say
  about light is read from the frame handed to the sink, after every
  output transformation, sampled by E3b's sampler twice a second
  (`internal/uiapi/claim/record.go`, formerly `measure.go`); nothing is
  inferred from a look's settings or blend.
  - **One frame, whole.** `App.RequestSample` is consumed at the start
    of a frame. That frame is rendered with `Compositor.DrawCovered`
    (each look also drawn on the lights a look above covers, those
    colors kept apart and never blended, so the frame sent is the same:
    `TestDrawCoveredLeavesTheFrame`), its observers see `Sampled`, and
    the output stage keeps an `output.Capture` of it under the frame's
    number: the white handling of each controller, each light's power
    class and that frame's scales, the dither error each channel started
    the frame with, and the bytes sent. The sampler copies what the
    compositor drew and the stack (looks fading out included) in that
    frame, and takes the capture at the next frame only if its number is
    that frame's. A sample asked for during a frame is taken from the
    next.
  - **Off the frame loop**, once per sample when first read, each light
    is composed again from the drawn colors with `render.Blend` and the
    compositor's covering rule (`render.Covers`): with every look,
    without each look in turn, and with white and with black under each
    depth; each result times the dimmers' gain is put through the
    capture (`Capture.Bytes`: the same white handling, power scale and
    dithering the stage applied to that frame). A look changed a light
    when the bytes differ without it; the light is lit when the bytes it
    was sent are not all 0; its hider is the topmost look below which
    the bytes no longer depend on what is under it. A look that darkens
    a light (black, a tint) changes it; the light path says so ("The
    look: Solid darkens these lights"). Under a dimmer at 0% a light is
    read as if that dimmer were up, and the dimmer is named as the
    cause. The power limit's scale is the frame's: a counterfactual is
    read with the limits as they were.
  - **The window.** Answers are read over the last four samples (two
    seconds) that drew the stack as it is now (looks fading out aside);
    a light is lit if some sample lit it and covered if every sample
    covered it. While no sample matches (a look being dragged), a look
    is read from the newest sample that drew it as it is; a look put on
    or changed since reads `unknown`. A look taken off and fading out
    still lights what it lights: a strip it lights reads lit, and it can
    be named in `hidden_by`. A sample also marks `house`, which is
    published only when it changed.
  - **What is not known.** A controller that does not answer or is not
    sent to keeps whatever it last showed, and a strip the scene records
    as not working (not wired, to be repaired or replaced) may light
    nothing of what is sent to it: their lights are `unknown`, never dark
    and never "will light", in the house step, `dark_strips`, the amber
    line and the dimmer fix, whatever the composition says. The sentences
    name the cause ("Gable east south isn't wired yet").
  - **The power limit** is read per light from the record: a light whose
    bytes are 0 though they would not be without the limit (the capture's
    conversion with and without its scale) was made black by the limit,
    and the power step names it. It is never decided from a controller's
    summary scale (E3b's, rounded, the lowest of the controller), which a
    light on another output, or with a scale under half a percent, would
    not share (review 4 of WP2, M1). A light the limit made black in no
    sample that sent it lit, and in some sample, is stopped by power.
  - **Read as if a dimmer were up.** A light under a dimmer at 0% is read
    with that dimmer, and only that dimmer, at 100%, every other dimmer
    as it is (`App.GainsFor`, the frame loop's own calculation).
  - **The dimmer fix** says what it sets, not what will light (E3c.4).
  - **One definition held.** An attribution counterfactual (a look
    removed, white or black under it, a dimmer read as if up) keeps the
    frame's own power-limit scale; in a real frame a different content
    would change what the limit needs. Where the limit is decided by the
    content, a claim of contribution is exact for the frame as it was
    limited. Nothing predicts what a command will light (E3c.4).
  - **Cost** (busy large site, medians of five, `BenchmarkFrames`: two
    whole frames through the app). A sample costs the frame loop about
    1.6 ms over its two frames (0.81 ms before E3c.3), and 2.0 MB of
    copies, twice a second; other frames are unchanged within the
    benchmark's noise. Reading a sample costs about 12 ms off the frame
    loop, once per sample (`BenchmarkMeasure`, its limits at half, so
    many lights are also read without the limit). Building `house` costs
    about 0.9 ms, `GET /why` about 0.47 ms.

- **E3c.4. One function is the lights; a claim about light is measured
  or unknown** (reviews 5 to 7 of WP2; decision 20 of the build).
  - **`outputPath`** (`internal/app/sent.go`) is the output path: the
    stack's looks resolved, composed with the dimmers' gains and put
    through the output stage, every transformation and the power limit,
    into the frames per controller. `RenderFrame` sends what it makes;
    there is no other way a frame's bytes are made.
  - **The house's version.** `App.HouseVersion` is the config's
    generation, the stack's version (every change, fades finishing
    included) and the dimmers' (every level set). Each frame records the
    version it was drawn at, read with the stack and dimmers it used
    (`Stack.FrameVersion`, `Observed.Version`), and so does each sample.
  - **Claims** (`internal/uiapi/claim`). The package holds the record
    and is the only way the UI API says anything about light. The record
    is what the sampler copied of a sampled frame together with the
    output stage's capture of that very frame (`Snap.Attach` takes only a
    capture a stage kept, of that frame's number and layout, and
    `Store.Add` keeps only a snapshot so attached): measured means a frame
    the output stage processed is behind it. It is measured light by
    light (`Sample`, `Window`, `LookRecord`, `StripRecord`); only the
    package makes these, their fields are unexported, and a zero or
    forged one holds nothing. A claim about light is measured or unknown,
    nothing else: `Measured(entry, version, reasons)` and
    `MeasuredPower(window, version, lights)` work the facts out from the
    samples drawn at that version; `Unknown` and `UnknownPower` take a
    reason (no sample yet, the house changed since it was measured, not
    answering, not sent to, a strip not working). There are no others.
    The sentences and values about light are made from these: the look
    step ("shows" only for one look with lights the record has lit;
    otherwise "is on"), what covers a look and what it does that sends no
    light, `showing`, `hidden_by`, the covered cells, `lit`, `unknown`,
    `dark_strips`, `unknown_strips`, the power step, the house step and
    the amber line's light causes. What is outside the types is the
    light path's routing (which step stops each light), from settings,
    health and the record's per-light readings, which it can only read.
  - **Only the house as it is.** Every reading uses only samples drawn at
    the current version: at a start, and after any change until the next
    sample (at most half a second), a look or strip reads "not known" for
    that reason (and has no amber line, nor a blocking step), never a
    value carried from before (`TestMeasuredMeansAFrameBehindIt`).
  - **One decision per answer** (review 8, M1). A `/why` answer is made
    at one house version: a look's record read at another (the house
    changed between reading the looks and answering) is set aside, so
    every part of the answer, the counts, the look step, the routing and
    the fixes, says "not known" rather than any part using it.
  - **A fix says what it sets** (decision 20). The dimmer fix and
    `dimmer.raise`'s reply name exactly what the press sets ("Raise Porch
    to 40%", "Raise Porch to 0.2%": the level the command sets, in
    percent with its decimals, by one formatter, so a level above 0
    never reads as 0%; review 8, M2) and which other looks are on the
    dimmers it raises ("Also on Porch: Hearth glow and Quiet blue."):
    every look with a light under a dimmer it raises, by where it is,
    never a claim that it will be lit (review 8, S1); `also_looks` are
    those looks.
  - **Degree words follow the counts** (review 8, M3). The power step
    says the limit "lets no light through" only when it has every one of
    the lights at 0%; "has N of these M lights at 0%" when some; else how
    many it holds back (none, "N of these M", all). Tested at each
    boundary.
    After the press the record says what is lit, and if something is
    still dark the next blocking step is named the same way. Nothing
    predicts light: the simulation of the house after a fix (review 5),
    its copies of the output stage and its versions were removed after
    review 7 found another way for it to differ from what then happened.
    The fix carries `version`; a `dimmer.raise` naming it is refused as
    `changed`, raising nothing, if the house has moved (decision 19).
  - **Tests.** `TestAClaimNeedsItsEvidence` builds claims from zero and
    forged records and an empty capture; `TestAClaimCannotBeForged`
    compiles programs, in a module inside this one, that set a claim's or
    a record's facts by hand or bring another kind of evidence, and each
    fails to compile; `TestMeasuredMeansAFrameBehindIt` finds that an
    observation made up by hand, one with another frame's capture and one
    with none never enter the record, and that a start and a change read
    "not known" until the next frame. `TestEveryLightSentenceIsAClaim` is
    a supplementary lint. The generated test runs the first dimmer fix of
    each case through the command, naming its version: the fix says
    exactly what it sets and names only looks on the dimmers it raises,
    sets exactly that, is refused as `changed` after a look changed (in
    every other case), and afterwards every strip reads as the fakes
    show. `TestAfterAFixTheRecordSays` raises the house under a supply
    limit just above idle (the porch stays dark, the power limit named)
    and under the site's (lit); `TestAFixHoldsAtItsVersion` keeps review
    6's edits.
  - **Cost.** `/why` reads the record per light: 1.7 ms on the busy large
    site (median of five, `BenchmarkWhy`). The frame loop pays for a
    sample's copies only in its frame.

### The phone's first screens and what they say (FX1c)

- **A dimmer that lowers is said, not called fine.** On the light path
  the Dimmers step over lights whose zone dimmer, or the whole house's,
  is under 100% and above 0 keeps `status: "fine"`, takes
  `cause: "lowered"` and says which and to what ("Dimmers: Porch at 40%
  and the whole house at 80%"). It is drawn in a tone that is neither the
  break nor a fault. A dimmer at 0% is still `house_dimmer` or
  `zone_dimmer`, blocking.
- **A zone's line on Dimmers is the server's claim**
  (`house.zones`: `zone`, `on`, `showing`, `not_known`): of the looks
  with lights in the zone, how many are on, how many show there (some
  light lit, measured over the zone's own lights), and how many the
  house cannot say (a look not measured lately, or some of its lights in
  the zone not known). The screen words it (`app/dimmers.ts`, `zoneLine`)
  and never counts from columns. A zone whose strips cannot light says
  so, never "showing".
- **A look's list of places chooses live.** Its ladder and its picture
  send the same `look.change` (place) a row sends, in the visit's group,
  so one undo takes back the visit. On a try-on's list they make the
  try-on's own change, on the screen only.
- **A failure is said once, in the surface the person is using**
  (`app/Failed.tsx`). The phone's screen and each sheet over it are
  surfaces (`FailSurface`). A control's `Failed` line publishes to its
  surface's dock, which is drawn in view, announced (`role="alert"`) and
  stands above what is pinned at the foot (the tab bar's height
  `--tabs-h` and a screen's pinned band's `--pinned-h`, measured as they
  resize: `phone/pinned.ts`). A sheet's own failure is said in the sheet,
  over everything under it. At a desk there is no surface, and the line is
  the announcement where it is.
- **The picture's fit** (`phone/useFitStage.ts`). A phone screen gives its
  picture the height that ends what it promises (`data-fit-end`) above
  the tab bar less what is pinned there, between the picture's floor and
  260. A control the pinned band's edge would cut at its middle is first
  pushed wholly under the band by room above it, where the screen allows
  that (`data-fit-push`: "Choose a look" with looks on, a place's line).
  Otherwise the picture gives up that much more, to the floor. Otherwise
  it takes that much more, to its cap, where what is promised whole
  (`data-fit-keep`) stays so. A part whose words come with a claim holds
  its room (`data-fit-unit`), and the fit reads that room, never the
  words, so a claim arriving changes no height. On a place (`drop`), where
  even the floor would leave what is promised (`data-fit-keep`) short of
  whole above everything pinned (the dock and, while it shows, the
  screen's dock for failures, `cover`), the picture and its key line are
  not drawn: one decision from an anchor where the picture starts
  (`data-fit-anchor`) and from what is promised measured below the
  picture's section, so it is the same whether the picture is drawn or not
  (`data-fit-drop`). The bar's place, the page's
  held end and the witness are T-frame's units (`app/firstScreen.ts`),
  taken whole. The screen marks what a test waits on:
  - `data-fit-asked` and `data-fit` (T-frame's witness: each measure asks a
    fit; `data-fit` is the one the picture has, set after its commit);
  - `data-fit-at` (where the page stood then: a reader takes the fit as
    done only while the page still stands there);
  - `data-fits` (how many times it changed the picture);
  - `data-fit-cut` (what the cut step did).
- **No Undo on a phone** (FX11). The row (`UndoButton.tsx`, `undoRow.ts`)
  and the sheets' edge it set (`ClearRows`, `sheetEdge.ts`) are gone; a
  sheet's failures are its `FailSurface`. Tonight's take-off sends the
  keyboard to the next card's control, or with none left to the line
  that says the house is dark (`keepFocus`, `[data-house-dark]`). A
  phone-sized window has no Undo keys (`useStepKeys` runs only in the
  desktop shell).
- **Nothing moves under a held press** (`app/pressHold.ts`, a view in
  `tools/pointers.ts`). While a pointer is down, the parts whose arrival
  would change a height read their value through `useHeld` (Tonight's
  looks and its line under the house, a place's looks and its
  claim, a failure's dock and line), and `useFitStage` does not measure.
  The release is posted as a task of its own at the lift (a
  `MessageChannel` message: no delay, no clock), so every event of that
  lift, its click included, is dispatched first: the press is delivered
  to the control it began on before anything moves.

### Calibration as a walk (slice E6)

The session (`calibrate.Manager`, one per Glowstack, from `calibrate.For`)
is shared by the old API (`/api/v1/calibration`, so `glowctl cal`) and
the UI API's `cal.*` commands. The screens' wording is not the engine's;
the state carries what a screen needs to say it (`calibrate.State`).

- **E6.1. Its light is outside the dimmers.** A layer of an internal
  effect owned by `calibration` is `render.Layer.Ungated`: where it covers
  a light, the compositor's gain there is 1, not the whole-house dimmer
  times the zones'. Only the power limit, after the compositor, still
  scales it. The ruler, a gap's two lights, the flash and the photo
  blocks show with every dimmer at 0%. Calibration writes no dimmer, so it
  restores none: when its layers come off, the strip shows what its looks
  and the dimmers give then. No code path sends a power command
  (`TestCalibrationIsIdleUntilStartedAndLightsOnlyItsStrip` watches the
  fakes).
- **E6.2. Idle or lighting, and a lease.** `Aim` holds a target and
  lights nothing; `Start` is the one call that turns the lights on for it
  (the old API's `start`, `target` and `next` still light at once, as
  glowctl expects). `Aim` with `if_idle` leaves a session that is lighting
  alone, so a screen that joins never picks a new target. Every call that
  succeeds is a touch; ten minutes after the last (`calibrate.Lease`) the
  tick takes it back to idle, keeping the target; `stops_at` and
  `stops_in` say when. `Stop` (the X) is the same at once.
- **E6.3. The walk.** The corners not yet measured on strips that can
  light (not `not_wired`, fed by a real controller) and the gaps still at
  the config's figure, ordered as a nearest-neighbor tour from the
  config's first point and shortened by 2-opt with that start fixed, so
  it is never longer than the nearest-neighbor tour
  (`TestTheWalkIsNoLongerThanNearestNeighbor`). Each step has the way to
  the next (meters, and dx, dy, dz in the site's meters). A step skipped
  once comes round after the rest; twice, or on a strip "left for now",
  it is in `left`. The ruler's two sides name the nearest named place
  along the strip that way, else the strip's end node (3.7's absent
  landmarks).
- **E6.4. Bounds with reasons; light numbers.** A corner stops one light
  short of the measured corner either side, keeping a light for each
  estimated corner between (`Cursor.Lo`, `Hi`: the light, what sets it,
  the corner's number and a sentence). The far end ("strip ends early")
  goes from past the last measured corner (with room for the estimated
  ones after it) up to the config's last light, never into the next
  strip. The old API's end keeps its reach over the whole controller,
  which glowctl uses to extend a run, but only for the old API's own
  calls: every call re-bounds the target for its caller, so a screen that
  takes over a session the old API started is held to the config's last
  light at once, and the mark is drawn past the strip only for the old
  API (the effect's `beyond`). The old API's whole-controller targets (a
  dead range, the band view) are refused to screens (`not_here`). Lights
  are numbered for the screens from 1 where the strip's data comes in
  (the lowest light the config gives it, in data order); stored indices do not
  change, and `Cursor.Light` and `Index` carry both.
- **E6.5. Measure all again is a held transaction.** `Pass` walks a
  strip's corners in the order of their lights. Inside it a corner is
  bounded by the strip's ends and the corners already held in the pass,
  with room kept for those still to come, so no corner can leave the next
  without a legal light. A confirm inside it is held (lit blue, no flash,
  `done.saved` false); `Back` takes back the newest held one. After the
  last corner every held one is saved at once, checked first, as one
  step that Undo takes back whole. A skipped corner keeps its old light
  only if it still lies between its new neighbors, else the pass names
  it and saves nothing until it is measured. The X and "the whole strip
  is dark" drop the pass; the lease keeps it, unsaved, and `Start` goes
  on with it. Another strip, this strip's end, and "use the config's
  again" on it are refused (`pass_pending`) while it is open; a light
  recorded as out is its own step, saved at once, since it moves no
  corner. `TestMeasureAllAgain` checks the file, the held corners, the
  target, the lights and Undo after each transition.
- **E6.6. Steps are the session's.** Every confirm, answer and skip is a
  step of the session, shared by every screen, at most 20. A step that
  saved keeps the measurements it changed, before and after; `Undo`
  writes the before back (checked like any write) and returns the session
  to where it was. A measurement changed since by another hand answers
  `needs_confirm`. Saved steps and their undoing are history entries
  (`journal.Calibrate`, the `calibration` topic). A screen's own `undo`
  does not take calibration steps; `cal.undo` does, whoever made them.
- **E6.7. Gaps by their real ends.** A gap's two points are the nodes the
  config names, each resolved to its strip and light: a strip's end
  (measured at the outer edge of its end light's cell, as the layout
  places a run's end) or a corner inside a strip (at its light's center).
  The engine stores the length between those points, so a length measured
  as the screen says needs no conversion. `between: "lights"` (centers of
  the two lit lights) is converted only where it can be: when each lit
  light is its point, or lies on the line through the two points beyond
  its own (within 2% sideways), the light's real distance from its point
  (`correction`, from the positions) is taken off. Otherwise `gap.lights`
  is false and the command is refused (`measure_points`) with what to
  measure instead; a side-on or inside-a-strip gap is never converted by
  assuming the lights are in line. An end light recorded as out lights
  the nearest that works, `in` lights in, and the same rule applies. A measured gap stays in `gaps` and
  can be measured again; `cal.restore` puts the config's figure back.
- **E6.8. Wall photo mode** lights each strip in scope (the strip, a zone,
  or Everything; only strips that can light) in blocks of 100 counted
  from its own light 1, at a brightness of full (40% to begin with),
  over the looks. Turning it off returns the session to what it was
  lighting. The flash after a save (O8) is the five lights around the
  saved one, white, for 0.4 s. After a save on the walk the walk is read
  again before the next point is chosen, so the ruler moves on; after the
  last point the session lights nothing and goes idle.
- **E6.9. A refused or late call changes nothing.** `cal.*` commands go
  through F5a's one command transaction; the session checks the deadline
  just before its first change and again just before it writes. Any call
  that is refused, at any point, puts the whole session back as it was
  (`Op.do` saves and restores it), so neither the session nor the lights
  move (`TestARefusedOrLateCallChangesNothing`,
  `TestALateCalibrationCommandChangesNothing`).
- **E6.10. Practice writes nothing.** In practice mode every write is
  refused (`practice`): a light out, the config's figure again, Undo of a
  saved step. A confirm and a pass walk on and say "practice, not saved"
  (`TestPracticeWritesNothing` compares the file byte for byte across
  every command).
- **E6.11. A calibration lights only its own target, at every moment.**
  Past its target the effect draws nothing (transparent, not black), so
  every other light keeps what the house's looks give: an end's ruler on
  its controller covers only the strip's configured span.
  `TestACalibrationLightsOnlyItsTarget` walks a whole session from each
  state the old API can leave (an end past its strip, a band view or dead
  range stopped, timed out or still lighting, a corner taken over), with
  the old API beside it, and checks every light of the fakes after every
  step; after a stop or the lease, no light may differ from the looks.
- **E6.12. Only a change of the calibration's state renews the lease.**
  Every call runs through `Op.run`: the deadline is checked before the
  first change, at the write, and, when nothing was written, once more at
  the end, so a call that returns early is refused when late. Then the
  session's state (`fingerprint`: lighting, target and cursors, side,
  origin, a pass and what it holds, wall photo mode, a flash showing, the
  walk's skips, the steps) is compared with what it was before the call.
  A call that wrote nothing and changed none of it, whatever it was, puts
  the session back, its sentence included, and is not a touch; there is
  no list of exempt commands. The comparison is of what the call itself
  wrote: the state before is read after the session has caught up with
  what happened before the call (a reload by another writer), and
  neither reading looks at the clock (the flash is compared as it was
  set), so what time alone changes, a flash ending or the lease running
  out, is the tick's and never a call's. The call reports the result
  (`State.Changed`), and that is what the UI API records. What a refusal
  or a no-op goes back to is read at the same point, after the catch-up,
  with the config generation the plan was resolved against, so neither
  ever undoes a reload it did not make. "Keep going" (`cal.keep`) is the one call
  that renews without a change. The lease is renewed there and nowhere
  else (`TestOnlyAChangeOfStateRenewsTheLease`,
  `TestACommandThatChangesNothingKeepsNothingLit`).
- **E6.13. A screen only ever holds a target a screen may have.** The old
  API's band view and dead range light a whole controller; a screen's
  call on one, stopped, timed out or lighting, is refused (`not_here`)
  unless it replaces it (aim, start elsewhere, a pass) or stops it. A
  screen's stop ends it, a screen's start never resumes it, and a
  screen's undo never brings one back
  (`TestAScreenNeverResumesTheOldAPIsControllerTargets`). A restart keeps
  no session, so nothing is resumed after one.

### Health (slice E5)

The `health` topic, built in `internal/uiapi/health.go`: what needs the
owner, each controller's state, frames, power against the limits and the
strips by condition. `docs/design.md`, "Health in the interface", has the
states.

- **E5.1. Only a screen that asks gets it.** `health` is in
  `knownTopics`, beside calibration's, but not in `watchable`, the set a
  new socket watches until its `watch` says otherwise, so a screen that
  never names it is never sent it; the client's `ALL_TOPICS` stays the default set and its test (every
  field of `Topics`) stays true, because the type is
  `WorkshopTopics`, beside `Topics` in a state message. It changes about
  once a second (frame rates), so a command's reply now carries the `v` of
  the update that published its own effect (`hub.update` returns it):
  otherwise a health-only version a screen never receives could be what
  it waits for.
- **E5.2. Nothing new reaches a controller.** Health reads the
  controllers' existing read-only checks (`output/health`, through the
  sink's `HealthReporter`), the DDP counters, the ticker and the power
  stage. It starts no check, so a controller is checked as often as
  before (every minute) and a stopped one reads as not answering within
  that. A controller `--output` leaves out is not checked at all.
- **E5.3. The rule, and a controller not checked.** Not answering and no
  working strip, or marked: powered off (`why`). Not answering with a
  working strip: not answering. Answering: lighting while Glowstack sends
  at least one of its lights lit (`lit` > 0, W5b.4), else idle. A controller not checked yet, or never (left
  out by `--output`), reads by what Glowstack sends it, with `answers:
  null` and the note `not_sent` where nothing is sent; it is never an
  alert, so a start or `--output` makes no false card.
- **E5.4. Never dark.** Not answering sets `light_unknown`, drops the
  current figures and gives `last`: power and frames taken in the second
  after the last check that answered, with that check's time (between
  checks Glowstack does not know a controller still answers, WP12
  review 1, S1). `since` is when the state began, or,
  for not answering, when it last answered. A test runs a fake whose
  checks fail while its frames still arrive, and a stopped fake: both are
  not answering, and nothing in the topic says dark.
- **E5.5. The mark.** `controller.mark_off {controller, off}` keeps the
  mark in the places overlay (`expected_off` in `places.yaml`), so
  everything a command keeps is one file, written once at the commit as
  E7.2 says, and records a `mark_off` change; no reload. Its undo is by
  marks, as places' are (E7.7). It is offered (`can_mark`) on a controller that is
  not answering and on one that carries it, and refused elsewhere
  (`not_offered`). One undo step. A marked controller that answers keeps
  its state with the note `expected_off`.
- **E5.6. Needs.** Not answering, then a supply at its limit (the power
  stage's need below 0.995 on a controller with a limit), then lights
  calibration recorded as out (anchors.yaml's `dead`; lights the config
  files list as dead are known and not a card), then a controller's slow
  sends over the window (`late_frames`, W5b.4), then settings a check
  found wrong. Each names the tile whose detail it opens.
- **E5.7. Rates.** The health topic is read in the hub's once-a-second
  reread only while a socket watches it (`hub.healthWatchers`), and at
  once when one starts to, so its figures never raise the version the
  screens that don't watch it share. Once a second the hub calls `health.sample`, which
  takes frames sent per controller over the second, each controller's
  slow sends and frames sent and the house's overruns, frames drawn and
  rate by the minute (the window, W5b.4), and each answering controller's
  figures as its last good ones. Rates are whole frames,
  currents to 10 mA, so the topic is published only when a figure a
  person reads changes.

### The Workshop: Health and Wiring (WP15: W1, W4, W2a, W2b)

The owner's tools, on the phone (a tab) and at a desk (pages beside the
Workshop's side list). `ui/src/workshop/`: `health.ts` and
`views/wiring.ts` are pure (their words, figures and orders, each with a
node test); the screens draw them.

- **WP15.1. Health is watched only while shown.** `api/topics.ts` keeps who
  wants a Workshop topic; while any screen does, the socket's watch is the
  default topics and it, and when the last lets go the store drops it
  (`store.drop`), so a later visit never shows old figures as now. The
  server rereads health only for watchers (E5.7), so a phone on Tonight
  costs nothing.
- **WP15.2. Never dark.** The words come from `health.ts`, whose test
  reads every line a stopped controller gets and fails on "dark".
- **WP15.3. The one command is a note.** "Expected to be off" sends
  `controller.mark_off` (E5.5) as a completed press (listed in
  `tools/senders.ts`); it switches nothing and reaches no controller.
  "Hide owner tools on this phone" is this device's own setting.
- **WP15.4. The tab follows the device.** `app/device.ts`'s `tabsFor`;
  settings are read at first use, so `?tools=` kept from the address by
  `keepTools` holds on the load that carries it (it did not before).
- **WP15.5. The renderer's view mode** (`house.setInk`, `house.setSide`,
  added; nothing changed): in view mode frames are ignored and every light
  is painted its strip's ink (`frame.ts`, `inkColors`); a not-wired strip's
  dashes take its ink. `HouseStage` with `show="view"` asks the feed for
  no frames, takes an `overlay` placed by `project()` on every camera
  event, a `legend` in place of the strip states' key, and gives
  `position(pixel)` to the screen. The back of the house is the site's
  camera turned half round its target (`camera.ts`, `behind`).
- **WP15.6. Controllers' colors and numbers.** Tokens `--wire-1` to
  `--wire-10`, pairwise at least 8 apart in OKLab ×100 in four kinds of
  vision (`views/colors.test.ts` recomputes it from `tokens.css`). A
  controller's number is its place among the config's real controllers.
- **WP15.7. What feeds a strip.** The site document's controllers carry
  `outputs` (WLED's number, start and count, in the controller's own
  indices), additive. A strip's data comes in at its lowest controller
  index, its `first` global id.
- **WP15.8. The house in a view has its own row of the key table**
  (`studio/keys.ts`, `view`): arrows walk the strips, the strip the
  keyboard is on counts as pointed at, Enter keeps it and never widens,
  Escape lets go and then ends the walk, Ctrl and an arrow turn the
  picture, and no key changes anything (Ctrl Z, Ctrl K and Space are the
  page's own). `workshop/views/useViewKeys.ts` is the view page's
  dispatcher over that row.
- **WP15.9. Who is pointing** (T-main). Every pointer pointing now is
  kept: each house picture (its side), and each strip's name in a list
  twice (the pointer over it, the keyboard on it). The card shows the
  strip of the one that began pointing last; one that stops takes away
  only itself, and the card shows the newest of those left (review 1,
  M2: a hover's end let go of a name that still had the keyboard); a
  name that goes takes its own away (`views/pointing.ts`). A stop must
  take away only itself because the browser tells the pointer going
  straight from a picture onto a name in that order: React makes the
  name's enter from the picture's `pointerout`, and the picture's own
  `pointerleave`, which says it points at nothing, comes after. Taken
  whole, it let go of the name the pointer rested on, and no card showed
  (met when the list was scrolled under a pointer resting on the picture).

### The Workshop: the other five views and Travel paths (WP16: W5a, W5b, W6b)

Travel, Stretch, Measured, Places and Power beside Wiring, the phone's list
form for all six, and the Travel paths page. `ui/src/workshop/views/`
(`path.ts`, `measured.ts`, `places.ts`, `power.ts`, `list.ts`) and
`ui/src/workshop/paths/paths.ts` are pure, each with a node table; the
pages draw them.

- **W5a.1. A path's figures are the engine's.** `GET /views/travel` (and
  `/views/stretch`, the same document; `internal/uiapi/views.go`) reads
  the solved mapping's distance and stretch at each light, for a saved
  travel (`?path=`) or a definition not saved (`?def=`, the moved path),
  and says how a view draws them: the scale's ends by how the path
  travels, a distance within one lap on a path that laps (a closed route,
  around the house), a distance past an open route's end at the lightest
  color, the engine's own unreached strips as hairlines whatever they
  carry, each strip's straight parts cut where the distance turns or a lap
  starts over with an arrow where the distance changes by a tenth of the
  part's length or more, each strip's ranges (two across a lap's start),
  ties to the earliest light in the house's order. Levels and stretch steps
  are one byte a light, base64. Read-only; `TestThePathViewsRules` and
  `TestTheTravelViewOnTheLargeSite`.
- **W5a.2. One page and one screen for all six views.** The desk's
  `DeskViews.tsx` and the phone's `PhoneViews.tsx` are not keyed by the
  view or the address, so a chip keeps the pictures and their cameras.
  They send nothing; what the address names (the strip, the controller,
  the path) is what they show, and a chip's link carries the chosen strip
  and path. Views opens on the view last used on the device
  (`views/remember.ts`, localStorage).
- **W5a.3. A view's answer light by light.** `house.setLightInk(rgb)` and
  `house.distance(points)` are added to the renderer (nothing changed):
  in view mode the lights take 3 bytes each over the strips' inks, 0 for
  no answer; a place's name goes on the house whose camera is nearer it.
- **W5b.1. Power's top** is the largest, over every output with figures,
  of the least of its own limit, its controller's limit and its draw with
  every light fully on (`OutputDraw.full_ma`, from the config). The
  config's stand-ins are not in the health topic and count for nothing; a
  controller whose config gives no current for a light has no figures.
- **W5b.2. What the engine adds for Health and Power.** The output stage
  estimates each strip's current by the same estimate as its output's,
  summed over its own lights after the limit, with their idle current
  (`PowerReport.Strips`; +49 µs a frame on 25,000 lights, no allocation,
  `BenchmarkPipeline` medians of five), said as an estimate. The DDP
  sender counts each controller's slow sends (`Stats.Late`, W5b.4); the
  health topic carries both.
- **W5b.3. A controller's last figures are kept at every round of checks**
  (T-power). The health topic's last figures for a controller that stops
  answering (Power's "then") are those of its last check that answered,
  kept by the once-a-second sample and at the end of every round of
  checks (`output.RoundWatcher`), before that round's asks are answered;
  a controller found down by the check after one that answered, with no
  sample between, still has them. Only a newer answered check replaces what is
  kept, and every reading is taken under the model's lock. A watcher
  registered during a round is told at that round's end, and one
  registered between rounds is told at once of the last finished round
  while no round's checks run, so the UI's registration, which starts
  beside the monitor, misses no answered round (T-power review 1).
- **W5b.4. What Health says of lighting and frames, and from what**
  (FX3a, WS1 and WS2; review 1). The health topic's fields:
  - `lit` (a controller): how many of its working strips Glowstack sends
    a light lit now, after the dimmers and the power limit. It is read as
    a strip's card reads its lights (`claim.Window.LitAt`, the rule of
    `Measured` over a `StripRecord`): lit when some sample of the window
    drawn at the house's version now sent it lit, so a look that flashes
    is lit on the controller as on the card. It is null, not known, when
    no sample was drawn at the version now (a change before its first
    sample) or when sampling has stopped (the newest sample unchanged
    for `litStale`, ten of the hub's asks for one, 5 s). The strip's card
    is not known then too, an open one included: while sampling has
    stopped the power topic's `measured` ends `/not-lately` (the hub
    marks it at the change, `samplingChanged`), and a screen with a claim
    open asks for it again; the claim's reason is `NotLately` ("it hasn't
    been measured lately"). Every surface says it in one phrase, "Answering;
    what it is sent hasn't been measured lately": a controller's line, the
    Controllers tile (counted apart from the idle ones) and the key's idle
    entry, with no fifth shape. A controller is lighting only with
    `lit` > 0. A test server stops sampling with SIGUSR2 under `--loopback`
    (the harness's `toggleSampling`), changing nothing sent or on the
    house (FX3a review 2, M4).
  - `late`, `late_hour` and `sent_hour` (a controller's frames): its
    slow sends since the start and over the window, and the frames sent
    to it over the window. A slow send is a frame whose send took longer
    than the controller's frame period (its `max_fps` gap, or with no cap
    the time between the two frames it was last given), timed from the
    send's start in the sender's own goroutine. Counting adds no wait and
    changes no frame sent. It does not see a frame waiting for the
    sender, a frame the house drew late, UDP delivery, or a receiver slow
    to show what it gets; the screens say so, and never read none as no
    stutter. A frame that merely arrives while another is going out is
    not counted (WP16's counter counted those: a tenth to two fifths of
    every frame on a healthy system).
  - `late`, `late_hour`, `drawn_hour` (the house's frames) and each
    minute's `drawn`: the times the frame loop's drawing ran over its
    frame time (`clock.Ticker.Late`: one long overrun is one, however
    many frame times it lost), and the frames drawn. It has no rule, so
    the screens give it no verdict; it is never a total of the
    controllers' slow sends.
  - `named` (a ladder rung): a named place gives the rung its name, by
    the place's id (a strip's own rung is the run's place); a one-strip
    place named as its strip is told from that rung by this, never by
    its name. The strip's card and Health's grouped lists read one rule
    of it (`placeRung`).
  - The window is the last 60 whole minutes and the minute under way
    (`windowStart`). Every hour's figure is counted by the minute, each
    minute with its start, part and whole aged together: a minute leaves
    the window by its start, however long since the last sample, and
    counts across a gap go to the minute before it.
  - The fifth need, `late_frames` (tile `frames`): a controller's slow
    sends over the window are more than `DefaultLateNeed` (2%) of the
    frames sent to it, once `DefaultLateNeedMin` (200, about ten seconds
    at 20 a second) are sent. The threshold is a provisional budget, not
    one measured against what a person sees: on a healthy system the
    sender counts none (measured on the fictional site at 30 and 40 a
    second, 1,200 to 4,680 lights), so 2% is a controller persistently
    fed slower than its period. It is the hour's history, not a reading
    of now: about 72 seconds of every send slow is needed to pass it in
    a full window, and a recovered controller keeps its card until the
    burst's minutes leave the window. The card says so.
- **W6b.1. A moved path is this screen's draft on the server.**
  `travel.draft {travel, def}` (private, through the page's one sender,
  `paths/usePathSender.ts`, under the path's subject) sets it whole; the
  first change makes it with the saved version it moved from; nothing
  opens or closes one. `travel.discard`, and a `travel.save`, `.delete` or
  `.restore` that names it (`ends`), end it, held by the ending lock;
  each records the travel's mark, and a move pressed before the mark makes
  nothing (decision 28's marks; `TestATravelsDraft`). It changes no file,
  no look and no light, and is not on Undo. The mine topic lists the
  screen's drafts (`Mine.paths`).
- **W6b.3. A path deleted elsewhere keeps this screen's move** (review 1,
  M4; review 2, R2-M1). The page shows it gone under its own address, with
  no handle; the draft, named, is listed and offered to Save as a new path
  or Discard. A move still on its way when the path went is counted by its
  path outside the components that send it (`paths/moves.ts`): Save as a
  new path waits for every answer, and a move refused or not confirmed is
  said, with only the last accepted move kept. A screen holds at most 32
  moved paths: a new one past that is refused `too_many`, and none is
  dropped.
- **W6b.4. What is said of a path that is not saved: the server's, now**
  (FX5a, WR6; reviews 2 and 3, as decisions 29 to 34 for a press's echo:
  the server says whose it is, and the client never compares or
  remembers). The mine topic's `undo_of` is set only when this screen's
  Undo would bring back one deleted saved path: `{kind: "travel", id,
  name}`, the name exactly as it was (the delete's own undo item says it);
  otherwise null (read-only; the old interface does not read the mine
  topic). `paths/deleted.ts` is pure: `goneSays(id, offer, asked)` says
  "You deleted …" exactly while the offer is that path; that this screen
  asked, while a `travel.delete` of it from this screen is unanswered;
  else only that no saved path is at the address. `deletedNotice` is the
  line over a neighbor's panel or the empty list while the offer is a
  path not in the list. `paths/deleting.ts` is the sender's fact: each
  delete is its own request from its sending until its command settles,
  and a completion settles only its own; a refusal is one attempt's, kept
  only while that attempt is the newest for its path, the path has not
  been saved again since and the list lacks it, and retired by the path
  seen saved or its next delete. `afterDelete` moves the page after a done
  answer only while it is still at that path's address and the offer is
  still that path, read once the screen is current (`whenCurrent`, ended
  when the page leaves the address and bounded at `CONFIRM_MS`; at either
  the page stays), to a neighbor chosen from the list then. A refusal is
  said by the page, not by a panel that may be gone. The delete ends this
  screen's unsaved move of the path (`ends`), as before.
- **W6b.5. The Workshop's shell at a desk** (FX5a, WR4, WR16): one side
  column, 248 px, on every Workshop page (`workshop/Desk.module.css`), so
  nothing moves sideways between pages; it is sticky at the frame's top
  and never taller than the room under the top bar. On Views the strip's
  card is in it: its lines (`data-card-body`) scroll, its foot
  (`data-card-foot`, "Calibrate it") does not.
- **W6b.6. Finding a strip on the phone's views** (FX5a, WR12):
  `views/find.ts` matches every word typed against each strip's name as
  the cards number it, in the house's order, the first six;
  `FindStrip.tsx` is the field (one Tab stop; ArrowDown to the matches,
  Enter the first, Escape back), and a choice opens the strip's row as a
  tap on the house does. It sends nothing.
- **W6b.2. What Travel paths lists:** the travels that are paths. The
  built-in each strip by itself, wiring order and plan are not paths and
  are not listed.

### Calibrate on the phone and at a desk (WP17: W3a, W3b, W8)

The one tool that lights the house on purpose. `ui/src/workshop/calibrate/`:
`cal.ts` is pure (every sentence and figure the screens show, tested as a
table in `cal.test.ts`), `acts.ts` is every press and what it sends,
`Parts.tsx` the parts both shells share, `Calibrate.tsx` the phone's task
screen, its two sheets (Can't see it, the menu) and progress by strip,
`DeskCalibrate.tsx` the desk's page. Routes: `workshop/calibrate` (with
`?strip=&corner=|end=1|gap=from~to&from=`, an address that aims the start
button and sends nothing), `workshop/calibrate/strips`,
`workshop/calibrate/problem`, `workshop/calibrate/menu`.

- **WP17.1. Every way in is idle; Start is the one press that lights.**
  Opening any Calibrate route, a link (the Workshop's row, a strip card's
  "Calibrate it"), a reload, a second screen or the desk beside the phone
  sends no command. The start screen's warm button, "Start · lights the
  real house" (or "Start at {strip}, corner {n} · …"), sends `cal.start`
  naming the point it shows and that it showed the session idle.
- **WP17.2. How the light ends** (the orchestrator's correction of the
  launch, after review 1; the design's "It stops by itself" and "How the
  walk ends"; the walk's end added in FX5b). Three recorded endings: the
  X, or Stop calibrating at a desk (and the old API's End), at once; ten
  minutes after the last touch on any screen of the session, by the
  server's clock (in the last minute the screens say "Calibrate stops in N
  s" with Keep going); and the walk's end, when a step on the walk leaves
  nothing on it to light. All three go through one path
  (`Manager.lightEnds`): a `stopped` is recorded, the light's generation
  (`litGen`) moves, and the change is listed as touching `cal:light` (the
  walk's end with `cal:session`, by the screen whose step ended it). A
  server restart ends the light too, but as a new start: the overlays are
  not persisted, and the new process has no `stopped`, so its start screen
  is a first arrival's. A closed
  tab, a reload or a lost link ends nothing: the session goes on, and the
  next screen to arrive finds it lighting and says so in its warm line.
  Ending the light never waits on a disk or on another call (WP17.9).
- **WP17.3. A press names what its screen showed** (decision 19). Every
  `cal.*` command takes `expect` (`calibrate.Expect`): the point (as
  `point`, the screen's subject id, read by `calibrate.PointOf`, or as
  `target`), the light the mark was on (a confirm), the step Undo showed
  (`undo_step`, a step's id), idle (Start) or lighting (a list tap), the
  wall photo scope (its brightness). When it no longer holds, the press is
  refused `changed` and does nothing. So two screens pressing at once are
  ordered by the server, each sees the other's step in the topic, and a
  corner is never confirmed twice nor a mark saved where nobody saw it.
- **WP17.4. One point per instance** (decision 31). The walk's controls sit
  under `<Subject kind="cal" id={pointKey(target, origin)}>`: when the walk
  moves on (here or from another screen), the pad's held press and its
  queued moves end with the old instance. What follows an answer (a sheet
  closing on it) still happens when the answer moved the walk on.
- **WP17.5. The pad is a gesture through the one sender** (decision 27):
  each tick of the four buttons (and, at a desk, each arrow on the picture)
  is a completed step, `cal.set {light}` (absolute, so the newest wins),
  sent by `useLive` under the point's subject. "It's on the corner" waits
  while a move is unanswered and names the light shown.
- **WP17.6. anchors.yaml is a kept file** (decisions 16, 25; K1's carried
  item). `app.Held.KeepAnchors` loads and solves the config with the new
  file in place (a file that would not load is never written), replaces
  the file only if it is still the bytes the published config was read
  from (`config.AnchorsRead`), asks the deadline just before the rename,
  then publishes the prepared config. The session's lock (`Manager.mu`) is
  let go for this disk work; calls are serialized by `Manager.calls`, so
  the tick (lease, flash, layers), a screen's read and the frame loop never
  wait on a save; a read meanwhile sees the session as before the call,
  with `writing` set. The calibration's own scratch-folder check (and its
  read of `presets.saved.yaml` outside the gate) is gone.
- **WP17.7. Keys at a desk** come from the key table's `calibrate` row
  (`studio/keys.ts`): on Calibrate's picture, while it lights, the arrows
  move the mark one light; Ctrl and an arrow turn the picture; every other
  key is the focused control's (Enter and Space press the button focused;
  Escape changes nothing; Ctrl Z is the screen's own Undo, never the
  session's). A held arrow repeats on the point it went down on only.
- **WP17.8. Sizes.** Every button on the phone's Calibrate screens is at
  least `--hit-cal` (56 px), at every text size; the sheets' down arrow too
  (`Sheet big`). The pad's numerals are the second named type exception
  (`--type-pad-*`, 34 and 20 px). The locator takes only the room the rest
  leaves, from 260 px down to 104; at large text the main button holds to
  the window's foot.

- **WP17.9. Ending the light never waits on a disk** (review 1, M3). Stop,
  the old API's End and the lease's expiry take only the session's memory
  lock (`mu`), never the call lock a save holds, and raise a lighting
  generation (`litGen`). A call whose save was on the disk when it moved
  keeps a saved measurement but ends as the stop left the session: on
  success it is idle (no ruler, no flash), on a refusal it goes back to the
  stopped session, never to the lit one it began on.
- **WP17.11. How a lighting ended, and what it kept** (FX5b). While idle,
  the calibration topic's `stopped` says how the light last ended: `at`,
  `by`, `lease` (the ten minutes) or `walk` (the walk's end), and three
  counts. `saved` is the measurements that lighting made that the session
  still holds, worked out from its steps whenever it is read: a step undone
  (before or after the stop) is not in it; a skip or an answer that records
  nothing is not either; a measurement confirmed as it was (a corner, a gap
  or a pass confirmed unchanged) is, being held. `made` is the steps that
  saved something, `undone` how many of them were undone. A step belongs
  to the lighting its call was accepted in, whenever its write finishes
  (each lighting has its own id). `done` gains `strip` (the step's strip)
  and `lit` (made during the lighting on now): only such a step is drawn
  live; any other is the quiet "Earlier, at …" row, naming its strip.
- **WP17.12. When a corner's screen is too tall** (FX5b, WR2; the design's
  room rule). The locator gives way first, to 104 px; then the second
  sentence of where to stand; then "Back to the list" (the list is the
  count's menu's first row). The line that says which light the mark is
  on is never dropped. At large text the page scrolls as a whole.
- **WP17.10. The session's revision** (review 1, M4). `State.Rev` goes up
  with every call that changes what a screen shows (but Keep going), with
  the light ending and with a reload. Every press that changes a
  measurement or the walk names the rev its screen showed (`expect.rev`):
  confirm (with the light), That's the gap, Skip and No change, That light
  is out or works, The whole strip is dark, the config's figure again, Back,
  Measure all again. Two screens pressing on the same view, the second is
  refused `changed` with no write, no step and no flash, whether the target
  stayed the same (a corner from progress, a gap) or came back. The others:
  Start names the point and that the screen showed it idle; Strip ends
  early and a list tap while lit name the point and that it lit; the pad
  names the point; Undo the step; a photo scope that it lit, its brightness
  the scope; Stop, Keep going and Turn the blocks off name nothing, since
  each means "now, whatever is shown" and does nothing when there is
  nothing to stop, renew or turn off.

What each command lights, and what puts the house back:

| Command | Press | Lights | Back as before |
|---|---|---|---|
| `cal.start` | the warm Start | the ruler on the point's strip (outside the dimmers) | Stop, the lease, a restart |
| `cal.set` | the pad, the arrows at a desk | moves the ruler's mark | as above |
| `cal.confirm` | It's on the corner / It's the last light / That's the gap | a 0.4 s flash at the saved light, then the next point's ruler | as above |
| `cal.skip`, `cal.dark` | Skip, Something is in the way, No change, The whole strip is dark | the next point's ruler (or none) | as above |
| `cal.out` | That light is out / works after all | nothing new (the mark becomes a dark spot) | as above |
| `cal.aim` | Strip ends early; a list tap while lit | moves the ruler (only while lit) | as above |
| `cal.restore`, `cal.undo`, `cal.back`, `cal.pass` | the config's figure again; Undo; Back; Measure all again | nothing new | as above |
| `cal.photo` | Wall photo mode, its scope, its brightness | blocks of 100 on the strip, zone or Everything | Turn the blocks off, Stop, the lease, a restart |
| `cal.stop`, `cal.keep` | the X / Stop calibrating; Keep going | nothing | Stop is the putting back |

### The Workshop: Places and Schedule (WP18: W6a, W7)

Two desk pages (lazy, beside the Workshop's side list); on the phone the
Workshop lists them under "At a desk" and their addresses are a desk job
that leads back to the Workshop. `ui/src/workshop/places.ts` and
`schedule.ts` are pure (the tree, the menus, the name and group rules, the
day's axis, bars and lanes, the statuses, the marks, the draft Save
sends), each with a node test; `DeskPlaces.tsx`, `PlaceTree.tsx`,
`DeskSchedule.tsx` and `TimedPanel.tsx` draw them.

- **WP18.1. Places' tree is the site document's.** Everything, the
  groups (made here, or a config place that is several columns), each zone
  with its columns in the stack's order and then its places that are no
  column (a whole-strip place another division took, then a part of a
  strip), each marked so, and the places across zones. Which strips make a
  place is the config's: no control for it is drawn, enabled or disabled,
  and the foot says so. The order line is true of the rows shown
  (`footLines`).
- **WP18.2. A row moves in the list it is shown in.** Each list (the
  groups, the zones, a zone's columns, a zone's other places, the places
  across the same zones) is a run of the server's own sibling list
  (`siblingIDs`), so `place.move {place, before}` naming the row shown
  above or below is a move the server makes and the page then shows. The
  grip's drag is a press (decision 29) whose setting goes only on release,
  through the row's own sender (`useMoveSender`, under the row's
  subject); Move up and Move down are its completed changes. The lists are
  inside `WholeList`: another hand's reorder while a drag or a field is
  live ends it and draws the list from the server, sending nothing.
- **WP18.2a. The reorder is offered again since K2d, behind the site
  document's fence** (WP18c; review 1, M4; decision 34). Off from review 1
  until K2d gave `WholeList` the server's word of who changed a list; now
  `REORDER` is on. The tree is drawn from the site document, fetched after
  the server's notice, so for a moment after another hand's write of an
  order shown here the tree still shows the old one. `DeskPlaces` notes
  such a notice (`foreign` over `treeThings`) with the generation shown;
  while the server is past it and no newer document is drawn
  (`fencedWhile`), the grips are off and Move up / Move down are disabled
  with the reason (`FENCED`). In the render that draws the newer document
  the fence lifts and every list remounts (`RowList` keyed by the
  epoch), so nothing pressed on the old tree lives on and the landing
  line goes with it. Drafts (a rename, other names) and the rename's
  keyboard are the page's, so they outlive it. The server's `expect`
  still refuses a move that names a stale order.
  - The groups' list watches each group's existence and every property
    of it (`group:<id>` and `group:<id>/*`): a change of a group's places
    is listed as `group:<id>/places` and a rename as `group:<id>/name`,
    neither as the bare existence (WP18c review 1, M2).
    `internal/uiapi/wp18c_test.go` keeps what the real group commands
    list in `ui/src/workshop/testdata/group-touches.json`, which
    `places.test.ts` reads.
  - The fence holds while the server is past the document shown,
    whichever document is drawn meanwhile, so an older request's answer
    lifts nothing. Places reads the document with `useSiteLoad`, which
    says a failed request and offers Read them again, a new request
    replacing the one that failed or never answered (review 1, M3).
  - The epoch keys the rows inside `WholeList`, not `WholeList`, so its
    focus memory lives on, and the tree keeps its own (`useTreeFocus`):
    a control removed by a remount gets the keyboard back on the same
    control of the same row or group editor, caret included; focus
    outside the tree is never taken (review 1, M4).
  - Move up and Move down from the keys go by the kit's own path for a
    `Menu`'s line (K2f: the line acts on its key's own down, bound to the
    line and the action the key went down on); WP18c's change to the
    guard was withdrawn for it (review 1, M1).
- **WP18.3. Names and groups are checked before Save** by the server's
  own rules (`nameProblem`, `groupProblem`), and Save is disabled with the
  reason; the server still decides. A rename open while another screen
  renames the place says so and Save writes this one.
- **WP18.4. The Schedule's last row is the record.** The history keeps a
  change's looks' names (`journal.Entry.Looks`) and a dimmer's level
  (`Level`), additive; `ScheduleNight.Automation` is what the
  home-automation system (a WLED device) did in that noon-to-noon day,
  before now, in the order recorded. The page folds changes less than a
  minute apart into one mark whose words begin with its time. Nothing in
  the row is worked out from what was planned. The hub rebuilds the
  schedule topic for those changes and for every take-off (a run's "Taken
  off at").
- **WP18.5. A collision is shown, not prevented.** A timed look and the
  home-automation system in the same minute: the bar starts at its minute,
  the mark is at its time in the last row, and the panel says what the
  home-automation system did in that minute; whether the timed look shows
  is the house topic's (On, hidden under …), as on Tonight. Nothing on the
  page reorders or delays either.
- **WP18.6. Statuses say what is, and when a start is.** In Tonight's
  words, from a run's record and the house topic ("On, hidden", "Taken off
  at 8:12 pm", "Starts at 9:30 pm", "First runs Wed at 5:32 pm"); never
  what will light (decision 20). Words about time are the house clock's
  (the schedule topic's zone), about the clock, not the page.
- **WP18.7. Every command names its subject and the version shown.**
  `schedule.save`, `switch` and `remove` name the timed look open (its
  subject) and its `rev`; `place.*` name the row's place. Each is a
  completed press listed in `tools/senders.ts`; none puts light on the
  house, and "off" is a timed look switched off or a look ending, never a
  power-off.
- **WP18.9. Every editor names what it showed** (review 1, M1 and M2;
  decision 19). `place.rename` (`expect`: the name), `place.move` (its
  kind's order as the site document has it), `place.group` and
  `place.ungroup` (the group's name and places) and `schedule.locate`
  (where the house was) take an optional, additive `expect`, decided from
  the published value under the data gate and refused `changed`; the
  pages always send it. An open editor keeps the version its fields were
  read from (`formAgainst`; the group editor's `base`): when that moves
  under typed fields the editor says so, keeps what was typed, offers Use
  theirs and Keep mine, and Save waits. A name being typed is kept by the
  page by place, outside every list's remount (M3). What is typed is kept
  by its page, outside the editor's life, so a removal on another screen
  never drops it (review 2): a timed look removed under its open form
  stays as a form offering "Keep it as a new timed look" or Discard; a
  group deleted under its editor stays as an editor offering "Make it
  again" or Cancel.
- **WP18.10. One clock** (review 1, M5). The schedule topic names its zone
  (`time_zone`, `time_zone_from`): the site's, the server's own from `$TZ`
  or `/etc/localtime`, or its own offset now as an offset zone
  (`+05:30`, fractional hours kept; review 2), never Go's "Local" and
  never UTC unless that is the server's clock. The page
  reads every time in it and says once whose clock it is.
- **WP18.11. The schedule topic is built only while watched** (review 1,
  S2): it reads the whole history, so, like health, the hub leaves it
  unbuilt with no watcher and marks it when a watch begins.
  `BenchmarkTheScheduleTopic` keeps the cost visible.
- **WP18.12. A place's other names** (FX1's `also`) are shown on its row
  ("Also found as …") and edited in place: `place.also {place, also,
  expect}`, added here (FX1 brought no command for them), on the places
  overlay's kept-file path like `place.rename`: set whole, each 1 to 40
  characters, not blank, not said twice, not the name of a place, group
  or zone; one step for Undo (`also:<id>` is its thing, marked by every
  reload); refused `changed` when the list shown has moved. The page
  says the rules before Save, keeps the text typed by place, and says
  when another screen changed them.
- **WP18.8. The page's Save is the Go test's.** `saveOf` (a new timed
  look) is held to `internal/uiapi/testdata/schedule-page-save.json`, which
  `TestATimedLookMadeOnTheSchedulePageFires` sends and fires on the fake
  clock.
- **WP18.13. A draft is one unit; its book lives with its form** (FX5c
  reviews 3 and 4). `ui/src/workshop/draft.ts` is pure: a draft (what is
  typed, its revision, the version of its thing it is on, the revision in
  flight, where its own write is listed) and the events it meets: typed,
  send (the one place a form sends, refused while in flight, for a make
  not known, before a choice or for a thing gone), saved (with the version
  the answer wrote, `CommandReply.wrote`), refused, not known, restart,
  list, Use theirs, Keep mine, remake, end. A list is compared only once it
  is past the draft's own write; an ended draft stays ended at every later
  event. `draftSave.ts` turns what is known of a save (`api/known.ts`)
  into those events (`answerDraft`) and keeps a form's drafts in a
  `DraftBook` for the form's life (`useDraftBook`): it is told of every
  restart of Glowstack (the site generation and the state version count
  afresh in the new process, so a draft's position for its own write is
  dropped and its next list is read from its own version), and retired
  when the form leaves. Its setup opens what its cleanup retires (a layout
  effect, before the form's own effects), so a development build's replayed
  mount under `StrictMode` finds the book live with its drafts
  (`useDraftBook.test.ts` mounts it so; FX5c review 5). A retired book takes no answer, so a save still on
  the way never closes, moves or lands a form opened since; while the book
  lives, a completion acts on the page only for the draft the form shows
  (`show`, `showing`). All five forms (a timed look, the location, a
  group, a rename, other names) use it; `answerSave.ts` is left for
  presses with no draft. `draft.test.ts` is the unit's table: every order
  of its events to a fixed depth against a model of the server (commit,
  list and answer delivered separately, a request refused as the server
  refuses it, restart), checked at every step against what the model says
  the draft is entitled to; `draftSave.test.ts` covers the book.

### Places kept by the app (slice E7)

The places overlay, `places.yaml` in the data folder (`config.Places`;
`docs/design.md`, "Places kept by the app"), and the commands that write
it (`internal/uiapi/place_commands.go`; the document's side is
`places.go`).

- **E7.1. Over areas.yaml, never instead of it.** It names, orders and
  groups places; it never changes which lights a place has. So the stack,
  the outputs and the WLED devices (names and segments) are untouched
  (`TestARenamedPlaceShowsEverywhere` reads both devices before and
  after). With no file the document is byte for byte what it was
  (`TestNoOverlayLoadsUnchanged`). `config.Load` reads it without checking
  ids against the areas; a reader skips one that no longer names a place.
  The file is the owner's, which the app also writes (WP12 reviews 1
  and 2). It loads strictly or not at all: exactly one YAML document of
  the expected shape (schema 1, no unknown field), no key given twice in
  any mapping, keys compared by the name they decode to however each is
  written (quoted, escaped, a binary tag), and no empty value anywhere
  (both lines named), every group
  with an id and places, no two groups with one id, and no group with an id the
  layout knows (an area, a strip's or a controller's own id, however the
  owner came to add it). Anything else is refused at load and at every
  reload with the line it is on (`config.Config.PlacesErr`, logged as a
  warning, never a failed start): the app runs without the overlay and
  writes nothing (`places_unreadable`) until the owner fixes the file. A
  new group's id is chosen against every id the layout knows, and what a
  place is comes from the records (a group is one in the overlay's
  groups), never from the `group:` prefix.
- **E7.2. One file, one replace, at the commit, or nothing** (and
  decision 16 in the records). A place command (and its undo, and
  `controller.mark_off`) runs outside the house transaction with the data
  gate held for its whole transaction (K1.1). It stages the overlay it
  leaves, and `app.Held.SetPlaces` writes it in one `Keep` (K1.2), never
  under the house's locks. Everything that can fail comes
  first: the new file written and synced, the file it replaces written as
  the previous generation, the folder opened, the command's deadline; then
  the final comparison of the file on disk with the bytes Glowstack read,
  and at once the rename, with nothing between them that can block. The
  rename is the commit. A hand edit that is on disk at the final
  comparison is never overwritten: the command is refused
  (`places_changed`), and the file left alone. An edit
  that lands in the instant between the comparison and the rename can be
  lost, so edit the file with Glowstack stopped, or expect a refusal on
  its next write; each successful write keeps the file it replaced as
  `places.yaml.prev`, one generation. After the rename nothing fails the
  command: keeping `.prev` or syncing the folder, if either fails, is said
  in the reply ("it may not survive a power cut") and logged, and the
  change stands, so the file, the app and the house always agree. There
  is no second write and no write back. No lock or platform-specific call
  is used. Once written the overlay is swapped into the current config
  with no reload (nothing in it changes a light) and the generation goes
  up, so every screen fetches the site document again. Its history entry
  and the reload listeners are among the listeners `Change` returns, run
  once the outcome is recorded. The stack's own `state.json` is saved as
  it always is, after the change; a restart in that second can lose a
  look's change as before, which is the stack's durability, not this
  file's.
- **E7.3. Columns, overridden by hand only.** `columns` lists places
  taken as columns before the rule, each only if it keeps what the
  document promises: whole strips, holding no zone it touches whole,
  sharing no strip with one before it. The rest is F3a.2's rule. Ladders
  go through the columns as before. The Places page has no control for
  it (the design), so no command writes it.
- **E7.4. A group is a place in every sentence.** A group made here is
  `group:<name>`, its places area ids (a zone's place means the whole
  zone). It is in the document's `groups` (with its lights' `spans`), not
  in `places`, whose ids are exactly what a look's place set takes
  (`TestSitePlacesAreLookPlaces`), and not a column. A command that names it (`look.change`'s place and `add`,
  `look.take_off`, `quick_light`) is given its places, so a look on it
  keeps them when the group changes or goes; `App.PlaceName` says a place
  that is exactly a group's places as the group. A place from areas.yaml
  that is exactly two or more columns is a group from the config
  (`config: true`): renamed and moved here, changed only there. A group
  must have two places or more, counting a zone as its columns, and is
  refused when it is exactly the lights of a place already there.
- **E7.5. The order, by kind.** `order.zones` (zone ids), `order.places`
  and `order.groups`; a zone's own place can also be a column, so one
  list could not tell them apart. Listed ids come first in their order;
  the rest keep the config's. For columns this replaces F3a.2's order
  (places inside one zone before those that span zones, then first
  strip) for every column it lists. The zones' order is also the
  dimmers'.
- **E7.6. Names.** `App.PlaceWord`, the one naming rule for the history
  and the `house` topic, reads the overlay first, so a name given here is
  used everywhere at once; so do the site document, the dimmers and the
  history's dimmer sentences. A name is 1 to 40 characters; a place, a
  zone and a group cannot share one, whatever the capitals, or take
  "Everything"; strips may, and are numbered in the house's order when a
  name given here is shared. Everything is not renamed. An empty name
  gives back the config's.
- **E7.7. Undo by marks, as F5a's** (F5a.12; the build's decision 18,
  item 8, and its addendum). Each value a command sets is an undo item
  (`values.go`): a place's name, a group's existence and places, a
  controller's mark, and an order, whole: the overlay's own list for the
  zones, the groups, or one zone's places. Each has a footprint of things and F5a's sticky mark
  (`marks.go`). The things: `name:<id>`; `group:<id>` (its existence),
  `group:<id>/name`, `group:<id>/places`, `group:<id>/*`; `order:zone`,
  `order:group`, `order:place/<zones>`; `mark:<controller>`. Making or
  deleting a group touches the group, all of it and the groups' order, so
  it marks every item on that id.
  - **Orders, as the stack's order key** (reviews 6 and 7, M1). The order
    displayed is the config's (zones, groups and places in the config
    files' order, groups made in the app first in their records' order)
    with the overlay's list applied: those listed first, in its order. A
    move lists its kind whole. A step keeps the overlay's list as it was
    before its first change of it, and its inverse puts that list back
    whole. An undo of a group of moves, unasked, therefore leaves the
    order exactly as it was before the step. After a reload it asks
    (below); confirmed, the list is put back over what is there, and what
    the config orders and the list does not shows as the config has it
    then, never pinned over by the undo.
  - **The marking point** is `App.WatchPlaces`, told with the data lock
    held by every writer of the overlay. A command's write at its commit
    (a screen's command or an undo) marks other screens' items that the
    values it staged touch (`touches`: what each footprint names, a
    group's places changing touching only `group:<id>/places`). **Every
    reload** of the config or the overlay marks every retained item of
    every screen, its own included, whose footprint is a place's, a
    group's, an order's or a controller mark's, whatever the reload
    changed, nothing included, as "the config was reloaded" (WP12 review
    8). Nothing compares the two sides: what a person sees is the config
    with the overlay applied, and three rounds of comparison each missed
    one more kind of difference. Reloads are rare, and decision 18
    accepts asking more often than strictly needed; after one, an undo of
    a place change asks first, and nobody's change is lost.
    `TestEveryPlacesChangeIsWatched` and
    `TestNoPlacesWriterBypassesTheWatch` hold the point.
  - **Undo** asks if and only if an item of its step is marked;
    otherwise, or confirmed, it puts back each value, skipping one
    already as it was, the orders last. Nothing judges by value or
    revision. It names its step (`undo {step}`). While `places.yaml`
    doesn't load, an undo with a places value in its step is refused
    whole. A step of places values holds nothing else (K1.5).
  - **The model test** (`TestUndoOfPlacesAgreesWithTheModel`) runs three
    sets: groups made, deleted, moved and reordered by hand; names of a
    place and of a group; the zones' and a zone's places' orders. Every
    sequence of each set's eight operations (screens A, B and C, and hand
    edits, each read by a reload that marks every item) runs to length 3,
    each then A undo, A undo!, A undo, with A grouped and not, through
    real HTTP and a reference model, which must agree after every
    operation on the places displayed and the overlay's lists, and past
    an oracle that reads only who wrote which value: 3,297 sequences.
    Under the race detector (the check) every operation runs once, the
    named cases once each with A grouped. `TestUndoOfPlacesCounterexamples` keeps the reviews' undo cases by
    name, with the zones and places of the large site.
    `TestAReloadMarksEveryPlacesItem` holds the reload's rule for two
    screens, with a reload that changes nothing (a look's item stays
    unmarked), and `TestReloadThatChangesAGroupMarksIt` is review 8's
    case.

### Travels kept by the app (slice E4)

`mappings.saved.yaml` in the data folder (`config.Travels`;
`docs/design.md`, "Travels kept by the app"), the commands that write it
(`internal/uiapi/travel.go`) and its write (`internal/app/travels.go`).

- **E4.1. Over mappings.yaml, merged once the config stands on its own.**
  `config.LoadOver` validates the config files first, then reads the
  saved file (`DecodeTravelsFile`: one document, schema 1, no unknown
  field, each travel's fields through the same decoder and checks as
  `mappings.yaml`, ids unique and not built-in or deleted) and merges it
  into `Flows` and `Mappings` (`mergeTravels`): a config travel changed
  here takes its place, one made here is added, a deleted id the config
  does not define is a `local` mapping of that id. A file that does not
  load is a warning (`TravelsErr`), never a failed start; it is not used
  and not written. `layout.SolveMappings` falls back, with a warning, for
  a saved travel that no longer solves (the config's own of that id, else
  `local`), so the data folder never stops a start or a reload
  (`TestSavedTravelsGoOverTheConfigs`). `Mappings.Fallback` keeps why;
  the site document's travel keeps its definition's kind, `def` and
  handle and adds `fallback` (the kind in use and the problem in words),
  and `travel.save` repairs it under its own id, which clears it
  (`TestATravelThatFellBackIsRepairedUnderItsID`).
- **E4.2. A look that is on follows its saved path** (M4's finding). A
  travel command stages the file it leaves, and `app.Held.SetTravels`
  writes it as `places.yaml` is (E7.2, K1.2, decision 16 in the records:
  one replace, the final comparison, a `.prev`), under the data gate and
  never in a house transaction; the new set is published with one
  pointer swap, holding the stack's lock for it only, so a frame resolves
  every layer with one set. A try-on's look that a `travel.save` makes
  name the new travel is put in place at the write's commit, after the
  travels are in use. A look put on along a travel while that travel is being saved,
  deleted or restored follows the result, unasked (the build's decision
  26). Since K1 the question ("these looks that are on will change") is
  asked from the house as the command finds it, then the file is written,
  then the new travels are published, so another hand can put a look on
  that travel between the question and the publication. The house then
  ends exactly as if the save had finished just before that look was put
  on, an order the app has always allowed: a look put on after a travel
  is saved uses the saved travel, and the saver is never asked about
  looks that were not on. For a delete the look draws each strip by
  itself either way. Nothing is lost and nothing lights at a wrong time;
  the question still names every look that was on when it was asked. No
  refusal or compensating write is built for it.
  `TestALookPutOnDuringATravelsWriteFollowsIt` holds it for save, delete
  and restore. Before the replace, the
  travels whose definition the new file changes are solved
  (`solveChanged`); after it, `layout.Mappings.Replace` gives a set with
  those in place and every other mapping the same `*Mapping`, and
  `engine.Engine.SetMappings` puts it in the engine in use, with a new
  generation. `Engine.Resolve` resolves again each cached layer resolved
  with another set: its effect instance is kept, and its geometry when
  its mapping (and its show's cue mappings, by identity in `shape`) did
  not change. A frame resolves with one set (`ResolveWith`, given the set
  the frame loop's view was taken with, the same lock as its generation),
  so a save landing mid-frame never draws two paths of one travel in one
  frame (`TestAFrameUsesOneSetOfMappings`, review 1's forced
  interleaving). So a look on the house and in `App.Preview` (the same
  engine), and a cue of a show that names the travel, are drawn along
  the new path from the next frame, with their patterns carrying on. A
  screen's try-on feed and the old live map's preview make a new engine
  at a new generation, so their stateful patterns start again on any
  travel write, a rename included; left for D6 to keep or to judge
  (review 1, N1). No reload, no other look changes
  (`TestALookThatIsOnFollowsItsSavedPath`: a config travel saved and
  restored under a show on the house, a travel made here saved, deleted
  and undone under a gradient, read from the frames sent). The show code
  is not touched: a cue names its mapping by id through `Def.Extra`.
- **E4.3. Deleting keeps the id.** A travel made here and deleted stays
  in `deleted`; its id is then `local`, so a look that names it (on the
  house, in the library, in a show) travels each strip by itself and is
  never dropped, and `newTravelID` never gives it again. Undoing the
  making of a travel deletes it the same way.
- **E4.4. Undo and marks as for places** (E7.7, decision 18). The values
  are `travel/<id>` (the fields kept here, none, or deleted), `tname/<id>`
  and `order/travel`; their things are `travel:<id>` (existence),
  `travel:<id>/def`, `travel:<id>/name` and `order:travel`, and a reload
  marks them as it marks a place's. A travel command never joins an undo
  group (`run.discrete`), so no step holds a travel and a place, whose
  files are written apart; `App.Change` refuses a change that stages
  both.
- **E4.5. Asks first, names the version** (decision 19). `travel.save`,
  `.restore` and `.delete` carry the version of the travel the screen
  showed (`Travel.Version`, `config.TravelVersion` of its fields), refused
  `changed` when it moved; a screen must send it. When a look uses the
  travel (`travelUses`), they answer `needs_confirm`, naming every look
  and which are on the house now. Which travels a look draws with has one
  answer, the renderer's: `engine.Engine.Travels` reports what the same
  build chose (its own mapping, or its segment's, zone's or the global
  default when it names none, `""` included; each mapping its show's cues
  name; an inline one left out), and the question, the topics' `travels`
  and the library all read it; the library leaves out only a default a
  look reaches by its place (review 2, M2;
  `TestTheQuestionCountsALookOnItsPlacesDefault`). A look on the house counts from what it
  holds itself (its own copy, decision 17), named as the house names it;
  a library entry stands for it only while it is exactly what the house
  shows, so a deleted or since-changed library entry never hides the
  copy that will change (review 1, M1;
  `TestTheQuestionCountsALookOnTheHouseByItsOwnCopy`). Rename, move and duplicate change
  no look and do not ask. `travel.save` with `item` makes a try-on look
  that carries the travel unsaved (an inline mapping of the same fields)
  travel along the saved one, at the same commit.
- **E4.6. The handles' needs** are in the site document
  (`Travel.Handle`, `Site.Nodes`), computed from the merged definition and
  the solve (`travelHandle`); slice D6 draws them. Compass words are not
  given: the config has no north, so an arrow across the ground reads
  "The way the arrow points" and gives its heading in degrees.

### Aiming travel on the house (slice D6)

`ui/src/studio/handles.ts` (pure), `Handles.tsx` (the layer), `PanelTravel.tsx`
(the panel's Travels and Save this travel); `docs/design.md`, "Travel, aimed on
the house".

- **D6.1. What a handle draws and makes is a pure function of the
  travel's definition** (`Travel.def`, or the look's own inline mapping):
  `modelOf` is the handle in meters, `arrowAt` places an arrow through a
  lens (the renderer's project and unproject, `StageAPI`), and `turnTo`,
  `pinTo`, `nudge`, `stepNode`, `addStrip` and `dropLast` are what a drag
  to a canvas point or a key makes of the definition. Held by
  `handles.test.ts`, a table of each kind onto the screen and back, with
  the path straight down among its rows.
- **D6.2. One sender, one press.** The panel renders the handles into the
  house's overlay only while its Travels group is open (FX13, the owner:
  "It screws with the colors when I'm on the Look tab."; `PanelTravel`'s
  `onHouse`); on the Look and Every look groups nothing of the travel is
  drawn over the house. They go into the house's overlay
  (`HouseStage`'s `onOverlay`, a box exactly over the
  canvas that takes no pointer) through a portal, so a handle's setting
  (the look's `mapping`) goes through the panel's one sender for its
  subject (decision 27): `tryon.change`, paced, its first change making
  the edit of a look that is on (decision 28). A grip claims its press at
  its own `onPointerDown` (the kit's `usePointerDrag`, the drag reducer of
  `arbiter.ts`; decision 29) and has no other pointer handler; a press
  beside a grip lands on the canvas, whose orbit sends nothing. A grip's
  keys are completed changes (`setting.complete`). A route's added strip
  comes from the house's tap (`StageAPI.onTap`).
- **D6.3. On its strips as the camera moves.** A grip is placed by
  projecting its point, again at every move the renderer reports
  (`StageAPI.onMove`: the camera's event, the canvas's resize, a site
  committed). Held by the browser in `tryon.test.mjs`'s D6 case.
- **D6.4. One instance per look and kind of travel** (decision 31, before
  K2's `<Subject>`): `PanelTravel` keys the handles by the panel's
  subject and the definition's kind. Not by the travel's id, because a
  drag turns a saved travel into the look's own inline one at its first
  answered step, and keying by id would end the drag there; another kind
  is another handle and another instance.
- **D6.5. Save this travel** is `travel.save {name, def, item, expect}`,
  a completed action (`tools/senders.ts`), E4's command: the travel is
  kept in `mappings.saved.yaml`, and the try-on's look, named by its
  item, travels along it in the same change. It commits the travel
  shown, so, as Put on and the phone's Save, it is disabled with its
  reason while a change is unanswered or the panel's sender is not idle
  (a drag's released value waiting behind its first step), and it names
  the try-on's version shown (decision 19): a change that lands after
  the press refuses it (`changed`) and nothing is kept
  (`saveTravelHeld`, `TestSavingATravelNamesTheTryOnShown`; review 3,
  M2). A refused change of the travel is said under Travels with its fix
  (the sender's line for `mapping`; review 3, M3).
- **D6.6. The drawn cues** (review 3, S1). A roofline's path comes from
  the server, which solves the definition shown, saved or not:
  `GET travels/path?def=…` answers each piece of strip the flow reaches,
  from the end the pattern reaches first (by the solve's node distances),
  and each gap it crosses (`TestARooflinesPathRunsTheWayThePatternMoves`).
  It reads the layout once, solves on it and draws from it, and names
  its generation (`gen`), so a reload in between changes neither
  (review 4, S2: `TestARooflinesPathIsSolvedAndDrawnOnOneLayout`); a
  definition over 4 kB is refused (413) before it is parsed (N1). The
  handles draw an answer only for the definition and the generation
  shown (`pathShown`), and end a request a newer definition superseded.
  The upright arrow's switch stands where it is drawn whole: at the
  head, back along the arrow, or just inside the edge beside it
  (`switchAt`, review 4, S1).
  A sweep's wave fronts, an Around's curved arrow and where a piece's
  arrow goes are pure (`waveFronts`, `aroundArc`, `pieceArrow`). At a
  desk a tile chooses a travel that can be aimed (`deskTiles`; the
  phone's choice is unchanged), and a travel with none says why.

### Shows drafted, rehearsed and saved (slices E9a, E9b)

A screen's draft show and its rehearsal clock (`internal/uiapi/show.go`,
`rehearse.go`), shows kept in the app (`showlib.go`,
`internal/app/shows.go`, `config/shows.go`), and the copy of a show each
layer owns.

- **E9a.1. A draft is this screen's changes to one show, made by the
  first change** (decision 32). A session keeps its drafts in a map by
  the show's id, with one more key, `new`, for its one new show not yet
  saved (`:new`, which no saved show's id can be: an id begins with a
  letter or a digit) (`editing`, an immutable value replaced whole and staged with
  `House.Also`, so a draft command is a house transaction that changes
  nothing on the house: `TestEveryShowCommandIsRefusedWhenLate`,
  `TestEveryShowCommandLeavesTheHouseAlone`). Nothing opens or closes
  one. Every change (`show.set`, `show.cue.*`, `show.act.*`) names
  `show`, and goes through one function, `draftFor`: the show's mark
  first (a change pressed before a `show.discard` or `show.save` of that
  show, arriving after it, is skipped, making nothing), then the
  session's draft if it has one, else the library's revision of the
  show's document the screen showed (`base`, refused `changed` if the
  library moved; a revision is everything a person edits and that is kept,
  acts and name included, `revision`, beside the closure's version, which
  leaves the acts out and names what is drawn and put on), then the cap
  (16 drafts, refused `too_many`), then a copy of the library's show,
  which the change is applied to and staged with as one state. A refusal
  stages nothing and records no ordering state. Saved shows are
  published read-only, with their cues and acts, in the `shows` topic,
  which only a screen that names it in its watch is sent (the phone's
  watch never does), and the session's `mine` carries its drafts and,
  as it draws them, every saved show one of them is inside. A saved
  show's cues and acts have keys made from their places and the
  document's revision (`cue-1.<rev>`, `act-1.<rev>`), the same for every
  publication of the same revision, which the draft keeps when the first
  change makes it and across a save's checkpoint, so the cue a change
  began on is the same before and after, and a key from another revision
  finds nothing in a draft and is refused, never rebound; a cue or act
  added to a draft gets a key from a counter for the whole start of the
  server (`c3`, `a7`), as every draft's version does (R1). A draft ends
  only by `show.discard` (an end: it names the version shown, records
  its mark even with no draft, and is a step of the editor's undo), the
  session's end or a restart. The editor's undo is one list per session,
  across every show, each step naming its show and its draft before;
  what an editor offers from it is E9a.5's. Undoing the change that made a
  draft leaves none, unless it was saved since. Every show is drawn and
  checked as the session has it (`asHad`, over the library with the
  session's drafts in place): the rehearsal, the seek, the views
  published, and every change's check that the show can still be drawn.
  Loops of shows are refused against that overlay. Nothing in a
  command's path loops without a bound: a new cue's name is the first
  free of `base`, `base-2` … `base-999`, over an id cut to leave room for
  the number, and is refused with the reason past that; a step is
  clamped to the marks there are (R5).
- **E9a.2. The rehearsal: one slot, and feeds named by what is watched**
  (decision 32). A session has one rehearsal (`rehearsal`), set whole by
  `rehearse {show, …}`: a rehearse of another show sets the slot to it at
  0:00, paused. The slot is ordered whole by seq: every rehearse it takes
  records its seq as the slot's mark, below which a rehearse is skipped. Playing makes no draft and no undo step. A
  rehearsal draws its show as the session has it, alone, so a show
  inside another plays by itself from its own 0:00; its layer is built
  again when that changes, anchored from the one before, and its cues and
  acts follow the document whenever it changes. The layer is a finished
  value swapped whole (`slotState`, behind an atomic pointer; the slot has
  no mutex). A reader (a drawer, a topic) loads the state first and reads
  what it builds from after, and puts a build in place by
  compare-and-swap, so no build from older inputs replaces one from newer
  (WP19b review 2, M2); a command puts its state in only while the config
  it built on is still the one there is.

  **What a private command holds** (package E-private, from the ruling
  on WP19b review 2's M1). A command that changes only its session's own
  state is private: `show.set`, `show.cue.*`, `show.act.*`, `show.undo`,
  `show.discard`, `rehearse`, and `tryon.start`, `tryon.add`,
  `tryon.change`, `tryon.drop`, `tryon.clear`, `tryon.bar`. It takes
  none of the house's locks and not the command lock: every command of a
  session takes that session's lock first (`session.cmd`), a private one
  alone, every other then the command lock, so two commands of one
  session never run at once, a private command never waits on another
  session's commands or makes them wait, and none waits holding the
  command lock for its own session. It runs on one reading of the stack
  taken at its start (`run.house`, a copy made under the stack's lock,
  about 3 to 4 microseconds on the large fictional site) and on the config
  published when it reads it; what it makes carries what it was built on
  (a try-on's edit, the house look's revision, so the next reading
  brings it up to date; a rehearsal's state, its config, so the next read
  builds it again), and its commit, under its session's lock, checks the
  deadline and the session's life and swaps its values in. Its builds use
  an engine of their own (`privEngine`: the house's made again on the same
  config, with its own caches of shows built from copies, inline mappings
  and places that are sets, one more set of them in memory), never the
  house's, whose locks (`copyMu`, `inlineMu`, `placeMu`) the frame loop
  and every house command take. Measured on the large fictional site
  (medians of five, `BenchmarkPrivateShowEdit`,
  `BenchmarkPrivateTryOnChange`): a show edit of the 30-act show, with a
  rehearsal of it, held the house's locks 3.79 ms when it ran in
  `App.Change` and now 0; a try-on's change of a look on the house, 21 µs
  and now 0. `tryon.put_on` and `show.put_on` change the house and stay
  in its transaction, comparing the versions as they always have. A screen's
  frames are named by its watch: `mine` is the house with its try-on and
  never a draft or a rehearsal; `rehearsal` with `of` is that show, on
  the slot's clock when the slot is of it, else paused at 0:00, drawn
  into a stream named by the session and the show, and never falls back
  to the house's frames. A clock is a `clock.Preview` of the house's
  clock, paused at 0:00 when made (paused first, then its origin read, so
  the show's age is exactly 0). The layer is made at the clock's origin,
  so the show's time is the show clock of its age.
  A change of a speed (the show's own, or a cue's) is anchored at the
  rehearsal clock's time, as the try-on's are at its clock
  (`stack.SetDrawnClock`'s rule): `TestARehearsalSeeksAcrossASpeedChange`
  seeks back across a turn and a change 0.3 s after it, then forward, and
  draws the same frame (a cue's rename carries its anchors in the slot).
  A seek is to a moment of the show: the clock is
  set on the line the show's time follows since its latest change of
  speed (before that line, the look is drawn as it is now, with no turn,
  as `clock.Slack` says). The rehearsal's loop decides what is drawn,
  both ways, whatever the show's own setting: the drawn layer's `loop`
  is the clock's, so the clock never says one thing and draws another. A
  rehearsal starts looping as its show does, and `show.set loop` sets the
  rehearsal's too, until `rehearse loop` says otherwise (R4,
  `TestR4TheRehearsalsLoopDecides`). Turning it off stays where it was. Nothing on the house runs on this
  clock: a look on the house ends on the house's clock alone
  (`TestATwoCueShowIsMadeChangedAndRehearsedHere` moves the rehearsal
  two hours on beside a look with an hour left).
- **E9a.3. Step by act.** `rehearse {step: n}` goes to the next act's
  start, or this act's (the one before within a second of its start); a
  show with no acts steps by its cues' starts. Never past the end.
- **E9a.4. A cue's own light** is six colors of its pattern's thumbnail
  picture (`api.Strips.StripLight`), cached; a show inside the show, the
  first color of each of its cues. It is in the mine topic beside the
  cue.
- **E9a.5. The editor's Undo offers what the editor is working on;
  Redo** (package E-show; decision 35, with decision 33). Code:
  `uiapi/editundo.go`. Every step has an id from a counter that only
  goes up (`stepIDs`, for the whole start, as draft versions); a save as
  new moves a step to the new show and it keeps its id. An editor's root
  is the show it was opened for (the first of the trail); its scope is the
  root and every show inside it at any depth, over the overlay.
  `offerOf(cfg, editing, root, list)` is the one function that says what
  Undo or Redo offers there: the newest entry of the list whose show is
  in the scope, with what applying it would leave and, when that can't
  be applied, why. Two things are checked on the result before anything
  is staged, reading only the shows' graph (a draft that can't be drawn
  yet vetoes nothing): a show put inside itself (`contains`, naming the
  show to open) and a draft brought back past the cap (`too_many`, the
  cap's words). A refusal changes nothing, keeps the entry and never
  skips to an older one. The mine topic publishes, for every root with
  something to offer, `editing.offers[root] {undo, redo}`, each
  `{step, show, name, text, saved, refused}`; a root with nothing is
  absent. The root is the screen's to name, since looking at a show sends
  nothing (decision 28): publishing every root's offer keeps the server
  free of any record of which show a screen has open and survives a
  reconnect with no message. It is one `offerPass` per change of the
  editing or the library (cached with the views): the library and the
  overlay built once, a scope walk per root, each entry's offer worked out
  once whichever roots offer it, and its loop check made on the pass's own
  overlay with one show put in place (about 9 ms and 0.7 MB for 512 shows
  with 16 drafts of 50 steps, `BenchmarkAstraOffers`). `show.undo {within,
  step}` and `show.redo {within, step}` compute the offer for `within`
  again and refuse `changed` unless it is `step`; `apply` is the one path
  that puts a snapshot back, for both: an undo removes that one step,
  wherever it is, and keeps what it replaced (with whether a draft was
  there) as a redo entry; a redo puts that back and returns the step to
  the undo list with a new id. The offer was checked on one reading of
  the library, so the private commit puts it in place only while that is
  still the published config, holding the config's read lock across the
  check and the store (`App.WhileConfig`, `run.libRead`); a library write
  or reload in between refuses it `changed`, recording nothing and
  keeping the entry. That lock is the one the frame path reads its view
  under (`RenderFrame` copies the view under `rlockConfig`), and a
  publication queued behind the commit's read lock holds later frame
  reads until the commit lets go. So what runs inside `WhileConfig` is
  memory work only: comparing a pointer, registering marks, swapping the
  staged values in. Nothing slower ever goes inside it: no build, no
  file, no wait on another lock or goroutine. A redo of a discard is an end, as the discard was: it
  records the show's mark. An undo is not an end (decision 32, item 3), so
  a change pressed before an undo that left no draft, arriving after it,
  is done and is a step of its own. A step keeps what kind of change it
  was (`editOp`: the kind, the cue's or act's key, the settings), and its
  words are worked out when it is offered, from the two states it goes
  between: an undo's from what it will leave (its snapshot, or the
  library's show as it is now when it leaves no draft) to what is there,
  a redo's from
  what is there to what it puts back (33's addendum), names read from the
  states, so a save as new that renamed the show is said as it is. Any change of the screen's that is not an undo or a redo
  (an edit of any show, a discard, a save that writes) clears the redo
  list; a save keeps the undo list and marks each step of a show it wrote
  `saved` (past the save). The cap is per show (50 steps of each). A
  step's words say what was done (`editWords`, a table, in the form of
  F5a.12b's labels): "comets
  moved", "Act Opening added", "Changes thrown away", the show left out
  for the screen to say. Going, for the editor on main until FX4: the
  old `show.undo {expect}` (the newest step of the whole list, through the
  same function with every show in scope) and `mine.editing.undo`,
  `undo_show`.
- **E9b.1. Kept in a file of its own.** `shows.saved.yaml` in the data
  folder, loaded strictly as `places.yaml` is (E7.1) and written as it is
  (E7.2, decision 16): one replace, whose last steps are the command's
  deadline, the comparison with the file as read, and the rename, with
  the previous generation kept. A config show changed here is the app's
  version in its place, with the original's hash kept in the same file,
  so "Changed here" and "the original changed" are known; it has
  `show.restore` and no delete. A show can't be deleted while another
  contains it, and can't go inside one that contains it. Each write is
  one undo item whose footprint is `show:<id>`. The marking point is
  `app.WatchShows`, with the shows' lock held. A screen's write or undo
  marks the items on the shows it changed. A reload is a source: every
  reload marks every item on a show, whatever it changed, comparing
  nothing (R2; as E7 ended doing for places). A command's own items are
  registered at that point, inside `SetSavedShow`, before its locks are
  let go (`ShowChange.Commit`, the command's `register`, as F5a's
  `marks.commit` does at the house's commit), and an undo judges its
  marks there too, before it writes (`ShowChange.Check`), so no other
  change can fall between a write and its marks or a judgment and its
  write (R3; `TestR3TheWriteAndItsMarksAreOne`, with a reload made at
  each moment). The undo item itself is built only from what the write
  hands `Commit`: the entry it replaced and the one it left, both read
  under its lock, the hash kept of a config show's original worked out
  there too; restore's and delete's rules are judged by `Check` on the
  config as the write finds it. Nothing read before the lock goes into an
  inverse or decides whether a change may be made (WP19 review 2, M2;
  `TestM2ASavesInverseIsWhatItsWriteReplaced`, with a reload made as the
  save asks for its write). Saving as a new show is its own intent
  (`ShowChange.Create`): the write chooses the id under that same lock,
  the one the name makes if no show, pattern or look has it, else the
  next free one, and hands back the id written, so it never replaces a
  show, even one a reload brought in after the press (WP19 review 3, M1;
  `TestM1SavingAsNewNeverReplacesAShow`). `show.save` keeps every show in
  the named show's closure (as the session has it) that the session has
  changed, in one write (`ShowChange.More`) and one undo step of one item
  per show; it names each as the screen showed it, the draft's version
  and the library's, and the library's are judged by `Check` under the
  write's lock, so a save by anyone else since refuses the whole save,
  keeping nothing and leaving every draft (WP20 review 1, M1;
  `TestReviewerConcurrentShowSave`). A save is a checkpoint: the drafts
  stay, each now not changed, and the editor's undo list stays; saved as
  new, the named show's draft goes to the new id. `show.put_on` is
  refused while the session draws the show otherwise than the version
  named (`unsaved`, naming its shows with changes; WP20 review 1, M2;
  `TestReviewerNestedSavedVersion`). `TestNoShowsWriterBypassesTheWatch` and
  `TestEveryShowWriteRegistersAtTheMarkingPoint` fail if a writer
  bypasses either. So undo asks exactly when someone else changed the
  show since, or a reload happened
  (`TestShowUndoAsksIffSomeoneElseChangedTheShow`).
- **E9b.2. A layer owns its show** (decision 17, for shows).
  `stack.Layer.Show` is a copy of the show the layer plays, its pattern's
  or its look's, and of every show inside it, with its version
  (`effects.ShowVersion`); `stack.Stack.Pin` (`app.PinShow`) gives it
  when the layer is given its look or pattern, and it is saved beside the
  layer in `state.json` (as `show`; older programs ignore it). The engine
  plays the registered show while its version is the copy's and one
  built from the copy (`effects.BuildShows`, cached by version)
  otherwise, including when the show is no longer registered. So saving,
  restoring or deleting a show, a reload after a hand edit, and a restart
  never change what is on; `show.put_on` (naming the version shown) and
  any other put-on give the show as it is now. A layer restored from a
  `state.json` written before this is given the show as it is at start.
- **E9b.3. Registered without a restart.** The effects registry is safe
  to change while running (`Replace`, `Remove`). The shows in effect
  (`Config.ShowsInEffect`: the config's, in the app's version where
  changed here, then the ones made here) are registered at start, at
  every reload (a reload now also registers shows added to
  `presets.yaml` by hand, with no restart), and at once by a save. A show
  replaced keeps its WLED fx id; a new one takes the next free one; one
  that doesn't build is left out with a warning (a config show that
  doesn't build still fails the start, as before).
- **E9b.4. Sixteen WLED ids.** `nextFX` returns −1 when 240 to 255 are
  taken; a Def bound to a negative id now has no binding (it was bound
  to −1, so the 18th failed as "WLED fx −1 already bound").
  `TestAConfigWithTwentyShowsLoads`.
- **Cost.** One rehearsal frame of the thirty-act show on the large site,
  at a moment where its cues overlap: 12.07 ms/op, 80 allocs/op (median
  of 5, `go test -bench RehearsalFrame -count 5 ./internal/uiapi`), beside
  the house's own frame at 10.48 ms/op on the same run.

### Files the app keeps (slice K1)

The build's decision 25 (a council's answer, 2026-11-13). Before K1 a
places write and `looks.describe` wrote and synced their files inside
`App.Change`, with the dimmers' and the stack's locks held, which the
frame loop takes first: a slow disk stopped the lights' frames.

- **K1.1. One data gate.** `App.LockData` (`presetMu` and `reloadMu`)
  returns a `Held`, proof the gate is held; every function that reads or
  writes a file the app keeps takes one (`presets.saved.yaml`,
  `places.yaml`, `mappings.saved.yaml`, `shows.saved.yaml`, the UI's
  `descriptions.json`, `library.json` and `schedule.json`). Every writer and every reload
  holds it from its first read to its last mark. The lock order is: the
  UI's command lock, the gate, the dimmers', the stack's, the publication
  locks (`a.mu`), the marks'. The frame loop, anything on a recording
  goroutine, and anyone holding a house lock never take the gate. A house
  transaction does no file work: `House` has no file machinery, and under
  the house's or a publication lock there is no file work, no log call
  and no notification. A UI command that writes a kept file (`kept` in
  the command table) takes the gate in `ui.do` before it runs, decides
  from what was last published, writes, publishes and registers its undo
  item, then lets the gate go before the history and the screens are
  told. A reload is the same without the decision and the undo item, so
  it comes wholly before or wholly after a write and its marks.
- **K1.2. `Held.Keep`, the shared piece.** `Keep(name, read, data, last,
  publish, commit)`: `storage.Replacer.Replace` (staged and synced, then
  `last`, the command's deadline, then decision 16's comparison with
  `read`, then the rename); then `publish` (the new value in memory, a
  pointer swap) and `commit` (other screens' items marked, this command's
  undo item registered), both with the gate still held. Places
  (`SetPlaces`), travels (`SetTravels`), the library (`SetSavedLook`),
  shows (`SetSavedShow`), descriptions and the schedule (`schedChange`)
  go through it.
- **K1.3. Descriptions** are read at the start and at every reload with
  the gate held (`App.OnReloadHeld`), published behind an atomic pointer,
  and written by `looks.describe` through `Keep`, compared with the bytes
  last read.
- **K1.4. The library by the protocol.** A library command decides from
  the library as last published (`Config.SavedPresetsRead`), never from a
  fresh read; its write compares with those bytes, so a hand edit not yet
  reloaded is refused (`library_changed`), not taken in or overwritten.
  The entry the write replaced is handed back by the write
  (`LibraryChange.Commit`) and is the undo item's inverse. Undo asks by
  sticky mark (`library:<id>`, marked at `App.WatchLibrary`), never by
  value: by another screen's write or undo, by `/api/v1`'s, `glowctl`'s
  and the WLED devices' preset writes (which still read the disk, take a
  hand edit in and reload, as they always did, now compared with what
  they read up to the rename), and by every reload, whatever it changed.
- **K1.5. A step holds one kind.** House changes, library or show
  changes, places or travel values, and timed looks are undone by
  different paths,
  and only the house's runs in a house transaction. A command whose
  `group` would put a places or travel value in a step of house changes,
  or the reverse, is refused (`bad_request`, saying so); no screen sends
  such a group. So no undo writes a file with the house's locks held.
- **K1.6. A look put on during a travel's write.** A look put on
  along a travel while that travel is being saved, deleted or
  restored follows the result, unasked (the build's decision 26).
  Since K1 the question ("these looks that are on will change") is
  asked from the house as the command finds it, then the file is written,
  then the new travels are published, so another hand can put a look on
  that travel between the question and the publication. The house then
  ends exactly as if the save had finished just before that look was put
  on, an order the app has always allowed: a look put on after a travel
  is saved uses the saved travel, and the saver is never asked about
  looks that were not on. For a delete the look draws each strip by
  itself either way. Nothing is lost and nothing lights at a wrong time;
  the question still names every look that was on when it was asked. No
  refusal or compensating write is built for it.
  `TestALookPutOnDuringATravelsWriteFollowsIt` holds it for save, delete
  and restore.
- **K1.7. The log never waits.** `cmd/glowstack` logs through
  `internal/asynclog`: a bounded queue (4,096 lines) and one writer
  goroutine in front of the text handler on stderr. An ordinary line never
  makes its caller wait for stderr or its lock; one that doesn't fit is
  dropped and counted, and the count is logged once the writer writes
  again. A line's values are rendered on the caller, so it says what was
  true when it was logged. The line that explains a failed run
  (`Handler.Last`, and a panic recovered at `main`'s boundary) is kept
  aside, never dropped, and written last. Shutdown waits at most
  `ShutdownBound` (2 s) for stderr, then tries the last line straight to
  stderr for at most `DirectBound` (250 ms), and the program exits. A
  killed process loses what is still queued. So a log line on the frame
  loop (an output `Rebuild`) or under a lock can't stop a frame, whoever
  writes one. Tests that read the log keep their own handlers.
- **Tests.** `TestNoKeptFileIsTouchedUnderAHouseOrPublicationLock`
  (`internal/uiapi/kept_test.go`; the schedule's instrument from E8.9,
  generalized to every kept file): on a quiet rig (no frame loop, no
  service, no worker, so a held lock can only be the writer's), at every
  real `Store` read, write, stage and replace of a kept file, after
  staging and after the rename inside `Replace`, and at the config
  loader's read, it finds none of the dimmers', the stack's, the
  previews', `a.mu` or the schedule's publication lock held and both of
  the gate's mutexes held, for each caller path: each kind of command's
  write and its undo's, the old API's library write, a data config
  write, a reload, and a places write (which reads no other kept file).
  `TestAKeptWriteHeldOnTheDiskHoldsUpNoFrame` (in `internal/uiapi`) holds
  each writer just after its rename (a reload at its read) and draws a
  frame, records in the history and changes the house through
  `App.Change`; each returns.

## Live map

`internal/mapview`, at `/map/`. The routes are listed in its package doc.

- **Frames.** One binary websocket message per frame: a 16-byte header
  (version, flags for preview and paused, frame number, Unix time as f64,
  little-endian), then RGB per pixel for the client's subscribed ranges.
  A client sends `{"fps": 5, "areas": ["porch"]}` to slow down or narrow
  the stream; the server replies with the exact id ranges it will send.
  The default is every pixel at 20 fps. Slow clients skip frames rather
  than queue them.
- **Display color.** W is folded into RGB, and linear light is
  re-encoded with the authored-color gamma (`color.DecodeGamma`), so a
  layer authored as `#ff8000` shows as `#ff8000`. It's what a designer
  expects to see, not a photometric model of the LEDs. Unlit pixels are
  drawn dim blue so strips stay visible.
- **House or preview.** While the preview clock follows the house and
  `App.Preview` is empty, the map streams the house's own frames
  (captured in `App.OnFrame` at up to the stream rate, only while someone
  is watching). Otherwise it renders its own frames with a second engine
  and compositor on a `clock.Preview`: the preview stack's layers on top
  of the house stack's live layers. It reads both stacks with
  `Stack.List`, never `Stack.Frame`, so scrubbing can't expire layers.
  Layers show at full fade there, and zone and master brightness aren't
  applied.
- **Power.** The panel shows the map's own pre-limiting estimate for the
  frame on screen (house or preview) from `led_ma`, and the output
  stage's figures for the house frames it sent: per output and
  controller, drawn and requested current, and the limit scale.
- **Reloads.** The map rebuilds its geometry and preview engine from
  `App.Current` in `OnReload`. Snapshots and the stream's `subscribed`
  message carry the reload generation (`gen`); the page reloads when it
  changes.
- **One preview** per Glowstack, shared by every open map. It's a design
  tool, and sharing keeps a phone outside and a laptop inside in step.
- **Speed** is 0.1×–10×, forwards only. Scrubbing pauses and seeks.

## The new UI

The web UI being built to replace the live map. Until cutover it lives
beside it: the page at `/v2/`, its API under `/api/ui/v1/`, and the live
map and `/api/v1/` unchanged.

- **The front end** is `ui/`: `src/` is the app (`main.tsx` boots it;
  `app/` holds the route table, the router, the shell choice, LightsGate,
  the placeholder, desk-job and not-found screens and the loading shapes;
  `phone/` the phone shell and its tab bar; `studio/` the
  desktop shell, loaded only on a desktop; `show/` and `workshop/` their
  lazy pages; `kit/` the shared controls, one component per kind, and
  `/v2/kit`, which draws each in every state (F6.1 to F6.12); `words.ts` the shared
  sentences; `api/` talks to the server, and `connection.ts` there is
  where the socket's state will arrive; `styles/` holds the tokens, the
  base styles, the six type styles and a specimen of them, drawn at the
  foot of `/v2/kit`), `tools/` holds build checks, `e2e/` the
  browser tests, `types/` the few Node declarations the tests and tools
  use, `third_party/fonts/` the shipped fonts, `icons/` the app icon's
  sources (`tools/icons.mjs` draws the PNGs in `public/`). Runtime dependencies are exactly `react`, `react-dom`,
  `react-aria-components` and `three`; dev dependencies are `typescript`,
  `vite`, `@vitejs/plugin-react` and the three `@types` packages.
- **Build.** `npm --prefix ui run build` writes `internal/uiapi/static/app`,
  and `go build` embeds it. Without a build the binary still builds, and
  `/v2/` answers 503 with how to build the page. The Dockerfile builds the
  front end in a Node stage first.
- **Relative URLs.** `uiapi` serves `index.html` for every path under the
  mount that is not a file, with `<base href>` set to the way back to the
  mount (`../../` at `/v2/look/12/more`) and `<meta name="glowstack-api">`
  to the API relative to the mount. The client resolves every URL against
  those (`ui/src/api/base.ts`), so the page works at a deep path and
  behind a proxy under any prefix. The router pins `<base>` to the
  absolute mount at boot (F4a.2). What holds it: C1 (`tryon.test.mjs`)
  runs two phones behind a proxy under `/prefix` and checks that every
  request stays under it and every route is reached there; the unit tests
  of `apiURL` and the router hold the same on their paths;
  `TestBehindProxy` holds the server's `<base>` and meta tags. A request
  or navigation planted to leave the prefix (the API base built from `/`,
  the router's push to `/v2/…`, a URL resolved against the origin) was red
  in C1 and in a unit test each time, and green in the sweep, which runs
  unprefixed. The URL rule in `tools/style.ts` is a lint for the paths
  those do not run: it reads URLs at their sinks, and does not see a URL
  built wrongly inside a file `BUILT_URLS` lists, an alias of a local's
  method, or a spread or shorthand into an object.
- **Routes and shells.** Every screen and sheet has a path
  (`ui/src/app/routes.ts`; the table is in `design.md`, "The
  interface"). Below 900 px the phone shell, from 900 px the desktop
  shell, narrow to 1279 px; `?shell=` overrides (decisions F4a.1 to
  F4a.9).
- **The site.** `GET /api/ui/v1/site?gen=N` is what changes only on a
  reload: places, zones with their columns, strips with their ladders and
  conditions, controllers and where the scene puts them, travels,
  patterns and their settings, palettes, cameras, and what `/scene`
  serves (decisions F3a.2 and F3a.3). `GET /api/ui/v1/geometry?gen=N` is
  the light table in binary: `GSG1`, the generation, the light and strip
  counts, then 16 bytes a light (x, y, z as f32 meters, its strip's index
  in the site document, flags with bit 0 for dead), little-endian.
  `GET /api/ui/v1/scene?gen=N` is the scene model, or on a site without
  one its plan drawing (`&plan=I` for another), so the renderer draws a
  flat site flat; a site with neither answers 404 `no_scene` and its
  site document says `"kind": "none"`. `GET
  /api/ui/v1/looks/{id}/thumb.png` and `patterns/{id}/thumb.png` are a
  look's and a raw pattern's moving thumbnails: the control API's strip
  sprite (`api.Strips`, shared, not copied), with `X-Strip-Frames`,
  `X-Strip-FPS` and `X-Strip-Rest`. A show's is its cues' strips in
  sequence (E2.4). `GET /api/ui/v1/why?look=ID` or `?strip=ID` is the
  light path (E3c.1).
- **Sessions and the socket.** A screen's session and its one socket
  (decisions F3b.1 to F3b.11; the contract is "The socket" below). The
  client's side is `ui/src/api/`: `socket.ts` (the session, the socket,
  reconnecting), `store.ts` (the topics and the connection's status;
  nothing else holds server state), `useTopic.ts` (React's view of it),
  `connection.ts` (the link as the shells and the gate read it, F4a.6),
  `frames.ts` (the frame message) and `feed.ts` (frames from the socket
  straight to the picture, and the frames the screen asks for, F4b.3).
  `main.tsx` starts the connection at boot and nudges it when the page
  is shown or the device is online.
- **The house** is `ui/src/house/` (three.js, no React; F4b.1 to F4b.10)
  and `app/HouseStage.tsx`, which puts it on a screen.
- **Commands.** `POST /api/ui/v1/do/{command}` changes the house
  (decisions F5a.1 to F5a.10): `look.change`, `look.take_off`,
  `quick_light`, `dimmer.set`, `dimmer.raise`, `undo` and
  `conflict.settle` (`internal/uiapi`: `commands.go`, `house.go`,
  `raise.go`, `undo.go`). The client's side is `ui/src/api/commands.ts`,
  made in `main.tsx` and handed to the screens by `api/client.ts`.
- **The phone's screens** are `ui/src/phone/`: Tonight (`Tonight.tsx`,
  P1), Looks (`Looks.tsx`, P2), trying on and the list of places
  (`TryOn.tsx`, `PlacePicker.tsx`, P3a and P3b) and the cool bar
  (`TryOnBar.tsx`); their pure parts (`tonight.ts`, `looks.ts`,
  `tryon.ts`, `places.ts`) have `node --test` tests. Decisions P1.1 to
  P3b.2.
- **Types.** Wire structs are Go, in `internal/uiapi/types.go`; `tsgen`
  writes them to `ui/src/api/types.gen.ts`, which is committed. Change the
  Go and run `go run ./internal/uiapi/tsgen`; never edit or hand-merge the
  generated file. A `ts:"…"` tag on a field names a narrower TypeScript
  type for the same JSON (a union of strings, a tuple).
- **Checks.** `scripts/check.sh` runs the fast check on every change: license headers, the
  front end's dependency limit, type check, style rules, unit tests (`node --test` on
  `ui/{src,tools}/**/*.test.ts`), build, first-load size (watched) and chunk check, `go vet`,
  `go test -race`, the compatibility test (always uncached: it builds both
  binaries itself, so Go's test cache can't see a change), the live
  map's Node tests. The end-to-end tests
  (`ui/e2e/*.test.mjs`, Playwright from `$PLAYWRIGHT`) run only on request, before a cutover or a push
  (`GLOWSTACK_E2E=1`, the selection; `GLOWSTACK_E2E_ALL=1`, every file; FX13, the owner: "Yes, cut down
  the playwright suite."); without either the last line says it passed the fast check. They include the
  sweep (F4c.1 to F4c.3; what it guarantees is F4c.2); their browsers
  draw on the GPU, and one test in software (C2.1, C2.3). The end-to-end
  step (`ui/e2e/select/run.mjs`) runs what it can tell a change reaches:
  each browser file, and each route of the sweep, is skipped while every
  input it recorded when it last passed is as it was. Where it cannot
  tell, it runs. It is not complete: `run.mjs`'s header lists what it
  cannot see, and what backs it. A full run
  (`GLOWSTACK_E2E_ALL=1`) is made before a cutover or a push, so a gap in
  the selection delays a failure until then. The picture of the house has
  no browser file: the owner's eye on a copy is its test, and its math is
  unit-tested (FX13).
  **The watchdog is a ceiling on a wedged run, not a judge of
  correctness** (`lanes`; WP20 review 2, M3 and M4; review 3, M2). It
  counts advancement, never output: a test taken up or finished, through
  the reporter, and an operation finished (`ui/e2e/progress.mjs`: each
  bounded wait met, through the harness's `within`; each page loaded,
  through `goto`; each screen the sweep measured), each name from each
  place once, so a loop waiting on what is already true renews nothing. A
  file with no advancement for `STALL_MS` (five minutes) is ended, and its
  result is **stalled**, a word of its own beside passed and failed (the
  runner's line and `check.sh`'s say STALLED), naming the tests in
  flight, the operation then active and the last one finished; a stall is
  diagnosed like a failure and never run again blind. An operation with no
  checkpoint inside it (one `page.evaluate`, a screenshot's capture or
  comparison, a synchronous subprocess) cannot be told from a hang before
  the ceiling: divisible work reports its pieces, and the waits a case
  makes through `within` have their own bound that names them, so the
  ceiling is rarely what fires. Not every wait is so bounded: a single
  `page.evaluate`, a screenshot's capture, and a synchronous subprocess
  inside a case rely on the ceiling; and the runner's own builds before
  the lanes (`twin`, the Go programs) come before any watchdog exists,
  so a hung build there is not under it at all. Each run prints each file's longest gap between
  advancements. Every process of a file carries its lane's token in its
  environment (`/proc` on Linux), so one detached or reparented is still
  found, and a signal goes only to a process that carries it when it is
  sent (a pid reused since is left alone). Two limits stand: the gap
  between that read and the `kill()` itself (Node has no pidfd), and a
  descendant started with a replaced environment, which does not carry
  the token and so is neither waited for nor ended as the file's. Each file has one cleanup, awaited by its
  lane whether or not its test runner closes: if anything of it is still
  alive after SIGKILL, no further file starts, nothing is recorded, and
  the run says the slot is **NOT CLEAN**, naming the survivors.
  Its inputs are recorded when
  it passes: the files its processes loaded, read or ran, the Go programs
  it started (as their sources), the app's sources its pages ran or
  loaded (V8's coverage, mapped through a twin build's source maps), the
  CSS modules whose classes were on its pages (a module with a global
  rule, one outside the grammar read, or one that brings in a file by
  `composes`, `@import` or `@value`, whole, with what it brings in), what
  the build reads unnamed (env files there or not, the mode, the page's
  variables as Vite's own resolveConfig for a build gives them, in a
  process started with the step's starting environment, the environment
  its tools read, what the config imports), the environment its code
  reads (any form not recognized reads all of it; it is handed whole to a
  program only as the options of a call that starts one, known by what
  its callee is bound to: child_process's import, or the Playwright
  package `launch.mjs` binds), node's options as inherited
  (only plainly written options known to load nothing are cacheable),
  the selector's own code, and node's,
  Chrome's and Playwright's versions. A pass counts only if it holds
  every input any pass of its test file has held; a file's passes of
  the state it runs in are revoked before it runs, so a failure or an
  unfinished run leaves none to fall back to; and when nothing runs, the
  shipped build is checked to be this tree's. The record is kept in the
  repository's git folder, never committed.
  `GLOWSTACK_E2E_ALL=1` runs everything: required before a cutover or a
  push, and it refuses to start while anything would narrow it
  (`SWEEP_ROUTES`, `PLANTS_ONLY`, `GLOWSTACK_RECORD_TOUCH`, node's test
  filters in `NODE_OPTIONS`, test files named), naming it, and fails
  unless every queued file started, exited 0 and reported a test that
  ran, with no skipped suite, no todo, and no skipped test but the one
  `ALLOWED_SKIPS` names by its file, kind, nesting, name and reason
  (`mount.test.mjs`'s WebKit test). That a test ran is what node reported; it is
  not proof that the test reached its assertions. `run.mjs --plan` says what would run and why;
  `ui/e2e/select/holes.mjs` checks the records against a coverage of each
  file. The last line says what ran, what was skipped as unchanged, what
  else it skipped and what is not installed. `scripts/check-each.sh BASE`
  runs it on every commit after BASE, each in a clean checkout.
- **Review tools.** `scripts/routes.sh URL` prints every screen's path
  for a running instance (F4c.4); `scripts/shots.sh BASE..TIP OUT`
  screenshots every screen of two commits and lists the ones that changed
  (F4c.5).
- **Development.** `scripts/dev.sh [SITE]` runs an example site
  (`examples/fictional-large` by default) against fake controllers, with
  Vite serving the page with hot reload; `--built` serves the embedded
  build instead, `--practice` sends nothing, `--dark` starts with every
  zone at 0%, and `--busy` puts the site's standard looks on with its
  `busy.sh`. A site's `fake/fakewled.flags` is passed to the fakes. It runs
  on a copy of the site's data folder in a temporary directory, so the
  tree stays clean. The end-to-end tests run on the large site too.

### The model's drawing layers, per device (FX8)

- **FX8.1. Each device chooses which of the model's drawing layers it
  draws** (`app/layers.ts`). The site config's `map.layers` `visible` is
  where a device starts; the device keeps only where it differs, by layer
  name, in its record in `localStorage` (`glowstack.device`, field
  `layers`, keyed by the page's API root, so two sites behind one address
  under two prefixes are apart). Nothing about it is sent. A layer the
  model no longer has, or one whose choice the config comes to agree
  with, is forgotten when a picture of the site is drawn; a layer new to
  the model starts as marked.
- **FX8.2. Every picture follows it.** HouseStage gives the renderer the
  choice (`House.setLayers(choice)`, added to the frozen API; a layer not
  named is as the config marks it). The renderer loads every layer, the
  config's hidden ones too, and switching only shows or hides their
  parts: nothing is loaded again, and the fit is made on the surfaces the
  config shows, whatever this device draws, so the camera never moves.
  `HouseStats.layers` names what is drawn. One more switch, after the
  layers, is for the runs not wired yet (FX13, the owner: "Add a toggle
  to the Show popup for showing/hiding unwired runs."): "Runs not wired
  yet", shown by default, kept in the same choice under a name no model
  layer has (`house/states.ts`, `NOT_WIRED_LAYER`), and put back by "Show
  as the site has it". Hidden, those runs draw nothing (no dashes, dots,
  rings or marks), a click or tap never finds them, and the key leaves
  out "Not wired yet"; the lists and every other screen still show them.
- **FX8.3. The controls.** The studio's picture has "Show" on its own
  bottom left corner (HouseStage's `layersMenu`; `app/ShowLayers.tsx`), in
  no line, so it moves nothing; This phone has the same list
  (`app/LayerList.tsx`). The Workshop's views, Calibrate and the show
  editor have none and follow the setting.
- **FX8.4. One store, true in every window.** The store reads storage
  once, listens to its storage events for as long as it holds that read
  (not only while a picture is mounted), and makes each change to the
  choice storage holds at that moment, so a window that had no picture
  for a while never draws or writes back an older choice (review 1, M1).
  Where storage refuses, the choice lasts for the visit.

### Choosing on the studio's house (FX7)

- **FX7.1. What is chosen is a set of places**, as a look's place is
  (targets less exceptions, `studio/placeSet.ts`), or nothing; one
  place is a set of one target. `studio/choice.ts` holds the rules as
  pure functions: `climb` (a plain click: the strip, or the next rung of
  its ladder when the choice is a rung of it, past the top the strip
  again), `toggle` (Shift: a place added, or its lights taken out, by
  lights and never by how the set is written; a set is kept the short
  way, a target another target holds whole dropped), `miss` (a click off
  the strips: nothing; with Shift, no change), `widen` (Escape) and
  `says` (what the pointer says). A set reduced to one target is that
  target and a rung again; nothing remembers that it was a set.
- **FX7.2. The address** of a choice is `app/placeAddress.ts`'s, shared
  by both shells: one place is its id, as before; a set is its targets'
  ids and its exceptions' ids marked "!", joined by commas
  (`/looks?for=porch-steps,shed-door`, `for=east-fence,!fence-e5`). A
  place's id never holds a comma or starts with "!". The same value
  goes in a try-on link's `?on=`, so a set made at a desk opens on the
  phone named as at the desk (`nameOf`, placeLine's "and") and is tried
  on exactly (`useSeed`: start, add, and the link's "met" and "wins").
- **FX7.3. The picture tells a click's Shift and a miss.** The press's
  pointerdown carries Shift (`HouseCanvas`, `house.tell`); a tap on no
  light is the renderer's `miss` event and `HouseStage`'s `onMiss`,
  told only while no taker holds the taps. The phone and the Workshop
  views pass no `onMiss` and ignore Shift.
- **FX7.4. The picture's marks.** Its chosen outline is what is chosen
  and only that; the highlight is the newest hand's: the strip the
  keyboard walked to while a key moved last, else what the pointer
  would choose, add or take out.

### The studio's left column (FX10)

- **FX10.1. One left column, always there.** `Studio.tsx` draws one
  column (`id` `studio-left-column`, `data-left-column`) the whole
  height of the studio at its left, of one width (`--col-w`: 356 px,
  from 1280 px `clamp(356px, 25vw, 380px)`). It holds Looks at rest, the
  command bar's panel while the bar is open, and otherwise what is open
  (a look's settings, Why is it dark?, a light's card); what it holds
  changes in place. The upper band's padding (`--left-room`) and the
  stack's margin (`--stack-left`) are the column's room whatever it
  holds, so a click on a look or a row moves neither the picture nor
  the stack (it replaced FX2d's settings column at the right and the
  Looks panel in the band, which together moved the picture 367 to
  387 px at a click). The column is first in the Tab order, after the
  screen's heading.
- **FX10.2. Hidden, and laid over.** The button at the start of the top
  bar's slot (`LeftToggle`, `aria-expanded`, `aria-controls`) hides
  the column; the choice is `leftPanel` in the device's settings
  (`app/device.ts`, on by default), kept across reloads. Hidden with
  nothing open the column is `away` (moved out past the window's edge,
  then `visibility: hidden`, out of the Tab order and the names);
  with something open it is `over`: laid over the left of the picture
  and the stack, opaque, which keep their boxes. Over the stack
  (`Stack`'s `covered`) the names' column and the pill beside it are
  inert, the rows' counts are drawn right of the column, the names'
  arrows go past a name the column covers, and the chosen row's menu
  button is portaled into the panel's head beside Close (`menuAt`);
  under 1280 px the key's line under the picture starts right of it.
- **FX10.3. The slide.** Only the button moves the picture and the
  stack. Its press records where the stack, the band's padding and the
  column are drawn; the commit's layout effect holds each there through
  the studio's custom properties (`--held-*`, `--dur-slide: 0s`) for two
  animation frames, then lets go, and the transitions run from there
  (`--dur-collapse`, `--ease-out`): the stack by its transform, laid
  out once at its new width, the picture by its band's padding, laid
  out and drawn at each width (`house.ts`'s `resize()` draws at once,
  since a buffer resized is cleared). The new layout is read
  untransformed (the stack's offset), so a press during a slide or its
  held frames starts the next from where things are drawn. A part of the
  column laid over that goes is copied as drawn (`Ghost`, inert, no ids)
  for its slide out, and dropped at its end. Reduced motion is read from
  the token (`styles/motion.ts`'s `collapseMs`), never from the held
  0 s: then nothing slides. Nothing waits on a slide; `data-sliding`
  marks one, as a state.
- **FX10.4. A try-on takes only the stack's row from the picture.** The
  cool frame is drawn over the picture's edge, and the label and hold
  chip over its top left (from 1280 px; under the key laid over the top
  there). Under 1280 px the key's line is under the picture and on one
  line (`HouseStage`'s `keyOneLine`: whole entries, then "N more"; the
  line 44 px whatever it holds), the hold chip at its start, so a
  try-on's longer key words and the chip take no height.
- **FX10.5. The stack's key names every mark the stack draws** (T-main).
  With a column beside or over the stack (`Stack`'s `column`) its title
  keeps one line, and on it the key draws its marks in their order for
  as many as fit whole, then "N more" (`data-key-more`), which opens the
  whole key in a sheet (`data-stack-key-all`; Escape gives the keyboard
  back to it); reserved places only where every mark is drawn
  (`stack.ts keyOnOneLine`). The fit measures a hidden copy of every
  entry and of the widest "N more" (`data-stack-key-copy`), never what
  is drawn, and runs again whenever the marks, the reserved places or
  the column change, as well as on the title's resize and the fonts: so
  what is drawn goes by the widths and the marks alone, never by when a
  refit came (before, it ran only on the model's key, and Dimmed, which
  the stack adds from the dimmers, was drawn until the next refit took
  it away). A key that wrapped on a row of its own before the column
  opened stays so and draws every mark. Where "N more" has no room
  beside the Dimmers button's words, the button says fewer, a step at a
  time: "Dimmers · N%", then its level alone beside its dimmer icon,
  with all of them its spoken name (`stack.ts keyRow`; the button's
  widths worked out from its own font, never from which words it
  draws); only where even that leaves no room does the
  key take a row of its own (at 900 px and 130% text such a row left
  the rows' window no row). The whole key's sheet belongs to one address
  and one chosen row still drawn: either changing (another screen in
  the studio, the chosen look taken off by another hand) closes it, and
  the keyboard goes back to "N more" if it is still there, else to the
  screen's heading (`kit/dialog.ts followDialog`).

### Undo and Redo as keys (FX11)

- **FX11.1. No control; the keys and one line.** The owner's decision:
  Undo and Redo have no button or row anywhere. At a desk Ctrl Z undoes
  and Ctrl Shift Z or Ctrl Y redo, where the studio's table has them
  (`studio/keys.ts`, unchanged): in the studio through `useKeys.ts`, in
  the show editor through `useShowKeys.ts`, on the other desk screens
  (the Workshop's pages, a page not found) through the
  shell's `useStepKeys` with a neutral context. Each calls `pressUndo` or
  `pressRedo` (`studio/StepLine.tsx`), which press the line on screen.
  The phone's shell has none of them.
- **FX11.2. What a key does** is `app/undoing.ts`'s `keyPress`: nothing
  while an earlier key's answer or question is open; the link's reason
  while it is not live; else the step the screen offers
  (`undo_step` / `redo.step`, read as committed) is sent through `act`,
  so its answer is settled. With no step it says "Nothing to undo",
  "Nothing to redo", or after a restart `restartedUndo`. `answered`
  turns the outcome into the line's words in the server's (`undo_full`):
  done, refused (`changed` is said once its state is current, so that
  state does not end the line), unconfirmed, restarted; `needs_confirm`
  opens the kit's `ConfirmDialog` from the key, with the keyboard in it
  and Escape answering no, and its confirm sends the same step with
  `confirm`.
- **FX11.3. The line** (`HouseSteps`, `SaidLine`) stands in the top bar
  where the buttons stood, in a box of one width at every state
  (`DesktopShell.module.css`'s `.steps`), so nothing in the bar moves
  when a step or the line comes or goes. Its words are on one line, cut
  in the middle of the names they hold (`fitLabel`) and then by an
  ellipsis; the whole is on its tip (the pointer over it) and in a live
  region (`role="status"`), said again for each key even in the same
  words. It is said against this screen's undo list as first drawn
  (`offerOf`) and stands while that list is the same (`lineStands`): the
  screen's next change, an undo or redo, or a restart ends it; another
  screen's change does not. The show editor's line is the same
  `SaidLine`, standing while no edit has been sent since.

### Looks that start themselves (slice E8)

The schedule is `schedule.json` in the data folder: where the house is,
if it was set from the page, and the timed looks. `internal/schedule`
works out times and nothing else; `internal/uiapi/schedule.go` runs them.
Where the house is may also be given in `glowstack.yaml` (`location:
{latitude, longitude, time_zone}`, optional); the data folder's comes
first. With neither, a sunset start waits and says why.

- **E8.1. Wall time in the site's zone.** A time of day is read in the
  location's IANA zone (the server's own when it has none). A start in the
  hour a clock change skips goes on at the moment the clock jumps over it
  (2:30 am on the spring night is 3:00 am); one in the hour a change
  repeats goes on once, at the first. "For 3 h" is elapsed time from the
  start; "until 6:00 am" is the next time the clock reads 6:00 after the
  start (a clock skipping it: the jump). A start and an end that a clock
  change makes the same moment do not run that day. Days are the days of
  the week the start falls on; a sunset start's day is its sunset's. The
  noon-to-noon day (a "night") is 23 or 25 hours long on a change.
- **E8.2. Sunset, and the sunset rule.** Sunset is NOAA's (the sun's
  center 0.833° below the horizon), the one in the date's noon-to-noon
  day, to the minute; a start is the minute sunset plus its offset (±2 h,
  steps of 5 min) falls in. A sunset start with an end at a time of day is
  compared with that end inside its noon-to-noon day, before the "next
  time the clock reads it" rule: on a day it is not before its end, it
  does not run. `POST schedule/check` gives Save the stretches of the
  coming year on which that happens. Where the sun does not set that day,
  it does not run.
- **E8.3. A run goes on as a person's look does.** At its start the
  runner sends one command per run through the command transaction (no
  session, as `journal.ScheduleOf(id)`: kind `schedule`, label "Schedule",
  and the timed look's id), so the deadline is checked at the write, the
  history and the hub hear it, and every screen's undo items it overlaps
  are marked (decision 18). The look is the saved look as the library has
  it then (the layer owns it, decision 17), on top, owned `schedule`, with
  its brightness if the timed look sets one, for the run: a lifetime with
  an end (`Until`). It is never refused for what else is on: a collision
  is shown, not prevented.
- **E8.4. Its end is the schedule's.** `stack.Layer.Timed` marks the
  layer with its timed look and the end it was given, saved beside the
  layer in `state.json`. When the lifetime ends at that moment the history
  records the end as the schedule's; a lifetime someone changed since ends
  as the timer's. A frame that ends layers of several sources sends one
  event per source.
- **E8.5. A run keeps its own lifetime.** Changing a timed look, switching
  it off or removing it changes nothing on the house: a look a run put on
  ends when it was going to, and a person can adjust it or take it off
  sooner. Saving, or switching on, arms the timed look from that moment:
  a start before it is neither run nor missed ("First runs …").
- **E8.6. A missed start is not made up.** The runner wakes at the next
  start and at least every 30 s, and ticks at the app's clock (a test's
  manual clock). A tick puts on each run whose start fell after the latest
  moment ticked and no later than now, if it is no more than a minute
  late; one later than that (the clock set forward, the machine asleep) is
  missed. The minute, both its ends, is checked again at the run's commit
  by one reading of the clock then (E8.9): a run that waited past it is
  missed, and one whose clock went back before its start is found again
  when its time comes. The first tick of a run of Glowstack counts from its start, so
  a start while it was down is missed and nothing lights after a restart
  until the next start; a look a run put on before the restart comes back
  with `state.json` and ends at its own end. A clock set back puts nothing
  on twice: each run goes on at most once in a run of Glowstack. Two runs
  in one tick go on in order of start, then of the schedule's order, each
  its own command. A command from elsewhere in the same second is applied
  in the order it arrives; nothing waits for the schedule, and a WLED
  device editing a look it has does not move it. The runner sleeps on
  the app clock's timers, so a test's manual clock drives it; one tick at
  a time.
- **E8.7. What ran is read from the record; what is to come is worked
  out.** A run's put-on in the history carries the run's own start and
  end (`journal.Entry.Run`, from `stack.Timed`), so a night lists each run
  that went on as it went on, whatever has happened to its timed look
  since (changed, removed, a restart), with whether the look it put on is
  on (the `house` topic says whether it shows; no second coverage
  calculation) or the change that took it off, by whom and when. Runs
  that did not go on, and those to come, are worked out from the timed
  looks as they are now: upcoming, missed, does_not_run, waiting,
  switched_off, unknown. Why a start was missed is kept for the run of
  Glowstack it happened in (and let go a week later); for a start before
  this run began, it says it did not go on and that why was not kept. The
  history keeps a week (at most 5,000 changes), which is how far back a
  past night can be shown; beyond it a run reads `unknown`.
- **E8.8. The schedule's commands change only `schedule.json`.**
  `schedule.save`, `schedule.switch`, `schedule.remove` and
  `schedule.locate` run outside the house transaction, as the library's
  do: one replace (`storage.Replacer`), the deadline checked last before
  it, a hand edit since the file was read refused (`schedule_changed`; a
  reload reads it), a file that does not load never written over
  (`schedule_unreadable`, and nothing in it runs). Each is a step of the
  screen's undo of its own (never part of a group), with a sticky mark on
  the timed look (`timed:<id>`) or the location; undo asks when another
  source has changed it since, puts back only the fields the step changed,
  and arms a timed look it brings back on from that moment. A screen's
  change to a timed look names the `rev` it showed (decision 19). The
  history records each (`what: "timed"`). Before any write, by a command
  or an undo, the whole document it would leave is read as the loader
  reads it: one that would not load (an undo putting back a start equal to
  another screen's new end, a 201st timed look) is refused and nothing is
  written. Each timed look keeps an order key (`order`), which the file
  lists them by and which decides, of two starting in one minute, which
  goes on top; undo brings one back at its own key, so collisions win as
  before. A key is never given twice: the file keeps the largest given
  (`order_mark`), raised at every write to cover the keys it replaces. Deleting a saved look does not remove the timed looks that name
  it: each then reads that its look is not in the library, and its starts
  are missed with that reason.
- **E8.9. The data gate for the file, a published value for everyone
  else** (decision 25 in the build's records). Everything that reads or
  writes `schedule.json` holds the data gate (`App.LockData`): the
  schedule's commands, their undo included (the command path takes it for
  the whole of the command and lets it go before anyone is told), and
  every reload and the mount (`loadSchedule` takes an `app.Held`; at a
  reload through `App.OnReloadHeld`), written through the shared
  `Held.Keep` (K1.2). The schedule's own
  mutex is a publication lock: it guards the published document, the
  bytes it was read from, its error, the site worked out with it (the
  location and zone, published with the document), a generation, and
  the runner's bookkeeping, and is held for memory work only, never
  across a file read, write or sync; nothing but the marks' lock is taken
  under it. A write, gate held throughout: read the published document
  and decide from it (the version named, undo eligibility, validity, what
  is replaced); `Replace` with the deadline last and no other lock held;
  publish and mark other screens' items under the publication lock;
  register its own undo item; let the gate go; then tell the history and
  the hub. A reload reads the file under the gate alone, then publishes,
  marks what changed (by value) and moves the generation. So a reload is
  wholly before or wholly after a write and its mark. The frame loop's
  history listener and a due start holding the house's locks wait on
  memory only, never on a disk. A due start is worked out again from the
  published schedule inside its transaction and goes on only if it is the
  same run; its commit check, in the house guard after every wait and
  with nothing after it that can wait on a disk, is the generation (else
  `moved`: worked out again outside the house's locks, with its own
  window and the arrival of its first attempt, at most three times), then
  one reading of the app's clock: before its start is *early* (neither
  fired nor missed; found again when its time comes), past its minute or
  at or after its end is *late* (missed, with the reason). The command
  deadline is from one arrival, never renewed by a retry; the look's end
  is the run's own. The order of the locks is: the command lock, the data
  gate, the dimmers', the stack's, the schedule's publication lock, the
  marks'. A schedule command holds the command lock while it syncs, so
  other commands can queue behind it; one queued past its deadline is
  refused, never applied late.

### The socket

The contract between the server (`internal/uiapi`: `sessions.go`,
`hub.go`, `topics.go`, `socket.go`) and the client (`ui/src/api/`). The
wire types are `uiapi.SessionRequest` to `uiapi.AckMessage` in
`types.go`, generated into `types.gen.ts`.

**1. A session.** `POST /api/ui/v1/sessions` with
`{"device", "name", "resume"?}`. `resume` is the session this tab had
(kept in `sessionStorage` under `glowstack.session`, with the boot it
came from). The reply is `{"session", "screen", "boot", "resumed"}`.
`resumed` false for a tab that had a session means the server restarted
or forgot it (kept 24 hours without a socket, at most 64): its try-on and
undo are gone, and the screen says so. The client asks again before every
socket it opens, so a restart is always noticed there.

**2. The socket.** `GET /api/ui/v1/ws?session=S`, relative to the API, with
`wss:` when the page is `https:`. If S already has a socket, the server
pings it (after its frame on the way is acknowledged, up to 3 seconds,
F3b.9) and waits up to a second: if it answers, this is a second tab and
gets a new session; if not, it is closed (4409) and this socket takes S
over. Every socket gets a new `epoch` for its session. Behind a reverse
proxy, the proxy must pass the browser's `Host` (Caddy does by default;
nginx needs `proxy_set_header Host $host`): the server compares it with
the page's `Origin`, and refuses the socket (403) when they differ.

**3. Messages from the server**, text unless said:

| Message | When | Holds |
|---|---|---|
| `state`, `first: true` | first on every socket | `session` and `screen` (the client stores this session: a duplicated tab's is new), `epoch`, `v`, `gen`, every watched topic, no changes |
| `state` | when a watched topic changes or a change is recorded | `v`, `gen`, `epoch`, the topics that changed (each whole), `changes` since the socket's last message |
| `watching` | answering each `watch`, and after a reload | `gen`, `topics`, `fps`, `show`, `count`, `ranges`, `unknown` |
| binary | a new frame, at most `fps` a second, after the last was acknowledged | the live map's frame message (`internal/frames`) for `ranges` |
| `pong` | answering a `ping`, after any pending state and ahead of frames | `n`, the ping's number, and `at`, the hub's monotonic clock in ms (section 8) |

Topics are `server`, `house`, `strips`, `dimmers`, `looks`, `presence`, `power`; a
socket watches all of them until it says otherwise. `v` is one counter for
the whole server: two screens holding the same `v` hold the same topics.
On one socket `v` never goes down. A state message is never held behind
more than one frame (F3b.3). A `pong` is the only message that says the
link is live, and only for a ping sent after the client's last
uncertainty (section 8). Each change carries the `v` it was listed at and its
source (`{kind, label, screen?}`); when it is listed the state already
holds its effect, from this message or an earlier one, but the look it
names may since have changed again or gone (F3b.2). A socket that was
busy gets several versions in one message, each change with its own `v`.

**4. Messages from the client**: `{"type":"watch","topics":[…]|null,
"frames":{"fps","show","areas"}|null}` replaces what it is sent (`topics`
null keeps the socket's set, which is every topic on a new socket;
`frames` null, or `fps` 0 when the page is hidden, sends none; `fps` is
capped at 20), and is sent again on every new socket. The page's client
always sends a list: its `watch({topics: null})` means every topic, by
name, so it means the same on every socket.
`{"type":"ack","frame":N}` is sent for every frame as it arrives; without
it no further frame comes. `{"type":"ping","n":N}` asks for a `pong`
(section 8): every 0.5 s, and at once on every uncertainty.

**5. Closing.** The server closes with 4404 for a session it does not know
(the client asks for a session again at once), 4429 when 16 screens are
open (the client shows the reason and tries every 10 s), and 4409 when
another socket took the session over because this one did not answer in
time (F3b.9): the client says its session was lost and asks for a new
one, without `resume`. The server drops a socket that stops answering
its pings (every 5 s, 5 s to answer) or a write (10 s). The client
drops one whose pings go unanswered: Checking for 1.5 s, then Lost
(F3b.8). None of this is logged above debug.

**6. When the socket is lost**, closed by either side or Checking for
1.5 s with no counted pong, the store's status is `lost` at once (the shells read it
through `useLink()`, F4a.6) and every control that changes the lights is
disabled; nothing is queued, and nothing is sent when the link is back
but the request for a session and the screen's `watch`. The client tries
again after 1, 2, 4, 8, then every 10 seconds (step 1, with its 5 s
limit, then step 2), and at once when the page is shown again or the
device comes back online (`nudge`, F3b.11). The new socket's first
message replaces everything the store held; there is no replay. A
command made under the old epoch, or one outside the hub's deadline
(F3b.10), is refused `stale` and not remembered, so trying the same
command id again with a new stamp can succeed, and a command that did
take effect answers a repeat with its first reply (F3b.6, F3b.10).

**7. A look's place in `house`.** Each id of the set is a `PlaceRef`
with its name and whether the site document lists it. An id it does not
list (a strip's own `run:…`, a bookkeeping area) is named from the strip
or the id, and the look's `spans` are always the exact lights of the
whole set, from the engine, so the client draws any look the same way.
The place's `name` is said with those same names ("Shed, except Tower",
"Everything"), never an id.

**7b. What `house` and `looks` say about each look** (E2.2, E3a.1,
E3c.1). Each look in both carries its `About`: `line`, `tags`, `main`,
`travel_kind`, `moves`, `see_through` and `described`. Each look in
`house` also carries `showing`, `hidden_by`, `cells` and `covered` (one
each per column of the site document's `columns`) and `not_showing`.
`house` is rebuilt on every change to the stack, on every dimmer change,
once a second (the controllers' health changes with no event) and when a
sample of the composition lands (twice a second, E3c.3), and published
only when it changed, so it is not resent while nothing changes.

**7a. Delivered brightness: the `power` topic** (E3b.1, E3b.2). A
seventh topic. `power.looks` lists, by id, each look the latest sample
has a figure for: `delivered`, how bright the house shows it where it
alone sets the light (brightness, dimmers and power limit), and `held`,
null unless the power limit lowers that, with a line true of the light
sent. `power.controllers` is each controller's scale. All are whole
percent, as 0 to 1. New figures are published only when a sample, every
0.5 s, changes them, never because `house` changed, so at most twice a
second, and they lag a drag by about half a second. A screen that starts
watching `power` gets the current figures at once, as for any topic. A client
watches it and joins it to `house` by look id.

**7b. The `calibration` topic** (E6). Sent only to a screen that
watches it (`watch` with it in `topics`): the shared calibration session
(`calibrate.State`) and the server's practice mode, in which a confirm
saves nothing. Commands: `cal.aim`, `cal.start`, `cal.stop`, `cal.keep`,
`cal.nudge`, `cal.set` (a light from 1), `cal.side`, `cal.confirm`,
`cal.skip`, `cal.out` (a light out, or working after all), `cal.dark`,
`cal.restore`, `cal.pass`, `cal.back`, `cal.undo` and `cal.photo`. They
go through the command transaction (admitted, remembered by id, checked
against the deadline just before the session changes anything) but run
outside the house transaction, since the session writes `anchors.yaml`
and reloads itself (`command.direct`).

**7c. The Workshop's `health` topic** (E5.1 to E5.7). Sent only to a
socket whose watch names it; its type is `WorkshopTopics.health`. Every
controller the config has, in one of four states, never dark because it
stopped answering, with its lit strips (`lit`, null when not known); the
needs-you cards (five kinds, `late_frames` the fifth); frames (each
controller's slow sends and frames sent, the house's overruns and frames
drawn, over the window); power; strips by condition. W5b.4 says what
each figure is read from. It changes about once a second.

**7d. The Workshop's `schedule` topic** (E8.1 to E8.9). Sent only to a
socket whose watch names it; its type is `WorkshopTopics.schedule`: where
the house is and whose that is, the zone times are read in, the timed
looks with their `rev`, sentence, next run and any problem, tonight's
noon-to-noon day with its sunset and each run's status, and how far back
the history goes. `GET schedule/night?date=` gives another night;
`POST schedule/check` reads a draft for Save without changing anything.
Commands: `schedule.save`, `schedule.switch`, `schedule.remove`,
`schedule.locate`. A run's put-on and end are ordinary `put_on` and
`expire` changes whose `by` is `{kind: "schedule", label: "Schedule",
timed}`.

**8. Time, and what proves the link is live** (`decisions.md`, section
8, in the records). The only evidence that the link is live is the
hub's answer to a numbered ping this client sent, counted from when the
ping was **sent**, on the client's monotonic clock. Reading a message of
any kind, a buffered pong included, proves nothing. Every duration is
measured on a monotonic clock, each on one side only: the client's
`performance.now()`, the hub's monotonic clock in Go. The wall clock
(`Date.now()`) is read for the time of day the reconnecting bar shows,
and as a tripwire that can only close the gate.

*The protocol.* The client sends `{"type":"ping","n"}`, `n` counting up
from 1 on each socket, every 0.5 s and at once on: a new socket, a
resume (`pageshow`, `resume`), the page shown again, or the tripwire
(the wall clock running 2 s further than the monotonic clock between two
checks). A late timer check pings as the timed ping does, and is no
uncertainty: the monotonic clock ran through it, so the evidence's age
stays exact. The hub answers
`{"type":"pong","n","at"}`, `at` being its monotonic clock in ms since it
started, after any state that was pending and ahead of frames, and keeps
the pongs it sent on that socket. Each of those events except the timed
ping is an **uncertainty**: it closes the gate and raises a **floor** to
the number of the ping it sends, so only a pong to a ping sent after it
counts. The newest **counted** pong is the client's evidence: its `n`,
its `at`, and when its ping was sent.

*The gate* is open only while the newest counted ping was sent less than
3 s ago. It is evaluated on a 0.25 s check and again at every press
(`stamp()`), so a late timer delays only what is drawn.

*Two states a person sees.* **Checking**: the gate is shut ("Connecting
to Glowstack…" under a control) and nothing else changes; a new socket
and every uncertainty start here. **Lost**: after 1.5 s of Checking
without a counted pong, the house grays and the bar says it is
reconnecting. The client keeps the socket and keeps asking on it, and a
counted pong opens the gate again; only after 5 s more of Lost with no
answer does it close the socket and start again (F3b.8). Further
uncertainty while Checking does not restart the 1.5 s.

| Quantity | Measured with | Suspended page (no JavaScript runs) | Late timers (each check late by D) | Clock jump, either way | New socket | Bound a person sees |
|---|---|---|---|---|---|---|
| Evidence age: since the newest counted ping was sent | Client monotonic, from the moment the ping was sent | Not measured; resuming is an uncertainty, so the old evidence no longer counts | Exact at every press; the drawn gate closes up to D late | Unaffected. Only a wall clock running more than 2 s ahead of the monotonic clock trips the tripwire (an uncertainty); a backward jump changes nothing, and the evidence stays valid until it is 3 s old on the monotonic clock | Starts with no evidence (Checking) | Live at most **3 s** after the last ping that was answered was sent, **3.25 s** with the 0.25 s check: so a link that dies while the page runs shows live for at most 3.25 s |
| Checking, until a counted pong | Client monotonic | – | Lost at the first check 1.5 s after Checking began | Unaffected | Checking from the start | At most 1.5 s, then Lost: the bar is up 4.75 s after a link dies on a running page, plus however late the page's timers run (measured 5.03 to 5.09 s with the machine's load average at 53) |
| Floor | A ping number, not a time | A resume raises it: pongs to pings sent before the stop, still buffered, never count, so a page resumed onto a dead link opens no control at all | A late check does not: a pong to a ping sent before it counts with its true age, on a clock that ran | The tripwire raises it | Set at the first ping | – |
| `at` in a pong | Hub monotonic, ms since it started; the client only echoes it | Unaffected | Unaffected | Unaffected | The hub's record of pongs is per socket | – |
| A command's stamp `{n, at, ago}` | The newest counted pong (`n`, `at`), and `ago`, client ms from sending that ping to the press | `stamp()` is null while Checking or Lost | Evaluated at the press | Unaffected | A pong from an older socket is not on the current socket's record | The hub refuses, on its own clock, unless `(n, at)` is a pong it sent on the session's current socket, `0 ≤ ago < 3000`, and `now − at ≤ 4000`. The deadline `at + 4000` is checked again at the moment a change is made (F5a). A press comes after its pong was answered, so `now − at` is never less than the time from the press, whatever the client's clocks did |
| Asking for a session | A 5 s timer (`setTimeout`) | – | A late timer gives up later; nothing is sent meanwhile | Unaffected | – | A try fails within 5 s plus D |
| The time the house looked like this | Wall clock, at the moment the link was lost | – | – | Shown as the clock reads; nothing depends on it | – | Display only |

*The bound, and its limits* (decision 8, item 7): a link that dies while
the page runs shows as live for at most 3.25 s; a page resumed onto a
dead link opens no control at all; while JavaScript or painting is
suspended there is no bound on what is drawn, and a phone whose monotonic
clock stops in sleep with no resume signal can show 3.25 s of enabled
controls, during which the hub still refuses. On a slow link the
evidence is a round trip old when it arrives and half a second older
before the next: a round trip under 2.5 s keeps the gate open; one from
2.5 s to just under 3 s alternates Open and Checking as answers arrive,
each Checking shorter than half a second, so it never goes Lost; one of
3 s or more never opens the gate, goes Lost and says so. That is by
design.

The hub's own check: it sends WebSocket pings every 5 s with 5 s to
answer, on Go timers, so it drops a socket whose client is gone within
10 s.

## Work not done yet, and where it goes

| Work | Package | Notes |
|---|---|---|
| More effects (`wave`, `fire`, WLED-exact ports) | `internal/effects` | One file per effect; add to `Register`. Keep WLED fx ids and names. Ported WLED code keeps WLED's copyright notice (see AGENTS.md). |
| WLED device extras | `internal/wled` | Playlists, nightlight, segment names and bounds, and HA's update entity are not supported (see design.md, "WLED devices"). |

Not assigned above:

- `max_stretch` and other flow diagnostics on the live map, beyond the
  values already stored in `layout.FlowInfo`.

## Running

```sh
go run ./cmd/glowstack --config examples/fictional/config \
  --data "$(mktemp -d)" --check     # print the summary and exit

# Render with no controllers; the live map is at http://127.0.0.1:8080/map/
go run ./cmd/glowstack --config examples/fictional/config --data /tmp/gs \
  --http 127.0.0.1:8080 --output=none

# With fake controllers on loopback (two terminals):
go run ./cmd/fakewled --from-config examples/fictional/config --base-port 40481
go run ./cmd/glowstack --config examples/fictional/config --data /tmp/gs \
  --http 127.0.0.1:8080 --loopback=40481
# then open http://127.0.0.1:40481/ and http://127.0.0.1:40482/ (the fakes)
# (examples/fictional/fake/fakes.yaml is a misconfigured variant: --config)

go run ./cmd/glowstack ctl push porch solid color=#ff5a00 for=30s
go run ./cmd/glowstack ctl layers    # or: glowctl layers; --server or $GLOWSTACK_URL
go run ./cmd/glowstack ctl cal start  # calibration: lights the first unmeasured anchor
go run ./cmd/glowstack ctl cal +10    # nudge; then: ctl cal confirm; ctl cal stop
go test ./...

# The fast check, as on each commit (see "The new UI"); the end-to-end
# tests on request (GLOWSTACK_E2E=1 or GLOWSTACK_E2E_ALL=1, with PLAYWRIGHT):
scripts/check.sh

# The new UI with hot reload, against fake controllers; prints the URLs:
scripts/dev.sh --busy   # the large site with its twelve standard looks on

# The review tools, on a running instance (scripts/dev.sh --built --busy)
# and on two commits; and the sweep on some routes, for the inner loop:
scripts/routes.sh http://127.0.0.1:PORT          # every screen's path
PLAYWRIGHT=… scripts/shots.sh main..HEAD /tmp/shots   # then /tmp/shots/changes.md
PLAYWRIGHT=… node ui/e2e/sweep/cli.mjs http://127.0.0.1:PORT --routes looks,look/*

# Zones' WLED devices on free loopback ports (addresses in the log), and
# the python-wled test (python3 -m venv /tmp/pywled-venv &&
# /tmp/pywled-venv/bin/pip install wled):
go run ./cmd/glowstack --config examples/fictional/config --data /tmp/gs \
  --http 127.0.0.1:8080 --wled-bind 127.0.0.1:0
go test ./internal/wled -run PythonWLED -v
```

The large development site (`examples/fictional-large`) by hand, with its
fakes and its standard looks (`scripts/dev.sh --busy` does all of this);
run it on a copy of its data folder:

```sh
cp -r examples/fictional-large/data /tmp/gs-large
go run ./cmd/fakewled --from-config examples/fictional-large/config \
  --base-port 40481 $(cat examples/fictional-large/fake/fakewled.flags)
go run ./cmd/glowstack --config examples/fictional-large/config \
  --data /tmp/gs-large --http 127.0.0.1:8080 --loopback=40481 \
  --wled-bind 127.0.0.1:0
GLOWCTL="go run ./cmd/glowctl" examples/fictional-large/busy.sh
kill -USR1 <fakewled pid>   # the awning stops answering; -USR2 brings it back
go generate ./examples/fictional-large/...   # after changing the generator
```

See README.md, "Try it", for a longer walk-through.
