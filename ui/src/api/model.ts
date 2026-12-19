// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The view model the screens read, derived in the client from the wire
// types (types.gen.ts) by adapt.ts.

export interface ServerInfo {
  version: string;
  boot: string;
  gen: number;
  practice: boolean;
  started: string;
  zone: string;
}

export interface ErrorReply {
  error: ErrorDetail;
}

export interface Site {
  gen: number;
  lights: number;
  everything: string;
  places: Place[] | null;
  groups: Group[] | null;
  new_group_after: string;
  columns: Column[] | null;
  zones: Zone[] | null;
  strips: Strip[] | null;
  controllers: Controller[] | null;
  travels: Travel[] | null;
  default_travel: string;
  patterns: Pattern[] | null;
  common_settings: Setting[] | null;
  palettes: Palette[] | null;
  cameras: Camera[] | null;
  nodes: SiteNode[] | null;
  scene: Scene;
  geometry_version: string;
}

export interface SessionRequest {
  device: string;
  name: string;
  resume?: string;
  rename?: boolean;
}

export interface SessionReply {
  session: string;
  screen: string;
  boot: string;
  resumed: boolean;
}

export interface StateMessage {
  type: 'state';
  v: number;
  gen: number;
  epoch: number;
  first?: boolean;
  session?: string;
  screen?: string;
  seq?: number;
  topics: Topics;
  changes: Change[] | null;
  touched: Touch[] | null;
  gap?: boolean;
}

export interface WorkshopTopics {
  health?: Health;
  calibration?: CalibrationTopic;
  schedule?: ScheduleTopic;
  shows?: ShowsTopic;
}

export interface WatchingMessage {
  type: 'watching';
  gen: number;
  topics: string[] | null;
  fps: number;
  show: 'mine' | 'house' | 'rehearsal';
  of?: string;
  count: number;
  ranges: [number, number][] | null;
  unknown: string[] | null;
}

export interface PingMessage {
  type: 'ping';
  n: number;
}

export interface PongMessage {
  type: 'pong';
  n: number;
  at: number;
  wall: number;
}

export interface CommandReply {
  v: number;
  /** The REST answer's body, as it came. */
  data?: unknown;
  wrote?: Wrote;
  text: string;
  ids: string[] | null;
  skipped?: boolean;
  undo: string | null;
  undo_step: string | null;
  redo?: string;
  redo_step?: string;
  undo_label?: string;
  undo_full?: string;
  redo_label?: string;
  redo_full?: string;
  raised?: RaisedDimmer[];
  also?: LookRef[];
  item?: string;
  look?: string;
  kept?: LookRef[];
  dropped?: boolean;
}

export interface DimmerSet {
  zone: string;
  level: number;
}

export interface LookChange {
  look: string;
  settings?: Record<string, unknown>;
  place?: PlaceSet;
  add?: string;
  lifetime?: LifetimeSet;
}

export interface LookTakeOff {
  look: string;
  place?: string;
}

export interface QuickLight {
  place: string;
  color: 'white' | 'dark';
  for?: string;
}

export interface Undo {
  step: string;
}

export interface Redo {
  step: string;
}

export interface DimmerRaise {
  look?: string;
  tryon?: boolean;
  version?: string;
  expect?: string;
}

export interface LooksDescribe {
  look: string;
  line?: string;
  tags?: string[];
  main?: string[];
}

export interface Why {
  gen: number;
  version: string;
  kind: 'look' | 'strip' | 'place' | 'light';
  id: string;
  name: string;
  shows: 'all' | 'part' | 'none' | 'unknown';
  says: string;
  looks: WhyLook[] | null;
  lights: number;
  lit: number;
  unknown: number;
  first: number;
  steps: WhyStep[] | null;
  dark_strips: string[] | null;
  unknown_strips: string[] | null;
}

export interface PlaceRename {
  place: string;
  name: string;
  expect?: string;
}

export interface PlaceAlso {
  place: string;
  also: string[] | null;
  expect?: string[];
}

export interface PlaceMove {
  place: string;
  before: string;
  expect?: string[];
}

export interface PlaceGroupSet {
  place?: string;
  name: string;
  places: string[] | null;
  expect?: ShownGroup;
}

export interface PlaceUngroup {
  place: string;
  expect?: ShownGroup;
}

export interface ControllerMarkOff {
  controller: string;
  off: boolean;
}

export interface TravelSave {
  travel?: string;
  name?: string;
  def: Record<string, unknown> | null;
  version?: string;
  item?: string;
  expect?: string;
  ends?: string;
}

export interface TravelRename {
  travel: string;
  name: string;
}

export interface TravelID {
  travel: string;
  version?: string;
  ends?: string;
}

export interface TravelDuplicate {
  travel: string;
  name?: string;
}

export interface TravelMove {
  travel: string;
  before: string;
}

export interface PathView {
  gen: number;
  travel: string;
  kind: 'flow' | 'axis' | 'radial' | 'route' | 'angular';
  laps: boolean;
  lap: number;
  from: number;
  to: number;
  levels: string;
  steps: string;
  strips: PathStrip[] | null;
  unreached: number[] | null;
  pieces: PathPiece[] | null;
  start: Point | null;
  lap_line?: Point[];
  direction?: Point;
  near: TravelLight | null;
  far: TravelLight | null;
  end?: TravelLight;
  gaps: TravelGap[] | null;
  joins: PathJoin[] | null;
  meters: number[];
  length: number;
  even: boolean;
}

export interface TravelDraft {
  travel: string;
  def: Record<string, unknown> | null;
  version?: string;
}

export interface TravelDiscard {
  travel: string;
}

export interface TryOnLookSet {
  look?: string;
  pattern?: string;
  edit?: string;
  place?: PlaceSet;
  settings?: Record<string, unknown>;
  lifetime?: LifetimeSet;
}

export interface TryOnChange {
  item?: string;
  edit?: string;
  look?: string;
  pattern?: string;
  settings?: Record<string, unknown>;
  place?: PlaceSet;
  add?: string;
  lifetime?: LifetimeSet;
}

export interface TryOnItem {
  item: string;
}

export interface TryOnPutOn {
  only?: boolean;
  expect?: string;
}

export interface LooksSave {
  item?: string;
  look?: string;
  replace?: string;
  name?: string;
  expect?: string;
}

export interface LooksRename {
  look: string;
  name: string;
}

export interface LooksDuplicate {
  look: string;
  name?: string;
}

export interface LookID {
  look: string;
}

export interface LooksFavorite {
  look: string;
  favorite: boolean;
}

export interface ScheduleSave {
  timed?: string;
  expect?: string;
  draft: TimedLookDraft;
  on?: boolean;
}

export interface ScheduleSwitch {
  timed: string;
  on: boolean;
  expect?: string;
}

export interface ScheduleRemove {
  timed: string;
  expect?: string;
}

export interface ScheduleLocate {
  location: SiteLocation | null;
  expect?: ShownLocation;
}

export interface ScheduleCheck {
  timed?: string;
  draft: TimedLookDraft;
}

export interface ScheduleCheckReply {
  problems: string[] | null;
  first: TimedRun | null;
  skips: TimedSkip[] | null;
}

export interface ScheduleNight {
  date: string;
  from: string;
  to: string;
  sunset: string | null;
  runs: TimedRun[] | null;
  notes?: Record<string, { status?: 'switched_off' | 'waiting'; why?: string }>;
  automation: AutomationChange[] | null;
}

export interface Light {
  gen: number;
  pixel: number;
  strip: number;
  strip_id: string;
  number: number;
  of: number;
  place: string;
  zone: string;
  controller: string;
  output: number;
  index: number;
  output_light: number;
  position: 'measured' | 'estimated' | 'none';
  dead: boolean;
}

export interface WatchMessage {
  type: 'watch';
  topics: string[] | null;
  frames: FrameWatch | null;
}

export interface AckMessage {
  type: 'ack';
  frame: number;
}

export interface CalibrationTopic {
  practice: boolean;
  session: State;
}

export interface CalAim {
  target: Target;
  point?: string;
  end?: string;
  from?: 'walk' | 'corner' | 'progress';
  if_idle?: boolean;
  expect?: Expect;
}

export interface CalStart {
  target?: Target;
  point?: string;
  from?: 'walk' | 'corner' | 'progress';
  expect?: Expect;
}

export interface CalNudge {
  by: number;
  side?: number;
  expect?: Expect;
}

export interface CalSet {
  light: number;
  expect?: Expect;
}

export interface CalSide {
  side: number;
  expect?: Expect;
}

export interface CalConfirm {
  length?: string;
  between?: 'points' | 'lights';
  expect?: Expect;
}

export interface CalOut {
  works?: boolean;
  expect?: Expect;
}

export interface CalRestore {
  target?: Target;
  out?: string;
  point?: string;
  expect?: Expect;
}

export interface CalPass {
  run?: string;
  point?: string;
  expect?: Expect;
}

export interface CalPhoto {
  scope?: 'strip' | 'zone' | 'everything';
  run?: string;
  zone?: string;
  bright?: number;
  off?: boolean;
  expect?: Expect;
}

export interface CalAt {
  expect?: Expect;
}

export interface ShowSet {
  show: string;
  base?: string;
  name?: string;
  length?: number;
  loop?: boolean;
  hold?: boolean;
  speed?: number;
}

export interface ShowCueAdd {
  show: string;
  base?: string;
  look?: string;
  pattern?: string;
  name?: string;
  at: number;
  for?: number;
  fade_in?: number;
  fade_out?: number;
  place?: string;
  settings?: Record<string, unknown>;
  before?: string;
}

export interface ShowCueChange {
  show: string;
  base?: string;
  cue: string;
  name?: string;
  at?: number;
  for?: number;
  fade_in?: number;
  fade_out?: number;
  place?: string;
  travel?: string;
  blend?: string;
  opacity?: number;
  brightness?: number;
  reverse?: boolean;
  settings?: Record<string, unknown>;
}

export interface ShowCueMove {
  show: string;
  base?: string;
  cue: string;
  before?: string;
}

export interface ShowPart {
  show: string;
  base?: string;
  cue?: string;
  act?: string;
}

export interface ShowActAdd {
  show: string;
  base?: string;
  name: string;
  at: number;
  for?: number;
}

export interface ShowActChange {
  show: string;
  base?: string;
  act: string;
  name?: string;
  at?: number;
  for?: number;
}

export interface ShowUndo {
  within?: string;
  step?: string;
  expect?: string;
}

export interface ShowRedo {
  within: string;
  step: string;
}

export interface ShowDiscard {
  show: string;
  expect: string;
}

export interface ShowSave {
  show: string;
  expect: ShowSaveShown[] | null;
  name?: string;
}

export interface ShowID {
  show: string;
}

export interface ShowPutOn {
  show: string;
  expect: string;
  place?: PlaceSet;
}

export interface Rehearse {
  show: string;
  play?: boolean;
  at?: number;
  step?: number;
  loop?: boolean;
  speed?: number;
}

export interface ErrorDetail {
  code: string;
  text: string;
  fix?: string;
}

export interface Place {
  id: string;
  name: string;
  zone?: string;
  everything?: boolean;
  lights: number;
  spans: [number, number][] | null;
  strips: number[] | null;
  partial: number[] | null;
  zones: string[] | null;
  renamed?: boolean;
  config_name?: string;
  also?: string[];
}

export interface Group {
  id: string;
  name: string;
  places: string[] | null;
  also?: string[];
  config?: boolean;
  renamed?: boolean;
  config_name?: string;
  lights: number;
  spans: [number, number][] | null;
}

export interface Column {
  place: string;
  name: string;
  strips: number[] | null;
}

export interface Zone {
  id: string;
  name: string;
  place: string;
  travel?: string;
  strips: number[] | null;
  columns: Column[] | null;
}

export interface Strip {
  id: string;
  name: string;
  place: string;
  unassigned?: boolean;
  controller: number;
  spans: [number, number][] | null;
  first: number;
  last: number;
  reversed?: boolean;
  lights: number;
  dead: number;
  length: number;
  /** Meters between its lights. */
  pitch?: number;
  renamed?: boolean;
  condition: 'working' | 'not_wired' | 'repair' | 'replace';
  drawn: boolean;
  zone: string;
  ladder: Rung[] | null;
}

export interface Controller {
  id: string;
  name: string;
  unassigned?: boolean;
  first: number;
  lights: number;
  strips: number[] | null;
  at: Point | null;
  outputs: ControllerOutput[] | null;
}

export interface Travel {
  id: string;
  name: string;
  kind: 'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular';
  source: 'builtin' | 'config' | 'saved';
  changed_here?: boolean;
  renamed?: boolean;
  path: boolean;
  version: string;
  def: Record<string, unknown> | null;
  handle: TravelHandle;
  fallback?: TravelFallback;
}

export interface Pattern {
  id: string;
  name: string;
  show?: boolean;
  settings: Setting[] | null;
  wled?: WLEDEffect;
  gaps: 'never' | 'always' | 'setting' | 'depends';
  gaps_when?: string;
}

export interface Setting {
  name: string;
  type: string;
  default?: unknown;
  doc?: string;
  enum?: string[];
  min?: number;
  max?: number;
  measure?: 'flow' | 'physical';
  fields?: Setting[];
}

export interface Palette {
  id: string;
  name: string;
  wled?: number;
  stops: Stop[] | null;
  step?: boolean;
  wrap?: boolean;
}

export interface Camera {
  id: string;
  name: string;
  from?: number[];
  to?: number[];
  direction?: number[];
  fov: number;
}

export interface SiteNode {
  id: string;
  at: Point | null;
}

export interface Scene {
  kind: 'model' | 'none';
  url: string;
  version: string;
  layers: SceneLayer[] | null;
  auto_rotate?: boolean;
}

export interface Topics {
  server?: ServerInfo;
  house?: House;
  strips?: Strips;
  dimmers?: Dimmers;
  looks?: Library;
  power?: Power;
  mine?: Mine;
}

export interface Change {
  v: number;
  at: string;
  by: Source;
  what: string;
  ids: string[] | null;
  text: string;
}

export interface Touch {
  v: number;
  by: Source;
  things: string[] | null;
  seq?: number;
}

export interface Health {
  needs: Need[] | null;
  controllers: ControllerHealth[] | null;
  unassigned: StripGroup;
  strips: ConditionStrips[] | null;
  frames: HouseFrames;
}

export interface ScheduleTopic {
  location: SiteLocation | null;
  location_from: 'here' | 'config' | '';
  time_zone: string;
  time_zone_from: 'site' | 'server' | 'server_offset';
  problem: ErrorDetail | null;
  timed: TimedLook[] | null;
  night: ScheduleNight;
  record_from: string | null;
}

export interface ShowsTopic {
  shows: ShowView[] | null;
}

export interface Wrote {
  gen?: number;
  rev?: string;
  name?: string;
  also: string[] | null;
  group?: WroteGroup;
  location?: SiteLocation;
}

export interface RaisedDimmer {
  zone: string;
  name: string;
  from: number;
  to: number;
}

export interface LookRef {
  id: string;
  name: string;
  place: string;
}

export interface PlaceSet {
  targets: string[] | null;
  except: string[] | null;
}

export interface LifetimeSet {
  for?: string;
  until?: string;
  at?: string;
  asked?: string;
}

export interface WhyLook {
  id: string;
  name: string;
  lights: number;
  lit: number;
  unknown: number;
  shows: 'all' | 'part' | 'none' | 'unknown';
  text: string;
}

export interface WhyStep {
  step: 'look' | 'dimmers' | 'power' | 'controllers' | 'strips' | 'house';
  status: 'fine' | 'blocking' | 'not_checked' | 'not_applicable';
  cause: string;
  title: string;
  text: string;
  lights: number;
  fix: WhyFix | null;
}

export interface ShownGroup {
  name: string;
  places: string[] | null;
}

export interface TravelGap {
  from: Point;
  to: Point;
  length: number;
}

export interface PathStrip {
  strip: number;
  ranges: number[][] | null;
  stretch: number[];
  runs: 'with' | 'against' | 'both' | 'together';
}

export interface PathPiece {
  strip: number;
  from: Point;
  to: Point;
  mid: Point;
  arrow: boolean;
}

export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface TravelLight {
  light: number;
  at: Point | null;
  distance: number;
}

export interface PathJoin {
  at: Point;
  distance: number;
}

export interface TimedLookDraft {
  look: string;
  place: string;
  start: TimedStart;
  end: TimedEnd;
  days: string[] | null;
  brightness: number | null;
}

export interface SiteLocation {
  latitude: number;
  longitude: number;
  time_zone?: string;
}

export interface ShownLocation {
  location: SiteLocation | null;
}

export interface TimedRun {
  timed: string;
  date: string;
  start: string | null;
  end: string | null;
  status: 'upcoming' | 'on' | 'off' | 'missed' | 'does_not_run' | 'waiting' | 'switched_off' | 'unknown';
  look?: string;
  why?: string;
}

export interface TimedSkip {
  from: string;
  to: string;
  why: string;
}

export interface AutomationChange {
  at: string;
  what: 'put_on' | 'change' | 'take_off' | 'take_off_all' | 'put_back' | 'dimmer';
  text: string;
  looks: string[] | null;
  zone?: string;
  level: number | null;
}

export interface FrameWatch {
  fps: number;
  show: 'mine' | 'house' | 'rehearsal';
  of?: string;
  areas: string[] | null;
}

export interface State {
  active: boolean;
  lighting: boolean;
  stops_at?: string;
  stops_in?: number;
  target?: Target;
  label?: string;
  cursors?: Cursor[];
  side: number;
  length?: number;
  layers?: string[];
  controllers?: ControllerState[];
  warning?: string;
  message?: string;
  checks?: string[];
  previous?: Target;
  progress: Item[] | null;
  measured: number;
  anchors: number;
  file?: string;
  strip?: StripInfo;
  gap?: GapInfo;
  origin?: string;
  return?: Target;
  walk: WalkStep[] | null;
  left: WalkStep[] | null;
  strips: StripProgress[] | null;
  gaps: GapProgress[] | null;
  pass?: PassState;
  photo?: PhotoState;
  done?: Done;
  stopped?: Stopped;
  rev: number;
  writing?: boolean;
}

export interface Target {
  kind: string;
  run?: string;
  node?: string;
  end?: string;
  from?: string;
  to?: string;
  controller?: string;
  indices?: number[];
}

export interface Expect {
  target?: Target;
  light?: number;
  step?: number;
  idle?: boolean;
  lighting?: boolean;
  point?: string;
  rev?: number;
  photo?: string;
}

export interface ShowSaveShown {
  show: string;
  version: string;
  saved: string;
}

export interface Rung {
  place: string;
  name: string;
  also: string[] | null;
  strip?: boolean;
  named?: boolean;
  zone?: string;
  everything?: boolean;
  lights: number;
}

export interface ControllerOutput {
  output: number;
  start: number;
  count: number;
}

export interface TravelHandle {
  kind: 'path' | 'arrow' | 'pin' | 'around' | 'route' | 'none';
  start?: TravelPoint;
  points?: TravelPoint[];
  closed?: boolean;
  lap?: number;
  direction?: Point;
  heading?: number;
  upright?: boolean;
  horizontal?: boolean;
  angle?: number;
  forward: string;
  backward: string;
  near?: TravelLight;
  far?: TravelLight;
}

export interface TravelFallback {
  kind: 'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular';
  problem: string;
}

export interface WLEDEffect {
  fx: number;
  name: string;
}

export interface Stop {
  at: number;
  color: string;
}

export interface SceneLayer {
  name: string;
  kind: 'lines' | 'surfaces';
  color?: string;
  opacity?: number;
  visible?: boolean;
}

export interface House {
  looks: HouseLook[] | null;
  version: string;
  places: HousePlace[] | null;
  under_put_on: LookName[] | null;
  zones: HouseZone[] | null;
}

export interface Strips {
  gen: number;
  strips: StripState[] | null;
}

export interface Dimmers {
  house: Dimmer;
  zones: ZoneDimmer[] | null;
}

export interface Library {
  looks: LibraryLook[] | null;
  shows?: LibraryShow[];
}

export interface Power {
  looks: LookPower[] | null;
  controllers: ControllerPower[] | null;
  measured?: string;
}

export interface Mine {
  tryon: TryOn | null;
  editing?: ShowEditing;
  paths?: PathDraft[];
  rehearsal?: RehearsalState;
  undo: string | null;
  undo_step: string | null;
  redo: string | null;
  redo_step: string | null;
  undo_label: string | null;
  undo_full: string | null;
  redo_label: string | null;
  redo_full: string | null;
  undo_of: UndoOf | null;
}

export interface Source {
  kind: 'screen' | 'automation' | 'cli' | 'api' | 'schedule' | 'timer' | 'calibration' | 'system';
  label: string;
  screen?: string;
  timed?: string;
}

export interface Need {
  kind: 'not_answering' | 'at_limit' | 'light_out' | 'settings' | 'late_frames';
  tile: 'controllers' | 'power' | 'strips' | 'frames';
  controller?: string;
  strip?: number;
  since?: string;
  text: string;
}

export interface ControllerHealth {
  id: string;
  name: string;
  state: 'lighting' | 'idle' | 'powered_off' | 'not_answering';
  why?: '' | 'no_working_strip' | 'expected';
  answers: boolean | null;
  sending: boolean;
  since: string | null;
  last_answered: string | null;
  light_unknown?: boolean;
  expected?: boolean;
  can_mark?: boolean;
  notes: string[] | null;
  reboots: number;
  problems: string[] | null;
  board?: string;
  host: string;
  lights: number;
  strips: number[] | null;
  working: number;
  lit: number | null;
  power: ControllerDraw | null;
  frames: ControllerFrames | null;
  last: LastFigures | null;
}

export interface StripGroup {
  strips: number[] | null;
  lights: number;
}

export interface ConditionStrips {
  condition: 'working' | 'not_wired' | 'repair' | 'replace';
  strips: number[] | null;
  lights: number;
}

export interface HouseFrames {
  fps: number;
  target: number;
  late_hour: number;
  late: number;
  drawn_hour: number;
  hour: MinuteFrames[] | null;
}

export interface TimedLook {
  id: string;
  rev: string;
  look: string;
  place: string;
  start: TimedStart;
  end: TimedEnd;
  days: string[] | null;
  brightness: number | null;
  on: boolean;
  armed: string;
  look_name: string;
  place_name: string;
  text: string;
  problem?: string;
  next: TimedRun | null;
  inside?: TimedRun;
}

export interface ShowView {
  show: string;
  version: string;
  draft: boolean;
  base: string;
  source: 'config' | 'saved' | 'new';
  name: string;
  changed: boolean;
  gone?: boolean;
  moved?: boolean;
  unsaved: boolean;
  length: number;
  length_set: number;
  loop: boolean;
  hold: boolean;
  speed: number;
  acts: ShowViewAct[] | null;
  cues: ShowViewCue[] | null;
  saved: ShowSavedInfo | null;
  drawn: string;
  problem: ShowDraftProblem | null;
  contains: string[] | null;
  in: string[] | null;
}

export interface WroteGroup {
  name: string;
  places: string[] | null;
}

export interface WhyFix {
  text: string;
  command?: 'dimmer.raise';
  look?: string;
  also?: string;
  also_looks: LookRef[] | null;
  raises?: RaisedDimmer[];
  version?: string;
}

export interface TimedStart {
  at?: string;
  sunset?: number;
}

export interface TimedEnd {
  at?: string;
  for?: string;
}

export interface Cursor {
  label: string;
  run?: string;
  node?: string;
  controller?: string;
  index: number;
  estimate: number;
  source: string;
  fixed?: boolean;
  min: number;
  max: number;
  moved?: boolean;
  light: number;
  dead?: boolean;
  lo?: Bound;
  hi?: Bound;
}

export interface ControllerState {
  id: string;
  sending?: boolean;
}

export interface Item {
  target: Target;
  label: string;
  index?: number;
  source: string;
  done: boolean;
  length?: number;
}

export interface StripInfo {
  run: string;
  name: string;
  controller: string;
  lights: number;
  config_lights: number;
  first: number;
  last: number;
  first_index: number;
  numbering: string;
  corners: CornerInfo[] | null;
  red: string;
  green: string;
}

export interface GapInfo {
  from: GapPoint;
  to: GapPoint;
  length: number;
  config: number;
  source: string;
  instruction: string;
  lights: boolean;
}

export interface WalkStep {
  target: Target;
  kind: string;
  strip?: string;
  name: string;
  corner?: number;
  light?: number;
  skipped?: number;
  at?: Position;
  next?: Leg;
}

export interface StripProgress {
  run: string;
  name: string;
  group: string;
  lights: boolean;
  left_now?: boolean;
  measured: number;
  total: number;
  corners: CornerInfo[] | null;
  end: EndInfo;
  out?: OutLight[];
  out_more?: number;
}

export interface GapProgress {
  target: Target;
  name: string;
  length: number;
  config: number;
  source: string;
  lights: boolean;
}

export interface PassState {
  run: string;
  name: string;
  corners: PassCorner[] | null;
  at: number;
  unresolved: string[] | null;
  back?: string;
}

export interface PhotoState {
  scope: string;
  id?: string;
  name: string;
  bright: number;
  strips: PhotoStrip[] | null;
}

export interface Done {
  seq: number;
  text: string;
  by: string;
  at: string;
  saved: boolean;
  strip?: string;
  lit?: boolean;
}

export interface Stopped {
  at: string;
  by: string;
  saved: number;
  lease?: boolean;
  walk?: boolean;
}

export interface TravelPoint {
  node?: string;
  at: Point | null;
}

export interface HouseLook {
  id: string;
  name: string;
  look: string;
  pattern: string;
  show_version?: string;
  place: Where;
  travel: string;
  travels?: string[];
  brightness: number;
  settings: Record<string, unknown> | null;
  values: Record<string, unknown> | null;
  pitch: number;
  until: string | null;
  ends: WallEnd | null;
  owner: string;
  device?: string;
  started: string;
  changed_by: Source | null;
  changed_at: string | null;
  line: string;
  tags: string[] | null;
  main: string[] | null;
  travel_kind: 'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular' | 'show';
  moves: boolean;
  see_through: SeeThrough;
  described: boolean;
  showing: 'all' | 'part' | 'hidden' | 'none' | 'unknown';
  hidden_by: LookName[] | null;
  cells: ('on' | 'part' | 'off')[] | null;
  covered: ('none' | 'part' | 'all' | 'unknown')[] | null;
  not_showing: NotShowing | null;
  cant_light: NotShowing | null;
}

export interface HousePlace {
  id: string;
  looks: string[] | null;
  whole: boolean;
}

export interface LookName {
  id: string;
  name: string;
}

export interface HouseZone {
  zone: string;
  on: number;
  showing: number;
  not_known: number;
}

export interface StripState {
  id: string;
  condition: 'working' | 'not_wired' | 'repair' | 'replace';
  answers: boolean | null;
  sending: boolean;
}

export interface Dimmer {
  level: number;
  by: Source | null;
  at: string | null;
}

export interface ZoneDimmer {
  zone: string;
  name: string;
  level: number;
  by: Source | null;
  at: string | null;
}

export interface LibraryLook {
  id: string;
  name: string;
  pattern: string;
  show?: boolean;
  favorite: boolean;
  source: 'config' | 'saved';
  shadows?: boolean;
  travel: string;
  travels?: string[];
  thumb: string;
  line: string;
  tags: string[] | null;
  main: string[] | null;
  travel_kind: 'flow' | 'local' | 'index' | 'axis' | 'radial' | 'route' | 'plan' | 'angular' | 'show';
  moves: boolean;
  see_through: SeeThrough;
  described: boolean;
  original_changed?: boolean;
}

export interface LibraryShow {
  id: string;
  name: string;
  source: 'config' | 'saved';
  shadows?: boolean;
  original_changed?: boolean;
  version: string;
  length: number;
  loop: boolean;
  hold: boolean;
  acts: number;
  cues: number;
  contains: string[] | null;
  in: string[] | null;
  problem?: string;
}

export interface LookPower {
  id: string;
  delivered: number;
  held: Held | null;
}

export interface ControllerPower {
  controller: string;
  scale: number;
  at_limit: number[] | null;
}

export interface TryOn {
  version: string;
  looks: TryOnLook[] | null;
  dark: RaisedDimmer[] | null;
  also: LookRef[] | null;
  over: LookRef[] | null;
  too_many?: string;
}

export interface ShowEditing {
  version: string;
  undo: string | null;
  undo_show: string | null;
  offers: Record<string, ShowEditOffers> | null;
  shows: ShowView[] | null;
}

export interface PathDraft {
  travel: string;
  name: string;
  def: Record<string, unknown> | null;
  base: string;
  seq: number;
}

export interface RehearsalState {
  show: string;
  too_many?: string;
  clock: RehearsalClock;
  length: number;
  version: string;
  problem?: string;
}

export interface UndoOf {
  kind: 'travel';
  id: string;
  name: string;
}

export interface ControllerDraw {
  known: boolean;
  drawn_ma: number;
  max_ma: number;
  held: boolean;
  outputs: OutputDraw[] | null;
  strips: StripDraw[] | null;
}

export interface ControllerFrames {
  fps: number;
  max: number;
  dropped: number;
  late: number;
  late_hour: number;
  sent_hour: number;
}

export interface LastFigures {
  at: string;
  power: ControllerDraw | null;
  fps: number;
}

export interface MinuteFrames {
  at: string;
  fps: number;
  late: number;
  drawn: number;
}

export interface ShowViewAct {
  key: string;
  name: string;
  at: number;
  for: number;
  end: number;
}

export interface ShowViewCue {
  key: string;
  name: string;
  pattern: string;
  is_show: boolean;
  at: number;
  for: number;
  end: number;
  fade_in: number;
  fade_out: number;
  place: string;
  place_name: string;
  travel: string;
  blend: string;
  opacity: number;
  brightness: number;
  reverse: boolean;
  settings: Record<string, unknown> | null;
  light: string[] | null;
}

export interface ShowSavedInfo {
  version: string;
  revision: string;
  name: string;
}

export interface ShowDraftProblem {
  text: string;
}

export interface Bound {
  light: number;
  index: number;
  by: string;
  node?: string;
  corner?: number;
  room?: number;
  reason: string;
}

export interface CornerInfo {
  node: string;
  name?: string;
  number: number;
  light: number;
  index: number;
  source: string;
  held?: number;
}

export interface GapPoint {
  node: string;
  name: string;
  run?: string;
  strip?: string;
  controller?: string;
  light: number;
  index: number;
  lit: number;
  lit_index: number;
  in: number;
  measure: string;
  correction: number;
  color: string;
}

export interface Position {
  x: number;
  y: number;
  z: number;
}

export interface Leg {
  meters: number;
  dx: number;
  dy: number;
  dz: number;
}

export interface EndInfo {
  end: string;
  light: number;
  config: number;
  source: string;
}

export interface OutLight {
  light: number;
  controller: string;
  index: number;
}

export interface PassCorner {
  node: string;
  number: number;
  old: number;
  source: string;
  state: string;
  light?: number;
}

export interface PhotoStrip {
  run: string;
  name: string;
  lights: number;
  blocks: number;
  rest: number;
}

export interface Where {
  targets: PlaceRef[] | null;
  except: PlaceRef[] | null;
  name: string;
  spans: [number, number][] | null;
  lights: number;
}

export interface WallEnd {
  clock: string;
  words: string;
  day: 'today' | 'tomorrow' | 'later';
  date: string;
  date_words: string;
  zone: string;
  moved?: string;
}

export interface SeeThrough {
  mode: 'off' | 'mixes' | 'adds' | 'brighter' | 'tints';
  amount: number;
  gaps: boolean;
}

export interface NotShowing {
  step: 'look' | 'dimmers' | 'power' | 'controllers' | 'strips' | 'house';
  cause: string;
  text: string;
  lights?: number;
}

export interface Held {
  lights: number;
  shows: number;
  by: PowerLimit[] | null;
  reason: 'supply' | 'output';
  text: string;
}

export interface TryOnLook {
  item: string;
  edit?: string;
  name: string;
  look: string;
  pattern: string;
  place: Where;
  settings: Record<string, unknown> | null;
  values: Record<string, unknown> | null;
  travel?: string;
  pitch: number;
  see_through: SeeThrough | null;
  brightness: number;
  lifetime: LifetimeSet | null;
  ends: WallEnd | null;
  gone?: boolean;
  sets: string[] | null;
}

export interface ShowEditOffers {
  undo: ShowEditOffer | null;
  redo: ShowEditOffer | null;
}

export interface RehearsalClock {
  playing: boolean;
  at: number;
  /** performance.now() at the last transport change. */
  since: number;
  /** Show seconds per real second, including the rehearsal speed. */
  rate: number;
  speed: number;
  loop: boolean;
  hold: boolean;
}

export interface OutputDraw {
  output: number;
  drawn_ma: number;
  max_ma: number;
  held: boolean;
  full_ma: number;
}

export interface StripDraw {
  strip: number;
  drawn_ma: number;
}

export interface PlaceRef {
  id: string;
  name: string;
  listed: boolean;
}

export interface PowerLimit {
  controller: string;
  output: number;
}

export interface ShowEditOffer {
  step: string;
  show: string;
  name: string;
  text: string;
  saved: boolean;
  refused: ShowEditRefusal | null;
}

export interface ShowEditRefusal {
  code: 'contains' | 'too_many';
  text: string;
  fix?: string;
  show: string;
}

/** The design's names for the engine's settings. */
export const SETTING_LABELS: Readonly<Record<string, string>> = {
  "accent": "Second color",
  "at": "Starts at",
  "background": "Between the lights",
  "bands": "Bands",
  "brightness": "Brightness",
  "centers": "Where bursts start",
  "color": "Color",
  "colors": "Colors",
  "decay": "Then fades over",
  "density": "Sparkles",
  "edge": "Edges",
  "evolve": "Changes in place",
  "fade_in": "Fades in over",
  "fade_out": "Fades out over",
  "for": "Plays for",
  "glow": "Glow inside",
  "length": "Lasts",
  "level": "Level",
  "life": "Each burst lasts",
  "lifetime": "Each one stays lit for",
  "loop": "Plays again at the end",
  "mapping": "Travel",
  "max": "Highest",
  "min": "Lowest",
  "mode": "Kind",
  "offset": "Shifted along by",
  "order": "Color order",
  "origin_x": "Center, across",
  "origin_y": "Center, deep",
  "origin_z": "Center, up",
  "overlay": "Leaves gaps",
  "palette": "Palette",
  "period": "One breath takes",
  "phase": "Phase",
  "rate": "Bursts",
  "reverse": "Runs the other way",
  "scale": "Size",
  "scatter": "Scatter",
  "see-through": "See-through",
  "seed": "Seed",
  "smooth": "Smooth when slow",
  "space": "Spreads",
  "spacing": "From one to the next",
  "span": "Palette repeats every",
  "speed": "Speed",
  "spill_tail": "Tail on a spill, times",
  "swap_cue": "Pre-dance",
  "swap_cue_time": "Pre-dance duration",
  "swap_speed": "Swap speed",
  "swap_style": "Swap style",
  "swaps": "Swaps",
  "tail": "Tail",
  "twinkle": "Twinkle",
  "white": "White LED",
  "width": "Width",
};
