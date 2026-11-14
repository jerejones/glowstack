// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep never changes what a page is showing in order to measure it
// (docs/architecture.md, C3.2). Hiding the words to read what is behind
// them is the one change, and it must not start, end, pause, resume or
// restart any transition or animation, whatever state each is in. For
// every state below there is a page whose white words are low in contrast
// only because of what the transition or animation is showing at that
// moment, which must be reported, and one where they read well, which
// must not. The twenty pages are boxes on one board, each its own row
// (data-plant, isolated: its ids, keyframes and rules its own), measured
// as the sweep measures a screen (inspect and judgeContrast) on a window
// tall enough to hold the board, with and without reduced motion in
// place; each low text is the box it was found in, and every animation on
// the page is compared before and after, by its box: the same ones, in
// the same state, a paused one at the same time, a running one with the
// same start (so never paused and played again) and not sent back. One
// width: what a measurement does to an animation has nothing to do with
// the width (the sweep's own widths are its matrix's). The words' own
// color in transition makes the whole screen incomplete, so it is a page
// of its own. The pages are static and served from here.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chrome, playwright, goto } from './harness.mjs';
import { inspect, ready, THRESHOLDS as T } from './sweep/inspect.mjs';
import { judgeContrast, loadRoute } from './sweep/sweep.mjs';

// Every text's pixels are read here, those whose styles alone decide them
// too (sweep.mjs, SWEEP_VERIFY_STYLES): what is proved is that reading them
// changes nothing.
process.env.SWEEP_VERIFY_STYLES = '1';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

// Ten minutes: nothing moves by a visible step while a case is measured.
const SLOW = '600s';
// Light backdrops: white words on them are under 4.5 to 1 (at #808080,
// 3.95), and still drawn (on the lightest, 1.3 to 1), so showing them
// changes the picture. Dark ones: well over.
const LOW = { from: '#e0e0e0', to: '#202020', mid: '#808080' };
const FINE = { from: '#000000', to: '#404040', mid: '#202020' };

/** A case: its state, and its page for a pair of colors. low and fine say what each variant must give. */
const CASES = {
  'running transition, behind the words': (c) => `
    <div id="bg" class="bg" style="background: ${c.from}; transition: background-color ${SLOW} linear"><p class="w">Words on a fading backdrop</p></div>
    <script>requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById('bg').style.backgroundColor = '${c.to}'; }));</script>`,
  'running transition, on the words\' own element': (c) => `
    <p id="w" class="w" style="background: ${c.from}; transition: background-color ${SLOW} linear">Words with their own fading backdrop</p>
    <script>requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById('w').style.backgroundColor = '${c.to}'; }));</script>`,
  'paused transition, midway': (c) => `
    <div id="bg" class="bg" style="background: ${c.from}; transition: background-color ${SLOW} linear"><p class="w">Words on a backdrop paused midway</p></div>
    <script>requestAnimationFrame(() => requestAnimationFrame(() => {
      const bg = document.getElementById('bg');
      bg.style.backgroundColor = '${c.to}';
      const t = bg.getAnimations()[0]; t.pause(); t.currentTime = 300000;
    }));</script>`,
  'delayed transition, waiting to start': (c) => `
    <div id="bg" class="bg" style="background: ${c.from}; transition: background-color ${SLOW} linear ${SLOW}"><p class="w">Words on a backdrop that will fade later</p></div>
    <script>requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById('bg').style.backgroundColor = '${c.to}'; }));</script>`,
  'finished transition': (c) => `
    <div id="bg" class="bg" style="background: ${c.to}; transition: background-color 10ms linear"><p class="w">Words on a backdrop that has faded</p></div>
    <script>requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById('bg').style.backgroundColor = '${c.mid}'; }));</script>`,
  'endless animation, midway': (c) => `
    <style>@keyframes swing { from { background: ${c.from}; } to { background: ${c.to}; } }</style>
    <div class="bg" style="animation: swing ${SLOW} linear -300s infinite alternate"><p class="w">Words on a backdrop that never stops</p></div>`,
  'paused animation, midway': (c) => `
    <style>@keyframes swing { from { background: ${c.from}; } to { background: ${c.to}; } }</style>
    <div class="bg" style="animation: swing ${SLOW} linear -300s paused"><p class="w">Words on a backdrop paused midway</p></div>`,
  'delayed animation, waiting to start': (c) => `
    <style>@keyframes swing { from { background: ${c.from}; } to { background: ${c.to}; } }</style>
    <div class="bg" style="background: ${c.to}; animation: swing ${SLOW} linear ${SLOW} both"><p class="w">Words on a backdrop that will move later</p></div>`,
  'finished animation': (c) => `
    <style>@keyframes swing { from { background: ${c.to}; } to { background: ${c.mid}; } }</style>
    <div class="bg" style="animation: swing 10ms linear forwards"><p class="w">Words on a backdrop that has moved</p></div>`,
  'animation that reduced motion stops': (c) => `
    <style>@keyframes swing { from { background: #000; } to { background: #202020; } }
      .bg { background: ${c.mid}; animation: swing ${SLOW} linear infinite alternate; }
      @media (prefers-reduced-motion: reduce) { .bg { animation: none; } }</style>
    <div class="bg"><p class="w">Words on a backdrop that moves only without reduced motion</p></div>`,
};

const page = (body) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Motion</title>
<style>body { margin: 0; padding: 16px; background: #000; color: #fff; font: 16px/1.4 sans-serif; } .bg { padding: 8px; } .w { margin: 0; padding: 8px; color: #fff; }
[data-plant] { position: relative; isolation: isolate; margin: 0 0 24px; }</style>
<main>${body}</main>`;

/**
 * box is a case's markup in a box of its own on the board: its ids, its keyframes and its class
 * rules made its own (n), so no box's script, animation or reduced-motion rule reaches another.
 */
const box = (name, html, n) => `<section data-plant="${name}">${html
  .replaceAll("id=\"bg\"", `id="bg${n}"`).replaceAll("id=\"w\"", `id="w${n}"`)
  .replaceAll("getElementById('bg')", `getElementById('bg${n}')`).replaceAll("getElementById('w')", `getElementById('w${n}')`)
  .replaceAll('@keyframes swing', `@keyframes swing${n}`).replaceAll('animation: swing ', `animation: swing${n} `)
  .replaceAll('.bg {', `.bg${n} {`).replaceAll('class="bg"', `class="bg bg${n}"`)}</section>`;

const BOXES = Object.entries(CASES).flatMap(([name, html]) => [[name + ': low', html(LOW)], [name + ': fine', html(FINE)]]);
const PAGES = {
  board: page(BOXES.map(([name, html], n) => box(name, html, n)).join('\n')),
  // The one state hiding cannot leave alone: a transition of the words' own
  // color. The screen is reported incomplete, and the transition is untouched.
  'transition of the words\' color': page(`
  <p id="w" class="w" style="color: #fff; transition: color ${SLOW} linear">Words whose own color is fading</p>
  <script>requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById('w').style.color = '#000'; }));</script>`),
};

const ROUTES = Object.keys(PAGES).map((name, i) => ({ name, path: '/' + i }));

/** Runs in the page: every animation and transition on it, as it stands. Kept, so the same objects can be found again. */
function snapshot() {
  const boxOf = (a) => a.effect?.target?.closest?.('[data-plant]')?.getAttribute('data-plant') ?? null;
  window.__motion = document.getAnimations().map((a) => ({ a, box: boxOf(a), state: a.playState, time: a.currentTime, start: a.startTime }));
  return window.__motion.map((x) => ({ box: x.box, state: x.state, time: x.time, kind: x.a.constructor.name }));
}

/** Runs in the page: what changed since snapshot(), in words, each with the box of its animation's target; empty when nothing did. */
function changes() {
  const before = window.__motion;
  const now = document.getAnimations();
  const out = [];
  const say = (box, what) => out.push({ box, what });
  for (const x of before) {
    const i = now.indexOf(x.a);
    if (i < 0) { if (x.state !== 'finished') say(x.box, `a ${x.state} ${x.a.constructor.name} is gone`); continue; }
    if (x.a.playState !== x.state) say(x.box, `a ${x.a.constructor.name} went from ${x.state} to ${x.a.playState}`);
    else if (x.state === 'paused' && x.a.currentTime !== x.time) say(x.box, `a paused ${x.a.constructor.name} moved from ${x.time} to ${x.a.currentTime}`);
    else if (x.state === 'running' && x.a.currentTime < x.time) say(x.box, `a running ${x.a.constructor.name} went back from ${x.time} to ${x.a.currentTime}`);
    // A pause and a play leave it running, later than it was: its start moves.
    else if (x.state === 'running' && x.a.startTime !== x.start) say(x.box, `a running ${x.a.constructor.name} was paused or restarted (it started at ${x.start}, now ${x.a.startTime})`);
  }
  for (const a of now) if (!before.some((x) => x.a === a)) say(a.effect?.target?.closest?.('[data-plant]')?.getAttribute('data-plant') ?? null, `a ${a.constructor.name} started (${a.playState})`);
  return out;
}

let server, base, browser;
before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    const r = ROUTES.find((x) => x.path === req.url);
    if (!r) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGES[r.name]);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chrome(pw, { log: () => {} });
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => (server ? server.close(ok) : ok()));
});

/** The board's one screen: a phone, tall enough to hold every box in its window, so every text is read from its pixels. */
const TALL = 2400;
const SCREEN = { width: 390, height: TALL, touch: true, minTarget: T.phoneTarget };

/** measure loads one case at one width and measures it with and without reduced motion, as the sweep would; returns one result per setting. */
async function measure(browser, path, w) {
  const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, hasTouch: w.touch, isMobile: w.touch });
  const p = await ctx.newPage();
  try {
    // Loaded as the sweep loads a route (loadRoute: its fixed now, its own commands answered, T-seed).
    await loadRoute(p, base, path, { rest: (pg) => pg.evaluate(ready, T) });
    const out = [];
    for (const motion of ['no-preference', 'reduce']) {
      await p.emulateMedia({ reducedMotion: motion });
      await p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      const states = await p.evaluate(snapshot);
      const shown = await p.evaluate(inspect, { minTarget: w.minTarget, viewport: w.width, T });
      const judged = await judgeContrast(p, shown.texts);
      out.push({ motion, states, low: judged.low, moving: judged.moving ?? null, inconsistent: judged.inconsistent, changed: await p.evaluate(changes) });
    }
    return out;
  } finally {
    await ctx.close();
  }
}

test('measuring contrast changes no transition or animation, and reads each as it stands', { skip, timeout: 10 * 60_000 }, async () => {
  const problems = [];
  let low = 0, fine = 0;
  const [board, alone] = await Promise.all(ROUTES.map((r) => measure(browser, r.path, SCREEN)));
  const height = await (async () => {
    const ctx = await browser.newContext({ viewport: { width: SCREEN.width, height: TALL } });
    try {
      const p = await ctx.newPage();
      await goto(p, base + ROUTES[0].path);
      return await p.evaluate(() => document.documentElement.scrollHeight);
    } finally {
      await ctx.close();
    }
  })();
  assert.ok(height <= TALL, `the board is ${height} px tall, more than its window's ${TALL}: a box off the window would be read from its styles`);
  for (const m of board) {
    const how = m.motion === 'reduce' ? 'with reduced motion' : 'with motion';
    if (m.moving || m.inconsistent.length) problems.push(`the board ${how}: not read (${m.moving ? 'moving' : 'inconsistent'})`);
    for (const c of m.changed) problems.push(`${c.box ?? 'outside every box'}, ${how}: measuring changed the page: ${c.what}`);
    for (const x of m.low) if (!BOXES.some(([name]) => name === x.box)) problems.push(`reported outside every box, ${how}: ${JSON.stringify(x)}`);
    const boxes = new Set(m.states.map((s) => s.box));
    for (const [name] of BOXES) {
      const at = `${name}, ${how}`;
      const words = m.low.filter((x) => x.box === name && x.text.startsWith('Words'));
      // The reduced-motion case is light only where reduced motion stops its animation.
      const isLow = name.endsWith(': low') && (!name.startsWith('animation that reduced motion stops') || m.motion === 'reduce');
      if (isLow) {
        low++;
        if (!words.some((x) => x.from === 'pixels')) problems.push(`${at}: low contrast not reported from the pixels (${JSON.stringify(m.low.filter((x) => x.box === name))})`);
      } else {
        fine++;
        if (m.low.some((x) => x.box === name)) problems.push(`${at}: reported, but reads well: ${JSON.stringify(m.low.filter((x) => x.box === name))}`);
      }
      // Each moving state had its animation there when measured, in its own box.
      if (!/^finished|reduced motion stops/.test(name) && !boxes.has(name)) problems.push(`${at}: no animation in its box when measured`);
    }
  }
  for (const m of alone) {
    const at = `transition of the words' color, ${m.motion === 'reduce' ? 'with reduced motion' : 'with motion'}`;
    for (const c of m.changed) problems.push(`${at}: measuring changed the page: ${c.what}`);
    if (!m.moving) problems.push(`${at}: not reported incomplete`);
    if (!m.states.some((s) => s.kind === 'CSSTransition' && s.state === 'running')) problems.push(`${at}: the transition was not running when measured`);
  }
  assert.deepEqual(problems, []);
  // Every box was judged both ways: 10 states, 2 variants, 2 settings, less the one screen the reduced-motion case is fine at.
  assert.equal(low, 19);
  assert.equal(fine, 21);
});
