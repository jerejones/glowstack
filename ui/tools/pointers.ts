// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for a pointer (decision 29): one press per pointer, the owner's
// (src/kit/press.ts), holds its identity, its candidate, its values and
// its endings; a control only claims it. The form that caused five
// findings was a handler beside the owner that kept part of a pointer (its
// id, where it went down, whether it was recognized) or heard part of its
// ending. So this rule is one of absence, and it fails closed:
//
//   (1) Listening to a pointer's later events, or to the window's blur:
//       an onPointerMove, onPointerUp, onPointerCancel or
//       onLostPointerCapture attribute or object property (and their
//       Capture forms), and an addEventListener of 'pointermove',
//       'pointerup', 'pointercancel', 'lostpointercapture' or 'blur', are
//       only in the owner's files (OWNER), and in the view files listed in
//       VIEWS, each of which imports nothing that sends. A file listed in
//       KEYS may listen to the window's blur, for a held key's ending, and
//       to no pointer event: everything else of rule (1) holds there.
//   (2) Every other pointerdown handler (an onPointerDown or
//       onPointerDownCapture attribute or object property, an
//       addEventListener('pointerdown')) claims: it is a function that
//       calls claim, or one that calls such a handler, or the handler a
//       claiming hook gives (CLAIMING: usePointerDrag's onPointerDown,
//       usePressRepeat's hold, useRangeInput's grip), followed through the
//       names, the destructuring and the conditionals it is reached by. A
//       form the rule cannot follow is a problem.
//   (3) The adapter a claim names comes from a module that imports
//       nothing from React and nothing that sends, and calls no listener
//       and no timer: an adapter is a reducer (its state is the press's).
//   (4) What the rule cannot read fails (review 6, M2), outside the
//       owner's files and the views: an addEventListener whose event name
//       is not a literal; an assignment to an on… property of a pointer
//       event or of blur (el.onpointerup = …), in any spelling, or to a
//       property named by an expression with a function on its right; an
//       object property whose name is computed and whose value is a
//       function; a setAttribute of an on… name, or of a name that is not
//       a literal. A spread of props onto an element carries only
//       properties written somewhere as properties, and each of those is
//       read where it is written (an attribute, an object property, an
//       assignment, a computed name): so a spread cannot bring a handler
//       the rule has not seen.
//
// What it cannot check: that an adapter's reducer is right, or that a
// claim gives the right settings. Those are the owner's table
// (kit/press.test.ts) and each reducer's own suite.

import { field, idText, isFunction, keyName, list, str, SyntaxKind, unwrap, type Node, type Tree } from './ast.ts';

/** The owner's files: the press (press.ts), and the guard (its record of gestures, and its capture handler on a control) that a press asks once, for its permit. */
export const OWNER: Record<string, string> = {
  'src/kit/press.ts': 'the owner: one press per pointer, its delivery and its one ending (decision 29)',
  'src/kit/gestures.ts': "the guard's record of gestures (permits and clicks): it delivers nothing to a control, and a press asks it once, at the claim",
  'src/kit/control.tsx': "the guard's capture handler on a control (downOn): it records that a pointer went down there, for the permit, and keeps nothing of it",
};

/** View files: their pointer listeners move what is seen and change no light, and the file imports nothing that sends. */
export const VIEWS: Record<string, string> = {
  'src/house/house.ts': "the house's orbit and pick: it moves the camera and names a place; it sends nothing to the lights",
};

/**
 * Key files: the window's blur ends a key held down (not a pointer), and nothing else of a pointer is heard
 * there. Only addEventListener('blur') is allowed in them; a listing whose file has none is stale.
 */
export const KEYS: Record<string, string> = {
  'src/studio/useKeys.ts': "the studio's key dispatcher: the window's blur ends a held Space (rule 4 of its keys), a key, never a pointer",
};

/** The hooks whose handler claims, by the names of the handlers they give. */
const CLAIMING: Record<string, readonly string[]> = { usePointerDrag: ['onPointerDown'], usePressRepeat: ['hold'], useRangeInput: ['gripProps', 'onPointerDown'] };

const K = SyntaxKind;
const LATER = /^on(PointerMove|PointerUp|PointerCancel|LostPointerCapture)(Capture)?$/;
const DOWN = /^onPointerDown(Capture)?$/;
const LATER_EVENTS = new Set(['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur']);
/** An on… property of a pointer event or of blur, as the DOM spells it (el.onpointerup), in any case. */
const ON_PROPERTY = /^on(pointer\w*|lostpointercapture|gotpointercapture|blur)$/i;
const SENDERS = /(^|\/)(api\/(client|sender|live)|app\/useLive)(\.tsx?)?$/;

/** The name an attribute or a property is given. */
const nameOf = (n: Node): string | null => (n.kind === K.JsxAttribute ? idText(field(n, 'name')) : keyName(field(n, 'name')));
const isProp = (n: Node) => (n.kind === K.PropertyAssignment || n.kind === K.MethodDeclaration || n.kind === K.ShorthandPropertyAssignment) && n.parent?.kind === K.ObjectLiteralExpression;
const calleeName = (call: Node): string | null => {
  const c = unwrap(field(call, 'expression'));
  return c?.kind === K.Identifier ? idText(c) : c?.kind === K.PropertyAccessExpression ? idText(field(c, 'name')) : null;
};

/** The value a handler attribute or property gives. */
function valueOf(n: Node): Node | undefined {
  if (n.kind === K.JsxAttribute) {
    const init = field(n, 'initializer');
    return init?.kind === K.JsxExpression ? unwrap(field(init, 'expression')) : undefined;
  }
  if (n.kind === K.MethodDeclaration) return n;
  if (n.kind === K.ShorthandPropertyAssignment) return field(n, 'name');
  return unwrap(field(n, 'initializer'));
}

/** imports: the modules a file imports values from (type-only imports aside). */
function imports(t: Tree): string[] {
  const out: string[] = [];
  for (const st of list(t.sf, 'statements')) {
    const from = str(field(st, 'moduleSpecifier'));
    if (!from || st.kind !== K.ImportDeclaration) continue;
    const clause = field(st, 'importClause');
    if (clause && (clause as unknown as { isTypeOnly?: boolean }).isTypeOnly) continue;
    out.push(from);
  }
  return out;
}

/** resolveFile is the file under ui/ an import names, relative to the file it is in, or null. */
function resolveFile(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const p of spec.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** pointerProblems reads every script (path under ui/ → its tree) and returns the problems. */
export function pointerProblems(files: ReadonlyMap<string, Tree>, owner: Record<string, string> = OWNER, views: Record<string, string> = VIEWS, keys: Record<string, string> = KEYS): string[] {
  const problems: string[] = [];
  const usedViews = new Set<string>();
  const usedKeys = new Set<string>();
  const at = (t: Tree, n: Node, text: string) => problems.push(`${t.file}:${t.line(n)}: ${text}`);

  /** A call to a claiming hook, or a name bound to one (through a destructuring, a conditional or another name). */
  const fromHook = (t: Tree, e: Node | undefined, seen: Set<Node>): boolean => {
    const x = unwrap(e);
    if (!x || seen.has(x)) return false;
    seen.add(x);
    if (x.kind === K.CallExpression) return (calleeName(x) ?? '') in CLAIMING;
    if (x.kind === K.ConditionalExpression) return fromHook(t, field(x, 'whenTrue'), seen) && fromHook(t, field(x, 'whenFalse'), seen);
    if (x.kind !== K.Identifier) return false;
    const d = t.decl(x);
    if (!d) return false;
    if (d.kind === K.VariableDeclaration) return fromHook(t, field(d, 'initializer'), seen);
    // const { hold: lessHold } = usePressRepeat(…): the destructured name of a claiming hook's handler
    if (d.kind === K.BindingElement) {
      const key = idText(field(d, 'propertyName')) ?? idText(field(d, 'name'));
      let decl: Node | undefined = d.parent;
      while (decl && decl.kind !== K.VariableDeclaration) decl = decl.parent;
      const init = decl ? unwrap(field(decl, 'initializer')) : undefined;
      const hook = init?.kind === K.CallExpression ? calleeName(init) : null;
      return !!hook && (CLAIMING[hook] ?? []).includes(key ?? '');
    }
    return false;
  };
  /** Whether a handler claims: a function that calls claim (or a claiming handler), or a claiming hook's handler. */
  const claims = (t: Tree, e: Node | undefined, seen = new Set<Node>()): boolean => {
    const x = unwrap(e);
    if (!x || seen.has(x)) return false;
    seen.add(x);
    if (isFunction(x)) {
      let found = false;
      const walk = (n: Node) => {
        if (found) return;
        if (n.kind === K.CallExpression && (calleeName(n) === 'claim' || claims(t, field(n, 'expression'), seen))) found = true;
        n.forEachChild(walk);
      };
      walk(x);
      return found;
    }
    if (x.kind === K.PropertyAccessExpression) {
      const prop = idText(field(x, 'name')) ?? '';
      return Object.values(CLAIMING).some((names) => names.includes(prop)) && fromHook(t, field(x, 'expression'), new Set());
    }
    if (x.kind === K.Identifier) {
      if (fromHook(t, x, new Set())) return true;
      const d = t.decl(x);
      return !!d && d.kind === K.VariableDeclaration && claims(t, field(d, 'initializer'), seen);
    }
    return false;
  };
  /** The adapter a claim names: a name imported from its module, or a name bound to a call of one (dragAdapter()). */
  const adapterRoot = (t: Tree, e: Node | undefined, seen = new Set<Node>()): Node | undefined => {
    const x = unwrap(e);
    if (!x || seen.has(x)) return undefined;
    seen.add(x);
    if (x.kind === K.Identifier) {
      if (t.importOf(x)) return x;
      const d = t.decl(x);
      return d?.kind === K.VariableDeclaration ? adapterRoot(t, field(d, 'initializer'), seen) : undefined;
    }
    if (x.kind === K.CallExpression) {
      const callee = unwrap(field(x, 'expression'));
      if (callee?.kind === K.Identifier && t.importOf(callee) && /Adapter$/.test(idText(callee) ?? '')) return callee;
      for (const arg of list(x, 'arguments')) {
        const r = adapterRoot(t, arg, seen);
        if (r) return r;
      }
      return adapterRoot(t, callee, seen);
    }
    if (x.kind === K.PropertyAccessExpression) return adapterRoot(t, field(x, 'expression'), seen);
    return undefined;
  };

  for (const t of files.values()) {
    if (!t.file.startsWith('src/') || /\.test\.tsx?$/.test(t.file)) continue;
    const ownerFile = owner[t.file] !== undefined;
    const viewFile = views[t.file] !== undefined;
    const outside = (n: Node, what: string) => {
      if (ownerFile) return;
      if (viewFile) {
        usedViews.add(t.file);
        return;
      }
      at(t, n, `${what}: a pointer's later events and the window's blur are the press's (src/kit/press.ts, decision 29): claim the pointer at its pointerdown and let the owner deliver the rest`);
    };
    for (const n of t.all) {
      // (4) an object property named by an expression, with a function for its value
      if (n.kind === K.PropertyAssignment && field(n, 'name')?.kind === K.ComputedPropertyName && !ownerFile && !viewFile && isFunction(unwrap(field(n, 'initializer')))) {
        const key = str(unwrap(field(field(n, 'name'), 'expression')));
        if (key === null) at(t, n, 'a function under a computed property name this rule cannot read: name a handler as a property (decision 29), so the rule can see what it is');
      }
      // (4) an assignment to an on… property (el.onpointerup = …), or to a property named by an expression
      if (n.kind === K.BinaryExpression && field(n, 'operatorToken')?.kind === K.EqualsToken && !ownerFile && !viewFile) {
        const left = unwrap(field(n, 'left'));
        if (left?.kind === K.PropertyAccessExpression && ON_PROPERTY.test(idText(field(left, 'name')) ?? '')) at(t, n, `${idText(field(left, 'name'))} = …: a pointer's events and the window's blur are the press's (src/kit/press.ts, decision 29), and a control claims at its onPointerDown`);
        if (left?.kind === K.ElementAccessExpression) {
          const key = str(unwrap(field(left, 'argumentExpression')));
          if (key !== null ? ON_PROPERTY.test(key) : isFunction(unwrap(field(n, 'right')))) at(t, n, `${key ?? 'a property named by an expression'} = …: this rule cannot read which event it handles, or it is a pointer's or blur's (decision 29)`);
        }
      }
      // (1) and (2), as attributes and object properties
      if (n.kind === K.JsxAttribute || isProp(n)) {
        const name = nameOf(n) ?? '';
        if (LATER.test(name)) outside(n, name);
        else if (DOWN.test(name) && !ownerFile && !viewFile && !claims(t, valueOf(n)))
          at(t, n, `${name}: a pointerdown handler that does not claim, or that this rule cannot follow: call claim (useGated's) in it, or give a claiming hook's handler (${Object.keys(CLAIMING).join(', ')}; decision 29)`);
        continue;
      }
      if (n.kind !== K.CallExpression) continue;
      const name = calleeName(n);
      // (1) and (2), as listeners
      if (name === 'addEventListener') {
        const ev = str(list(n, 'arguments')[0]);
        if (ev === null && !ownerFile && !viewFile) at(t, n, 'addEventListener with an event named by an expression: this rule cannot read which event it hears; name it as a literal (decision 29)');
        else if (ev === 'blur' && keys[t.file] !== undefined) usedKeys.add(t.file);
        else if (ev && LATER_EVENTS.has(ev)) outside(n, `addEventListener('${ev}')`);
        else if (ev === 'pointerdown' && !ownerFile) {
          if (viewFile) usedViews.add(t.file);
          else at(t, n, "addEventListener('pointerdown'): a control's pointerdown is its onPointerDown, which claims the press (decision 29)");
        }
        continue;
      }
      // (4) a handler set as an attribute
      if (name === 'setAttribute' && !ownerFile && !viewFile) {
        const attr = str(list(n, 'arguments')[0]);
        if (attr === null || /^on/i.test(attr)) at(t, n, `setAttribute(${attr === null ? 'a name this rule cannot read' : `'${attr}'`}): a handler is not set as an attribute; a pointer's events are the press's (decision 29)`);
        continue;
      }
      // (3) the adapter a claim names
      if (name !== 'claim' || ownerFile) continue;
      const spec = unwrap(list(n, 'arguments')[1]);
      if (spec?.kind !== K.ObjectLiteralExpression) {
        at(t, n, 'claim: its spec is not an object written here, so this rule cannot read its adapter');
        continue;
      }
      const a = list(spec, 'properties').find((p) => keyName(field(p, 'name')) === 'adapter');
      const v = a ? (a.kind === K.ShorthandPropertyAssignment ? field(a, 'name') : field(a, 'initializer')) : undefined;
      const r = adapterRoot(t, v);
      const imp = r ? t.importOf(r) : null;
      const file = imp ? resolveFile(t.file, imp.from) : null;
      const mod = file ? (files.get(file) ?? files.get(`${file}.ts`) ?? files.get(`${file}.tsx`)) : undefined;
      if (!mod) {
        at(t, n, 'claim: its adapter is not a name imported from a module of src/, so this rule cannot read it (decision 29: an adapter is a reducer in a module of its own)');
        continue;
      }
      const bad = imports(mod).filter((f) => f === 'react' || f.startsWith('react-dom') || SENDERS.test(resolveFile(mod.file, f) ?? f));
      const busy = mod.all.some((x) => x.kind === K.CallExpression && ['addEventListener', 'setTimeout', 'setInterval'].includes(calleeName(x) ?? ''));
      if (bad.length || busy) at(t, n, `claim: its adapter's module (${mod.file}) ${bad.length ? `imports ${bad.join(', ')}` : 'listens or keeps a timer'}: an adapter is a reducer, its state the press's (decision 29)`);
    }
    // A view's file sends nothing.
    if (viewFile && imports(t).some((f) => SENDERS.test(resolveFile(t.file, f) ?? f))) problems.push(`${t.file}:1: listed in VIEWS (tools/pointers.ts), but it imports what sends: its pointer must be a press's (decision 29)`);
  }
  for (const v of Object.keys(views)) if (!usedViews.has(v)) problems.push(`tools/pointers.ts: VIEWS lists ${v}, which listens to no pointer: take it out`);
  for (const k of Object.keys(keys)) if (!usedKeys.has(k)) problems.push(`tools/pointers.ts: KEYS lists ${k}, which listens to no blur: take it out`);
  return problems;
}
