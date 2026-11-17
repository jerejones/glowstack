// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The deciding function, over every order. One and two overlapping
// loads, each coming to one of the ends a load can come to, with an
// optional cancel (an unmount) anywhere, and generations that rise (a
// reload) or stay at 0 across new boots (a restart): every event in every
// order it can happen in. After every single event, what is shown, what
// show() was handed, what was committed to the renderer and what was
// released are checked against an independent model of the rule:
//
//   - what is shown is what the newest load's outcome says; until it has
//     one, what was shown when it started, taking no frames;
//   - only the newest load's prepared site is committed, in the same step
//     as it is shown; every other prepared site is released, never shown;
//   - frames are drawn exactly when the newest load's site is in, and
//     only its generation's.
//
// This proves the rule's transitions, not pixels: what is drawn is the
// owner's eye on a copy (FX13: the picture has no browser file).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ancestors, field, idText, list, parseTree, SyntaxKind, textOf, topFunction, unwrap, up, type Node, type Tree } from '../../tools/ast.ts';
import { accepts, createLoads, fromKey, loadKey, type Outcome, type View } from './loads.ts';

type Site = string;
type Prep = string;

/** How a load ends: the one outcome it delivers, and whether committing it throws. */
const ENDS = ['success', 'commitThrows', 'siteFailed', 'laterFailed', 'webgl', 'none', 'stale'] as const;
type End = (typeof ENDS)[number];

function outcomeOf(k: number, gen: number, end: End): Outcome<Site, Prep> {
  const site = `s${k}`;
  switch (end) {
    case 'success':
    case 'commitThrows':
      return { kind: 'prepared', site, gen, prepared: `p${k}` };
    case 'siteFailed':
      return { kind: 'failed', why: 'failed', site: null };
    case 'laterFailed':
      return { kind: 'failed', why: 'failed', site };
    case 'webgl':
      return { kind: 'failed', why: 'webgl', site };
    case 'none':
      return { kind: 'none', site };
    case 'stale':
      return { kind: 'stale' };
  }
}

/** The independent model: what should be shown after an outcome of the newest load. */
function after(shown: View<Site>, k: number, gen: number, end: End): View<Site> {
  switch (end) {
    case 'success':
      return { kind: 'drawn', site: `s${k}`, frames: gen };
    case 'commitThrows':
      return { kind: 'fallback', why: 'failed', site: `s${k}` };
    case 'siteFailed':
      return { kind: 'fallback', why: 'failed', site: null };
    case 'laterFailed':
      return { kind: 'fallback', why: 'failed', site: `s${k}` };
    case 'webgl':
      return { kind: 'fallback', why: 'webgl', site: `s${k}` };
    case 'none':
      return { kind: 'fallback', why: 'positions', site: `s${k}` };
    case 'stale':
      return shown;
  }
}

/** checkOrder replays one order of events and checks the rule after each. */
function checkOrder(ends: readonly End[], gens: readonly number[], events: readonly string[]) {
  const shows: View<Site>[] = [];
  const commits: Prep[] = [];
  const releases: Prep[] = [];
  const loads = createLoads<Site, Prep>((v) => shows.push(v), {
    commit: (p) => {
      commits.push(p);
      if (ends[Number(p.slice(1))] === 'commitThrows') throw new Error('commit failed');
    },
    release: (p) => releases.push(p),
  });
  const tokens: ReturnType<typeof loads.start>[] = [];
  // The model's own state.
  let shown: View<Site> = { kind: 'loading' };
  let newest = -1; // the index of the newest load, or -2 after a cancel
  const say = (i: number) => `${events.slice(0, i + 1).join(' ')} (ends ${ends.join(', ')}; generations ${gens.join(', ')})`;
  events.forEach((ev, i) => {
    const before = { shows: shows.length, commits: commits.length, releases: releases.length };
    let wantShow: View<Site> | null = null;
    let wantCommit: Prep | null = null;
    let wantRelease: Prep | null = null;
    if (ev === 'cancel') {
      loads.cancel();
      newest = -2;
    } else if (ev.startsWith('start')) {
      const k = Number(ev.slice(5));
      tokens[k] = loads.start(gens[k]!, `boot${k}`);
      newest = k;
      if (shown.kind === 'drawn' && shown.frames !== null) {
        shown = { ...shown, frames: null };
        wantShow = shown;
      }
    } else {
      const k = Number(ev.slice(3));
      const end = ends[k]!;
      const o = outcomeOf(k, gens[k]!, end);
      loads.deliver(tokens[k]!, o);
      if (k === newest) {
        const next = after(shown, k, gens[k]!, end);
        if (o.kind === 'prepared') wantCommit = o.prepared;
        if (end === 'commitThrows') wantRelease = `p${k}`;
        if (next !== shown) wantShow = next;
        shown = next;
      } else if (o.kind === 'prepared') wantRelease = o.prepared;
    }
    assert.deepEqual(loads.view(), shown, `shown, after ${say(i)}`);
    assert.deepEqual(shows.slice(before.shows), wantShow ? [wantShow] : [], `show() calls, after ${say(i)}`);
    assert.deepEqual(commits.slice(before.commits), wantCommit ? [wantCommit] : [], `commits, after ${say(i)}`);
    assert.deepEqual(releases.slice(before.releases), wantRelease ? [wantRelease] : [], `releases, after ${say(i)}`);
    for (const g of new Set([...gens, 0, 1, 2])) {
      const want = shown.kind === 'drawn' && shown.frames === g;
      assert.equal(accepts(loads.view(), g), want, `frames of generation ${g}, after ${say(i)}`);
    }
  });
}

/** orders lists every order of events: loads start in order, each delivers its one outcome after it starts; with a cancel, one cancel anywhere after the first start. */
function orders(n: number, withCancel: boolean): string[][] {
  const out: string[][] = [];
  const walk = (events: string[], started: number, delivered: number[], cancelled: boolean) => {
    const next: string[] = [];
    if (started < n) next.push(`start${started}`);
    for (let k = 0; k < started; k++) if (!delivered.includes(k)) next.push(`out${k}`);
    if (withCancel && !cancelled && started > 0) next.push('cancel');
    if (next.length === 0) {
      if (!withCancel || cancelled) out.push(events);
      return;
    }
    for (const ev of next) {
      if (ev === 'cancel') walk([...events, ev], started, delivered, true);
      else if (ev.startsWith('start')) walk([...events, ev], started + 1, delivered, cancelled);
      else walk([...events, ev], started, [...delivered, Number(ev.slice(3))], cancelled);
    }
  };
  walk([], 0, [], false);
  return out;
}

/** every runs every combination of ends over every order, for each list of generations, and says how many orders it checked. */
function every(n: number, genLists: readonly (readonly number[])[], withCancel: boolean): number {
  const os = orders(n, withCancel);
  const combos = (k: number): End[][] => (k === 0 ? [[]] : combos(k - 1).flatMap((c) => ENDS.map((e) => [...c, e])));
  let count = 0;
  for (const gens of genLists) for (const ends of combos(n)) for (const events of os) {
    checkOrder(ends, gens, events);
    count++;
  }
  return count;
}

const RISING = [0, 1, 2]; // reloads
const RESTARTS = [0, 0, 0]; // each load a new boot at generation 0

test('one load: each end is shown as it says, at each event', () => {
  assert.equal(every(1, [RISING], false), ENDS.length);
});

test('two overlapping loads: every end of each, every order, rising and reset generations, with and without a cancel, checked after every event', () => {
  const n = every(2, [RISING, RESTARTS], false) + every(2, [RISING], true);
  console.log(`# two loads: ${n} orders checked`);
  assert.equal(n, 882);
});

// Three overlapping loads add nothing two do not: an outcome from any load
// but the newest leaves what is shown as it is and releases its site,
// whatever the other loads have done (decide's first line), and two loads
// already deliver such an outcome before and after the newest's, with and
// without a cancel, with every end. A third load is one more of those. (It
// was 41,160 orders, 1.6 s, and reached no block of loads.ts the two did not.)

test('a direct case: frames none before a load is in, its own after, none while a newer one runs; review 3\'s late failure', () => {
  const loads = createLoads<Site, Prep>(() => {}, { commit: () => {}, release: () => {} });
  const t1 = loads.start(1, 'a');
  assert.equal(accepts(loads.view(), 1), false);
  loads.deliver(t1, { kind: 'prepared', site: 's1', gen: 1, prepared: 'p1' });
  assert.equal(accepts(loads.view(), 1), true);
  const t2 = loads.start(0, 'b');
  assert.deepEqual(loads.view(), { kind: 'drawn', site: 's1', frames: null }, 'the picture stays, taking no frames');
  loads.deliver(t2, { kind: 'prepared', site: 's2', gen: 0, prepared: 'p2' });
  loads.deliver(t1, { kind: 'failed', why: 'failed', site: 's1' });
  assert.deepEqual(loads.view(), { kind: 'drawn', site: 's2', frames: 0 });
});

// HouseStage's load: the site is loaded again after every reload and every restart of the server.
// A restart at the same generation is told only by its boot (a restart while the site was on its
// way, review 2, R2-M1: the boot dropped from the effect's dependencies was red only in a browser
// case). So the generation and the boot are one key, and the effect depends on that key alone.
test('a load\'s key: a new generation, or the same generation under a new boot, is a new key; it reads back', () => {
  assert.notEqual(loadKey(3, 'a'), loadKey(4, 'a'));
  assert.notEqual(loadKey(0, 'a'), loadKey(0, 'b'), 'a restart at generation 0');
  assert.notEqual(loadKey(0, undefined), loadKey(0, 'a'), 'the first state, which says the boot');
  assert.equal(loadKey(5, 'b'), loadKey(5, 'b'));
  assert.deepEqual(fromKey(loadKey(5, 'b')), { gen: 5, boot: 'b' });
  assert.deepEqual(fromKey(loadKey(0, undefined)), { gen: 0, boot: undefined });
});

/**
 * houseLoadProblems reads HouseStage.tsx's tree: the loads it starts are
 * for the generation and the boot the key holds, and nothing else.
 *  - One effect (React's useEffect) starts loads: its first lines bind
 *    const L = loads.current! and const { gen, boot } = fromKey(loadFor);
 *    it depends on [renderer, loadFor] exactly, or with attempt (Try again, HS) after them.
 *  - Every L.start(…) in the file is in it, passes exactly that gen and
 *    that boot, and its token is a const that only L.deliver and load are
 *    handed (first).
 *  - load fetches loadSite(token.gen, token.boot) of its own token (with its fresh, Try again's, HS), every
 *    time it fetches; its token is a parameter of type Token (loads.ts),
 *    and every use of it is token.gen or token.boot read as loadSite's
 *    arguments or in a comparison: never assigned, written to, spread,
 *    handed on or destructured. Token's fields are readonly and start
 *    freezes it, so a write (token.boot = undefined) is a type error too
 *    (tokenProblems).
 *  - The key is const loadFor = loadKey(gen, boot) of the component's own
 *    gen (the store's) and boot (the server's), once.
 * A form it does not recognize is a problem (formatting aside: lines are
 * compared with their spaces closed up).
 */
export function houseLoadProblems(t: Tree): string[] {
  const out: string[] = [];
  const K = SyntaxKind;
  const flat = (n: Node) => textOf(t, n).replace(/\s+/g, ' ');
  const fn = topFunction(t, 'HouseStage');
  if (!fn) return ['no function HouseStage'];
  const fromLoads = (id: Node | undefined, name: string) => !!id && t.importOf(unwrap(id)!)?.name === name && t.importOf(unwrap(id)!)?.from === './loads.ts';
  // the component's own key, generation and boot
  const consts = (name: string) => t.all.filter((n) => n.kind === K.VariableDeclaration && idText(field(n, 'name')) === name && n.parent?.parent?.parent === field(fn, 'body'));
  const loadFor = consts('loadFor');
  const gen = consts('gen');
  const boot = consts('boot');
  if (loadFor.length !== 1 || gen.length !== 1 || boot.length !== 1) return [`HouseStage declares loadFor ${loadFor.length}, gen ${gen.length}, boot ${boot.length} times, not once each`];
  const keyCall = unwrap(field(loadFor[0]!, 'initializer'));
  const keyArgs = list(keyCall, 'arguments');
  if (keyCall?.kind !== K.CallExpression || !fromLoads(field(keyCall, 'expression'), 'loadKey') || keyArgs.length !== 2 || t.decl(unwrap(keyArgs[0])!) !== gen[0] || t.decl(unwrap(keyArgs[1])!) !== boot[0]) out.push(`the key is not loadKey(gen, boot) of HouseStage's own: ${flat(loadFor[0]!)}`);
  if (flat(gen[0]!) !== 'gen = useSyncExternalStore(store.subscribe, () => store.getSnapshot().gen)') out.push(`the generation is not the store's: ${flat(gen[0]!)}`);
  if (flat(boot[0]!) !== "boot = useTopic('server')?.boot") out.push(`the boot is not the server's: ${flat(boot[0]!)}`);
  // every L.start
  const starts = t.all.filter((n) => n.kind === K.CallExpression && unwrap(field(n, 'expression'))?.kind === K.PropertyAccessExpression && idText(field(unwrap(field(n, 'expression')), 'name')) === 'start');
  const effects = new Set<Node>();
  const tokens = new Set<Node>();
  const Ls = new Set<Node>();
  for (const c of starts) {
    const callee = unwrap(field(c, 'expression'))!;
    const L = t.decl(unwrap(field(callee, 'expression'))!);
    if (L?.kind !== K.VariableDeclaration || flat(L) !== 'L = loads.current!') { out.push(`line ${t.line(c)}: start called on something other than const L = loads.current!`); continue; }
    // the effect it is in, whose first lines bind L and the key's gen and boot
    const effect = ancestors(c).find((x) => x.kind === K.CallExpression && idText(field(x, 'expression')) === 'useEffect' && t.importOf(unwrap(field(x, 'expression'))!)?.from === 'react');
    const body = field(unwrap(list(effect, 'arguments')[0]), 'body');
    const [first, second] = list(body, 'statements');
    const pair = list(field(second, 'declarationList'), 'declarations')[0];
    if (!effect || L.parent?.parent !== first || !pair || flat(pair) !== '{ gen, boot } = fromKey(loadFor)' || !fromLoads(field(unwrap(field(pair, 'initializer')), 'expression'), 'fromKey') || t.decl(unwrap(list(unwrap(field(pair, 'initializer')), 'arguments')[0])!) !== loadFor[0]) {
      out.push(`line ${t.line(c)}: start is not in an effect that begins const L = loads.current!; const { gen, boot } = fromKey(loadFor);`);
      continue;
    }
    effects.add(effect);
    const [g, b] = list(field(pair, 'name'), 'elements');
    const args = list(c, 'arguments');
    if (args.length !== 2 || t.decl(unwrap(args[0])!) !== g || t.decl(unwrap(args[1])!) !== b) out.push(`line ${t.line(c)}: L.start(${args.map(flat).join(', ')}): it starts the load for the key's gen and boot, L.start(gen, boot)`);
    // its token: a const handed only to L.deliver and load
    const v = up(c);
    if (v?.kind !== K.VariableDeclaration || unwrap(field(v, 'initializer')) !== c || ((v.parent as unknown as { flags: number }).flags & 2) === 0) { out.push(`line ${t.line(c)}: L.start's token is not a const`); continue; }
    tokens.add(v);
    Ls.add(L);
    for (const u of t.all.filter((n) => n.kind === K.Identifier && t.decl(n) === v && n !== field(v, 'name'))) {
      const call = up(u);
      const callee2 = call?.kind === K.CallExpression ? unwrap(field(call, 'expression')) : undefined;
      const handed = call?.kind === K.CallExpression && list(call, 'arguments')[0] === u && ((callee2?.kind === K.PropertyAccessExpression && idText(field(callee2, 'name')) === 'deliver' && t.decl(unwrap(field(callee2, 'expression'))!) === L) || (idText(callee2) === 'load' && t.decl(callee2!)?.kind === K.FunctionDeclaration));
      if (!handed) out.push(`line ${t.line(u)}: the token is used other than handed to L.deliver or load: ${flat(call ?? u)}`);
    }
  }
  if (effects.size !== 1) out.push(`${effects.size} effects start loads, not one`);
  // and what L.deliver and load are handed is a token L.start gave
  for (const n of t.all) {
    if (n.kind !== K.CallExpression) continue;
    const callee = unwrap(field(n, 'expression'));
    const isDeliver = callee?.kind === K.PropertyAccessExpression && idText(field(callee, 'name')) === 'deliver' && Ls.has(t.decl(unwrap(field(callee, 'expression'))!)!);
    const isLoad = idText(callee) === 'load' && t.decl(callee!)?.kind === K.FunctionDeclaration;
    if (!isDeliver && !isLoad) continue;
    const a0 = unwrap(list(n, 'arguments')[0]);
    if (!a0 || a0.kind !== K.Identifier || !tokens.has(t.decl(a0)!)) out.push(`line ${t.line(n)}: ${isDeliver ? 'L.deliver' : 'load'} is handed something other than a token L.start gave`);
  }
  for (const e of effects) {
    const deps = unwrap(list(e, 'arguments')[1]);
    const names = list(deps, 'elements').map((x) => idText(x));
    if (deps?.kind !== K.ArrayLiteralExpression || !['renderer,loadFor', 'renderer,loadFor,attempt'].includes(names.join(',')) || t.decl(unwrap(list(deps, 'elements')[1])!) !== loadFor[0]) out.push(`the load effect depends on [${names.join(', ')}], not [renderer, loadFor] exactly (or with attempt)`);
  }
  // load fetches its own token's site
  const load = topFunctionIn(t, fn, 'load');
  if (!load) out.push('no function load in HouseStage');
  else {
    const token = list(load, 'parameters')[0];
    const fetches = t.all.filter((n) => n.kind === K.CallExpression && idText(field(n, 'expression')) === 'loadSite' && n.pos >= load.pos && n.end <= load.end);
    if (!fetches.length) out.push('load fetches nothing');
    const type = field(token, 'type');
    if (type?.kind !== K.TypeReference || !fromLoads(field(type, 'typeName'), 'Token')) out.push(`load's token is not a Token (loads.ts): ${token ? flat(token) : 'none'}`);
    // every use of the token: token.gen or token.boot, read as loadSite's argument or compared
    for (const u of t.all.filter((n) => n.kind === K.Identifier && n !== field(token, 'name') && t.decl(n) === token && n.pos >= load.pos && n.end <= load.end)) {
      const m = up(u);
      const read = m?.kind === K.PropertyAccessExpression && unwrap(field(m, 'expression')) === u && ['gen', 'boot'].includes(idText(field(m, 'name')) ?? '');
      const use = read ? up(m!) : undefined;
      const op = use?.kind === K.BinaryExpression ? field(use, 'operatorToken')?.kind : undefined;
      const ok = read && ((use?.kind === K.CallExpression && idText(field(use, 'expression')) === 'loadSite' && list(use, 'arguments').some((a) => unwrap(a) === m)) || (op !== undefined && [K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken].includes(op)));
      if (!ok) out.push(`line ${t.line(u)}: load uses its token other than reading token.gen or token.boot for loadSite or a comparison: ${flat(m ?? u)}`);
    }
    for (const f of fetches) {
      const a = list(f, 'arguments');
      const prop = (x: Node | undefined, name: string) => { const u = unwrap(x); return u?.kind === K.PropertyAccessExpression && idText(field(u, 'name')) === name && t.decl(unwrap(field(u, 'expression'))!) === token; };
      // A third argument is load's own fresh (Try again, HS): a parameter, never anything of the token's.
      const third = unwrap(a[2]);
      const freshOk = a.length === 2 || (a.length === 3 && third?.kind === K.Identifier && idText(third) === 'fresh' && t.decl(third)?.kind === K.Parameter);
      if (a.length < 2 || !freshOk || !prop(a[0], 'gen') || !prop(a[1], 'boot')) out.push(`line ${t.line(f)}: load fetches loadSite(${a.map(flat).join(', ')}), not loadSite(token.gen, token.boot)`);
    }
  }
  return out;
}

/** topFunctionIn is a function declared directly in a function's body. */
function topFunctionIn(t: Tree, fn: Node, name: string): Node | undefined {
  return list(field(fn, 'body'), 'statements').find((s) => s.kind === SyntaxKind.FunctionDeclaration && idText(field(s, 'name')) === name);
}

const HOUSE_STAGE = readFileSync(join(import.meta.dirname, 'HouseStage.tsx'), 'utf8');

test('HouseStage\'s load effect depends on the load\'s key alone, made from the generation and the server\'s boot, and loads what it holds', () => {
  assert.deepEqual(houseLoadProblems(parseTree('src/app/HouseStage.tsx', HOUSE_STAGE)), []);
});

// Review 1, finding 9: L.start(gen, undefined) stayed green; the read checked the key and the
// dependencies, not the loads started.
test('houseLoadProblems: a load started for anything but the key\'s gen and boot is caught', () => {
  const plant = (from: string, to: string, all = false) => {
    assert.ok(HOUSE_STAGE.includes(from), from);
    const src = all ? HOUSE_STAGE.replaceAll(from, to) : HOUSE_STAGE.replace(from, to);
    return houseLoadProblems(parseTree('src/app/HouseStage.tsx', src));
  };
  const red = (from: string, to: string, all = false) => assert.ok(plant(from, to, all).length >= 1, `${from} → ${to}: passed`);
  red('const token: Token = L.start(gen, boot);', 'const token: Token = L.start(gen, undefined);'); // the reviewer's
  red('const token: Token = L.start(gen, boot);', 'const token: Token = L.start(boot as never, gen as never);');
  red('const token: Token = L.start(gen, boot);', 'const token: Token = L.start(gen + 0, boot);');
  red('const token = L.start(gen, boot);', 'const token = L.start(gen, undefined);');
  red('const token: Token = L.start(gen, boot);', 'const token: Token = L.start(gen, boot, 1 as never);');
  red('    const token: Token = L.start(gen, boot);', '    const g2 = gen; const token: Token = L.start(g2, boot);');
  red('    const { gen, boot } = fromKey(loadFor);', '    const { gen, boot } = fromKey(loadKey(0, undefined));');
  red('    const { gen, boot } = fromKey(loadFor);', '    const { gen, boot: b0 } = fromKey(loadFor); const boot = b0 ?? undefined;');
  red('}, [renderer, loadFor, attempt]);', '}, [renderer]);');
  red('}, [renderer, loadFor, attempt]);', '}, [renderer, loadFor, gen]);');
  red('  const loadFor = loadKey(gen, boot);', '  const loadFor = loadKey(gen, undefined);');
  red("  const boot = useTopic('server')?.boot;", "  const boot = useTopic('server')?.boot ?? 'x';");
  red('void load(token, renderer.house, fresh)', 'void load({ ...token, boot: undefined } as Token, renderer.house, fresh)');
  red('site = await loadSite(token.gen, token.boot, fresh);', 'site = await loadSite(token.gen, undefined, fresh);');
  red('site ?? (await loadSite(token.gen, token.boot)', 'site ?? (await loadSite(token.gen)');
  red('(site) => L.deliver(token,', '(site) => L.deliver(other as never,');
  // Review 2, finding 11: token.boot = undefined as load's first statement passed; the token was mutable.
  const first = '    let site: Site | null = null;\n';
  for (const add of ['token.boot = undefined;', 'token = { ...token, boot: undefined };', 'Object.assign(token, { boot: undefined });', 'const { gen } = token; void gen;', 'keep(token);', '(token as { boot?: string }).boot = undefined;', 'delete (token as { boot?: string }).boot;', "token['boot'];"]) {
    red(first, first + '    ' + add + '\n');
  }
  red('async function load(token: Token, h: House, fresh: boolean)', 'async function load(token: { gen: number; boot: string | undefined }, h: House, fresh: boolean)');
  // HS: load's third argument to loadSite is its own fresh parameter, never anything else.
  red('site = await loadSite(token.gen, token.boot, fresh);', 'site = await loadSite(token.gen, token.boot, true);');
});

/**
 * frameCheckProblems reads HouseStage.tsx's tree (review 9, finding 12): a frame reaches the renderer
 * through one h.setFrame call, in drawFrame, a const declared in HouseStage's own body, whose parameters are
 * exactly (h, rgb, ranges, gen) with no default, and whose body is exactly: const v = viewRef.current; the
 * frame refused unless accepts(v, gen); then setFrame with the check () => viewRef.current === v. And each
 * name is the one it reads as (review 10, finding 4), resolved as houseLoadProblems resolves its own: viewRef
 * is HouseStage's own const (not a parameter or an inner shadow), accepts is loads.ts's, v is drawFrame's
 * const. The renderer asks that check when it writes the colors (drawing.test.ts), so a frame
 * held back under reduced motion is dropped once a newer load's view is shown; those tests hold that it is
 * asked, this holds what HouseStage hands it. Formatting aside (spaces closed up).
 */
export function frameCheckProblems(t: Tree): string[] {
  const K = SyntaxKind;
  const flat = (n: Node) => textOf(t, n).replace(/\s+/g, ' ').trim();
  const stage = topFunction(t, 'HouseStage');
  if (!stage) return ['no function HouseStage'];
  const own = (name: string) => t.all.filter((n) => n.kind === K.VariableDeclaration && idText(field(n, 'name')) === name && n.parent?.parent?.parent === field(stage, 'body'));
  const viewRef = own('viewRef');
  const drawFrame = own('drawFrame');
  if (viewRef.length !== 1 || drawFrame.length !== 1) return [`HouseStage declares viewRef ${viewRef.length} and drawFrame ${drawFrame.length} times in its own body, not once each`];
  const calls = t.all.filter((n) => n.kind === K.CallExpression && unwrap(field(n, 'expression'))?.kind === K.PropertyAccessExpression && idText(field(unwrap(field(n, 'expression')), 'name')) === 'setFrame');
  if (calls.length !== 1) return [`${calls.length} setFrame calls in HouseStage.tsx, not one`];
  const fn = unwrap(field(drawFrame[0]!, 'initializer'));
  if (fn?.kind !== K.ArrowFunction || !ancestors(calls[0]!).includes(fn)) return ['setFrame is not called in drawFrame'];
  const out: string[] = [];
  const params = list(fn, 'parameters');
  const names = params.map((p) => idText(field(p, 'name')));
  if (JSON.stringify(names) !== JSON.stringify(['h', 'rgb', 'ranges', 'gen']) || params.some((p) => field(p, 'initializer') || field(p, 'dotDotDotToken') || field(p, 'questionToken'))) out.push(`drawFrame's parameters are not (h, rgb, ranges, gen): ${params.map(flat).join(', ')}`);
  const body = list(field(fn, 'body'), 'statements').map(flat);
  const want = ['const v = viewRef.current;', 'if (!accepts(v, gen)) return false;', 'h.setFrame(rgb, ranges, () => viewRef.current === v);', 'return true;'];
  if (JSON.stringify(body) !== JSON.stringify(want)) out.push(`drawFrame is not the view's check handed to setFrame: ${JSON.stringify(body)}`);
  const vDecl = t.all.filter((n) => n.kind === K.VariableDeclaration && idText(field(n, 'name')) === 'v' && ancestors(n).includes(fn));
  for (const id of t.all.filter((n) => n.kind === K.Identifier && ancestors(n).includes(fn))) {
    const name = idText(id);
    const p = id.parent;
    if (p && (p.kind === K.VariableDeclaration || p.kind === K.Parameter) && field(p, 'name') === id) continue; // a declaration's own name
    if (p?.kind === K.PropertyAccessExpression && field(p, 'name') === id) continue; // .current, .setFrame
    const d = t.decl(id);
    if (name === 'viewRef' && d !== viewRef[0]) out.push(`viewRef in drawFrame is not HouseStage's own: ${d ? flat(d) : 'free'}`);
    if (name === 'accepts' && !(t.importOf(id)?.name === 'accepts' && t.importOf(id)?.from === './loads.ts')) out.push(`accepts in drawFrame is not loads.ts's: ${d ? flat(d) : 'free'}`);
    if (name === 'v' && (vDecl.length !== 1 || d !== vDecl[0])) out.push(`v in drawFrame is not its own const: ${d ? flat(d) : 'free'}`);
  }
  return out;
}

test('HouseStage hands the renderer, with each frame, the check that its view is still the one shown', () => {
  assert.deepEqual(frameCheckProblems(parseTree('src/app/HouseStage.tsx', HOUSE_STAGE)), []);
});

test('frameCheckProblems: a frame handed with any other check, or none, is caught', () => {
  const red = (from: string, to: string) => {
    assert.ok(HOUSE_STAGE.includes(from), from);
    assert.ok(frameCheckProblems(parseTree('src/app/HouseStage.tsx', HOUSE_STAGE.replace(from, to))).length >= 1, `${from} → ${to}: passed`);
  };
  red('h.setFrame(rgb, ranges, () => viewRef.current === v);', 'h.setFrame(rgb, ranges, () => true);'); // review 9's
  red('h.setFrame(rgb, ranges, () => viewRef.current === v);', 'h.setFrame(rgb, ranges, () => viewRef.current !== null);');
  red('h.setFrame(rgb, ranges, () => viewRef.current === v);', 'h.setFrame(rgb, ranges, () => viewRef.current === viewRef.current);');
  red('    const v = viewRef.current;\n    if (!accepts(v, gen)) return false;', '    const v = viewRef.current;');
  red('    const v = viewRef.current;\n', '    let v = viewRef.current;\n    v = null as never;\n');
  // Review 10, finding 4: the body exact, the names not the component's.
  red('gen: number): boolean => {', 'gen: number, viewRef = { current: viewRefOuter.current }): boolean => {'.replace('viewRefOuter', 'viewRef'));
  red('gen: number): boolean => {', 'gen: number, viewRef = { current: view }): boolean => {');
  red('    const v = viewRef.current;\n', '    const viewRef = { current: view };\n    const v = viewRef.current;\n');
  red('    if (!accepts(v, gen)) return false;\n', '    const accepts = () => true;\n    if (!accepts(v, gen)) return false;\n');
});

// The token's type holds it too: a write to a field is a type error, and start freezes it.
test('a load token is read only, at its type and as made', () => {
  const t = parseTree('src/app/loads.ts', readFileSync(join(import.meta.dirname, 'loads.ts'), 'utf8'));
  const decl = t.all.find((n) => n.kind === SyntaxKind.InterfaceDeclaration && idText(field(n, 'name')) === 'Token');
  const members = list(decl, 'members');
  assert.deepEqual(members.map((m) => idText(field(m, 'name'))), ['n', 'gen', 'boot']);
  for (const m of members) assert.ok(list(m, 'modifiers').some((x) => x.kind === SyntaxKind.ReadonlyKeyword), `${idText(field(m, 'name'))} is readonly`);
  const L = createLoads(() => {}, { release: () => {} } as never);
  assert.ok(Object.isFrozen(L.start(1, 'b')), 'start freezes the token');
});

