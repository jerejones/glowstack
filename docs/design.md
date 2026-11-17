# Glowstack design

Status: living spec. Most of it is built; `architecture.md` describes the
code and records where it refines this document. This document fixes the
vocabulary, the configuration shapes and the effect model. Examples use
made-up installations only.

## Principles

1. **Flexibility first.** The installation's physical facts go in
   configuration: where pixels are and which ones meet. Everything about how a
   look appears is a parameter chosen at run time: color, palette, speed,
   direction, size, density and which coordinate system to use. Nothing about
   a look is compiled in.
2. **Separate the house from the look.** House config describes hardware and
   geometry, and changes only when the hardware does. Looks are layers made of
   an effect, its parameters and a target. They change all the time.
3. **Physical units.** Lengths are in meters, speeds in meters per second and
   rates per second. A pattern is the same size on every strip, whatever the
   controller, segment length or frame rate. `px` is accepted as a unit and
   means one LED pitch on the run in question. The exception is deliberate
   stretching or compression, where a flow makes runs of different lengths
   stay in step.
4. **Effects are functions of place and time.** Wherever possible a pixel's
   color is `f(coordinate, t, params, seed)`. That keeps controllers in sync
   for free, makes restarts seamless and lets the preview match the house
   exactly. Effects that need state, like fire or ripples, keep it inside
   their layer.
5. **One frame buffer, many outputs.** Glowstack renders every pixel centrally
   and slices the result per controller. Controllers display pixels and
   nothing else.

## Vocabulary

| Term | Meaning |
|---|---|
| **Controller** | A physical WLED device that receives frames over the network. It has an address and its outputs; its pixel count is their total. |
| **Output** | One WLED output, which drives one data pin: a contiguous index range. Numbered from 1 in WLED's order, as WLED's LED settings show them. Outputs are laid end to end, so each starts where the one before ends. Runs name their LEDs by output; otherwise outputs are used for frame-rate and power budgeting only. |
| **Pixel** | One addressable LED, identified on the wire by `(controller, index)`. Internally every pixel gets a dense global id. Config files never store an index: they count from an output's or a run's first LED, so changing one output's count moves nothing else. |
| **Run** | A physically continuous stretch of pixels on one or two consecutive outputs, between two nodes, with a known direction. Runs are the unit of layout. |
| **Offset** | A position on a run, counted from its first LED in data order (its lowest index), whichever way the run goes. Anchors, dead ranges and area ranges use offsets. |
| **Node** | A named point in the house's layout graph: a corner, an end, a junction or a sync point. |
| **Anchor** | A statement that a particular pixel sits at a node, for example "offset 402 is at node `shed-sw`". Anchors split runs into edges. |
| **Edge** | A connection between two nodes in the layout graph. A **strip edge** carries pixels. A **gap edge** has physical length but no pixels, like a gate or doorway. A **link edge** has zero length and no pixels, and ties two nodes that aren't physically connected but should line up. |
| **Sync point** | A node where effects must line up. Any node can be one. A link edge makes two nodes one sync point. |
| **Position** | Optional physical position of a pixel, `x, y, z` in meters with Z up. It comes from the scene model, or from a floor plan (then `z` is the plan's elevation). Used by the live map and by spatial mappings. |
| **Scene model** | A 3-D model of the site (glTF binary, `.glb`) that carries each run's shape and the building drawn around it. Site data. |
| **Plan coordinates** | The `x, y` part of a position. On a floor plan it is the only part known. |
| **Mapping** | A rule that gives every pixel a coordinate: flow distance, position, radius, or raw index. Effects read coordinates and never read indices. |
| **Flow** | A mapping kind: position along the layout graph from an origin, with edge orientations. |
| **Flow position (`u`)** | A pixel's coordinate in a flow. Measured in meters *of the reference path*, so it equals physical distance only where nothing is stretched. |
| **Pinned node** | A node whose `u` is fixed before edges are filled in: by the reference path, by a link to another pinned node, or by an explicit value. |
| **Stretch** | Physical meters per meter of flow position on an edge (`dl/du`). 1 means unchanged. Above 1 the run is longer than the reference, so the pattern is **stretched**: physically bigger, and it moves faster. Below 1 the run is shorter, so the pattern is **compressed**: physically smaller, and it moves slower. |
| **Reference path** | The path between two pinned nodes whose physical length defines the `u` distance between them. Other parallel paths stretch or compress to match. |
| **Area** | A named set of pixels, defined as a union of runs or run sub-ranges. Areas may overlap. |
| **Zone** | An area that Home Assistant sees as one virtual WLED device. |
| **Segment** | A WLED-API term. It is one area within a zone's virtual device. |
| **Effect** | Code that turns coordinates, time and parameters into colors. It declares a parameter schema. |
| **Palette** | A named color gradient: stops, an interpolation mode and wrapping. |
| **Layer** | An effect, its parameter values, a place (a target area, or a set of areas less some), a mapping, a blend mode, an opacity and a lifetime. |
| **Stack** | The ordered list of active layers. For each pixel, the top layer that covers it wins, subject to blending. Removing a layer reveals whatever is below. |
| **Preset** | A saved, named layer specification (effect plus parameters), reusable on any area. |
| **Frame** | One rendered instant of every pixel, stamped with the shared clock time. |

## Configuration files

Configuration is YAML, versioned with a top-level `schema:` number and
validated at load with errors that point to the file and line. It's split by
how often it changes:

| File | Contents | Changes when |
|---|---|---|
| `glowstack.yaml` | Optional program settings: `fps`, `boot`, default `fade` times, power-limit `power: { group, release }`, `dither`, live map presentation `map:` | Rarely |
| `controllers.yaml` | Controllers, outputs, transport settings | Hardware or network changes |
| `layout.yaml` | Runs, nodes, anchors, edges, the scene model and plans that give runs their shape | Strips are repaired, moved or measured |
| `areas.yaml` | Areas and zones, virtual device identity | Grouping changes |
| `mappings.yaml` | Named flows and spatial mappings | New ways of looking at the house |
| `palettes.yaml` | User palettes, adding to the built-ins | Taste |
| `presets.yaml` | Saved looks | Taste |

Glowstack writes its own files to a separate folder. It never rewrites the
hand-edited ones:

| File | Contents | Changes when |
|---|---|---|
| `anchors.yaml` | Measured anchors from calibration; overrides `layout.yaml` | Calibration |
| `presets.saved.yaml` | Presets saved through the API or HA; adds to `presets.yaml` | Saved from HA |
| `places.yaml` | Places' names, order and groups, kept by the app | A place renamed, moved or grouped |
| `mappings.saved.yaml` | Travels made, changed, named, ordered and deleted in the app; over `mappings.yaml` | A travel saved in the app |
| `state.json` | The current stack | Every change (debounced) |
| `brightness.json` | Master and zone brightness, so a restart doesn't jump to full | Every change (debounced) |
| `dimmers.json` | Who last set the whole-house and each zone's brightness, and when | Every change (debounced) |
| `history.json` | Who changed what: the last seven days, at most 5,000 changes | Every change (debounced) |

All of these are site data. They're mounted into the container and are never
committed to this repo. `examples/` holds fictional installations only (see
`docs/architecture.md`, "Example sites").

#### Storage

- **Plain files, not a database.** All config and state are text files
  (YAML, plus JSON for state). Site config lives in a private git repo, where
  text gives readable diffs, review and revert, and both people and coding
  agents can edit it directly. A SQLite file would be an opaque binary to
  git. The data is small (thousands of pixels, hundreds of anchors, dozens of
  layers and presets) and is held entirely in memory, so the storage format
  doesn't affect performance. Glowstack is the only writer and never queries
  its storage, so a database's transactions, concurrency and queries buy
  nothing.
- **Two folders.** The config folder is hand-edited, versioned and mounted
  read-only. The data folder is writable and holds what Glowstack writes.
  Useful machine-written files (`anchors.yaml`, `presets.saved.yaml`) are
  copied back into the config repo by hand when they should be versioned.
  `state.json` is never versioned. Having Glowstack commit to a git clone
  itself is a possible later option, but it needs a remote and credentials
  on the host.
- **Safe writes.** Every write goes to a temporary file in the same folder,
  is synced, then renamed over the old file, so a crash or power cut never
  leaves a partial file.
- **Debounced.** Stack changes (for example HA slider drags) are saved at
  most about once a second, plus once at shutdown.
- **Behind an interface.** Storage sits behind a small Go interface, so a
  different backend can be swapped in later without touching the rest.
- **History is not stored here.** Metrics and event history (frame times,
  power limiting, controller reboots) go to HA or a metrics system, not to
  Glowstack's files.

### Controllers

```yaml
schema: 1
controllers:
  - id: shed
    host: 192.0.2.21          # IP or hostname
    transport: ddp            # ddp now; e131/artnet possible later
    port: 4048                # DDP port
    http_port: 80             # JSON API port, for read-only health checks
    channels: rgbw            # rgb | rgbw: bytes per pixel on the wire
    max_fps: 40               # cap; also derived from the longest output
    outputs:                  # every WLED output, in WLED's order
      - { output: 1, gpio: 16, count: 600,  max_ma: 6000 }
      - { output: 2, gpio: 3,  count: 1200, max_ma: 6000 }
    power:
      max_ma: 10000           # optional controller/supply total, like WLED's ABL total
      led_ma: { r: 12, g: 12, b: 12, w: 20, idle: 1 }   # per pixel at full; per strip type
    white: explicit           # explicit | auto. Who computes the W channel
```

Notes:

- **Outputs** are listed in WLED's order, every one of them, because each
  takes up index space. `output:` is WLED's output number, optional but
  checked against the position. Each output starts where the previous one
  ends and the controller's pixel count is the total, so changing one count
  is the only edit when a strip is cut or extended. `gpio:` is for
  information only: messages and the map show "output 2 (GPIO 3)".
- **Power limits** are per output, like WLED's per-output current limit, plus
  an optional controller total. `max_ma` omitted means unlimited. See the
  brightness pipeline for how limits are applied.

- **DDP framing.** Each packet holds at most 1440 data bytes, which is 360
  RGBW pixels. The offset is in bytes. The push flag goes on the last packet
  of a frame so the controller shows the whole frame at once. Checked
  against WLED's receiver (`wled00/e131.cpp`): flags `0x40` (version 1)
  plus `0x01` (push), data type `0x0B` RGB or `0x1B` RGBW, destination 1.
  All packets of a frame share one sequence number (1–15), advancing per
  frame, which WLED's optional out-of-sequence check always accepts. See
  `internal/output/ddp`.
- **Wire-time ceiling.** About 30 µs per RGB pixel and 40 µs per RGBW pixel
  per output. Glowstack warns when `max_fps` can't be reached on the longest
  output.
- **Controller settings Glowstack relies on.** They should be checked and
  reported at startup with read-only `/json/cfg` queries, never changed
  automatically:
  - realtime receive enabled
  - "use main segment only" off
  - a realtime timeout, so the controller falls back to its own state if
    Glowstack stops
  - realtime gamma correction off (`no-gc`)
  - "force max brightness" on (`maxbri`) if Glowstack owns brightness
  - auto-white off if `white: explicit`
  - whether an LED map is active (`rlm`), because it remaps indices
- **Health.** Poll `/json/info` slowly to detect reboots, firmware changes
  and an unexpected pixel count. An unreachable controller never stalls
  rendering for the others.

### Layout

The layout is a graph. Runs supply the pixels, anchors pin pixels to nodes,
and the solver turns that into edges.

```yaml
schema: 1
pitch: 1/60 m                  # default LED pitch; a run may override it

scene: { glb: site.glb }       # optional 3-D scene model; see "Scene models"
plans:                         # optional floor plans
  - { svg: plan.svg, scale: 0.05 m, z: 0 m }

nodes:                         # optional declarations; anchors can create nodes too
  - { id: shed-ne, label: "shed NE corner" }
  - { id: tower-top, sync: true }

runs:
  - id: shed-eave
    controller: shed
    output: 1                  # or outputs: [1, 2] for a strip fed by two
    leds: [0, 1199]            # optional; counted from the output's first LED
    path: [shed-se, shed-sw, shed-nw, shed-ne]   # node sequence the run passes
    anchors:                   # which offset sits at each interior node
      - { node: shed-sw, offset: 402 }
      - { node: shed-nw, offset: 815 }
    model: { glb: "site.glb#shed-eave" }             # optional 3-D shape
    plan: { svg: "plan.svg#eave", reverse: false }   # optional 2-D shape
    lengths:                   # optional measured lengths between path nodes
      - { from: shed-sw, to: shed-nw, length: 6.9 m }

  - id: tower
    controller: shed
    output: 2
    reverse: true              # wired from tower-r: the path starts at its last LED
    path: [tower-l, tower-top, tower-r]
    anchors:
      - { node: tower-top, offset: 100 }

edges:                         # non-strip edges
  - { kind: gap,  from: fence-end, to: wall-start, length: 1.2 m }
  - { kind: link, from: tower-top, to: shed-eave-mid }   # disconnected but aligned

dead:                          # pixels physically present but unlit or hidden
  - { controller: shed, output: 2, leds: [0, 5] }   # by output, or
  - { run: tower, offsets: [0, 5] }                 # by run
```

- **Which LEDs.** A run names its output (`output: 3`) or consecutive
  outputs (`outputs: [1, 2]`), and by default takes all of them, so it
  follows its output's count. `leds: [a, b]` takes part of it, counted from
  the first output's first LED, low to high and inclusive.
- **Direction.** A run's path goes in data order, from its lowest LED,
  unless `reverse: true` says it starts at its highest. This is separate
  from `plan: { reverse: true }`, which says only the drawing runs the other
  way.
- **Offsets.** Anchors count from the run's first LED in data order (its
  lowest), whichever way the run goes. Nothing in the config counts from
  the controller's first pixel, so cutting or extending one output moves
  nothing on the others. The API, the map and DDP still use `(controller,
  index)`, worked out when the config loads.

- **Node at an arbitrary pixel.** A link may need a node partway along a run,
  like `shed-eave-mid`. Declare it with an extra anchor on that run.
- **Edge length.** By default the length is pixel count × pitch. A measured
  length in the run's `lengths:` list overrides it for the stretch between
  two consecutive path nodes, for example where a strip is cut and jumped
  around an obstacle.
- **Positions along a run.** Positions are measured in pixel cells: the run
  starts at 0, pixel *k*'s center is at *k* + ½ and the run ends at its
  pixel count. An anchor puts its node at its pixel's center. The run's two
  end nodes sit at the run's ends, so they take no anchor.
- **Run shape.** A run's shape is an ordered list of vertices, each with an
  optional node id, drawn in data direction. It comes from the scene model
  (`model:`, 3-D) or a floor plan (`plan:`, 2-D). Both feed the same solver;
  the only difference is that model vertices have a height. When the layout
  has a `scene:`, positions come from `model:` shapes and `plan:` shapes are
  ignored for positions, so 2-D and 3-D never mix in one view. A run with
  neither has no position.
- **Positions.** Pixels are spaced evenly along the shape between anchors.
  Anchors can name shape vertices so that corners land on corners. Anchors
  can be estimated from the drawing (see "Drawing first, measuring later").
- **What the solver produces.** A pixel table with, for each pixel: global
  id, controller, index, run, edge, distance along the edge, and position
  `x, y, z` if known.
- **Validation:**
  - every pixel belongs to at most one run
  - anchors are monotone along their run
  - nodes referenced by edges exist
  - reports pixels that aren't in any run

#### Drawing first, measuring later

Corner indices are hard to know up front. Glowstack can start from the
drawing and refine from there:

1. **Draw the runs.** Each run gets an SVG path on the plan, drawn in data
   direction from its first pixel, with a vertex at every corner and feature.
   Vertices can carry node ids: a `data-nodes` attribute on the path lists
   one node id per drawn vertex, in order (empty entries leave a vertex
   unlabeled), so the path doubles as the run's node list. The path itself
   is found by its `id` or `inkscape:label`.
2. **Estimate anchors.** Glowstack knows the run's pixel count and pitch,
   which give its true physical length. It scales the drawn path to that
   length and places each vertex at the offset proportional to its distance
   along the path. Example: a vertex 40% of the way along a 1,000-pixel run
   is estimated at offset 400. A plan scale (from a known dimension) isn't
   needed for this, only for checking.
3. **Mark confidence.** Each anchor records where it came from:

   ```yaml
   anchors:
     - { node: shed-sw, source: estimated }                # from the drawing
     - { node: shed-nw, offset: 815, source: measured }    # confirmed on site
   ```

   Everything (solver, mappings, effects, live map) works the same with
   estimated anchors, so looks can be designed before anything is measured.
   The live map shows estimated anchors differently from measured ones.
4. **Refine on site** with Glowstack's calibration mode (below). Each
   measured anchor fixes the run piecewise: unmeasured vertices between two
   measured anchors are re-estimated proportionally *within that stretch*,
   so one measurement improves its neighbors too.
5. **Let the measurements correct the drawing.** Pixels are placed on the map
   piecewise between anchors, so a drawing with wrong proportions still shows
   corners on corners once they're measured. The drawing only needs the right
   shape, not the right dimensions.

Drawn proportions can be well off. Simplified plans miss steps and dormers
and misjudge lengths, so an error of 10–20% is normal. Glowstack reports, per
run, the drawn length (when the plan scale is known) against the pixel-count
length. A large mismatch suggests a missing corner, hidden slack, a jumper
gap or a wrong pixel count.

The same applies to a scene model. Its units are meters, so no scale is
needed and the length check is always available.

#### Scene models

A scene model is a glTF binary (`.glb`) of the site, usually exported from a
3-D modeling tool. It does two jobs: it gives runs their 3-D shape, and it is
the building the live map draws around the pixels. It is site data, mounted
with the config.

**Frame.** Glowstack works in meters with Z up. glTF is Y up, so a scene
point `(X, Y, Z)` becomes `(X, −Z, Y)` on load. The scene states its frame
in scene-level extras, and Glowstack refuses a scene that doesn't:

```json
{ "glowstack": { "schema": 1, "units": "m", "axes": "gltf-y-up" } }
```

**Runs.** A run's shape is a glTF node with these extras:

| Extra | Required | Meaning |
|---|---|---|
| `glowstack_run` | yes | Run id, as in `layout.yaml` |
| `points` | yes | Ordered vertices in scene coordinates, first vertex at the run's lowest LED |
| `nodes` | yes | Comma-separated node id per vertex; empty entries leave a vertex unlabeled |
| `controller` | no | Checked against `layout.yaml` when present; a mismatch is a load error |
| `basis` | no | Per-vertex provenance (`measured`, `model`, `estimated`, with a note), shown by inspect |
| `status` | no | The strip's condition: `working` (the default), `inop` (installed, not wired yet), `repair` (needs repair) or `replace` (to be replaced). The new UI draws the last three as its "Not wired yet", "Needs repair" and "To be replaced"; any other value reads as not wired yet |

`layout.yaml` stays the source of truth for controllers and LEDs; the model
only supplies shape. It carries no pixel indices, so changing an output's
count doesn't need a re-export (an old exporter's `indices` extra is
ignored). `points` is authoritative: glTF doesn't promise
to keep line vertices in order, so any line mesh on a run node is display
only. `model: { glb: "site.glb#shed-eave" }` names the run node by its
`glowstack_run` value.

**Controllers.** A node whose extras carry `glowstack_controller` says
where a controller physically is:

| Extra | Required | Meaning |
|---|---|---|
| `glowstack_controller` | yes | Controller id. Usually one from `controllers.yaml`; a board the config doesn't list (not wired yet, say) may have one too |
| `point` | yes | `[x, y, z]` in scene coordinates |
| `label` | no | Human description, shown with Labels on |
| `basis` | no | Provenance (`measured`, `estimated`, with a note) |

The live map draws a square at each one, gray for a board the config
doesn't list, with a Setup chip to hide them. In Outputs mode a dashed line
joins a controller to each of its outputs' input rings. It shows which
board feeds which strip, not the cable's route. Any mesh on the node is
display only; the map hides it.

**Building.** Every other mesh in the scene is drawing. Line meshes draw as
lines and triangle meshes as faint surfaces. Each mesh node is a **scene
layer**, named by its node name, that the map can style and toggle (see
"Live map"). Glowstack doesn't interpret the building; it only draws it.

**Plans alongside a model.** A site can keep its floor plans for reference
and for drawing new runs. When `scene:` is set the map shows the model, not
the plans, and run positions come from the model. Runs not yet in the model
are listed but not drawn.

#### Calibration mode

This is a guided way to turn estimates into measurements, using the live map
and the real lights together:

- **Pick a node** on the live map, or step through the unmeasured ones in
  order.
- **Light the guess.** Glowstack pushes a temporary top layer over the
  area. It lights the estimated pixel in white, its neighbors as a
  color-coded ruler (every 10th pixel marked, for example), and everything
  else dim. Normal layers are untouched underneath and come back when
  calibration ends.
- **Nudge** with buttons from a phone, standing outside: ±1, ±10. Then
  **confirm.** The anchor becomes `measured` and the rest of the run is
  re-estimated.
- **Coarse pass.** A band view lights 100-pixel blocks in alternating colors
  for photographing a whole face at once.
- **The new UI's Calibrate** (Workshop, phone and desk) walks the points in
  walking order. It arrives idle; "Start · lights the real house" is the one
  press that lights anything, and the light goes off with the X (Stop
  calibrating at a desk), ten minutes after the last touch, or when the walk
  ends with nothing left on it to light. Each of those is recorded, and the
  idle screen says how the light ended and what of that lighting is still
  held. A server restart ends the light too, as a new start with no record.
  Phone and desk are one session. See `docs/architecture.md`, WP17.
- **Other features** use the same flow: run ends, gap lengths (entered by
  hand), dead pixels, link points between floors.
- **Where it's written.** Measurements are stored in a machine-written
  `anchors.yaml` in the data folder that overrides the hand-written layout. Glowstack never
  rewrites hand-edited YAML, and the file diffs cleanly in git.

Calibration needs DDP output to the controllers involved. Everything before it
(drawing, estimating, designing looks on the map) works with no hardware.

How it works:

- **One session at a time**, held by the server, so a phone and a laptop see
  the same one. It has a *target*: `anchor` (run, node), `end` (run,
  `first` | `last`), `link` or `gap` (its two nodes), `dead` (controller,
  first and last index) or `bands` (a run or a controller). A target has one
  or two *cursors* (a link has one per side, a dead range one per end); the
  nudge buttons move the selected one along its run, so `+` always means
  "towards the run's end", whichever way the run was drawn.
- **The calibration layer** is an ordinary layer with owner `calibration`
  and the internal `calibration` effect (hidden from effect lists and the
  WLED API). It targets the implicit area `run:<id>` or
  `controller:<id>`, so only the controllers involved light up. It is never
  written to `state.json`, and it stays on top: a layer pushed during a
  session ends up underneath it within half a second.
- **The ruler**: the cursor is white, with a solid red toward the run's
  start and a solid green toward its end for 12 lights either side, and
  the rest of the strip dim gray. A light recorded as out shows nothing,
  so the mark there is a dark spot between the colors. A run end lights
  its strip's configured span; past it nothing is drawn, so other strips
  keep their looks. A dead range (old API only) lights its controller, with the ruler at the selected end
  and the range magenta. Bands are 100-light blocks, alternately orange
  and blue, with every 10th light white, counted along each strip.
- **Outside the dimmers.** Calibration's own light is not under the
  whole-house or zone dimmers, only the power limit, and it writes no
  dimmer, so a house at 0% can still be calibrated and is dark again
  after.
- **Idle or lighting.** A session can be aimed at a target and light
  nothing; only Start lights it, and ten minutes after the last touch it
  goes back to idle by itself.
- **The walk.** What is left (corners not yet measured on strips that
  light, gaps still at the config's figure) comes in walking order, with
  the way to the next. A corner is bounded by its measured neighbors, and
  says which; "Measure all again" re-measures a whole strip as one step;
  every step of the session can be undone from any screen.
- **Gaps** are measured between the two points the config names: a
  strip's end at the outer edge of its end light, a corner at the center
  of its light.
- **Confirming** writes `anchors.yaml` atomically and reloads the config, so
  the layout is re-solved and the map refreshes. The new file is checked
  first, the same way a reload checks config; if a measurement doesn't fit
  (say, out of order along the run) nothing is written and the error comes
  back with its line. Measured anchors are knots for the piecewise
  estimate, so their neighbors move with them.
- **Density check.** A measured anchor saved on the wrong node, say the
  opposite corner of a loop, crowds one stretch and thins the next. After
  every solve, each stretch between a run's ends and measured anchors that
  touches a measured anchor is compared with the run's average pixels per
  drawn length; more than 25% off either way is a warning naming the
  anchor. It shows in `--check`, the reload result and, for the stretches a
  confirm just changed, in the Calibrate panel. Comparing with the run's
  own average rather than the pitch keeps a drawing that is off in scale
  overall from warning everywhere.
- **Output.** Calibration never widens `--output`. If a controller it lights
  isn't selected, the session says so; the live map still shows the pattern.
- **Fixing the last one.** The session's state carries `previous`: the
  target the last confirm recorded (an anchor, a run end or a link).
  Selecting a measured target reopens it at its measured value, and
  confirming again replaces that value; the count of measured points does
  not change. Forgetting that target, or ending the session, clears it.

The Calibrate panel (on the live map) is built to lead and to guide:

- **Setup leads with it.** While any step is left, the calibration card is
  the first thing on Setup: a raised surface with a green accent at its
  left, the sentence, a progress bar whose fill is steps done over steps in
  all with the count beside it ("40 of 109 steps"), and **Calibrate** at
  content width, the tab's one green button. When every step is done the
  card is one line ("Calibrated: 109 of 109") and stops leading.
- **It opens framed.** Entering the mode fits every run with the map's own
  margins. Entering a step frames the run the point is on, with room around
  it so the runs beside it show; the camera eases there in under 300 ms
  (at once under reduced motion), never moves while the map is being
  dragged, and is then left alone: what the person moves during a step is
  kept until the next step. This is framing by the mode. There is no camera
  button, and leaving the mode puts the camera back.
- **The current target is unmistakable.** It is the one cyan ring (cyan is
  kept for "current" on the map): half again the radius of any other marker
  and more than 2 px thicker, on a dark halo, with its name always shown
  inside the free map. Every other marker drops to 40% opacity, the other
  runs' names hide, and no marker is drawn under the target's ring.
- **Markers that can be told apart.** While the mode is open, markers closer
  than 24 px on a touch screen (16 px with a mouse) draw as one marker with
  a count. The count is drawn as a count: "×3" in a ring, in a smaller and
  quieter face than a point's name, so it is not read as "point 3"; with a
  mouse the marker's tooltip says "3 points here", and its list opens under
  the same words. While Calibrate is open the map's key has an entry for
  every marker on it: measured, estimated, a point, a shared corner, the
  point being calibrated, and the cluster ("Points close together: tap to
  pick one"), each listed only while it is on the map. A tap on a marker that stands alone goes to its point; a tap on a
  cluster opens a list of its points, each named by run and number ("Shed
  eave, point 2 of 3"), instead of picking one silently. So every point is
  reached in at most two taps. Before a session, a pick only sets where
  Start begins; no light changes until Start.
- **One next action.** In a step the dock's one primary is **Confirm**. The
  nudge pad (−10, −1, +1, +10) shows its keys where there is a keyboard: −
  and + move by one, with Shift by ten, Enter confirms, and Escape asks
  before stopping. Escape reaches that question from wherever the focus is
  (the map, the dock and its checkbox, the progress list, nothing at all);
  only a field being typed in, or an open list, keeps its keys. The question
  is a dialog ("Stop calibrating?") that opens with the focus on **Stop**
  and shows each button's key, so Escape then Enter stops and Escape again
  keeps calibrating; the Stop button's hint says the same. One line says
  what comes next ("Next: Shed eave, point 3 of 5"), before a session and
  during a step. On a phone the step's heading, that line, Previous and Next
  and the whole dock (nudges, Confirm, Back) show together without
  scrolling: when the dock grows, the sheet rises by what the step lacks,
  down to a 200 px strip of map.
- **Back and Redo.** **Back to the previous point**, in the dock, reopens
  the point confirmed last at the pixel it was measured at. Every finished
  row in Progress offers **Redo**.
- **Progress at a glance.** The runs with something left come first under
  **To do**, open; the finished runs fold to one line under **Done** ("32
  steps in 12 runs"), which opens on a tap. Each run has a small bar and
  n/n. The header shows the same bar as Setup.

`anchors.yaml` holds four lists, each optional, one flow-style line per
entry, sorted in layout order. Positions are run offsets, like
`layout.yaml`'s, and `pixels` is the run's LED count when the entry was
measured:

```yaml
schema: 1
anchors:   # a node's pixel on a run (overrides that anchor in layout.yaml)
  - { run: shed-eave, node: shed-nw, offset: 305, pixels: 482, source: measured }
ends:      # a run's first or last pixel in run direction (may fall outside its leds)
  - { run: porch, last: 2, pixels: 90 }
gaps:      # a gap edge's length, measured by hand
  - { from: gate-w, to: gate-e, length: 1.25 m }
dead:      # added to the layout's dead pixels: by run, or by output off any run
  - { run: fence-west, offsets: [100, 103], pixels: 240 }
  - { controller: shed, output: 1, leds: [482, 483] }
```

**When a run's count changes.** Offsets survive changes on other outputs
untouched. On the run's own output it depends on where the LEDs went: added
or removed at the far end (away from the data input), every offset still
holds and only the run's end moves; at the data input or in the middle, the
offsets past the change are wrong. Glowstack can't tell which, so while any
of a run's entries has a `pixels` that isn't the run's count it keeps them
and warns once for the run. Settle it with:

```sh
glowstack anchors accept RUN        # the change was at the far end; keep every offset
glowstack anchors shift RUN AT N    # N LEDs added (negative: removed) before offset AT
glowstack anchors clear RUN         # drop the run's measurements and recalibrate it
```

They take `--config` and `--data` like `glowstack` itself, work on the
file's offsets so they run even when stale measurements stop the config
loading, and write `anchors.yaml`; reload Glowstack afterwards.

A link is calibrated by placing both of its nodes; confirming writes an
anchor for each side that sits inside its run (a run end is already fixed).

The API lives under `/api/v1/calibration/` (`GET` for the state; `POST`
`start`, `target`, `next`, `nudge`, `set`, `side`, `confirm`, `forget`,
`end`), the CLI under `glowstack ctl cal`, and the live map has a
Calibrate panel. To correct the last point, `POST` the state's `previous`
to `target`.

### Areas and zones

```yaml
schema: 1
areas:
  - id: front
    include: [shed-eave, fence, wall]
  - id: porch
    include: [{ run: shed-eave, from: shed-nw, to: shed-ne }]  # by node or offset
  - id: west-eave
    include: [{ run: shed-eave, after: shed-sw, before: shed-nw }]  # ends excluded
  - id: everything
    include: [{ area: front }, { area: porch }]               # other areas
zones:
  - id: front
    area: front
    device: { name: "Glowstack Front", ip: 192.0.2.50, mac: "02:00:00:00:00:01" }
    mapping: front-sweep       # default mapping for layers on this zone
    segments:                  # areas exposed as WLED segments
      - { area: front }
      - { area: porch, mapping: porch-local }   # per-segment override
```

A run range has a start and an end, each a node id or a run offset
(counted from the run's first LED in data order).
`from` and `to` include the pixel at that point; `after` and `before`
exclude it, so two neighboring areas can meet at a node without sharing
its pixel (`{to: shed-nw}` and `{after: shed-nw}`). Give at most one start
(`from` or `after`) and one end (`to` or `before`); a missing one means the
run's end. "After" and "before" are along the walk from the start to the
end, so a range written against the run direction works the same way. A
range that ends up with no pixels is an error.

A layer's mapping comes from, in order: the layer itself, its segment, its
zone, then the global default in `mappings.yaml`.

Areas reference runs, nodes and run offsets, not controller indices. If a
strip is repaired and its pixel count changes, only its output's `count` in
`controllers.yaml` changes.

Besides areas.yaml's areas, every layer target can also be an implicit
area: `run:<id>`, `controller:<id>`, or `all` for every pixel on a run. An
areas.yaml area with the same id wins.

#### Places kept by the app

Which lights make a place, and its zone, are areas.yaml's. How the
interface names, orders and groups them is kept by the app in the data
folder's `places.yaml`, written by the `place.*` commands (slice E7) and
`controller.mark_off`:

```yaml
schema: 1
names:                       # by place id; a zone by its own area's id
  yard: Back garden
  run:fence-west: Gate side  # a strip's own place
  group:way-in: Way in
order:                       # by kind; an id not listed keeps the config's order
  zones: [east, west]        # zone ids
  places: [yard, shed]       # places among their zone's places
  groups: [group:way-in]
groups:                      # places used together, made in the app
  - id: group:way-in
    places: [porch-steps, awning-west]   # a zone's place means the whole zone
columns: [shed-and-yard]     # optional, by hand: places taken first as the stack's columns
expected_off: [shed]         # controllers marked as switched off on purpose (a note)
```

With no file, or an empty one, everything reads as before. The overlay
never changes which lights a place has, so the stack, the outputs and the
WLED devices (their names and segments) are untouched; the home-automation
system keeps its own names. A group is a place for the interface: a
command that names it puts the look on the group's places, so a look that
is on keeps its places when the group changes, and its place is said as
the group while they are exactly the group's. A place in areas.yaml that
is exactly two or more of the stack's columns is a group from the config,
listed with them and renamed here but changed only in areas.yaml. An id
that no longer names a place is skipped.

The file is yours too, and holds the "expected to be off" marks
(`expected_off: [controller ids]`). It must be one YAML document of this
shape, no key twice and no empty value, each group's id once and none an
id the config files use;
otherwise Glowstack logs the line, runs without it and doesn't write it
until you fix it. A command writes it in one replace: an edit of yours
that is on disk when Glowstack makes its final comparison is never
overwritten (the command is refused), and a reload reads it. An edit
saved in the instant between that comparison and the replace can be
lost, so edit the file with Glowstack stopped, or expect a refusal on its
next write; the file each write replaced is kept as `places.yaml.prev`.

#### Travels kept by the app

A mapping is a "travel" in the interface. Travels made or changed in the
app are kept in the data folder's `mappings.saved.yaml`, written by the
`travel.*` commands (slice E4), and read over `mappings.yaml`, which is
never written:

```yaml
schema: 1
travels:                    # each takes a mappings.yaml entry's fields
  - { id: falling, kind: axis, direction: [0, 0, -1] }   # made here
  - { id: front-sweep, origin: gate-w }                   # a config travel changed here
names: { falling: Falling from the tower, east-west: Across the yard }
order: [falling, front-sweep]   # an id not listed keeps the config's order
deleted: [old-spiral]           # made here and deleted
```

- **A look that is on follows its saved path.** Saving a travel, restoring
  a config travel to its original or deleting one changes every look that
  moves along it at once, on the house and inside a show (a cue that
  names it), with its pattern carrying on; a screen's try-on follows too,
  its pattern starting again. Nothing is
  reloaded and no other look changes. So the command asks first when a
  look uses the travel, naming every one, and says which are on the house
  now.
- **Deleted** is only for a travel made here. Its id stays in `deleted`: a
  look that names it travels each strip by itself (a `local` mapping of
  that id), is never dropped, and no new travel takes the id. A config
  travel has no Delete; changed here, it has Restore original.
- **The config stands on its own.** A zone's or a segment's travel, and
  the default, name `mappings.yaml`'s travels. A saved travel that no
  longer fits the layout (a node it names was removed) is used as the
  config's travel of that id, or else as each strip by itself, with a
  warning; it never stops the config loading.
- **The file is yours too**, and is guarded as `places.yaml` is: one that
  doesn't load is logged, the config's travels are used, and it is not
  written until you fix it; an edit on disk at Glowstack's final
  comparison is never overwritten (the command is refused); the file each
  write replaced is kept as `mappings.saved.yaml.prev`.
- **What the studio's handles need** comes with each travel in the site
  document (`Travel.Handle`): a path's start node, an arrow's direction
  (with its heading across the ground, and whether it points more up or
  down than across), a pin, a middle and its lap, a route's points; the
  two directions in words ("Away from the start" and "Toward the start",
  "Down" and "Up"); the lights it reaches first and last, a tie going
  to the light that comes first in the house's order. A saved travel that
  no longer fits keeps its own definition and handle, says what it is
  used as meanwhile and why (`Travel.Fallback`), and is repaired by saving
  it again under its own id.

### Mappings

A mapping gives every pixel in its domain one or more coordinates. Coordinates
are in meters unless the kind says otherwise. Effects say which coordinates
they need, and a layer picks the mapping.

| Kind | Coordinate(s) | Parameters |
|---|---|---|
| `flow` | `u`: graph distance from the origin | origin node, edge orientation overrides, conflict policy |
| `axis` | `u`: position projected onto a direction | angle (horizontal, counter-clockwise seen from above), a 3-D `direction` vector (`[0, 0, 1]` is up), or two reference points |
| `radial` | `u`: distance from a point | center node or point; `horizontal: true` ignores height |
| `route` | `u`: distance along a path through points, with spill onto crossing strips | `points`, `closed`, `snap`, `spread`, `spill_speed`, `lap` |
| `angular` | `u`: bearing around a vertical axis, scaled to meters per turn | `center`, `lap` (u per full turn, default 10 m), `angle` (where u = 0, default +x) |
| `plan` | `x`, `y`, `z` | none (spatial effects) |

Kinds that need a position cover only pixels that have one. Positions are a
property of the pixel, so effects that read `x, y` also get `z`. A point is
a node id, `[x, y]` or `[x, y, z]`; a point without `z` has no height, so a
radial distance from it, or an axis toward it, is horizontal. On a site with
only floor plans, `z` is each plan's elevation, so height-based mappings
work but are coarse.
| `local` | `u`: distance along each run separately | none. The "unsynced" fallback |
| `index` | `u`: position within the target area, 0–1 | ordering of runs. Used for WLED-exact effects |

#### Routes

A route is a path drawn through points, independent of how the strips are
wired, for patterns that travel a chosen loop through a grid:

```yaml
mappings:
  - id: roof-loop
    kind: route
    points: [[0, 10, 4], [12, 10, 4], [12, 6, 4], [0, 6, 4]]   # or node ids
    closed: true      # default: the last point joins the first
    snap: 0.15 m      # pixels this close are on the route (default 0.15 m)
    spread: 0.5 m     # spill onto crossing strips (default 0.5 m; 0 for none)
    spill_speed: 0.25 # spill spreads at this × the pattern's speed (default 1)
    lap: 30 m         # optional: u covered by one trip round
```

- **On the route**, u is the distance along the path to the pixel's nearest
  point on it.
- **Spill.** A pixel up to `spread` past `snap` is on a strip that crosses
  or leaves the route, d meters out. Its u is the crossing's u plus
  d ÷ `spill_speed`, so a pattern moving forward (towards larger u)
  reaches it after the crossing and leaks out along the crossing strip at
  `spill_speed` times its speed round the route. Moving backwards
  (`reverse`, or a negative speed) it would reach the spill first, so to
  run a route the other way, list its points in the other order. The mapping also gives it a gain that fades it out,
  perceptually even, to nothing at `spread`. The compositor applies the
  gain to whatever the effect draws, as alpha (as color for `replace`).
- **Everything else** is outside the domain, so it's dark.
- **`lap`** scales u so the whole path covers `lap` meters (stretch is
  physical ÷ u, as in flows). A pattern whose period divides `lap`, such
  as a chase with `spacing` equal to it, then repeats round a closed
  route with no seam.
- Any u effect works on a route: a chase with a long tail is a comet, a
  gradient with `span` equal to `lap` rolls round it.
- **Effects can tell spill apart** (`Context.Spill`, meters off the path).
  `chase` takes `spill_tail`, a factor on its tail there: with a slow
  `spill_speed` and a short spill tail, the comet bursts slowly out along
  each crossing strip and fades fast, while its own tail lingers.

#### Angular mappings

An angular mapping turns the site into a clock face: every pixel's u is
its bearing around a vertical axis through `center`, counter-clockwise
seen from above, with one full turn covering `lap` meters of u. A chase
with `spacing` equal to `lap` is one beam going round the house, and
`speed: 8 m/s` on a 40 m lap is one revolution every 5 s. A pixel's
stretch is the circumference at its radius per lap, so physical lengths
convert. Height is ignored.

```yaml
mappings:
  - id: lighthouse
    kind: angular
    center: [11, 10]      # or a node id
    lap: 40 m
    angle: 90 deg         # optional: u = 0 towards +y
```

#### Flow solving

```yaml
flows:
  - id: front-sweep
    origin: shed-ne              # u = 0 here
    orient:                      # optional: edges that flow INTO a node
      - { edge: [door, wall-end], into: wall-end }
      - { edge: [tower-l, tower-top], into: tower-top }
    pace: reference              # how parallel paths are reconciled (below)
    reference: [lower-eave]      # runs/edges that set pace; others conform
    pin:                         # optional explicit positions
      - { node: upper-ne, u: 0 m }
    warp: linear                 # linear | smooth: how stretch changes at nodes
    loops: stretch               # stretch | meet | error
    unreached: local             # local | dark | error
```

The solver works in two passes:

1. **Pin nodes.** Walk the graph from the origin along the reference path(s)
   to give sync nodes their `u`. Explicit `pin:` entries and link edges
   (which force equal `u`) add more pinned nodes.
2. **Fill edges.** Every edge between two pinned nodes gets `u` interpolated
   between its ends. Its stretch is (physical length) ÷ (u difference).
   Edges with only one pinned end use stretch 1 from that end, as before.

#### Stretching and compression

Two physically different paths often have to stay in step. For example, a
lower eave and an upper eave are linked at both corners (two pairs of sync
points), but the upper run between them is longer or shorter. Each pair of
linked nodes forces the same `u`, so the run between them must cover the same
`u` distance in a different physical length.

- **Longer than the reference:** the pattern is stretched. Bands are wider and
  move faster in meters per second, so they arrive at the next sync point at
  the same moment.
- **Shorter than the reference:** the pattern is compressed. Bands are
  narrower and move slower.

- **`pace`** says whose length wins between two pinned nodes:
  - `reference` (default): the edges in `reference:` define the distance.
    Everything else conforms.
  - `longest` / `shortest`: the longest or shortest parallel path wins.
  - `average`: the mean of the parallel paths, so every path stretches a
    little and none stretches a lot.
- **Granularity.** Stretch is uniform between consecutive pinned nodes. More
  sync points give finer control. They are just more anchors and links in the
  layout, with no extra machinery.
- **`warp: smooth`.** With `linear`, speed jumps where stretch changes at a
  node. `smooth` blends the stretch across nodes with a monotone spline, so
  speed changes gradually and the sync positions still hold exactly.
- **Limits.** A flow may set `max_stretch: 1.5`, which applies both ways:
  from 1.5× stretched to 1.5× compressed (stretch 1/1.5). Solving warns, or
  fails under `strict`, when an edge goes beyond that, which usually points
  to a wrong anchor.
- **Loops** are the same mechanism. An edge pinned at both ends by different
  routes is stretched (`stretch`), split (`meet`), or rejected (`error`).

The solver also stores each pixel's physical size `dl` (meters) and stretch
`dl/du`. Effects use them to decide which quantities follow the flow and
which stay physical (see "Flow versus physical quantities").

- **Default orientation.** Edges are oriented away from the origin along
  shortest paths. Branches then carry the pattern outward from their branch
  point.
- **`orient` overrides.** An edge marked `into: N` takes its `u` from node N
  and counts down going away from N. This is how a stretch "flows into" a
  sync point rather than out of it.
- **Loops.** When both ends of an edge are already fixed by different paths:
  - `stretch` scales the edge so the pattern matches at both ends (its speed
    changes slightly).
  - `meet` splits it so each half flows from its nearer end.
  - `error` refuses to load.
- **Unreached.** Pixels with no path from the origin, and no link to one, use
  the `unreached` policy.
- **Direction is not part of the mapping.** Effects take `reverse` (or a
  negative speed), so one flow serves both directions. Mappings are named in
  config, and the API can also accept an inline mapping for experiments.

#### Inline mappings

A layer's (or a preset's) `mapping` parameter may be an object instead of an
id, with the same fields as a `mappings.yaml` entry:

```json
{"target": "yard", "effect": "gradient",
 "mapping": {"origin": "gate-e", "pace": "average", "unreached": "dark"}}
```

An object with `kind: flow`, or with an `origin` and no `kind`, is a flow;
otherwise `kind` is one of the `mappings:` kinds. An `id` is allowed and
ignored. It's checked and solved when the layer is pushed or edited, and
errors name the problem without a file position (`inline mapping: unknown
field "pase"`). Solves are cached by a hash of the content, so equal inline
mappings on several layers are solved once, and the layer reports the
mapping as `inline:<hash>`. A reload solves them again on the new layout.

The solver turns each mapping into a precomputed `[]float32` per coordinate,
indexed by global pixel id. Mappings are solved at load time, not per frame.
A layer's geometry (its lights in mapping order, with their coordinates) is
built when the layer is put on, and again only when an edit changes its
place, its travel, `reverse`, `offset`, or which coordinates its effect
reads. An edit of any other value (speed, brightness, opacity, colors, an
effect's settings) keeps it, so dragging a setting adds little to a frame
(measured in `docs/architecture.md`, E2c.4).

### Palettes

```yaml
palettes:
  - id: ember
    stops: [[0.0, "#ff2000"], [0.6, "#ff8000"], [1.0, "#ffd060"]]
    interpolate: linear          # linear | step
    wrap: true
```

- **Built-ins.** WLED's 73 fixed palettes are included under their WLED ids
  (0–72) and names, so HA's palette list matches. Their ids are slugs of the
  names (`"Red & Blue"` is `red-blue`), and the name works too. 16-entry
  FastLED palettes become 16 evenly spaced wrapping stops; gradient
  palettes keep their own stops. User palettes get WLED ids from 200
  downward (WLED's custom-palette numbering), or keep a built-in's id when
  they replace it.
- **Special palettes.** WLED's palettes 0–5 have no colors of their own and
  are resolved per layer:
  - `Default` (0) is the effect's own default (Rainbow for `gradient` and
    glitter, the sparkle's color for `sparkle`, Party otherwise).
  - `* Random Cycle` (1) is four random hues that change every 5 s with a
    1 s cross-fade, a function of time only, so every layer agrees.
  - `* Color 1`, `* Colors 1&2`, `* Color Gradient` and `* Colors Only`
    (2–5) are built from the effect's colors as WLED builds them from a
    segment's three colors. Effects with palettes take a `colors`
    parameter for this (bound to WLED's `col`), except `sparkle`, which
    uses its `color`.
- **White channel.** Colors may give white explicitly (`"#ff8000/40"` = RGB
  plus W). Otherwise the layer's `white` mode derives it, as in WLED's
  auto-white: `explicit` (the default) leaves W as authored, `brighter`
  adds W = min(R, G, B), `accurate` moves min(R, G, B) into W, and `none`
  drops W altogether. `brighter` and `accurate` leave colors that already
  carry white alone (like WLED's "Dual").
- **Linear light.** Authored colors are perceptual, like WLED's. They're
  decoded once to linear light with gamma 2.8 (WLED's default), and all
  compositing, brightness and power maths happens in linear light. The
  output stage therefore doesn't apply gamma again: linear values are LED
  drive levels.

## Effects

### Shape

An effect is Go code registered under a stable id. It declares:

```text
id, name                 e.g. "bands", "Bands"
coords                   which mapping coordinates it needs: u | x,y | index
params                   typed schema (below)
stateful                 bool. Most are not
wled                     optional: fx id/name and slider bindings (below)
```

Each frame it's asked for the colors of its target pixels, given their
coordinates, the frame time and its parameter values. It returns linear RGBW
with an alpha channel. Alpha below 1 lets lower layers show through. That's
how an overlay effect works.

### Parameter types

| Type | Example values | Notes |
|---|---|---|
| `length` | `0.5 m`, `20 px`, `3 ft` | Normalized to meters |
| `speed` | `0.02 m/s`, `1 px/8s`, `-3 ft/min` | Signed. Negative means reverse |
| `duration` | `250 ms`, `5 s` | |
| `rate` | `2 /s` | Events per second |
| `density` | `0.5 /m/s` | Events per meter per second. Sparkle rate independent of length and fps |
| `fraction` | `0.0`–`1.0` | Mix, intensity, probability |
| `angle` | `90 deg` | |
| `color` | `"#ff5a00"`, `"#ff5a00/20"` | RGB with optional W |
| `colors` | list of `color` | |
| `palette` | palette id or inline stops | |
| `mapping` | mapping id or inline | |
| `enum` | one of a declared list | |
| `bool` | | |
| `seed` | integer | Random effects are reproducible |
| `int`, `number` | `3`, `0.25` | Plain counts and factors with no unit |
| `list` of struct | e.g. bands `[{color, width}]` | |

Every parameter has a default, so an effect with no parameters set still runs.

### Common parameters

Every layer gets these whatever the effect, so they behave the same
everywhere:

```text
mapping      which coordinates to use              default: zone's default mapping
reverse      flip direction                        false
offset       shift along u (length)                0
brightness   layer brightness                      1.0
opacity      blend amount                          1.0
blend        replace | over | add | max | multiply over (honors alpha)
white        explicit | none | brighter | accurate  explicit
smooth       sub-pixel rendering for slow motion   true
fade_in, fade_out   transition durations           from config default
```

### Building blocks

Glowstack has a small set of primitive effects. Richer looks are compositions
of them, or presets over them:

| Primitive | What it draws | Key parameters |
|---|---|---|
| `solid` | One color | `color` |
| `bands` | A repeating sequence of colored bands over `u` | `bands: [{color, width}]`, `speed`, `edge: hard\|soft` |
| `gradient` | A palette stretched over `u`, optionally moving | `palette`, `span` (length of one full palette cycle), `speed`, `colors` |
| `sparkle` | Random short-lived points over the base | `density`, `color` or `palette`, `lifetime`, `decay`, `seed` |
| `chase` | Moving pulses | `width`, `spacing`, `speed`, `colors`, `tail`, `spill_tail`, `background`, `overlay` |
| `noise` | Smooth noise over `u`/`x,y` and time | `palette`, `scale`, `speed`, `evolve`, `space: u\|xy`, `seed` |
| `breathe` | Brightness over time | `color`, `background`, `period`, `min`, `max` |
| `burst` | Fireworks: shells expanding in 3-D from launch points | `centers`, `scatter`, `rate`, `speed`, `width`, `life`, `glow`, `palette`, `seed` |

- **`bands`** with `edge: soft` blend linearly from each band's center to
  the next.
- **`sparkle`** paints only its sparkles, with alpha, so it overlays. Each
  is at full brightness for `lifetime` and then fades over `decay`.
- **`chase`** paints `background` between pulses, or nothing with
  `overlay: true`. The tail trails behind the direction of motion.
- **`noise`** is 3-D gradient noise over (u or x, y) and time. `scale` is
  the feature size and is physical by default; `speed` drifts the field
  and `evolve` changes it in place.
- **`breathe`** mixes `background` to `color` and back with a raised
  cosine. Levels are perceptual, so it looks even. With white over black
  and `blend: multiply` it makes the layers below breathe.
- **`burst`** reads positions. Every 1/`rate` seconds a shell goes off at
  a random one of `centers` (moved by up to `scatter`) in a random color
  from `palette`, and expands at `speed` as a sphere whose wall is
  `width` thick, with `glow` filling the inside dimly, fading out over
  `life`. Each strip lights where the sphere crosses it, at its true
  distance from the burst, so a shell from the ridge washes down the
  eaves and across the cage roof in step. It paints only the bursts,
  with alpha, so it overlays. Hashed from the seed and the time slot,
  like sparkle.

A composite effect is a named stack of primitives sharing one target and
mapping, presented as a single effect. For example, `glitter = gradient +
sparkle(blend: over)`. Composites can be defined in config, so new looks don't
need new code:

```yaml
# presets.yaml
composites:
  - id: ember-glitter
    name: Ember glitter
    layers:                      # bottom first
      - { name: base, effect: gradient, params: { palette: ember, span: 4 m } }
      - { name: sparks, effect: sparkle, blend: over, params: { density: 6 /m/s } }
```

- **Parameters.** A composite's parameters are its parts' parameters under
  the part's name (`base.span`, `sparks.density`), plus `<part>.blend` and
  `<part>.opacity`. A part's `params` are its defaults. The part name
  defaults to the effect id. Each part gets its own seed, derived from the
  layer's.
- **Blending.** Parts are blended bottom first with the compositor's own
  blend, and the composite outputs color with alpha. With `blend: over`
  that's exactly the same as stacking the parts as layers. `add`, `max` and
  `multiply` parts act on the composite's own parts only.
- **Nesting.** A part may be another composite, and its parameters get two
  prefixes (`outer.inner.speed`). Composites may be listed in any order; a
  cycle is a load error.
- **WLED.** Config composites get fx ids from 240 up, `sx` bound to their
  first speed, `ix` to their first density, `pal` to their first palette
  and `col` to their first colors. `glitter` is built in as WLED fx 87.

### Shows

A show is a timeline of **cues** presented as a single effect, so a whole
light show is one layer: pushed, previewed, saved as a preset and chosen
from Home Assistant like any other look. Each cue is an effect (a
primitive, a composite or another show) with its own parameters, its own
**mapping** and its own **target area**, playing from `at` for `for` with
fades in and out. Cues are listed bottom first and blended like a
composite's parts, so a comet cue with `overlay: true` rides over a base
cue beneath it. Pixels no cue covers show `background` (black), or the
layers below with `overlay`.

```yaml
# presets.yaml
shows:
  - id: evening
    name: Evening
    length: 90 s                 # default: the end of the last cue
    loop: false                  # at the end, hold the last frame
    cues:
      - name: base
        effect: solid
        params: { color: "#1a0800" }
      - name: comets
        effect: chase
        mapping: street          # this cue's mapping; default the layer's
        target: street           # this cue's area; default the layer's target
        at: 5 s
        for: 30 s
        fade_in: 1 s
        fade_out: 3 s
        params: { colors: ["#ffffff", "#ffb347"], spacing: 15 m, tail: 6 m, speed: 6 m/s, overlay: true }
      - name: sweep
        effect: chase
        mapping: { kind: angular, center: [11, 10], lap: 40 m }   # inline mappings work too
        at: 40 s
        for: 30 s
        reverse: true
        params: { width: 2.5 m, spacing: 40 m, tail: 14 m, speed: 8 m/s, overlay: true }
      - name: home
        effect: solid
        at: 70 s                 # no `for`: to the end
        fade_in: 3 s
        params: { color: "#ffb86b/60" }
```

- **Clock.** The show's time is the layer's age (seconds since it was
  pushed) times `rate`, not the wall clock, so a show starts from the top
  when it's applied, follows the preview clock API when a tool seeks it, and after
  a restart with `boot: restore` carries on where it was. A change of
  `rate` while it plays carries on from the same moment of the show, and
  a change of a cue's speed keeps the cue's pattern where it is on the
  show's clock (and so in every later lap of a loop). Each cue's
  effect sees time counted from the cue's start, so a chase comes in with
  its pulse at u = 0 and a ring effect starts at its center.
- **End.** With `length` unset the show ends when its last timed cue
  does; cues without `for` run to the end. At the end the last frame
  holds, or with `loop: true` the show starts over. A show whose cues are
  all open-ended never ends.
- **Parameters.** A show's parameters are each cue's parameters under
  the cue's name (`comets.speed`), plus the cue's `at`, `for`, `fade_in`,
  `fade_out`, `blend`, `opacity` and `reverse`, and the show's `length`,
  `loop`, `rate`, `background` and `overlay`. So a preset can retime or
  retune any cue, and Tweak on the live map edits a cue while the show
  plays. Cues get their own seeds, derived from the layer's.
- **Brightness.** A cue's `brightness` (0–1, default 1) scales its own
  light before it is blended onto the cues below, as a layer's brightness
  scales its layer: `brightness: 0.4` is that cue at 40%, whatever its
  pattern, a show inside the show included. A cue with one has it as a
  parameter of the show's (`dusk.brightness`); a cue without one has no
  such parameter and is drawn full. The show editor's cue panel sets it.
  A build from before it refuses a file that has it (`unknown field
  "brightness"`); in the data folder's `shows.saved.yaml`, that build
  leaves the file unloaded and unwritten, with its warning.
- **Fades** are perceptual, like breathing, and fades longer than the cue
  are shortened to meet in the middle.
- **Mappings and targets.** A cue's mapping is a mapping id or an inline
  mapping, solved once when the layer is built, and its target is any
  area (the layer's own target bounds it). A pixel outside the cue's
  mapping, or its target, is left to the cues below. Route spill gain
  applies to the cue that uses the route.
- **Nesting.** A show may be a cue in another show (an act in an evening),
  and its parameters get two prefixes. Shows may be listed in any order;
  a cycle is a load error.
- **Acts, hold and speed** (optional). `acts:` names spans of the show's
  time (`{ name, at, for }`; `for` unset runs to the next act or the
  end), for the show editor's ruler and its "step by act"; they draw
  nothing. `hold: false` lets a show that doesn't loop end at its end (its
  cues go out, the background is left) instead of holding its last frame.
  `speed:` is the show's own playback speed (its `rate`, 1 by default).
- **Made in the app.** Shows made or changed in the app are kept in the
  data folder's `shows.saved.yaml`, which the old program never reads; a
  show there with the id of one in `presets.yaml` is the app's version of
  it ("Changed here", with the original's hash beside it), and
  `presets.yaml` is never written. The shows are registered at start, at
  every reload and at once when one is saved: no restart. A file that
  doesn't load is a warning (the config's shows still play) and is not
  written over until it is fixed.
- **What is on keeps playing.** A look that plays a show owns a copy of
  it and of every show inside it, kept beside it in `state.json`: saving,
  changing, restoring or deleting the show, a reload after a hand edit or
  a restart never changes a show that is on. Putting it on again does.
- **WLED.** Shows get fx ids from 240 up, after the composites, with
  the same automatic slider bindings, so HA can pick a show as an
  effect on a zone. There are sixteen: a show or composite past the
  sixteenth loads with no WLED binding. A show changed in the app keeps
  its id; a new one takes the next free one.

### Sub-pixel motion

When something moves slower than about one pixel per frame, it should glide.
Edges are drawn at fractional positions and the boundary pixel is blended.
Temporal dithering in the output stage hides 8-bit steps at low brightness.
`smooth: false` gives whole-pixel stepping when that look is wanted.

### Flow versus physical quantities

Under stretch, an effect must choose per quantity whether it follows `u` or
stays physical:

| Follows `u` (synced, scales with stretch) | Stays physical (per meter, ignores stretch) |
|---|---|
| Positions of waves, bands, gradients, chases | Sparkle density (events per meter per second) |
| Pattern widths and spacing (by default) | Brightness and power |
| Speed along the flow | Noise grain, when it should look the same everywhere |

Each `length` parameter takes a `measure: flow | physical` option, defaulting
to `flow`. Band widths can then either stretch or compress with the run (stay in sync)
or stay a fixed physical size and drift relative to the sync points. Each
effect declares a sensible default per parameter.

### Randomness

Random effects hash `(seed, global pixel id, time slot)` instead of calling a
stateful random number generator. The same seed gives the same sparkles in the
house and in the preview. Sparkles stay in sync across controllers, and
density stays per meter whatever the frame rate.

For `sparkle`, a time slot is as long as one sparkle lasts (`lifetime +
decay`). The hash gives each pixel's number of sparkles starting in a slot,
Poisson-distributed with mean `density × dl × slot`, and each one's start
time and color. A frame looks at the current and previous slots. Because
`dl` is the pixel's physical size, density is per meter of strip whatever
the stretch.

### Presets

```yaml
presets:
  - id: slow-crawl
    effect: bands
    params:
      bands: [{ color: "#ff5a00", width: 20 px }, { color: "#3cff00", width: 3 px }]
      speed: 1 px/8s
```

A preset is a layer without a target. Applying it to an area makes a layer.
Any parameter can be overridden when it's applied. Overrides replace whole
parameters (overriding `bands` replaces the list). A layer can either copy
the preset's effect and parameters (like applying a preset on WLED, so later
edits to the preset don't affect it) or name the preset, which is expanded
whenever the layer is resolved. Presets are checked at startup and on every
reload: an unknown effect, palette or mapping (or an inline mapping that
doesn't solve) and bad parameter values are warnings, with the preset's file
and line, in `--check`'s summary, the log and the reload result. A preset
has no target, so there's no area to check; the area is checked when it's
applied.

Presets saved through the API (or from HA) go to `presets.saved.yaml` in the
data folder; `presets.yaml` is never rewritten, so its presets are read-only
through the API. `GET /api/v1/presets` lists the effective set with each
preset's `source` (`saved` or `config`); a saved preset with a configured
one's id replaces it, and deleting the saved one brings the configured one
back. A preset can be saved from an effect and parameters or from a layer,
which is the usual way to keep something tried on the preview:

```sh
glowstack ctl save-preset blue-porch --from-layer p1 --name "Blue porch"
glowstack ctl rm-preset blue-porch
```

**How a look describes itself.** A preset or a show may say how it is
described to a person, with an optional `describe`: one `line` about how
it moves, `tags` for mood and occasion, and its `main` settings (at most
three, by name). Each part is optional, and a part left out is worked out
from the look's pattern, settings and travel ("Drifts along Front
sweep"; Calm, Warm; its color and speed). The new UI's `looks.describe`
saves a description in the data folder (`descriptions.json`), which wins
over the config's. Whether a look **leaves gaps** (lights it leaves
transparent, so what is under it shows with blend `over`) is asked of the
look, from its pattern and settings: Sparkle and Burst always, Chase and a
show with `overlay` on, a composite unless one of its parts lights every
light. A look that leaves gaps reads See-through "Mixes with it" unless
its blend is `replace`; `replace` below full strength mixes too
(architecture.md, E2.1).

```yaml
presets:
  - id: warm-white
    effect: solid
    params: { color: "#ff9a40/c0" }
    describe: { line: Like a lantern, tags: [Calm, Cozy], main: [color] }
```

### WLED compatibility

HA's WLED integration speaks in fx ids, palette ids, `sx`/`ix` sliders
(0–255), `c1`–`c3`, `o1`–`o3` and three colors. Each effect that has a WLED
equivalent declares bindings:

```text
wled.fx: 87  "Glitter"
  sx  -> gradient.speed   curve: exp, 0 -> 0, 255 -> 10 m/s
  ix  -> sparkle.density  curve: exp, 0 -> 0, 255 -> 50 /m/s
  pal -> gradient.palette
  col[2] -> sparkle.color
```

- **Canonical values.** The canonical value is always the physical parameter.
  Sliders are a view of it. A slider change sets the physical value through
  its curve. A physical value set through the native API is reported back
  through the inverse curve, clamped.
- **Curves.** With slider position x = s/255 and y the position between
  the binding's two ends: `linear` is y = x; `exp` is
  y = (e^(4x) − 1) / (e^4 − 1), fine control near the first end; `log` is
  its inverse, fine control near the second. Ends may be in either order
  ("255 → 0.5 s" for a period that gets shorter as the slider goes up).
- **Parameter paths.** A binding names a parameter path: `speed`,
  `colors.0` (an element), `bands.1.width` (a list element's field) or
  `sparkle.density` (a composite part's parameter).
- **Sliders set size, not direction.** A slider keeps a speed's sign and a
  length's `physical` measure.
- **Effects with no WLED equivalent.** They're still listed in `/json/eff`
  under ids above WLED's range, with their two most important parameters
  bound to `sx`/`ix`. WLED's ids end at 220 and are 8-bit, so Glowstack
  uses 240–255. `/json/eff` lists names by id with `RSVD` for ids Glowstack
  doesn't implement, as WLED does.
- **Bindings for the built-in effects:**

  | Effect | WLED fx | `sx` | `ix` | Colors, palette |
  |---|---|---|---|---|
  | `solid` | 0 Solid | | | col0 → `color` |
  | `breathe` | 2 Breathe | `period` 10 s → 0.5 s (log) | | col0 `color`, col1 `background` |
  | `sparkle` | 20 Sparkle | `decay` 2 s → 0.05 s (exp) | `density` 0 → 50 /m/s (exp) | col0 `color`, pal |
  | `chase` | 28 Chase | `speed` 0 → 5 m/s (exp) | `width` 1 px → 2 m (exp) | col0 `background`, col1–2 `colors` |
  | `gradient` | 65 Palette | `speed` 0 → 10 m/s (exp) | `span` 0.25 → 20 m (exp) | col0–2 `colors`, pal |
  | `bands` | 83 Solid Pattern | first band's width 1 → 256 px | second band's width 1 → 256 px | col0–1 band colors |
  | `glitter` | 87 Glitter | `gradient.speed` | `sparkle.density` | col0–1 `gradient.colors`, col2 `sparkle.color`, pal |
  | `noise` | 107 Noise Pal | `evolve` 0 → 3 /s (exp) | `scale` 5 → 0.1 m (log) | col0–2 `colors`, pal |
- **WLED-exact mode.** For an effect that should look exactly like WLED, an
  effect can use the `index` mapping and WLED's own maths (ported, with
  attribution).

### WLED devices

Each zone with a `device:` block is its own WLED device: an HTTP server
with WLED's JSON API (`/json`, `/json/state`, `/json/info`, `/json/eff`,
`/json/pal`, `/json/fxdata`, a minimal `/json/cfg`, `/presets.json`) and
the `/ws` websocket, which pushes the state on every change, whoever made
it. It reports WLED 16 with brand `WLED` and product `Glowstack`, so Home
Assistant offers no firmware updates.

```yaml
device: { name: "Glowstack Front", ip: 192.0.2.50, mac: "02:00:00:00:00:01", port: 80 }
```

- **Identity.** `mac` is required and unique: HA identifies devices by it.
  `name` defaults to the zone id. HA's integration only talks to port 80,
  so each device needs its own IP on the host; `port` is for development.
  An empty `ip` listens on every address.
- **Segments** are the zone's `segments`, in order. A segment is on when a
  layer owned by `wled-device:<zone>/<n>` is on the stack (see "Layers and
  the stack"). A segment that's off remembers its look and shows it again
  when turned on. Segment `bri` is the layer's `brightness`, `rev` its
  `reverse`. Segment bounds, names, grouping and freeze can't be changed.
- **Device `on`/`bri` are the zone brightness.** Off sets it to 0, which
  darkens the zone without removing any layer, so turning the device on
  again shows what was there; the brightness to turn on at is kept in
  `wled.json` in the data folder. A zone brightness set through the native
  API is what the device reports.
- **Controls an effect doesn't bind** are remembered and reported back as
  set. Switching effect keeps the colors and palette; the sliders start at
  the new effect's defaults.
- **Transitions.** `transition` and `tt` are the fade-in of a pushed layer
  and the fade-out of a removed one. Edits and brightness are immediate.
- **Presets.** Glowstack's presets get WLED preset ids 1–250 in order of
  first sight, kept in `wled.json` so they don't move. `ps` shows a preset
  on the main segment, as a layer naming the preset; the first control
  change copies it into the layer. `psave` saves the main segment's look
  as a saved preset (configured presets can't be overwritten), `pdel`
  deletes a saved one.
- **Palettes.** `/json/pal` lists every palette at its WLED id, user
  palettes by their own names (with nulls between), and reports no custom
  palettes; WLED would call ids 200 and down "Custom n".
- **Ignored.** Nightlight, UDP sync, live override, per-LED colors and
  playlists are accepted, ignored and reported off.
- **Discovery.** With `--mdns`, devices are advertised as `_wled._tcp` and
  `_http._tcp` with `mac=` in the TXT record, as WLED does.

## Layers and the stack

```text
layer:
  id            stable id (returned to the caller)
  owner         who created it: api | wled-device:<zone>/<segment> | cli | calibration
  target        area id: the place, or the first of targets
  targets       when the place is a set: area ids, in order
  except        areas taken off the place
  effect        effect id + params (or preset id + overrides)
  mapping       mapping id or inline (defaults to the zone's)
  blend, opacity, brightness
  lifetime      until removed | duration | until time
  created, updated
  changed by    who last pushed, edited or put it back, and when (state.json only)
```

- **Timed looks** (the schedule, `schedule.json` in the data folder): a
  saved look on a place from a start (a time of day, or sunset with an
  offset) to an end (a time of day, or a length), on days of the week. At
  its start Glowstack puts the look on, on top, for its run, exactly as a
  person putting it on "for 3 hours" would; it comes off at its end like
  any timed look. A start Glowstack was not running for is missed, not
  made up. Where the house is (for sunset) is set from the page, or
  optional in `glowstack.yaml` as `location`. Decisions E8.1 to E8.8 in
  `architecture.md`.
- **Who changed what.** Every change to the stack, a dimmer or the saved
  looks names its source: `screen` (by its public name), `automation` (any
  WLED device, recorded as "Home Assistant", which can't be told from
  other WLED clients), `cli` (glowctl, which says so in its
  User-Agent), `api` (any other API client), `schedule` (a timed look
  putting its look on, and its end), `timer` (a lifetime ending),
  `calibration` or `system` (a start, a config reload).
  Each change is recorded with a sentence ("Command line put Solid on
  Porch") in `history.json`, including looks a restart can no longer
  show. Calibration's own moving pattern isn't recorded. A layer taken off can be put back where it was, with its id,
  owner and seed, which is what undo needs.

- **Screens.** Each screen of the new UI is a session: what is private to
  it (its undo, its try-on) lives there, and it has one socket
  that carries the state and the house's frames. Its changes carry its
  name ("Kitchen tablet", or "Phone 3" for one with none), and the others
  see them arrive, with who made them, as they happen. When the socket
  drops, or Glowstack has not answered a question the screen asked in
  the last 3 seconds (it asks twice a second), the screen's controls
  are off ("Checking"), and after 1.5 s more it says it is reconnecting
  and the house grays; it changes nothing
  until it is back; a change is never sent late. A screen keeps its session across a dropped
  connection; a duplicated tab gets its own; a restart of Glowstack ends
  them all. At most 16 screens are connected at once.

- **Commands and undo.** A screen changes the house through commands:
  change a look that is on, take it off (everywhere, or just here, so
  what is underneath shows), a quick light, set a dimmer, raise the
  dimmers that keep a look dark. A command is done only if it can be
  done within 4 seconds of the press; one that would be late changes
  nothing and says so, and a screen never sends one again by itself.
  Undo takes back this screen's own last change and nothing else; a
  drag is one step. If someone else changed the same look or dimmer
  since, it asks first. Changing where a WLED device's look is makes
  it the screen's.

  Undo and Redo are keys, at a desk only (FX11, the owner's decision):
  Ctrl Z undoes; Ctrl Shift Z and Ctrl Y redo, where the studio's keys
  are (not in a text field, a menu or a dialog). There is no Undo or
  Redo control anywhere, and a phone has no Undo at all. After a key,
  one line in the top bar says what it did, in the server's words for
  the step: "Undone: Warm white put on Porch", "Redone: Set Porch to
  70%". A key that can do nothing says so: "Nothing to undo", "Nothing
  to redo", or that Glowstack restarted and earlier changes can't be
  taken back. The line stands in a box of one size, so its coming and
  going moves nothing; a line too long for it is cut in the middle of
  its names, and is whole on its tip and to a screen reader (it is a
  live region). It stays until this screen's next change, then goes.
  When someone else changed the thing since, the key opens the question
  ("Undo it anyway?"), with the keyboard in it and Escape answering no;
  the line then says what the answer did. A redo says what it applied. One adjustment of one control is one
  step: the screen says which commands belong to it, as it does for a
  drag (decision 36), and a command it does not group is a step of its
  own.

  Redo puts back what this screen's undo took back. What it puts back
  is what the undo replaced, as it was then, not the original command
  again: if someone else had changed it in between and the undo was
  confirmed over that, Redo puts their value back. Its words say what
  it will apply. They are the original command's own words only when
  that is exactly what it puts back ("Set Porch to 30%"). Otherwise they
  name the actual values and places ("Set Porch to 70%", "Move Solid to
  Shed"), or say whose change it puts back. If someone else changes the
  same thing after the undo, Redo asks first, as Undo does. This
  screen's next change of its own leaves nothing to redo; other screens'
  changes don't. Several undos give several redos, newest first, and a
  redo can itself be undone. Like undo, it is forgotten at a restart.

- **Try-ons.** A screen can try looks on before putting them on: new
  looks, or a change to a look that is on. A try-on is that screen's
  alone. Its frames show the house with the try-on, ignoring the
  dimmers, and no other screen, controller or the house's stack ever
  sees it. It says which dimmers at 0% would keep it dark and what
  raising them would also light, and what it goes on top of. Put on puts
  its looks on in order, as one step for Undo, on top or with everything
  else taken off. Glowstack draws at most eight screens' try-ons at once;
  a ninth is told and sees the house until one stops.

- **The library from the new UI.** Saving a look (from a try-on or from
  the house), renaming, duplicating, deleting, making a favorite and
  restoring an original are each undoable. The config files are never
  written: a look from them that is changed here is saved in its place
  in the data folder and reads "Changed here", has no delete, and can be
  restored to the original, and the app notices when the original in the
  file changed since. None of these changes the lights: a look on the
  house owns the look it was put on with, kept beside it, and keeps
  showing that until it is put on again, across restarts too. A look
  edited in the config files while Glowstack is stopped applies to looks
  put on after the next start, not to what was playing.

- **Where a look is.** A layer's place is one area, or a set: the union
  of `targets` less the union of `except`. One area with nothing taken
  off is `target` alone; a set keeps `target` as its first area, so
  anything that reads only `target` still sees a real area. A look on a
  set is one pattern across all of it, at the set's own pitch, with the
  default travel of its first area. Taking a look off part of its place
  adds that part to `except`, so what is underneath shows there; taking
  off the last of it takes the look off. Changing the place is an edit:
  the look keeps its position, seed and phase. `/api/v1` reports
  `targets` and `except` and doesn't accept them; `target` there
  replaces the whole place. An older Glowstack shows the look on its
  first area only (a place it is still on: taking a look off its first
  area makes the next one first) and ignores what was taken off, so it
  lights a part a look was taken off, such as the shed's north face of a
  look on the shed less that face; it drops the set when it next saves.
  If a look's first area is dark because a different area was taken off
  (a bigger place around it, or its strips one by one) and nothing put a
  lit one first, the older Glowstack shows it on that dark area instead.
  What is taken off always wins: putting a look on an area inside a part
  still taken off lights nothing until that part is put back.
- **Pushing.** A new layer goes on top. The stack is one global list, not one
  per zone, so a layer on a small area sits above a layer on a large one by
  recency.
- **Editing.** Changing an active layer edits it in place and keeps its
  position. WLED-API changes to a segment that's already on are edits.
- **A change of speed keeps the pattern where it is.** Patterns move with
  absolute time (`speed × t`), which keeps every look in step across
  strips and controllers. A change of speed while a look is on (an edit
  from any source, a WLED device's speed slider, undo, or the look's
  speed changed in the library) doesn't make it jump: it carries on from
  where it was at the new speed, through zero (standing still) and to a
  negative speed (backwards). The same holds for every rate a pattern
  moves at: a show's `rate`, a cue's speed inside a show (on the show's
  clock), a part's speed inside a composite, noise's `evolve`, and a
  breath's `period`. When a chase turns round, its tail changes sides
  over half a second (the tail the new way fading in as the old one
  fades out), and turning back half way swaps them again from where they
  are; a firework's shell keeps the size it had. A change made while a
  looping show plays is a change to the look: the next lap draws it as it
  now is, from the start. The layer keeps a phase anchor per rate for this, saved beside it
  in `state.json` and kept across a restart. A look whose speed never
  changed has none and moves exactly as it always did, in step with every
  other; two layers whose speeds were changed separately are no longer in
  step with each other. Sparkle's `decay` and burst's `rate` are not
  motion (they decide when random events happen), and a change of either
  redraws the random events.
- **Removing ("off").** The layer fades out and is dropped. Pixels it
  covered show the next layer down, or nothing if no layer is left.
- **Black is a color, not "off".** A layer showing black covers the pixels
  below it and turns those LEDs off. Removing a layer reveals what's below.
  Through the WLED API, `on: false` removes the segment's layer, while
  `on: true` with color black keeps a layer that blacks out the area.
- **Persistence.** The stack is written to `state.json` on every change
  (debounced; see "Storage").
  What happens at start is configurable: `boot: restore` (reload the stack)
  or `boot: dark` (start with an empty stack). Pixels no layer covers are
  dark.
- **Rendering.** Layers are evaluated top-down per pixel. Once accumulated
  alpha reaches 1 the rest are skipped, so covered pixels cost nothing.

## Brightness and color pipeline

Per frame, per pixel:

1. Composite the layers in linear float RGBW.
2. Multiply by layer brightness, then zone brightness (the WLED device `bri`),
   then the global master. Zones may overlap; a pixel in several zones is
   multiplied by each of their brightnesses.
3. Power limit:
   - Estimate each output's current from the frame and `led_ma`.
   - For each output over `max_ma`, compute the scale that brings it under.
     Do the same for each controller total.
   - Apply the **lowest** of those scales uniformly to every pixel in the
     limit group, so the brightest-constrained output sets the brightness
     for all of them. The look stays even instead of one stretch going dim.
   - The limit group is configurable (`glowstack.yaml` `power.group`):
     `global` (default), `zone`, `controller` or `output`. A pixel gets
     the lowest scale among its own output's and controller's limits and
     every limit touching a group it belongs to.
   - The scale is smoothed: fast to drop, slow to recover, so moving
     patterns don't make the whole house pump. Drops apply in the same
     frame; recovery has time constant `power.release` (default 2 s).
   - Current is estimated on the wire values, after white handling (step
     4), since it depends on which channels are driven.
   - What the limit lets through is reported, not hidden: the new UI's
     `power` topic gives each look how bright the house shows it, where
     it alone sets the light, beside the brightness `house` says it asks
     for, and each controller its scale, sampled and sent at most twice a
     second (architecture.md, decisions E3b.1 and E3b.2).
4. White handling, then temporal dithering, then quantise to 8 bits. There
   is no gamma step here: values are already linear drive levels (see
   "Linear light"), and quantising is the one encoding to 8 bits.
5. Slice per controller, in wire channel order, and send.

Glowstack owns brightness and gamma. Controllers are configured so they don't
apply theirs a second time (see Controllers).

## Live map

A web page served by Glowstack that draws every pixel on the site's scene
model (or, without one, its floor plan) and updates as it renders. It is a
development tool first and an HA dashboard later. It comes early in the
build because it lets layouts and effects be checked without going outside,
and it is built to be used on a phone standing in the yard as much as at a
desk.

- **Server.** Built into Glowstack. Static page plus a websocket that streams
  frames: 8-bit RGB per pixel in global-id order (W folded into RGB for
  display), at a capped rate (say 20 fps). 25,000 pixels is about 1.5 MB/s,
  fine on a LAN. Clients can ask for a lower rate or a subset of areas.
- **Background.** The scene model or plan SVGs are site data, mounted with
  the config and never committed. Pixels are drawn at their positions from
  the layout solver. Runs with no position are listed but not drawn.
- **Layout by width.** One page, arranged for the screen:
  - Under 700 px wide, the phone's own shell: the map fills the screen, the
    four tabs (Looks, Presets, Setup, Status) are a fixed bar at the bottom of the
    screen, and the panel is a sheet above that bar.
    - *The tab bar* is in the thumb zone: icon over label, 44 px targets,
      an opaque background, padded by the safe area. It is the same bar at
      every detent and on every tab, and is the last thing on the screen
      and in the Tab order. Calibrate is full-screen and hides it; closing
      Calibrate brings it back.
    - *The sheet* has three detents, measured with the bar: *peek* (the
      handle and one line), *half* (64% of the height) and *full* (a 200 px
      strip of map stays above it, framing the selection). It follows the
      finger: dragging the handle, or the peek's line, moves the sheet with
      the pointer and letting go settles on the nearest detent, a flick
      going on to the next one. The move takes 220 ms, and none under
      reduced motion. Tapping the handle steps between detents. There is no
      Expand button: the handle says which way a tap goes. Its grabber is
      a shallow chevron, up at the peek and at half and down at full, and
      its name and tooltip are "Expand the panel" or "Collapse the panel"
      with its state as its value ("Half height"): Up and Down step the
      detents, Home and End go to the ends. A finger on the sheet's content scrolls it; only with the
      content at its top and the finger going down does the same touch move
      the sheet.
    - *Peek means something.* The lowered sheet shows one line that says
      the current tab's state: on Looks "Nothing on the lights",
      "Previewing 2 looks" or the look's name "on the lights"; on Status the
      warning count, a fault in words, or "All good"; on Setup the
      calibration progress; on Presets the count. So a peek is a whole map
      with one line of truth under it.
    - *The apply bar* sits directly above the tab bar whenever a preview is
      up on Looks, at every detent: the lowered sheet rises by the bar's
      height, so putting a look on the lights is always one thumb press
      away. Toasts sit above it. With no apply bar (after a look has gone
      on the lights, say) a toast has that same row directly above the tab
      bar to itself: the sheet's scroll area ends above it for as long as
      it shows, so a toast covers no card.
    The chips float over the map.
  - From 700 to 1100 px, and on a phone held sideways, a 300 px side panel
    that folds to an icon rail.
  - Over 1100 px, a 360 px side panel, always open.

  The map frames its content in the part of the screen the panel and chips
  leave free, so the whole house shows above a peeking sheet. The fit is to
  that free rectangle, its width as well as its height, with a margin that
  scales with it: at least 4% of the free rectangle's width at each side
  (about 37 px beside the desktop panel) and the same share of its height
  above and below. It is never less than a phone's floor: every drawn pixel
  stays at least 12 px clear of the left and right edges and 8 px below the
  chip bar and above the sheet, at the peek and half detents. Where markers
  are drawn on the lights (calibration's points, Wiring's output rings) the
  fit counts a marker's ring as well as the dot under it. This is the
  default framing only; a camera placed by hand stays where it was put.
  When the band is short the house draws smaller; the sheet keeps its height.
- **Touch and pointer.** A tap selects (a finger may drift 6 px); a long
  press (450 ms) pins a pixel's inspect card; a double tap (or double click)
  on empty map fits the view to the lights, and the selection the first of
  the two taps cleared comes back. A double tap that lands on a run is two
  taps on that run: the second climbs the selection, it never fits. With a
  mouse, hovering shows the card. On touch screens every control is at
  least 44 px; with a mouse, controls are about 28 px. Text sizes are in
  "Type" below.
- **Type.** The system font stack, no shipped typeface (no load step, no
  reflow). Five sizes per pointer type, and no other font size anywhere in
  the stylesheet:

  | Token | Mouse | Touch | For |
  |---|---|---|---|
  | `--t-title` | 24 px | 26 px | The one headline on a screen; a Status figure. |
  | `--t-section` | 17 px | 18 px | Section headings, Status's answer, the calibration dock's buttons. |
  | `--t-body` | 14 px | 15 px | **Primary**: names, values, control labels, anything acted on. |
  | `--t-sub` | 13 px | 14 px | **Secondary**: descriptions, sub-lines, help, hints and meta, usually in the muted color. |
  | `--t-fine` | 12 px | 13 px | Dense tabular meta only: a table's column heads, a key's hint beside its button's word. |

  *Primary against secondary.* A thing and its explanation differ in size
  as well as weight: a library card is its name (primary, 600) over its
  description (secondary); a preset row the same; a layer row's name
  against its place and level; a Status row's name against its counts.
  *The floor.* Nothing read in order to act is below the secondary size:
  13 px with a mouse, 14 px on touch. The fine size is never used for a
  sentence. *Numbers line up.* Tabular numerals are the page's default, so
  every count, percentage, pixel index, step count and time holds its
  column wherever it is written. *Weights.* Three: 400, 600, and 650 for
  the page title alone; muted text is never bolded to make it louder.
  *Line length.* A paragraph that explains wraps at about 70 characters
  however wide the panel; a name that wraps never leaves one word alone on
  its last line.
- **3-D view.** With a scene model, the map is a 3-D view (WebGL, three.js
  vendored with its license):
  - The building draws as see-through lines over faint surfaces. The
    surfaces also go into the depth buffer, so a pixel on the far side of a
    wall shows dimmed and one in front of it shows fully.
  - The pixels are one point cloud (one color buffer, updated in place
    each frame), each a dot at its position in its live color, sized by its
    pitch and distance. A dark pixel on a lit run is a dim ring; a run with
    nothing lit draws no dots at all and is one thin dashed line instead
    (see "Run states on the map"). A dead pixel is a gray ring, and a pixel
    whose controller can't be reached is gray.
  - Orbit, pan and zoom. The map opens on the site's view until you move
    the camera, then keeps where you left it, per device. **Default** forgets
    this device's camera. The site's view reframes itself when the screen or
    the panel changes size.
  - Nodes, arrows and labels draw through the same camera, and inspect and
    calibration pick the pixel nearest the pointer on screen.
  - Scene layers can be toggled; the choice is kept in the browser (in the
    new interface, per device and per site: each layer starts as `visible`
    says, and the device keeps only where it differs). Their
    look is site config in `glowstack.yaml`, keyed by scene node name;
    unlisted layers get a default. The site's view is set there too:

    ```yaml
    map:
      view: { direction: [-0.4, -0.8, 0.45], to: [8, 6, 2], fov: 40 }   # Z up
      auto_rotate: false
      layers:
        walls lines:  { color: "#cfe3ff", opacity: 0.55 }
        walls faces:  { color: "#4b6a9a", opacity: 0.06 }
        site lines:   { color: "#5b6b7a", opacity: 0.35, visible: true }
    ```

    `direction` points from what the camera looks at toward the camera, and
    the map works out the distance so the model fits whatever the screen's
    shape. `to` is optional and no longer sets the center of the opening
    view: the framing centers the lights being drawn in the part of the map
    left visible by the panel or sheet, so the view keeps its angle but not
    an exact aim point. A camera placed by hand and saved stays exactly where
    it was. The older
    `{ from, to, fov }` form still works: it gives the angle, and the
    distance is worked out the same way, so a camera placed far back in
    config never leaves the lights small in a phone's short band of map.
    Without a `view`, the map frames the model from an
    elevated three-quarter angle. **Copy camera position** puts the current camera on
    the clipboard in the direction form, for pasting into config (over plain
    http, where browsers block the clipboard API, it falls back to a dialog
    to copy from).
- **2-D view.** Without a scene model, the map draws the floor plans as
  before, with the same selection and inspect. A site with a model
  doesn't show its plans; they stay in its config folder for reference and
  for drawing new runs.
- **Selection.** Tapping a run selects the smallest area around it; tapping
  it again climbs to the next larger area, then the zone, then **All**
  (every pixel on a run, the `all` target), then back to the run. An area
  that already covers everything is the same step as All. A breadcrumb over
  the map shows the chain and jumps along it, with a one-tap clear beside
  it. The breadcrumb is one row that never scrolls and never clips an end:
  where the whole chain does not fit, the current target, its parent and the
  clear button stay and the older ancestors fold into one "…" crumb that
  opens the whole chain as a menu, so every step is at most two taps away.
  If the parent still does not fit it shortens, then moves into the menu; the
  current target's name shortens only when nothing else is left, and then
  keeps its whole name as its tooltip and accessible name. The selection is where looks go; a thin blue outline
  around its runs marks it on the map. A selection made while a preview is up moves no existing
  layer: it only sets where the next one goes.
- **The map is a control, and says so.**
  - *One target control.* The Library's header has **Next look:** followed
    by a select-styled button (a border and a chevron) showing where the
    next preview goes: "Everything", or the selection's name. It opens the
    list of places (the same chain the breadcrumb offers, searchable). A
    selection on the map changes its text at once, and a clear (x) beside
    it returns to Everything. A preview row's own place uses the same
    control style under the label **This look:** ("This look: Everything"),
    so the two are told apart in words: the next look, or that layer. The
    breadcrumb stays the map's own readout of the selection.
  - *The tap is taught once.* "Tap a run on the map to choose where the
    next look goes." ("Click" with a mouse) is a quiet caption on the map
    where the breadcrumb will be, on the Looks tab only, until this device's
    first selection and never again. It is said in that one place: not in
    the empty Looks card, not in the control's list, not on another tab and
    not while calibrating. Tapping a run chooses a target and changes no
    light, so the words are "choose" and "next look"; "light" and "put on
    the lights" are kept for the action that changes the lights. No tour, no
    modal.
  - *Hover and tap name things.* With a mouse, a run's name and zone show
    in a small label beside the pointer as soon as it is over any drawn
    run, lit or not; the label is placed where it covers none of that run.
    A hover shows that tag and nothing else: one name surface at a time.
    The docked card is for a selection (or a pinned light), and its first
    line is the breadcrumb's last crumb, the same string for the same thing.
    A crumb's tooltip, and its row in the folded menu, say what kind of
    place it is ("area", "run"), so an area and a run with alike names are
    not read as a mismatch. On touch, the first tap's selection shows the
    name in the breadcrumb.
  - *The panel points at the map.* Hovering or focusing a library card or
    a preset row draws a thin outline at half strength around the runs it
    would go on (the current target); a controller's row on Status draws it
    around that controller's runs, and a run's row there around that run.
    (Setup lists only the runs the map does not draw, so its rows have
    nothing to point at.) The outline is 1.5 px, 2 px clear of the run, so
    it changes nothing the run shows and an unlit run inside it is still its
    thin line: pointing at Everything never thickens the house. It fades in
    over 120 ms, at once under reduced motion, and goes when the pointer or
    focus leaves. A controller's row points on a tap on touch. With nothing
    selected and nothing pointed at, the map shows no mark at any detent: a
    mark is for an explicit selection, a hover or focus from the panel, or a
    tapped controller row, and nothing else.
  - *The map points at the panel.* Hovering a run on the map shows the row
    for it where one is on screen (Status's Runs list, a Calibrate progress
    row) in that row's hover style, and no other row. A Status warning that
    names a run ("Calibrate this run") outlines that run in amber on the map
    while the warning is hovered or focused.
  - *Next look, or this layer.* **Next look:** sits beside the Library
    heading, with the tooltip "Where the next look goes". A layer's **This
    look:** is inside that layer's row.
  - *One word per action.* A layer's Remove is always the word "Remove".
    When the selection is a proper part of the layer's place it takes the
    look off that part only, and the scope is in the button's tooltip and
    accessible name ("Remove from Shed eave"), never another name for the
    button. A library card's state line ("Previewing on Shed eave", "Live on
    Porch") shows whole where it fits, so it says where; where the card is
    too narrow for the place's name it reads "Live on part of the house",
    and the word alone only when that does not fit either. It is never cut
    with an ellipsis and never says "elsewhere".
  - *One state marker.* A layer row's state is its colored bar and its
    pill ("Preview", "Live"). When every row of the card is in the state
    its heading names ("Previewing", "On the lights") the pill is left out:
    the heading says it once. Mixed rows keep their pills. When a look in
    the preview is also on the lights (a tweak in progress, or the look
    picked again) the card shows it as one full row, the preview's, and the
    live rows fold to one line under it that opens in place, on every
    layout. A row's **This look:** control is one line: where the row is too
    narrow it takes a line of its own under the name, and the place is never
    broken over two lines inside its box.
  - *The chip says where.* With looks on the lights the header chip names
    them and where they are: "on the lights" when they cover every light,
    the place's name when they are all on one place ("Ember drift on Door
    loop"), "on part of the house" otherwise. It never quotes zone
    brightness as if it were coverage; the zones' level is added only when
    some zone is not at 100%. A preview the Lights view is hiding is said in
    every state and on every tab (" · preview hidden").
- **Names.** Setup's Names option names things in every "Color the map by"
  view: every drawn run once, at its middle, or each point, gap and link
  while Points is on, and it adds the descriptions to the controllers'
  names. A name is placed only where there is room for it; the key says how
  many were left out ("5 labels hidden: no room").
- **Run states on the map.** One rule: **not lit is a line, lit is light,
  selected is an outline.** A run is drawn one way per state, and the three
  can be told apart at a glance, in grayscale as well as in color:

  | State | Drawn as |
  |---|---|
  | Not lit | A thin (1.25 px) dashed line along every drawn run, in a warm neutral. The dash is the cue: the model's edges are solid, so an unlit run cannot be taken for a roof edge even without color; the warm tone sets it off the model's cool blue-gray. At least 3:1 against the map's background. The run draws nothing else: no dot per pixel, so it stays a line however far the map is zoomed in, never a tube. A run with any pixel lit shows its look and no line (the line stays away for 2 s after the last lit frame, so a look that breathes to black does not flash it in). Not drawn over a diagnostic coloring or during a calibration step. |
  | Lit | The look's own colors at the lit width (5 px or more), and nothing else on the run. It is the brightest and widest thing on the map in every state. Called "Previewing" in the key while the map shows a preview. |
  | Selected | A thin (1.5 px) outline in the page's interaction blue, drawn around the run's path 2 px clear of it, so the colors inside are exactly as they were: no fill, no blur. A selected unlit run is its dashed line inside the outline. The name is in the breadcrumb. |
  | Hovered (mouse), pointed at | The same outline at half strength: around the run under the pointer, with its name beside the pointer, and around what the panel points at. |
  | Calibration target | Cyan, the one color reserved for "current": see "Calibration mode". |
  | Warned | A 4 px amber line, only while a Status warning for that run is pointed at. |

  The blue is the one used for interaction everywhere on the page: not the
  preview's purple, the lights' green or a warning's amber. **The key**
  lists exactly the states on screen, on every tab, in a fixed order (one
  line on a phone, a chip that takes no room from the framing). Each swatch
  is a small canvas painted by the same strokes that draw the map, at the
  same widths, so the key cannot drift from what it explains. On a phone
  that one-line chip is on the map at every detent and on every tab, Setup
  included; when the key has more to explain (a coloring's ramp, the
  points' marks) a phone's half and full sheets show it in Setup's panel
  instead, with the states as its last line.
- **A way back to the whole house.** While the camera is away from the
  default framing (after any zoom, pan or rotate) a small **Reset view**
  button is on the map beside the Preview/Lights toggle: next to it at the
  bottom left beside the panel, just under it on a phone, below the
  breadcrumb's line when there is one. One press eases the camera back to
  the default framing, the view the page opens with (the site's angle, the
  lights centered in the free area with the fit's margins), at once under
  reduced motion, and the button goes; at the default view it is absent,
  not disabled. It is a named button in the Tab order, and the map's labels
  keep clear of it like any other chrome. It does not change the camera
  remembered for the device (Setup's **Default** does that). It is not in
  the page while calibrating, where the mode frames its target, or over a
  phone's full sheet, whose strip of map is framed on the selection on
  purpose. A double tap or double click on empty map still fits the view.
  It is one button, not a toolbar: there are no Street, Overhead, Free or
  Fit buttons (owner decision).
- **Panel tabs.** Looks, Setup and Status; the open one is remembered per
  device.
  - *Looks*: where looks go (**Next look:**), presets first and then effects, the preview
    (a card per layer with its brightness, **Tweak** and Remove), the bar
    that puts the preview on the lights, and what is on the lights. Tweaking a
    layer that is on the lights edits a preview copy; applying the copy
    replaces the original. **Pinned** means the same thing beside the map
    and on a phone: the pinned looks, labeled **Pinned**, then the rest of
    the library (the unpinned presets, then the effects, as the same cards)
    in a disclosure whose heading is the control and says how many it holds
    ("More looks (9)"). Beside the map it is open by itself when the Pinned
    list would otherwise leave more than 120 px of the panel empty, and
    closed when the pinned looks fill it; on a phone's full sheet it starts
    closed. Opening or closing it by hand is remembered per device. A
    phone's half sheet is the pinned looks alone. The segments stay
    filters, and a search lists only what it found.
  - *Setup*: calibration first (a card with its progress bar while anything
    is left to measure), the overlays and their legend, the model's layers
    or the plan, the camera, the stream rate, and the runs the
    plan or model doesn't draw.
  - *Status*: render rate and frame time, controllers (reachability, errors
    and last contact, as far as the server reports them), each run's drawn
    against measured length, and power per output.
- **Output optional.** `--output=none` renders without sending DDP, so the
  map works with no controllers. `--output=<controller,…>` sends to some
  (the default is `none`, or `all` with `--loopback`). `--loopback=PORT` sends to fake controllers on
  this machine instead (`cmd/fakewled`).
- **Area geometry.** `/api/map/geometry` includes each area's `id`, pixel
  `count`, global pixel `ranges` (inclusive `[start, end]` pairs), `includes`
  (directly included area ids), and `runs` (directly referenced run ids,
  including partial runs). Both lists follow config order; `runs` is
  deduplicated. Empty lists are `[]`. The graph preserves direct references
  rather than flattening descendants, so selection can move from a run to
  its containing areas and zones.
- **Inspect.** Selecting on the map (mouse) or long-pressing a pixel pins a
  card that is name first, detail on request. Beside the map a selection
  shows the card for the light that was tapped, named for the selection;
  **Pin** keeps a light's own card open while the selection moves on. A
  hover never opens it. At rest it has at most three rows: the
  run and its zone, what is showing there (and whether it is a preview), and
  the place in the chain (the zone and areas it is part of). The pixel's
  number, its color, its output and GPIO, and the sentences about it are
  under **Details**, whose open state is remembered per device, with the raw
  figures (controller index, edge, flow position `u`, stretch) one level
  further under Technical details. Beside the map the card has one place,
  the bottom right corner, for a hover and for a pinned card alike; only a
  pixel that would be under it there sends it to the top right.
- **Diagnostic views** (overlays instead of the live frame):
  - flow position as a color ramp per mapping, with direction arrows
  - stretch per edge (blue compressed, red stretched)
  - nodes, anchors, sync points and links, labeled
  - areas and zones
  - controllers and outputs: each output in its own color, a ring where its
    data enters, optionally one controller at a time
  - estimated current per output and the active power-limit scale
- **No time controls.** The preview runs in step with the lights; the panel
  has no pause, step, speed or scrub (owner decision, 2026-11-09). The
  server keeps its preview clock API (`POST /api/map/preview`: pause, step,
  speed, seek, live) for the renderer's tests and for tools; nothing in the
  map's UI calls it.
- **Try before applying.** A layer can be previewed on the map only, without
  pushing it to the real stack. There is one preview stack, shared by the
  map's panel and the API (`preview: true`); it's never saved or sent to
  the lights. Once it looks right, **push to live** moves preview layers
  (one, or all in order) onto the house stack with the same look and seed.
  Applying is always a separate, green button; nothing on the map applies
  by itself.
- **Search.** Looks and Presets have the same search field: inline on
  every layout (beside the segments on Looks, the row's width on Presets),
  with its label's words folded away, never stacked above it, and a clear
  (x) while it holds a query. Its placeholder is the longest that fits the
  field as it is now ("Search looks", else "Search") and is never shown
  cut. On a phone's sheet the field grows to the row while in use, with the
  active segment still labeled beside it; the row is one line in every
  state, so the results below it do not move.
- **Toggles.** One idiom per kind of choice. An independent on/off choice
  (Points, Names, Controllers, the parts of the model, Pin to Looks, Go to
  next after) is a box with a check when it is on: a real checkbox, or the
  same box at the start of a pill where the pill form is kept, with its
  state in `aria-pressed`. Off and on differ without color. A circle is
  only ever one of many. A choice among several is a segmented bar.
- **Undo after apply.** Every change to the real lights made from the map
  (Put, Add, Update, Replace, and Remove on a live look) can be taken back
  once, and one Undo is on screen at a time. The confirmation toast carries
  **Undo** for 10 seconds; while it shows, the "On the lights" card has no
  link and keeps no room for one. When the toast leaves, the card's quieter
  **Undo last change** link appears, the card growing by that one row, and
  stays until the next change or for 5 minutes, whichever is first. The
  card is as tall as what it shows at every moment: its padding under its
  last row is its padding above its heading. On a phone
  the toast is one compact line, the message and Undo. One level only. The
  offer is for the stack that page left: if the looks on the lights are no
  longer those (another screen or Home Assistant added or removed one), the
  offer is withdrawn rather than take that change back too.
  The server holds the undo point (`PUT /api/v1/undo` marks the live stack
  just before the change; `POST /api/v1/undo` with the mark's id puts it
  back; a later mark makes an earlier id answer 409). The restore is exact:
  the same layers, order, targets, brightness, parameters, ids and seeds,
  and a layer that stayed live through the change does not fade in again.
  Undo restores a stack of looks and nothing else. It is never a power
  command: it sends a controller nothing that pushing or removing a layer
  could not, and never turns one off. If the stack was empty before, undo
  makes it empty. It does not touch master or zone brightness, and a zone's
  "Turn on" is not something undo offers to take back. On a phone whose
  sheet is up, toasts sit in the sheet above its sticky bar, not over the
  map.
- **Primary actions.** One shape per role. A primary (the green `.go`
  button) is full width only in a sticky action bar: the Looks footer
  (push to live), the calibration dock (Confirm) and the preset editor's
  bar (Save preset). The Looks footer is one apply bar: it sits at the
  foot of the panel in every state, with **Clear preview** (secondary) on
  the same row as the primary, tops level; a phone has the same pair in
  its sticky bar, Clear as a compact button beside the green one. The
  action has one verb in every string: looks are **put on the lights**.
  The green button's label is one line in every state: the full sentence
  where it fits ("Put 2 looks on the lights") and a shorter complete form
  where it does not ("Replace with 1 look" beside "Add instead"), never a
  wrapped button; its accessible name is always the full sentence. Everywhere else a primary is inline and content
  width: Setup's Calibrate (the tab's one green control), Calibrate's Start,
  an empty state's action, a dialog's confirm. Heights are one value per pointer type (28 px on a fine
  pointer, 44 px on a coarse one); the calibration dock's buttons are the
  one exception, 56 px, because they are pressed while standing outside
  and looking at the lights. Labels are a verb first in sentence case
  ("Put 1 look on the lights", "Save preset", "Confirm", "Create a
  preset"), never a noun phrase or Title Case.
- **Swatches.** Wherever a look is a card or a row (the Looks library, the
  Presets list) it has a swatch: a block 30 px tall on a phone and 36 px
  beside the map, drawn from the server's sprite of the look
  (`/api/v1/effects/{id}/strip.png`, position across, one frame per row).
  The swatch shows the whole sprite as a motion trail: the current frame
  along the bottom edge at full strength, the frames before it rising
  above and fading toward the top. A still swatch already tells looks
  apart (a chase is slanted streaks, sparkle scattered dots, breathe
  horizontal bands, a gradient steady vertical color, a solid a flat
  field). It animates by scrolling the trail: 10 fps, 5 fps while a
  preview is on the map, paused off screen and under reduced motion. A
  sparse look is never a blank swatch: when under 8% of the sprite would
  be lit, the server draws the sprite with the effect's density raised.
  That is a hint for the picture only and never changes what goes on the
  lights; nothing is faked in the browser. A layer row keeps a small chip.
- **Look cards.** A card is its swatch, its name and one line under it (the
  description, or its state). The name clamps at two lines. In a grid where
  any name takes two lines, every card keeps a two-line title slot whether
  its own name needs one line or two, so the cards of a grid are one height
  and its rows are level across the whole library; the description sits
  directly under the slot. A grid whose names are all one line is level
  already and spends no line on a slot. The one
  exception is a phone's half detent, where the slot's extra line would
  cost a whole row of the library: there a card is as tall as its name
  (the two cards of a row still match each other).
- **Status tiles.** Status's four headline tiles (lights lit, controllers,
  late frames, power estimate) are one component with one structure: a
  value in one size, weight and line, tabular numerals, over a one-line
  label, and at most one more muted line for what the value needs said
  about it. Each tile reads alone. With no LED current configured the power
  tile's value is a quiet dash, its label is still "power estimate", and
  "Not configured" is the third line and the link, so a config gap never
  outweighs the numbers beside it. A worded figure with a number in it ("At
  least 12.40 A") keeps the figure's style and shrinks only when it would
  not fit, along the type scale's own sizes.
  The color rule: a count is neutral, and color is for state only. Neutral
  is a plain count or nothing to judge (0 lights lit with no looks on them,
  0 late frames, a power estimate). Green is a health check that passed
  (every controller reachable; every light the looks cover is lit). Amber
  needs attention (lights a look covers are dark at 0%, more than 1% of
  frames are late, power is being dimmed). Red has failed (a controller can't be reached).
  The same number is never two colors unless the states differ. The power
  tile is a link to the Power section and looks like one (a chevron after
  its label, the label underlined on hover and focus, a tooltip): pressing
  it brings the Power heading into view and moves the focus there. A
  section heading's qualifier ("all sending", "drawn vs measured length")
  sits 8 px after the heading, not at the far edge. Status leads with what needs
  action: with a controller fault, a dark or partly dark verdict, or any
  warning, the amber or red summary and the warnings come first and the
  tiles follow them; with nothing to act on, the tiles are the first thing
  under the heading. Each thing is explained once: the headline says why
  the lights are dark, the Controllers note only says what "Sending"
  means, and Diagnostics has one line on what a late frame is.
  *Late frames* are counted by the server from when Glowstack started and
  never reset (a frame is late when it started after the following one was
  due), so the tile reads its count over the label "late frames" with a
  third line giving the period and the share of all frames ("since start ·
  0.2%"); its tooltip gives the count out of all frames and the uptime.
  The tile is a button: a tap or a click opens Diagnostics, where the one
  line that explains a late frame is, so nothing about it depends on a
  hover. The figure is neutral while late
  frames are at most 1% of all frames since start; above that it is amber
  and Status counts one more warning, which says the share and opens
  Diagnostics. *Controllers*: with every controller reachable the list is
  one line ("8 controllers, all sending") that opens to the rows; with any
  unreachable, or not yet known, it is open with the failing ones first.
- **Preview or live.** Each viewer picks what its map shows: the preview
  (preview layers over the house; the house's own frames when nothing is
  previewed) or live, what the lights show, even while someone
  else is previewing.
- **Calibration mode.** On a phone, calibration (see "Calibration mode"
  above) takes the screen below a strip of map that keeps the cursor in
  view: what is being measured and Stop at the top, nudges and Confirm in
  the thumb zone. Wider screens show it in place of the panel, at the
  panel's own width: The panel is one width on every tab and in Calibrate
  (580 px from 1280 px up), so entering and leaving the mode does not move
  the map's edge. The map
  draws close markers as one with a count, the current target in cyan, and
  frames each step; a double tap there fits the mode's view without
  remembering it as the device's camera.
- **Light on the device.** The map draws only when a frame arrives or the
  camera moves, and the stream drops to 10 fps while the page is hidden or
  the device runs on battery. Messages share one toast area. Escape unpins
  the inspect card, then clears the selection, then lowers the sheet.
- **Later:** embedded in HA as a dashboard panel (iframe or custom card).

### Keyboard and assistive technology

Everything on the live map works without a mouse or a finger, and says what
it is. No chrome is added for it: the focus ring is the only thing drawn.

| Key | Where | What it does |
|---|---|---|
| Tab, Shift+Tab | Everywhere | To the next or previous control, in the order things appear. A group (below) is one stop. |
| Arrow keys | A group: the tabs, a segmented bar, a row of toggles, the library grid, the preset rows' actions, the list of places, Calibrate's progress list | Move inside the group: Left and Right along it, Up and Down to the row above or below in a grid or a list. They never scroll the panel. |
| Home, End | A group | To its first or last item. |
| Enter, Space | A button, a card, a toggle, a tab | Press it: a card previews its look, a pin toggles, a tab chosen this way hands the focus on to its panel's heading. |
| Arrow keys | The tabs | Select the tab the focus moves to, and stay on the tab. |
| Escape | A menu, a list, a dialog | Closes it, and the focus goes back to what opened it. |
| Escape | The library, with a preview up | Clears the preview. |
| Escape | Elsewhere | Unpins the inspect card, then clears the selection, then lowers a phone's sheet. |
| Up, Down, Home, End | A phone's sheet handle ("Expand the panel", "Collapse the panel") | Step the sheet between its detents, or to the lowest or the highest. Enter and Space step like a tap. |
| −, + (Shift: by ten), Enter, Escape | Calibrate, in a step | Nudge the pixel, confirm, ask before stopping. |

- **The map without a pointer.** The canvas cannot be tabbed through run by
  run, so the **Next look:** control is the way to choose a place: its list
  has Everything, the zones, the areas and every drawn run, typing anywhere
  in it searches, and choosing one selects it on the map exactly as a tap
  would, outline and breadcrumb included. The breadcrumb's crumbs are buttons.
  The map itself is a named image ("Map of the lights") whose description
  says what is selected and what it is showing.
- **Focus.** It is always visible (a 2 px ring, offset) and never dropped:
  closing a menu or a dialog returns it to the opener; putting the preview
  on the lights leaves it on the state card's heading, which then says what
  is on them; clearing the preview hands it to the library; a list that is
  redrawn under it (the preset rows after a pin, the Status tiles on a
  poll) gives it back. Only a dialog traps it, and Escape closes that.
- **What changed is said.** One polite live region announces a selection
  ("Selected Shed eave, in Shed"), a look added to or removed from the
  preview, the preview cleared, a look put on the lights, an undo, a
  calibration step and its confirmation; an error is said at once
  (assertive). Toasts are spoken through that same region. Toggles carry
  `aria-pressed`, disclosures `aria-expanded`, the tabs are a `tablist`,
  and a phone's sheet handle is a slider with its detent as its value.
- **Names.** Every control has an accessible name; form rows name every
  control in them, and an error is tied to its field. A control that is an
  icon and no words (the More glyph, a clear x, a dismiss, the sheet's
  handle, the brightness icon, the panel's rail toggle) also says what it is
  in one small tooltip, drawn in the page: a native `title` never shows on
  touch or in a capture. It appears 400 ms after the pointer rests on the
  control, at once when the keyboard focuses it, and after a long press on
  touch; it sits above the control, or below when there is no room, and
  never over it; it is the secondary type size. It is `aria-hidden`, since
  the control's accessible name is its own, and such a control has no
  native `title` beside it. It is not shown where the control already shows
  those words (a phone's "Brightness" beside its icon). Controls with words
  do not get one; the map's **Reset view** uses it for its one line of
  explanation.
- **Motion and size.** Under reduced motion nothing eases or animates;
  the lights are not motion of the interface, and the picture of the
  house draws every frame it is given whatever the setting.
  Text may wrap at 200% zoom or with larger text; no control is clipped.
  On a touch screen every target is at least 44 px.

`scripts/keyboard-check.js` proves the walkthroughs against a running
instance (README, "Checking the keyboard").

## The interface

The new web UI (`ui/`, served at `/v2/` until it replaces the live map).
This section is what the interface is and says, screen by screen; each
slice that builds a screen adds to it. `architecture.md` ("The new UI")
says how it is built.

### Two shells, one app

- **The phone is a remote** for a house you are looking at: one column,
  the screen, and a tab bar in thumb reach. The tabs are **Tonight** and
  **Looks**; **Workshop** joins them with its first screen. A tab is never
  disabled: moving between pages changes no lights.
- **The desktop is a studio** for a house you cannot see. Every desktop
  screen has the same top bar: the brand, the screen's own slot (the
  command bar in the studio; where you are elsewhere, such as "Workshop ·
  The owner's tools"), then the line that says what Ctrl Z or Ctrl Shift
  Z did (there is no Undo button, FX11), who else is here and one last
  button, each always in the same place. The last button leads to the Workshop
  from the studio and back to **The house** from everywhere else.
- **Widths.** Below 900 px a window gets the phone shell: a column at
  most 480 px wide, centered on the page background, with a hairline at
  each side once there is room around it (a tablet held upright gets
  this). From 900 px the desktop shell, narrow: the brand is its mark
  alone. From 1280 px the full studio, the brand with its name.
  `?shell=phone` or `?shell=desktop` keeps one shell for the tab's
  session; `?shell=auto` goes back to the width.

### The picture of the house

Every screen is built around a picture of the house made of its lights
(Tonight on the phone, the studio at a desk; the other screens bring it
as they are built). It has its space to itself: nothing is drawn over it.

- **Every light is a dot,** in the color it has now, about 20 times a
  second, a round dot never smaller than the light itself (1 cm at its
  place): lit with a glow, dark as a black dot (the owner: "black leds
  should render as black"), a dead light a gap. A strip with nothing lit
  is its black dots and no line (the owner: "Don't show a line. Just
  show black leds. Black leds are clickable."); a click finds it as it
  finds a lit one. Every light is
  drawn at every zoom: zoomed out, where lights crowd, each narrows to
  its own share of the strip, so a strip far off is an unbroken line
  with every light's color in it; zoomed in, each is its own dot, a
  round disc whenever the lights stand apart. Nothing of a strip is
  drawn past its last light, and at a corner neither leg runs on. A pixel that several lights share shows the closest one's
  color, never a blend of them (the owner: "Show the closest color for
  that pixel"): the light whose center on the screen is nearest the
  pixel's, a lit one over a dark one, and where strips cross the nearer
  strip's. Alternating colors far off are pixels of each color, not
  their blend; a sparse look far off stays seen. A lone lit light is seen while its strip's lights stand a
  pixel or more apart; closer than that it shows only where it is the
  closest light to a pixel, so a single light among dark ones far off
  can go unseen, and which lights show moves as the view moves.
- **The six states of a strip are shapes as well as colors,** so they
  read in grayscale: lit (bright dots), off (black dots), not wired
  yet (a thin dashed line, no dots), tried on while not wired (the dashed
  line with faint dots, in a try-on), needs repair or to be replaced (the
  dashed line with a short amber or red tick at its middle), and a strip
  whose controller is not answering (its own state inside a chain of
  amber rings).
- **The building recedes:** its surfaces a faint tint and its lines
  quiet (a layer of surfaces draws its faces only; lines come from the
  layers of lines), see-through, dimmer still while lights are lit; every light is
  drawn whole wherever the house stands. A chosen place is a thin
  outline around its strips, clear of the lights, so its lights show
  their own colors. A site
  with a plan drawing and no model is drawn flat, from above.
- **The key** is one line under the picture, listing only the states the
  house shows now, each with its mark. "Reset view" appears at its left
  end only after the view has been moved.
- **Moving it.** Drag to turn, two fingers or the right button to move,
  pinch or the wheel to zoom. The view has no limits: it goes as near
  or as far as you like and turns the whole way round, under the house
  too. With the picture focused, the arrow keys
  turn it, Shift and an arrow move it, plus and minus zoom, and 0 puts it
  back; Tab goes on to the next control.
- **Tapping a strip** picks it (within 22 px on a phone, 8 px at a desk);
  holding still on it picks that exact light. What a pick opens comes
  with the screens that use it (A place).
- **Losing the connection** freezes the picture; once it is lost it turns
  gray and the reconnecting bar says when it is from. Under reduced
  motion it redraws at most twice a second.
- **Loading** shows the gray outline of a house. A browser with WebGL
  turned off, a site whose lights have no positions, or a device that
  can draw the house but not its lights, gets the list of places with a
  line saying why, never an empty frame and never a house shown as lit
  with no lights in it.

### Every screen has an address

Every screen and sheet has a path under the page, so it can be linked,
reloaded and measured, and the phone's Back closes a sheet. Paths are
relative, so the app works behind a proxy under any prefix.

| Screen | Path | Phone | Desktop |
|---|---|---|---|
| Tonight / the studio | `/` | Tonight | the studio |
| A place | `/place/{place}` (`?strip=` the strip it was reached from) | a screen, with the tab bar | the studio, that place chosen |
| One light | `/light/{pixel}` | the place's screen, for that light | the studio |
| The list of places | `/places` | a task screen | the studio |
| Where a look is | `/look/{id}/place` | the list of places, for that look | the studio, that row chosen |
| Looks | `/looks`, `/looks?for={place}` (a set: `for=a,b,!c`) | Looks | the studio, its panel filtered |
| Trying on | `/try` (`?look=…` or `?pattern=…`, `&on=…`, `&swap=1`) | a task screen | the studio with the panel |
| The list of places, for a try-on | `/try/place` | a task screen | the studio with the panel |
| For how long, for a try-on | `/try/time` | a sheet over the try-on | the studio with the panel |
| A look that is on | `/look/{id}`, `/look/{id}/more`, `/look/{id}/eyes-up` | Adjust, More settings, Eyes up | the studio, that row chosen |
| How long a look stays on | `/look/{id}/time` | a sheet over Adjust | the studio, that row chosen |
| Dimmers | `/dimmers` | a sheet over Tonight | a popover |
| Why is it dark? | `/why/look/{id}`, `/why/strip/{id}` | a task screen | a panel |
| Show editor | `/shows/{id}` | a desk job | the editor |
| Workshop | `/workshop`, `/workshop/health/{tile}`, `/workshop/calibrate`, `/workshop/views/{view}` | the screens | the pages |
| Workshop, desk pages | `/workshop/places`, `/workshop/travel`, `/workshop/schedule` | a desk job | the pages |
| This phone / This device | `/device` | a screen | a popover from the top bar |
| The dashboard card | `/card` | the card, with no shell | the same |
| Every control in every state | `/kit` | a sheet, with no shell | the same |

A view's path names it: `wiring`, `travel`, `stretch`, `measured`,
`places`, `power` ("the Wiring view").

- **A sheet** sits over the screen it came from, which stays where it
  was. Back, its down arrow, Escape and a tap above it all close it. One
  opened from a shared link closes to the screen under it.
- **A task screen** (Adjust, Trying on, Why is it dark?, a Workshop
  task) has the column to itself, with no tab bar, and closes with the
  down arrow at its top left.
- **A desk job.** A page the phone does not do (the show editor, Places,
  Travel paths, Schedule) is one screen: the page's name, "This is done
  at a desk." and **Back to Tonight**.
- **Not found.** An unknown path, or an id that no longer exists, is one
  screen: what happened and a way on (**Go to Tonight** on the phone, **Go
  to the studio** at a desk). "There's no page here: Glowstack has no
  page at "/…". The link may be from an older version." A place or strip
  that was renamed or removed: "There's no such place: "…" isn't a place
  on this house. It may have been renamed or removed since the link was
  made." A view: "The Workshop has no view called "…"." A look that has
  ended, or an id that is not on the house: "That look is no longer on"
  with **Back to Tonight**, on Adjust, Eyes up and every settings screen.
- **A screen not built yet** shows its name, "This screen is still being
  built." and its own shape in gray. Nothing links to it.
- **The page's title** is the screen's name, then the product's: "Looks ·
  Glowstack". A place's sheet is titled with the place's name.

### Tonight, Looks and trying on (the phone)

- **Tonight** shows the house, then what is on, newest on top, each look
  a card ("Hearth glow on Shed and Porch steps", its time left, its
  brightness) joined by "on top of". Beyond three looks the newest two
  stay whole and the rest fold to one line each under "on top of N
  more". A card's brightness is its strip: a drag goes to the house as
  it moves and is one step for Undo, and the thumb stays where it was
  let go. An amber bolt says the power limit holds the look back. A
  see-through look is tagged. A card's menu takes the look off, changes
  where it is, or saves it as a look; a swipe to the left takes it off
  too. A look that cannot show says so in one line ("… · not wired yet ·
  Why?", "… · hidden under … · Take off"), or, for any other reason, its
  card carries one amber line, "Not showing: Porch is at 0%", which opens
  **Why is it dark?**. When someone else changes a look or a dimmer, its
  card or row pulses once and says who for a minute ("Home Assistant ·
  just now"). Beside the heading, **Dimmers** with the whole house's
  level opens the dimmers: the whole house, then each zone, with who set
  a dimmer at 0% and when. Under the house, **Places** opens the list of
  places. With nothing
  on: "The house is dark" and the favorites. The favorites (or, with
  none, the first six looks) end the screen.
  Every change from anywhere (`glowctl`, a WLED device, another screen)
  shows at once. There is no Undo here (FX11): a change is shown by what
  the screen shows, and the desk's keys undo it.
- **Looks** is the wall of moving thumbnails, with a search (by name and
  tag), chips by mood and occasion, Shows, and Build your own (the raw
  patterns). "Looks for {place}" carries the place into the try-on.
- **Trying on** is on this screen only: the cool frame, "Trying on · this
  screen only" and "Not on the house yet". The sentence "Put {look} on
  {place} for {time} at {brightness}" is made of controls; a line says
  what it goes on top of and what cannot light; an amber line says when a
  dimmer at 0% would hide it, with the raise. **Put on the house** puts
  it on top; its menu also offers "Put on, and take everything else off".
  Left by Back or a tab, the try-on waits in a cool bar above the tabs.
  The sentence shows only what Glowstack holds: a change it refused or
  did not confirm is said at that part, Put on waits for changes on
  their way, and from the press until the answer nothing in the
  sentence can change, so what goes on is what was shown. The screen
  moves to Tonight once Tonight can show it on.
  If the house does not answer, the screen says "We couldn't confirm …
  Checking…", then the truth, and "Try again" only when it did not go on.

### The studio (the desk)

The same house and the same looks as the phone, laid out for a desk, a
pointer and a keyboard.

- **The left column**, the whole height of the studio under the top bar,
  always in one place and of one width (356 px; from 1280 px a quarter
  of the window, 356 to 380 px). At rest it holds **Looks**: chips, then
  every look with its colors, its name and one line ("On the house now"
  for a look that is). Click a look to try it on; drag one onto the
  house to try it on the place it was dropped on (the smallest named
  place holding that strip). While something is open it holds that
  instead, in the same place: a look's settings (a try-on, a chosen
  row), Why is it dark?, a light's card; while the command bar is open,
  the bar's panel. What it holds changes in place, a snap: the house and
  the stack are always to its right, with the same boxes whatever it
  holds, so a click on a look or a row moves neither.
- **Hiding the left column.** Its button at the start of the top bar
  ("Hide the left panel" / "Show the left panel", always in the same
  place, saying whether it is shown) hides it, and the choice is kept on
  the device across reloads. Hidden, the house and the stack take its
  room; while something is open the column comes over their left, laid
  on top and casting a shadow, and they keep their boxes; it goes again
  when that closes. Over the stack, what it covers is out of the
  keyboard's way, the chosen row's menu button is in its head beside
  Close, and the stack's counts of rows out of sight are right of it.
  The button is the one press that moves the house and the stack: the
  column slides out and in (`--dur-collapse`, `--ease-out`), the house
  drawn at each width on the way, and the column laid over slides the
  same way. A press during a slide starts the next from where everything
  is drawn. With reduced motion every one of these is a snap.
- **The house** gets the room. From 1280 px its key and the count of
  strips lit sit over its top right corner; narrower, on one line under
  it, the key as many whole entries as fit and "N more" for the rest, so
  the line is as tall whatever it holds. The count is measured from what is drawn: "24 of 71 strips lit ·
  11,976 of 27,711 lights".
- **Choosing on the house.** A click on a strip chooses that strip
  alone, even where its place has other strips. Each further click on
  it chooses the next place up its ladder (the place it belongs to,
  each larger one, its zone, Everything), and past the top the strip
  again. A click where there is no strip chooses nothing, and lets go of
  nothing else: what is waiting, a chosen row and the panel stay. Shift
  and a click adds the strip to what is chosen, which is then a set of
  places; on a strip already chosen it takes its lights out, as an
  exception where a wider chosen place still holds it ("Shed eave,
  except Shed eave east"). Shift and a click off the strips changes
  nothing. A plain click after a set chooses the strip alone, and one
  Escape lets go of the whole set. A set left with one place is that
  place: a click on it climbs and Escape widens, as for any place. The
  names over the stack do the same with Shift. Over a strip the pointer
  says what a click would do and outlines it, and follows Shift with
  the pointer still. From the keyboard, Enter on the walked strip is a
  click and Shift Enter a Shift click. A choice never moves the picture.
- **The stack** along the bottom: one column per place, under its zone,
  one row per look, newest on top, and the result row. A cell is lit,
  covered by a newer look (faded), hatched where the place is not wired
  yet, or half a cell for part of a place; a see-through look is a thin
  band; a thin line joins a bar across a place it skips. The key names
  only the marks shown, and every mark the stack draws: beside the left
  column (or while it is laid over) it keeps the title's one line, its
  marks whole for as many as fit and "N more" for the rest, which opens
  the whole key; no mark is left unnamed. Where "N more" has no room
  beside the Dimmers button (900 px at 130% text), the button says
  fewer words: "Dimmers · N%", then its level alone beside its dimmer
  icon, its whole words still its spoken name. The
  whole key closes when the screen or the chosen row changes. While a
  row is chosen the key keeps a place for each mark a first change can
  bring and for each it has drawn, so a mark that comes or goes
  (another hand's dimmer) moves nothing. One limit: where the key is on
  a row of its own under the title, a mark that was not there when the
  row was chosen and is not one a first change brings (Covered, Not
  wired, a gap, from another hand) adds its entry, and may add a line,
  which moves the rows under it. A place's name takes two lines, then is cut
  with "…"; a cut name can be focused, and shows its whole name above
  it on focus and under the pointer. The columns scroll sideways under
  the names, with "N more" at an edge that moves one zone along. Hovering a column
  lights that place on the house; hovering a strip on the house marks
  its column. Click a row to choose it: its settings open in the left
  column.
- **Trying on** is this screen's own: the cool frame and "Trying on ·
  this screen only" on the house, the look under its own heading in the
  stack, and "After you put it on" as the result row; the frame and the
  words are drawn over the house's box, which gives up only the room the
  stack's new row takes. The settings panel opens in the left column, in
  Looks' place: the look and its two choices as three labeled rows, What
  (Quiet blue), Where (Everything) and For how long (until I take it
  off), their controls lined up in one column and all one width (the owner: "The dropdowns
  should line up."; the phone keeps its sentence), the brightness strip, then every
  setting, scrolling together; a setting that opens a list opens it in
  the panel, with its own address. The look's own choices come first; its
  see-through and palette, and what every look has, are quieter (their
  names in the second text color). For a look on the house the last
  thing in the panel is a gray **Take off {look}**, apart from Put on: it
  acts on the house at once (it says so), is one step for Undo, and sends
  only the take-off, never what is tried on. At its foot: on a dark house the line
  saying it won't show and the raise, what Put on sends (every look
  waiting, by name and place, a change of a look that is on said as a
  change), then Discard and Put on, whose buttons are never cut. Put on
  sends everything waiting, so all of it is seen first: where the panel
  is too short for the whole list, Put on (its button, Enter, Ctrl Enter
  or the command bar's Enter) first asks "Put all of this on the house?"
  with the list, and only that question's Put on sends; where the list is
  longer than the question, its Put on waits until the list has been
  brought to its end. A time is
  chosen from the presets or typed ("45 min", "until 11 pm"), used with
  Enter or its button. An edit to
  a look that is on is tried on first and shows in its own row, marked in
  the cool color with its value waiting beside the house's, and no heading
  over it; what that means ("Changes here are tried on this screen first")
  is said once, in the panel's foot. Put on applies it without changing
  its order. **Put on the
  house** (Enter) and **Discard** (Escape) end the panel.
- **Travel, aimed on the house** (D6). The panel's Travels has the six
  ways as tiles (a tile chooses the house's travel of that kind), under them the
  travel's name (which opens the list of saved travels), and the
  handle for the way it travels, drawn on the house in the cool color:

  | The look travels | Its handle |
  |---|---|
  | Along the roofline | The path along its strips with an arrow on each piece long enough (34 px), the way the pattern moves, and each gap it crosses as a dashed bridge; a pin at its start, which, dragged, snaps to the nearest node. Arrow keys step it from node to node |
  | Across the property | An arrow on the ground under the house, as long as the lights reach along it, the wave fronts it makes, a turn handle at its head, marked with a turning arrow, and a label with its heading in degrees and its speed ("Heading 270° · 2 m/s"; the site names no north). Arrow keys turn it 5° (15° with Shift) |
  | Out from a point | A pin, with rings spreading from it; dragged, it snaps to a node within 14 px, else stays where it is let go at its own height. Arrow keys move it 0.5 m (2 m with Shift) the way they point on the screen |
  | Around the house | A pin at the middle, moved as a pin is, and a curved arrow round it, counter-clockwise from where its lap starts |
  | Along a drawn route | Its points, numbered in order (points at one place share one label that reads every step there; a closed route is drawn closed). A strip clicked on the house is added to its end, along itself from its nearer end; from the keyboard, Add a strip chooses one from a list, and Take the last strip off takes one back |
  | Each strip by itself | Nothing |

  A handle turned changes this screen's try-on, which follows it; the
  look then carries a travel of its own, and the panel says "Moved on
  this screen only" and offers **Save this travel**, which waits while a
  change of it is still on its way (and says so), names it and
  keeps it with the house's travels (`mappings.saved.yaml`). The look
  then travels along the saved travel, and every screen lists it, the
  phone included. A handle stays on its strips while the picture turns.
  A press on a handle is the handle's; a press beside it turns the
  picture; a press on the arrow, anywhere along its line or at its far
  end, is the handle's too.
- **The start mark of a path that points straight down** (or up): the
  one rule for every picture of a travel (the studio's handle, and the
  Workshop's Travel view and Travel paths). A path whose direction
  points more up or down than across has little or no length on the
  ground, so its arrow stands upright beside the house instead: from the
  height of the highest light to the lowest when it points down (the
  lowest to the highest when up), at the ground corner of the lights'
  bounds that is furthest right on the screen, 1 m out from the house.
  It moves to another corner as the picture turns past it. Its turn
  handle is a switch between Down and Up, drawn whole on the picture:
  at the arrow's head, or further back along the arrow where the head is
  too near the picture's edge, or, when the whole arrow is at the
  picture's side (a house drawn to the edge as it loads), just inside
  the edge beside it. While no part of the arrow is on the picture there
  is no switch. Thousands of lights tie for
  "nearest" on such a path; its label goes on the first of them in the
  house's order.
- **Keys**: Enter puts on what is waiting where it has no other job,
  and only while Put on can be pressed (not while a change is still
  reaching Glowstack: then the key does nothing, and you press again);
  Ctrl Enter from anywhere; Ctrl Z is Undo (in a text field it takes
  back typing); Escape closes the innermost thing; Space held on the
  house shows what is on now. "Hold to see what's on now" does the same
  with the pointer, and shows the Space key only where Space does that.
- **The command bar** in the top bar (Ctrl K from anywhere): type
  what you want, in any order (`porch white for 10 min`, `hearth glow
  on shed at 60%`, `take off cinder walk`, `dim house to 40%`, `undo`).
  While it is open its panel is where Looks was: "The bar reads" and the
  whole action, the names that fit the word the caret is in (Up and Down
  move, Tab writes one in), and one button that says what Enter does.
  A word that fits two names asks ("Which eave?") and the button waits
  for Tab, a click or another word; a missing look shows a gap ("Put …
  on Porch"); a word that fits nothing is a red line saying which. The
  look it reads is tried on as you type, on this screen only, beside
  anything else being tried on; a tie tries on the highlighted name.
  Enter puts it on as Put on does, everything waiting with it, once the
  house shows what the bar reads. Escape, or a click outside, closes the
  bar and takes away only its own look.
- **The house from the keyboard**: the arrow keys walk the strips,
  Enter chooses the strip's place, Escape widens it a rung at a time.
- **Working a row.** Click a place's or a zone's name to choose it; its
  column takes a band down to the result row, and Looks tries the next
  look on there. A row and a place can be chosen together. With its
  settings panel open (which choosing a row opens), the chosen row has no
  line of tools: its brightness is the panel's Brightness and its Take off
  the panel's. It grows one line, its values: "80% on the house", with the
  room of "· 50% waiting" held beside it, so a change waiting adds no line
  (one line at 100% text, two at 130%). Its menu button is at the end of
  its last line (its name a tip beside it, over the page), and its bar
  gets a handle at each end: drag one, or press Left and Right on it, to
  move that end a column, out over places or back in (an end never rests
  on a gap). Each change is tried on, the row marked, until Enter. Nothing
  a first change brings takes height, so from the choice on nothing moves
  under the hand, in the panel or on the bar: its bar is level with its
  last line, beside the menu button, and a place waiting is said by the
  bar and the panel's sentence. The row's amber line is the
  panel's while its panel is open: it leads the panel, with the way to
  Travels beside it, above the sentence. Where the window is too short for
  the row (the house at its smallest), the row's last line, its menu and
  its bar stay in view and its first lines go under the place names. The
  stack brings the chosen row into view when it is chosen and keeps it
  there while the rows settle around it; once the person scrolls the rows
  themselves (the wheel, the keys, a count pressed), the rows stay where
  they put them, and nothing that changes a row's size afterwards brings
  the chosen row back under the pointer. While
  the command bar is open over a chosen row, the panel steps aside and the
  row is as it is with the panel open. The menu (a
  right-click on the bar, the menu button, the menu key or Shift F10) is
  about the chosen place: "Take off here" (it says where the look stays
  and what shows there instead), "Take off on Shed" for a zone or a group
  it is partly on, "Put back here" on a gap, and "Take off". Taking off
  acts at once and is one step for Undo; Delete does the same, but only
  with the keyboard on that look's own chosen row. The stack is one Tab
  stop: the names, Left and Right along them, Down to the rows, Up and
  Down between rows, Enter chooses, Left and Right in the chosen row move
  the chosen place along its bar.
- **Dimmers** is a popover from the stack's "Dimmers" button: the whole
  house and each zone, acting on the house at once and leaving what is
  tried on alone; Enter or Escape closes it. **Why is it dark?** opens in
  the left column, from a chosen row's amber line ("Why?"), with the
  house outlining the strips it names. A step that is fine is one line
  there; its words are its tip, and show under it when it has the
  keyboard's focus (Tab reaches it).
- **Other hands.** A change by another screen, Home Assistant or the
  command line pulses its row and tags it for a minute ("Home Assistant ·
  just now"), and takes away no choice and nothing tried on. The top bar
  says who else is here ("2 screens · Home Assistant") and lists them.
- **Looks** has a menu on each look: Rename, Duplicate, Favorite, and
  Delete or Restore original, as Manage looks has on the phone. A look
  clicked while something is tried on is added to it ("Try another look
  with it"); nothing waiting is ever discarded by a click in Looks. A
  look tried on from Looks showing the shows is left, by Discard or
  Escape, back on Looks showing the shows, its chip in view. Where a
  try-on came from is the try-on's own, set by the press that began it
  and kept while it waits (a setting opened, a place chosen, another look
  added, a reload), never taken from the address; a place chosen
  meanwhile stays chosen. Put on goes to the house, as every Put on does.
  The browser's Back moves the address but does not end a try-on.
- A phone turned sideways keeps the phone; a window 900 px and wider
  that is not a phone gets the studio. A phone's screen the studio does
  not have yet (one light, the list of places, This device, a try-on's
  More settings) says so at a desk, with the way back to the studio.

### The show editor (the desk)

A show is a look that changes over time, so the editor is the studio
with time added (`/shows/{id}`, at a desk; on the phone, a desk job).

- **Nothing is sent by looking.** The editor shows the show as saved, or
  as this screen has changed it; the first change makes this screen's own
  copy, which nothing else sees until it is saved. "Throw away the
  changes" drops one show's copy (Undo brings it back). New show, in the
  studio's Looks, opens an empty show; a show's row there opens it.
- **The house twice,** from the street and from the back, in the cool
  frame: rehearsing is on this screen only. The transport sits on the
  picture: play, pause, step by act, the moment and its act, loop, speed.
- **The timeline:** acts along the top, the ruler and the playhead (drag
  it, or press on the ruler, to scrub), then a row for Everything and one
  for each zone. A cue sits in its place's row in its own light, with
  sloped ends for its fades and its name on a plate inside it, cut with
  "…" when the cue is short and shown whole on hover and focus. Drag a
  cue to move it; choose it, and drag its ends and its slopes. Drag a
  look from Looks onto a row to add a cue there; or choose a row in Looks
  and press a look to add it at the playhead.
- **The panel** shows the chosen cue (where, starts at, lasts, ends at,
  fades, one See-through, its brightness, its pattern's own settings, its
  layer; a show inside the show has Open, and says how much of it plays),
  the chosen act, or the show's own settings. Its foot is fixed, outside
  what scrolls, under the settings and under Looks alike: Save, which
  keeps every changed show inside the one you opened ("Save Kite fair and
  Low tide"; Ctrl S), then the one warm button, "Put the show on the
  house", which puts on the show you opened as saved and says which shows
  to save first. While that show is on the house the foot says so, from
  the house (another screen's Put on included): on which place, whether
  it is the version saved now or a different saved version (never which
  is older), and whether the pictures rehearse this screen's changes or
  the version saved now; "Take it off" takes it off there. Before the
  press the foot says what Put on goes on top of: the other looks, as a
  count whose names are a press or a tip away, and a different saved
  version of the same show first, since the new one goes on top of it
  and taking the new one off shows the older one again. Each thing is
  said once. Sentences give way before controls: Save, Put on and Take
  it off are whole at every size, the statement takes its short form
  beside anything else (and in the narrow window, at large text, and
  with Looks open), and a refusal's words take the place of the sentence
  about what Put on goes over.
- **Undo and Redo** are the editor's own keys, for the show you opened
  and the shows inside it, never another show's and never the house's:
  Ctrl Z, Ctrl Shift Z and Ctrl Y, which in a text field are the
  field's. There are no buttons (FX11). The top bar's line, where the
  house's says itself on other screens, says what a key did ("Undone in
  Night market: …" for a step of a show other than the one in view), or
  why it did nothing ("Nothing to undo in New show"), until the next
  edit.
- **A show inside a show** opens by a double-click, Enter, or Open. The
  row "The show around" above the ruler shows where it plays in the show
  around; Back out or Escape goes back. Undo is one list inside and out.
- **Keys:** Space plays and pauses; the arrows move what the keyboard is
  on (Shift by ten seconds, Alt by a tenth); Delete takes out the cue the
  keyboard is on; Ctrl Z is the editor's own undo, never the house's;
  Escape lets go, then backs out of a show inside a show. No key puts the
  show on the house.

### Adjust and Eyes up (the phone)

- **Adjust** is a look's own screen, opened by the arrow on its card on
  Tonight (or Adjust in the card's menu). Changes go to the house as
  they are made, and the warm line says so. Top to bottom: brightness,
  with the power supply's own sentence under it when it holds the look
  back; the look's main settings, at most three (a color as six swatches
  and the wheel); the six travels, a kind the house has no travel for
  disabled with one line naming it; then See-through, Stays on and More
  settings; Save as a look and Take off at the foot. The place under the
  name opens the list of places; choosing one moves the look at once.
  Everything changed on Adjust and on every screen it opened is one
  step on the session's list (the phone has no Undo, FX11).
- **Someone else changes the look** while Adjust is open: "Changed on
  {source}", with **Keep theirs** and **Put mine back**.
- **Try it on this screen first** (Adjust's menu) makes the look this
  screen's try-on, where changes stay on the phone until Put on.
- **Eyes up** ("Eyes up" beside Brightness, or the menu) turns the whole
  screen into a dimmer: drag up or down for brightness, left or right
  for the look's speed (for a look with no speed in meters a second, its
  main rate: right is always faster). Nothing needs aiming: a drag may
  begin anywhere. The arrows are buttons too, and the arrow keys step.
  The screen stays awake while it is open. **Done** goes back to Adjust.

### A place, and why it is dark (the phone)

- **Tap a strip** on the house: that strip is chosen and its screen opens.
  Tap it again and the choice widens, rung by rung, to Everything; the
  ladder under the house shows every rung, the current one filled.
  **Press and hold** for the same screen on that one light, with its
  details: strip and number, place, zone, controller and output, and
  whether its position was measured or estimated.
- **A place's screen** says what is showing there and what is underneath,
  each look that shows with **Take off here** (it stays everywhere else,
  and what was underneath shows); **Quick light** for 10 minutes, 1 hour
  or until taken off, then White or Dark; and **Choose a look for
  {place}**. A strip's screen has a "Light" number field, and, when the
  strip is dark, **Why is this dark?**.
- **A place's first screen** (FX1c, after the council on the phone's
  first screens). Above: the picture, its key, the ladder, the place's
  name, the looks on it, **Choose a look for {place}**, and then the
  place's line. The line is last, after Choose a look, because its words
  arrive with the claim: nothing whose place is promised stands under them,
  so their arrival moves nothing that is promised (a departure from the
  design, which says the line beside the name). Its cost: it does not make
  every claim row fixed-height, and it often puts the place's explanation
  and its Why below the first screen, behind the dock's fade; the action
  stays on the first screen, the explanation needs a scroll. Below, **the quick light is docked above the tab bar**: its
  times with the word "For" before them (no caption row), then White and
  Dark, pinned to the sheet's foot on the sheet's ground, with what scrolls
  behind it faded at its top edge. It is the same rectangle in every state
  of one text size, never in the scrolling flow, so nothing above it moves
  it. A departure from the design, which has the quick light in the flow
  under the looks; in the design's own picture (one short look, no Redo, no
  key) it sits where the design drew it. The times are "10 minutes",
  "1 hour" and "Until I take it off", whole, the last on a line of its own
  where they do not fit one. A quick light that did not take is said in the
  screen's dock for failures, which stands above this one without covering
  it, never in it.
  - **The looks on a place:** the newest two whole, each with Take off
    here; with three or more, the rest behind one row, "{n} more
    underneath", that opens in place and shows each with its own Take off
    here. A departure, while folded, from Take off here on every row: each
    is one press away. A look's row holds its words' line while its claim
    is checked, so it does not grow when the claim arrives. A look hidden
    whole under the looks above says the design's "Underneath, hidden for
    now."
  - **The key on a phone is one line:** on a place only the kinds of mark
    its own strips draw; on Tonight the house's, the commonest first. What
    does not fit is one 44 px control at the line's end that opens the whole
    key in a sheet, never in place. What the key shows depends on the house
    and the width, never on the picture's height. The desk, the show editor
    and the Workshop keep theirs.
  - **The picture takes what is left** between the top and the dock once
    the newest two looks (or Choose a look) are whole, between 72 and
    260 px; a control the dock's top edge would cut gives up that much more
    of the picture to be whole, where the floor allows. Where even the floor
    would leave the newest look's name or its Take off here (or, with
    nothing on, Choose a look) short of whole above everything pinned (the
    dock, and a failure's words while they show), the picture and its key
    line are not drawn at all, and the ladder, the name, the history row and
    the looks take the room: one decision from the content's own height, so
    it cannot swing (the orchestrator's, after review 2). Where even that
    does not fit, the part above the dock scrolls; the dock does not move.
    The fit runs when a sheet comes to rest, a look is put on or taken off,
    a row arrives, or the text size or the window changes. The house
    finishing its drawing and a claim arriving change no height. While a
    sheet is still sliding in, no fit is made, since every part is drawn
    off where it lies; the fit is made where the sheet rests.
- **Nothing moves under a held press** (every phone screen, the
  orchestrator's rule after review 2). While a pointer is down, nothing
  arrives that changes a height or covers what is under it, and the
  picture's fit does not run: a row coming or going (a look, the fold's
  row), a claim's words changing their line count, a failure
  surface appearing all wait. At the lift they arrive together, once the
  press has gone to the control it began on (its lift and the click after
  it). Values inside what is already drawn (a dimmer's number, a strip
  following the finger) and a pinned band that keeps its rectangle are not
  held. A long hold shows the house as it was at the press, structurally,
  until the lift. A press on a look another hand took off meanwhile still
  sends at the lift, and its answer ("That look isn't on any more.") is said
  where failures are.
  - **The promise.** In every state, at both widths and both text sizes:
    the times, White and Dark are whole above the tab bar, the dock's
    rectangle the same in every state of one text size, hit-tested at their
    centers. At 100% text: the newest look and its "Take off here" are
    whole above the dock, at 390 and 320 px wide; at 390 the second look is
    too. With nothing on, "Choose a look" is. At 130% text: the newest
    look's name and its "Take off here" are whole above the dock; the second
    look is reached by scrolling. Narrowed further (the orchestrator's, after
    review 2): on the crowded place (a long place name, a long look name
    newest) at 320x844 and at 390x664 with 130% text, even
    with no picture, the newest look's Take off here is on the first screen
    with its center uncovered and pressable, its name is begun there and
    read whole by scrolling, and with nothing on Choose a look is reached by
    scrolling; while a failure shows at 390x664 with 130% text the button
    may be under its words, and scrolling brings it out. At 390x844 with
    130% text and at 390x664 with 100%, the crowded place keeps the whole
    promise, the failure's words showing or not. Nothing is cut by the dock
    without the fade over it. No control is cut at its middle by the dock
    with the page at its top at 844 px tall; in a 664 px window (a phone's
    browser with its bars) a look's button can be.
    "Nothing is ever half under the tab bar" now reads "nothing promised is
    ever cut": a list that scrolls under a pinned band is always cut
    somewhere.
- **No Undo on a phone** (FX11, the owner's decision). No phone screen
  draws an Undo or Redo row, in any state: not Tonight, a place, Adjust,
  Eyes up, Manage looks or a card, and a phone-sized window has no keys
  for them either. Its room is given back to what is under it. A change
  is confirmed by what the screen shows; after a take-off on Tonight
  that leaves nothing on, the keyboard goes to the line that says the
  house is dark.
- **Tonight's first screen** (FX1c, after the same council). The key is
  one line with **Places** at its end, in a slot that is the same before
  the key's marks arrive and after; "On the house · N looks" and
  **Dimmers** share a line, the caption shortening to "N looks" where both
  do not fit; at 320 px wide **This phone** is its icon (its name still
  spoken), so "Tonight" is whole. The favorites are pinned above the tab
  bar on the page's ground, what scrolls behind them faded at their top
  edge. The line under the house gives one count: with one reason it says
  it ("45 strips aren't wired yet, so part of what's on stays dark.
  Why?"); with more than one, the one count of strips that cannot light
  ("47 strips can't light, so part of what's on stays dark. Why?"), the
  reasons being in the key's marks above it and, each counted, in the path
  "Why?" opens.
  - **The promise.** At 390 px wide with 100% text, the newest two cards
    are whole 8 px or more above the favorites, and the favorites are whole
    above the tab bar. At 130% text, at
    both widths, the newest card's name and its top row of controls are
    whole above the favorites, and its brightness strip is too at 390 px;
    the second card is reached by scrolling. At 320 px the newest card's
    strip may be under the favorites, whole or not at all. No control is
    cut at its middle by the favorites with the page at its top, and
    nothing is behind them without their fade. In a 664 px window (a phone's
    browser with its bars) at 390 px, the newest card's name, its top row
    and the favorites are whole above the tab bar; the newest card's lower
    words and its strip may run under the favorites' fade, and the second
    card is reached by scrolling.
- **Eyes up** has no Undo row (FX11). Every change made there is still
  gated: while one is on its way nothing is sent after it, and a refusal
  or an answer that cannot be confirmed is said where failures are. Done
  is whole inside the window at 130% text.
- **The list of places** is the house in words: from Tonight a row opens
  that place; from a card's "Change where it is" a row moves the look on
  the house at once, under the warm line.
- **Why is it dark?** is the light path's six steps, a warm line flowing
  down to the step that blocks it. That step carries its one fix (raising
  the dimmer) and what else it lights; steps below it are still checked.
  After the fix the path turns warm with no reload. Nothing here is a
  power command.

### Loading

A screen loads as its own shapes in gray: cards, tiles, rows and the
outline of a house, at their real sizes. Never a blank page, never a
spinner. The desktop's shell and its heavier pages (the show editor, the
Workshop's pages) load only when they are used, and show their own
shape while they do.

### The controls

Every screen is built from one set of controls (`ui/src/kit/`), shown at
`/kit` in every state: resting, pointer over it, pressed, keyboard focus,
disabled with its reason, and loading or error. Each kind of setting has
one control, used wherever that kind appears.

- **Buttons** are pills. One warm button per screen makes real light
  (**Put on the house**); the others are gray, quiet (an outline), cool
  (this screen only) or amber (it needs you). Buttons on one line take
  their widths from their words.
- **Chosen** is a fill with a check: a chip, a segment, a rung of the
  place ladder, a travel tile, a row you choose, a swatch (a check on a
  dark disc and a ring inside its edge). **Focus** is the warm ring 3 px
  out from the control, and both can show at once. **Where I am** (the
  current tab, the selected row) is neither: a firmer surface and a
  hairline.
- **Disabled** keeps the control's shape on a quieter surface, with a line
  under it saying why. Where a group shares one line (a row of chips, a
  setting with a field and a button), that line describes every control
  in it to a screen reader. A tab is never disabled.
- **Sliders** (a setting, speed, a brightness strip) move with a sideways
  drag or a tap on the row. A finger moving up or down scrolls the screen
  and leaves the slider alone: the phone decides which a touch is, once,
  and the slider never moves during a scroll. The arrow keys step, Page Up and Down take
  bigger steps, and Home and End go to the ends. Speed has a zero mark
  and its ends say real directions. Each is spoken in words, as a
  person would say it: "80 percent", "0.6 meters a second, toward the
  shed", "3 meters, 10 feet, 180 lights". Keyboard focus rings the whole
  slider, its track and its thumb together.
- **The brightness strip** is a strip of lights lit to the level in the
  look's own colors, with the sun and the number. A dimmer's strip is warm
  white. On Adjust the word, the sun and the number are on one line and
  the strip takes the whole width under them. An amber bolt says the power
  supply is holding the lights back.
- **A number that can be typed** (a band's width, a length in one of its
  three units) opens a field in its place, with **Apply** and **Cancel**.
  While the connection is lost, Apply waits with the reason under it, and
  nothing typed is applied later.
  Escape cancels it. Either way the keyboard goes back where it was.
  A stepper's least and most each say why when reached. A stepper's
  button steps on a tap, or repeats while a finger rests on it; once it
  repeats, that finger cannot scroll the screen, and a finger that starts
  scrolling on it steps nothing. No scroll that begins on any control
  changes a value. A press that began while a control was disabled does
  nothing, even if the connection comes back before the finger lifts:
  press again.
  A press does what the control showed when it went down (a switch pressed
  at Off turns on), and a held key or stepper steps from what is shown at
  each step. A list another screen changes while you are in the middle of
  changing it is drawn again as it now is, and what you were doing ends
  there (a Remove held while another screen reorders the bands removes
  nothing when you let go): press again. A redraw the app set aside changes
  nothing about a press. A key held on one control does nothing once
  the keyboard moves to another, or away and back: let it go and press
  again; a key held in a text field repeats as it always does. A control
  waiting for what it asked (a switch whose note is not yet kept) says it
  is waiting, to the eye and to a screen reader, and a press on it does
  nothing until the answer comes.
- **Words that are not controls:** tags ("Changed here", "On the house",
  "Trying on", "Needs you"); the line at the top of a screen that says
  where its changes go (warm: "Changes show on the house as you make
  them"; cool: "Trying on · this screen only"); and notices (the red
  line, the amber power note, the practice bar).
- **Motion.** A card someone else changed pulses once; a card taken off
  folds away. A sheet slides up. Under reduced motion none of these move:
  the card simply changes or goes.

### Every kind of setting

A look's settings are drawn from its pattern's schema (the site
document's `patterns[].settings` and `common_settings`): one control per
kind, in one column, the look's own settings under its name, a part's
under the part's name ("Gradient", "Act 1 · Dusk"), and the ones every
look has under "Every look". The setting names are the design's words
(`ui/src/kit/labels.ts`: "Fades in over", "Sparkles", "White LED"),
else the setting's own name made readable.

| Kind | Control |
|---|---|
| `color` | A row with the color's dot and name, opening **Color** |
| `colors`, a `list` of `{color, width}` | A row with the colors' strip, opening **Bands** (a list of colors is the same screen with no widths) |
| any other `list` | A row opening the list's parts, each with its own settings, with Remove and "Add one more" |
| `palette` | A row with the palette's strip and name, opening the palette list |
| `mapping` | "Travel": a row opening the site's travels |
| `blend` and `opacity` | One row, **See-through**, opening the See-through list (a part of a pattern has its own) |
| `brightness` | The brightness strip |
| `length` | A slider and all three units |
| `speed` | The signed slider, "Backward", "Stopped", "Forward" |
| `duration`, `rate`, `density`, `fraction`, `number`, `int` | A slider with the unit in words ("2 seconds", "6 per meter, each second", "15%") |
| `angle` | The dial, with what 0° points at |
| `bool` | A switch with the word beside it |
| `enum` | Segments up to four; more than four is a row opening the list |
| `seed` | The number and Shuffle |

A row that opens a list, a color or the bands opens it as a screen of its
own (`look/{id}/setting?name=…`), titled with the setting's name and
closed with the down arrow, so a list never scrolls inside a screen that
scrolls. A value this screen cannot read is said as it is, with "Use the
look's own", which removes the look's own value.

- **Color** is the color in words with its W, the swatches (Red, Orange,
  Yellow, Green, Blue, Purple, Warm white), the wheel, and **Warm white**,
  an amount of the white LED, as its own strip. The wheel is made of dots:
  around is the hue, from red at the top going clockwise; toward the
  middle is paler; it has no brightness. It is one stop for the keyboard:
  left and right go around, up goes out and down goes in. On a phone a tap
  picks the color under it and a finger that starts sideways drags it; a
  finger that starts up or down scrolls the screen and changes nothing.
  The dial and the band handles take a touch the same way. Choosing a
  swatch keeps the warm white; Warm white is the white LED alone. 0% warm
  white leaves the white LED to the look's White LED setting.
- **Naming a color.** A color matching a swatch's red, green and blue is
  called by the swatch ("Red"). Otherwise: no light is "Dark"; equal
  red, green and blue is "White" ("Gray" when dim); else the hue's name
  (red, orange, amber, yellow, lime, green, teal, cyan, sky blue, blue,
  purple, magenta, pink), then how strong it is: 80% and over is the name
  alone, 45% to 80% is "Orange, a little pale", 12% to 45% "Pale orange",
  under 12% "White"; a color under 35% of full value is "Dark …". The
  white LED is said after: "Red + 10% warm white"; the white LED alone is
  "Warm white", or "60% warm white". The wheel is spoken by the same name.
- **Bands.** One repeat as a strip, its length in all three units, pinned
  while the rows scroll. Only the chosen band has its two handles; a
  handle moves the edge between two bands (one grows, its neighbor
  shrinks, never below one light), and is a slider for the keyboard. The
  rows below do everything by pressing: the stepper (this band only, so
  the repeat changes), Change color, Move left and Move right (they wrap),
  Remove (not the last band) and "Add a band" (after the open one, like
  it; else after the last, 6 lights, in its color; 12 is the most).
- **The palette list** puts favorites first, the chosen one filled. The
  star beside each row is this device's.
- **The dial** turns to a finger on it; the arrows step one degree;
  tapping the number types it.
- **See-through** is the five rows (Off, Mixes with it, Adds its light,
  Keeps the brighter, Tints it) and, for all but Off, the slider "This
  look", 5% to 100%. Off writes `replace` at full strength; Mixes with it
  from Off sets 50%; the other three keep 100%; changing among the four
  keeps the amount. The row chosen is the person's while the list is open.
- **More settings** edits a look that is on: changes go to the house as
  they are made, and the whole visit, the screens it opens included, is
  one step for Undo. A control shows what the house has, except while the
  person is moving it: when they let go, or the move is cancelled or
  refused, it shows the house again, and a change made elsewhere shows as
  it comes. A slider's range stays put while it is dragged. A
  setting that decides when random things happen (a sparkle's fade, how
  often a firework bursts) goes to the house when the finger lifts. A
  length in lights is in the look's own lights, as the renderer counts
  them.

### Lost connection

When the screen cannot reach Glowstack, a bar in the red line style says
**"Reconnecting to Glowstack…** This is how the house looked at 9:38 pm.
Nothing can be changed from this phone until it is back." ("this
screen" at a desk). It stays at the top of the window as the screen
scrolls, and an open sheet says it at its own top. The screen takes the stale
treatment: its text steps down one level, since it shows the last known
state. Every control that would change the lights is disabled, never
queued, so a change is never sent late; tabs, links and Back stay live.
A server that stops answering counts as gone after 5 seconds. It tries
again 1, 2, 4, 8 and then every 10 seconds, and at once when the
page is shown again or the network comes back.

### Keyboard, screen readers, small screens

- The screen is the page's `main`; the phone's tab bar is a `nav` named
  "Tabs" and comes after the screen, so the screen is reached first. At a
  desk the first Tab stop is **Skip to the screen**, then the top bar (the
  page's banner), then the screen.
- Each screen has one level-one heading, its name. Moving to another
  screen puts the keyboard on that heading, so a screen reader says where
  you are, and the page's title changes with it. Opening a sheet puts the
  keyboard on the sheet's title, and closing it puts it back where it
  was. Going back returns to where that screen was scrolled.
- Keyboard focus is the warm ring, 3 px out, on every control; a heading
  that takes focus draws none, since it is not a control.
- Nothing scrolls sideways from 320 px up, at 100% or 130% text; headings
  wrap. On an iPhone the screen keeps clear of the notch, and the tab bar
  and task screens end above the home indicator.
- Under reduced motion sheets appear without sliding and the reconnecting
  mark is still.
- Every screen is measured as drawn, on every change to the code, as it
  first loads: at 390, 768, 1024 and 1440 px wide, at 100% and 130%
  text, with and without reduced motion; on both sides of each width
  where the layout changes (899 and 900, 1279 and 1280), at 320 and at
  1920; and loaded under 130% and reduced motion from the start. What
  that measuring guarantees (no sideways scroll, no clipped, covered,
  faded, filtered, shrunk or tiny text, 4.5 to 1 against what is painted
  under the words, controls of 44 and 24 px with names and rings, nothing
  moving under reduced motion but the light) is listed sentence by
  sentence, each with the test that proves it, in `docs/architecture.md`,
  F4c.2; what it does not see, which a reviewer looks at by hand, is
  F4c.6.

## Controller health API

`GET /api/v1/status` includes a stable `health.controllers` map keyed by
controller id. Every configured controller appears, including with
`--output=none`. `GET /api/v1/controllers` has the same top-level `health`
wrapper and the same per-controller object under each entry's `health`:

```json
{"health":{"controllers":{"shed":{"reachable":null,"last_seen":null,"send_errors":0,"last_error":"","sending":false,"reboots":0,"frames":0,"packets":0,"bytes":0,"coalesced":0}}}}
```

- `sending`: selected by `--output`, regardless of current reachability.
  False with output disabled or for an unselected controller.
- `reachable`: the latest read-only `/json/info` check's result; `null`
  until checked, including when output is disabled. Successful UDP sends
  alone do not establish reachability. Selected controllers are checked
  immediately and then every minute by default.
- `last_seen`: last successful `/json/info` check, as an RFC3339 timestamp,
  or `null` if none. A failed check preserves the last successful time.
- `send_errors`: DDP address lookup and write failures. `last_error` is the
  current health-check error, otherwise the latest send error, or `""`.
  Send errors remain recorded after later successful sends.
- `reboots`: observed decreases in the controller's reported uptime.
  `frames`, `packets`, and `bytes` count DDP traffic (bytes excludes packet
  headers); `coalesced` counts queued frames superseded by newer frames.
  All of these counters are present even when zero. There is no measured
  per-controller FPS counter.
- Optional details: `checked` (last HTTP check, successful or failed),
  `version`, `uptime_s`, `led_count`, `mismatches` (setting warnings),
  `error` (current HTTP check error), `last_send_error` and
  `last_send_error_at`. Timestamps use RFC3339. Empty or zero optional
  details are omitted.

Health history lasts for the monitor's lifetime and resets when its endpoint
changes. DDP counters last for the sender's lifetime; a reload that rebuilds
the selected targets resets them. Disabling output does not poll controllers.

### Health in the interface

The new UI's `health` topic (slice E5) reads the same checks and counters,
plus the frame loop and the power stage, and asks nothing more of any
controller. Each controller the config has (the `unassigned-…` stand-ins
are one line for their strips, never a controller) is in one of four
states:

| State | When |
|---|---|
| lighting | it answers, and Glowstack sends at least one light of it lit, after the dimmers and the power limit |
| idle | it answers, and nothing Glowstack sends it is lit, or what is lit is not known yet |
| powered off | it does not answer, and no strip of it is recorded as working, or it is marked as expected to be off |
| not answering | it does not answer, and it has a working strip |

A controller not yet checked, or not checked because `--output` leaves it
out, reads by what Glowstack sends it, with `answers: null`. Rebooted, not
sent to and "expected to be off" while answering are notes on a state.

Not answering is never dark. A board whose checks fail may still be
showing frames, holding its last one or running its own fallback, so its
lights' state is unknown, and its last figures from when it answered are
kept with their time. The "expected to be off" mark
(`controller.mark_off`, kept in `places.yaml` as `expected_off`) is
a note someone made: it switches nothing, sends nothing, and is offered
only where it changes the answer (a controller that is not answering, or
one that carries it).

What is lit is read as a strip's card reads its lights: from the samples
of the house as it is now, over the same two seconds, so a controller and
its strips' cards never say two things. It is not known (and the screens
say so) before the first sample after a change, and when sampling has
stopped: "Answering; what it is sent hasn't been measured lately", in
those words on the controller's line, the Controllers tile and the key,
and an open strip card is asked again and says it hasn't been measured
lately rather than what it said before.

Needs-you cards are a controller with a working strip that stopped
answering, a supply holding its lights back, lights calibration recorded
as out, a controller whose slow sends over about the last hour are more
than 2% of the frames sent to it, and a controller whose settings are not
what Glowstack needs. With nothing wrong there are none.

Frames says what its counters measure and no more. A controller's *slow
send* is a frame that took Glowstack longer to send than that
controller's frame time (the gap its `max_fps` asks for, or with no cap
the time between the frames it is given). Only the sending is timed: a
frame waiting to be sent, a frame drawn late, or a controller slow to show
what it gets is not counted, so none does not mean the lights never
stuttered, and the help under each row says that. The house's own figure
is how many times its drawing ran over its frame time (a long overrun is
once), never a total of the controllers'. Every hour's figure is over the
same window, the last 60 whole minutes and the minute under way. A count
says its share of what it is part of, and a verdict only where a rule
makes one: the slow-sends card is the only one. Its 2% (judged once 200
frames are sent) is a provisional budget: on a healthy system the sender
counts none. It is the hour's history, not a reading of now, and the card
says it clears as that hour passes.

The Workshop's screens (slices W1, W4) draw this topic and say no more
than it does. A controller that stopped answering leads its open row with
when it last answered, gives its power and frames "then", names "Strips it
feeds" and says "Light state unknown": no screen says its lights are dark.
A needs-you card opens the detail it belongs to with its row open. The
"Expected to be off" switch's own line says it switches nothing.

### The Wiring view

The Wiring view (slices W2a, W2b) answers which controller and output
feed a strip, and where the controllers are. The house is drawn in view
mode: no frame is drawn or asked for, and each strip takes its
controller's color (a strip no controller feeds stays a dashed hairline).
Each controller has a number, its place among the config's controllers,
written on its badge, its row, its card and the key, so color never tells
controllers apart alone; the ten colors are at least 8 apart in OKLab ×100
in normal, protan, deutan and tritan vision. Choosing a controller steps
the others' strips down and draws a dotted line from it to where each of
its strips' data comes in. A strip's card says what feeds it, its output,
the controller's own light numbers (from 0) and where its data comes in
in the strip's own numbers (from 1). Nothing in a view changes the lights.

### The other views and Travel paths

Travel shows how a path flows: each strip the path reaches colored by its
distance along it, darker to lighter, with an arrow on each straight part
that rises, the pin where it starts, and the distances at its start, end
and joins; the panel lays the path out straight. Stretch shows where a
pattern is stretched or squeezed, by color and by how far apart its
marks are. Measured marks every corner, filled where it was measured.
Places colors each strip by its zone, each zone with a mark of its own
shape, and names each place once. Power colors each strip by the current
its output draws, against one top that real figures can reach, and says
the figures are worked out from what each light shows. Every figure is
the engine's; the views draw them. On the phone each view is a list,
rows inside rows, and switching views keeps the picture's camera. Every
view frames the whole installation's lights: the same two cameras, from
the front and from the back, closer, with every placed light in the card
and none cut. It does not frame each view's own subject: a path that is
a small part of the installation stays small, and the camera does not
move when a view or a path is chosen, so the views read against each
other. The switch between the street side and the back yard sits at the
end of the view's title row, never over the picture (under the title,
at the row's end, where a narrow phone or large text leaves no room), the
key says the desktop's marks in fewer words, and the list's
heading and first row are on the first screen. A strip is found two
ways: tapped on the house, or by its name in "Find a strip" above the
list, which finds any part of a name ("rail" finds "Porch rail west";
strips that share a name by their numbers, "Hoop 2"). Choosing one does
what a tap on the house does: the rows above it open, its own row opens,
and the list scrolls to it. The field is one Tab stop; the arrows reach
its matches and Enter takes the first.

At a desk every Workshop page has the same side column, its pages and,
on Views, the strip's card under them, and it stays where it is while
the page scrolls. A card taller than the room it has scrolls its lines,
with "Calibrate it" in its foot, always in view.

Travel paths lists the saved paths in the owner's order. Dragging a
path's handle changes that screen only until Save or Discard; when a look
uses the path Save asks first and names every look, and when one is on
the house it says so: that save changes how its light moves at once.
What the page says of a path that is not saved comes from what the
server says now, never from what the screen remembers: "You deleted
Yard drift on this screen." is said exactly while this screen's Undo is
that deletion, with "Ctrl Z brings it back."; while
this screen's delete is still unanswered, only that it asked; otherwise
only "No saved path is at this address." Nothing says another screen
deleted it, which no screen can know. After this screen's delete is
answered, the page goes to the path beside it (or the empty list when it
was the only one) only if it is still at that path's address, and the
line over that panel stays while the Undo is the deletion. A refused
delete is said on the page.

### Places and Schedule

Places (slice W6a) is where the owner names the places, orders them (the
order of the studio's columns, the list of places and the views) and makes
groups, at a desk: a tree beside the house drawn in each zone's color.
Which strips make a place, and its zone, are set in the config files; the
page says so and has no control for it. Every change is one step for Undo
and shows on every screen at once; none changes the lights.

Schedule (slice W7) draws one day, noon to noon, with sunset: each timed
look a bar in its own light, and a last row of what the home-automation
system did that day, read from the record. A timed look is added, changed,
switched off or removed in the panel; nothing there changes what is on
now, and a timed look that starts by itself reaches the house at its time
through the same path a person's press takes. With no location the page
offers to set where the house is. On the phone both are listed in the
Workshop as done at a desk.

## Runtime components

```text
config loader ─► layout solver ─► pixel table + mapping arrays
                                         │
API (native HTTP, CLI) ─┐                ▼
WLED-compat devices ────┼─► stack ─► renderer ─► output stage ─► DDP senders
live map (websocket) ◄──┘     │      (per frame,   (bri, power,    (one per
                              ▼       shared clock)  white, dither)  controller)
                         state.json
```

- **Clock.** One monotonic frame clock. Frame time is shared by every layer
  and controller. The frame rate is configurable and capped by the slowest
  controller.
- **Hot reload.** Palettes, presets and mappings reload without a restart
  (`POST /api/v1/reload`, `glowstack ctl reload` or SIGHUP). Layout and
  controller changes rebuild the pixel table, the output stage, the DDP
  senders and the live map. Layers whose target no longer exists are
  dropped with a warning.
- **Observability.** Frame time, per-controller send errors, controller
  reboots and power-limit activity. Logs explain config errors in house
  terms, for example "run `fence` overlaps run `wall` at shed:600–605".

## Decisions made here

- Units are meters internally. `px` is one pitch of the run in question.
- Effects read mapping coordinates, never indices (except the `index`
  mapping).
- Direction is an effect parameter. Sync points, nodes and edges are layout.
- Layouts can start from the drawing: anchors are estimated from the plan
  and pixel counts, marked `estimated`, and refined in calibration mode.
- Positions are 3-D, meters, Z up. A scene model (`.glb`) is the preferred
  source of run shapes and the live map's background; floor plans remain
  for sites without one. The model supplies shape only; `layout.yaml` keeps
  controllers and LEDs.
- Config never stores controller indices. Runs name WLED outputs, and
  everything else counts from a run's or an output's first LED, so a
  repair that changes one output's count is a one-line edit. Measurements
  remember the run length they were taken at and warn when it changes.
- Stretching and compression are part of the flow solver from the start.
  `u` is measured along a reference path, and parallel paths between pinned
  nodes conform. Each pixel also keeps its physical size, so density-type
  quantities stay physical.
  Flows are named mappings in site config that layers choose between.
- Randomness is hashed, so it's deterministic and the preview matches.
- The physical parameter value is canonical. WLED sliders are views of it.
- Glowstack owns brightness, gamma and the white channel.
- Storage is plain text files: hand-edited YAML config (read-only, in git)
  plus a writable data folder for anchors, saved presets and state. No
  database.
- Black is an ordinary color. "Off" means removing the layer.
- Power limits are per output (and optional controller totals). Glowstack
  scales a whole limit group by the lowest required factor, global by
  default.
- Boot behavior and default mappings (zone, with segment override) are
  configurable.
- Composites may nest, with cycles rejected at load.
- A show is an effect: a timeline of cues on the layer's age, each cue
  with its own effect, mapping and target. Cue mappings and areas are
  solved with the layer's geometry, never per frame.

## Open questions

- When a layer covers part of a larger layer's area, should turning it off in
  HA ever remove the larger layer? Currently it never does.
- `led_ma` figures for the strips need measuring or a datasheet value.

### Output input markers with WLED reversal

Set `reversed: true` on a controller output when its WLED bus has reversal
enabled. The Outputs map then marks the highest index as the physical wire
input, instead of the lowest. This is descriptive metadata only: it does
not reverse DDP bytes, change pixel ranges, or change calibrated run geometry.
Run-level `reverse` still describes how the path follows software indices.

### Shared-node physical occurrences

The map includes each run's physical location for a shared logical node.
With nodes shown, separated occurrences have matching sync diamonds and a
pink dotted connector. Labels include run names when a node is shared;
coincident positions are merged to avoid duplicate markers. Calibration
highlights the occurrence belonging to the selected run. These positions
are display metadata and do not alter the flow graph or measured indices.

### Operating-run display filter

Setup offers Operating only / All runs, defaulting to Operating only and
remembering the choice per browser. It filters pixels, picking, selection
outlines, node labels, anchors and sync connectors without changing output or
calibration. The model's optional run `status` describes strip condition:
`working` is operating; other recorded conditions are hidden by the default.
Missing status defaults to working for older models and 2-D plans. Controller
reachability is unrelated, so powered-off but working runs remain visible.

### Spatial field

`spatial-field` is a reusable 3-D primitive with seven modes: `trace`
(expanding sphere with a dim architectural wake), `tide` (concentric waves),
`aurora` (folding curtains), `orbit` (opposing curved spokes), `weave`
(orthogonal packets), `nova` (single expanding shell), and `ember` (spatially
hashed scintillation). Native shows own all scheduling, targets, mappings,
fades and looping; this effect has no timeline of its own.

Parameters: `mode`, `color`, `accent` (explicit RGBW), `level` (linear scale),
`speed` (m/s), `scale`, `width` (meters), `phase` (radians), and `origin_x`,
`origin_y`, `origin_z` (meters). Motion uses layer age; inside a show it uses
cue age. Scale and width are clamped above zero. The same position and age
produce the same color regardless of pixel ID, seed, or target subset.
Missing positions produce black. Use `mapping: plan` for complete coverage.
It reads physical positions, not flow/reverse/offset coordinates.

Aurora uses speed for drift plus slow internal deformation. Ember has fixed
temporal variation. Orbit uses speed/scale for angular speed and retains a
spiral shape; for a straight sweep, use `chase` with an `angular` mapping.
Nova is a single authored wave; use `burst` for seeded repeated fireworks.

Example native cue:

```yaml
- name: curtain
  effect: spatial-field
  mapping: plan
  at: 10 s
  for: 20 s
  fade_in: 3 s
  fade_out: 4 s
  params: { mode: aurora, color: "#5020ff", accent: "#00efbb", scale: 5 m }
```
