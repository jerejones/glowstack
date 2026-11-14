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
//   (4) No row of a list in the kit is keyed by its map's index alone: a
//       row with something in it that can hold a press (a component, or a
//       handler) is keyed by the list's shape (kit/members.ts's memberKey).
//       A plain element with no handler and no component inside (a band's
//       span drawn on the strip) holds nothing, and may.
//
// What it cannot check: that an id given to a boundary is the right one.
// That is what SUBJECTS's listing, read by a person, is for.

import { field, idText, isFunction, keyName, list, str, SyntaxKind, textOf, unwrap, type Node, type Tree } from './ast.ts';

const K = SyntaxKind;

/** The hooks that make a sender, by file and function: each asks for its subject. */
export const SENDER_HOOKS: Record<string, string> = {
  'src/phone/settings/useLookEdit.ts useLookEdit': 'a look on the house, from its settings screens (Adjust, Eyes up, More settings, a setting): look.change',
  'src/phone/settings/useTryScreen.ts useTryScreen': "a try-on's sentence, from its settings screens: tryon.change {item}",
  'src/studio/useTryEdit.ts useEditSender': "the studio's panel: tryon.change {edit} for a look on the house and its edit, {item} for a new look",
};

/** createSender's callers that are not sender hooks: the factory a hook calls, and the exceptions, each with why. */
export const SENDER_EXCEPTIONS: Record<string, string> = {
  'src/api/live.ts createLive': 'the factory useLive calls with its subject (useLive is the only caller, held below)',
  'src/studio/useBarTry.ts createBarTry': "the command bar's one slot (decision 30): module level, a fixed key (BAR_KEY), no gesture: the one exception decision 31 lists",
  'src/phone/Tonight.tsx useTakeOff': "Tonight's take-offs: completed presses only (a menu's Take off, a swipe's end under no Lease), each naming its look in its value's key; no gesture streams into it",
};

/** The places that open a subject, by file, kind and its id as written: what that id is. */
export const SUBJECTS: Record<string, string> = {
  'src/phone/PhoneShell.tsx look id': "the look of the route (look/:look: Adjust, Eyes up, More settings and a setting's screen; Adjust under Stays on's sheet the same)",
  'src/phone/PhoneShell.tsx setting `${m.query.name ?? \'\'}&${m.query.band ?? \'\'}`': "a setting's screen, inside its look or its sentence: the setting's name and band (a band's color is a position)",
  'src/phone/settings/TryItem.tsx item tryItemOf(shown, named)': "a try-on settings screen's sentence: the item named, or the first, resolved before the boundary ('' while the try-on loads: it sends nothing)",
  'src/phone/TryOn.tsx item l.item': "a try-on's sentence on its screen: its item",
  'src/phone/Tonight.tsx look l.id': "a card or a line on Tonight: its look",
  'src/phone/DashCard.tsx look l.id': 'a card on the dashboard card: its look',
  'src/phone/Dimmers.tsx zone r.zone': "a dimmer's row: its zone",
  'src/studio/Studio.tsx {...panelSubject(subject)}': "the studio's panel: kind edit with the look's id for a look on the house and its edit alike (decision 28's first-change drag keeps its instance), kind item with a new look's item (the bar's leftover too)",
  'src/kit/KitPage.tsx demo "kit"': "/kit's demos: every control sends to the page's own state",
  'src/kit/KitSubjects.tsx demo-part which': "/kit's demo of a boundary whose id changes (kit.test.mjs reads the remount)",
};

const ID_PARAMS = /^(id|item|look|zone|edit|named|subject|target)$/;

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

/** The names a parameter binds, destructuring included. */
function bound(p: Node): string[] {
  const name = field(p, 'name');
  if (!name) return [];
  if (name.kind === K.Identifier) return [idText(name) ?? ''];
  return list(name, 'elements').flatMap((e) => [idText(field(e, 'name')) ?? keyName(field(e, 'propertyName')) ?? '']);
}

export function subjectProblems(files: ReadonlyMap<string, Tree>, hooks: Record<string, string> = SENDER_HOOKS, exceptions: Record<string, string> = SENDER_EXCEPTIONS, subjects: Record<string, string> = SUBJECTS): string[] {
  const problems: string[] = [];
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
