// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for a pointer's candidate (decision 27's addendum; WP7 review
// 3, M2; WP8 review 3, M1): a pointer is the guard's from its pointerdown
// (kit/gestures.ts), and an adapter that keeps a pointer (its id, where it
// went down, whether it has been recognized) asks the guard on its events
// whether it still holds it (useGated's holds). The form that caused three
// findings was a handler that recorded a pointer at pointerdown and kept it
// where nothing could end it.
//
// So every pointerdown handler in src/ (an onPointerDown or
// onPointerDownCapture attribute or object property, or an
// addEventListener('pointerdown', …)) is listed in POINTER_DOWNS by its
// file and the top-level function it is in, with who owns its candidate:
//
//   guard    an adapter of a control: the function it is in asks the
//            guard (it names holds: useGated's, or an option or parameter
//            of that name it passes on or calls)
//   record   the owner's own listener: the guard's record of gestures, or
//            the value owner's (useHeldValue), which keep no candidate of
//            a control
//   view     a pointer that changes no light: its file imports nothing
//            that sends (api/client.ts, api/sender.ts, app/useLive.ts)
//
// A handler not listed, a listed one whose function does not name holds or
// whose file sends, and a listing no handler is in, are each a problem.
// What the rule cannot read: that the adapter asks on every event, not
// only on some; the unit table of endings (kit/candidates.test.ts) holds
// that for each adapter.

import { field, idText, isFunction, keyName, list, str, SyntaxKind, type Node, type Tree } from './ast.ts';

export type Owner = 'guard' | 'record' | 'view';

/** Every pointerdown handler in src/, by '<file under src/> <top-level function>', with who owns its candidate and why. */
export const POINTER_DOWNS: Record<string, { owner: Owner; why: string }> = {
  'kit/gestures.ts listenTo': { owner: 'record', why: "the guard's record of gestures: each pointerdown starts that pointer's gesture, the owner of its candidate" },
  'kit/control.tsx useGated': { owner: 'record', why: "the guard's own capture handler: the gesture went down on this control (downOn)" },
  'kit/useHeldValue.ts useHeldValue': { owner: 'record', why: "the value owner's: a new gesture may begin, and its pointer is the one that went down (gesture.ts down)" },
  'kit/rangeInput.ts useRangeInput': { owner: 'guard', why: "the range's grip: rangeEvent asks holds on every pointer event" },
  'kit/usePointerDrag.ts usePointerDrag': { owner: 'guard', why: 'the pointer drag: dragEvent asks holds on every pointer event' },
  'kit/Wheel.tsx Wheel': { owner: 'guard', why: "the wheel's surface: usePointerDrag's handler, given the wheel's holds" },
  'kit/Dial.tsx Dial': { owner: 'guard', why: "the dial: usePointerDrag's handler, given the dial's holds" },
  'kit/Bands.tsx BandsStrip': { owner: 'guard', why: "the bands' strip and edges: usePointerDrag's handlers, given the bands' holds" },
  'phone/Tonight.tsx Swipeable': { owner: 'guard', why: "the card's swipe: createSwipeTouch asks holds on every event" },
  'phone/EyesUp.tsx Dimmer': { owner: 'guard', why: "Eyes up's surface: its grip asks holds on every event" },
  'house/house.ts createHouse': { owner: 'view', why: "the house's orbit and pick: it moves the view and names a place; it sends nothing to the lights" },
};

const K = SyntaxKind;
const HANDLER = /^onPointerDown(Capture)?$/;
const SENDERS = ['api/client.ts', 'api/sender.ts', 'app/useLive.ts'];

/** top: the top-level function a node is in, by its name (a function declaration, or a const bound to a function), or null. */
function top(n: Node): string | null {
  let name: string | null = null;
  for (let p: Node | undefined = n; p; p = p.parent) {
    if (p.kind === K.FunctionDeclaration && p.parent?.kind === K.SourceFile) name = idText(field(p, 'name'));
    if (p.kind === K.VariableDeclaration && p.parent?.parent?.parent?.kind === K.SourceFile && isFunction(field(p, 'initializer'))) name = idText(field(p, 'name'));
  }
  return name;
}

/** handlers: every pointerdown handler in a file. */
function handlers(t: Tree): Node[] {
  const out: Node[] = [];
  for (const n of t.all) {
    if (n.kind === K.JsxAttribute && HANDLER.test(idText(field(n, 'name')) ?? '')) out.push(n);
    else if ((n.kind === K.PropertyAssignment || n.kind === K.MethodDeclaration || n.kind === K.ShorthandPropertyAssignment) && n.parent?.kind === K.ObjectLiteralExpression && HANDLER.test(keyName(field(n, 'name')) ?? '')) out.push(n);
    else if (n.kind === K.CallExpression) {
      const callee = field(n, 'expression');
      if (callee?.kind === K.PropertyAccessExpression && idText(field(callee, 'name')) === 'addEventListener' && str(list(n, 'arguments')[0]) === 'pointerdown') out.push(n);
    }
  }
  return out;
}

/** namesHolds: the function names holds (an identifier, or a property of that name). */
function namesHolds(fn: Node): boolean {
  let found = false;
  const walk = (n: Node) => {
    if (found) return;
    if (n.kind === K.Identifier && idText(n) === 'holds') found = true;
    n.forEachChild(walk);
  };
  walk(fn);
  return found;
}

/** topNode: the declaration of a top-level function by name. */
function topNode(t: Tree, name: string): Node | null {
  for (const st of list(t.sf, 'statements')) {
    if (st.kind === K.FunctionDeclaration && idText(field(st, 'name')) === name) return st;
    if (st.kind === K.VariableStatement) for (const d of list(field(st, 'declarationList'), 'declarations')) if (idText(field(d, 'name')) === name) return d;
  }
  return null;
}

/** sends: the file imports something that sends (the transport, the one sender, useLive). */
function sends(t: Tree): boolean {
  for (const st of list(t.sf, 'statements')) {
    const from = str(field(st, 'moduleSpecifier'));
    if (from && SENDERS.some((s) => from.endsWith(s.split('/').pop()!))) return true;
  }
  return false;
}

/** pointerProblems reads every script (path under ui/ → its tree) and returns the problems. */
export function pointerProblems(files: ReadonlyMap<string, Tree>, listed: Record<string, { owner: Owner; why: string }> = POINTER_DOWNS): string[] {
  const problems: string[] = [];
  const used = new Set<string>();
  for (const t of files.values()) {
    if (!t.file.startsWith('src/')) continue;
    for (const h of handlers(t)) {
      const fn = top(h);
      const key = `${t.file.slice('src/'.length)} ${fn ?? '(module)'}`;
      const entry = listed[key];
      if (!entry) {
        problems.push(`${t.file}:${t.line(h)}: a pointerdown handler in ${fn ?? 'the module'} that is not listed in POINTER_DOWNS (tools/pointers.ts): a pointer is the guard's from its pointerdown (decision 27's addendum); an adapter that keeps one asks useGated's holds on its events, and is listed as '${key}' with who owns its candidate`);
        continue;
      }
      used.add(key);
      if (entry.owner === 'guard') {
        const node = fn ? topNode(t, fn) : null;
        if (!node || !namesHolds(node)) problems.push(`${t.file}:${t.line(h)}: ${fn} keeps a pointer from its pointerdown and never asks the guard for it: name useGated's holds (or take it as an option and ask it) on its events (decision 27's addendum)`);
      } else if (entry.owner === 'view' && sends(t)) {
        problems.push(`${t.file}:${t.line(h)}: ${fn} is listed as a view's pointer, but its file imports what sends: its candidate must be the guard's (decision 27's addendum)`);
      }
    }
  }
  for (const k of Object.keys(listed)) if (!used.has(k)) problems.push(`tools/pointers.ts: POINTER_DOWNS lists '${k}', which no pointerdown handler in src/ is in: take it out`);
  return problems;
}
