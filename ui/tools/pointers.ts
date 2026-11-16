// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for a pointer (decision 29): one press per pointer, the owner's
// (src/kit/press.ts), holds its identity, its candidate, its values and
// its endings; a control only claims it. The form that caused five
// findings was a handler beside the owner that kept part of a pointer (its
// id, where it went down, whether it was recognized) or heard part of its
// ending. So this rule is one of absence, and it is closed by construction
// (WP7 review 7, M2): it does not list the spellings of a registration to
// reject, it rests on two statements that together leave none to list.
// Outside the owner's files (OWNER) and the views (VIEWS):
//
//   (a) No name that can carry a pointer's later event or the window's
//       blur is written anywhere: onPointerMove, onPointerUp,
//       onPointerCancel, onLostPointerCapture, onGotPointerCapture (and
//       their Capture forms), in any case (so their DOM forms,
//       onpointerup), and onblur; nor the events' own names, pointermove,
//       pointerup, pointercancel, lostpointercapture, gotpointercapture
//       and blur. Not as a JSX attribute, an object key, a member name, a
//       binding or any other identifier, nor as a string or a template
//       with no substitution, whatever it is then given to. A file in
//       KEYS may give 'blur' to add- and removeEventListener, and nothing
//       else. (JSX's onBlur, an element's focus leaving, is not onblur.)
//   (b) Nothing gives a property a name that is not written literally,
//       when what it is given is, or cannot be shown not to be, a
//       function: an object key computed from an expression, an
//       assignment el[expr] = …, an addEventListener or setAttribute whose
//       name is not a literal; Reflect.set, Reflect.defineProperty and
//       Object.defineProperty whose name (their second argument) is not a
//       literal. With a literal name they are allowed, and (a) reads that
//       name as it reads any string (src/main.tsx's window.glowstack). The
//       rest of Reflect, Object.defineProperties, Object.assign and
//       Object.fromEntries are not called at all (nothing under src/ needs
//       them). A value is shown not to be a
//       function when its expression plainly is not one (a literal, an
//       object or array literal, arithmetic, a comparison, a new object,
//       Math's and the number and string conversions), or is a const of
//       this file bound to such an expression, or chooses between such
//       expressions. The files that compute a key for plain data the rule
//       cannot show to be plain are listed in COMPUTED, each with its
//       reason, and each must have such a key (a listing that has none is
//       stale).
//
// With (a) and (b), every property and every listener has its name
// written literally where the rule reads it, whatever is done with it
// afterwards (a variable, a spread, a helper, Object.assign by another
// name): a pointer's later events and the blur cannot be named outside
// the owner, so they cannot be heard there. What it rests on beyond that:
// that names reach the DOM only as written in this source (no eval, no
// new Function, no string from the server made a property name), and
// that COMPUTED's listed keys carry data, as their reasons say. A further
// exotic spelling of a computed name is a note for this list, as the
// orchestrator has said (review 7, item 3).
//
// What it does not read (review 8, N1), with a name built so (a) cannot
// see it (const name = 'onpointer' + 'up'):
//
//   - a computed method, { [name]() { … } }: (b) reads computed property
//     assignments, not methods;
//   - a logical or compound assignment, el[name] ||= handler (and &&=,
//     ??=): (b) reads a plain el[expr] = only;
//   - a constructor that returns a function: (b) takes every new object
//     for plain (new X() is shown not to be a function unless X is
//     Function).
//
// None is in src/; each is a spelling for this list, not a reason to hold
// a package.
//
// Then, of what may be written:
//
//   (2) Every pointerdown handler (an onPointerDown or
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
//   A view (VIEWS) listens to pointers to move what is seen, and imports
//   nothing that sends. (4) Its pointer listeners start no timer
//   (setTimeout, setInterval, requestAnimationFrame, requestIdleCallback,
//   called in the function given to addEventListener for a pointer event,
//   written there or a const or function of its file it names): a timer
//   beside a press outlives it (WP9 review 2, M2: a hold's timer fired
//   after the window's blur); a tap told from a hold is a press's, its
//   timer the press's own. It does not follow a call into another
//   function, or a listener given by an expression it cannot name. A file in OUTSIDE may add a document pointerdown
//   listener for a completed action at the press (a press outside closes
//   the command bar), and nothing of the pointer's later events.
//
// What it cannot check: that an adapter's reducer is right, or that a
// claim gives the right settings. Those are the owner's table
// (kit/press.test.ts) and each reducer's own suite.

import { field, idText, isFunction, keyName, list, str, SyntaxKind, textOf, unwrap, type Node, type Tree } from './ast.ts';

/** The timers rule (4) reads in a view's pointer listener. */
const TIMERS = ['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback'];

/** The owner's files: the press (press.ts), and the guard (its record of gestures, and its capture handler on a control) that a press asks once, for its permit. */
export const OWNER: Record<string, string> = {
  'src/kit/press.ts': 'the owner: one press per pointer, its delivery and its one ending (decision 29)',
  'src/kit/gestures.ts': "the guard's record of gestures (permits and clicks): it delivers nothing to a control, and a press asks it once, at the claim",
  'src/kit/control.tsx': "the guard's capture handler on a control (downOn): it records that a pointer went down there, for the permit, and keeps nothing of it",
};

/** View files: their pointer listeners move what is seen and change no light, and the file imports nothing that sends. */
export const VIEWS: Record<string, string> = {
  'src/house/house.ts': "the house's orbit and hover: it moves the camera and names the strip a mouse points at; it sends nothing to the lights. A tap and a hold are a press's (house/tapHold.ts, app/HouseCanvas.tsx)",
  'src/app/pressHold.ts': "whether a pointer is down on a phone screen, so what would change a height waits for the lift (FX1c, review 2, R2-M2): it holds what is seen, delivers nothing to a control and sends nothing; no kit part says that a press of any control is down (app/touching.ts counts drags, kit/gestures.ts keeps its record to the guard)",
};

/**
 * Key files: the window's blur ends a key held down (not a pointer), and nothing else of a pointer is heard
 * there. Only addEventListener('blur') is allowed in them; a listing whose file has none is stale.
 */
export const KEYS: Record<string, string> = {
  'src/studio/useKeys.ts': "the studio's key dispatcher: the window's blur ends a held Space (rule 4 of its keys), a key, never a pointer",
  'src/kit/useAdjustment.ts': "a stepped control's adjustment (decision 36): the window losing focus ends the visit's undo identity, a value of the control's own, never a pointer's",
};

/**
 * The files that compute a property's name for plain data the rule cannot show to be plain (b): each with
 * its reason. A computed key elsewhere, with what may be a function under it, is a problem.
 */
export const COMPUTED: Record<string, string> = {
  'src/house/frame.ts': "each lit light's count of dark lights to the next lit one, a byte at the light's index: data the renderer draws (FX9, loneGaps)",
  'src/workshop/views/path.ts': "a view's colors light by light, 3 bytes a light at the light's index, and a lookup table by level: data the renderer draws (WP16)",
  'src/workshop/views/measured.ts': "the Measured view's ink light by light, 3 bytes a light at the light's index: data (WP16)",
  'src/workshop/views/power.ts': "the Power view's ink light by light, 3 bytes a light at the light's index: data (WP16)",
  'src/workshop/views/places.ts': "a name's place in the list of names placed, by its index: data (WP16)",
  'src/app/SettingEditor.tsx': "a setting's value under its own key (row.key, See-through's prefix): what the sender sends, data",
  'src/kit/SettingsColumn.tsx': "a setting's value under its own key (row.key): what the sender sends, data",
  'src/kit/KitSettings.tsx': "/kit's demo of the settings: a value under its setting's key, data the demo page shows",
  'src/phone/Adjust.tsx': "a stepper's value under its setting's key (row.key), sent as a completed change: data",
  'src/phone/EyesUp.tsx': "the rate's value under its setting's key: data",
  'src/phone/settings/useLookEdit.ts': "a refused change's line under its setting's key: text",
  'src/phone/settings/useTryScreen.ts': "a refused change's line under its setting's key: text",
  'src/app/check.ts': "a place's name under its key: text",
  'src/app/routes.ts': "a route's parameter under its name, from the address: text",
  'src/house/geometry.ts': 'typed arrays and bounds by index: numbers',
  'src/kit/Bands.tsx': "a band's row element by index, for focus: an element, never a handler",
  'src/studio/useTryEdit.ts': "the panel's line under the key of what it was for: text",
  'src/app/layers.ts': "whether a drawing layer is drawn, true or false, under the layer's name, and each site's choice under its API root: data (FX8)",
};

/**
 * Files whose document pointerdown listener is a completed action that keeps nothing of the pointer (a press
 * outside closes something): they may add a 'pointerdown' listener and nothing else of rule (2); (a) still
 * forbids every later event of the pointer there. A listing whose file adds none is stale.
 */
export const OUTSIDE: Record<string, string> = {
  'src/studio/CommandBar.tsx': 'a press outside the bar and its panel closes it (WP10, D4): a completed action at the press, keeping nothing of the pointer',
  'src/kit/useAdjustment.ts': "a press outside a stepped control ends its adjustment (decision 36): a completed action at the press, keeping nothing of the pointer, and only while one is open",
};

/** The hooks whose handler claims, by the names of the handlers they give. */
const CLAIMING: Record<string, readonly string[]> = { usePointerDrag: ['onPointerDown'], usePressRepeat: ['hold'], useRangeInput: ['gripProps', 'onPointerDown'] };

const K = SyntaxKind;
const DOWN = /^onPointerDown(Capture)?$/;
/** (a): a name that can carry a pointer's later event, or the window's blur, in any case; and onblur, the DOM's. */
const LATER_NAME = /^on(pointermove|pointerup|pointercancel|lostpointercapture|gotpointercapture)(capture)?$/i;
/** (a): the events' own names, in any case; blur as the DOM spells it. */
const LATER_EVENT = /^(pointermove|pointerup|pointercancel|lostpointercapture|gotpointercapture)$/i;
/** As a name (an identifier: an attribute, a key, a member, a binding): the on… forms. A variable or a method called blur (an element's blur()) is not the window's. */
const forbiddenName = (text: string) => LATER_NAME.test(text) || text === 'onblur';
/** As a string: the on… forms and the events' own names. */
const forbidden = (text: string) => forbiddenName(text) || LATER_EVENT.test(text) || text === 'blur';
/** (b): the functions that give a property a name from a value: allowed only with the name a literal (their second argument). */
const REFLECTIVE = /^(Reflect\.(set|defineProperty)|Object\.defineProperty)$/;
/** (b): the ones that make names from what the rule cannot read at all: not called. */
const UNREAD = /^(Reflect\.\w+|Object\.(defineProperties|assign|fromEntries))$/;
const PLAIN_CALLS = /^(Math\.\w+|Number|String|Boolean|BigInt|parseInt|parseFloat|JSON\.stringify|Date\.now)$|\.(toFixed|toString|join|trim|toLowerCase|toUpperCase)$/;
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
export function pointerProblems(files: ReadonlyMap<string, Tree>, owner: Record<string, string> = OWNER, views: Record<string, string> = VIEWS, keys: Record<string, string> = KEYS, computed: Record<string, string> = COMPUTED, outsideFiles: Record<string, string> = OUTSIDE): string[] {
  const problems: string[] = [];
  const usedViews = new Set<string>();
  const usedKeys = new Set<string>();
  const usedComputed = new Set<string>();
  const usedOutside = new Set<string>();
  /** A name written literally: a string, or a const of the file bound to one ((a) reads it where it is written). */
  const literal = (t: Tree, e: Node | undefined): string | null => {
    const x = unwrap(e);
    const s0 = str(x);
    if (s0 !== null || x?.kind !== K.Identifier) return s0;
    const constOf = (tree: Tree, d: Node | null | undefined) => {
      const declList = d?.parent;
      return d && d.kind === K.VariableDeclaration && declList && /^\s*const\b/.test(textOf(tree, declList)) ? str(field(d, 'initializer')) : null;
    };
    const imp = t.importOf(x);
    if (imp) {
      // A const another module of src/ exports: read where it is written.
      const file = resolveFile(t.file, imp.from);
      const mod = file ? (files.get(file) ?? files.get(`${file}.ts`) ?? files.get(`${file}.tsx`) ?? files.get(file.replace(/\.tsx?$/, '') + '.ts')) : undefined;
      const d = mod?.all.find((n) => n.kind === K.VariableDeclaration && idText(field(n, 'name')) === imp.name);
      return mod ? constOf(mod, d) : null;
    }
    return constOf(t, t.decl(x));
  };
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

  /** (b): whether a value plainly is not a function (above), following a const of its file and both sides of a choice. */
  const plain = (t: Tree, e: Node | undefined, seen = new Set<Node>()): boolean => {
    const x = unwrap(e);
    if (!x || seen.has(x)) return false;
    seen.add(x);
    switch (x.kind) {
      case K.StringLiteral:
      case K.NumericLiteral:
      case K.BigIntLiteral:
      case K.TrueKeyword:
      case K.FalseKeyword:
      case K.NullKeyword:
      case K.NoSubstitutionTemplateLiteral:
      case K.TemplateExpression:
      case K.RegularExpressionLiteral:
      case K.ObjectLiteralExpression: // its own keys are read where they are written, by (a) and (b)
      case K.ArrayLiteralExpression:
      case K.PrefixUnaryExpression:
      case K.PostfixUnaryExpression:
      case K.TypeOfExpression:
      case K.VoidExpression:
      case K.DeleteExpression:
        return true;
      case K.NewExpression:
        return idText(field(x, 'expression')) !== 'Function';
      case K.ConditionalExpression:
        return plain(t, field(x, 'whenTrue'), seen) && plain(t, field(x, 'whenFalse'), seen);
      case K.BinaryExpression: {
        const op = field(x, 'operatorToken')?.kind ?? 0;
        if (op === K.AmpersandAmpersandToken || op === K.BarBarToken || op === K.QuestionQuestionToken) return plain(t, field(x, 'left'), seen) && plain(t, field(x, 'right'), seen);
        if (op === K.CommaToken || (op >= K.FirstAssignment && op <= K.LastAssignment)) return plain(t, field(x, 'right'), seen);
        return true; // arithmetic, a comparison, in, instanceof
      }
      case K.CallExpression:
        return PLAIN_CALLS.test(textOf(t, field(x, 'expression')!));
      case K.Identifier: {
        if (idText(x) === 'undefined') return true;
        const d = t.decl(x);
        const declList = d?.parent;
        return !!d && d.kind === K.VariableDeclaration && !!declList && /^\s*const\b/.test(textOf(t, declList)) && plain(t, field(d, 'initializer'), seen);
      }
      default:
        return false;
    }
  };

  /** A timer started in a listener: its function, or the const or function of its file it names, searched through. */
  const timerIn = (t: Tree, e: Node | undefined): Node | null => {
    let x = unwrap(e);
    if (x?.kind === K.Identifier) {
      const d = t.decl(x);
      x = d?.kind === K.VariableDeclaration ? unwrap(field(d, 'initializer')) : d?.kind === K.FunctionDeclaration ? d : undefined;
    }
    if (!x || !isFunction(x)) return null;
    let found: Node | null = null;
    const walk = (m: Node) => {
      if (found) return;
      if (m.kind === K.CallExpression && TIMERS.includes(calleeName(m) ?? '')) found = m;
      m.forEachChild(walk);
    };
    walk(x);
    return found;
  };

  for (const t of files.values()) {
    if (!t.file.startsWith('src/') || /\.test\.tsx?$/.test(t.file)) continue;
    const ownerFile = owner[t.file] !== undefined;
    const viewFile = views[t.file] !== undefined;
    const keyFile = keys[t.file] !== undefined;
    const computedFile = computed[t.file] !== undefined;
    const free = ownerFile || viewFile;
    for (const n of t.all) {
      // (a) a name of a pointer's later event or the blur, written anywhere: an identifier (an attribute, a key, a
      // member, a binding, a variable) or a string.
      if (n.kind === K.Identifier || n.kind === K.StringLiteral || n.kind === K.NoSubstitutionTemplateLiteral) {
        const text = (n as unknown as { text: string }).text;
        const bad = n.kind === K.Identifier ? forbiddenName(text) : forbidden(text);
        if (viewFile && (bad || text === 'pointerdown')) usedViews.add(t.file);
        if (!free && bad) {
          const call = n.parent?.kind === K.CallExpression && list(n.parent, 'arguments')[0] === n ? calleeName(n.parent) : null;
          if (keyFile && text === 'blur' && (call === 'addEventListener' || call === 'removeEventListener')) usedKeys.add(t.file);
          else at(t, n, `${text}: a pointer's later events and the window's blur are the press's (src/kit/press.ts, decision 29), and no name of them is written outside it: claim the pointer at its pointerdown and let the owner deliver the rest`);
        }
        continue;
      }
      // (b) a property given a name from a value, with what may be a function under it
      if (!free && n.kind === K.PropertyAssignment && field(n, 'name')?.kind === K.ComputedPropertyName) {
        const key = literal(t, field(field(n, 'name'), 'expression'));
        if (key === null && !plain(t, field(n, 'initializer'))) {
          if (computedFile) usedComputed.add(t.file);
          else at(t, n, 'a computed key with what may be a function under it: name a handler as a property, so this rule reads its name (decision 29), or list this file in COMPUTED with why its key carries data');
        }
      }
      if (!free && n.kind === K.BinaryExpression && field(n, 'operatorToken')?.kind === K.EqualsToken) {
        const left = unwrap(field(n, 'left'));
        if (left?.kind === K.ElementAccessExpression && literal(t, field(left, 'argumentExpression')) === null && !plain(t, field(n, 'right'))) {
          if (computedFile) usedComputed.add(t.file);
          else at(t, n, 'a property named by an expression = what may be a function: this rule cannot read its name (decision 29); list this file in COMPUTED with why it carries data');
        }
      }
      // (2), as attributes and object properties: a pointerdown handler claims
      if (n.kind === K.JsxAttribute || isProp(n)) {
        const name = nameOf(n) ?? '';
        if (DOWN.test(name) && !free && !claims(t, valueOf(n)))
          at(t, n, `${name}: a pointerdown handler that does not claim, or that this rule cannot follow: call claim (useGated's) in it, or give a claiming hook's handler (${Object.keys(CLAIMING).join(', ')}; decision 29)`);
        continue;
      }
      if (n.kind !== K.CallExpression) continue;
      const name = calleeName(n);
      const callee = textOf(t, field(n, 'expression')!);
      if (!free && REFLECTIVE.test(callee) && str(list(n, 'arguments')[1]) === null) {
        at(t, n, `${callee} with a name that is not a literal: this rule cannot read the property it makes (decision 29)`);
        continue;
      }
      if (!free && !REFLECTIVE.test(callee) && UNREAD.test(callee)) {
        at(t, n, `${callee}: makes property names this rule does not read (decision 29); nothing under src/ needs it`);
        continue;
      }
      if (name === 'addEventListener' || name === 'removeEventListener') {
        const ev = str(list(n, 'arguments')[0]);
        // (4) a view's pointer listener keeps no timer (WP9 review 2, M2): a tap told from a hold by a timer the
        // press does not own outlives the press (a blur, a release elsewhere), so it is the press's (useGated's
        // timer), stopped when the press ends.
        if (viewFile && name === 'addEventListener' && ev !== null && /^pointer/.test(ev)) {
          const timer = timerIn(t, list(n, 'arguments')[1]);
          if (timer) at(t, timer, `${calleeName(timer)} in a view's ${ev} listener: a timer that outlives its press; a tap and a hold are a press's, its timer the press's own (useGated's timer, decision 29)`);
        }
        if (ev === null && !free) at(t, n, `${name} with an event named by an expression: this rule cannot read which event it hears; name it as a literal (decision 29)`);
        else if (ev === 'pointerdown' && name === 'addEventListener' && !free) {
          if (outsideFiles[t.file] !== undefined) usedOutside.add(t.file);
          else at(t, n, "addEventListener('pointerdown'): a control's pointerdown is its onPointerDown, which claims the press (decision 29)");
        }
        continue;
      }
      if (name === 'setAttribute' && !free) {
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
  for (const f of Object.keys(outsideFiles)) if (!usedOutside.has(f)) problems.push(`tools/pointers.ts: OUTSIDE lists ${f}, which adds no pointerdown listener: take it out`);
  for (const f of Object.keys(computed)) if (!usedComputed.has(f)) problems.push(`tools/pointers.ts: COMPUTED lists ${f}, which computes no key for what may be a function: take it out`);
  return problems;
}
