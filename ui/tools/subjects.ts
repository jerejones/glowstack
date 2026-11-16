// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The source rule for decision 31 (one subject per instance; kit/subject.ts),
// run by tools/style.ts over every script under src/:
//
//   (1) createSender is called only in the listed sender hooks (SENDER_HOOKS,
//       by file and function), and each of them asks for its subject
//       (useSubjectOf or useSubject) in its own body; the listed exceptions
//       (SENDER_EXCEPTIONS) say why each has no subject.
//   (2) No sender hook takes an id: no parameter of one is named for a
//       destination (id, item, look, zone, edit, named, subject, target), so
//       what it sends to comes from its boundary, never from a prop.
//   (3) Every <Subject> site is listed in SUBJECTS, by file, kind and the
//       id it is given as written, with what that id is; a site not listed
//       fails until it is, and a listing with no site is stale.
//   (5) A command a component sends (act, press or pressAct, and the try-on's
//       changeTryOn, dropTryOn and addTryOn) names its destination from its
//       subject (decision 31's addendum, item 1): the function it is in (the
//       outermost one, the component or the hook) asks for its subject
//       (useSubjectOf, useSubjectIn), and the call's arguments use the value
//       that returned, a name bound from it, or a name derived from one; a
//       press given to useLive uses the id useLive gives it (its third
//       parameter). A command that names nothing that can change under a
//       mounted instance is listed in COMMANDS with why. The same flow is
//       asked of a sender hook's createSender (review 1, S1): its press uses
//       the subject's value, and no parameter of the hook carries an id under
//       any name the rule can read (a destructured property is read by its
//       property's name, not only by the name it is bound to).
//   (4) No row of a list in the kit is keyed by its map's index alone: a
//       row with something in it that can hold a press (a component, or a
//       handler) is keyed by the list's shape (kit/members.ts's memberKey).
//       A plain element with no handler and no component inside (a band's
//       span drawn on the strip) holds nothing, and may.
//
// What holds besides (K2b, item 5): each destination property a command's
// argument object writes (DESTINATIONS, by command) must itself come from
// the subject, not only some argument; and a name reassigned anywhere in
// its function is not a subject's, whatever it began as.
//
// What it cannot check: that an id given to a boundary is the right one
// (SUBJECTS's listing, read by a person, is for that); a destination reached
// through a function it does not follow (a helper given the id, a value
// computed by a call); a destination carried by a spread of an object built
// elsewhere (a spread is accepted when the call uses the subject at all); a
// destination of a command not in DESTINATIONS (only its use of the subject
// somewhere is asked).

import { field, idText, isFunction, keyName, list, str, SyntaxKind, textOf, unwrap, type Node, type Tree } from './ast.ts';

const K = SyntaxKind;

/** The hooks that make a sender, by file and function: each asks for its subject. */
export const SENDER_HOOKS: Record<string, string> = {
  'src/phone/settings/useLookEdit.ts useLookEdit': 'a look on the house, from its settings screens (Adjust, Eyes up, More settings, a setting): look.change',
  'src/phone/settings/useTryScreen.ts useTryScreen': "a try-on's sentence, from its settings screens: tryon.change {item}",
  'src/studio/useTryEdit.ts useEditSender': "the studio's panel: tryon.change {edit} for a look on the house and its edit, {item} for a new look",
  'src/workshop/paths/usePathSender.ts usePathSender': "Travel paths' chosen path: travel.draft {travel}, this screen's moved path (WP16)",
  'src/workshop/useMoveSender.ts useMoveSender': "a row of the Places tree: place.move {place} for the row's place, from its grip's drop and its menu's Move up and Move down",
  'src/show/send.ts useCueSender': "the show editor's cue (subjects show and cue): show.cue.change of its times, a drag's end",
  'src/show/send.ts useCueSettingsSender': "the show editor's cue panel (subjects show and cue): show.cue.change of its pattern's settings, a gesture's end",
  'src/show/send.ts useCueBrightnessSender': "the show editor's cue panel (subjects show and cue): show.cue.change of the cue's own brightness, a gesture's end (WP20b)",
  'src/show/send.ts useActSender': "the show editor's act (subjects show and act): show.act.change of its times, a drag's end",
  'src/show/send.ts useScrubSender': "the show editor's playhead (subject show): rehearse of the show in view, paced, its end once",
};

/** createSender's callers that are not sender hooks: the factory a hook calls, and the exceptions, each with why. */
export const SENDER_EXCEPTIONS: Record<string, string> = {
  'src/api/live.ts createLive': 'the factory useLive calls with its subject (useLive is the only caller, held below)',
  'src/studio/useBarTry.ts createBarTry': "the command bar's one slot (decision 30): module level, a fixed key (BAR_KEY), no gesture: the one exception decision 31 lists",
  'src/kit/KitSubjects.tsx BandsHarness': "/kit's stand-in server for the bands list (kit.test.mjs): its press names no destination and reaches no server; it answers each command at once, in the page (K2c, M3: its sends leave through a real sender, so its list editor sees what left)",
  'src/phone/Tonight.tsx useTakeOff': "Tonight's take-offs: completed presses only (a menu's Take off, a swipe's end under no Lease), each naming its look in its value's key; no gesture streams into it",
};

/** The places that open a subject, by file, kind and its id as written: what that id is. */
export const SUBJECTS: Record<string, string> = {
  'src/phone/PhoneShell.tsx look id': "the look of the route (look/:look: Adjust, Eyes up, More settings and a setting's screen; Adjust under Stays on's sheet the same)",
  'src/phone/PhoneShell.tsx setting `${m.query.name ?? \'\'}&${m.query.band ?? \'\'}`': "a setting's screen, inside its look or its sentence: the setting's name and band (a band's color is a position)",
  'src/phone/settings/TryItem.tsx item item': "a try-on settings screen's sentence: the item named, or the first, resolved before the boundary ('' while the try-on loads: it sends nothing)",
  'src/phone/TryOn.tsx item l.item': "a try-on's sentence on its screen: its item",
  'src/phone/TryOn.tsx replace saving === \'replace\' ? (saved?.id ?? \'\') : \'\'': "a sentence's save dialog: the library look it replaces ('' for a new look), inside the sentence's item",
  'src/phone/Tonight.tsx look l.id': "a card or a line on Tonight: its look",
  'src/phone/DashCard.tsx look l.id': 'a card on the dashboard card: its look',
  'src/app/Dimmers.tsx zone r.zone': "a dimmer's row (the phone's sheet and the studio's Dimmers dialog, WP9): its zone",
  'src/studio/Studio.tsx {...panelSubject(subject)}': "the studio's panel: kind edit with the look's id for a look on the house and its edit alike (decision 28's first-change drag keeps its instance), kind item with a new look's item (the bar's leftover too)",
  'src/phone/ManageLooks.tsx library l.id': "a row of Manage looks: its look in the library (its star and its Duplicate)",
  'src/phone/ManageLooks.tsx library dialog.look.id': 'a rename, delete or restore dialog: the look it was opened on',
  'src/phone/PhoneShell.tsx look m.params.look ?? \'\'': "a look's place picker (look/:look/place): the route's look",
  'src/phone/Place.tsx place place': "a place's or a light's screen, below its house picture (kept, P5): the place resolved (the one asked for, or the light's strip's); its quick lights, Take off here and its light field",
  'src/phone/Place.tsx look r.id': "a look shown on a place: its Take off here (inside the place's subject)",
  'src/workshop/HealthDetail.tsx controller c.id': "the phone's Health detail: the row's controller (its Expected to be off switch)",
  'src/workshop/DeskHealth.tsx controller c.id': "the desk's Health, its open row: the row's controller (its Expected to be off switch)",
  'src/workshop/paths/TravelPaths.tsx travel t.id': "a row of Travel paths' list: its path (its menu's Move up, Move down, Rename and Duplicate)",
  'src/workshop/paths/TravelPaths.tsx travel gone': "Travel paths' path the address names that is not saved (deleted on another screen): this screen's move of it, its Save as a new path and Discard (review 1, M4)",
  'src/workshop/paths/TravelPaths.tsx travel path.id': "Travel paths' chosen path: the one the address names, or the first when it names none (resolved before the boundary; review 1, M4): its handle, its panel and their presses",
  'src/workshop/PlaceTree.tsx place row.id': "a row of the Places tree: its place, group, zone or strip's own place (its rename, move, group and delete)",
  'src/workshop/DeskPlaces.tsx group editingNew || editingGone ? \':new\' : editing.thing!': "the group editor docked at the head of the tree (FX3c, WS45): ':new' for a new group (place.group with no group), or one being made again after it was deleted elsewhere; else the group it changes (its draft's thing, draft.ts)",
  'src/workshop/DeskSchedule.tsx timed t.id': "a row of the Schedule's list: its timed look (its switch)",
  'src/workshop/TimedPanel.tsx timed ":new"': "the Schedule's panel for a new timed look (schedule.save with no timed look)",
  'src/workshop/TimedPanel.tsx timed t.id': "the Schedule's panel: the timed look chosen (its Save, switch and Remove)",
  'src/workshop/TimedPanel.tsx timed loneSubject': "the Schedule's panel for a draft whose timed look is not in the list (draft.ts): saved and waiting for the list, its look's id; removed on another screen, ':new' (Keep it as a new timed look makes one)",
  'src/show/ShowEditor.tsx root opened(steps, id)': "the show the editor was opened for: the outermost of the trail, or the show in view (what Save keeps and Put on puts on)",
  'src/show/ShowEditor.tsx show id': "the show in view: the route's (\":new\", at /shows/:new)",
  'src/show/ShowEditor.tsx cue chosenCue.key': "the chosen cue's panel: the cue's key (it carries its revision)",
  'src/show/ShowEditor.tsx act chosenAct.key': "the chosen act's panel: the act's key",
  'src/show/ShowEditor.tsx show v.show': "a copy listed under the cap's refusal: its show (its Throw away)",
  'src/show/Timeline.tsx cue b.key': "a cue on the timeline: its key (its drags, its handles, its keys)",
  'src/show/Timeline.tsx act b.key': "an act on the timeline: its key (its drags and keys)",
  'src/studio/Stack.tsx edit w.rowKey': "the stack's chosen row's own parts (WP9): its brightness strip and its handles, each one instance for the look the row shows (kind edit with the look's id, as the panel's)",
  'src/studio/Stack.tsx edit work.rowKey': "the chosen row's menu, open (WP9): its Take off, Take off here, Take off on a zone and Put back here name the look of the row it was opened on",
  'src/studio/LooksPanel.tsx library l.id': "a look in the studio's Looks panel (WP9): its manage menu's Duplicate and Favorite",
  'src/studio/LooksPanel.tsx library dialog.look.id': "a rename, delete or restore dialog from the studio's Looks panel (WP9): the look it was opened on",
  'src/workshop/calibrate/LightsOut.tsx callight r.key': "a light Calibrate recorded as out, in the Strips detail: its controller and index (its That light works after all)",
  'src/kit/KitPage.tsx demo "kit"': "/kit's demos: every control sends to the page's own state",
  'src/workshop/calibrate/Calibrate.tsx cal pointKey(aim.target, aim.from)': "the phone's start screen: the point the warm Start lights (the address's, the one the session is aimed at, or the walk's next), and where it was opened from",
  'src/workshop/calibrate/Calibrate.tsx cal pointKey(s.target, back)': "the phone's walk: the point the session is on, and where it was opened from (another point is another screen: a held pad ends)",
  'src/workshop/calibrate/Calibrate.tsx cal pointKey(s.target, fromOf(s.origin))': "Can't see it's sheet: the corner the session is on, as the walk under it shows it",
  'src/workshop/calibrate/DeskCalibrate.tsx cal pointKey(aim.target, aim.from)': "the desk's panel, idle: the point the warm Start lights, as the phone's start screen",
  'src/workshop/calibrate/DeskCalibrate.tsx cal pointKey(s.target, back)': "the desk's panel: the point the session is on, and where it was opened from",
  'src/workshop/calibrate/Parts.tsx cal `photo:${p.scope}:${p.id ?? \'\'}`': "wall photo mode's brightness: the scope shown (its press names it, expect.photo)",
  'src/workshop/calibrate/Parts.tsx cal pointKey(g.target, \'progress\')': "a gap's row in progress by strip: that gap",
  'src/workshop/calibrate/Parts.tsx cal pointKey({ kind: \'end\', run: p.run, end: p.end.end }, \'progress\')': "a strip's Its end in progress by strip: that strip's far end",
  'src/workshop/calibrate/Parts.tsx cal pointKey({ kind: \'anchor\', run: p.run, node: c.node }, \'progress\')': "a corner's tile in progress by strip: that corner",
  'src/workshop/calibrate/Parts.tsx cal pointKey({ kind: \'anchor\', run: p.run, node: p.corners?.[0]?.node ?? \'\' }, \'progress\')': "a strip's Measure all N again: the strip (its first corner, where the pass begins)",
  'src/kit/KitSubjects.tsx demo-part which': "/kit's demo of a boundary whose id changes (kit.test.mjs reads the remount)",
};

const ID_PARAMS = /^(id|item|look|zone|edit|named|subject|target)$/;

/**
 * The properties of a command's arguments that name a destination (K2b, item 5): each must come from the subject
 * when it is written; a property that sets a value (a look's new place) is not one.
 */
const DESTINATIONS: Record<string, readonly string[]> = {
  quick_light: ['place'],
  'look.take_off': ['look', 'place'],
  'look.change': ['look'],
  'tryon.change': ['item', 'edit'],
  'tryon.start': ['edit'],
  'looks.save': ['look', 'item', 'replace'],
  'looks.favorite': ['look'],
  'looks.duplicate': ['look'],
  'looks.rename': ['look'],
  'looks.delete': ['look'],
  'looks.restore': ['look'],
  'controller.mark_off': ['controller'],
  'travel.draft': ['travel'],
  'travel.save': ['travel', 'ends', 'item'],
  'travel.discard': ['travel'],
  'travel.rename': ['travel'],
  'travel.duplicate': ['travel'],
  'travel.move': ['travel'],
  'travel.delete': ['travel', 'ends'],
  'travel.restore': ['travel', 'ends'],
  'dimmer.set': ['zone'],
  changeTryOn: ['item'],
  addTryOn: ['edit'],
};

/** The object literals an argument is (through a choice between two). */
function objectsOf(e: Node | undefined): Node[] {
  const x = unwrap(e);
  if (!x) return [];
  if (x.kind === K.ObjectLiteralExpression) return [x];
  if (x.kind === K.ConditionalExpression) return [...objectsOf(field(x, 'whenTrue')), ...objectsOf(field(x, 'whenFalse'))];
  return [];
}

/**
 * Whether a const's object may change after it is made (K2c review 1, S1: extra.look = prop): every use of its name
 * must be a spread or a member read; any other use (a member written, the name handed to a function or anywhere
 * else) may change it, so its object is not read.
 */
function mutable(t: Tree, d: Node): boolean {
  const own = field(d, 'name');
  for (const x of t.all) {
    if (x.kind !== K.Identifier || x === own || t.decl(x) !== d) continue;
    const p = x.parent;
    if (p?.kind === K.SpreadAssignment) continue;
    if (p?.kind === K.PropertyAccessExpression && field(p, 'expression') === x) {
      const up_ = p.parent;
      const written = up_?.kind === K.BinaryExpression && field(up_, 'left') === p && (field(up_, 'operatorToken')?.kind ?? 0) >= K.FirstAssignment && (field(up_, 'operatorToken')?.kind ?? 0) <= K.LastAssignment;
      const counted = up_?.kind === K.PrefixUnaryExpression || up_?.kind === K.PostfixUnaryExpression || up_?.kind === K.DeleteExpression;
      if (!written && !counted && up_?.kind !== K.CallExpression) continue;
    }
    return true;
  }
  return false;
}

/**
 * The object literals a spread carries, when the rule can read them: written there (or a choice between two), or a
 * const name whose initializer is; null when it cannot.
 */
function spreadObjects(t: Tree, e: Node | undefined): Node[] | null {
  const x = unwrap(e);
  const os = objectsOf(x);
  if (os.length) return os;
  if (x?.kind === K.Identifier) {
    const d = t.decl(x);
    const list_ = d?.parent;
    const isConst = list_?.kind === K.VariableDeclarationList && ((list_ as unknown as { flags: number }).flags & 2) !== 0;
    if (d?.kind === K.VariableDeclaration && isConst && !mutable(t, d)) {
      const from = objectsOf(field(d, 'initializer'));
      if (from.length) return from;
    }
  }
  return null;
}

/**
 * Whether a command call names every destination it writes from the subject (names), and some destination at all.
 * Fails closed on what it cannot read (K2b review 1, S1): the argument carrying the command's values is an object
 * literal (or a choice between two); a spread in it is read when it carries object literals (written there, or a
 * const's), and one it cannot read may not come after a destination (it could overwrite it) nor be where the only
 * destination would come from.
 */
function destinationsFromSubject(t: Tree, call: Node, command: string, names: Subjects): boolean {
  const keys = DESTINATIONS[command];
  if (!keys) return uses(t, call, names) || list(call, 'arguments').flatMap((a) => objectsOf(a)).some((o) => carriesProven(t, o, names));
  const c = calleeOf(call);
  const at = c === 'act' || c === 'press' || c === 'pressAct' || c === 'changeTryOn' ? 1 : 0;
  const values = list(call, 'arguments')[at];
  const os = objectsOf(values);
  if (values && os.length === 0) return false; // not an object written here: its destinations cannot be read
  /** Reads one object's properties in order: false on a destination not from the subject or a spread that may overwrite one. */
  const read = (o: Node, state: { seen: boolean; unread: boolean }): boolean => {
    for (const p of list(o, 'properties')) {
      if (p.kind === K.SpreadAssignment) {
        const inner = spreadObjects(t, field(p, 'expression'));
        if (inner) {
          // Each branch of a choice is read from the same point.
          const before = { ...state };
          for (const io of inner) {
            const s2 = { ...before };
            if (!read(io, s2)) return false;
            state.seen ||= s2.seen;
            state.unread ||= s2.unread;
          }
          continue;
        }
        if (state.seen) return false; // a spread it cannot read, after a destination, may overwrite it
        state.unread = true;
        continue;
      }
      const key = p.kind === K.ShorthandPropertyAssignment ? idText(field(p, 'name')) : keyName(field(p, 'name'));
      if (!key || !keys.includes(key)) continue;
      state.seen = true;
      const value = p.kind === K.ShorthandPropertyAssignment ? field(p, 'name') : field(p, 'initializer');
      if (!value || !usesValue(t, value, names)) return false;
    }
    return true;
  };
  let named = false;
  for (const o of os) {
    const state = { seen: false, unread: false };
    if (!read(o, state)) return false;
    if (state.unread && !state.seen) return false; // its destination would come only from what it cannot read
    named ||= state.seen;
  }
  return named; // some destination, each one proven
}

/**
 * Whether a destination's value is the subject's, as far as it can be proven (K2c review 1, S1: fails closed): a
 * subject name (a shorthand's too), a member of one (open.id), or a choice whose two branches both are. A call, a
 * choice with another value in it, or anything else is not proven, whatever it uses.
 */
function usesValue(t: Tree, e: Node, names: Subjects): boolean {
  const x = unwrap(e);
  if (!x) return false;
  if (x.kind === K.Identifier) return isSubject(t, x, names);
  if (x.kind === K.PropertyAccessExpression) {
    const base = unwrap(field(x, 'expression'));
    return base?.kind === K.Identifier && isSubject(t, base, names);
  }
  if (x.kind === K.ConditionalExpression) return usesValue(t, field(x, 'whenTrue')!, names) && usesValue(t, field(x, 'whenFalse')!, names);
  // A template whose every part is the subject's (`e${open.id}`): a function of the subject alone. One with another
  // value in it (`${prop}${id}`) is not.
  if (x.kind === K.TemplateExpression) return list(x, 'templateSpans').every((sp) => usesValue(t, field(sp, 'expression')!, names));
  // null and '' name nothing (a choice of the subject's or none).
  if (x.kind === K.NullKeyword) return true;
  if ((x.kind === K.StringLiteral || x.kind === K.NoSubstitutionTemplateLiteral) && str(x) === '') return true;
  // a ?? b: either side's value; both must be the subject's (or nothing).
  if (x.kind === K.BinaryExpression && field(x, 'operatorToken')?.kind === K.QuestionQuestionToken) return usesValue(t, field(x, 'left')!, names) && usesValue(t, field(x, 'right')!, names);
  return false;
}

/** carriesProven: whether an object a command carries (or reads through a spread) has a property whose value is proven. */
function carriesProven(t: Tree, o: Node, names: Subjects): boolean {
  return list(o, 'properties').some((p) => {
    if (p.kind === K.SpreadAssignment) return (spreadObjects(t, field(p, 'expression')) ?? []).some((io) => carriesProven(t, io, names));
    if (p.kind === K.ShorthandPropertyAssignment) return isSubject(t, field(p, 'name')!, names);
    const v = p.kind === K.PropertyAssignment ? field(p, 'initializer') : undefined;
    return !!v && usesValue(t, v, names);
  });
}

/**
 * provenObject: an object written there (or a choice of two) whose every property's value is proven (usesValue), with
 * no spread, under a const nothing changes (mutable): { edit: open.id }. One with another value in it
 * ({ id, wrong: prop }) is not, so a member read from it is no subject's.
 */
function provenObject(t: Tree, decl: Node, init: Node, names: Subjects): boolean {
  const os = objectsOf(init);
  if (os.length === 0) return false;
  const list_ = decl.parent;
  const isConst = list_?.kind === K.VariableDeclarationList && ((list_ as unknown as { flags: number }).flags & 2) !== 0;
  if (!isConst || mutable(t, decl)) return false;
  return os.every((o) =>
    list(o, 'properties').every((p) => {
      if (p.kind === K.ShorthandPropertyAssignment) return isSubject(t, field(p, 'name')!, names);
      if (p.kind !== K.PropertyAssignment) return false;
      const v = field(p, 'initializer');
      return !!v && usesValue(t, v, names);
    }),
  );
}

/** The calls that send a command, read by (5). */
const COMMAND_CALLS = new Set(['act', 'press', 'pressAct', 'changeTryOn', 'dropTryOn', 'addTryOn']);

/**
 * The commands that name nothing that can change under a mounted instance, by file, command and the outermost
 * function: each with why (decision 31's addendum, item 1).
 */
export const COMMANDS: Record<string, string> = {
  'src/workshop/TimedPanel.tsx schedule.locate Locate': "where the house is: one location for the site, named by nothing; the fields typed are what it sets",
  'src/show/send.ts look.take_off useRootPresses': "the show editor's Take it off (FX4, T20) names the house's look that plays the opened show, read from the house as the editor shows it (onhouse.ts): a look on the house has no subject of the editor's",
  'src/show/send.ts show.undo undoStep': "the show editor's Undo names the show it was opened for (within) and the offer's step, both read from the screen's root and its offer when the press went down (decision 35)",
  'src/show/send.ts show.redo redoStep': "the show editor's Redo, as its Undo: within, the show it was opened for, and the step offered to put back",
  'src/studio/StepLine.tsx undo HouseSteps': 'Ctrl Z names the step this screen offers at the key (decision 19; FX11): one per screen; the server undoes exactly it or nothing',
  'src/studio/StepLine.tsx redo HouseSteps': 'Ctrl Shift Z or Ctrl Y names the redo entry this screen offers at the key (decisions 19, 33; FX11): one per screen; the server puts back exactly it or nothing',
  'src/studio/PanelTravel.tsx travel.save PanelTravel': "Save this travel (FX2, S4): from a try-on it names the panel's subject's item (`open`, the subject open here) and the version shown, so the save and that item change together or not at all (decision 19); from a look on the house it names no item, a library write only (decision 17)",
  'src/app/putting.ts tryon.put_on putOn': "Put on names this screen's try-on by the version shown (decision 19): one per screen; the server puts on exactly that or refuses",
  'src/app/useSeed.ts tryon.start useSeed': 'a start from the route: the look, pattern or edit the link names, once, as the screen opens; no control is pressed',
  'src/app/useSeed.ts addTryOn useSeed': "a link's 'try another look with it': what the link names, once; no control",
  'src/app/useSeed.ts changeTryOn useSeed': "a link's swap: the sentence the link names, or the first, once; no control",
  'src/phone/Tonight.tsx look.take_off useTakeOff': "Tonight's take-offs (SENDER_EXCEPTIONS): completed presses, each naming the look of the keyed card pressed",
  'src/app/WhyPath.tsx dimmer.set Step': "Why is it dark's raise: the zones this step shows at 0%, read at the press, one undo group; the screen is keyed by its path",
  'src/studio/Stack.tsx look.take_off RowMenuOpen': "the row menu's take-off (WP9): the look is the row's subject; the place, when there is one, is the one the menu item pressed names (one of the row's own places, read from the item at the press, as a row's id from the row pressed); found by K2c's stricter reading of spreads",
  'src/studio/Panel.tsx look.take_off Panel': "the panel's Take off (FX2b review 1, M1): the look is the one its button was pressed on, carried as the press's offer from its down (decision 34), the panel's own look on the house",
  'src/studio/actions.ts look.take_off takeOff': "Delete on the chosen row (WP9), from the studio's key dispatcher: the route's chosen look, read at the press; the dispatcher is the screen's and holds no row (the row menu's take-offs are under the row's subject, Stack.tsx)",
  'src/studio/Studio.tsx addTryOn Studio': "a look clicked in Looks while something waits (WP9, Try another look with it): the look and the place of that press, named at it, as startTryOn's are; no instance holds them",
  'src/studio/tryStart.ts tryon.start startTryOn': 'a look pressed or dropped in the studio: the look and place of that press or drop, named at it; no instance holds them',
  'src/studio/actions.ts look.take_off runCommand': "the command bar's Take off: what the bar resolved at Enter, named then; the bar holds one slot (decision 30)",
  'src/studio/actions.ts dimmer.set runCommand': "the command bar's dimmer: the zone the bar resolved at Enter, named then",
  'src/studio/actions.ts tryon.drop dropBarLook': "the command bar's leftover dropped: its one slot's fixed item (BAR_ITEM)",
  'src/studio/useBarTry.ts tryon.bar dropBarTry': "the command bar's slot cleared: its one slot (decision 30)",
  'src/studio/useBarTry.ts tryon.bar createBarTry': "the command bar's reading, paced: its one slot (decision 30), SENDER_EXCEPTIONS",
  'src/workshop/calibrate/acts.ts cal.stop useSessionActs': "Calibrate's X and Stop calibrating name nothing: they stop whatever is lit now, which is what the press means",
  'src/workshop/calibrate/acts.ts cal.keep useSessionActs': "Keep going names nothing: it renews the session's ten minutes",
  'src/workshop/calibrate/acts.ts cal.undo useSessionActs': "Calibrate's Undo names the step this screen shows (decision 19): the server takes back exactly it or nothing",
  'src/workshop/calibrate/acts.ts cal.photo useSessionActs': "wall photo mode's scope and Turn the blocks off name the session's photo as a whole (the scope chosen, or off), from a screen that showed Calibrate lighting",
};

/** The name of the function a node is inside (a declaration, or a const bound to an arrow), or null. */
function enclosing(n: Node): { name: string; fn: Node } | null {
  for (let a: Node | undefined = n.parent; a; a = a.parent) {
    if (a.kind === K.FunctionDeclaration) return { name: idText(field(a, 'name')) ?? '', fn: a };
    if ((a.kind === K.ArrowFunction || a.kind === K.FunctionExpression) && a.parent?.kind === K.VariableDeclaration) return { name: idText(field(a.parent, 'name')) ?? '', fn: a };
  }
  return null;
}

const calleeOf = (call: Node): string | null => {
  const c = unwrap(field(call, 'expression'));
  return c?.kind === K.Identifier ? idText(c) : c?.kind === K.PropertyAccessExpression ? idText(field(c, 'name')) : null;
};

/** The names a parameter binds, destructuring included, and the names of the properties it destructures. */
function bound(p: Node): string[] {
  const name = field(p, 'name');
  if (!name) return [];
  if (name.kind === K.Identifier) return [idText(name) ?? ''];
  return list(name, 'elements').flatMap((e) => [idText(field(e, 'name')) ?? '', keyName(field(e, 'propertyName')) ?? ''].filter(Boolean));
}

/** The outermost named function a node is in (the component or hook), or null. */
function outermost(n: Node): { name: string; fn: Node } | null {
  let out: { name: string; fn: Node } | null = null;
  for (let a: Node | undefined = n; a; ) {
    const e = enclosing(a);
    if (!e) break;
    out = e;
    a = e.fn;
  }
  return out;
}

/**
 * The subject's bindings in a function: the declarations (a variable, a binding element, a parameter) a name is bound
 * to, never a spelling (K2d review 3, S1: a nested block's const target = prop is not the outer target, whatever its
 * name). A use is the subject's only when it resolves to one of them (isSubject).
 */
type Subjects = ReadonlySet<Node>;

/** Whether a name, as used here, is bound to one of the subject's declarations. */
function isSubject(t: Tree, id: Node, names: Subjects): boolean {
  const d = t.decl(id);
  return d !== null && names.has(d);
}

/** The declarations a binding binds: a variable or parameter named once, or each element of its pattern, nested too. */
function bindingDecls(d: Node): Node[] {
  const name = field(d, 'name');
  if (!name) return [];
  if (name.kind === K.Identifier) return [d];
  return list(name, 'elements').flatMap((e) => (e.kind === K.BindingElement ? bindingDecls(e) : []));
}

/** The names an assignment's target writes: a name, or every name in a destructuring pattern ({ target } = …). */
function targetsOf(left: Node | undefined): Node[] {
  const x = unwrap(left);
  if (!x) return [];
  if (x.kind === K.Identifier) return [x];
  if (x.kind === K.ObjectLiteralExpression) {
    return list(x, 'properties').flatMap((p) => {
      if (p.kind === K.ShorthandPropertyAssignment) return [field(p, 'name')!];
      if (p.kind === K.PropertyAssignment) return targetsOf(field(p, 'initializer'));
      if (p.kind === K.SpreadAssignment) return targetsOf(field(p, 'expression'));
      return [];
    });
  }
  if (x.kind === K.ArrayLiteralExpression) return list(x, 'elements').flatMap((e) => targetsOf(e.kind === K.SpreadElement ? field(e, 'expression') : e));
  if (x.kind === K.BinaryExpression && field(x, 'operatorToken')?.kind === K.EqualsToken) return targetsOf(field(x, 'left')); // a default: { target = id }
  return [];
}

/** The declarations a function binds from its subject (useSubjectOf, useSubjectIn, useSubject), and every one derived from one. */
function subjectNames(t: Tree, fn: Node): Set<Node> {
  const names = new Set<Node>();
  const all = walk(fn);
  for (const n of all) {
    if (n.kind !== K.VariableDeclaration) continue;
    const init = unwrap(field(n, 'initializer'));
    if (init?.kind === K.CallExpression && /^useSubject(Of|In)?$/.test(calleeOf(init) ?? '')) for (const b of bindingDecls(n)) names.add(b);
  }
  // A press given to useLive: its third parameter is the subject's id (useLive gives it).
  for (const n of all) {
    if (n.kind !== K.CallExpression || calleeOf(n) !== 'useLive') continue;
    const press = list(n, 'arguments')[2];
    const third = press && isFunction(unwrap(press)) ? list(unwrap(press)!, 'parameters')[2] : undefined;
    if (third) for (const b of bindingDecls(third)) names.add(b);
  }
  // A binding written anywhere in the function (x = …, x += …, x++, or a destructuring write: ({ x } = …), [x] = …) is
  // not a subject's, whatever it began as (K2b, item 5; K2d review 3, S1), and nothing is derived from it: found first,
  // so a name made from it before or after is not derived either (K2b review 1, S1: let x = id; x = prop; const y = x).
  const reassigned = new Set<Node>();
  const written = (id: Node) => {
    const d = t.decl(id);
    if (d) reassigned.add(d);
  };
  for (const n of all) {
    if (n.kind === K.BinaryExpression) {
      const op = field(n, 'operatorToken')?.kind ?? 0;
      if (op < K.FirstAssignment || op > K.LastAssignment) continue;
      targetsOf(field(n, 'left')).forEach(written);
    } else if (n.kind === K.PrefixUnaryExpression || n.kind === K.PostfixUnaryExpression) {
      const op = (n as unknown as { operator: number }).operator;
      const x = unwrap(field(n, 'operand'));
      if ((op === K.PlusPlusToken || op === K.MinusMinusToken) && x?.kind === K.Identifier) written(x);
    } else if (n.kind === K.ForOfStatement || n.kind === K.ForInStatement) {
      const init = field(n, 'initializer');
      if (init && init.kind !== K.VariableDeclarationList) targetsOf(init).forEach(written);
    }
  }
  for (const r of reassigned) names.delete(r);
  // Derived, by the same proof a destination's value takes (usesValue; K2d review 1, S1): a name whose initializer is a
  // subject name, a member of one, or a choice of two of those; or the names destructured from a subject's own object
  // (const { id } = open). Anything else is no subject's, whatever it uses: a template, an object built with another
  // value (const both = { id, wrong: prop }; both.wrong), a choice with another value, a call. Never a reassigned name.
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of all) {
      if (n.kind !== K.VariableDeclaration) continue;
      const init = field(n, 'initializer');
      const bind = field(n, 'name');
      if (!init || !bind) continue;
      const fromSubject = bind.kind === K.Identifier ? usesValue(t, init, names) || provenObject(t, n, init, names) : (() => { const x = unwrap(init); return x?.kind === K.Identifier && isSubject(t, x, names); })();
      if (!fromSubject) continue;
      for (const b of bindingDecls(n)) if (!names.has(b) && !reassigned.has(b)) (names.add(b), (grew = true));
    }
  }
  return names;
}

/** Whether an expression calls anything (or makes a function, whose body the rule does not follow). */
function callsIn(e: Node): boolean {
  return [e, ...walk(e)].some((x) => x.kind === K.CallExpression || x.kind === K.NewExpression || x.kind === K.TaggedTemplateExpression || isFunction(x));
}

/** Whether an expression uses any of these names (as an identifier). */
function uses(t: Tree, e: Node, names: Subjects): boolean {
  if (names.size === 0) return false;
  // A use names a variable: not a member's name (o.place) nor an object's key ({ place: other }); a shorthand
  // ({ place }) is a use.
  const key = (x: Node) => (x.parent?.kind === K.PropertyAccessExpression || x.parent?.kind === K.PropertyAssignment) && field(x.parent, 'name') === x;
  return [e, ...walk(e)].some((x) => x.kind === K.Identifier && isSubject(t, x, names) && !key(x));
}

export function subjectProblems(files: ReadonlyMap<string, Tree>, hooks: Record<string, string> = SENDER_HOOKS, exceptions: Record<string, string> = SENDER_EXCEPTIONS, subjects: Record<string, string> = SUBJECTS, commands: Record<string, string> = COMMANDS): string[] {
  const problems: string[] = [];
  const usedCommands = new Set<string>();
  const usedHooks = new Set<string>();
  const usedSubjects = new Set<string>();
  const at = (t: Tree, n: Node, text: string) => problems.push(`${t.file}:${t.line(n)}: ${text}`);
  for (const t of files.values()) {
    if (!t.file.startsWith('src/') || /\.test\.tsx?$/.test(t.file)) continue;
    for (const n of t.all) {
      // (1) and (2): createSender's callers
      if (n.kind === K.CallExpression && calleeOf(n) === 'createSender' && t.file !== 'src/api/sender.ts') {
        const e = enclosing(n);
        const key = `${t.file} ${e?.name ?? '?'}`;
        if (hooks[key] !== undefined) {
          usedHooks.add(key);
          const asks = e && e.fn !== null ? walk(e.fn).some((x) => x.kind === K.CallExpression && /^useSubject(Of)?$/.test(calleeOf(x) ?? '')) : false;
          if (!asks) at(t, n, `${e?.name}: a sender hook that does not ask for its subject (useSubjectOf, kit/subject.ts; decision 31)`);
          else if (e && !uses(t, n, subjectNames(t, e.fn))) at(t, n, `${e.name}: its sender's press does not name the subject it asked for: name its destination from useSubjectOf's value (decision 31; review 1, S1)`);
          const params = e ? list(e.fn, 'parameters').flatMap(bound).filter((p) => ID_PARAMS.test(p)) : [];
          if (params.length) at(t, n, `${e?.name}: a sender hook that takes its destination as a parameter (${params.join(', ')}): take it from its subject (decision 31)`);
        } else if (exceptions[key] !== undefined) usedHooks.add(key);
        else at(t, n, `createSender in ${e?.name ?? 'a function this rule cannot name'}: a sender is made only by a listed sender hook that asks for its subject (SENDER_HOOKS, tools/subjects.ts; decision 31)`);
      }
      // useLive asks its subject, and is createLive's only caller
      if (n.kind === K.CallExpression && calleeOf(n) === 'createLive' && t.file !== 'src/api/live.ts') {
        // A live value (a card's brightness, a dimmer, a sentence's brightness) is made only by useLive, which asks for
        // its subject, takes no id, and gives its press the subject's id.
        const e = enclosing(n);
        if (`${t.file} ${e?.name}` !== 'src/app/useLive.ts useLive') at(t, n, 'createLive outside useLive: a live value is made only by useLive, which asks for its subject (decision 31)');
        else {
          if (!walk(e!.fn).some((x) => x.kind === K.CallExpression && /^useSubject(Of)?$/.test(calleeOf(x) ?? ''))) at(t, n, 'useLive: does not ask for its subject (useSubjectOf; decision 31)');
          const params = list(e!.fn, 'parameters').flatMap(bound).filter((p) => ID_PARAMS.test(p));
          if (params.length) at(t, n, `useLive: takes its destination as a parameter (${params.join(', ')}): take it from its subject (decision 31)`);
        }
      }
      // (5) a command a component sends
      if (n.kind === K.CallExpression && unwrap(field(n, 'expression'))?.kind === K.Identifier && COMMAND_CALLS.has(calleeOf(n) ?? '') && !/^src\/api\//.test(t.file) && !t.file.endsWith('/lock.ts')) {
        const c = calleeOf(n) ?? '';
        const first = list(n, 'arguments')[0];
        const command = c === 'act' || c === 'press' || c === 'pressAct' ? (str(first) ?? '*') : c;
        if (c === 'press' && command === '*') continue; // not the transport's press (a reducer's, a drag's)
        const o = outermost(n);
        const key = `${t.file} ${command} ${o?.name ?? '?'}`;
        if (commands[key] !== undefined) usedCommands.add(key);
        else if (!o || !destinationsFromSubject(t, n, command, subjectNames(t, o.fn))) at(t, n, `${command} in ${o?.name ?? 'a function this rule cannot name'}: a command names its destination from its subject (useSubjectOf; decision 31's addendum, item 1), or is listed in COMMANDS (tools/subjects.ts) with why it names nothing that can change under it`);
      }
      // (3) a <Subject> site
      if ((n.kind === K.JsxOpeningElement || n.kind === K.JsxSelfClosingElement) && idText(field(n, 'tagName')) === 'Subject' && t.file !== 'src/kit/subject.ts') {
        const attrs = list(field(n, 'attributes'), 'properties');
        const kind = attrs.find((a) => a.kind === K.JsxAttribute && idText(field(a, 'name')) === 'kind');
        const id = attrs.find((a) => a.kind === K.JsxAttribute && idText(field(a, 'name')) === 'id');
        const spread = attrs.find((a) => a.kind === K.JsxSpreadAttribute);
        const valueText = (a: Node | undefined) => {
          const init = a ? field(a, 'initializer') : undefined;
          if (!init) return '';
          if (init.kind === K.JsxExpression) return textOf(t, field(init, 'expression')!);
          return textOf(t, init);
        };
        const key = spread ? `${t.file} {...${textOf(t, field(spread, 'expression')!)}}` : `${t.file} ${str(field(kind, 'initializer')) ?? valueText(kind)} ${valueText(id)}`;
        if (subjects[key] !== undefined) usedSubjects.add(key);
        else at(t, n, `a <Subject> site not listed (${key}): list it in SUBJECTS (tools/subjects.ts) with what its id is (decision 31)`);
      }
      // (4) a kit list's row keyed by its map's index
      if (t.file.startsWith('src/kit/') && n.kind === K.JsxAttribute && idText(field(n, 'name')) === 'key') {
        const init = field(n, 'initializer');
        const e = init?.kind === K.JsxExpression ? unwrap(field(init, 'expression')) : undefined;
        if (e?.kind !== K.Identifier) continue;
        const d = t.decl(e);
        const fn = d?.parent;
        const isIndex = !!d && d.kind === K.Parameter && !!fn && isFunction(fn) && list(fn, 'parameters').indexOf(d) === 1 && fn.parent?.kind === K.CallExpression && calleeOf(fn.parent) === 'map';
        if (!isIndex) continue;
        const el = n.parent?.parent; // the element whose attribute it is
        if (el && holds(t, el)) at(t, n, `key={${idText(e)}}: a row keyed by its index alone; a member is a position in one shape of the list: key it by memberKey (kit/members.ts; decision 31)`);
      }
    }
  }
  for (const k of [...Object.keys(hooks), ...Object.keys(exceptions)]) if (!usedHooks.has(k)) problems.push(`tools/subjects.ts: ${k} is listed, and makes no sender: take it out`);
  for (const k of Object.keys(commands)) if (!usedCommands.has(k)) problems.push(`tools/subjects.ts: COMMANDS lists ${k}, and no such command is sent there: take it out`);
  for (const k of Object.keys(subjects)) if (!usedSubjects.has(k)) problems.push(`tools/subjects.ts: SUBJECTS lists ${k}, and no such site opens a subject: take it out`);
  return problems;
}

/** Every node under n. */
function walk(n: Node): Node[] {
  const out: Node[] = [];
  const v = (x: Node) => {
    out.push(x);
    x.forEachChild(v);
  };
  n.forEachChild(v);
  return out;
}

/** Whether an element (with what is inside it) can hold a press: a component in it, or a handler on anything in it. */
function holds(t: Tree, el: Node): boolean {
  const whole = el.kind === K.JsxSelfClosingElement ? el : el.parent;
  if (!whole) return true;
  return [whole, ...walk(whole)].some((x) => {
    if (x.kind === K.JsxOpeningElement || x.kind === K.JsxSelfClosingElement) {
      const tag = textOf(t, field(x, 'tagName')!);
      if (/^[A-Z]/.test(tag) || tag.includes('.')) return true;
    }
    return x.kind === K.JsxAttribute && /^on[A-Z]/.test(idText(field(x, 'name')) ?? '');
  });
}
