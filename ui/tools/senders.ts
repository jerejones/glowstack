// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule that holds the one path for a gesture's values (decision 27 and
// its addendum; WP6 reviews 3 and 4), run by style.ts beside the guard
// rule over every script under src/ at once. It is for accidents, not for
// someone trying to defeat it, but it must not be passable by an ordinary
// way of writing code: it accepts a few forms, and any other form it
// cannot read is a problem.
//
// (a) The transport is called by its own name. api/client.ts's act, press,
//     pressAct and send, and api/commands.ts's newest, are imported by name
//     from their own module and only ever called by that name: an import
//     under another name, a namespace import, a re-export, or any use but
//     a call (an alias, a value passed on) is a problem. newest is called
//     only by api/sender.ts. Every call of a send function is made inside
//     the arguments of createSender or useLive (the press the one sender
//     sends), or is a completed action listed in COMPLETED_ACTIONS by its
//     file, its command and the function it is called in.
// (b) A completed action is not a gesture's. Its call is a problem when it
//     lies in, or is reachable from, a gesture's handler: the arguments of
//     a setting's hooks, the press's claim and press-and-repeat
//     (useSetting, createSetting, claim, createPressRepeat,
//     usePressRepeat, usePointerDrag, useRangeInput: decision 29), and the
//     on… attributes of a gesture
//     control (a component that calls one of those, takes an end, or draws
//     one) or of a native element's pointer and touch events. Reachable
//     follows names to what they are bound to, across files: a function's
//     body, a const's initializer, an import to the declaration it names, a
//     component's prop to every value given for it.
// (c) A component that takes an end takes a cancel and passes it on. Its
//     props' type is read through local and imported interfaces and type
//     aliases (and Omit, Pick, Partial, Readonly and Required of one); a
//     type it cannot read is a problem. Takes an end: onChangeEnd, or an
//     onChange with a parameter named end or phase. Passes it on: the cancel
//     it destructures (onChangeCancel, or onCancel) is given as a child's
//     onChangeCancel or onCancel, put in an object under onChangeCancel,
//     onCancel or cancel, or called; a mention is not enough. An element
//     given an end is given a cancel, and not one that does nothing; an
//     object with onChangeEnd has onChangeCancel; a drag's onEnd has onCancel.

import { ancestors, field, idText, isFunction, keyName, list, str, SyntaxKind, tagName, textOf, unwrap, type Node, type Tree } from './ast.ts';

/**
 * The commands sent as a completed action, not a gesture, by file (under
 * src/), command and the function the call is in, and what each is: one
 * press, one completed command; a batch one press sends; a start from the
 * route; the test hook. `*` is a command named by a value.
 */
export const COMPLETED_ACTIONS: Record<string, string> = {
  'workshop/PlaceTree.tsx place.also saveOthers': "a press: the other names field's Save gives the place the names typed, naming the list shown; it changes no light",
  'workshop/DeskSchedule.tsx schedule.switch flip': "a press: a timed look's switch in the list switches it on or off; it takes nothing off the house",
  'workshop/TimedPanel.tsx schedule.switch TimedEditor': "a press: the panel's Switched on switches the timed look on or off; it takes nothing off the house",
  'workshop/TimedPanel.tsx schedule.save save': "a press: the panel's Save keeps the timed look as set, naming the version shown; nothing on the house changes",
  'workshop/TimedPanel.tsx schedule.remove TimedEditor': "a press: Remove takes the timed look out of the schedule (Undo brings it back); it takes nothing off the house",
  'workshop/TimedPanel.tsx schedule.locate save': "a press: Where the house is's Save keeps the location, for sunset; it changes no light",
  'workshop/PlaceTree.tsx place.rename run': "a press: a row's menu's Use the config's name gives the place its config name back; it changes no light",
  'workshop/PlaceTree.tsx place.rename save': "a press: Rename's Save gives the place, group, zone or strip the name typed; it changes no light",
  'workshop/PlaceTree.tsx place.group run': "a press: a row's menu's Add to {group} adds the place to that group; it changes no light",
  'workshop/PlaceTree.tsx place.ungroup RowBody': "a press: Delete group's question answered Delete group; looks that are on keep their places",
  'workshop/DeskPlaces.tsx place.group save': "a press: the group editor's Save group makes the group, or gives it its places and name; it changes no light",
  'main.tsx * send': "the test hook: the end-to-end harness's own window.glowstack.send; no control sends through it",
  'studio/PanelTravel.tsx travel.save save': "a press: Save this travel names the look's travel moved on this screen and keeps it with the house's travels (a file the app keeps, E4); the look then travels along it, in the same change",
  'phone/Adjust.tsx tryon.start AdjustMenu': "a press: the menu's Try it on this screen first starts a try-on",
  'app/Conflict.tsx conflict.settle settle': 'a press: Keep theirs or Put mine back settles the conflict shown (decision 19)',
  'phone/Adjust.tsx look.take_off takeOff': 'a press: Take off',
  'phone/Adjust.tsx look.change StaysOnRows': "a press: one of Stays on's choices sets the look's lifetime",
  'phone/CardControls.tsx looks.save save': "a press: the save dialog's Save keeps the look in Looks, and changes no light",
  'phone/Place.tsx look.take_off takeOffHere': "a press: a place's Take off",
  'phone/Place.tsx quick_light quickLight': "a press: one of a place's quick lights",
  'phone/PlacePicker.tsx look.change choose': 'a press: a place chosen in the list moves the look (E6)',
  'app/useSeed.ts tryon.start useSeed': 'a start from the route: the try-on the link names, once, as the screen opens',
  'studio/StepLine.tsx undo go': 'a key: Ctrl Z undoes the step the screen offers at the key (decision 19; FX11)',
  'studio/StepLine.tsx redo go': 'a key: Ctrl Shift Z or Ctrl Y puts back the redo entry the screen offers at the key (decisions 19, 33; FX11)',
  'studio/tryStart.ts tryon.start startTryOn': 'a press, or a drop: a look in Looks pressed (or its Enter), or dropped on the house at a place, starts a try-on',
  'studio/actions.ts tryon.drop dropBarLook': "a press: the remove of the command bar's look left behind (a lost none, a reload), that item alone, held as an end (WP10 review 2, S1)",
  'studio/useBarTry.ts tryon.bar dropBarTry': "a close of the command bar (Escape, a click outside, the studio going): one completed none, sent at once; the bar's unsent steps are cancelled in the same task (decision 30)",
  'studio/LooksPanel.tsx looks.duplicate manageLook': "a press: a look's manage menu's Duplicate copies it in Looks, and changes no light (D3c)",
  'studio/LooksPanel.tsx looks.favorite manageLook': "a press: a look's manage menu's Favorite, and changes no light (D3c)",
  'studio/Panel.tsx look.take_off takeOff': "a press: the panel's Take off {look}, naming the look its button was pressed on (FX2b review 1, M1)",
  'studio/Stack.tsx look.take_off pick': "a press: the chosen row's menu's Take off, Take off here or Take off on a zone, naming the look of the row's subject (D3a)",
  'studio/actions.ts look.take_off takeOff': "a press: Delete on a look's own chosen row, or its menu's Take off, Take off here or Take off on a zone (D3a)",
  'studio/actions.ts look.take_off runCommand': "the command bar's Enter on Take off, shown in full before it",
  'studio/actions.ts dimmer.set runCommand': "the command bar's Enter on Dim, shown in full before it",
  'studio/useTryEdit.ts tryon.change change': "a press: a place or a time chosen in the settings panel's list, for the panel's subject",
  'app/WhyPath.tsx dimmer.set raise': "a batch one press sends: Why is it dark's raise sets each dimmer it names, one undo step",
  'app/lock.ts tryon.change changeTryOn': "a press: a part of the try-on's sentence chosen (its look, its place, its time)",
  'app/lock.ts dimmer.set raise': "a batch one press sends: the try-on's raise sets each dimmer it names, one undo step",
  'app/lock.ts tryon.clear leave': "a press: the try-on's X drops it",
  'app/putting.ts tryon.put_on putOn': 'a press: Put on (decision 19)',
  'phone/ManageLooks.tsx looks.favorite onFavorite': "a press: a row's star makes the look a favorite, or not, and changes no light",
  'phone/ManageLooks.tsx looks.duplicate onDuplicate': "a press: a row's Duplicate copies the look in Looks, and changes no light",
  'app/LookDialogs.tsx looks.rename save': "a press: the rename dialog's Save gives the look its new name, and changes no light",
  'app/LookDialogs.tsx looks.delete go': "a press: the delete dialog's Delete takes the look out of Looks (Undo brings it back); the house keeps what it wears",
  'app/LookDialogs.tsx looks.restore go': "a press: the restore dialog's Restore original brings back the config file's version; the house keeps what it wears",
  'phone/TryOn.tsx looks.save save': "a press: the try-on's save dialog keeps its sentence in Looks, naming the try-on's version shown (decision 19), and changes no light",
  'app/lock.ts tryon.add addTryOn': 'a press: a look chosen in Looks for "Try another look with it" adds a sentence to the try-on',
  'workshop/MarkSwitch.tsx controller.mark_off mark': "a press: the Expected to be off switch keeps a note for Glowstack in places.yaml; it switches nothing, sends nothing to a controller and changes no light (E5.5)",
  'app/lock.ts tryon.drop dropTryOn': "a press: a sentence's X takes it out of the try-on",
  'workshop/paths/TravelPaths.tsx travel.move moveIt': "a press: a row's Move up or Move down puts the path before another in the list (one undo step); no look changes; Try again in its line (FX6c, WT31) is the same press",
  'workshop/paths/TravelPaths.tsx travel.duplicate copyRow': "a press: a row's Duplicate makes a copy of the path that no look uses; Try again in its line (FX6c, WT31) is the same press",
  'workshop/paths/TravelPaths.tsx travel.duplicate copyPanel': "a press: the panel's Duplicate makes a copy of the path that no look uses; Try again in its line (FX6c, WT31) is the same press",
  'workshop/paths/TravelPaths.tsx travel.rename save': "a press: Rename's Save gives the path its new name (one undo step); no look changes",
  'workshop/paths/TravelPaths.tsx travel.save save': "a press, held as an end: Save keeps this screen's moved path under its id, naming the version it moved from (decision 19) and ending the move; asked first, by name, when a look uses it; a look on the house that uses it then follows it (E4)",
  'workshop/paths/TravelPaths.tsx travel.save saveAsNew': "a press, held as an end: Save as a new path keeps the moved path under a new name and ends the move; no look uses it, so no light changes",
  'workshop/paths/TravelPaths.tsx travel.save keepLost': "a press, held as an end: Save as a new path of this screen's move of a path deleted on another screen keeps it under a new name and ends the move (review 1, M4)",
  'workshop/paths/TravelPaths.tsx travel.discard Gone': "a press, held as an end: Discard throws away this screen's move of a path deleted on another screen (review 1, M4)",
  'workshop/paths/TravelPaths.tsx travel.delete ask': "a press, held as an end: Delete of a path made here that no look uses (it asks first otherwise)",
  'workshop/paths/TravelPaths.tsx travel.delete yes': "a press, held as an end: the question's Delete, after it named the looks that use the path; they then travel each strip by itself",
  'workshop/paths/TravelPaths.tsx travel.restore ask': "a press, held as an end: Restore original of a config path changed here that no look uses (it asks first otherwise)",
  'workshop/paths/TravelPaths.tsx travel.restore yes': "a press, held as an end: the question's Restore, after it named the looks that use the path",
  'workshop/paths/TravelPaths.tsx travel.discard Panel': "a press, held as an end: Discard throws away this screen's moved path; its seq is the path's mark, so a move still on its way makes nothing (decision 28)",
  'show/send.ts show.discard discard': "a press: Throw away the changes to one show, an end of this session's work on it held as one (decision 32), a step of the editor's undo; no light changes",
  'show/send.ts show.cue.add addCue': "a press: a look pressed in the editor's Looks (Enter or a click) is a new cue of the draft at the playhead; no light changes",
  'show/send.ts show.cue.add dropLook': "a drop: a look dragged from Looks by the browser's own drag and dropped on a row of the timeline is one completed action at the drop (decision 29's addendum), a new cue of the draft; it has no steps, and a drag ended any other way sends nothing",
  'show/send.ts show.cue.remove remove': "a press: the cue panel's Take it out of the show; this screen's copy only",
  'show/send.ts show.cue.remove removeCue': "a press: Delete on a cue, or the panel's Take it out of the show; the draft only",
  'show/send.ts show.cue.change change': "a press: a cue's time typed and set by Enter, or a choice of its place or See-through, in the panel; the draft only",
  'show/send.ts show.cue.move move': "a press: Alt and Up or Down on a cue, or the panel's Up a layer and Down a layer, moves the cue one layer; the draft only",
  'show/send.ts show.act.add addAct': "a press: the timeline's + Act adds an act at the playhead; the draft only",
  'show/send.ts show.act.change change': "a press: an act's name, start or length typed and set by Enter; the draft only",
  'show/send.ts show.act.remove remove': "a press: the act panel's Take the act out; the draft only",
  'show/send.ts show.set setShow': "a press: one of the show's own settings in its panel; the draft only",
  'show/send.ts show.undo undoStep': "a press: the editor's Undo, or its Ctrl Z: the step offered for the show it was opened for, as at the press's down (decision 35)",
  'show/send.ts show.redo redoStep': "a press: the editor's Redo, or its Ctrl Shift Z: the step offered to put back for the show it was opened for (decision 35)",
  'show/send.ts show.save save': "a press: Save (every changed show of the opened show's closure, each as shown) or Save as a new show; keeps them in Looks and changes no light",
  'show/send.ts rehearse transport': "a press of the transport: play, pause, step by act, loop, speed; this screen's rehearsal only",
  'show/send.ts look.take_off takeOff': "a press: Take it off, beside the line that says the opened show is on the house (FX4, T20), the house's own take-off of that look",
  'show/send.ts show.put_on putOn': "a press: Put the show on the house, the editor's one warm button, naming the saved show's version shown (decision 19)",
  'workshop/calibrate/acts.ts cal.start start': "a press: Calibrate's warm Start, the one press that lights anything (the ruler on the point shown), naming the session idle as shown (decision 19)",
  'workshop/calibrate/acts.ts cal.confirm confirm': "a press: It's on the corner, or It's the last light, saves the light the mark was shown on, naming the point shown",
  'workshop/calibrate/acts.ts cal.confirm confirmGap': "a press: That's the gap saves the length on the screen (changed there by its own buttons, which send nothing), naming the gap shown",
  'workshop/calibrate/acts.ts cal.skip skip': "a press: Skip, Something is in the way, an end's No change, a gap's Skip: records nothing, naming the point shown",
  'workshop/calibrate/acts.ts cal.out out': "a press: That light is out, or That light works after all, names the light shown",
  'workshop/calibrate/acts.ts cal.dark dark': "a press: The whole strip is dark: records nothing; the walk leaves the strip, naming the point shown",
  'workshop/calibrate/acts.ts cal.aim endsEarly': "a press: Strip ends early: the ruler moves to the strip's far end, opened from the corner shown",
  'workshop/calibrate/acts.ts cal.restore restore': "a press: Use the config's figure again, for the point shown (a step Calibrate's Undo takes back)",
  'workshop/calibrate/acts.ts cal.back back': "a press: inside Measure all again, Back takes back the last corner held, not saved yet",
  'workshop/calibrate/acts.ts cal.aim aim': "a press: a point tapped in progress by strip while Calibrate lights moves the ruler there (idle, a tap is an address and sends nothing)",
  'workshop/calibrate/acts.ts cal.pass pass': "a press: Measure all N again aims the session at the strip's first corner; it lights nothing that was not lit",
  'workshop/calibrate/acts.ts cal.stop stop': "a press: the X while Calibrate lights, or Stop calibrating: nothing is lit; nothing measured is lost",
  'workshop/calibrate/acts.ts cal.keep keep': "a press: Keep going, in Calibrate's last minute",
  'workshop/calibrate/acts.ts cal.undo undo': "a press: Calibrate's Undo takes back the session's last step, naming the step shown (decision 19)",
  'workshop/calibrate/acts.ts cal.photo photo': "a press: Wall photo mode (from the menu or the desk's panel), or its Light up scope: lights blocks while Calibrate lights",
  'workshop/calibrate/LightsOut.tsx cal.restore works': "a press: That light works after all, in the Strips detail, takes back the record of the light its row names (a step Calibrate's Undo takes back), naming the revision shown; it lights nothing",
  'workshop/calibrate/acts.ts cal.photo photoOff': "a press: Turn the blocks off: the strips get back what they wore",
};

/**
 * Props types from outside src/ a component may take, by module and name,
 * and why none takes an end. Any other type from outside src/ cannot be
 * read here, and is a problem.
 */
export const LIBRARY_PROPS: Record<string, string> = {
  'react-aria-components LinkProps': "react-aria's link: a press that navigates; it has no change and no end",
};

const CLIENT = 'src/api/client.ts';
const COMMANDS = 'src/api/commands.ts';
const SENDER = 'src/api/sender.ts';
const SENDS = new Set(['act', 'press', 'pressAct', 'send']);
const ENTRIES: Record<string, string> = { createSender: SENDER, useLive: 'src/app/useLive.ts' };
const GESTURE_HOOKS = new Set(['useSetting', 'createSetting', 'createPressRepeat', 'usePressRepeat', 'usePointerDrag', 'useRangeInput', 'claim']);
const NATIVE_GESTURE = /^on(Pointer|Touch)/;
const CANCELS = /^(onChangeCancel|onCancel)$/;
const UTILITY = new Set(['Omit', 'Pick', 'Partial', 'Readonly', 'Required']);
const K = SyntaxKind;

/** resolve is the file under src/ an import names, relative to the file it is in, or null. */
export function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const p of spec.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** The declaration of a top-level name a file exports (a function, a const, an interface, a type alias), or null. */
function exported(t: Tree, name: string): Node | null {
  for (const st of list(t.sf, 'statements')) {
    if ((st.kind === K.FunctionDeclaration || st.kind === K.InterfaceDeclaration || st.kind === K.TypeAliasDeclaration) && idText(field(st, 'name')) === name) return st;
    if (st.kind === K.VariableStatement) for (const d of list(field(st, 'declarationList'), 'declarations')) if (idText(field(d, 'name')) === name) return d;
  }
  return null;
}

/** fnName is the name of the function a node is in: a function declared, a const or property bound to one, a method; null at the top. */
export function fnName(n: Node): string | null {
  for (const a of ancestors(n)) {
    if (a.kind === K.FunctionDeclaration || a.kind === K.MethodDeclaration) return idText(field(a, 'name')) ?? keyName(field(a, 'name'));
    if ((a.kind === K.ArrowFunction || a.kind === K.FunctionExpression) && a.parent) {
      const p = a.parent;
      if (p.kind === K.VariableDeclaration) return idText(field(p, 'name'));
      if (p.kind === K.PropertyAssignment) return keyName(field(p, 'name'));
    }
  }
  return null;
}

interface Region { file: string; node: Node }

/**
 * senderProblems reads every script at once (files: path under ui/ → its
 * tree) and returns the problems, and the COMPLETED_ACTIONS keys it used.
 */
/** What the sender (src/api/sender.ts) exports as values: making a sender, and giving a gesture's Lease. */
export const SENDER_EXPORTS = new Set(['createSender', 'under']);

/**
 * firedProblems (decision 34; K2d review 1, S1): nothing subscribes to fired commands. Whose write a value is, the
 * server says (StateMessage.touched). What a subscription needs is a value the sender exports for others to call: so
 * the sender's value exports are SENDER_EXPORTS and nothing else (a function, a const, a let, a class, an export
 * list, a default, export * and export * as, a namespace, an enum: any other is refused, whatever it is named); its
 * interfaces and type aliases are free. And nothing under src/ names
 * onFired. What this does not check: a subscription built elsewhere from a sender's own options (its outcome), which
 * tells the caller of its own command only.
 */
export function firedProblems(files: ReadonlyMap<string, Tree>): string[] {
  const out: string[] = [];
  const exported = (n: Node) => ((n as unknown as { modifiers?: { kind: number }[] }).modifiers ?? []).some((m) => m.kind === SyntaxKind.ExportKeyword);
  for (const t of files.values()) {
    if (!t.file.startsWith('src/') || /\.test\.tsx?$/.test(t.file)) continue;
    for (const n of t.all) {
      if (n.kind === SyntaxKind.Identifier && idText(n) === 'onFired') out.push(`${t.file}:${t.line(n)}: onFired: nothing subscribes to fired commands (decision 34): who wrote a value is the server's to say (StateMessage.touched)`);
    }
    if (t.file !== 'src/api/sender.ts') continue;
    const refuse = (n: Node, name: string) => out.push(`${t.file}:${t.line(n)}: ${name}: the sender exports only ${[...SENDER_EXPORTS].join(' and ')} as values (decision 34: nothing subscribes to what it fires)`);
    for (const st of list(t.sf, 'statements')) {
      if ((st.kind === SyntaxKind.FunctionDeclaration || st.kind === SyntaxKind.ClassDeclaration) && exported(st)) {
        const name = idText(field(st, 'name')) ?? 'default';
        if (!SENDER_EXPORTS.has(name)) refuse(st, name);
      } else if (st.kind === SyntaxKind.VariableStatement && exported(st)) {
        for (const d of list(field(st, 'declarationList'), 'declarations')) refuse(d, idText(field(d, 'name')) ?? '?');
      } else if (st.kind === SyntaxKind.ExportDeclaration && !(st as unknown as { isTypeOnly?: boolean }).isTypeOnly) {
        const clause = field(st, 'exportClause');
        // export * as fired from …: a namespace of values, none of them read (K2d review 3, S1).
        if (clause?.kind === SyntaxKind.NamespaceExport) refuse(st, `export * as ${idText(field(clause, 'name')) ?? '?'}`);
        for (const e of list(clause, 'elements')) if (!(e as unknown as { isTypeOnly?: boolean }).isTypeOnly && !SENDER_EXPORTS.has(idText(field(e, 'name')) ?? '')) refuse(e, idText(field(e, 'name')) ?? '?');
        if (!clause) refuse(st, 'export *');
      } else if (st.kind === SyntaxKind.ExportAssignment) {
        refuse(st, 'export default');
      } else if (exported(st) && st.kind !== SyntaxKind.InterfaceDeclaration && st.kind !== SyntaxKind.TypeAliasDeclaration) {
        // Any other exported declaration may carry values (a namespace, an enum, whatever comes next): fail-closed.
        refuse(st, idText(field(st, 'name')) ?? 'an export');
      }
    }
  }
  return out;
}

export function senderProblems(files: ReadonlyMap<string, Tree>, actions: Record<string, string> = COMPLETED_ACTIONS): { problems: string[]; used: Set<string> } {
  const problems: string[] = [];
  const used = new Set<string>();
  const completed: { t: Tree; call: Node; key: string }[] = [];
  const at = (t: Tree, n: Node, text: string) => problems.push(`${t.file}:${t.line(n)}: ${text}`);
  /** origin: what an identifier is bound to through its import: the file and the name it is exported as, or null when it is not imported from src/. */
  const origin = (t: Tree, id: Node): { file: string; name: string; star: boolean } | null => {
    const imp = t.importOf(id);
    if (!imp) return null;
    const file = resolve(t.file, imp.from);
    return file ? { file, name: imp.name, star: imp.name === '*' } : null;
  };
  /** declOf: the declaration a name is bound to, here or in the src/ file it is imported from. */
  const declOf = (t: Tree, id: Node): Region | null => {
    const o = origin(t, id);
    if (o) {
      const other = files.get(o.file);
      const d = other && !o.star ? exported(other, o.name) : null;
      return d && other ? { file: other.file, node: d } : null;
    }
    const d = t.decl(id);
    return d ? { file: t.file, node: d } : null;
  };
  /** callee: a call's callee as the name it is bound to (imported from src/, or declared in its file), or null. */
  const callee = (t: Tree, call: Node): { file: string; name: string } | null => {
    const c = unwrap(field(call, 'expression'));
    if (c?.kind !== K.Identifier) return null;
    const o = origin(t, c);
    if (o) return { file: o.file, name: o.name };
    return { file: t.file, name: idText(c)! };
  };
  const calls = (t: Tree) => t.all.filter((n) => n.kind === K.CallExpression);
  const inside = (n: Node, r: Node) => n.pos >= r.pos && n.end <= r.end;

  // (a) the transport, called by its own name
  for (const t of files.values()) {
    if (t.file === CLIENT || t.file === COMMANDS) continue;
    for (const st of list(t.sf, 'statements')) {
      const from = str(field(st, 'moduleSpecifier'));
      const file = from ? resolve(t.file, from) : null;
      if (file !== CLIENT && file !== COMMANDS) continue;
      if (st.kind === K.ExportDeclaration) {
        at(t, st, `a re-export of ${file}: the transport is imported by name where it is called, never passed on (decision 27)`);
        continue;
      }
      const clause = field(st, 'importClause');
      if (!clause || (clause as unknown as { isTypeOnly?: boolean }).isTypeOnly) continue;
      if (field(clause, 'name')) at(t, st, `a default import of ${file}: import the transport by name`);
      const bindings = field(clause, 'namedBindings');
      if (bindings?.kind === K.NamespaceImport) {
        at(t, st, `a namespace import of ${file}: import act, press, pressAct, send or newest by name, so each call is seen (decision 27)`);
        continue;
      }
      for (const spec of list(bindings, 'elements')) {
        if ((spec as unknown as { isTypeOnly?: boolean }).isTypeOnly) continue;
        const name = idText(field(spec, 'propertyName')) ?? idText(field(spec, 'name'));
        if (!name || !(SENDS.has(name) || name === 'newest')) continue;
        if (field(spec, 'propertyName')) at(t, spec, `${name} imported as ${idText(field(spec, 'name'))}: import it by its own name (decision 27)`);
      }
    }
    for (const id of t.all.filter((n) => n.kind === K.Identifier)) {
      const o = origin(t, id);
      if (!o || (o.file !== CLIENT && o.file !== COMMANDS) || !(SENDS.has(o.name) || o.name === 'newest')) continue;
      if (id.parent?.kind === K.ImportSpecifier) continue;
      const call = id.parent?.kind === K.CallExpression && unwrap(field(id.parent, 'expression')) === id ? id.parent : null;
      if (o.name === 'newest') {
        if (t.file === SENDER) continue; // the one sender makes the queue (its default)
        at(t, id, call ? 'newest(): the queue is made only by the one sender (api/sender.ts, decision 27): send through createSender or useLive' : 'newest used other than called: the queue is made only by the one sender (api/sender.ts, decision 27)');
        continue;
      }
      if (!call) {
        at(t, id, `${o.name} used other than called by its name (an alias, a value passed on, an export): call it where the command is sent, so this rule sees each call (decision 27)`);
        continue;
      }
      const inEntry = ancestors(call).some((a) => {
        if (a.kind !== K.CallExpression) return false;
        const c = callee(t, a);
        return !!c && ENTRIES[c.name] === c.file && list(a, 'arguments').some((arg) => inside(call, arg));
      });
      if (inEntry) continue;
      const command = str(list(call, 'arguments')[0]);
      const fn = fnName(call) ?? '(top)';
      const key = `${t.file.replace(/^src\//, '')} ${command ?? '*'} ${fn}`;
      if (actions[key] === undefined) {
        at(t, call, `${fn} sends ${command ?? 'a command named by a value'} with ${o.name}() outside the one sender: a gesture's values go through createSender or useLive (api/sender.ts, decision 27); a completed action is listed in COMPLETED_ACTIONS (tools/senders.ts) as '${key}', with what it is`);
        continue;
      }
      used.add(key);
      completed.push({ t, call, key });
    }
  }

  // (c) the components that take an end, by their props' type
  const takesEnd = new Map<string, boolean>(); // 'file name' → whether it takes an end
  const TAKES_END = /\bonChangeEnd\??\s*:|\bonChange\??\s*:\s*\(?\s*\([^)]*\b(end|phase)\??\s*:/;
  /** typeText: the props type's text, with the interfaces and aliases it names read where they are; null where one cannot be read. */
  const typeText = (t: Tree, n: Node | undefined, seen = new Set<Node>()): string | null => {
    const x = n;
    if (!x) return '';
    if (x.kind === K.TypeLiteral) return textOf(t, x);
    if (x.kind === K.ParenthesizedType) return typeText(t, field(x, 'type'), seen);
    if (x.kind === K.IntersectionType || x.kind === K.UnionType) {
      const parts = list(x, 'types').map((p) => typeText(t, p, seen));
      return parts.some((p) => p === null) ? null : parts.join('\n');
    }
    if (x.kind === K.TypeReference) {
      const nameNode = field(x, 'typeName');
      const name = idText(nameNode);
      if (!name || !nameNode) return null;
      if (UTILITY.has(name)) return typeText(t, list(x, 'typeArguments')[0], seen);
      const imp = t.importOf(nameNode);
      if (imp && LIBRARY_PROPS[`${imp.from} ${imp.name}`] !== undefined) return '';
      const r = declOf(t, nameNode);
      if (!r || seen.has(r.node)) return r ? '' : null;
      seen.add(r.node);
      const rt = files.get(r.file)!;
      if (r.node.kind === K.TypeAliasDeclaration) return typeText(rt, field(r.node, 'type'), seen);
      if (r.node.kind === K.InterfaceDeclaration) {
        let out = list(r.node, 'members').map((m) => textOf(rt, m)).join('\n');
        for (const h of list(r.node, 'heritageClauses')) {
          for (const e of list(h, 'types')) {
            const en = field(e, 'expression');
            const d = en ? declOf(rt, en) : null;
            if (!d) return null;
            const more = d.node.kind === K.InterfaceDeclaration ? list(d.node, 'members').map((m) => textOf(files.get(d.file)!, m)).join('\n') : d.node.kind === K.TypeAliasDeclaration ? typeText(files.get(d.file)!, field(d.node, 'type'), seen) : null;
            if (more === null) return null;
            out += '\n' + more;
          }
        }
        return out;
      }
      return null;
    }
    return null;
  };
  const components: { t: Tree; name: string; fn: Node }[] = [];
  for (const t of files.values()) {
    for (const st of list(t.sf, 'statements')) {
      let name: string | null = null;
      let fn: Node | undefined;
      if (st.kind === K.FunctionDeclaration) {
        name = idText(field(st, 'name'));
        fn = st;
      } else if (st.kind === K.VariableStatement) {
        const d = list(field(st, 'declarationList'), 'declarations')[0];
        name = idText(field(d, 'name'));
        fn = unwrap(field(d, 'initializer'));
      }
      if (!name || !fn || !isFunction(fn)) continue;
      components.push({ t, name, fn });
      const props = list(fn, 'parameters')[0];
      const pattern = field(props, 'name');
      if (!props || pattern?.kind !== K.ObjectBindingPattern) continue; // not a component's props
      const text = typeText(t, field(props, 'type'));
      if (text === null) {
        at(t, props, `${name}: its props' type cannot be read here (${field(props, 'type') ? textOf(t, field(props, 'type')!) : 'none written'}): write it as a type literal, or an interface or type alias declared in src/, so this rule can see whether it takes an end (decision 27)`);
        continue;
      }
      if (!TAKES_END.test(text)) continue;
      takesEnd.set(`${t.file} ${name}`, true);
      const cancel = list(pattern, 'elements').find((b) => CANCELS.test(idText(field(b, 'propertyName')) ?? idText(field(b, 'name')) ?? ''));
      if (!cancel) {
        at(t, props, `${name} takes an end and no cancel: take onChangeCancel and pass it on, so an abandoned drag reaches the gesture's owner in the same task (decision 27)`);
        continue;
      }
      const local = field(cancel, 'name');
      const uses = t.all.filter((x) => x.kind === K.Identifier && x !== local && inside(x, fn) && t.decl(x) === cancel);
      const delivers = uses.some((u) => {
        const p = u.parent;
        if (!p) return false;
        if (p.kind === K.JsxExpression && p.parent?.kind === K.JsxAttribute) return CANCELS.test(textOf(t, field(p.parent, 'name')!));
        if (p.kind === K.ShorthandPropertyAssignment) return CANCELS.test(idText(field(p, 'name')) ?? '');
        if (p.kind === K.PropertyAssignment && field(p, 'initializer') === u) return /^(onChangeCancel|onCancel|cancel)$/.test(keyName(field(p, 'name')) ?? '');
        if (p.kind === K.CallExpression && unwrap(field(p, 'expression')) === u) return true;
        return false;
      });
      if (!delivers) at(t, cancel, `${name} takes ${idText(local)} and never passes it on: give it to the child that takes it (onChangeCancel={${idText(local)}}), or call it (decision 27)`);
    }
  }
  const hasEndParam = (fn: Node | undefined) => isFunction(unwrap(fn)) && list(unwrap(fn), 'parameters').some((p) => /^(end|phase)$/.test(idText(field(p, 'name')) ?? ''));
  const doesNothing = (e: Node | undefined) => {
    const f = unwrap(e);
    if (!f || !isFunction(f)) return false;
    const body = field(f, 'body');
    if (body?.kind === K.Block) return list(body, 'statements').length === 0;
    const b = unwrap(body);
    return b?.kind === K.UndefinedKeyword || idText(b) === 'undefined' || b?.kind === K.VoidExpression;
  };
  for (const t of files.values()) {
    for (const el of t.all.filter((x) => x.kind === K.JsxOpeningElement || x.kind === K.JsxSelfClosingElement)) {
      const attrs = list(field(el, 'attributes'), 'properties').filter((a) => a.kind === K.JsxAttribute);
      const named = (a: Node) => textOf(t, field(a, 'name')!);
      const valueOf = (a: Node) => {
        const i = field(a, 'initializer');
        return i?.kind === K.JsxExpression ? field(i, 'expression') : undefined;
      };
      const end = attrs.find((a) => named(a) === 'onChangeEnd' || (named(a) === 'onChange' && hasEndParam(valueOf(a))));
      if (!end) continue;
      const cancel = attrs.find((a) => CANCELS.test(named(a)));
      const v = cancel && valueOf(cancel);
      if (!cancel || unwrap(v)?.kind === K.UndefinedKeyword || idText(v) === 'undefined') at(t, el, `<${tagName(t, el)}>: given an end (${named(end)}) and no cancel: give it onChangeCancel too, so an abandoned drag reaches the gesture's owner in the same task (decision 27)`);
      else if (doesNothing(v)) at(t, el, `<${tagName(t, el)}>: given a cancel that does nothing: give it the gesture owner's cancel, or the cancel this component takes (decision 27)`);
    }
    for (const o of t.all.filter((x) => x.kind === K.ObjectLiteralExpression)) {
      const keys = new Set(list(o, 'properties').map((p) => keyName(field(p, 'name'))).filter((k): k is string => k !== null));
      if (keys.has('onChangeEnd') && !keys.has('onChangeCancel')) at(t, o, 'an object with onChangeEnd and no onChangeCancel: pass the cancel on beside the end (decision 27)');
      if (keys.has('onEnd') && !keys.has('onCancel')) at(t, o, "a drag's handlers with onEnd and no onCancel: a cancelled drag must reach the gesture's owner (decision 27)");
    }
  }

  // (b) the gesture's handlers, and what they reach
  const compKey = (file: string, name: string) => `${file} ${name}`;
  const byKey = new Map(components.map((c) => [compKey(c.t.file, c.name), c]));
  const gestureComp = new Set<string>([...takesEnd.keys()]);
  const tagOf = (t: Tree, el: Node): string | null => {
    const tag = field(el, 'tagName');
    if (tag?.kind !== K.Identifier) return null;
    const o = origin(t, tag);
    if (o) return compKey(o.file, o.name);
    return compKey(t.file, idText(tag)!);
  };
  for (const c of components) if (calls(c.t).some((call) => inside(call, c.fn) && GESTURE_HOOKS.has(callee(c.t, call)?.name ?? ''))) gestureComp.add(compKey(c.t.file, c.name));
  for (let changed = true; changed; ) {
    changed = false;
    for (const c of components) {
      const k = compKey(c.t.file, c.name);
      if (gestureComp.has(k)) continue;
      const draws = c.t.all.some((x) => (x.kind === K.JsxOpeningElement || x.kind === K.JsxSelfClosingElement) && inside(x, c.fn) && gestureComp.has(tagOf(c.t, x) ?? ''));
      if (draws) {
        gestureComp.add(k);
        changed = true;
      }
    }
  }
  const seeds: Region[] = [];
  for (const t of files.values()) {
    for (const call of calls(t)) if (GESTURE_HOOKS.has(callee(t, call)?.name ?? '')) for (const a of list(call, 'arguments')) seeds.push({ file: t.file, node: a });
    for (const el of t.all.filter((x) => x.kind === K.JsxOpeningElement || x.kind === K.JsxSelfClosingElement)) {
      const native = /^[a-z]/.test(tagName(t, el));
      const gesture = !native && gestureComp.has(tagOf(t, el) ?? '');
      for (const a of list(field(el, 'attributes'), 'properties')) {
        if (a.kind !== K.JsxAttribute) continue;
        const name = textOf(t, field(a, 'name')!);
        if ((gesture && /^on[A-Z]/.test(name)) || (native && NATIVE_GESTURE.test(name))) {
          const init = field(a, 'initializer');
          if (init) seeds.push({ file: t.file, node: init });
        }
      }
    }
  }
  // Follow names from each region to what they are bound to.
  const reached: (Region & { seed: Region })[] = [];
  const seen = new Set<Node>();
  const propSites = (comp: string, prop: string): Region[] => {
    const out: Region[] = [];
    for (const t of files.values()) {
      for (const el of t.all.filter((x) => x.kind === K.JsxOpeningElement || x.kind === K.JsxSelfClosingElement)) {
        if (tagOf(t, el) !== comp) continue;
        for (const a of list(field(el, 'attributes'), 'properties')) if (a.kind === K.JsxAttribute && textOf(t, field(a, 'name')!) === prop && field(a, 'initializer')) out.push({ file: t.file, node: field(a, 'initializer')! });
      }
    }
    return out;
  };
  const regionOf = (r: Region): Region[] => {
    const n = r.node;
    if (n.kind === K.FunctionDeclaration || n.kind === K.VariableDeclaration) return [{ file: r.file, node: field(n, 'body') ?? field(n, 'initializer') ?? n }];
    if (n.kind === K.BindingElement || n.kind === K.Parameter) {
      // a component's prop: every value given for it; else what it is destructured from
      let p: Node | undefined = n;
      while (p && p.kind !== K.VariableDeclaration && p.kind !== K.Parameter) p = p.parent;
      if (p?.kind === K.VariableDeclaration) return [{ file: r.file, node: field(p, 'initializer') ?? p }];
      if (p?.kind === K.Parameter) {
        const fn = p.parent;
        const comp = components.find((c) => c.t.file === r.file && c.fn === fn);
        const prop = n.kind === K.BindingElement ? (idText(field(n, 'propertyName')) ?? idText(field(n, 'name'))) : null;
        if (comp && prop && list(fn, 'parameters')[0] === p) return propSites(compKey(r.file, comp.name), prop);
      }
      return [];
    }
    return [];
  };
  const work = seeds.map((r) => ({ ...r, seed: r }));
  while (work.length) {
    const r = work.pop()!;
    if (seen.has(r.node)) continue;
    seen.add(r.node);
    reached.push(r);
    const t = files.get(r.file)!;
    for (const id of t.all) {
      if (id.kind !== K.Identifier || !inside(id, r.node)) continue;
      const d = declOf(t, id);
      if (!d || inside(d.node, r.node)) continue;
      for (const next of regionOf(d)) if (!seen.has(next.node)) work.push({ ...next, seed: r.seed });
    }
  }
  for (const { t, call, key } of completed) {
    const r = reached.find((x) => x.file === t.file && inside(call, x.node));
    if (r) at(t, call, `${key.split(' ')[2]} sends ${key.split(' ')[1]}, listed as a completed action, but the gesture's handler at ${r.seed.file}:${files.get(r.seed.file)!.line(r.seed.node)} reaches it: a gesture's values go through createSender or useLive (decision 27)`);
  }
  return { problems, used };
}

/** The command bar's sender (decision 30): the one module that presses tryon.bar. */
export const BAR_SENDER = 'src/studio/useBarTry.ts';
const BAR_FILES = new Set([BAR_SENDER, 'src/studio/barTry.ts', 'src/studio/CommandBar.tsx']);
const PUTTING = 'src/app/putting.ts';
const ENDS_OF_A_PROMISE = new Set(['then', 'catch', 'finally']);

/**
 * barProblems holds decision 30's sends, over every script at once:
 * tryon.bar is pressed only in the bar's sender module; nothing of the
 * bar's (its sender, its pure module, its component, runCommand) sends
 * tryon.start, tryon.add or quick_light; and nothing that puts on
 * (putting.ts's putOn, or a send of tryon.put_on) does it from a function
 * that awaits, or from a promise's callback: a Put on is a press, stamped
 * at the press, never a continuation of another command's answer.
 */
export function barProblems(files: ReadonlyMap<string, Tree>): string[] {
  const problems: string[] = [];
  const at = (t: Tree, n: Node, text: string) => problems.push(`${t.file}:${t.line(n)}: ${text}`);
  for (const t of files.values()) {
    for (const call of t.all.filter((n) => n.kind === K.CallExpression)) {
      const callee = unwrap(field(call, 'expression'));
      if (callee?.kind !== K.Identifier) continue;
      const imp = t.importOf(callee);
      const from = imp ? resolve(t.file, imp.from) : null;
      const name = imp?.name ?? idText(callee);
      const command = str(list(call, 'arguments')[0]);
      const sends = from === CLIENT && name !== null && SENDS.has(name);
      if (sends && command === 'tryon.bar' && t.file !== BAR_SENDER) at(t, call, `tryon.bar is pressed only by the bar's sender (${BAR_SENDER}; decision 30)`);
      if (sends && (command === 'tryon.start' || command === 'tryon.add' || command === 'quick_light') && (BAR_FILES.has(t.file) || (t.file === 'src/studio/actions.ts' && fnName(call) === 'runCommand')))
        at(t, call, `the command bar sends no ${command}: its look is tried on by tryon.bar and put on by the ordinary Put on (decision 30)`);
      // An answer's callback never sends the bar's try-on, directly or by closing the bar with its none (review 2, M1).
      const answerOf = ancestors(call).find((a) => {
        if (!isFunction(a) || a.parent?.kind !== K.CallExpression) return false;
        const host = unwrap(field(a.parent, 'expression'));
        return host?.kind === K.PropertyAccessExpression && ENDS_OF_A_PROMISE.has(idText(field(host, 'name')) ?? '');
      });
      if (answerOf) {
        const second = list(call, 'arguments')[1];
        const closesWithNone = name === 'closeBar' && !(second && unwrap(second)?.kind === K.FalseKeyword);
        if ((sends && command === 'tryon.bar') || name === 'dropBarTry' || closesWithNone)
          at(t, call, "an answer's callback sends the bar's try-on (a none, by closing the bar without closeBar(…, false)): only a key or a press does (review 2, M1)");
      }
      const putsOn = (from === PUTTING && name === 'putOn') || (t.file === PUTTING && name === 'putOn' && !imp) || (sends && command === 'tryon.put_on');
      if (!putsOn) continue;
      const fn = ancestors(call).find((a) => isFunction(a));
      if (!fn) continue;
      const awaits = list(fn, 'modifiers').some((m) => m.kind === K.AsyncKeyword) || t.all.some((n) => n.kind === K.AwaitExpression && n.pos >= fn.pos && n.end <= fn.end);
      const host = fn.parent?.kind === K.CallExpression ? unwrap(field(fn.parent, 'expression')) : undefined;
      const later = host?.kind === K.PropertyAccessExpression && ENDS_OF_A_PROMISE.has(idText(field(host, 'name')) ?? '');
      if (awaits || later) at(t, call, 'a Put on from a function that awaits, or from an answer\'s callback: it is pressed, at the press, never a continuation (decision 30)');
    }
  }
  return problems;
}
