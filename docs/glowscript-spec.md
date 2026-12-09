# GlowScript Language & Runtime Specification (Draft v0.2)

**GlowScript** (`.glow`) is a unified scripting language for Glowstack. A single file format expresses:

1. **Leaf effects** — stateless per-pixel shaders (`fn pixel`) or stateful simulations (`fn init` / `fn frame`).
2. **Composites** — effects that statically import (`use`) and combine other effects (declaratively via `compose`, or imperatively inside `fn frame`).
3. **Shows** — multi-area, multi-mapping timelines (`timeline` / `act` / `cue`) that compile directly to Glowstack's existing `effects.Show` runtime and integrate cleanly with the existing `ShowEditor` command/draft/undo flow.

Leaf and composite effects compile in-process (pure Go, zero cgo) to **WebAssembly** executed by **`wazero`** at native amd64/arm64 speed inside Glowstack's `distroless/static` container. Declarative timelines compile directly to Glowstack's native `ShowSpec` without Wasm overhead. GlowScript ships with a zero-configuration canonical formatter (**`glowfmt`**), modeled on `gofmt`.

---

## 1. Design Goals & Invariants

1. **Formal, unambiguous recursive-descent grammar (LL(2)).** Every top-level declaration and statement starts with a distinct leading token. Shared prefixes are factored cleanly; there are no dangling-`else`, brace-vs-struct, or operator-vs-delimiter ambiguities.
2. **Native Glowstack semantics.** Linear-light RGBW + alpha (`color`), physical coordinates (`u`, `x, y, z`, `dl`, `stretch`, `spill`), all Glowstack `render.ParamType` schemas, anchored speed/rate motion (`moves`, `reach`, `travel`, `travel_since`, `way`), `Gaps` coverage rules, and WLED slider bindings are first-class.
3. **Stateful and stateless are both first-class.** Pure shaders (`fn pixel`) and declarative `compose` blocks keep partial-coverage culling and deterministic evaluation. Stateful scripts (`fn init` / `fn frame` or `state` declarations) plug into `render.Def.Stateful`, making simulations, particle pools, and decaying motion trails concise and natural (opting out of arbitrary backward time-scrubbing).
4. **Static linking & pre-solving.** Child effects (`use`), target areas (`area`), and mappings (`mapping`) are declared statically so `use` trees link into one Wasm module and `engine.Engine` pre-solves all flow graphs and pixel masks once at layer build time.
5. **Safe by construction.** No raw pointers, bounds-checked indexing, compiler-injected deterministic execution fuel, bounded linear memory, and version-pinned layers so editing a script never glitches active house lighting.
6. **One canonical format.** `glowfmt` is deterministic, single-pass fixed-point idempotent, comment-preserving, and requires no configuration flags.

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
act       area      as        bool      break     compose   const
continue  cue       else      enum      false     fn        for
if        in        let       mapping   match     meta      param
return    state     struct    timeline  true      use       var
while     wled
```

**Predeclared type names** (NOT reserved keywords — live in the predeclared scope like Go's `int`/`string`, so `param color color = #ffa000;`, `return color;`, `vec3(12m, 25m, 0.9m)`, and `param palette palette = "Default";` are all valid):
`i32`, `i64`, `u64`, `f32`, `f64`, `color`, `vec2`, `vec3`, `length`, `palette`, `speed`, `duration`, `rate`, `density`, `fraction`, `angle`, `seed`.

*(Type annotations and `param` type slots resolve type names in the type namespace; expression/binding positions resolve values in the value namespace. `bool` remains reserved only because `true`/`false` are literals, and `param bool overlay = false;` still permits `field_name` in records.)*

**Contextual keywords** (recognized only in their specific grammar production, otherwise ordinary `IDENT`):
- `meta`: `id`, `name`, `doc`, `tags`, `coords`, `gaps`, `stateful`, `u`, `xy`, `index`, `when`, `never`, `always`, `auto`
- `wled`: `fx`, `name`, `auto`, `sx`, `ix`, `c1`, `c2`, `c3`, `o1`, `o2`, `o3`, `pal`, `col0`, `col1`, `col2`, `linear`, `exp`, `log`
- `param` attrs: `doc`, `measure`, `flow`, `physical`, `range`, `min`, `max`, `moves`, `unsigned`, `reach`
- `timeline` / `cue`: `length`, `loop`, `hold`, `rate`, `background`, `overlay`, `on`, `via`, `at`, `for`, `fade`, `blend`, `opacity`, `brightness`, `reverse`

**Field/parameter names (`FIELD_NAME`):**
In `param <Type> <FIELD_NAME>`, `RecordBlock` keys (`<FIELD_NAME>: expr;`), `ParamPath` segments (`a.<FIELD_NAME>`), `StructField` names, and postfix member access (`.<FIELD_NAME>`), **any `IDENT` or reserved keyword** is accepted. This guarantees 100% compatibility with existing Glowstack parameter names (`color`, `palette`, `length`, `loop`, `for`, `at`, `min`, `max`, `seed`, `mapping`).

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
3. Binary division by a variable named `s` or `m` is written with spaces (`1 / s`, `dist / m`). Bare numeric fractions (`1/2`) have no `unit_suffix` and lex as `INT_LIT`, `/`, `INT_LIT`.
4. Note for YAML migration: Glowstack YAML `"1/60 m"` means `(1/60) m`, whereas GlowScript `1/60m` means `1 / (60m)`; write `(1.0 / 60.0) * 1m` or `0.01667m` in GlowScript.
5. An unrecognized immediately-attached identifier suffix on a number (e.g. `10foo`) is a lexical error. Zero divisors inside a `quantity_lit` (e.g. `15ft/0s`) are a compile error.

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

Color literals are authored perceptual 8-bit values. At runtime they decode with `DecodeGamma = 2.8` to linear-light `color` (`a = 1.0`). In `param` defaults and `wled` metadata, GlowScript also retains the authored `units.Color` representation (preserving `HasW` for `#808080/00` vs `#808080` across YAML/API/WLED round-trips).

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
             | AreaDecl
             | MappingDecl
             | ConstDecl
             | StateDecl
             | ComposeDecl
             | FnDecl
             | TimelineDecl ;
```

### 3.2 Metadata and WLED Bindings

```ebnf
MetaDecl     = 'meta' '{' { MetaField } '}' ;
MetaField    = ( 'id'       ':' STRING_LIT
               | 'name'     ':' STRING_LIT
               | 'doc'      ':' STRING_LIT
               | 'tags'     ':' '[' [ CommaList(STRING_LIT) ] ']'
               | 'coords'   ':' CoordsSpec
               | 'gaps'     ':' GapsSpec
               | 'stateful' ':' ( BoolLit | 'auto' )
               ) ';' ;

CoordsSpec   = CoordClause { ',' CoordClause } ;
CoordClause  = CoordKind [ 'when' HostPred ] ;
CoordKind    = 'u' | 'xy' | 'index' ;
HostPred     = [ '!' ] FIELD_NAME [ ( '==' | '!=' ) ( '.' FIELD_NAME | BoolLit ) ] ;

GapsSpec     = 'never'
             | 'always'
             | 'when' FIELD_NAME ;

WledDecl     = 'wled' '{'
                 'fx' ':' ( INT_LIT | 'auto' ) ';'
                 [ 'name' ':' STRING_LIT ';' ]
                 { WledBinding }
               '}' ;

WledBinding  = WledSlider '->' ParamPath [ WledCurve '(' ConstExpr ',' ConstExpr ')' ] ';' ;
WledSlider   = 'sx' | 'ix' | 'c1' | 'c2' | 'c3' | 'o1' | 'o2' | 'o3'
             | 'pal' | 'col0' | 'col1' | 'col2' ;
WledCurve    = 'linear' | 'exp' | 'log' ;
ParamPath    = FIELD_NAME { '.' ( FIELD_NAME | INT_LIT ) } ;
```

> **`CoordsSpec` & `GapsSpec` host evaluation:** Because `HostPred` is restricted to simple parameter equality/boolean checks and separated by `,` (never bitwise `|`), Glowstack's engine evaluates `CoordsOf(v *Values)` and `LeavesGaps(v *Values)` directly on the host without instantiating Wasm.

### 3.3 Parameters

Every `param` declaration requires a compile-time default value (matching `render.Registry.checkSchema`), and its name must not collide with Glowstack's `CommonParams` (`mapping`, `reverse`, `offset`, `brightness`, `opacity`, `blend`, `white`, `smooth`, `fade_in`, `fade_out`).

```ebnf
ParamDecl    = 'param' ParamType FIELD_NAME '=' ConstExpr [ ParamAttrs ] ';' ;

ParamType    = 'bool'
             | 'mapping'
             | 'enum' '(' CommaList(STRING_LIT) ')'
             | '[' ParamElemType ']'
             | IDENT ;              (* predeclared param type or named EnumDecl *)

ParamElemType = IDENT ;             (* `color` for TColors, or user-defined StructDecl for TList *)

ParamAttrs   = '{' { ParamAttr } '}' ;
ParamAttr    = ( 'doc'      ':' STRING_LIT
               | 'measure'  ':' ( 'flow' | 'physical' )
               | 'range'    ':' ConstExpr '..' ConstExpr
               | 'min'      ':' ConstExpr
               | 'max'      ':' ConstExpr
               | 'moves'    ':' BoolLit
               | 'unsigned' ':' BoolLit
               | 'reach'    ':' STRING_LIT
               ) ';' ;
```

*(Semantic check on `ParamType`: valid `IDENT` values are the predeclared parameter types `color`, `palette`, `length`, `speed`, `duration`, `rate`, `density`, `fraction`, `angle`, `seed`, `i32`, `f64`, or a declared `EnumDecl` name.)*

### 3.4 Structs, Enums, Imports, Areas, Mappings, Constants, State

```ebnf
StructDecl   = 'struct' IDENT '{' { StructField } '}' ;
StructField  = FIELD_NAME ':' FieldType [ '=' ConstExpr ] [ ParamAttrs ] ';' ;
FieldType    = Type | ParamType ;   (* structs used in TList params may declare length/duration/etc. *)

EnumDecl     = 'enum' IDENT '{' CommaList(FIELD_NAME) '}' ;

UseDecl      = 'use' IDENT '=' STRING_LIT [ RecordBlock ] ';' ;

AreaDecl     = 'area' IDENT '=' STRING_LIT ';' ;

MappingDecl  = 'mapping' IDENT '=' ( STRING_LIT | InlineMap ) ';' ;
InlineMap    = IDENT RecordBlock ;

ConstDecl    = 'const' IDENT [ ':' Type ] '=' ConstExpr ';' ;

StateDecl    = 'state' IDENT ':' Type [ '=' ConstExpr ] ';' ;

RecordBlock  = '{' { FIELD_NAME ':' Expr ';' } '}' ;
```

### 3.5 Declarative Composition (`compose`)

A declarative `compose` block replaces YAML `composites:` with exact parity to `effects.Composite`: it derives `Stateful` as the OR of its parts (so `glitter` stays **stateless** and cullable!), lifts `<part>.blend` and `<part>.opacity`, derives per-part seeds, accumulates premultiplied alpha, and derives `Gaps` and `CoordsFor` from its parts.

```ebnf
ComposeDecl  = 'compose' '{' { ComposePart } '}' ;
ComposePart  = IDENT [ '{' { ComposeOpt } '}' ] ';' ;
ComposeOpt   = ( 'blend' ':' '.' FIELD_NAME | 'opacity' ':' ConstExpr ) ';' ;
```

*(For custom/dynamic composition—e.g. modulating blend opacity with noise or drawing between parts—use `fn frame(ctx: Frame)` and call `render_child` / `blend_child`.)*

### 3.6 Functions

```ebnf
FnDecl       = 'fn' IDENT '(' [ CommaList(FnParam) ] ')' [ '->' Type ] Block ;
FnParam      = IDENT ':' Type ;

Block        = '{' { Stmt } '}' ;
```

### 3.7 Timelines (Shows)

Acts are **sibling named time spans** alongside a flat, bottom-first list of cues — matching Glowstack's `config.Show` / `config.ShowAct` and `ShowEditor` 1-to-1 so cue stacking order (blend order) is never coupled to act boundaries.

```ebnf
TimelineDecl = 'timeline' [ '(' [ CommaList(TimelineOpt) ] ')' ] '{' { TimelineItem } '}' ;
TimelineOpt  = ( 'length' | 'loop' | 'hold' | 'rate' | 'background' | 'overlay' )
               ':' ConstExpr ;

TimelineItem = ActDecl
             | CueDecl
             | Stmt ;           (* compile-time procedural statements emitting cues via emit_cue() *)

ActDecl      = 'act' STRING_LIT ConstExpr '..' [ ConstExpr ] ';' ;
(* omitted end infers the next act's start or show length, matching config.ShowAct *)

CueDecl      = 'cue' CueName ':' CueTarget { CueClause } [ RecordBlock ] ';' ;
CueName      = FIELD_NAME | STRING_LIT ;  (* STRING_LIT permits hyphenated names like "act-1" *)
CueTarget    = IDENT | STRING_LIT ;       (* `use` alias, local `fn` effect, or effect id string *)

CueClause    = 'on' ( IDENT | STRING_LIT )
             | 'via' ( IDENT | STRING_LIT | InlineMap )
             | 'at' Expr
             | 'for' Expr
             | 'fade' '(' Expr ',' Expr ')'
             | 'blend' '.' FIELD_NAME
             | 'opacity' Expr
             | 'brightness' Expr
             | 'reverse' ;
```

*(Semantic check: each `CueClause` kind may appear at most once per `CueDecl`, and `CueName` must be unique within the timeline and contain no `.`. Imperative `Stmt` blocks inside `timeline` execute **once at compile/load time** and emit cues via `emit_cue(...)`; they do not run per frame.)*

### 3.8 Types

```ebnf
Type         = 'bool'
             | IDENT                               (* predeclared scalar/domain type, StructDecl, or EnumDecl *)
             | '[' Type [ ';' INT_LIT ] ']' ;      (* slice `[T]` or fixed-size array `[T; N]` *)
```

### 3.9 Statements

Every control-flow body is a mandatory `Block`, eliminating dangling-`else`. Because structs construct with parentheses (`Swap(a: 0, b: 1)`), no expression contains `{` and conditions require no outer parentheses.

```ebnf
Stmt         = LetStmt
             | VarStmt
             | ReturnStmt
             | BreakStmt
             | ContinueStmt
             | IfStmt
             | ForStmt
             | WhileStmt
             | MatchStmt
             | AssignOrExprStmt ;

LetStmt      = 'let' IDENT [ ':' Type ] '=' Expr ';' ;
VarStmt      = 'var' IDENT [ ':' Type ] '=' Expr ';' ;
ReturnStmt   = 'return' [ Expr ] ';' ;
BreakStmt    = 'break' ';' ;
ContinueStmt = 'continue' ';' ;

IfStmt       = 'if' Expr Block [ 'else' ( IfStmt | Block ) ] ;

ForStmt      = 'for' IDENT 'in' Expr [ ( '..' | '..=' ) Expr ] Block ;

WhileStmt    = 'while' Expr Block ;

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
             | '(' Expr ')'
             | '[' [ CommaList(Expr) ] ']' ;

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
| `vec2` / `vec3` | `{ x, y [, z]: f64 }` | 2D / 3D vectors in meters (value type; supports component-wise `==`/`!=`) |
| `length` | `{ meters: f64, physical: bool }` | Flow-or-physical distance (`len.in_u(stretch)` returns `meters / stretch` if `physical && stretch > 0`, else `meters`) |
| `palette` | Opaque `i32` handle | Resolved Glowstack palette (`pal.at(pos) -> color`) |

**Value vs. reference semantics:**
- Scalars, `color`, `vec2`, `vec3`, `length`, enums, structs, and fixed arrays (`[T; N]`) are **value types** (copied on assignment).
- Dynamic slices (`[T]`) are **reference headers** `{ ptr: i32, len: i32 }` pointing into linear memory.
- **Struct construction:** `Swap(a: 0, b: 1, ...)` accepts either all-named arguments (in any order; omitted fields take their declared default or zero value) or all-positional arguments (in field declaration order).
- **Equality (`==`, `!=`)**: supported on scalars, enums, `color`, `vec2`, `vec3`, and `length` (component-wise).

### 4.2 Strict Numeric Conversions

- **No implicit narrowing or int/float mixing.** Use explicit `as` casts (`i as f64`, `p.u as f64`, `x as f32`).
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
- **In `param` defaults & `wled` bounds:** the compiler verifies the dimension matches the parameter type (`L=1` for `length`, `L=1, T=-1` for `speed`, `T=1` for `duration`, `T=-1` for `rate`, `L=-1, T=-1` for `density`, `A=1` for `angle`). Quantities with `px_pow != 0` stay symbolic in the `render.Def` schema (emitting Glowstack's canonical raw strings like `"2 px physical"`, `"1 px/8s"`, `"2 /px/s"` so `params.go` and `wled.go` resolve them against each layer's `render.Env.Pitch` and round-trip cleanly).
- **In runtime expressions:** a `quantity_lit` lowers to an `f64` value (`coeff * pow(ctx.pitch, px_pow)` when `px_pow != 0`, or compile-time constant `coeff` otherwise). Thus `1m + 2px` evaluates cleanly at runtime as `1.0 + 2.0 * ctx.pitch` with no special symbolic-sum type. Dimensions erase to `f64` inside expressions.

*(API/YAML/UI inputs continue to be parsed by `internal/units`, which accepts `"50%"`, `"90°"`, `"1m30s"`, `"2 px physical"`, etc.)*

### 4.4 Safety Rules (No Crashes on the Render Thread)

- **Slice/array indexing**: out-of-bounds reads return the zero value; out-of-bounds writes are ignored.
- **Integer division/modulo by zero**: returns `0`.
- **Float `NaN`/`Inf` in output color**: sanitized to `0.0` before compositing.
- **Recursion**: bounded call depth (default **32 frames**) enforced via a compiler-maintained `__depth: i32` global.
- **Execution fuel**: the compiler injects a deterministic `__fuel: i32` counter decremented at every loop back-edge and function call (default budget: **5,000,000 units/frame** per layer). Exhausting fuel aborts the current frame cleanly, returns a `FUEL_EXHAUSTED` status code, renders transparent for that frame, logs a rate-limited warning, and **preserves `state` intact** (never kills or tears down the module).
- **Memory arenas**:
  - **Persistent arena** (allocated during `gs_init`): holds `state` slices (`array(n, init)`, `shuffled_bags(...)`). Reset cleanly whenever `gs_init` re-runs on a geometry change.
  - **Scratch arena** (allocated during `gs_render`): automatically reset to `0` at the end of every frame so per-frame slice allocations can never leak or exhaust memory across frames.
  - Default linear memory cap: **16 MiB** per layer instance. Failed allocation returns an empty slice `[]` (`len == 0`) and records a warning.

---

## 5. Execution Model & Entry Points

Every `.glow` file compiles to a Glowstack `render.Def` registered in `render.Registry`. All frame context is accessed through an explicit `ctx` parameter (`Frame`) rather than shadowed globals, so parameter names like `seed`, `dt`, or `t` never collide.

### 5.1 Stateless Shader (`fn pixel`)

```glowscript
fn pixel(ctx: Frame, p: Pixel) -> color { ... }
```

- `Def.Stateful = false` (supports compositor partial-coverage culling).
- The compiler generates the Wasm pixel loop so the host makes **1 Wasm call per frame**.
- `Frame` (`ctx`): `t: f64`, `layer_t: f64`, `dt: f64`, `lap: u64`, `frame: u64`, `seed: u64`, `pitch: f64`, `smooth: bool`, `count: i32` (full target pixel count), `has_xy: bool`, `has_spill: bool`.
- `Pixel` (`p`): `u: f32`, `x: f32`, `y: f32`, `z: f32`, `dl: f32`, `stretch: f32`, `spill: f32`, `footprint: f32`, `index: i32` (rank in full target `0..ctx.count-1`), `id: u64` (global pixel id). When `has_xy` or `has_spill` is false, those fields read `0.0`.

### 5.2 Stateful Frame Script (`fn init` + `fn frame`)

```glowscript
fn init(ctx: Frame, strip: Strip) { ... }   // optional; runs on layer creation & geometry change
fn frame(ctx: Frame) { ... }                // runs every frame on the full target in stable order
```

- `Def.Stateful = true` (compositor passes the full target in stable order; instance survives parameter edits).
- `Strip`: `count: i32`, `pitch: f64`, `u_min: f64`, `u_max: f64`, `u_span: f64`.
- `fn frame` may read pixel geometry via `pixel_info(i) -> Pixel`, read/write the output buffer via `pixel_at(i) -> color` / `set_pixel(i, c)`, or call the high-level drawing & trail power functions (§6.5).

### 5.3 Declarative & Imperative Composition (`use` + `compose`)

```glowscript
use gradient = "gradient" { palette: "Rainbow"; };
use sparkle  = "sparkle"  { density: 10/m/s; };

compose {
  gradient;
  sparkle { blend: .over; opacity: 1.0; };
}
```

- `use` binds a named child instance at compile time (circular `use` chains are a compile error). Two `use` bindings targeting the same effect get **distinct parameter slots, seeds (`partSeed`), and state/trail instances**.
- A declarative `compose { ... }` block produces exact parity with `effects.Composite`:
  - `Def.Stateful` = OR of its parts' `Stateful` flags (so `glitter` remains stateless and cullable!).
  - Lifts `<alias>.blend`, `<alias>.opacity`, and every `<alias>.<param>`.
  - Computes `Gaps` and `CoordsFor` from its parts and accumulates premultiplied alpha.
- Imperative composition inside `fn frame(ctx: Frame)` is also supported via `render_child(alias)` and `blend_child(alias, mode, opacity)` when dynamic masks or custom drawing between layers are needed.

### 5.4 Timelines (Shows)

- A file containing `timeline { ... }` (without `fn frame`) compiles **directly to Glowstack's native `effects.ShowSpec` / `effects.Show()`** — zero Wasm overhead for pure shows, preserving `Def.Extra` (areas, named & inline mappings), `PartAge`, `ChildLap`, `Context.At`, nested shows, and `stack.ShowCopy` layer pinning.
- Imperative statements (`for`, `if`, `let`, helpers) inside `timeline` execute once at compile/load time and call `emit_cue(...)` to append cues to the `ShowSpec`.
- If a file defines **both** `timeline { ... }` and `fn frame(ctx: Frame)`, Glowstack renders the compiled `Show` first and blends the Wasm `frame` overlay on top.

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
| `color` / `rgb` / `rgba` / `rgbw` | `(f32, ...) -> color` | Construct linear-light color (`rgb` sets `w=0, a=1`) |
| `hsv` | `(h: f64, s: f64, v: f64) -> color` | Perceptual HSV decoded to linear-light RGB |
| `perceived` | `(level: f64) -> f32` | Perceptual `[0, 1]` → linear LED drive (`level^2.8`) |
| `c.scale(k)` / `c.with_alpha(a)` | method on `color` | Channel scaling / straight alpha replacement |
| `pal.at(pos: f64)` | method on `palette` | Samples resolved Glowstack palette (host-baked stops table in linear memory — exact linear interpolation between stops, zero per-pixel host calls) |
| `blend_color` | `(dst: color, src: color, mode: BlendMode, op: f32) -> color` | Exact match to `render.Blend` (`over`, `replace`, `add`, `max`, `multiply`) |

### 6.4 Anchored Motion & Clock Helpers

| Function | Signature | Behavior |
|---|---|---|
| `travel` | `(param_ref, t: f64, age: f64) -> f64` | Exact match to `Values.Travel(name, t, age)` (precomputed once per frame in frame header when `t == ctx.t && age == ctx.layer_t`) |
| `travel_since` | `(param_ref, t0: f64) -> f64` | Exact match to `Values.TravelSince(name, t0, ctx.t, ctx.layer_t, ctx.lap)` (requires `reach` attr; host call once per burst shell, not per pixel) |
| `way` | `(param_ref) -> Way` | Exact match to `Values.Way(name, ctx.layer_t, ctx.lap)` returning `{ dir: f64, weight: f64, anchored: bool }` |

### 6.5 Frame Buffer, Drawing & Trail Power Functions (`fn frame`)

| Function | Signature | Behavior |
|---|---|---|
| `clear` | `([col: color])` | Clears output buffer (default transparent black) |
| `pixel_info` | `(i: i32) -> Pixel` | Reads geometry of pixel `i` (`0 <= i < n`) |
| `pixel_at` | `(i: i32) -> color` | Reads current output color of pixel `i` |
| `set_pixel` / `add_pixel` | `(i: i32, col: color)` | Writes / additively blends pixel `i` |
| `draw_crisp` | `(center_u: f64, width: length, col: color)` | Half-open exact-pixel-width stamp along `u` |
| `draw_smooth` | `(center_u: f64, width: length, col: color)` | Anti-aliased sub-pixel stamp along `u` |
| `trail_decay` | `(half_life: f64)` | Exponential half-life decay of the per-layer trail buffer |
| `emit_trail` | `(center_u: f64, width: length, col: color)` | Stamps smooth light into the trail buffer |
| `composite_trail` | `(blend: BlendMode [, opacity: f32])` | Composites trail buffer onto output buffer |
| `shuffled_bags` | `(count: i32, cols: [color], seed: u64, anti_clump: bool) -> [color]` | Balanced shuffled color distribution with anti-clump pass |
| `array` | `(count: i32, init: T) -> [T]` | Allocates a slice of length `count` filled with `init` |
| `len` | `(xs: [T]) -> i32` | Returns slice or fixed-array length |

---

## 7. Wasm Compilation & Host ABI (`wazero`)

Glowstack embeds a pure-Go compiler (`internal/glowscript`) that compiles `.glow` → Wasm 1.0 binary bytes in memory and runs them via **`wazero`**'s native compiler engine (`amd64`/`arm64`, zero cgo, works in `distroless/static`).

### 7.1 Linear Memory Layout (Single-Call-Per-Frame ABI)

Exported Wasm functions:
- `gs_init(frame_ptr: i32, strip_ptr: i32) -> i32` — called once per layer creation or geometry change (resets persistent arena first). Returns status (`0 = ok`, `1 = fuel_exhausted`, `2 = oom`).
- `gs_set_params(params_ptr: i32) -> i32` — called only when `ctx.Params` changes; copies typed scalars, resolved lengths, color/struct lists, and resolved palette stops tables into linear memory.
- `gs_render(frame_ptr: i32, n: i32) -> i32` — called once per frame (`n = len(ctx.Pixels)`). Resets scratch arena on exit.

**Frame header (`FrameHeader`, 8-byte aligned):**
- `t, layer_t, dt, pitch: f64`
- `lap, frame, seed: u64`
- `n, full_count: i32` (`full_count == ctx.Count`, distinguishing partial-coverage subsets from full target)
- `smooth, has_xy, has_spill: i32`
- Base offsets (0 when absent): `u_ptr`, `x_ptr`, `y_ptr`, `z_ptr`, `dl_ptr`, `stretch_ptr`, `spill_ptr`, `index_ptr` (full-target ranks `ctx.Index`), `id_ptr` (global pixel IDs `ctx.Pixels`), `out_ptr`.

**Per-pixel arrays** (matching `render.Context` precision directly to minimize copy overhead):
- `u, x, y, z, dl, stretch, spill`: `[n]f32` (4 bytes/px each)
- `index, id`: `[n]i32` (4 bytes/px each; zero-extended to `u64` for `p.id`)
- `out`: `[n]color` (`5 * f32` = 20 bytes/px, bulk-copied into Go's `out []color.Color`)
- `trail`: `[n]color` (allocated lazily only if the script calls any of `trail_decay`, `emit_trail`, or `composite_trail`)

*(Note: because `timeline` compiles to native `effects.Show`, nested `Context.At`, `Geometry.Extra`, and `Geometry.Masks` are handled natively by `effects.Show` before invoking each cue's Wasm effect on its gathered slice.)*

### 7.2 Minimal Host Imports

Because transcendentals (`sin`/`cos`/`exp`/`pow`/`cbrt`), `hash`, `perlin`, `fbm`, and palette-stop interpolation all compile directly into Wasm instructions, **0 host calls occur inside per-pixel loops**. Host imports are strictly cold-path / once-per-object:
- `gs.travel_since(param_idx: i32, t0: f64) -> f64` (used only by effects with `reach`, e.g. once per live burst shell)
- `gs.diag_warn(ptr: i32, len: i32)` (rate-limited diagnostic message)

### 7.3 Performance & Conformance Bar

- **Performance target:** Wasm effect render time within **1.5× of native Go** on equivalent effects (well inside Glowstack's 25 ms / 40 fps frame budget across 22k pixels).
- **Conformance bar:** Ported stateless effects match Go reference outputs within **≤ 1 LSB after 8-bit LED quantization** (accounting for pure-Wasm libm ULP differences). Intentionally stateful replacements (such as stateful `bulbs.glow`) are tested against their own visual/behavioral invariants rather than stateless seek-replay equivalence.

---

## 8. Show Editor Integration (Drafts, Undo & CST Preservation)

Rather than inventing a parallel `/api/v2` timeline API, `.glow` shows integrate directly into Glowstack's existing show lifecycle (`internal/app/shows.go`, `internal/uiapi/`, `ui/src/show/send.ts`):

1. **Pure declarative `timeline` shows compile to `config.Show` / `effects.ShowSpec`.**
   - Every existing editor command (`show.cue.add/change/move/remove`, `show.act.*`, `show.set`, `show.undo/redo`, `show.discard`, `rehearse`, `show.put_on`) continues to operate on the server's per-session draft `config.Show` model with exact undo/redo and `base`/`expect` concurrency guards (`changed` / `shows_changed`).
   - Active layers continue to pin `stack.ShowCopy` in `state.json` so editing or saving a show never changes a show currently playing on the house.
2. **`.glow` is the on-disk serialization written on `show.save`.**
   - Saving a show closure (`ShowChange.More`) formats each saved `.glow` file with `glowfmt` and commits atomically under `app.showMu` + `LockData`.
   - When a `.glow` file contains custom comments or procedural/hybrid code alongside declarative cues, the CST preserves byte spans for non-declarative regions; `show.save` patches the declarative `act`/`cue` declarations and preserves user comments and scripted blocks.
3. **Scripted/procedural tracks & playhead seeking in `ShowEditor`.**
   - Declarative `act` and `cue` declarations project as editable items.
   - Procedural cues emitted by a compile-time `for`/`if` statement inside `timeline` (or an attached `fn frame` overlay) project as read-only `"scripted"` tracks with a source line/column link to open the code editor.
   - **Show rehearsal playhead seeking stays:** jumping the show playhead to timestamp `T` evaluates the show at `T` directly (skipping cues that already ended) and, for any active stateful cue (`at <= T < at + for`), initializes it and fast-forwards it at fixed `dt` from `0` to `T - at` (bounded by a warmup cap) — no stateless reversible-tile math required in leaf scripts.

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
  - Exactly **1 blank line** between top-level declarations, except consecutive single-line declarations of the **same kind** (`param`, `use`, `area`, `mapping`, `const`, `state`), which stay grouped with 0 blank lines between them and 1 blank line separating different kinds.
  - Inside blocks, consecutive blank lines collapse to at most **1 blank line**; leading/trailing blank lines inside `{ ... }` are removed.

### 9.3 Spacing Rules

- **Binary & assignment operators**: 1 space on each side (`a + b`, `x += 1`, `a == b`, `x && y`, `a & b`, `a << 2`, `1 / s`). Ranges have **0 spaces** around `..` and `..=` (`0..n`, `0s..40s`).
- **Unary operators**: 0 spaces after `-`, `!`, `~` (`-x`, `!busy[k]`, `~mask`).
- **Colons**: **0 spaces before `:`**, 1 space after (`p: Pixel`, `blend: .over`, `color: #ff9a2e`).
- **Commas & semicolons**: 0 spaces before, 1 space after (unless at end of line).
- **Parentheses & brackets**: 0 spaces inside (`f(a, b)`, `arr[i]`, `[1, 2, 3]`). No space before `(` in calls or `timeline(`.
- **Braces**:
  - Opening `{` stays on the same line with 1 space before it (`if x > 0 {`, `fn pixel(ctx: Frame, p: Pixel) -> color {`).
  - Closing `}` on its own line, except `else` (`} else {`, `} else if cond {`) and single-line `RecordBlock` / `ParamAttrs` / `EnumDecl` (`{ color: #ff9a2e; period: 3s; }`).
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

Consecutive single-line declarations of the **same kind** (`param`, `wled`, `use`, `area`, `mapping`, `state`) align their `=` (or `->` in `wled`) column and trailing `//` comments — **never** inserting spaces before `:`:
- Multi-line declarations (such as a multi-line `param [color] colors = [ ... ];`) terminate or sit outside the aligned single-line group.
- **Fixed-point rule**: layout wraps lines *first* (before alignment). Alignment padding is then applied only if every line in the group stays ≤ 100 columns after padding; if padding would push any line past 100 columns, that group is left unaligned (1 space around `=` / `->`). This guarantees `glowfmt(glowfmt(src)) == glowfmt(src)` in a single pass.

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
  coords: u;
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
  sx   -> gradient.speed   exp(0m/s, 10m/s);
  ix   -> sparkle.density  exp(0/m/s, 50/m/s);
  pal  -> gradient.palette;
  col0 -> gradient.colors.0;
  col1 -> gradient.colors.1;
  col2 -> sparkle.color;
}

use gradient = "gradient" { palette: "Rainbow"; };
use sparkle  = "sparkle"  { density: 10/m/s; };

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

param length   width         = 2px { measure: physical; doc: "size of each lit bulb"; };
param length   spacing       = 0.43m { doc: "center-to-center distance between bulbs"; };
param fraction twinkle       = 0.6;
param rate     swaps         = 0.5/s { doc: "swaps per 16-bulb section"; };
param SwapCue  swap_cue      = .crouch;
param duration swap_cue_time = 1s;
param speed    swap_speed    = 15ft/s { unsigned: true; };
param length   tail          = 1ft;
param color    background    = #000000;
param bool     overlay       = false;
param seed     seed          = 0;

struct Swap {
  a: i32;
  b: i32;
  col_a: color;
  col_b: color;
  age: f64;
  run_dur: f64;
  active: bool;
}

state sockets: [color];
state busy: [bool];
state active_swaps: [Swap; 16];
state spawn_accum: f64 = 0.0;
state rng_step: u64    = 0;

fn init(ctx: Frame, strip: Strip) {
  let n = max(1, ceil(strip.u_span / spacing.meters) as i32);
  let s = hash(ctx.seed, seed);
  sockets = shuffled_bags(n, colors, s, anti_clump: true);
  busy = array(n, false);
  for slot in 0..16 {
    active_swaps[slot].active = false;
  }
}

fn twinkle_level(ctx: Frame, k: i32) -> f64 {
  if twinkle <= 0.0 {
    return 1.0;
  }
  let s = hash(ctx.seed, seed);
  let ku = k as u64;
  let h1 = hash(s, ku, 101);
  let h2 = hash(s, ku, 202);
  let p1 = 1.6 + unit(h1) * 1.8;
  let p2 = 0.75 + unit(h2) * 1.05;
  let w1 = sin(TAU * (wrap(ctx.t, p1) / p1 + unit(hash(h1, 1))));
  let w2 = sin(TAU * (wrap(ctx.t, p2) / p2 + unit(hash(h2, 1))));
  var br = (1.0 - 0.48 * twinkle) + (0.55 * w1 + 0.45 * w2) * (0.36 * twinkle);

  let shifted = ctx.t + unit(hash(s, ku, 303)) * 2.8;
  let win = floor(shifted / 2.8) as u64;
  if unit(hash(s, ku, win, 404)) < 0.8 * twinkle {
    let dt_win = (shifted - (win as f64) * 2.8) - unit(hash(s, ku, win, 505)) * 2.5;
    if dt_win >= 0.0 && dt_win <= 0.3 {
      let g = sin(PI * dt_win / 0.3);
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
    .crouch => {
      var spark = 0.0;
      if p < 0.18 {
        br = lerp(start_br, 0.08, smoothstep(p / 0.18));
      } else if p < 0.36 {
        br = 0.08;
      } else if p < 0.48 {
        let s = smoothstep((p - 0.36) / 0.12);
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
        let d = sin(((p - 0.14) / 0.26) * PI);
        br = 1.0 - 0.9 * d * d;
      } else if p >= 0.5 && p < 0.76 {
        let d = sin(((p - 0.5) / 0.26) * PI);
        br = 1.0 - 0.9 * d * d;
      }
    }
    _ => {
      br = lerp(start_br, 1.0, smoothstep(p / 0.25));
    }
  }
  draw_crisp(pos_u, width, c.scale(perceived(br)));
}

fn try_spawn_swap(ctx: Frame) {
  let n = len(sockets);
  if n < 2 || swap_speed <= 0.0 {
    return;
  }
  for slot in 0..16 {
    if active_swaps[slot].active {
      continue;
    }
    rng_step += 1;
    let h = hash(ctx.seed, seed, rng_step);
    let a = (h % (n as u64)) as i32;
    if busy[a] {
      return;
    }
    let lo = max(0, a - 4);
    let hi = min(n - 1, a + 4);
    for j in lo..=hi {
      if j != a && !busy[j] && sockets[j] != sockets[a] {
        let dist = abs((j - a) as f64) * spacing.meters;
        busy[a] = true;
        busy[j] = true;
        active_swaps[slot] = Swap(
          a: a,
          b: j,
          col_a: sockets[a],
          col_b: sockets[j],
          age: 0.0,
          run_dur: 0.24 + dist / swap_speed,
          active: true,
        );
        return;
      }
    }
    return;
  }
}

fn frame(ctx: Frame) {
  let persist = select(swap_speed > 0.0, tail.meters / swap_speed, 0.0);
  if persist > 0.0 {
    trail_decay(persist * 0.5);
  }
  if overlay {
    clear();
  } else {
    clear(background);
  }

  let n = len(sockets);
  if swaps > 0.0 && n > 1 {
    spawn_accum += ctx.dt * swaps * ((n as f64) / 16.0);
    while spawn_accum >= 1.0 {
      spawn_accum -= 1.0;
      try_spawn_swap(ctx);
    }
  }

  for k in 0..n {
    if !busy[k] {
      let pos_u = ((k as f64) + 0.5) * spacing.meters;
      draw_crisp(pos_u, width, sockets[k].scale(perceived(twinkle_level(ctx, k))));
    }
  }

  for slot in 0..16 {
    if !active_swaps[slot].active {
      continue;
    }
    active_swaps[slot].age += ctx.dt;
    let sw = active_swaps[slot];
    let pos_a = ((sw.a as f64) + 0.5) * spacing.meters;
    let pos_b = ((sw.b as f64) + 0.5) * spacing.meters;

    if sw.age < swap_cue_time {
      let p = sw.age / swap_cue_time;
      draw_cue(pos_a, sw.col_a, twinkle_level(ctx, sw.a), p);
      draw_cue(pos_b, sw.col_b, twinkle_level(ctx, sw.b), p);
    } else if sw.age < swap_cue_time + sw.run_dur {
      let e = ease_in_out_cubic((sw.age - swap_cue_time) / sw.run_dur);
      let cur_a = lerp(pos_a, pos_b, e);
      let cur_b = lerp(pos_b, pos_a, e);
      draw_smooth(cur_a, width, sw.col_a);
      draw_smooth(cur_b, width, sw.col_b);
      if persist > 0.0 {
        emit_trail(cur_a, width, sw.col_a);
        emit_trail(cur_b, width, sw.col_b);
      }
    } else {
      sockets[sw.a] = sw.col_b;
      sockets[sw.b] = sw.col_a;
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
    palette: "ember";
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

1. **Embedded library** (`//go:embed internal/effects/scripts/*.glow`): ships all built-in effects (`solid`, `bands`, `gradient`, `sparkle`, `chase`, `noise`, `breathe`, `burst`, `bulbs`, `glitter`, spatial motifs).
2. **Site config scripts** (`/config/scripts/*.glow`, read-only): site-specific custom effects and shows.
3. **App-saved scripts** (`/data/scripts/*.glow` + `scripts.meta.json`): live edits and forks created in the UI; overrides embedded/config scripts of the same ID while recording the original SHA-256 hash so the UI shows `"edited"` / `"revert"` / `"upstream updated"`.
4. **Layer version pinning**: every active `stack.Layer` pins the content hash and compiled module (`render.Def`) of the script(s) it started with (`Registry.Replace` leaves built layers on their previous `Def`). Saving or editing a script recompiles and updates `render.Registry` in place (preserving its WLED FX ID) without disrupting what is currently playing on the lights.

### 11.2 Phased Implementation Roadmap

1. **Phase 1 — Lexer, CST Parser, Type Checker & `glowfmt`**:
   - Package `internal/glowscript/{syntax,fmt,types}`.
   - Full unit tests: make all four §10 examples executable golden fixtures, fuzz testing, `fmt(fmt(x)) == fmt(x)` property tests, comment-preservation tests.
2. **Phase 2 — Wasm Compiler, Embedded Math Lib & `wazero` Runtime**:
   - Package `internal/glowscript/{wasmgen,runtime}`.
   - Implement `pixel` + `init`/`frame` + `compose` ABI, compiler-injected fuel counter, persistent/scratch arenas, pure-Wasm math/noise/palette kernels, and differential performance benchmarks.
3. **Phase 3 — Conformance Port of All 10 Built-in Effects + `glitter`**:
   - Port `solid`, `breathe`, `gradient`, `noise`, `sparkle`, `chase`, `bands`, `burst`, `spatial-field`, `bulbs`, and `glitter` to embedded `.glow` scripts.
   - Verify Go effect & WLED tests pass (within ≤ 1 LSB quantized tolerance on stateless ports; dedicated behavioral suite for stateful `bulbs.glow`).
4. **Phase 4 — `timeline` Lowering & `ShowEditor` Integration**:
   - Lower `timeline`/`act`/`cue` directly to `effects.ShowSpec` (keeping `ShowEditor` commands, drafts, undo, closure save, and `ShowCopy` pinning intact), add code-editor tab and read-only scripted track badges.
5. **Phase 5 — Retire Legacy Go Effects & YAML `composites:`**:
   - Remove duplicate Go effect implementations (keeping `internal/calibrate/effect.go` and `effects.Show` in Go), and keep YAML `presets.yaml` / `shows` read compatibility or one-shot migration to `.glow`.
