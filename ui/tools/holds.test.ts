// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Tests that hold a request (decision 28, item 5; review 4 of WP8, M2): a
// browser test holds the answer, never the request. A command held before
// the server sees it ages against the server's freshness deadline, which
// no page clock moves, so a read could fail on correct code. So every
// command interception goes through the harness's commandAnswer (and an
// asset's through holdAnswer): fetched at once, answered on release, or a
// refusal the server never sees. This holds every test file to it: none
// routes a command path itself, and none continues a request (a held
// request let go later reaches its server late). And a release waits for a
// fresh pong once the page's clock runs (review 5 of WP8, M3), which the
// harness can see only through its own paused: no test file stops or
// starts a page's clock itself.
//
// And a read that depends on a command staying unanswered holds it with
// the page's clock stopped (WP7 review 7, M3): a held answer with the
// clock running is settled unconfirmed by the transport's confirm timer
// after 5 s, rightly, and the read then fails on correct code. So every
// commandAnswer that holds (hold: true, read through a conditional or a
// const; a form the rule cannot read counts as a hold) is made inside the
// callback of paused(page, fn, { live: true }), or in the statement just
// before that paused (the route is set, nothing is pressed yet), and every
// release of it is in that callback. An asset's hold (holdAnswer: a font, a chunk) is
// not under this rule: no confirm timer runs on it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ancestors, field, idText, list, parseTrees, SyntaxKind as K, type Node, type Tree } from './ast.ts';

const E2E = new URL('../e2e/', import.meta.url).pathname;

/** problems lists, for one test file's source, each route of a command path and each continue. */
export function problems(source: string): string[] {
  const out: string[] = [];
  source.split('\n').forEach((line, i) => {
    if (/\broute\(\s*[^,]*\bdo(\\?\/|\/)/.test(line)) out.push(`${i + 1}: a route of a command path: use commandAnswer (harness.mjs)`);
    if (/\.continue\(/.test(line)) out.push(`${i + 1}: a request continued: hold its answer instead (holdAnswer or commandAnswer, harness.mjs)`);
    if (/\bclock\.(pauseAt|resume)\(/.test(line)) out.push(`${i + 1}: the page's clock stopped or started by hand: use paused (harness.mjs)`);
  });
  return out;
}

/** isHold: whether a commandAnswer form holds the answer, as far as it can be read (unread: a hold). */
function isHold(t: Tree, e: Node | undefined, seen = new Set<Node>()): boolean {
  if (!e || seen.has(e)) return true;
  seen.add(e);
  if (e.kind === K.ParenthesizedExpression) return isHold(t, field(e, 'expression'), seen);
  if (e.kind === K.ObjectLiteralExpression) {
    return list(e, 'properties').some((p) => {
      const name = idText(field(p, 'name'));
      if (p.kind === K.SpreadAssignment) return isHold(t, field(p, 'expression'), seen);
      return name === 'hold' && field(p, 'initializer')?.kind !== K.FalseKeyword;
    });
  }
  if (e.kind === K.ConditionalExpression) return isHold(t, field(e, 'whenTrue'), seen) || isHold(t, field(e, 'whenFalse'), seen);
  if (e.kind === K.Identifier) {
    const d = t.decl(e);
    return d?.kind === K.VariableDeclaration ? isHold(t, field(d, 'initializer'), seen) : true;
  }
  return true;
}

/** The callback of a paused(page, fn, { live: true }) that n is inside, or null. */
function pausedLive(t: Tree, n: Node): Node | null {
  for (const a of ancestors(n)) {
    const call = a.parent;
    if (!call || call.kind !== K.CallExpression || idText(field(call, 'expression')) !== 'paused') continue;
    const args = list(call, 'arguments');
    if (args[1] !== a) continue;
    if (/\blive\s*:\s*true\b/.test(args[2] ? args[2].getText(t.sf) : '')) return a;
  }
  return null;
}

/** The callback of a live paused in the statement right after the one that declares decl, or null. */
function pausedNext(t: Tree, decl: Node): Node | null {
  const stmt = ancestors(decl).find((a) => a.kind === K.VariableStatement);
  const block = stmt?.parent;
  if (!stmt || !block) return null;
  const sts = list(block, 'statements');
  const next = sts[sts.indexOf(stmt) + 1];
  if (!next) return null;
  // The paused call in it: its callback, when it is live.
  const visit = (n: Node): Node | null => {
    if (n.kind === K.CallExpression && idText(field(n, 'expression')) === 'paused') {
      const args = list(n, 'arguments');
      return args[1] && /\blive\s*:\s*true\b/.test(args[2] ? args[2].getText(t.sf) : '') ? args[1] : null;
    }
    let found: Node | null = null;
    n.forEachChild((c) => {
      found ??= visit(c);
      return undefined;
    });
    return found;
  };
  return visit(next);
}

/**
 * A hold made in a helper (const hold = async () => { … commandAnswer … }) called only inside live paused
 * callbacks: the helper itself, where its releases must be; null when a call of it is outside one.
 */
function helperInPaused(t: Tree, n: Node): Node | null {
  const fn = ancestors(n).find((a) => a.kind === K.ArrowFunction || a.kind === K.FunctionExpression);
  const decl = fn?.parent;
  const name = decl?.kind === K.VariableDeclaration ? idText(field(decl, 'name')) : null;
  if (!fn || !name) return null;
  const calls = t.all.filter((c) => c.kind === K.CallExpression && idText(field(c, 'expression')) === name && t.decl(field(c, 'expression')!) === decl);
  return calls.length > 0 && calls.every((c) => pausedLive(t, c) !== null) ? fn : null;
}

/** heldProblems: each held command answer made, or released, outside a live paused callback. */
export function heldProblems(file: string, source: string): string[] {
  const [t] = parseTrees([[file, source]]);
  if (!t) return [];
  const out: string[] = [];
  for (const n of t.all) {
    if (n.kind !== K.CallExpression || idText(field(n, 'expression')) !== 'commandAnswer') continue;
    if (!isHold(t, list(n, 'arguments')[2])) continue;
    const at = t.line(n);
    // Its holder: const h = await commandAnswer(…).
    let decl: Node | undefined = n.parent;
    while (decl && decl.kind === K.AwaitExpression) decl = decl.parent;
    const cb = pausedLive(t, n) ?? (decl ? pausedNext(t, decl) : null) ?? helperInPaused(t, n);
    if (!cb) {
      out.push(`${at}: a command's answer held outside paused(page, fn, { live: true }): the confirm timer settles it unconfirmed after 5 s (harness.mjs)`);
      continue;
    }
    // Every h.release() is in the same callback.
    const name = decl?.kind === K.VariableDeclaration ? idText(field(decl, 'name')) : null;
    if (!name) {
      out.push(`${at}: a held answer with no name to release it by: hold it as const h = await commandAnswer(…)`);
      continue;
    }
    for (const r of t.all) {
      if (r.kind !== K.PropertyAccessExpression || idText(field(r, 'name')) !== 'release' || idText(field(r, 'expression')) !== name) continue;
      if (t.decl(field(r, 'expression')!) !== decl) continue;
      if (r.pos < cb.pos || r.end > cb.end) out.push(`${t.line(r)}: ${name}.release() outside the paused callback its hold was made in (line ${at})`);
    }
  }
  return out;
}

test('a held command answer is made and released inside paused(…, { live: true }); a refusal or a lost answer need not be', () => {
  const inside = "await paused(page, async () => { const h = await commandAnswer(page, 'tryon.change', { hold: true }); await go(); await h.release(); }, { live: true });";
  assert.deepEqual(heldProblems('a.mjs', inside), []);
  assert.match(heldProblems('a.mjs', "const h = await commandAnswer(page, 'tryon.change', { hold: true }); await h.release();").join(), /held outside paused/);
  assert.match(heldProblems('a.mjs', "await paused(page, async () => { const h = await commandAnswer(page, 'x', { hold: true }); await h.release(); });").join(), /held outside paused/, 'a paused without live');
  assert.match(heldProblems('a.mjs', "let h; await paused(page, async () => { h = await commandAnswer(page, 'x', { hold: true }); }, { live: true }); await h.release();").join(), /no name to release it by/);
  assert.match(heldProblems('a.mjs', "const run = async () => { const h = await commandAnswer(page, 'x', { hold: true }); return h; }; await paused(page, async () => { const h = await commandAnswer(page, 'x', { hold: true }); }, { live: true });").join(), /held outside paused/);
  // Made in the statement just before the live paused, released inside it: the route is set, nothing pressed yet.
  assert.deepEqual(heldProblems('a.mjs', "const h = await commandAnswer(page, 'x', { hold: true }); const read = await paused(page, async () => { await press(); await h.release(); }, { live: true });"), []);
  assert.match(heldProblems('a.mjs', "const h = await commandAnswer(page, 'x', { hold: true }); await press(); await paused(page, async () => { await h.release(); }, { live: true });").join(), /held outside paused/, 'a press between the hold and the paused');
  assert.match(heldProblems('a.mjs', "const h = await commandAnswer(page, 'x', { hold: true }); await paused(page, async () => { await press(); }, { live: true }); await h.release();").join(), /h\.release\(\) outside the paused callback/);
  // The form read through a conditional and a const; a form it cannot read is a hold.
  assert.match(heldProblems('a.mjs', "const form = ok ? { hold: true } : { hold: true, refuse }; const h = await commandAnswer(page, 'x', form);").join(), /held outside paused/);
  assert.match(heldProblems('a.mjs', "const h = await commandAnswer(page, 'x', makeForm());").join(), /held outside paused/);
  // A helper that holds, called only inside live paused callbacks, its release inside it; called outside one, a problem.
  const helper = "const hold = async () => { const h = await commandAnswer(page, 'x', { hold: true }); return { answer: () => h.release() }; };";
  assert.deepEqual(heldProblems('a.mjs', `${helper} await paused(page, async () => { const first = await hold(); await first.answer(); }, { live: true });`), []);
  assert.match(heldProblems('a.mjs', `${helper} await paused(page, async () => { await hold(); }, { live: true }); await hold();`).join(), /held outside paused/);
  // Not holds: a refusal at once, a lost answer, an unsent request.
  assert.deepEqual(heldProblems('a.mjs', "await commandAnswer(page, 'x', { refuse: { code: 'busy', text: 'no' } }); await commandAnswer(page, 'x', { lost: true }); const refuse = { refuse: { code: 'busy', text: 'no' } }; await commandAnswer(page, 'x', refuse); await commandAnswer(page, 'x', { unsent: true });"), []);
});

test('every held command answer in every test file is made and released inside a live paused', () => {
  const files = readdirSync(E2E, { recursive: true }).map(String).filter((f) => /\.test\.mjs$/.test(f));
  const bad = files.flatMap((f) => heldProblems(`e2e/${f}`, readFileSync(join(E2E, f), 'utf8')).map((p) => `e2e/${f}:${p}`));
  assert.deepEqual(bad, []);
});

test('the rule finds a command routed, a request continued, and a clock stopped by hand', () => {
  assert.equal(problems("await page.route(/\\/do\\/tryon\\.change$/, (r) => r.abort());").length, 1);
  assert.equal(problems("await page.route('**/do/look.change', refuse);").length, 1);
  assert.equal(problems('const go = async (r) => { await held; await r.continue(); };').length, 1);
  assert.equal(problems("await page.route(/\\/assets\\/x\\.js$/, (r) => r.fulfill({ status: 503 }));").length, 0, 'an asset routed is not a command');
  assert.equal(problems("const h = await commandAnswer(page, 'tryon.change', { hold: true });").length, 0);
  assert.equal(problems('await page.clock.pauseAt(now + 1000);').length, 1);
  assert.equal(problems('await page.clock.resume();').length, 1);
  assert.equal(problems('await page.clock.runFor(100);').length, 0, 'inside paused, runFor moves the stopped clock');
});

test('no test file routes a command path, continues a request or stops a clock; only the harness does', () => {
  const files = readdirSync(E2E, { recursive: true }).map(String).filter((f) => /\.mjs$/.test(f) && f !== 'harness.mjs');
  const bad = files.flatMap((f) => problems(readFileSync(join(E2E, f), 'utf8')).map((p) => `e2e/${f}:${p}`));
  assert.ok(files.length > 20, `read ${files.length} files`);
  assert.deepEqual(bad, []);
  // The harness itself fetches at once and fulfills: it continues nothing.
  assert.ok(!/\.continue\(/.test(readFileSync(join(E2E, 'harness.mjs'), 'utf8')), 'the harness continues nothing');
});
