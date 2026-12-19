# GlowScript Language & Runtime Specification (Draft v0.6)

**GlowScript** (`.glow`) is a unified scripting language for Glowstack. A single file format expresses:

1. **Leaf effects** — stateless per-pixel shaders (`fn pixel`), stateful simulations (`fn init` / `fn frame`), 2D/3D spatial/asset/text renderers, and stack post-processors (`below`).
2. **Composites** — effects that reference (`use` or `param effect`) and combine other effects (declaratively via `compose`, or imperatively inside `fn frame` and reusable combinators).
3. **Shows** — declarative multi-area, multi-mapping timelines (`timeline` / `act` / `cue` with optional keyframe `curve`s and compile-time `for`/`if` expansion) that lower directly to Glowstack's `effects.Show`, as well as reactive/branching shows written as stateful `fn frame` scripts.

Leaf effects and imperative `fn frame` composites/shows compile in-process (pure Go, zero cgo) to **WebAssembly** executed by **`wazero`** at native amd64/arm64 speed inside Glowstack's `distroless/static` container. Declarative `compose` composites and declarative `timeline` shows lower directly to Glowstack's native `effects.Composite` and `effects.Show` runtimes with zero Wasm overhead. GlowScript ships with a zero-configuration canonical formatter (**`glowfmt`**), modeled on `gofmt`.

---

## 1. Design Principles & Invariants

GlowScript is governed by four core language principles plus Glowstack's operational invariants:

1. **Zero-overhead — "you don't pay for what you don't use" (C/C++).** Declarative `compose` and `timeline` compile to native Go with zero Wasm overhead. Stateless `fn pixel` shaders keep partial-coverage culling and allocate no persistent/trail buffers. Per-pixel 3D coords, extra mappings, trail buffers, 2D/3D spatial grids, layout topology, compositor `below()` framebuffers, external audio/sensor snapshots, and stdlib math/noise/font tables are compiled or populated **only** when a script actually uses them.
2. **One obvious way to do things (Go).** One loop keyword (`for` — range, collection, condition, or unconditional; no `while`/`do`/`loop`), one local binding keyword (`var`; `const` is strictly for compile-time constants), one enum declaration form (`enum Name { ... }`), one slice/list constructor (`array(...)`), one color constructor (`color(...)`), one keyframe form (`curve(...)`), and one cue declaration syntax (`cue ...;` both statically and inside `timeline` loops).
3. **Easily parsable, formally unambiguous grammar — LL(2) (Go).** Every top-level declaration and statement starts with a distinct leading token. Shared prefixes are factored cleanly; there are no dangling-`else`, brace-vs-struct, or operator-vs-delimiter ambiguities.
4. **Progressive disclosure.** Simple effects require zero knowledge of advanced features: a 5-line shader sees only `meta`, `param`, and `fn pixel`; a fixed-size `array(n, false)` needs no explicit `cap:`; a declarative `timeline` needs no functions. Complexity layers in smoothly as effects grow toward dynamic lists, 2D/3D spatial rendering, assets/text, topology, post-processing, combinators, keyframes, and reactive shows.
5. **Native Glowstack semantics.** Linear-light RGBW + alpha (`color`), physical coordinates (`u`, `x, y, z`, `dl`, `stretch`, `spill`, `run`), all Glowstack `render.ParamType` schemas, anchored speed/rate motion (`moves`, `reach`, `travel`, `travel_since`, `way`), `Gaps` coverage rules, and WLED slider bindings are first-class.
6. **Safe by construction.** No raw pointers, bounds-checked indexing, compiler-injected deterministic execution fuel, bounded linear memory with explicit instance cleanup (`io.Closer`), and `ShowCopy` pinning so editing a show never glitches active house lighting.
7. **One canonical format.** `glowfmt` is deterministic, single-pass fixed-point idempotent, comment-preserving, and requires no configuration flags.

---

## 2. Lexical Structure

Source files are UTF-8 encoded without a BOM. Line endings are normalized to LF (`\n`).

### 2.1 Whitespace and Comments

- **Whitespace**: space (`U+0020`), tab (`U+0009`), carriage return (`U+000D`), and line feed (`U+000A`). Whitespace separates tokens; it is significant only insofar as a `quantity_lit` contains no internal whitespace (see §2.3).
- **Doc comments**: `///` (followed by a character other than `/`, or end of line) through end of line. Immediately preceding a top-level declaration or `param`, it attaches documentation to that item.
- **Line comments**: `//` (including `////...`) through end of line.
- **Block comments**: `/* ... */` (non-nesting).

### 2.2 Identifiers, Predeclared Names, and Keywords

```ebnf
ident       = ( letter | "_" ) { letter | digit | "_" } ;  (* excluding bare "_" *)
underscore  = "_" ;                                        (* standalone wildcard token *)
letter      = "A".."Z" | "a".."z" ;
digit       = "0".."9" ;
hex_digit   = digit | "a".."f" | "A".."F" ;
```

**Reserved keywords** (cannot be used as standalone variable/function names; allowed as `field_name` in record keys, `param` names, and `.field` / WLED path segments):

```text
act       area      as        asset     bool      break     compose
const     continue  cue       curve     else      enum      false
fn        for       if        in        mapping   match     meta
param     return    state     struct    timeline  true      use
var       wled
```

**Predeclared type names** (NOT reserved keywords — live in the predeclared scope like Go's `int`/`string`, so `param color color = #ffa000;`, `return color;`, `vec3(12m, 25m, 0.9m)`, and `param palette palette = "Default";` are all valid):
- **Scalar & domain value types:** `i32`, `i64`, `u64`, `f32`, `f64`, `string`, `color`, `vec2`, `vec3`, `length`, `palette`, `effect`, `speed`, `duration`, `rate`, `density`, `fraction`, `angle`, `seed`.
- **Host runtime struct/enum types:** `Frame`, `Pixel`, `Strip`, `Way`, `BlendMode`, `RunInfo`, `WallTime`, `Audio` (user `struct`/`enum` declarations may not redeclare these predeclared host type names).

*(Namespaces & shadowing: GlowScript maintains separate **type** and **value** namespaces. Type annotations and `param` type slots resolve in the type namespace; expressions and bindings resolve in the value namespace. A `param` or local variable named `color` or `seed` shadows any predeclared value binding of that name, while `color(...)`, `vec2(...)`, `vec3(...)`, and struct names still resolve as type constructors when immediately followed by `(`. `bool`, `asset`, `area`, and `mapping` are reserved keywords that are also accepted as explicit terminals in `Type` and as `field_name`.)*

**Contextual keywords** (recognized only in their specific grammar production, otherwise ordinary `IDENT`):
- `meta`: `id`, `name`, `tags`, `main`, `show`, `coords`, `gaps`, `stateful`, `reads_below`, `fuel`, `memory`, `u`, `xy`, `index`, `pixel`, `when`, `never`, `always`, `auto`
- `wled`: `fx`, `name`, `auto`, `sx`, `ix`, `c1`, `c2`, `c3`, `o1`, `o2`, `o3`, `pal`, `col0`, `col1`, `col2`, `linear`, `exp`, `log`
- `param` attrs: `doc`, `measure`, `flow`, `physical`, `min`, `max`, `moves`, `unsigned`, `reach`, `default_palette`, `colors`
- `timeline` / `cue` / `compose` / `curve`: `length`, `loop`, `hold`, `rate`, `on`, `via`, `at`, `for`, `fade`, `blend`, `opacity`, `brightness`, `reverse`, `ease`

**Field/record names (`FIELD_NAME`):**
In `RecordBlock` keys (`ParamPath`), `ParamPath` segments (`a.<FIELD_NAME>`), `StructField` names, `EnumDecl` variants, `CueName`, and postfix member access (`.<FIELD_NAME>`), **any `IDENT` or reserved keyword except `true` and `false`** is accepted. Top-level `ParamDecl` names use `IDENT` (never reserved keywords) so every declared parameter can be read directly in expressions and `HostPred`. This guarantees 100% compatibility with all existing Glowstack parameter names (`color`, `palette`, `length`, `loop`, `for`, `at`, `min`, `max`, `seed`, `mapping`).

### 2.3 Literals

#### Numeric and Quantity (Unit) Literals

Numbers require a leading digit (`.5` is a lexical error; write `0.5`). Underscore separators may appear only between digits (`1_000`, never `1_` or `1__2`). Hex literals (`0x...`) may not carry a unit suffix or decimal exponent.

Units attach directly to a decimal numeric literal with **no intervening whitespace**, and may be chained with `/[num]unit` with **no intervening whitespace** to form arbitrary compound quantities. A unit segment without an explicit number implicitly means `1` of that unit:

- `15ft/s` → `15ft / 1s` (`4.572 m/s`)
- `15ft/2s` → `15ft / 2s` (`2.286 m/s`)
- `60s/m` → `60s / 1m` (`60 s/m`)
- `5ft/s/s` → `5ft / 1s / 1s` (`1.524 m/s²`)
- `0.5/s` → `0.5 / 1s` (`0.5 s⁻¹`)
- `2/m/s` → `2 / 1m / 1s` (`2 m⁻¹s⁻¹`)
- `1px/8s` → `1px / 8s` (`0.125 px/s`)

```ebnf
dec_digits   = digit { [ "_" ] digit } ;
hex_digits   = hex_digit { [ "_" ] hex_digit } ;

int_lit      = dec_digits
             | "0x" hex_digits ;

float_lit    = dec_digits "." dec_digits [ exponent ]
             | dec_digits exponent ;
exponent     = ( "e" | "E" ) [ "+" | "-" ] dec_digits ;

dec_num      = float_lit | dec_digits ;

unit_suffix  = "m" | "cm" | "mm" | "ft" | "in" | "px"
             | "ms" | "s" | "min" | "h"
             | "deg" | "rad" | "turn"
             | "hz" | "rpm" ;

unit_div     = "/" [ dec_num ] unit_suffix ;

quantity_lit = dec_num unit_suffix { unit_div }
             | dec_num unit_div { unit_div } ;
```

**Lexical rules for `quantity_lit`:**
1. A `quantity_lit` contains **no whitespace** anywhere inside it, and each `unit_suffix` must not be immediately followed by an identifier character (`letter | digit | "_"`).
2. A decimal exponent (`1e-2`, `1e3`) takes priority over unit suffixes before scanning a unit (`1e-2m` is `0.01m`).
3. Binary division by a variable named `s` or `m` (or a call like `1 / min(a, b)`) is written with spaces (`1 / s`, `dist / m`). Bare numeric fractions (`1/2`) have no `unit_suffix` and lex as `INT_LIT`, `/`, `INT_LIT`. When a `quantity_lit` causes a syntax or type mismatch (e.g. `1/min(a, b)` or `2/s` where a scalar/variable was intended), the parser/checker emits a targeted hint (`"write '2 / s' with spaces for division"`).
4. Note for YAML migration: Glowstack YAML `"1/60 m"` means `(1/60) m`, whereas GlowScript `1/60m` means `1 / (60m)`; write `(1.0 / 60.0) * 1m` or `0.01667m` in GlowScript.
5. An unrecognized immediately-attached identifier suffix on a number (e.g. `10foo`) is a lexical error. Zero divisors inside a `quantity_lit` (e.g. `15ft/0s`) are a compile error.
6. **Range `..` and dot-path segments:** Lexing `0..n` uses 2-character lookahead so `0` followed by `..` lexes as `INT_LIT(0)`, `..` (never `FLOAT_LIT`). Immediately following a single `.` (never `..`), digits lex as `INT_LIT` rather than scanning a `.` into a `FLOAT_LIT`, so `a.0.1` in `ParamPath` tokenizes cleanly as `IDENT`, `.`, `INT_LIT(0)`, `.`, `INT_LIT(1)`.

#### Color Literals

`#` is reserved exclusively for color literals (matching `internal/units/color.go`):

```ebnf
color_lit   = "#" hex6 [ "/" hex2 ]
            | "#" hex8
            | "#" hex3 ;
hex2        = hex_digit hex_digit ;
hex3        = hex_digit hex_digit hex_digit ;
hex6        = hex3 hex3 ;
hex8        = hex6 hex2 ;
```

Color literals are authored perceptual 8-bit values. The lexer scans all contiguous `[A-Za-z0-9_]` characters after `#` (and after an optional `/`) and validates exact hex lengths `{3, 6, 8}` (and `2` after `/`), so malformed tokens like `#1234` or `#ff00aa/cc0` are immediate lexical errors rather than splitting into adjacent tokens. At runtime they decode with `DecodeGamma = 2.8` to linear-light `color` (`a = 1.0`). In `param` defaults and `wled` metadata, GlowScript also retains the authored `units.Color` representation (preserving `HasW` for `#808080/00` vs `#808080` across YAML/API/WLED round-trips).

#### String Literals

```ebnf
string_lit  = '"' { string_char | escape_seq } '"' ;
string_char = /* any UTF-8 scalar except '"', '\', LF, CR */ ;
escape_seq  = "\" ( '"' | "\" | "n" | "t" | "r" ) ;
```

### 2.4 Operators and Punctuation

```text
+   -   *   /   %   &   |   ^   ~   <<  >>
&&  ||  !   ==  !=  <   <=  >   >=
=   +=  -=  *=  /=  &=  |=  ^=  <<= >>=
..  ..= ->  =>  :   ;   ,   .   (   )   [   ]   {   }
```

- **Logical operators** (`bool`): `&&`, `||`, `!` (short-circuiting for `&&` and `||`).
- **Bitwise operators** (`i32`, `i64`, `u64`): `&`, `|`, `^`, `~`, `<<`, `>>` (and compound assignments `&=`, `|=`, `^=`, `<<=`, `>>=`). Bitwise operators bind tighter than comparisons (`==`, `!=`, `<`, ...) so `flags & 1 == 0` parses as `(flags & 1) == 0`.

---

## 3. Formal Grammar (EBNF)

Notation: `[ X ]` = optional, `{ X }` = zero or more, `X | Y` = alternation, `'...'` = terminal, `UPPER_CASE` = lexical token from §2.

Trailing commas are accepted in all comma-separated lists via the helper rule:
```ebnf
(* CommaList(X) = X { ',' X } [ ',' ]  — parsed with 1-token lookahead past ',' for closing delimiter *)
```

### 3.1 Module Structure

```ebnf
File         = { TopDecl } EOF ;

TopDecl      = MetaDecl
             | WledDecl
             | ParamDecl
             | StructDecl
             | EnumDecl
             | UseDecl
             | AssetDecl
             | AreaDecl
             | MappingDecl
             | ConstDecl
             | StateDecl
             | ComposeDecl
             | FnDecl
             | TimelineDecl ;
```

### 3.2 Metadata and WLED Bindings

Module-level documentation is attached via a leading `///` doc comment on `meta { ... }` (there is no duplicate `doc:` field inside `meta`).

```ebnf
MetaDecl     = 'meta' '{' { MetaField } '}' ;
MetaField    = ( 'id'          ':' STRING_LIT
               | 'name'        ':' STRING_LIT
               | 'tags'        ':' '[' [ CommaList(STRING_LIT) ] ']'
               | 'main'        ':' '[' [ CommaList(STRING_LIT) ] ']'
               | 'show'        ':' BoolLit
               | 'coords'      ':' CoordsSpec
               | 'gaps'        ':' GapsSpec
               | 'stateful'    ':' ( BoolLit | 'auto' )
               | 'reads_below' ':' BoolLit
               | 'fuel'        ':' INT_LIT
               | 'memory'      ':' INT_LIT
               ) ';' ;

CoordsSpec   = CoordClause { ',' CoordClause } ;
CoordClause  = CoordKind [ 'when' HostPred ] ;
CoordKind    = 'u' | 'xy' | 'index' | 'pixel' ;
HostPred     = HostAnd { '||' HostAnd } ;
HostAnd      = HostAtom { '&&' HostAtom } ;
HostAtom     = [ '!' ] ( '(' HostPred ')'
                       | IDENT [ ( '==' | '!=' ) ( '.' FIELD_NAME | BoolLit ) ] ) ;

GapsSpec     = 'never'
             | 'always'
             | 'when' HostPred ;

WledDecl     = 'wled' '{'
                 'fx' ':' ( INT_LIT | 'auto' ) ';'
                 [ 'name' ':' STRING_LIT ';' ]
                 { WledBinding }
               '}' ;

WledBinding  = WledSlider '->' ParamPath [ WledCurve '(' ConstExpr ',' ConstExpr ')' ] ';' ;
WledSlider   = 'sx' | 'ix' | 'c1' | 'c2' | 'c3' | 'o1' | 'o2' | 'o3'
             | 'pal' | 'col0' | 'col1' | 'col2' ;
WledCurve    = 'linear' | 'exp' | 'log' ;
ParamPath    = ( FIELD_NAME | STRING_LIT ) { '.' ( FIELD_NAME | INT_LIT | STRING_LIT ) } ;
(* STRING_LIT allows hyphenated or numeric-leading cue names like "solid-2".color or "1".2.color;
   first segment forbids bare INT_LIT so 1.2 never lexes as FLOAT_LIT; glowfmt unquotes segments valid in their position *)
```

> **`CoordsSpec`, `GapsSpec`, and `WledDecl` host semantics:**
> - Because `HostPred` is restricted to parameter boolean/enum checks and separated by `,` in `CoordsSpec` (no trailing comma), Glowstack evaluates `CoordsOf(v *Values)` and `LeavesGaps(v *Values)` directly on the host without instantiating Wasm. Static `Def.Coords` (returned by `CoordsOf(nil)` and `/api/v1/effects`) evaluates `CoordsSpec` against each parameter's default value (matching `noise.go:27`).
> - Omitting `wled { ... }` sets `Def.WLED = nil` on leaf effects (preserving the 16 `240..255` custom WLED slots for `burst`/`bulbs`/`spatial-field`); declarative `timeline` shows and `wled { fx: auto; }` with 0 explicit bindings use `BindWLED` + `autoBindings`.

### 3.3 Parameters

Every `param` declaration requires a compile-time default value (matching `render.checkSchema`), and its name must not collide with Glowstack's `CommonParams` (`mapping`, `reverse`, `offset`, `brightness`, `opacity`, `blend`, `white`, `smooth`, `fade_in`, `fade_out`). Enums always use a named `enum` declaration (one way, no inline `enum(...)` form); numeric bounds always use `min:` / `max:` (no duplicate `range:`).

```ebnf
ParamDecl    = 'param' ParamType IDENT '=' ConstExpr [ ParamAttrs ] ';' ;

ParamType    = 'bool'
             | 'mapping'
             | 'asset'
             | '[' ParamElemType ']'
             | IDENT ;              (* predeclared param type or named EnumDecl *)

ParamElemType = IDENT ;             (* `color` for TColors, or user-defined StructDecl for TList *)

ParamAttrs   = '{' { ParamAttr } '}' ;
ParamAttr    = ( 'doc'             ':' STRING_LIT
               | 'measure'         ':' ( 'flow' | 'physical' )
               | 'min'             ':' ConstExpr
               | 'max'             ':' ConstExpr
               | 'moves'           ':' BoolLit
               | 'unsigned'        ':' BoolLit
               | 'reach'           ':' STRING_LIT
               | 'default_palette' ':' STRING_LIT
               | 'colors'          ':' IDENT
               ) ';' ;
```

*(Semantic checks: valid `IDENT` values in `ParamType` are `color`, `palette`, `length`, `speed`, `duration`, `rate`, `density`, `fraction`, `angle`, `seed`, `i32`, `f64`, `string`, `effect`, or a declared `EnumDecl` name. For `param palette`, optional `default_palette` specifies the WLED `SpecialDefault` (`"Default"`, pal 0) fallback — e.g. `"rainbow"`, `"party"`, `"color-1"`, defaulting to `"party"` — and optional `colors` binds the backing `color` or `[color]` param used for WLED `* Color 1..` special palettes, auto-binding a sibling `colors` or `color` param if declared.)*

### 3.4 Structs, Enums, Imports, Assets, Areas, Mappings, Constants, State

```ebnf
StructDecl   = 'struct' IDENT '{' { StructField } '}' ;
StructField  = FIELD_NAME ':' Type [ '=' ConstExpr ] [ ParamAttrs ] ';' ;

EnumDecl     = 'enum' IDENT '{' CommaList(FIELD_NAME) '}' ;

UseDecl      = 'use' IDENT '=' STRING_LIT [ RecordBlock ] ';' ;

AssetDecl    = 'asset' IDENT '=' STRING_LIT ';' ;

AreaDecl     = 'area' IDENT '=' STRING_LIT ';' ;

MappingDecl  = 'mapping' IDENT '=' ( STRING_LIT | InlineMap ) ';' ;
InlineMap    = IDENT RecordBlock ;

ConstDecl    = 'const' IDENT [ ':' Type ] '=' ConstExpr ';' ;

StateDecl    = 'state' IDENT ':' Type [ '=' ConstExpr ] ';' ;

RecordBlock  = '{' { ParamPath ':' RecordVal ';' } '}' ;
RecordVal    = RecordBlock
             | '[' [ CommaList(RecordVal) ] ']'
             | Expr ;
```

*(Notes:
- `RecordVal` stays strictly LL(1) (`'{'` vs `'['` vs `Expr`) while keeping `{` out of `Expr`, cleanly supporting dotted composite/show overrides (`gradient.palette: "Rainbow";`), `TList` params (`centers: [{ x: 12m; y: 25m; z: 0.9m; }];`, `bands: [{ color: #f00; width: 0.5m; }];`), inline palette stop pairs (`palette: [[0, #ff0000], [1, #0000ff]];`), and `flow`/`route` inline-mapping sub-records (`orient: [{ edge: ["a", "b"]; into: "b"; }];`). Both `use` and `cue` `RecordBlock`s also accept validated raw unit strings (`"2 px physical"`, `"50%"`, `"1m30s"`).
- Structs used as `param [StructName]` (`TList`) must have `ParamType`-compatible fields; omitted `= ConstExpr` defaults synthesize canonical zero raw defaults for `render.checkSchema`.)*

### 3.5 Declarative Composition (`compose`)

A declarative `compose` block replaces YAML `composites:` with exact parity to `effects.Composite`: it derives `Stateful` as the OR of its parts (so `glitter` stays **stateless** and cullable!), lifts `<part>.blend` and `<part>.opacity`, derives per-part seeds, accumulates premultiplied alpha, merges child `Def.Extra`, and derives `Gaps` and `CoordsFor` from its parts (skipping parts with `on <area>` when checking full-target coverage in `Gaps.Func`). Each part allows at most one `on`, `via`, `blend`, and `opacity` (omitted `opacity` defaults to `1.0`).

```ebnf
ComposeDecl  = 'compose' '{' { ComposePart } '}' ;
ComposePart  = IDENT { ComposeTarget } [ '{' { ComposeOpt } '}' ] ';' ;
ComposeTarget = 'on' ( IDENT | STRING_LIT )
              | 'via' ( IDENT | STRING_LIT ) ;
ComposeOpt   = ( 'blend' ':' '.' FIELD_NAME | 'opacity' ':' ConstExpr ) ';' ;
```

*(For custom/dynamic composition—e.g. modulating blend opacity with noise, combinator helpers taking `child: effect`, or drawing between parts—use `fn frame(ctx: Frame)` and call `render_child` / `blend_child`.)*

### 3.6 Functions

```ebnf
FnDecl       = 'fn' IDENT '(' [ CommaList(FnParam) ] ')' [ '->' Type ] Block ;
FnParam      = IDENT ':' Type ;

Block        = '{' { Stmt } '}' ;
```

### 3.7 Timelines (Shows)

Acts are **sibling named time spans** alongside a flat, bottom-first list of cues — matching Glowstack's `config.Show` / `config.ShowAct` and `ShowEditor` 1-to-1 so cue stacking order (blend order) is never coupled to act boundaries. Compile-time `for`/`if` blocks inside `timeline` reuse the **same** `cue`/`act` syntax (one way — no separate `emit_cue()` function) and expand at load time into concrete cues.

```ebnf
TimelineDecl = 'timeline' [ '(' [ CommaList(TimelineOpt) ] ')' ] '{' { TimelineItem } '}' ;
TimelineOpt  = ( 'length' | 'loop' | 'hold' | 'rate' ) ':' ConstExpr ;

TimelineItem = ActDecl
             | CueDecl
             | TimelineIf
             | TimelineFor
             | VarStmt
             | BreakStmt
             | ContinueStmt
             | IDENT AssignOp Expr ';' ;

TimelineIf   = 'if' Expr '{' { TimelineItem } '}'
               [ 'else' ( TimelineIf | '{' { TimelineItem } '}' ) ] ;
TimelineFor  = 'for' ( IDENT | '_' ) 'in' Expr [ ( '..' | '..=' ) Expr ] '{' { TimelineItem } '}' ;

ActDecl      = 'act' ActName Expr '..' [ Expr ] ';' ;
ActName      = STRING_LIT | '(' Expr ')' ;  (* bounded name prevents absorbing following Expr *)
(* omitted end infers the next act's start or show length; when present, end must be > start *)

CueDecl      = 'cue' CueName ':' CueTarget { CueClause } [ RecordBlock ] ';' ;
CueName      = FIELD_NAME
             | STRING_LIT
             | '(' Expr ')' ;             (* computed name in compile-time loops, e.g. ("burst_" + str(i)) *)
CueTarget    = IDENT | STRING_LIT ;       (* `use` alias or registered effect/show id string *)

CueClause    = 'on' ( IDENT | STRING_LIT )
             | 'via' ( IDENT | STRING_LIT )   (* `mapping` alias or mapping id; inline mappings use `mapping name = ...;` *)
             | 'at' Expr
             | 'for' Expr
             | 'fade' '(' Expr ',' Expr ')'
             | 'blend' '.' FIELD_NAME
             | 'opacity' Expr
             | 'brightness' Expr
             | 'reverse' ;
```

*(Semantic check: each `CueClause` kind may appear at most once per `CueDecl`; all expressions inside `timeline` must be compile-time evaluable; expanded `CueName`s must be unique within the timeline, contain no `.`, and must not collide with show-level parameter names `length`, `loop`, `rate`, `background`, `overlay`, or (when `hold: false`) `hold` — matching `effects.Show`. Note that `background` and `overlay` are runtime show-layer parameters rather than `config.Show` / `TimelineOpt` fields, and `via` intentionally rejects inline record blocks so the cue's trailing `[ RecordBlock ]` is strictly LL(2)-unambiguous.)*

### 3.8 Types

```ebnf
Type         = 'bool'
             | 'asset'
             | 'area'
             | 'mapping'
             | 'fn' '(' [ CommaList(Type) ] ')' [ '->' Type ]
             | IDENT                               (* predeclared scalar/domain/host type, StructDecl, or EnumDecl *)
             | '[' Type [ ';' INT_LIT ] ']' ;      (* slice `[T]` or fixed-size array `[T; N]` *)
```

### 3.9 Statements

There is **one** local binding keyword (`var`) and **one** loop keyword (`for`, covering range, collection, condition, and unconditional loops — no `while`/`do`/`loop`). Every control-flow body is a mandatory `Block`, eliminating dangling-`else`. Because structs construct with parentheses (`Swap(a: 0, b: 1)`), no expression contains `{` and conditions require no outer parentheses.

```ebnf
Stmt         = VarStmt
             | ReturnStmt
             | BreakStmt
             | ContinueStmt
             | IfStmt
             | ForStmt
             | MatchStmt
             | AssignOrExprStmt ;

VarStmt      = 'var' IDENT [ ':' Type ] '=' Expr ';' ;
ReturnStmt   = 'return' [ Expr ] ';' ;
BreakStmt    = 'break' ';' ;
ContinueStmt = 'continue' ';' ;

IfStmt       = 'if' Expr Block [ 'else' ( IfStmt | Block ) ] ;

ForStmt      = 'for' ( Block
                     | ( IDENT | '_' ) 'in' Expr [ ( '..' | '..=' ) Expr ] Block
                     | Expr Block ) ;      (* LL(2): '{' => infinite; (IDENT|'_') 'in' => range/iter; else => cond *)

MatchStmt    = 'match' Expr '{' { MatchArm } '}' ;
MatchArm     = MatchPat '=>' Block ;
MatchPat     = '_'
             | MatchVal { '|' MatchVal } ;
MatchVal     = '.' FIELD_NAME
             | [ '-' ] INT_LIT
             | BoolLit
             | STRING_LIT ;

AssignOrExprStmt
             = Expr [ AssignOp Expr ] ';' ;
AssignOp     = '=' | '+=' | '-=' | '*=' | '/='
             | '&=' | '|=' | '^=' | '<<=' | '>>=' ;
```

### 3.10 Expressions and Precedence

Bitwise operators sit **above** comparisons (`flags & 1 == 0` parses as `(flags & 1) == 0`).

```ebnf
Expr         = LogicOrExpr ;
LogicOrExpr  = LogicAndExpr { '||' LogicAndExpr } ;
LogicAndExpr = CmpExpr { '&&' CmpExpr } ;
CmpExpr      = BitOrExpr [ ( '==' | '!=' | '<' | '<=' | '>' | '>=' ) BitOrExpr ] ;
BitOrExpr    = BitXorExpr { '|' BitXorExpr } ;
BitXorExpr   = BitAndExpr { '^' BitAndExpr } ;
BitAndExpr   = ShiftExpr { '&' ShiftExpr } ;
ShiftExpr    = AddExpr { ( '<<' | '>>' ) AddExpr } ;
AddExpr      = MulExpr { ( '+' | '-' ) MulExpr } ;
MulExpr      = CastExpr { ( '*' | '/' | '%' ) CastExpr } ;
CastExpr     = UnaryExpr [ 'as' Type ] ;
UnaryExpr    = ( '-' | '!' | '~' ) UnaryExpr
             | PostfixExpr ;

PostfixExpr  = Primary { PostfixOp } ;
PostfixOp    = '(' [ CommaList(Arg) ] ')'
             | '[' Expr ']'
             | '.' FIELD_NAME ;

Arg          = [ FIELD_NAME ':' ] Expr ;   (* LL(2): peek ':' after FIELD_NAME *)

Primary      = Literal
             | IDENT
             | '.' FIELD_NAME              (* enum variant literal, e.g. .crouch *)
             | CurveExpr
             | '(' Expr ')'
             | '[' [ CommaList(Expr) ] ']' ;

CurveExpr    = 'curve' '(' CommaList(CurvePoint) ')' ;
CurvePoint   = Expr '=>' Expr [ 'ease' '.' FIELD_NAME ] ;

Literal      = INT_LIT | FLOAT_LIT | QUANTITY_LIT
             | COLOR_LIT | STRING_LIT | BoolLit ;

BoolLit      = 'true' | 'false' ;
ConstExpr    = Expr ;                      (* compile-time constant expression *)
```

| Precedence | Operators | Associativity |
|---:|---|---|
| 1 (lowest) | `\|\|` | Left |
| 2 | `&&` | Left |
| 3 | `==` `!=` `<` `<=` `>` `>=` | Non-associative |
| 4 | `\|` | Left |
| 5 | `^` | Left |
| 6 | `&` | Left |
| 7 | `<<` `>>` | Left |
| 8 | `+` `-` | Left |
| 9 | `*` `/` `%` | Left |
| 10 | `as` | Non-associative |
| 11 | unary `-`, `!`, `~` | Right |
| 12 (highest) | `f(...)`, `a[i]`, `x.f` | Left |

---

## 4. Type System & Physical Units

### 4.1 Scalar and Domain Value Types

| Type | Representation | Semantics |
|---|---|---|
| `f64` | IEEE 754 double | Time (`ctx.t`, `ctx.layer_t`, `ctx.dt`), speeds, durations, rates, angles, general math |
| `f32` | IEEE 754 single | Coordinates (`p.u`, `p.x/y/z`, `p.dl`, `p.stretch`, `p.spill`), color channels, trail buffers |
| `i32` | Signed 32-bit int | Loop indices, pixel counts/ranks, enum tags |
| `i64` | Signed 64-bit int | Tile/slot indices over Unix epoch time |
| `u64` | Unsigned 64-bit int | Seeds and deterministic hashes |
| `bool` | 1-byte boolean | Flags and conditions |
| `color` | `{ r, g, b, w, a: f32 }` | Linear-light RGBW + straight alpha (value type; supports component-wise `==`/`!=`) |
| `vec2` / `vec3` | `{ x, y [, z]: f64 }` | 2D / 3D vectors in meters (value type; supports component-wise `+`, `-`, unary `-`, `f64` scalar `*`/`/`, `==`/`!=`) |
| `length` | `{ meters: f64, physical: bool }` | Flow-or-physical distance (`length(meters [, physical])` constructor; `len.in_u(stretch)` returns `meters / stretch` if `physical && stretch > 0`, else `meters`) |
| `palette` | Opaque `i32` handle | Resolved Glowstack palette (`pal.at(pos) -> color`, honoring `Step` and `Wrap`) |
| `string` | Immutable `{ ptr: i32, len: i32 }` | UTF-8 text slice in const/params region (for `draw_text`, `signal`, `bus_*`, and compile-time `timeline` cue names; `string + string` / `str(...)` are compile-time-only until Phase 6) |
| `effect` | Opaque `i32` handle | Child effect reference (from `use` or `param effect`; passed to combinators and `render_child`/`blend_child`) |
| `asset` | Opaque `i32` handle | Decoded image/GIF/video texture (`img.sample_uv`, `img.sample_xy`, `img.frame`) |
| `fn(A) -> R` | Static table index `i32` | Non-capturing function reference (Wasm `call_indirect`, zero heap allocation) |

*(Domain type aliases: in runtime `Type` positions such as `fn` parameters and locals, `speed`, `duration`, `rate`, `density`, `fraction`, and `angle` are transparent aliases for `f64`, and `seed` is a transparent alias for `u64`; in `ParamDecl` and `StructField`, they select their corresponding `render.ParamType`.)*

**Parameter type → `render.ParamType` → runtime value type mapping:**

| GlowScript `ParamType` | Glowstack `render.ParamType` | Runtime type in `fn pixel` / `fn frame` / `fn init` |
|---|---|---|
| `length` | `TLength` | `length` (`{ meters: f64, physical: bool }`) |
| `speed` | `TSpeed` | `f64` (m/s, signed; use `travel(...)` for motion) |
| `duration` | `TDuration` | `f64` (seconds) |
| `rate` | `TRate` | `f64` (1/s) |
| `density` | `TDensity` | `f64` (1/m/s) |
| `fraction` | `TFraction` | `f64` (`0.0..=1.0`) |
| `angle` | `TAngle` | `f64` (radians) |
| `color` | `TColor` | `color` (linear-light RGBW + alpha) |
| `[color]` | `TColors` | `[color]` (read-only slice in params region) |
| `palette` | `TPalette` | `palette` (opaque handle, `pal.at(pos) -> color`) |
| `mapping` | `TMapping` | Host-resolved mapping reference (used in `Extra` / `timeline` / `p.u_in`) |
| `EnumName` | `TEnum` | `EnumName` (`i32` discriminant tag) |
| `bool` | `TBool` | `bool` |
| `seed` | `TSeed` | `u64` |
| `i32` | `TInt` | `i32` |
| `f64` | `TNumber` | `f64` |
| `string` | `TString` *(Phase 6)* | `string` (immutable UTF-8 slice in params region) |
| `effect` | `TEffect` *(Phase 6)* | `effect` (dynamic child effect handle; child params lifted under `<name>.*`) |
| `asset` | `TAsset` *(Phase 6)* | `asset` (decoded image/GIF/video handle) |
| `[StructName]` | `TList` | `[StructName]` (read-only slice in params region) |

**Value vs. reference semantics (and progressive-disclosure dynamic slices):**
- Scalars, `color`, `vec2`, `vec3`, `length`, enums, structs, and fixed arrays (`[T; N]`) are **value types** (copied on assignment).
- Dynamic slices (`[T]`) are single-word `i32` **reference handles** pointing to an inline `{ len: i32, cap: i32, data: [T...] }` header in linear memory (`0` = empty slice; read-only `param` slices have `cap = 0`). Direct assignment `param_slice[i] = v` and mutating list ops on `param` slices are compile errors, and all mutating slice operations (`xs[i] = v`, `push`, `pop`, `swap_remove`, `clear_list`) also guard on `cap > 0` at runtime so aliased `param` slices can never mutate the params region. Because `len` lives in linear memory at the handle address, passing a mutable slice to a helper function or aliasing `var ys = xs;` sees `push`/`pop` length updates immediately.
  - **Simple fixed-size usage:** `array(n, init)` allocates `len = n, cap = n` — users never mention capacity when they don't need dynamic sizing.
  - **Opt-in dynamic list usage:** `array(0, zero, cap: 64)` allocates `len = 0, cap = 64` in the persistent arena during `fn init`; `push`, `pop`, `swap_remove`, and `clear_list` then mutate `len` in place up to `cap` inside `fn frame` with zero reallocation and zero dangling pointers.
  - **No nested slices or `state string`:** Slice types `[T]` may not be used as element types of arrays/slices (`[[T]]`, `[[T]; N]`) or as field types of `struct`s, and `string` is forbidden in `state` variables (and `struct`s stored in `state`), guaranteeing at compile time that no scratch-arena or transient param-region pointer can ever dangle across frames.
- **Struct construction:** User `struct`s construct with named arguments (`Swap(a: 0, b: 1, ...)`, omitted fields take their declared default or zero value). Small built-in value constructors (`color`, `vec2`, `vec3`, `length`) accept positional or named arguments.
- **Equality (`==`, `!=`)**: supported on scalars, enums, `string`, `color`, `vec2`, `vec3`, and `length` (component-wise).

### 4.2 Strict Numeric Conversions & Cast Semantics

- **No implicit narrowing or int/float mixing.** Use explicit `as` casts (`i as f64`, `p.u as f64`, `x as f32`).
- **Int ↔ int `as` casts:** `i64 <-> u64` is two's-complement bit reinterpretation (e.g. `(floor(x * 6.0) as i64) as u64` on negative `x`); `i32 -> i64`/`u64` sign-extends; `i64`/`u64 -> i32` wraps low 32 bits.
- **Untyped numeric literals** adopt `i32`/`i64`/`u64`/`f32`/`f64` from their immediate context (`f64` default for floats, `i32` default for ints).

### 4.3 Physical Unit Resolution

A `quantity_lit` carries a compile-time dimension vector `(L, T, A)` and pitch exponent `px_pow`:

| Suffix | SI Factor | Dimension | `px_pow` |
|---|---|---|---|
| `m`, `cm`, `mm`, `ft`, `in` | `1`, `0.01`, `0.001`, `0.3048`, `0.0254` | `L: +1` | `0` |
| `px` | `1` | `L: +1` | `+1` |
| `ms`, `s`, `min`, `h` | `0.001`, `1`, `60`, `3600` | `T: +1` | `0` |
| `deg`, `rad`, `turn` | `pi/180`, `1`, `2*pi` | `A: +1` | `0` |
| `hz`, `rpm` | `1`, `1/60` | `T: -1` | `0` |

Each `/[n]unit` divisor divides the coefficient by `(n ?? 1) * factor(unit)` and subtracts its dimension vector and `px_pow`:
- **In `ConstExpr` (`param` defaults, `wled` bounds, `timeline`/`act`/`cue`):** the compiler propagates `(L, T, A, px_pow)` algebraically through `+`, `-`, unary `-`, `*`, and `/` (so `-0.5m/s`, `2 * STEP`, and `(1.0 / 60.0) * 1m` retain their exact dimension) and verifies the final dimension matches the target parameter type (`L=1` for `length`, `L=1, T=-1` for `speed`, `T=1` for `duration`, `T=-1` for `rate`, `L=-1, T=-1` for `density`, `A=1` for `angle`). Declaring `measure: physical` on a `length` param or `TList` struct field sets `render.Param.Measure = render.MeasurePhysical` (so unsuffixed overrides and WLED writes inherit physical measure). Both `param` defaults and `wled` curve `min`/`max` bounds emit Glowstack's canonical spaced raw strings (e.g. `0m/s` → `"0 m/s"`, `50/m/s` → `"50 /m/s"`, `2px` → `"2 px"`, `1px/8s` → `"1 px/8s"`), so `render/params.go` and `wled.go` resolve pitch-relative quantities against each layer's `render.Env.Pitch` and round-trip cleanly.
- **In runtime expressions:** a `quantity_lit` lowers to an `f64` value (`coeff * pow(ctx.pitch, px_pow)` when `px_pow != 0`, or compile-time constant `coeff` otherwise), so `1m + 2px` evaluates cleanly as `1.0 + 2.0 * ctx.pitch`. When an `L=1` quantity expression appears where a `length` value is expected (e.g. `draw_crisp(u, 0.5m, col)`, `Band(width: 0.5m)`), it coerces contextually to `length(meters, physical: <field measure or false>)`; explicit `length(meters [, physical])` handles computed lengths (e.g. `length(width.meters + 2px, physical: width.physical)`).

*(API/YAML/UI inputs continue to be parsed by `internal/units`, which accepts `"50%"`, `"90°"`, `"1m30s"`, `"2 px physical"`, etc.)*

### 4.4 Safety Rules (No Crashes on the Render Thread)

- **Slice/array indexing & loops**: out-of-bounds reads return the zero value; out-of-bounds writes are ignored. Inclusive integer range loops (`for j in lo..=hi`) break when `j == hi` before incrementing (preventing `INT_MAX` wrap-around infinite loops), and collection loops (`for x in xs`) snapshot `len(xs)` at loop entry.
- **Trap-free arithmetic & casts**:
  - Integer division/modulo by zero returns `0`.
  - Float `%` (`f32`/`f64`) computes exact IEEE signed `fmod` (returning `0.0` when `y == 0.0`, matching Go's `math.Mod` even for large finite inputs like `1e20 % 3`).
  - Signed overflow division `INT_MIN / -1` wraps to `INT_MIN` (`INT_MIN % -1` returns `0`).
  - Float → integer `as` casts compile to saturating truncation (`trunc_sat`: `NaN` → `0`, out-of-range clamps to target min/max; never traps).
  - Float `NaN`/`Inf` in output color is sanitized to `0.0` before compositing.
- **Recursion**: bounded call depth (default **32 frames**) enforced via a compiler-maintained `__depth: i32` global.
- **Execution fuel & host trap recovery**: the compiler injects a deterministic `__fuel: i32` counter decremented at every loop back-edge (including the compiler-generated pixel loop over `0..n` and inner loops of embedded stdlib kernels such as `fbm`, `draw_*`, and `shuffled_bags`) and function call. Both `gs_init` and `gs_render` receive the default budget (**5,000,000 units/call** per layer; scripts may request a higher `meta { fuel: N; }` clamped by the server's configured ceiling). Exhausting fuel — or any residual Wasm trap caught by the host — aborts the current call cleanly, returns `FUEL_EXHAUSTED`, renders transparent for that frame, logs a rate-limited warning, and sets an internal `needs_reinit` flag so stateful scripts re-run `gs_init` cleanly on the next frame (preventing corrupted half-mutated state without tearing down the Wasm module). If `gs_init` itself returns `FUEL_EXHAUSTED` or `OOM`, `gs_render` is skipped (rendering transparent) and `init_failed` stays latched until inputs or `Reset()` change.
- **Memory regions (disjoint regions inside a default 16 MiB linear-memory cap per layer instance, optionally raised via `meta { memory: BYTES; }` up to the server's configured ceiling):**
  - **Overflow-safe allocation:** `array(count, init [, cap])` validates `count >= 0 && cap >= count && cap <= (remaining - 8) / sizeof(T)` using 64-bit/unsigned math before computing byte size, preventing 32-bit wrap-around corruption. Failed allocation returns an empty slice `[]` (`0`, `len == 0`) and records a rate-limited warning.
  - **Params & frame I/O regions**: owned by `gs_set_params` and `gs_render` (holds `FrameHeader`, per-pixel input/output slices, resolved color/struct lists, baked palette stop tables, and any declared `asset` textures / spatial grid / topology tables). Never reset by `gs_init`.
  - **Persistent state & arena**: scalar and fixed-array `state` variables live in dedicated static state slots, and `state` slices (`array(...)` / `shuffled_bags(...)` / `state xs: [T] = [...]` initializers) allocate in the persistent arena. On every `gs_init` call (run even when `fn init` is omitted if any `state` exists), the runtime resets the persistent arena, re-applies every `state` variable's declared default/zero initializer (copying slice initializers into persistent memory), and then executes `fn init`. **Compile-time safety rule:** rebinding a slice-typed `state` variable (`state xs: [T]`) is permitted **only inside `fn init`**, and nested slices / slice-typed struct fields / `state string` are forbidden (§4.1).
  - **Scratch arena**: owned by `gs_render` (holds temporary per-frame slices). Automatically reset to `0` at the end of every frame — and inside the compiler-generated `fn pixel` loop, reset after each pixel iteration so per-pixel scratch slices never accumulate across 22k pixels.

### 4.5 Zero-Overhead ("Don't Pay For What You Don't Use") Guarantees

Every advanced feature is strictly opt-in at compile time; unused features emit zero Wasm code, zero host copies, and zero allocations:

| Feature | Cost when unused | Triggered only when script uses… |
|---|---|---|
| Wasm runtime & linear memory | **0** (runs directly in native Go) | `fn pixel` or `fn frame` (pure `compose`/`timeline` stay in Go) |
| Persistent arena & full-target lock | **0** (keeps partial-pixel culling) | `state`, `fn init`, `fn frame`, or `meta { stateful: true; }` |
| Per-pixel `x/y/z`, `spill`, `Extra` maps | **0** bytes copied | `meta.coords`, `area`, or `mapping` declarations |
| Trail buffer (`[n]color`) | **0** bytes allocated | `trail_decay`, `emit_trail`, `emit_trail_3d`, or `composite_trail` |
| Lower-layer framebuffer (`below`) | **0** compositor copies | `meta { reads_below: true; }` |
| 2D/3D spatial grid index | **0** build/memory overhead | 2D/3D spatial splats (`draw_sphere`, `draw_box`, etc.) |
| Run/junction topology tables | **0** copy/memory overhead | `p.run`, `p.run_u`, `p.run_len`, `run_count`, `run_info` |
| External inputs (`wall`, `audio`, `signal`) | **0** host snapshot work | `ctx.wall`, `ctx.audio`, or `signal(...)` |
| Embedded libm, noise, font bitmaps | **0** Wasm bytes (dead-code eliminated) | Direct calls to those stdlib functions |

---

## 5. Execution Model & Entry Points

Every `.glow` file compiles to a Glowstack `render.Def` registered in `render.Registry`. All frame context is accessed through an explicit `ctx` parameter (`Frame`) rather than shadowed globals, so parameter names like `seed`, `dt`, or `t` never collide.

**Entry-point exclusivity & `Def.Stateful` / `Def.Show`:**
- A `.glow` file defines exactly one primary mode: `fn pixel`, OR `fn frame` (with optional `fn init`), OR `compose`, OR `timeline` (hybrid `timeline` + `fn frame` is permitted in Phase 7).
- Combining `fn pixel` with `fn frame`/`fn init`/`state`, combining `compose` with `fn pixel`/`fn frame`, or setting `meta { stateful: false; }` alongside `state`, `fn init`, or `trail_*` builtins are compile errors.
- **Stateless `fn frame`:** A `fn frame(ctx: Frame)` script with **no** `state`, **no** `fn init`, and **no** `trail_*` calls compiles as **stateless** (`Def.Stateful = false`, keeping partial-coverage culling!) under `meta { stateful: auto; }` (default) or `meta { stateful: false; }`. This lets effects like `burst.glow` hoist per-frame shell setup (`gs.travel_since`, `cbrt`, `pal.at`) once per frame and iterate `for i in 0..ctx.len` over the culled pixel subset without becoming stateful.
- **Explicit `render.Def.Show bool`:** `timeline` scripts (and Phase 7 reactive shows declaring `meta { show: true; }`) set `Def.Show = true`. All Go catalog/UI/describe/thumbnail checks replace `d.Extra != nil` with `d.Show`, so leaf effects and composites that use `Def.Extra` (`area`/`mapping`) are never misclassified as shows.
- Helper `fn` declarations are permitted alongside `fn pixel` or `fn frame`. Omitting `coords:` in `meta` defaults to `0` (no per-pixel coordinates needed, matching Go's `Solid()`).

### 5.1 Stateless Shader (`fn pixel`)

```glowscript
fn pixel(ctx: Frame, p: Pixel) -> color { ... }
```

- `Def.Stateful = false` (supports compositor partial-coverage culling).
- The compiler generates the Wasm pixel loop so the host makes **1 Wasm call per frame**.
- `Frame` (`ctx`): `t: f64`, `layer_t: f64`, `dt: f64`, `lap: u64`, `frame: u64`, `seed: u64`, `pitch: f64`, `smooth: bool`, `len: i32` (`len(ctx.Pixels)`, the culled subset count for this render call), `count: i32` (full target pixel count `ctx.Count`), `has_xy: bool`, `has_spill: bool`, plus opt-in host snapshots `wall: WallTime` (`hour`, `minute`, `second`, `weekday`, `sun_elev`) and `audio: Audio` (`rms`, `bass`, `mid`, `treble`, `beat`, `bpm`, `fft(bin)`).
- `Pixel` (`p`): `u: f32`, `x: f32`, `y: f32`, `z: f32`, `dl: f32`, `stretch: f32`, `spill: f32`, `index: i32` (rank in full target `0..ctx.count-1`), `id: u64` (global pixel id), plus opt-in topology fields `run: i32`, `run_u: f32`, `run_len: f32` and `Def.Extra` queries `p.u_in(map_alias) -> f32`, `p.in_area(area_alias) -> bool`. Unused fields cost 0 copy overhead; absent optional fields read `0.0` / `-1`.

### 5.2 Frame Scripts (`fn frame` + Optional `fn init`) & Post-Processing

```glowscript
fn init(ctx: Frame, strip: Strip) { ... }  // optional; runs on create, reset, geometry/init-param change
fn frame(ctx: Frame) { ... }               // stateless if no state/init/trails; stateful otherwise
```

- **Stateless vs. stateful:** `Def.Stateful` is `true` if the script declares `state`, `fn init`, calls `trail_*`, or sets `meta { stateful: true; }`; otherwise `Def.Stateful = false` (stateless `fn frame` iterates `0..ctx.len` and keeps compositor partial-pixel culling).
- **When `gs_init` re-runs (stateful scripts):** because `engine.build` reuses `was.Effect` across geometry and parameter edits when `Def` is unchanged — and `effects.Show` reuses a shared scratch `Pixels` slice across cues — the Wasm effect wrapper tracks:
  1. A geometry key: monotonic `Geometry.Gen uint64` stamped by `render.BuildGeometry` (mixed with `(cueIdx, reverse)` in `effects.Show`), falling back to `(len(Pixels), Count, Pitch, u_min, u_max, firstPx, lastPx)` when `Gen == 0`, plus `ctx.Seed`. (When `len(Pixels) == 0`, `Strip` reports `u_min = u_max = u_span = 0.0`.)
  2. The statically-determined set of parameters read **transitively** by `fn init` (and any helper `fn` it calls), recorded in module metadata (e.g. `colors`, `order`, `spacing`, `seed` in `bulbs.glow`).
  3. Whether `Reset()` (optional `render.Resetter` interface) or mid-frame `FUEL_EXHAUSTED` was triggered.
  Whenever both params and init are dirty, `gs_set_params` runs **before** `gs_init` so `fn init` always sees current parameter values. Edits to `frame`-only parameters (like `twinkle` or `swaps`) preserve running simulation state.
- **Stack post-processing (`meta { reads_below: true; }`):** When enabled, Glowstack's compositor passes the already-composited framebuffer beneath this layer into linear memory (`under_ptr`), readable via `below(i) -> color` (enabling blur, bloom, vignette, invert, and color-grade layers).
- `Strip`: `count: i32`, `pitch: f64`, `u_min: f64`, `u_max: f64`, `u_span: f64`.
- `fn frame` may read pixel geometry via `pixel_info(i) -> Pixel`, read/write the output buffer via `pixel_at(i) -> color` / `set_pixel(i, c)`, or call the high-level 1D/2D/3D drawing, asset, text, and trail power functions (§6.5).

### 5.3 Declarative & Imperative Composition (`use`, `param effect`, `compose`, Combinators)

```glowscript
use gradient = "gradient" { palette: "Rainbow"; };
use sparkle  = "sparkle" { density: 10/m/s; };

compose {
  gradient;
  sparkle { blend: .over; opacity: 1.0; };
}
```

- `use` binds a named child effect from `render.Registry` at registration time (circular `use` chains are rejected at registration, matching `effects.RegisterComposites`). `param effect base = "gradient";` exposes a runtime-selectable child effect whose own parameters lift dynamically under `base.*` (Phase 6). Both `use` aliases and `param effect` params have type `effect` and can be passed into reusable combinator functions (`fn strobe(child: effect, rate: rate)`).
- **Declarative `compose { ... }` lowers directly to Glowstack's native `effects.Composite(id, name, parts)`** — zero Wasm overhead and 100% automatic parity with Go composites:
  - Works seamlessly across mixed Go, Wasm, and composite children (including during Phase 3 migration and nested `PartAge`). Declarative `compose` rejects `Def.Show` children (use `timeline` cues to combine shows, preserving Glowstack's `RegisterComposites` → `RegisterShows` layering and lossless `stack.ShowCopy` closure pinning without embedding composites in `state.json`).
  - Supports optional per-part `on <area>` and `via <mapping>` (lowering via `Def.Extra` when present, zero cost when omitted).
  - Exact parity on parameter ordering (`<part>.blend`, `<part>.opacity`, then child parameters), `partSeed`, `Gaps.Func`, `CoordsFor`, `Def.Stateful` (OR of parts — so `glitter` stays stateless and cullable), and premultiplied accumulation.
  - Just like Go `effects.Composite`, a composite captures its child `*render.Def`s at registration time and is rebuilt when a child script is replaced in `Registry`.
- **Imperative composition inside `fn frame(ctx: Frame)`** (`render_child(child [, on: area] [, via: map])` and `blend_child(child, mode, opacity [, on: area] [, via: map])`) delegates child rendering via a host import to child `render.Effect` instances owned by the Go wrapper, keeping mixed Go/Wasm children and `PartAge` working cleanly.

### 5.4 Timelines & Reactive Shows

- **Declarative `timeline { ... }` (with optional `curve(...)` keyframes and compile-time `for`/`if` `cue` expansion)** compiles **directly to Glowstack's native `config.Show` → `effects.ShowSpec` / `effects.Show()`** — zero Wasm overhead, preserving `Def.Extra`, `PartAge`, `ChildLap`, `Context.At`, nested shows, and `stack.ShowCopy` layer pinning.
- **Reactive / branching / event-driven shows** need no separate show VM: they are ordinary stateful `fn init` / `fn frame` scripts combining `use` / `param effect`, `area`, `mapping`, `state`, `ctx.audio`/`ctx.wall`/`signal(...)`, and `render_child`/`blend_child`.
- **Hybrid `timeline` + `fn frame`** (Phase 7): if a file defines both `timeline { ... }` and `fn frame(ctx: Frame)`, the compiled `timeline` is rendered as an implicit child effect beneath `fn frame`.
- **Stateful cue lifecycle in `effects.Show`:** `effects.Show` owns child time for every stateful cue (see §8.3), computing child `dt` from the show clock and calling `render.Resetter.Reset()` + capped fast-forward on seeks, loop wraps, or cue re-entry.

---

## 6. Standard Library ("Power Functions")

### 6.1 Math, Easing, and Selection

| Function | Signature | Behavior |
|---|---|---|
| `abs`, `min`, `max`, `clamp`, `floor`, `ceil`, `round`, `fract` | `(T [, ...]) -> T` | Overloaded for `f64`, `f32`, `i32`, `i64` |
| `select` | `(cond: bool, a: T, b: T) -> T` | Branchless conditional selection (`if` is statement-only) |
| `clamp01` | `(f32) -> f32` | Clamps to `[0.0, 1.0]` |
| `sin`, `cos`, `tan`, `atan2`, `sqrt`, `cbrt`, `pow`, `exp`, `log`, `hypot` | `(f64 [, ...]) -> f64` | Compiled into Wasm via GlowScript's embedded pure-Wasm math library (zero per-pixel host calls) |
| `wrap` | `(x: f64, period: f64) -> f64` | Positive modulo in `[0, period)` |
| `mod_i` | `(a: i64, n: i64) -> i64` | Positive integer modulo in `[0, n)` |
| `lerp` | `(a: T, b: T, t: f64) -> T` | Linear interpolation (`f64`, `f32`, `vec2`, `vec3`, `color`) |
| `smoothstep` | `(t: f64) -> f64` / `(e0: f64, e1: f64, x: f64) -> f64` | Hermite `3t² - 2t³` clamped to `[0, 1]` |
| `ease_in_out_cubic` | `(t: f64) -> f64` | Cubic ease-in-out |
| `bell` | `(x: f64, width: f64) -> f64` | Gaussian `exp(-2*(x/width)²)` |
| `covered` | `(x: f64, start: f64, width: f64, period: f64) -> f64` | Exact periodic interval coverage for `smooth` anti-aliasing |

Constants: `PI`, `TAU`.

### 6.2 Deterministic Hashing and Noise

| Function | Signature | Behavior |
|---|---|---|
| `hash` | `(a: u64, ...: u64) -> u64` | Variadic SplitMix64 hash (1+ args, compiled inline in Wasm) |
| `unit` | `(h: u64) -> f64` | Uniform `[0.0, 1.0)` from hash |
| `perlin` | `(x: f64, y: f64, z: f64, seed: u64) -> f64` | Improved 3D gradient noise (`~[-1, 1]`, compiled inline in Wasm) |
| `fbm` | `(x: f64, y: f64, z: f64, octaves: i32, seed: u64) -> f64` | Multi-octave fractal Brownian motion (compiled inline in Wasm) |

### 6.3 Color, Perception, and Palettes

| Function | Signature | Behavior |
|---|---|---|
| `color` | `(r: f32, g: f32, b: f32 [, a: f32] [, w: f32]) -> color` | Single linear-light color constructor (named or positional; defaults `w = 0.0, a = 1.0`) |
| `hsv` | `(h: f64, s: f64, v: f64) -> color` | Perceptual HSV decoded to linear-light RGB (`h` in `[0, 1)` turns wrapping mod 1, matching `palette/special.go:225`) |
| `perceived` | `(level: f64) -> f32` | Perceptual `[0, 1]` → linear LED drive (`level^2.8`) |
| `c.scale(k)` / `c.with_alpha(a)` | `(k: f32) -> color` / `(a: f32) -> color` | Channel scaling / straight alpha replacement (matching `color.go:81-86`) |
| `pal.at(pos: f64)` | method on `palette` | Samples resolved Glowstack palette from host-baked stop table (`{ count, step, wrap, stops[...] }`, honoring `Step` and `Wrap`, zero per-pixel host calls) |
| `blend_color` | `(dst: color, src: color, mode: BlendMode, op: f32) -> color` | Straight-alpha blend: premultiplies `dst` (`dst.rgbw * dst.a`), applies `render.Blend`, and un-premultiplies back to straight alpha (`res.a > 0 ? res.scale(1/res.a) : transparent`). Same straight-alpha contract applies to `add_pixel`, `draw_*`, `composite_trail`, and `blend_child` so `out[i]` is never double-premultiplied by `Compositor`. |

### 6.4 Anchored Motion, Signals & Topology Helpers

| Function | Signature | Behavior |
|---|---|---|
| `travel` | `(param_ref, t: f64, age: f64) -> f64` | Exact match to `Values.Travel(name, t, age)` (`param_ref` is a direct top-level moving `param` ident; both `(ctx.t, ctx.layer_t)` and `(ctx.layer_t, ctx.layer_t)` are precomputed in `FrameHeader` with 0 host calls) |
| `travel_since` | `(param_ref, t0: f64) -> f64` | Exact match to `Values.TravelSince(name, t0, ctx.t, ctx.layer_t, ctx.lap)` (requires `reach` attr; host call once per burst shell, not per pixel) |
| `way` | `(param_ref) -> Way` | Exact match to `Values.Way(name, ctx.layer_t, ctx.lap)` returning `{ dir: f64, weight: f64, anchored: bool }` (`dir == 0.0` when `!anchored`, matching `anchor.go:106`) |
| `signal` | `(name: string) -> f64` | Reads named external host signal (OSC/MQTT/sensor feed; returns `0.0` when unset; Phase 7) |
| `bus_read` / `bus_write` | `(name: string [, val: f64]) -> f64` | Cross-layer numeric coordination bus without shared memory (Phase 6) |
| `run_count` / `run_info` | `() -> i32` / `(id: i32) -> RunInfo` | Physical run count, pixel range, length, and connected start/end neighbor run IDs from `internal/layout` (Phase 6) |

### 6.5 Frame Buffer, 1D/2D/3D Drawing, Assets, Text & Lists (`fn frame` / General)

| Function | Signature | Behavior |
|---|---|---|
| `clear` | `([col: color])` | Clears output buffer (default transparent black) |
| `pixel_info` | `(i: i32) -> Pixel` | Reads geometry of pixel `i` (`0 <= i < ctx.len`) |
| `pixel_at` / `below` | `(i: i32) -> color` | Reads current output color / straight-alpha lower-stack pixel (`below` requires `meta { reads_below: true; }`; Phase 6) |
| `set_pixel` / `add_pixel` | `(i: i32, col: color)` | Writes / additively blends straight-alpha pixel `i` |
| `draw_crisp` / `draw_smooth` | `(center_u: f64, width: length, col: color)` | 1D crisp half-open or smooth anti-aliased stamp along `u` (straight-alpha composited into `out`) |
| `draw_sphere` / `draw_box` / `draw_plane` / `draw_disc_xy` / `draw_line_3d` | `(pos: vec3, ..., col: color)` | 2D/3D spatial drawing accelerated by a lazily-built spatial grid index in linear memory (Phase 6) |
| `trail_decay` / `emit_trail` / `emit_trail_3d` / `composite_trail` | `(half_life: f64)` / `(..., col: color)` / `(blend: BlendMode [, opacity: f32])` | Lazily-allocated per-layer trail buffer with 1D or 3D emission and exponential decay |
| `img.sample_uv` / `img.sample_xy` / `img.frame` | method on `asset` | Bilinear/nearest texture & GIF/video frame sampling from host-decoded asset buffer (Phase 6) |
| `draw_text` | `(text: string, origin: vec3, scale: length, col: color)` | Renders UTF-8 text via embedded bitmap/SDF font onto 2D/3D pixel positions (Phase 6) |
| `shuffled_bags` | `(count: i32, cols: [color], seed: u64, anti_clump: bool) -> [color]` | Balanced shuffled color distribution with anti-clump pass (fills opaque `#000000`, `a = 1.0`, if `len(cols) == 0`) |
| `array` | `(count: i32, init: T [, cap: i32]) -> [T]` | Allocates a slice of length `count` filled with `init` (optional `cap >= count` for dynamic lists) |
| `push` / `pop` / `swap_remove` / `clear_list` | `(xs: [T] [, ...])` | In-place dynamic list ops within `cap` (Phase 5; no-op / zero when full, empty, or `cap == 0`) |
| `len` / `cap` | `(xs: [T]) -> i32` | Returns slice/array length or slice capacity (usable in `fn pixel`, `fn init`, `fn frame`, and `ConstExpr`) |
| `str` | `(x: i32 \| i64 \| f64 \| bool) -> string` | Compile-time string formatting (e.g. loop cue names `("burst_" + str(i))`) |

---

## 7. Wasm Compilation & Host ABI (`wazero`)

Glowstack embeds a pure-Go compiler (`internal/glowscript`) that compiles `.glow` → Wasm 1.0 binary bytes in memory and runs them via **`wazero`**'s native compiler engine (`amd64`/`arm64`, zero cgo, works in `distroless/static`).

### 7.1 Instance Lifecycle & Threading Invariants

- **Single-threaded render invariant:** `Effect.Render` is called single-threaded per compositor (neither `internal/render` nor `internal/engine` spawns render goroutines), so one `wazero` module instance per `Def.New()` needs no per-frame mutex.
- **Explicit cleanup (`io.Closer`) at every instantiation site:** Wasm `Effect` wrappers implement `io.Closer` (releasing the `wazero` module instance and its linear memory). Cleanup runs at all sites that create or replace effects/engines:
  1. `engine.Engine`: closes evicted layers, closes the previous `c.layer.Effect` on `build` error or when `build` did not reuse it (`!reused`, based on `Def` identity — never comparing `render.Effect` interfaces with `!=`, which panics on uncomparable `render.Func`), and closes all cached layers on `Engine.Close()`.
  2. `effects.Composite` and `effects.Show`: forward `Close()` to their child effects.
  3. `strip.drawStrip` ([strip.go:283](/home/jere/personal/leds/glowstack/internal/strip/strip.go:283)): `defer` `Close()` on each transient `eff := def.New()`.
  4. `uiapi.tryDraw` ([tryfeed.go:315](/home/jere/personal/leds/glowstack/internal/uiapi/tryfeed.go:315)): close `d.eng` when replaced (`d.gen != v.Gen`) and `defer` close when `tryDraw.run` exits.
  5. `app.App`: retire and `Close()` replaced `App.Engine` instances **on the frame-loop goroutine** once `gen != prevGen` (never synchronously inside `App.Reload`, which would race unlocked `RenderFrame`), plus on `App.Close()`.
  6. `wazero.CompiledModule` lifetime: share a `wazero.CompilationCache` or ref-count each `CompiledModule` across live layer instances so `Registry.Replace` never unmaps native code while an existing layer still runs the old `Def`.
- **No instantiation during validation:** `engine.build(..., full=false)` (used by `Check`, `Inspect`, and `Reanchor`) never calls `Def.New()`, so config validation and rehearsal previews never allocate Wasm instances.
- **Explicit reset (`render.Resetter`):** Optional `type Resetter interface { Reset() }` in `internal/render`, implemented by Wasm `Effect` wrappers (marking `needs_reinit = true`) and forwarded by `effects.Composite` and `effects.Show`.

### 7.2 Linear Memory Layout (Single-Call-Per-Frame ABI)

**Concrete Wasm 1.0 linear-memory region ordering & growth protocol:**
- **Stateless scripts:** `[Static (FrameHeader + fixed travels/ways tables) | Params | Frame I/O arrays | Scratch]` packed sequentially from `0`.
- **Stateful scripts:** `[Static (FrameHeader + Strip + fixed travels/ways tables + State slots) | Params slab (1 Wasm page = 64 KiB initial; rare overflow re-layouts & triggers gs_init) | Persistent arena (frozen after gs_init) | Frame I/O arrays (at align8(persist_end)) | Scratch arena (at io_end)]`. Staging `FrameHeader`, `Strip`, and the compile-time-sized `travels`/`ways` tables at fixed `Static` offsets ensures `gs_init` can safely read them while growing the persistent arena across Wasm page boundaries.
- Exported `gs_ensure_mem(bytes: i32) -> i32` grows Wasm linear memory (up to the layer's memory cap) before the Go host calls `Memory.Write` into `Params` or `Frame I/O`, and exported base-offset globals tell the host where to write.

Exported Wasm functions:
- `gs_set_params(params_ptr: i32) -> i32` — called when `ctx.Params` changes (always **before** `gs_init` when both are dirty); copies typed scalars (applying `math.Abs` to `unsigned: true` `speed` params), resolved lengths, color/struct lists, and resolved palette stop tables (`{ count: i32, step: i32, wrap: i32, stops[...] }`) into the **params region**. For `param palette`, the Go wrapper holds a `palette.Cache` bound to `default_palette` and the backing `colors`/`color` param; before `gs_render`, if the resolved palette is time-varying (`"Default"` / `"* Random Cycle"`, `usesTime`), the wrapper calls `cache.Resolve(..., ctx.T, ...)` and re-uploads the 4-stop table only when `cache` produces a new `*palette.Palette`.
- `gs_init(frame_ptr: i32, strip_ptr: i32) -> i32` — called on creation, `Reset()`, geometry change, or edit of any parameter transitively read by `fn init` (resets the **persistent arena** and re-applies all `state` default/zero initializers before executing `fn init`, without touching the params region). Returns status (`0 = ok`, `1 = fuel_exhausted`, `2 = oom`); non-zero latches `init_failed` until inputs or `Reset()` change.
- `gs_render(frame_ptr: i32, n: i32) -> i32` — called once per frame (`n = len(ctx.Pixels)`). Resets the **scratch arena** on exit (and per pixel iteration inside `fn pixel` loops).

**Frame header (`FrameHeader`, 8-byte aligned, at a fixed `Static` offset):**
- `t, layer_t, dt, pitch: f64`
- `lap, frame, seed: u64`
- `n, full_count: i32` (`n == len(ctx.Pixels)` exposed as `ctx.len`; `full_count == ctx.Count` exposed as `ctx.count`)
- `smooth, has_xy, has_spill: i32`
- `min_stretch, max_footprint: f32` (used by sorted-`u` 1D drawing bounds)
- Base offsets (0 when absent): `u_ptr`, `u_order_ptr` (cached ascending-`u` pixel index permutation `[n]i32` for scripts using 1D drawing when `u` is reversed or remapped; `0` when `u` is already ascending), `x_ptr`, `y_ptr`, `z_ptr`, `dl_ptr`, `stretch_ptr`, `spill_ptr`, `index_ptr` (full-target ranks `ctx.Index`), `id_ptr` (global pixel IDs `ctx.Pixels`), `out_ptr`, `travels_ptr` (`[num_moving_params]{ at_t: f64, at_age: f64 }` in `Static` — 16 bytes/param, populated before `gs_init`/`gs_render` so both `fn init` and `spatial-field` make 0 per-pixel host calls), `ways_ptr` (`[num_moving_params]{ dir: f64, weight: f64, anchored: i32, _pad: i32 }` in `Static` — 24-byte aligned stride, populated before `gs_init`/`gs_render`), plus opt-in pointers (`0` when unused): `under_ptr` (`below(i)`), `topo_ptr` (`p.run`/`run_info`), `grid_ptr` (2D/3D spatial grid), `wall_ptr` (`ctx.wall`), `audio_ptr` (`ctx.audio`), and `extra_ptr` (`p.u_in`/`p.in_area`).

**Per-pixel arrays** (matching `render.Context` precision directly to minimize copy overhead):
- `u, x, y, z, dl, stretch, spill`: `[n]f32` (4 bytes/px each; copied only when declared/used)
- `index, id`: `[n]i32` (4 bytes/px each; zero-extended to `u64` for `p.id`)
- `out`: `[n]color` (`5 * f32` = 20 bytes/px, bulk-copied into Go's `out []color.Color`)
- `trail`, `under`: `[n]color` (allocated/copied lazily only if the script uses trails or `meta { reads_below: true; }`)

*(Dead-code elimination: the Wasm emitter includes only the embedded libm, noise, font, and drawing kernels actually called by the script, keeping simple shaders like `solid.glow` tiny.)*

*(Note: because `compose` and `timeline` lower to native `effects.Composite` and `effects.Show`, nested `Context.At`, `Geometry.Extra`, `Geometry.Masks`, and `PartAge` are handled natively in Go before invoking each Wasm leaf effect on its gathered slice.)*

### 7.3 Minimal Host Imports

Because transcendentals (`sin`/`cos`/`exp`/`pow`/`cbrt`), `hash`, `perlin`, `fbm`, palette-stop interpolation, and default `travel`/`way` lookups all compile into Wasm instructions or frame-header reads, **0 host calls occur inside per-pixel loops**. Host imports are strictly cold-path / once-per-object:
- `gs.travel(param_idx: i32, t: f64, age: f64) -> f64` (cold-path fallback when `travel(...)` is called with custom `(t, age)` other than `(ctx.t, ctx.layer_t)`)
- `gs.travel_since(param_idx: i32, t0: f64) -> f64` (used only by effects with `reach`, e.g. once per live burst shell)
- `gs.render_child(child_idx: i32, area_idx: i32, map_idx: i32, out_ptr: i32)` / `gs.blend_child(child_idx: i32, area_idx: i32, map_idx: i32, mode: i32, opacity: f32)` (used only by imperative `fn frame` composites/combinators; `area_idx`/`map_idx` of `-1` inherit the layer's target/mapping; declarative `compose` lowers to `effects.Composite` and never calls these)
- `gs.diag_warn(ptr: i32, len: i32)` (rate-limited diagnostic message)

### 7.4 Performance & Conformance Bar

- **Performance target:** Wasm effect render time within **1.5× of native Go** on equivalent effects (well inside Glowstack's 25 ms / 40 fps frame budget across 22k pixels).
- **Conformance bar:** Ported stateless effects match Go reference outputs within **≤ 1 LSB after 8-bit LED quantization** (accounting for pure-Wasm libm ULP differences). Intentionally stateful replacements (such as stateful `bulbs.glow`) are tested against their own visual/behavioral invariants rather than stateless seek-replay equivalence.

---

## 8. Show Editor Integration & Stateful Cue Lifecycle

Rather than inventing a parallel `/api/v2` timeline API, `.glow` shows integrate directly into Glowstack's existing show lifecycle (`internal/app/shows.go`, `internal/uiapi/`, `ui/src/show/send.ts`).

### 8.1 Normative `.glow` ↔ `config.Show` Mapping

Pure declarative `timeline` scripts and `config.Show` form a **lossless 1-to-1 mapping**:

| GlowScript (`timeline`) | `config.Show` / `ShowAct` / `ShowCue` | Canonical raw emission & round-trip notes |
|---|---|---|
| `/// doc` + `meta { id; name; tags; main; }` | `Show{ID, Name, Describe}` | `///` maps to `Describe.Line`; `tags` → `Describe.Tags`; `main` → `Describe.Main` |
| `timeline(length: D, loop: B, hold: B, rate: R)` | `Show{Length, Loop, Hold, Speed}` | `rate` ↔ `Speed`; canonicalized identically to `uiapi/show.go` (`durText`: `0` → `""`, non-zero → `"<g> s"`; `Hold: true` → `nil`; `Speed: 1` → `nil`) |
| `act "Name" A..B;` | `ShowAct{Name, At: A, For: B - A}` | Omitted `B` (`A..`) ↔ empty `ShowAct.For`; when present, `B > A` required |
| `area alias = "id";` + `on alias` (or `on "id"`) | `ShowCue.Target` | Lowered to the area ID string; `ShowEditor` saves preserve existing `area` aliases |
| `mapping alias = "id" \| kind { ... };` + `via alias` | `ShowCue.Mapping` | Named ID string or inline mapping map (`config.ParseInlineMapping`, accepting `RecordVal` nested sub-records and `vec2`/`vec3` points) |
| `use alias = "id" { ... };` + `cue name: alias` | `ShowCue.Effect` + merged `ShowCue.Params` | Lowers `Effect` to `"id"` and merges `use` defaults under cue-local overrides; CST preserves `use` alias on save |
| `cue name: target at A for F fade(I, O) blend .M opacity P brightness B reverse { ... };` | `ShowCue{Name, Effect, At, For, FadeIn, FadeOut, Blend, Opacity, Brightness, Reverse, Params}` | `Blend: "over"` → `""`, `Opacity: 1` → `nil`, `Brightness` omitted when `nil`; `Params` lowers `RecordVal` literals to canonical spaced raw strings (`0.1m/s` → `"0.1 m/s"`, `2px` → `"2 px"`), nested `[]any`/`map[string]any` (`TList`, inline palette stops), and validated raw unit strings (`"2 px physical"`, `"50%"`, `"1m30s"`) |

- **Hashing & version pinning:** `app.ShowHash` and `effects.ClosureVersion` continue to hash the **lowered canonical `config.Show`** (normalized via `uiapi/show.go`'s `durText`/nil-default rules so `unsaved()` matches identically after `ShowEditor` edits), so `stack.ShowCopy` in `state.json` stays identical in structure and editing/saving a `.glow` show never mutates a show currently playing on the house.
- **Keyframes, procedural loops, and reactive/hybrid shows (Phase 7):**
  - `curve(...)` values (valid only inside `CueDecl` `RecordBlock` values) lower to optional keyframe tracks on `ShowCue` (evaluated by `effects.Show` at `childT`; omitted when unused so existing `config.Show` hashes are untouched).
  - Compile-time `for`/`if` blocks inside `timeline` expand at load time into concrete `config.ShowCue` entries (so `ShowCopy` pinning still holds a plain `config.Show` closure); `ShowEditor` marks expanded cues read-only in **draft-only UI metadata** (never altering `ClosureVersion`) with a source line link to the script editor.
  - Reactive/branching/event-driven shows run as stateful `fn frame` scripts (`meta { show: true; }`), and hybrid `timeline` + `fn frame` files render the compiled `timeline` as an implicit child beneath `fn frame` (pinned in `state.json` via an optional `Script string` field on `stack.ShowCopy` in Phase 7).

### 8.2 Drafts, Undo, Commands & Atomic Storage

- **All existing editor commands stay unchanged:** `show.cue.add/change/move/remove`, `show.act.*`, `show.set`, `show.undo/redo`, `show.discard`, `show.save`, `show.delete`, `show.restore`, `rehearse`, and `show.put_on` continue to operate on the server's per-session draft `config.Show` model with exact undo/redo and `base`/`expect` concurrency guards (`changed` / `shows_changed`).
- **Single atomic commit point through `internal/storage`:** To satisfy `internal/archcheck`'s `TestStorageWritesThroughStore` (and work with `storage.Memory` in tests), Phase 4 extends `storage.Store` (`Dir` and `Memory`) to support content-addressed blobs under `/data/scripts/` and fsyncing `/data/scripts/` before manifest commit. On `show.save` (including closure saves via `ShowChange.More`), each modified `.glow` script is formatted with `glowfmt` and written via `storage.Store` to `/data/scripts/<sha>.glow` first; then `scripts.meta.json` (`id → { file, sha256, original_sha256 }`) is committed in a **single atomic rename** under lock order **`LockData` → `app.showMu`** (matching `internal/app/kept.go:29-32`). Orphan `.glow` blobs are pruned only on startup (never immediately on `show.delete`, so `show.delete` stays a single atomic rename and persisted `undo` can still restore comments/aliases).
  - `show.delete`: removes the user-created show's entry from `scripts.meta.json`.
  - `show.restore`: removes the `/data/scripts/` override entry from `scripts.meta.json` so the embedded or `/config/scripts/` show takes effect again.
  - **Phase 4 migration & rollback safety:** On Phase 4 startup, if `/data/shows.saved.yaml` exists and `scripts.meta.json` does not, Glowstack migrates saved shows once into `/data/scripts/` + `scripts.meta.json` (preserving `app.ShowHash` for `original_sha256` against `presets.yaml`, leaving `shows.saved.yaml` untouched on disk so an older binary can still roll back cleanly; once `scripts.meta.json` exists, Glowstack reads `scripts.meta.json` exclusively).
  - When a user edits a declarative `.glow` show in `ShowEditor` and saves, the CST preserves leading/trailing comments and `use`/`area`/`mapping` aliases while updating modified `act`/`cue` declarations.

### 8.3 Stateful Cue Lifecycle & Show Rehearsal Playhead Seeking

Because `effects.Show` today passes wall-clock `ctx.Dt` straight to cues (which is nonzero while paused, unscaled by `rate`, and ignores loop wraps and seeks), Phase 2 updates `effects.Show` so the **show runtime owns child time for stateful cues** (while staying 100% deterministic — zero `time.Now()` calls inside `internal/effects`, passing `TestEffectsDeterministic`):

1. For each cue `k` with `c.Effect.Stateful == true`, `effects.Show` tracks `active bool`, `lastLap uint64`, and `lastT float64` (the actual simulated cue cursor `simT` reached at the end of the previous render call). When a cue becomes inactive (`op <= 0`), `active` clears to `false`.
2. Each frame a stateful cue is active (`op > 0`, target `childT = t - tm.at`):
   - **Reset triggers:** call `Reset()` (via `render.Resetter`) **only** when the cue enters after being inactive (`!active`), `child.Lap != lastLap`, or `childT < lastT - 1e-4` (backward seek; tiny `[-1e-4, 0)` Unix-epoch / re-anchor float jitter clamps to `childDt = 0` without resetting). Never reset on a forward step or frame stall.
   - **Nested `effects.Show` cues (container pass-through):** a nested show is a clock/dispatcher rather than a leaf simulation, so the outer show does **not** sub-step it or spend a budget unit on container dispatch. Instead, it invokes the nested show **once** directly at `child.T = child.LayerT = childT` (passing the cue's full sub-budget quota, including when paused if the nested show still reports pending descendant catch-up) and records `lastT = childT`; the nested show spends the quota advancing its own stateful leaf/composite cues.
   - **Leaf/composite stateful cues — paused / zero-rate (`childDt == 0`) or `quota == 0`:** render once with `child.Dt = 0` at `simT` and no reset (keeping the cue visible at its last simulated state).
   - **Leaf/composite stateful cues — normal & budgeted forward sub-stepping (`childDt > 0`):** advance `simT` from `startT` (`0` after a reset, or `lastT` otherwise) toward `childT` in sub-steps of at most `1/40s` (`0.025s`), passing `child.T = simT`, `child.LayerT = simT`, `child.Dt = stepDt` on each step. If a single jump exceeds the warmup window (**10 s**), clamp `startT = max(startT, childT - 10s)`. To guarantee seeks and high `rate` never stall the 40 fps loop (while remaining deterministic in unit tests), synchronous catch-up decrements a **shared layer-level deterministic sub-step budget** (**160 steps/frame** on `render.Context.CatchupBudget`, fairly distributed with rotating cursor across active cues). At the end of the frame, `lastT` is saved as the actual `simT` reached (not `childT`), so any remaining catch-up completes cleanly on subsequent frames — even while a rehearsal is paused.
3. **Nested shows reset:** `effects.Show.Reset()` clears its own per-cue `active`/`lastLap`/`lastT` tracking before forwarding `Reset()` to its child effects, and nested shows share the outer layer's per-frame step budget (preventing quadratic $N \times N$ catch-up storms).
4. `uiapi/rehearse.go` continues to just move `clock.Preview` on seek — `effects.Show` handles re-init and budgeted catch-up automatically for every stateful cue (including `bulbs.glow` in Phase 3!).

*(Note: when a show contains any stateful cue such as `bulbs`, `effects.Show` sets `Def.Stateful = true` as it already does at `show.go:171`, disabling partial-pixel culling for that show layer so stateful cues always see their full target.)*

---

## 9. Canonical Formatting Guide (`glowfmt`)

`glowfmt` enforces **one canonical representation** for every valid GlowScript program, with zero configuration flags.

### 9.1 Invariants

1. **Idempotence**: `glowfmt(glowfmt(src)) == glowfmt(src)`.
2. **AST equivalence**: `parse(glowfmt(src))` is structurally identical to `parse(src)` (ignoring trivia).
3. **Comment preservation**: every comment stays attached to its owned CST node (leading comments attach to the following item; trailing same-line comments attach to the preceding item; floating comments separated by a blank line stay in place between items).

### 9.2 Whitespace & Indentation

- **Indentation**: **2 spaces** per nesting level. Tabs are never emitted.
- **Line endings**: LF (`\n`). Files end with exactly one trailing `\n`. No trailing spaces on any line.
- **Blank lines**:
  - Exactly **1 blank line** between top-level declarations, except consecutive single-line declarations of the **same kind** (`param`, `use`, `asset`, `area`, `mapping`, `const`, `state`), which stay grouped with 0 blank lines between them and 1 blank line separating different kinds.
  - Inside blocks, consecutive blank lines collapse to at most **1 blank line**; leading/trailing blank lines inside `{ ... }` are removed.

### 9.3 Spacing Rules

- **Binary & assignment operators**: 1 space on each side (`a + b`, `x += 1`, `a == b`, `x && y`, `a & b`, `a << 2`, `1 / s`). Ranges have **0 spaces** around `..` and `..=` (`0..n`, `0s..40s`).
- **Unary operators**: 0 spaces after `-`, `!`, `~` (`-x`, `!busy[k]`, `~mask`).
- **Colons**: **0 spaces before `:`**, 1 space after (`p: Pixel`, `blend: .over`, `color: #ff9a2e`).
- **Commas & semicolons**: 0 spaces before, 1 space after (unless at end of line).
- **Parentheses & brackets**: 0 spaces inside (`f(a, b)`, `arr[i]`, `[1, 2, 3]`). No space before `(` in calls, `timeline(`, `curve(`, `fade(`, `fn(` in types, or `WledCurve(` (`linear(`, `exp(`, `log(`).
- **Comments & license headers**: top-of-file `//` headers (e.g. MPL-2.0 or upstream WLED/FastLED notices) stay separated by 1 blank line above a `///` module doc comment on `meta`.
- **Cue names**: `glowfmt` unquotes valid-`IDENT` cue names (`cue "dusk":` → `cue dusk:`) and preserves quotes on non-`IDENT` cue names (`cue "lamps-out":`).
- **Braces**:
  - Opening `{` stays on the same line with 1 space before it (`if x > 0 {`, `fn pixel(ctx: Frame, p: Pixel) -> color {`).
  - Closing `}` on its own line, except `else` (`} else {`, `} else if cond {`) and single-line `RecordBlock` / `ParamAttrs` / `EnumDecl` / `ComposePart` option blocks (`{ color: #ff9a2e; period: 3s; }`, `sparkle { blend: .over; opacity: 1.0; };`).
- **Arrows**: 1 space on both sides (`-> color`, `sx -> speed`, `.crouch => {`).

### 9.4 Canonical Literal Formatting

- **Hex colors**: lowercase hex (`#FF8000` → `#ff8000`; `#000000c0` → `#000000/c0`; `#f0a` → `#ff00aa`).
- **Floats & ints**: leading zero required (`0.5`), trailing fractional zeros stripped while keeping at least one fractional digit on floats (`0.80` → `0.8`, `1.00` → `1.0`).
- **Quantity literals**: **0 spaces** inside (`0.43m`, `2px`, `250ms`, `1s`, `15ft/s`, `15ft/2s`, `60s/m`, `5ft/s/s`, `0.5/s`, `2/m/s`). Redundant `.0` before a unit is stripped (`1.0m` → `1m`, `0.50m` → `0.5m`). Implicit `1` in denominator segments is elided (`15ft/1s` → `15ft/s`, `2/1m/1s` → `2/m/s`); non-`1` denominators stay explicit (`15ft/2s`, `1px/8s`).

### 9.5 Line Wrapping & Trailing Commas

- **Soft target width**: **100 columns** (measured after indentation).
- **Author-intent preserving lists & records**:
  - If a list/record has **no newline** after its opening delimiter, contains **no `//` line comment**, and fits within 100 columns, it stays on **one line** without a trailing comma (`[a, b, c]`, `{ color: #ff9a2e; period: 3s; }`).
  - Otherwise it formats **multi-line** — **one item per line**, indented +2 spaces — with a **required trailing comma** (for comma-separated lists) or semicolon (for `RecordBlock`).
- **Cue clauses**: stay on one line if ≤ 100 columns; otherwise wrap before clauses indented +2 spaces.

### 9.6 Single-Pass Column Alignment (Guaranteed Fixed Point)

Consecutive single-line declarations of the **same kind** align columns and trailing `//` comments — **never** inserting spaces before `:`:
- **`param`**: consecutive single-line `param` declarations align both the parameter-name column (padding after the type) and the `=` column.
- **`wled`**: consecutive `WledBinding` lines align the `->` column; consecutive bindings that carry a curve (`linear`/`exp`/`log`) additionally align the curve column (padding after `ParamPath`).
- **`use`, `asset`, `area`, `mapping`, `const`, `state`**: consecutive single-line declarations of the same kind **that have `=`** align only their `=` column (declarations without `=`, such as `state sockets: [color];`, do not participate and split alignment groups; `use` does not pad before `{`).
- Multi-line declarations (such as a multi-line `param [color] colors = [ ... ];`) terminate or sit outside any aligned single-line group.
- **Fixed-point rule**: layout wraps lines *first* (before alignment). Alignment padding is then applied only if every line in the group stays ≤ 100 columns after padding; if padding would push any line past 100 columns, that group is left unaligned (1 space between columns). This guarantees `glowfmt(glowfmt(src)) == glowfmt(src)` in a single pass.

### 9.7 Tooling Integration

- CLI: `glowstack fmt [-w | --check] [files...]`
- UI API: format-on-save and format shortcut in the script editor.
- CI / pre-commit: `scripts/check.sh` verifies embedded scripts pass `glowfmt --check`.

---

## 10. Complete Worked Examples

All four examples below strictly conform to the §3 EBNF grammar and §9 `glowfmt` rules.

### 10.1 Leaf Stateless Effect: `solid.glow`

```glowscript
/// One solid color across the entire target.
meta {
  id: "solid";
  name: "Solid";
  gaps: never;
}

wled {
  fx: 0;
  name: "Solid";
  col0 -> color;
}

param color color = #ffa000 { doc: "the color"; };

fn pixel(ctx: Frame, p: Pixel) -> color {
  return color;
}
```

### 10.2 Stateless Composite Effect: `glitter.glow`

```glowscript
/// Moving palette gradient with random sparkles overlaid.
meta {
  id: "glitter";
  name: "Glitter";
}

wled {
  fx: 87;
  name: "Glitter";
  sx   -> gradient.speed  exp(0m/s, 10m/s);
  ix   -> sparkle.density exp(0/m/s, 50/m/s);
  pal  -> gradient.palette;
  col0 -> gradient.colors.0;
  col1 -> gradient.colors.1;
  col2 -> sparkle.color;
}

use gradient = "gradient" { palette: "Rainbow"; };
use sparkle  = "sparkle" { density: 10/m/s; };

compose {
  gradient;
  sparkle { blend: .over; opacity: 1.0; };
}
```

### 10.3 Stateful Choreographed Effect: `bulbs.glow`

```glowscript
/// Spaced bulbs that twinkle and occasionally run along the strand to swap sockets.
meta {
  id: "bulbs";
  name: "Bulbs";
  coords: u;
  gaps: when overlay;
  stateful: true;
}

enum BulbOrder { shuffled, repeat }

enum SwapStyle { mix, pass, tag, shuffle }

enum SwapCue { halo, crouch, wink, bright }

param [color] colors = [
  #000000/c0,
  #e81e12,
  #000000/c0,
  #18b83c,
  #000000/c0,
  #e81e12,
  #18b83c,
  #000000/c0,
  #e81e12,
  #18b83c,
];

param BulbOrder order         = .shuffled { doc: "how colors are arranged along the strand"; };
param length    width         = 2px { measure: physical; doc: "size of each lit bulb"; };
param length    spacing       = 0.43m { doc: "center-to-center distance between bulbs"; };
param fraction  twinkle       = 0.6;
param rate      swaps         = 0.5/s { doc: "swaps per 16-bulb section"; };
param SwapStyle swap_style    = .mix { doc: "how trading bulbs move"; };
param SwapCue   swap_cue      = .crouch;
param duration  swap_cue_time = 1s;
param speed     swap_speed    = 15ft/s { unsigned: true; };
param length    tail          = 1ft;
param color     background    = #000000;
param bool      overlay       = false;
param seed      seed          = 0;

struct Swap {
  style: SwapStyle;
  a: i32;
  b: i32;
  c: i32;
  col_a: color;
  col_b: color;
  col_c: color;
  age: f64;
  run_dur: f64;
  active: bool;
}

state sockets: [color];
state busy: [bool];
state active_swaps: [Swap; 16];
state u_origin: f64    = 0.0;
state spawn_accum: f64 = 0.0;
state rng_step: u64    = 0;

fn init(ctx: Frame, strip: Strip) {
  u_origin = strip.u_min;
  if spacing.meters <= 0.0 {
    return;
  }
  var n = max(1, ceil(strip.u_span / spacing.meters) as i32);
  var s = hash(ctx.seed, seed);
  if order == .shuffled {
    sockets = shuffled_bags(n, colors, s, anti_clump: true);
  } else {
    sockets = array(n, #000000);
    var m = len(colors);
    if m > 0 {
      for k in 0..n {
        sockets[k] = colors[k % m];
      }
    }
  }
  busy = array(n, false);
  for slot in 0..16 {
    active_swaps[slot].active = false;
  }
}

fn socket_u(k: i32) -> f64 {
  return u_origin + ((k as f64) + 0.5) * spacing.meters;
}

fn twinkle_level(ctx: Frame, k: i32) -> f64 {
  if twinkle <= 0.0 {
    return 1.0;
  }
  var s = hash(ctx.seed, seed);
  var ku = k as u64;
  var h1 = hash(s, ku, 101);
  var h2 = hash(s, ku, 202);
  var p1 = 1.6 + unit(h1) * 1.8;
  var p2 = 0.75 + unit(h2) * 1.05;
  var w1 = sin(TAU * (wrap(ctx.t, p1) / p1 + unit(hash(h1, 1))));
  var w2 = sin(TAU * (wrap(ctx.t, p2) / p2 + unit(hash(h2, 1))));
  var br = (1.0 - 0.48 * twinkle) + (0.55 * w1 + 0.45 * w2) * (0.36 * twinkle);

  var shifted = ctx.t + unit(hash(s, ku, 303)) * 2.8;
  var win = (floor(shifted / 2.8) as i64) as u64;
  if unit(hash(s, ku, win, 404)) < 0.8 * twinkle {
    var dt_win = (shifted - (win as f64) * 2.8) - unit(hash(s, ku, win, 505)) * 2.5;
    if dt_win >= 0.0 && dt_win <= 0.3 {
      var g = sin(PI * dt_win / 0.3);
      if unit(hash(s, ku, win, 606)) < 0.55 {
        br += g * g * (0.6 * twinkle);
      } else {
        br -= g * g * (0.52 * twinkle);
      }
    }
  }
  return clamp(br, 0.14, 1.0);
}

fn draw_cue(pos_u: f64, col: color, start_br: f64, p: f64) {
  var c = col;
  var br = 1.0;
  match swap_cue {
    .halo => {
      br = lerp(start_br, 1.0, smoothstep(p / 0.25));
      var halo = 0.85;
      if p < 0.3 {
        halo = 0.85 * smoothstep(p / 0.3);
      } else if p >= 0.86 {
        halo = 0.85 * (1.0 - smoothstep((p - 0.86) / 0.14));
      }
      var halo_w = length(width.meters + 2px, physical: width.physical);
      draw_crisp(pos_u, halo_w, c.scale(perceived(halo) * perceived(br)));
    }
    .crouch => {
      var spark = 0.0;
      if p < 0.18 {
        br = lerp(start_br, 0.08, smoothstep(p / 0.18));
      } else if p < 0.36 {
        br = 0.08;
      } else if p < 0.48 {
        var s = smoothstep((p - 0.36) / 0.12);
        br = lerp(0.08, 1.0, s);
        spark = s;
      } else if p < 0.55 {
        spark = 1.0;
      } else {
        spark = 1.0 - smoothstep((p - 0.55) / 0.45);
      }
      c.w = clamp01(c.w + (0.45 * spark) as f32);
    }
    .wink => {
      if p < 0.14 {
        br = lerp(start_br, 1.0, smoothstep(p / 0.14));
      } else if p < 0.4 {
        var d = sin(((p - 0.14) / 0.26) * PI);
        br = 1.0 - 0.9 * d * d;
      } else if p >= 0.5 && p < 0.76 {
        var d = sin(((p - 0.5) / 0.26) * PI);
        br = 1.0 - 0.9 * d * d;
      }
    }
    _ => {
      br = lerp(start_br, 1.0, smoothstep(p / 0.25));
    }
  }
  draw_crisp(pos_u, width, c.scale(perceived(br)));
}

fn draw_runner(pos_u: f64, col: color, persist: f64) {
  draw_smooth(pos_u, width, col);
  if persist > 0.0 {
    emit_trail(pos_u, width, col);
  }
}

fn pick_style(h: u64) -> SwapStyle {
  if swap_style != .mix {
    return swap_style;
  }
  var r = h % 3;
  if r == 0 {
    return .pass;
  } else if r == 1 {
    return .tag;
  }
  return .shuffle;
}

fn try_spawn_swap(ctx: Frame) {
  var n = len(sockets);
  if n < 2 || swap_speed <= 0.0 {
    return;
  }
  for slot in 0..16 {
    if active_swaps[slot].active {
      continue;
    }
    rng_step += 1;
    var h = hash(ctx.seed, seed, rng_step);
    var a = (h % (n as u64)) as i32;
    if busy[a] {
      return;
    }
    var lo = max(0, a - 4);
    var hi = min(n - 1, a + 4);
    var b = -1;
    var c = -1;
    for j in lo..=hi {
      if j != a && !busy[j] && sockets[j] != sockets[a] {
        if b < 0 {
          b = j;
        } else if c < 0 && sockets[j] != sockets[b] {
          c = j;
        }
      }
    }
    if b < 0 {
      return;
    }
    var style = pick_style(hash(h, 1));
    if style == .shuffle && c < 0 {
      style = .pass;
    }
    var dist = abs((b - a) as f64) * spacing.meters;
    var leg = 0.24 + dist / swap_speed;
    busy[a] = true;
    busy[b] = true;
    var col_c = #000000;
    if style == .shuffle {
      busy[c] = true;
      col_c = sockets[c];
    } else {
      c = -1;
    }
    active_swaps[slot] = Swap(
      style: style,
      a: a,
      b: b,
      c: c,
      col_a: sockets[a],
      col_b: sockets[b],
      col_c: col_c,
      age: 0.0,
      run_dur: select(style == .tag, leg * 2.0, leg),
      active: true,
    );
    return;
  }
}

fn frame(ctx: Frame) {
  var persist = select(swap_speed > 0.0, tail.meters / swap_speed, 0.0);
  if persist > 0.0 {
    trail_decay(persist * 0.5);
  }
  if overlay {
    clear();
  } else {
    clear(background);
  }

  var n = len(sockets);
  if swaps > 0.0 && n > 1 {
    spawn_accum += ctx.dt * swaps * ((n as f64) / 16.0);
    for spawn_accum >= 1.0 {
      spawn_accum -= 1.0;
      try_spawn_swap(ctx);
    }
  }

  for k in 0..n {
    if !busy[k] {
      draw_crisp(socket_u(k), width, sockets[k].scale(perceived(twinkle_level(ctx, k))));
    }
  }

  for slot in 0..16 {
    if !active_swaps[slot].active {
      continue;
    }
    active_swaps[slot].age += ctx.dt;
    var sw = active_swaps[slot];
    var pos_a = socket_u(sw.a);
    var pos_b = socket_u(sw.b);

    if sw.age < swap_cue_time {
      var p = sw.age / swap_cue_time;
      draw_cue(pos_a, sw.col_a, twinkle_level(ctx, sw.a), p);
      draw_cue(pos_b, sw.col_b, twinkle_level(ctx, sw.b), p);
      if sw.c >= 0 {
        draw_cue(socket_u(sw.c), sw.col_c, twinkle_level(ctx, sw.c), p);
      }
    } else if sw.age < swap_cue_time + sw.run_dur {
      var prog = (sw.age - swap_cue_time) / sw.run_dur;
      match sw.style {
        .tag => {
          if prog < 0.5 {
            var e = ease_in_out_cubic(prog * 2.0);
            draw_runner(lerp(pos_a, pos_b, e), sw.col_a, persist);
            draw_crisp(pos_b, width, sw.col_b);
          } else {
            var e = ease_in_out_cubic((prog - 0.5) * 2.0);
            draw_crisp(pos_b, width, sw.col_a);
            draw_runner(lerp(pos_b, pos_a, e), sw.col_b, persist);
          }
        }
        .shuffle => {
          var e = ease_in_out_cubic(prog);
          var pos_c = socket_u(sw.c);
          draw_runner(lerp(pos_a, pos_b, e), sw.col_a, persist);
          draw_runner(lerp(pos_b, pos_c, e), sw.col_b, persist);
          draw_runner(lerp(pos_c, pos_a, e), sw.col_c, persist);
        }
        _ => {
          var e = ease_in_out_cubic(prog);
          draw_runner(lerp(pos_a, pos_b, e), sw.col_a, persist);
          draw_runner(lerp(pos_b, pos_a, e), sw.col_b, persist);
        }
      }
    } else {
      if sw.style == .shuffle && sw.c >= 0 {
        sockets[sw.b] = sw.col_a;
        sockets[sw.c] = sw.col_b;
        sockets[sw.a] = sw.col_c;
        busy[sw.c] = false;
      } else {
        sockets[sw.a] = sw.col_b;
        sockets[sw.b] = sw.col_a;
      }
      busy[sw.a] = false;
      busy[sw.b] = false;
      active_swaps[slot].active = false;
    }
  }

  if persist > 0.0 {
    composite_trail(blend: .max);
  }
}
```

### 10.4 Visually Editable Show Script: `night-market.glow`

```glowscript
/// Three-act evening show across fictional yard zones.
meta {
  id: "night-market";
  name: "Night market";
  tags: ["Lively", "Party"];
}

area porch       = "porch";
area tower_crown = "tower-crown";
area west_fence  = "west-fence";

mapping yard_sweep = "yard-sweep";

timeline(length: 120s, loop: true) {
  act "Lanterns up" 0s..40s;
  act "The stalls open" 40s..80s;
  act "Closing bells" 80s..120s;

  cue dusk: "solid" at 0s for 40s { color: #1a0800; };
  cue lanterns: "gradient" on porch via yard_sweep at 5s for 35s fade(2s, 2s) {
    palette: "Sunset";
    span: 3m;
    speed: 0.1m/s;
  };
  cue beacon: "breathe" on tower_crown at 10s for 30s fade(1s, 2s) {
    color: #ffb000;
    period: 4s;
    min: 0.2;
  };
  cue stalls: "bands" on west_fence at 40s for 40s { speed: 0.2m/s; };
  cue crowd: "sparkle" at 40s for 40s {
    density: 4/m/s;
    color: #fff0c0;
  };
  cue bells: "burst" at 80s for 30s fade(1s, 2s) {
    rate: 1/s;
    speed: 5m/s;
  };
  cue "lamps-out": "glitter" at 106s for 14s fade(2s, 3s);
}
```

---

## 11. Storage, Lifecycle, and Migration Plan

### 11.1 Script Resolution & Fork-on-Edit Lifecycle

Mirroring `internal/app/shows.go`:

1. **Embedded library** (`//go:embed scripts/*.glow` inside `internal/effects`): ships all built-in effects (`solid`, `bands`, `gradient`, `sparkle`, `chase`, `noise`, `breathe`, `burst`, `bulbs`, `spatial-field`, and `glitter`).
2. **Site config scripts** (`/config/scripts/*.glow`, read-only): site-specific custom effects and shows.
3. **App-saved scripts** (`/data/scripts/<sha>.glow` + `scripts.meta.json`): live edits and forks created in the UI; overrides embedded/config scripts of the same ID while recording the original SHA-256 hash so the UI shows `"edited"` / `"revert"` / `"upstream updated"`. Writes commit atomically via a single rename of `scripts.meta.json` (§8.2).
4. **Layer pinning**:
   - **Shows**: active layers continue to pin `stack.ShowCopy` (the show's timeline closure `[]config.Show`) in `state.json`, so editing, saving, reloading, or restarting never mutates the pinned timeline structure or parameters playing on the house. Referenced leaf effects and composites resolve from the current `render.Registry` (matching how Go effects and composites behave across reloads/restarts today).
   - **Non-show effects & composites**: `Registry.Replace` updates the registry in place (preserving WLED FX IDs) while leaving already-built layers on their previous `Def` in memory; non-show layers pick up the saved script on cache rebuild or restart (matching Go effects and composites today).

### 11.2 Phased Implementation Roadmap

1. **Phase 1 — Lexer, CST Parser, Type Checker & `glowfmt` (Core + Full v0.6 Grammar):**
   - Package `internal/glowscript/{syntax,fmt,types}` (registered in `internal/archcheck` package layering).
   - The parser accepts the full v0.6 grammar (including Phases 5–7 syntax hooks), while the type checker emits a clear `"<feature> is not yet supported in this version"` diagnostic for unimplemented Phase 5–7 constructs so nothing leaks silently into Phase 2 codegen.
   - Supports `gaps: never | always | when <bool_param>` and `coords` with `HostPred` (needed for `bulbs`, `chase`, and `noise` in Phase 3).
   - Full unit tests: make all four §10 examples executable golden fixtures, fuzz testing, `fmt(fmt(x)) == fmt(x)` property tests, comment-preservation tests.
2. **Phase 2 — Wasm Compiler, `wazero` Runtime & Stateful Show Lifecycle:**
   - Package `internal/glowscript/{wasmgen,runtime}` (registered in `internal/archcheck`).
   - Implement `fn pixel` + stateless/stateful `fn frame` + `fn init` Wasm ABI, declarative `compose` lowering to `effects.Composite` (merging child `Def.Extra`), `palette.Cache` resolution (including `"Default"`, `"* Random Cycle"`, `* Color 1..`, `Step`/`Wrap`), compiler-injected fuel counter, trap-free `trunc_sat` / `fmod` / safe division, 3-region memory model with inline `{len, cap, data}` slices and `gs_ensure_mem`, straight-alpha blending, dead-code-eliminated pure-Wasm math/noise/palette kernels, and differential performance benchmarks.
   - Add explicit `render.Def.Show bool` (replacing `d.Extra != nil` checks across catalog/UI/describe/thumbs), `Geometry.Gen uint64`, and optional `io.Closer` cleanup across `engine.Engine`, `effects.Composite`, `effects.Show`, `strip.drawStrip`, `uiapi.tryDraw`, and frame-loop `App.Engine` retirement (plus verify `build(full=false)` never instantiates).
   - Add optional `render.Resetter` and update `effects.Show` to own stateful-cue `dt`, reset only on re-entry/lap/backward seek (`< lastT - 1e-4`), and perform deterministic budgeted forward sub-stepping (§8.3) — ready before `bulbs.glow` lands in Phase 3.
3. **Phase 3 — Conformance Port of All 10 Built-in Effects + `glitter`:**
   - Add `.glow` to `scripts/check-license-headers.sh` and add `.glow` fixtures to `TestCheckScripts` (covering `check-no-site-data.sh`).
   - Port `solid`, `breathe`, `gradient`, `noise`, `sparkle`, `chase`, `bands`, `burst` (using stateless `fn frame`), `spatial-field`, `bulbs`, and `glitter` to embedded `.glow` scripts; move the replaced Go leaf implementations + `Glitter()` into a test-only differential oracle (`ref_test.go`).
   - Verify Go effect, show rehearsal, and WLED tests pass (within ≤ 1 LSB quantized tolerance on stateless ports; dedicated behavioral suite for stateful `bulbs.glow` covering all 14 parameters including `order`, `swap_style`, and `.halo`).
4. **Phase 4 — `timeline` Lowering & `ShowEditor` Integration:**
   - Extend `internal/storage` (`Dir` and `Memory`) for content-addressed `/data/scripts/` blobs + atomic `scripts.meta.json` commits (satisfying `TestStorageWritesThroughStore`), with one-shot startup migration of `/data/shows.saved.yaml`.
   - Lower pure declarative `timeline`/`act`/`cue` directly to canonical `config.Show` / `effects.ShowSpec` (§8.1), keeping all `ShowEditor` commands (`show.*`, `rehearse`), drafts, undo, `ShowCopy` pinning, and atomic `scripts.meta.json` commits intact; add code-editor tab with `glowfmt` format-on-save.
5. **Phase 5 — Core Language Extensions & Legacy Cleanup:**
   - Remove any remaining Phase 3–4 compatibility scaffolding (keeping `internal/calibrate/effect.go`, `effects.Composite`, and `effects.Show` in Go, and YAML `presets.yaml` / `shows` read compatibility).
   - Enable low-friction core upgrades: `pixel` coord (`CoordPixel`), configurable `meta.fuel`/`meta.memory` ceilings, `Def.Extra` `area`/`mapping` queries in leaf effects (`p.u_in`/`p.in_area`) and `compose` (`on`/`via`), opt-in dynamic `array(..., cap: N)` + `push`/`pop`/`swap_remove`/`clear_list`, compound `GapsSpec` predicates lowering to `render.Gaps{Func: ...}`, and function-reference / `effect`-arg combinators.
6. **Phase 6 — 2D/3D Rendering, Assets, Text, Topology, Post-Processing & Dynamic Composites:**
   - Compositor `reads_below: true` (`below(i)`) and cross-layer `bus_read`/`bus_write`.
   - Lazily-built 2D/3D spatial grid + `draw_sphere`/`draw_box`/`draw_plane`/`draw_disc_xy`/`draw_line_3d`/`emit_trail_3d`.
   - `asset` / `param asset` texture & GIF/video decoding (`sample_uv`, `sample_xy`, `frame`) and `string` + embedded bitmap/SDF `draw_text`.
   - Layout run/junction topology (`p.run`, `p.run_u`, `p.run_len`, `run_count`, `run_info`).
   - Dynamic `param effect` with lifted child parameters.
7. **Phase 7 — Advanced Shows & Live Host Feeds:**
   - Keyframe `curve(...)` parameter automation in `effects.Show` and `ShowEditor`.
   - Compile-time `for`/`if` `cue` expansion in `timeline` with draft-only read-only badges in `ShowEditor`.
   - Reactive/branching `fn frame` shows and hybrid `timeline` + `fn frame` overlays.
   - Opt-in read-only external host feeds (`ctx.wall`, `ctx.audio`, and `signal(...)` for OSC/MQTT/sensors).
