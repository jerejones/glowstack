// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Shared by the end-to-end tests: start Glowstack on an example site, open
// a browser, put a proxy in front. Nothing here reaches a controller:
// Glowstack runs with --output none and its WLED devices off.
//
// Playwright is not a dependency of this repo. It is loaded from
// $PLAYWRIGHT, a path to the package (scripts/check.sh skips these tests
// without it). Browsers start through launch.mjs: the GPU by default,
// software WebGL when $GLOWSTACK_GL=software or no GPU answers.
// $GLOWSTACK_BIN is the binary to test; without it one is built.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, execFileSync } from 'node:child_process';
import { test as nodeTest } from 'node:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import dgram from 'node:dgram';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launch, webkit } from './launch.mjs';
import { leases } from './leases.mjs';
import { follow } from './navigate.mjs';
import { begin, checkpoint, fail } from './progress.mjs';
export { begin, checkpoint, fail } from './progress.mjs';

export { webkit };

export const ROOT = resolve(import.meta.dirname, '../..');
/** The frame rate a test's server runs at, unless the test asks for another (startGlowstack). */
export const TEST_FPS = 1;
/** The large site's own frame rate (its glowstack.yaml), for the tests that measure frames. */
export const SITE_FPS = 40;
// The site the tests run on: the large fictional site, the worst case.
export const SITE = join(ROOT, 'examples/fictional-large');

export const VIEWPORTS = [
  { name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
];

/** playwright returns the Playwright package, or null when $PLAYWRIGHT is unset. */
export function playwright() {
  if (!process.env.PLAYWRIGHT) return null;
  return createRequire(import.meta.url)(process.env.PLAYWRIGHT);
}

/** chrome launches Chromium through launch.mjs, in $GLOWSTACK_GL's mode (default gpu). */
export async function chrome(pw, options) {
  const browser = await launch(pw, options);
  // Every context's requests are tracked from its first (T-unroute): a wait that fails says which requests of its
  // page are still unanswered (within), so a page left waiting on something names it.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const ctx = await newContext(...args);
    trackRequests(ctx);
    return ctx;
  };
  return browser;
}

/** Each page's requests not yet answered: request -> when it was sent (Date.now()). */
const unanswered = new WeakMap();
/** The status of each request whose answer's headers have come (its body may still be on the way). */
const headed = new WeakMap();
/** The requests a test's route (routed) has taken and not yet answered: request -> its pattern. */
const heldBy = new WeakMap();

function trackRequests(ctx) {
  const done = (r) => unanswered.get(r.frame?.()?.page?.() ?? null)?.delete(r);
  ctx.on('request', (r) => {
    let page = null;
    try {
      page = r.frame().page();
    } catch {
      return; // a service worker's request: no page
    }
    if (!unanswered.has(page)) unanswered.set(page, new Map());
    unanswered.get(page).set(r, Date.now());
  });
  ctx.on('response', (res) => headed.set(res.request(), res.status()));
  ctx.on('requestfinished', done);
  ctx.on('requestfailed', done);
}

/** The servers this process started, by origin: their logs so far (startGlowstack). */
const serverLogs = new Map();

/**
 * serverSaid is what the server at url's origin logged of the page's request to url sent at (Date.now()), the nth
 * (from 0) of the page's unanswered requests to url: Glowstack logs each request it has held unanswered for
 * httpserver.UnansweredAfter (5 s), and its answer when it comes late. Only lines logged since at are read, so an
 * earlier request to the same address is not taken for this one; of several at once, the server holds the oldest
 * (the browser sends a second request for an address only once the first is answered: its cache's lock).
 */
function serverSaid(url, at, nth) {
  const log = serverLogs.get(url.origin)?.();
  if (log === undefined) return null; // not a server of this process's (a proxy's address)
  const path = url.pathname + url.search;
  const mine = log.split('\n').filter((l) => (l.includes(`path=${path} `) || l.includes(`path="${path}"`)) && Date.parse(/^time=(\S+)/.exec(l)?.[1] ?? '') >= at);
  const held = mine.filter((l) => l.includes('msg="http request unanswered"')).length;
  const late = mine.filter((l) => l.includes('msg="http request answered late"'));
  if (nth < held - late.length) return 'the server has it, unanswered';
  if (nth < held) return `the server answered it late (${/took=(\S+)/.exec(late.at(-1))?.[1] ?? '?'})`;
  return 'the server has not logged it unanswered (it answered within 5 s, or never had it)';
}

/** ASK_AGAIN_MS bounds outstanding's own GET of a request the page still waits for. */
export const ASK_AGAIN_MS = 1000;

/**
 * outstanding is what a page has asked for and not yet been answered, oldest first, each with what tells a server
 * that never answered from a page that never got or never read the answer (T-site): whether the answer's headers
 * came, whether a route of the test's holds it, and, for a GET no route holds, what the server answers to the same
 * URL asked now from this process (bounded by ASK_AGAIN_MS): "GET /api/ui/v1/site?gen=4 (19.8 s; no headers; no
 * route of the test's holds it; the server has not logged it unanswered (…); asked again now, the server answers
 * 200 in 4 ms)". The server's own line (serverSaid) says whether it has the request: one it has and
 * has not answered is the server's fault; one it never logged, with no headers at the page and no route holding it,
 * never reached it, or its answer never reached the page; and one it does not answer when asked again now is stuck.
 */
export async function outstanding(page) {
  const now = Date.now();
  const waiting = [...(unanswered.get(page)?.entries() ?? [])].sort((a, b) => a[1] - b[1]);
  const seen = new Map(); // how many of the page's unanswered requests to each address are older than this one
  return Promise.all(waiting.map(async ([r, at]) => {
    const url = new URL(r.url());
    const nth = seen.get(url.href) ?? 0;
    seen.set(url.href, nth + 1);
    const said = [`${((now - at) / 1000).toFixed(1)} s`];
    said.push(headed.has(r) ? `its headers came (${headed.get(r)}), its body not finished` : 'no headers');
    const held = heldBy.get(r);
    said.push(held !== undefined ? `held by the test's route ${held}` : "no route of the test's holds it");
    const server = serverSaid(url, at, nth);
    if (server) said.push(server);
    if (held === undefined && r.method() === 'GET' && /^https?:$/.test(url.protocol)) said.push(await askAgain(url.href));
    return `${r.method()} ${url.pathname}${url.search} (${said.join('; ')})`;
  }));
}

/** askAgain is what the server answers to a GET of href asked now from this process, bounded by ASK_AGAIN_MS. */
async function askAgain(href) {
  const t = Date.now();
  try {
    const res = await fetch(href, { signal: AbortSignal.timeout(ASK_AGAIN_MS) });
    await res.arrayBuffer();
    return `asked again now, the server answers ${res.status} in ${Date.now() - t} ms`;
  } catch (e) {
    return e?.name === 'TimeoutError' ? `asked again now, the server does not answer within ${ASK_AGAIN_MS / 1000} s either` : `asked again now, the request fails: ${e?.message ?? e}`;
  }
}

let builtBin;
/**
 * binary is $GLOWSTACK_BIN, or one built once for this process into a
 * temporary directory of its own, removed when the process exits. Not a
 * server's directory: a test that stops its first server (tryon's setup)
 * removes that one, and every later server must still find the binary.
 */
function binary() {
  if (process.env.GLOWSTACK_BIN) return process.env.GLOWSTACK_BIN;
  if (!builtBin) {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-e2e-bin-'));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    builtBin = join(dir, 'glowstack');
    execFileSync('go', ['build', '-o', builtBin, './cmd/glowstack'], { cwd: ROOT, stdio: 'inherit' });
  }
  return builtBin;
}

let builtFake;
/** fakeBinary is fakewled: beside $GLOWSTACK_BIN when it was built there, else one built into the system's temporary directory. */
function fakeBinary() {
  const beside = process.env.GLOWSTACK_BIN && join(process.env.GLOWSTACK_BIN, '..', 'fakewled');
  if (beside && existsSync(beside)) return beside;
  if (!builtFake) {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-e2e-fake-'));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    builtFake = join(dir, 'fakewled');
    execFileSync('go', ['build', '-o', builtFake, './cmd/fakewled'], { cwd: ROOT, stdio: 'inherit' });
  }
  return builtFake;
}

/** free says whether a loopback port is free for both TCP and UDP. */
async function free(port) {
  const tcp = await new Promise((ok) => {
    const s = net.createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true)));
  });
  if (!tcp) return false;
  return new Promise((ok) => {
    const u = dgram.createSocket('udp4').once('error', () => ok(false));
    u.bind(port, '127.0.0.1', () => u.close(() => ok(true)));
  });
}

/**
 * The ports the kernel hands out for a connection or a listen on port 0
 * (every browser's and server's in a run): a fake's block is kept below
 * them, so none of those can take a fake's port between its check and its
 * bind.
 */
function ephemeralLow() {
  try {
    return Number(readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').trim().split(/\s+/)[0]) || 32768;
  } catch {
    return 32768;
  }
}

/** This process's leases on blocks of fake ports (leases.mjs), so two test processes never pick the same block. */
const blockLeases = leases();
const claim = (b) => blockLeases.claim(b);
const unclaim = (b) => blockLeases.release(b);

/**
 * freeBlock claims n consecutive loopback ports free for TCP and UDP, as
 * scripts/dev.sh finds them: in whole blocks of n from 20000 up to the
 * ephemeral range, claimed (claim) before they are checked. Resolves to
 * the first port; release(port) gives the block back.
 */
async function freeBlock(n) {
  const blocks = Math.floor((ephemeralLow() - 20000) / n);
  for (let tries = 0; tries < 200; tries++) {
    const b = Math.floor(Math.random() * blocks);
    if (!claim(b)) continue;
    const p = 20000 + b * n;
    let ok = true;
    for (let i = 0; i < n && ok; i++) ok = await free(p + i);
    if (ok) return p;
    unclaim(b);
  }
  throw new Error('no free block of ports on loopback');
}
const release = (port, n) => unclaim((port - 20000) / n);

/**
 * ended stops a process the harness started and waits for its exit, bounded (WP20 review 2, M3): sig, then SIGKILL
 * if it has not exited within EXIT_MS, then a failure naming it if even that did not end it.
 */
const EXIT_MS = 15_000;
async function ended(p, sig, what) {
  if (p.exitCode !== null || p.signalCode !== null) return;
  const done = new Promise((ok) => p.once('exit', ok));
  p.kill(sig);
  try {
    await within(null, `${what} to exit after ${sig}`, done, EXIT_MS);
  } catch {
    p.kill('SIGKILL');
    await within(null, `${what} to exit after SIGKILL`, done, 5_000);
  }
}

/**
 * fakesUp resolves once every fake fakewled starts answers on its port:
 * each named in a "fake WLED" line before its "fakes started" line (the
 * site's controllers, less those the flags skip), and taking connections
 * there. It is awaited before Glowstack starts, so Glowstack's first check
 * of its controllers finds every fake that is meant to answer listening
 * (WP15 review 1, M3); a skipped one stays absent.
 *
 * It ends, one way or the other, and leaves nothing behind (review 2, S1):
 * it fails when fakewled exits first, and when deadline ms pass without
 * every fake ready, saying what it was waiting for; either way its polling
 * stops, so a failed start never keeps the test process alive.
 */
export async function fakesUp(fake, said, { deadline = 30_000 } = {}) {
  let done = false;
  let poll = null;
  let late = null;
  let waiting = 'the "fakes started" line';
  const exited = new Promise((_, fail) => fake.once('exit', (code) => fail(new Error(`fakewled exited ${code} while the harness waited for ${waiting}:\n${said()}`))));
  exited.catch(() => {});
  const overdue = new Promise((_, fail) => {
    late = setTimeout(() => fail(new Error(`fakewled was not ready after ${deadline / 1000} s: the harness was waiting for ${waiting}:\n${said()}`)), deadline);
  });
  const listens = async (port) => new Promise((ok) => {
    const s = net.connect(port, '127.0.0.1').once('connect', () => { s.destroy(); ok(true); }).once('error', () => ok(false));
  });
  const up = (async () => {
    while (!done) {
      const log = said();
      if (log.includes('msg="fakes started"')) {
        const ports = [...log.matchAll(/msg="fake WLED" name=\S+ listen=127\.0\.0\.1:(\d+)/g)].map((m) => Number(m[1]));
        const ready = await Promise.all(ports.map(listens));
        if (ready.every(Boolean)) return;
        waiting = `the fakes on ports ${ports.filter((_, i) => !ready[i]).join(', ')} to take connections`;
      }
      if (done) return;
      await new Promise((ok) => { poll = setTimeout(ok, 20); });
    }
  })();
  try {
    await Promise.race([up, exited, overdue]);
  } finally {
    done = true;
    clearTimeout(poll);
    clearTimeout(late);
  }
}

/**
 * startGlowstack runs Glowstack on a site, with a copy of its data folder in
 * a temporary directory (never the committed one), on a free loopback port.
 * bin is the binary to run (default: $GLOWSTACK_BIN, or one built here).
 * addr is the address to listen on (default a free loopback port), so a
 * test can start it again where the page expects it; data, a data folder
 * to use again (a restart), which stop leaves. With fakes, its
 * output goes to fakewled on loopback, started with the site's
 * fake/fakewled.flags (on the large site three controllers never answer),
 * as scripts/dev.sh does; without, there is no output. With wled, the
 * zones' WLED devices listen on free loopback ports (the home-automation
 * system's way in; the Schedule's last row reads what it did), which wled()
 * gives by zone; without, they are off. The site's own timed looks are
 * switched off in the copy unless liveSchedule is set: they start by the
 * wall clock. With clock (an instant, and fakes), the server's one clock
 * starts there and runs, and setClock(at) moves it: whatever reads the app's
 * time (the schedule, Calibrate, the pong's wall a page reads the server's
 * time from) reads it. It resolves to { url, stop, stopFakes,
 * checkControllers, setClock, … }.
 */
export async function startGlowstack(site = SITE, opts = {}) {
  // fps: the engine's frame rate. A test's server draws one frame a second
  // unless the test measures frames (house, GL): a server rendering the large
  // site's looks at its configured 40 costs eight times the CPU, and so does
  // every page drawing the house from that stream.
  // stopped: controllers whose fakes are never started (the Workshop's job O1: a controller that does not
  // answer from Glowstack's first check, so no test waits for the minute between checks).
  const { bin, fakes = false, fps = TEST_FPS, stopped = [], wled = false, clock = null } = opts;
  // clock: the server's one clock starts at this instant (an ISO string) and runs, and setClock moves it (--clock-at,
  // which Glowstack honours only with --loopback, so only with fakes; FX5c review 1, M1).
  if (clock && !fakes) throw new Error('startGlowstack: a clock needs fakes (Glowstack takes --clock-at only with --loopback)');
  const tmp = mkdtempSync(join(tmpdir(), 'glowstack-e2e-'));
  // opts.data reuses a data folder (a restart: it is kept by kill); opts.addr
  // listens there (the same port again) instead of on a free one.
  const data = opts.data ?? join(tmp, 'data');
  if (!opts.data && existsSync(join(site, 'data'))) cpSync(join(site, 'data'), data, { recursive: true });
  // The site's timed looks are switched off in the copy, unless a test asks for them live (liveSchedule): they start
  // by the wall clock (the large site's at sunset, 18:00, 22:00 in its zone), and one that went on in the middle of a
  // test changed what that test reads (WP18: a landing run that spanned the site's sunset). A test's own timed looks
  // (made through the page) are its own.
  const scheduleFile = join(data, 'schedule.json');
  if (!opts.data && !opts.liveSchedule && existsSync(scheduleFile)) {
    const doc = JSON.parse(readFileSync(scheduleFile, 'utf8'));
    for (const e of doc.entries ?? []) e.on = false;
    writeFileSync(scheduleFile, JSON.stringify(doc, null, 2) + '\n');
  }
  let out = ['--output', 'none'];
  let fake = null;
  let base = null;
  let fakeLog = '';
  let onExit = null;
  if (fakes) {
    base = await freeBlock(64);
    const flagsFile = join(site, 'fake', 'fakewled.flags');
    let flags = existsSync(flagsFile) ? readFileSync(flagsFile, 'utf8').trim().split(/\s+/).filter(Boolean) : [];
    if (stopped.length > 0) {
      const skip = flags.filter((f) => f.startsWith('--skip=')).flatMap((f) => f.slice(7).split(','));
      flags = [...flags.filter((f) => !f.startsWith('--skip=') && !f.startsWith('--stoppable=')), `--skip=${[...skip, ...stopped].join(',')}`];
    }
    fake = spawn(fakeBinary(), ['--from-config', join(site, 'config'), '--base-port', String(base), '--stats', '0', ...flags], { stdio: ['ignore', 'ignore', 'pipe'] });
    fake.stderr.on('data', (chunk) => (fakeLog += chunk));
    const b = base;
    // At exit (a test that never stopped it): stop removes this once it has cleaned up.
    onExit = () => { fake.kill('SIGKILL'); release(b, 64); };
    process.once('exit', onExit);
    out = ['--loopback', String(base)];
  }
  // A start that fails leaves nothing behind (review 2, S1): what it started is stopped, its ports and
  // its folder given back, before the failure is reported.
  let child = null;
  let orphan = null;
  const unwind = async () => {
    for (const p of [child, fake]) {
      if (p) await ended(p, 'SIGKILL', p === child ? 'glowstack' : 'fakewled');
    }
    if (base !== null) release(base, 64);
    if (onExit) process.off('exit', onExit);
    if (orphan) process.off('exit', orphan);
    rmSync(tmp, { recursive: true, force: true });
  };
  let log = '';
  let url;
  try {
  // The fakes listen before Glowstack starts: its first check of its controllers (then one a minute)
  // finds each that is meant to answer, and a test reads them from its first frame (review 1, M3).
  if (fake) await fakesUp(fake, () => fakeLog);
  child = spawn(bin ?? binary(), [
    '--config', join(site, 'config'), '--data', data,
    '--http', opts.addr ?? '127.0.0.1:0', ...out, '--wled-bind', wled ? '127.0.0.1:0' : 'off', '--fps', String(fps),
    ...(clock ? ['--clock-at', new Date(clock).toISOString().replace(/\.\d{3}Z$/, 'Z')] : []),
  ], { stdio: [clock ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
  // Never outlive the test run, even when it is killed mid-way.
  const proc = child;
  orphan = () => proc.kill('SIGKILL');
  process.once('exit', orphan);
  url = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('glowstack did not start:\n' + log)), 30_000);
    proc.stderr.on('data', (chunk) => {
      log += chunk;
      const m = /msg="http listening" addr=(\S+)/.exec(log);
      if (m) { clearTimeout(timer); ok('http://' + m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); fail(new Error(`glowstack exited ${code}:\n${log}`)); });
  });
  } catch (err) {
    await unwind();
    throw err;
  }
  const stop = async () => {
    serverLogs.delete(new URL(url).origin);
    await ended(child, 'SIGINT', 'glowstack');
    if (fake) await ended(fake, 'SIGTERM', 'fakewled');
    if (base !== null) release(base, 64);
    if (onExit) process.off('exit', onExit);
    process.off('exit', orphan);
    rmSync(tmp, { recursive: true, force: true });
  };
  /** kill stops it at once, as a crash does: nothing is saved on the way out. Its data folder stays. */
  const kill = async () => {
    await ended(child, 'SIGKILL', 'glowstack');
    process.off('exit', orphan);
  };
  // fakeBase: controller i's fake answers HTTP on 127.0.0.1:fakeBase+i (GET /frame is what it shows).
  // wled(zone): that zone's WLED device's address, from the line Glowstack logs as it starts it (its devices start
  // after "http listening"): at once when it is in the log, else when the line arrives, or a failure naming the zone
  // after ms (opts.wled only).
  const told = new Set();
  child.stderr.on('data', () => {
    for (const fn of [...told]) fn();
  });
  const devices = (zone, ms = 10_000) =>
    new Promise((ok, fail) => {
      const find = () => new RegExp(`msg="wled device listening"[^\\n]*? zone=${zone} [^\\n]*?addr=(\\S+)`).exec(log)?.[1];
      const now = find();
      if (now) return ok(now);
      const check = () => {
        const a = find();
        if (!a) return;
        clearTimeout(timer);
        told.delete(check);
        ok(a);
      };
      const timer = setTimeout(() => {
        told.delete(check);
        fail(new Error(`the WLED device of ${zone} did not start within ${ms} ms (startGlowstack needs wled: true):\n${log}`));
      }, ms);
      told.add(check);
    });
  // A line in a process's log, by name: resolves once its log holds more lines with text than it did (after), read as
  // each chunk comes (the log's own listener, registered first, has appended it).
  const count = (read, text) => read().split(text).length - 1;
  const logged = (stream, read, text, after) => new Promise((ok) => {
    const look = () => {
      if (count(read, text) <= after) return;
      stream.off('data', look);
      ok();
    };
    stream.on('data', look);
    look();
  });
  // stopFakes stops the fakes the site's flags name --stoppable and resolves once fakewled says each is stopped; then
  // checkControllers asks Glowstack for a round of its controllers' checks at once (SIGUSR1, which it honours only
  // with --loopback, as here) and resolves once it says that round is done (WP16 review 1, M5): a test reads a controller
  // that stopped answering without waiting for the minute's check. Each wait is the caller's to bound (within).
  const stopFakes = () => {
    if (!fake) throw new Error('stopFakes: started without fakes');
    const seen = count(() => fakeLog, 'fake stopped on request');
    fake.kill('SIGUSR1');
    return logged(fake.stderr, () => fakeLog, 'fake stopped on request', seen);
  };
  const checkControllers = () => {
    if (!fake) throw new Error('checkControllers: started without fakes (Glowstack honours the ask only with --loopback)');
    const seen = count(() => log, 'controllers checked now');
    child.kill('SIGUSR1');
    return logged(child.stderr, () => log, 'controllers checked now', seen);
  };
  // toggleSampling stops the page's asks for a sample of what is sent, or starts them again (SIGUSR2, honoured only
  // with --loopback, as here: FX3a review 2, M4), and resolves once Glowstack says it did. Nothing sent changes, and
  // the house stays as it is. The wait is the caller's to bound (within).
  const toggleSampling = () => {
    if (!fake) throw new Error('toggleSampling: started without fakes (Glowstack honours the ask only with --loopback)');
    const seen = count(() => log, 'sampling stopped or started');
    child.kill('SIGUSR2');
    return logged(child.stderr, () => log, 'sampling stopped or started', seen);
  };
  serverLogs.set(new URL(url).origin, () => log);
  // setClock moves the server's clock (started with clock) to an instant and resolves once Glowstack says it has: its
  // pending timers (the schedule's, Calibrate's) are armed again for the new time, and the schedule's topic is sent
  // again. A page reads the server's time from its next pong. The wait is the caller's to bound (within).
  // What it is not (FX5c review 2, N1): a move is not a rewind. What already happened stays: the schedule runner's
  // record of the starts it has passed (fired or missed), arming, layers already expired; a move back before a start
  // that passed does not run it again, so a different history is a fresh server. It resolves on the log line, not on
  // what follows: a timer it fired, a topic, a frame, a page's next pong are each waited for as the state they make.
  // Calls are one at a time: two at once share one acknowledgment.
  const setClock = (at) => {
    if (!clock) throw new Error('setClock: started without a clock');
    const seen = count(() => log, 'msg="clock set"');
    child.stdin.write(`clock ${new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')}\n`);
    return logged(child.stderr, () => log, 'msg="clock set"', seen);
  };
  return { url, stop, kill, data, log: () => log, pid: child.pid, fakeBase: base, wled: devices, stopFakes, checkControllers, toggleSampling, setClock };
}

/**
 * ownServers gives each test in a file a server of its own, so tests that
 * change what the server holds can run side by side: start() starts one
 * (startGlowstack, with the file's options). It returns { gs, test }:
 * test is node:test's, with each test run beside its own server, started
 * before it and stopped after; gs stands for the server of the test
 * running now, so helpers written for one shared server (gs.url, gs.pid)
 * work unchanged. A server starts in a tenth of a second.
 */
export function ownServers(start = () => startGlowstack()) {
  const mine = new AsyncLocalStorage();
  const gs = new Proxy({}, {
    get(_, key) {
      const s = mine.getStore();
      if (!s) throw new Error(`gs.${String(key)} outside a test: each test has its own server`);
      return s[key];
    },
  });
  const test = (name, options, fn) => nodeTest(name, options, async (t) => {
    if (options?.skip) return;
    const s = await start();
    try {
      return await mine.run(s, () => fn(t));
    } finally {
      await s.stop();
    }
  });
  return { gs, test };
}

/** prefixed puts a proxy under prefix (proxy()) in front of a server, as server.px; stopping the server closes it first. */
export async function prefixed(server, prefix = '/prefix') {
  const px = await proxy(server.url, prefix);
  return { ...server, px, stop: async () => { await px.close(); await server.stop(); } };
}

let builtCtl;
/** glowctlBin is $GLOWCTL_BIN, else one built into the system's temporary directory and removed on exit. */
export function glowctlBin() {
  if (process.env.GLOWCTL_BIN) return process.env.GLOWCTL_BIN;
  if (!builtCtl) {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-e2e-ctl-'));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    builtCtl = join(dir, 'glowctl');
    execFileSync('go', ['build', '-o', builtCtl, './cmd/glowctl'], { cwd: ROOT, stdio: 'inherit' });
  }
  return builtCtl;
}

/**
 * busy puts a site's standard looks on with its busy.sh (twelve looks,
 * among them the 40-character name), through glowctl: ctl, else
 * glowctlBin().
 */
export function busy(url, site = SITE, ctl = glowctlBin()) {
  execFileSync(join(site, 'busy.sh'), { env: { ...process.env, GLOWCTL: ctl, GLOWSTACK_URL: url }, stdio: ['ignore', 'ignore', 'inherit'] });
}

/**
 * proxy serves target under prefix (such as "/prefix"), stripping it, the
 * way a reverse proxy in front of Glowstack would. Resolves to { url, close }.
 */
export async function proxy(target, prefix) {
  const to = new URL(target);
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(prefix + '/')) {
      res.writeHead(404).end('outside the proxy\'s prefix: ' + req.url);
      return;
    }
    const upstream = http.request({
      host: to.hostname, port: to.port, method: req.method,
      path: req.url.slice(prefix.length), headers: { ...req.headers, host: to.host },
    }, (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
    upstream.on('error', (e) => res.writeHead(502).end(String(e)));
    req.pipe(upstream);
  });
  // WebSockets: the upgrade is passed through as bytes, with the Host the
  // browser sent, as a reverse proxy does (the server checks Origin
  // against it).
  const tunnels = new Set();
  let frozen = false;
  let holding = false;
  let upDead = false; // page-to-server dropped
  let held = []; // server-to-page chunks kept while holding: [to, bytes]
  let delayMs = 0;
  server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith(prefix + '/')) {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    const up = net.connect(Number(to.port), to.hostname, () => {
      let head0 = `${req.method} ${req.url.slice(prefix.length)} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) head0 += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      up.write(head0 + '\r\n');
      if (head.length) up.write(head);
      // Bytes pass unless the proxy is frozen: then they are dropped, and
      // neither side is closed or told (a link that went silent). While
      // holding, what the server sends is kept, in order, for release.
      // With a delay, each chunk goes that much later, in order.
      const pass = (from, to, down) => from.on('data', (b) => {
        if (frozen || (!down && upDead)) return;
        if (down && holding) { held.push([to, b]); return; }
        if (delayMs) { setTimeout(() => { if (!to.destroyed) to.write(b); }, delayMs); return; }
        to.write(b);
      });
      pass(socket, up, false);
      pass(up, socket, true);
    });
    const pair = { socket, up };
    tunnels.add(pair);
    const end = () => { tunnels.delete(pair); socket.destroy(); up.destroy(); };
    socket.on('error', end).on('close', end);
    up.on('error', end).on('close', end);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    /** freeze passes nothing more through its sockets, and closes nothing; thaw undoes it. */
    freeze: () => { frozen = true; },
    thaw: () => { frozen = false; },
    /** hold keeps what the server sends, in order, without passing it on. */
    hold: () => { holding = true; },
    /** dropUp drops what the page sends from now on, and closes nothing. */
    dropUp: () => { upDead = true; },
    /** held is what hold has kept, as text (a server's WebSocket frames are not masked). */
    held: () => Buffer.concat(held.map(([, b]) => b)).toString('latin1'),
    /**
     * release passes nothing new either way from now on (the link is
     * dead) and delivers what was held, in order, one chunk every
     * intervalMs: a backlog draining after the outage began.
     */
    release: (intervalMs) => {
      frozen = true;
      holding = false;
      const queue = held;
      held = [];
      queue.forEach(([to, b], i) => setTimeout(() => { if (!to.destroyed) to.write(b); }, (i + 1) * intervalMs));
      return queue.length;
    },
    /** unhold passes on what hold kept, in order, and passes everything from now on. */
    unhold: () => {
      holding = false;
      const queue = held;
      held = [];
      for (const [to, b] of queue) if (!to.destroyed) to.write(b);
    },
    /** delay passes every chunk ms later, each way. */
    delay: (ms) => { delayMs = ms; },
    /** cut drops every socket through the proxy at once, with no close frame. */
    cut: () => { for (const t of tunnels) { t.socket.destroy(); t.up.destroy(); } },
    close: () => new Promise((ok) => {
      for (const t of tunnels) { t.socket.destroy(); t.up.destroy(); }
      server.closeAllConnections();
      server.close(ok);
    }),
  };
}

/**
 * restFonts lists the font requests that fetched a "rest" file: the part
 * of Inter holding characters outside the Latin set
 * (ui/third_party/fonts/README.md). Each costs a first load about 82 kB the
 * budget check does not count, so an end-to-end test of a first screen
 * asserts this is empty: assert.deepEqual(restFonts(seen.requests), []).
 * A screen that needs another symbol adds it to the Latin set in
 * ui/tools/fonts.py.
 */
export function restFonts(requests) {
  return requests.filter((u) => /-rest-[\w-]+\.woff2$/.test(u));
}

/**
 * touchActions is what the cascade made of touch-action on the page as
 * it is now, read from the browser (getComputedStyle), not from the
 * stylesheets: a declaration repeated, nested in an at-rule, in a later
 * rule or spelled any other way is held by what it does, and so is a
 * style a library adds at run time. It lists every element whose
 * touch-action lets a touch do less than the page's own pan and pinch,
 * and every range's grip (the element around an <input type="range">,
 * rangeInput.ts's gripProps) and every drag surface (data-drag: the
 * wheel, the dial, a band strip and its handles, usePointerDrag.ts)
 * whatever its value, each as what it is,
 * sorted. The page's own pan and pinch are auto, and manipulation (pan-x
 * pan-y pinch-zoom), which React Aria's usePress gives every pressable
 * element in a style it adds to the page: only double-tap zoom is off.
 * tools/kitcss.test.ts says what each listed one must be, and why.
 */
export function touchActions(page) {
  return page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('*')) {
      const v = getComputedStyle(el).touchAction;
      const grip = [...el.children].some((c) => c.matches('input[type="range"]'));
      const drag = el.hasAttribute('data-drag');
      if ((v === 'auto' || v === 'manipulation') && !grip && !drag) continue;
      const words = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      out.push(`${grip ? "a range's grip" : drag ? 'a drag surface' : el.localName === 'canvas' ? "the house's canvas" : `<${el.localName}> "${words}"`}: ${v}`);
    }
    return out.sort();
  });
}

/** watch records a page's requests and every error it reports. */
export { goto, leave } from './navigate.mjs';

export function watch(page) {
  const requests = [];
  const errors = [];
  // A failed request is the page's error unless it was the document's the
  // test itself left, cut off by its own page load (navigate.mjs), or a
  // travel's path the handles asked for and then ended themselves
  // (pathAborted).
  follow(page, (line) => {
    if (!pathAborted(line)) errors.push(line);
  });
  page.on('request', (r) => requests.push(r.url()));
  // A socket's URL is ws: or wss:; it is checked as the page's http: or https:.
  page.on('websocket', (ws) => requests.push(ws.url().replace(/^ws/, 'http')));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('uncaught: ' + e.message));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  return { requests, errors };
}

/**
 * planBlobs records, for a context (call it before the page loads), the URL
 * of every SVG blob a page makes: only HouseStage's svgImage makes one, for
 * the plan drawing, and revokes it once the image is decoded. Chrome may
 * report that request aborted when the revoke comes first, so a test that
 * reads the page's errors allows the abort of these URLs, and no other
 * blob's (aborted(e, urls)). The URLs reach the test before the request
 * does, and are read once the case is over.
 */
export async function planBlobs(ctx) {
  const urls = new Set();
  await ctx.exposeBinding('__glowstackPlanBlob', (_source, url) => { urls.add(url); });
  await ctx.addInitScript(() => {
    const make = URL.createObjectURL;
    URL.createObjectURL = function (o) {
      const url = make.call(URL, o);
      if (o instanceof Blob && o.type === 'image/svg+xml') window.__glowstackPlanBlob(url);
      return url;
    };
  });
  return urls;
}

/**
 * pathAborted says whether an error from watch is the abort of a roofline
 * path's request: the studio's handles end the request for a definition a
 * newer one superseded, or for a generation a reload ended (review 4, N1;
 * Handles.tsx, RooflinePath), and a view's path request one another path
 * or a reload overtook (WP16, workshop/views/usePathView.ts), so an abort
 * of GET travels/path or views/travel is the page's own doing. Only the abort: the endpoint's error answers are
 * recorded as any other (http 4xx and 5xx lines).
 */
export function pathAborted(e) {
  return /^failed: https?:\/\/[^/\s]+\/(?:[^?\s]*\/)?api\/ui\/v1\/(?:travels\/path|views\/travel)\?\S* net::ERR_ABORTED$/.test(e);
}

/** planAborted says whether an error from watch is the abort of one of the plan drawing's blobs (planBlobs). */
export function planAborted(e, urls) {
  const m = /^failed: (blob:\S+) net::ERR_ABORTED$/.exec(e);
  return !!m && urls.has(m[1]);
}

/**
 * socketSwitch puts the page's socket under the test's hand, for a context
 * (call it before the page loads): while up, the socket goes through to
 * Glowstack unchanged; down() closes every open one and refuses new ones,
 * as a lost link does; up() lets them through again. Both ends close,
 * the server's first, and each end's close closes the other: a routed
 * socket left open at the server counts against the 16 it serves, so a
 * page cut 16 times could never get back in (found by the controls kit's
 * walks, which cut the link once per control). It also records what
 * the server's first state message said on each socket (session, screen,
 * epoch) and every text message the page sent.
 */
export async function socketSwitch(ctx) {
  let isUp = true;
  const open = new Set();
  // While held (holdState), each socket's state messages wait here, in order, for release; its pongs and acks go on.
  let held = null;
  const firsts = [];
  const sent = [];
  await ctx.routeWebSocket(/\/api\/ui\/v1\/ws\?/, (ws) => {
    if (!isUp) {
      ws.close({ code: 1001, reason: 'down' });
      return;
    }
    const server = ws.connectToServer();
    const pair = { ws, server };
    open.add(pair);
    // Setting onClose turns off Playwright's own forwarding of a close, so each side passes the
    // other's on, with its code and reason (the page acts on 4404, 4409 and 4429).
    // A close with no status (1005) or none at all (1006) may not be sent on: those close plain.
    const as = (code, reason) => (code === 1000 || (code >= 3000 && code <= 4999) ? { code, reason: reason ?? '' } : undefined);
    ws.onClose((code, reason) => {
      open.delete(pair);
      server.close(as(code, reason)).catch(() => {});
    });
    server.onClose((code, reason) => {
      open.delete(pair);
      ws.close(as(code, reason)).catch(() => {});
    });
    ws.onMessage((m) => {
      if (typeof m === 'string') sent.push(JSON.parse(m));
      server.send(m);
    });
    server.onMessage((m) => {
      if (typeof m === 'string') {
        const msg = JSON.parse(m);
        if (msg.type === 'state' && msg.first) firsts.push({ session: msg.session, screen: msg.screen, epoch: msg.epoch });
        if (msg.type === 'state' && held && !msg.first) {
          held.push({ pair, m });
          return;
        }
      }
      ws.send(m);
    });
  });
  return {
    firsts,
    sent,
    down: async () => {
      isUp = false;
      const pairs = [...open];
      open.clear();
      for (const { ws, server } of pairs) {
        await server.close({ code: 1001, reason: 'down' });
        await ws.close({ code: 1001, reason: 'down' });
      }
    },
    up: () => { isUp = true; },
    /**
     * holdState holds the state messages the open sockets bring after it (a new socket's first goes on, so a link
     * that comes back is live; but a Workshop topic such as calibration comes in a later message, which is held): the
     * page's topics stay as they were while its pongs keep the link live. heldStates is
     * how many wait; releaseState sends them on, in order, to the sockets still open, and holds no more.
     */
    holdState: () => {
      held = held ?? [];
    },
    heldStates: () => held?.length ?? 0,
    releaseState: () => {
      const q = held ?? [];
      held = null;
      for (const { pair, m } of q) if (open.has(pair)) pair.ws.send(m);
    },
  };
}

/**
 * livePage (evaluated in the page): the gate open and, where the page has one, a stamp a command could carry
 * (what a press needs), as the page's clock stands.
 */
export const livePage = () => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && (typeof window.glowstack?.stamp !== 'function' || window.glowstack.stamp() !== null);

/** How often a live paused hold sends the page's ping on real time: well inside the server's 4 s (commandMaxAge). */
export const KEEP_ALIVE_MS = 300;

/** Per page: whether paused has its clock stopped, and the release barriers waiting for it to run again. */
const pauses = new WeakMap();

/** PAUSE_TRIES bounds paused's retries (WP20 review 2, M3). */
const PAUSE_TRIES = 20;

/**
 * paused runs fn with the page's clock stopped (Playwright's, installed on the context before the page loads,
 * running as real time does otherwise), then lets it run again (in finally): no timer of the page fires and no
 * time passes as the page sees it inside fn, however long this process is held up (review 9 of WP5, finding 6).
 * It is the one place a test stops a page's clock (ui/tools/holds.test.ts).
 *
 * pauseAt needs a time ahead of the page's: it stops the clock, moves every timer already overdue to that time
 * and services each once (it does not replay missed intervals as runFor does), then pauses there, so the page's
 * time first moves on by up to 1 s. If this process is held up for more than that between reading the time and
 * pausing, pauseAt refuses the past time with the clock already stopped, and the time read again is current.
 *
 * With live, fn starts only on a page that can act (livePage): a page's socket runs through this process
 * (socketSwitch, the prefix proxy), so while the process is held up and the clock runs no pong arrives (after
 * 3000 ms without evidence the gate shuts, after 1500 ms of Checking the link is Lost); a page found not able to
 * act is let run until it is, then stopped again. A staged answer inside fn therefore comes before the command's
 * 5 s confirm timer, which does not run (review 10, finding 2). Inside fn, page.clock.runFor(ms) advances the
 * page's time by exactly ms.
 *
 * An answer released inside fn (holdAnswer, commandAnswer) is given to the page there; its barrier (a fresh
 * pong, once the clock runs) is waited for here, after the clock runs again, before paused returns.
 *
 * With live, fn also starts with the link's evidence dated at the stopped clock (one ping sent there and its pong
 * taken), so the gate stays open for its whole 3 s (GATE_MS) of the page's time inside fn, however old the evidence
 * was when the clock stopped: a press begun in fn and held by runFor is not ended by the link's loss (T-hold).
 *
 * With live, the page is kept able to act for as long as fn runs (review 3 of WP10, R3-M1; decision 28's rule on
 * tests that hold a command): outside paused a page proves its link by itself, pinging on its own clock; inside,
 * that clock is stopped and so are its pings, while the server's clock runs on, so a command pressed inside a long
 * hold would carry evidence the server rightly finds stale. So while fn runs this process sends the page's ordinary
 * ping on real time (window.glowstack.pingNow, every KEEP_ALIVE_MS, well inside the server's 4 s), and a command
 * pressed anywhere inside a live hold carries evidence as fresh as one pressed outside it, whatever this process's
 * delay between steps. Without live nothing pings: a read that stops the clock to starve the page of pongs (the gate
 * shutting, Checking, Lost) still can.
 *
 * What it does not cover: this process itself stopped for seconds (a loaded machine descheduling the driver). Then
 * the keep-alive stops with it, and so does every page's socket, which runs through this process (socketSwitch, the
 * prefix proxy), inside a hold or out of one: every test has that limit the same way, and no helper can mend it.
 */
export async function paused(page, fn, { live = false } = {}) {
  // Bounded (WP20 review 2, M3): a pause the clock keeps overtaking, or a page never live at a stopped clock, fails
  // naming which, rather than retrying for ever.
  for (let tries = 0; ; tries++) {
    if (tries === PAUSE_TRIES) throw new Error(`paused: the page was not live when its clock stopped, ${PAUSE_TRIES} times`);
    for (let at = 0; ; at++) {
      if (at === PAUSE_TRIES) throw new Error(`paused: the clock could not be stopped ahead of the page's time, ${PAUSE_TRIES} times`);
      const now = await page.evaluate(() => Date.now());
      try {
        await page.clock.pauseAt(now + 1000);
        break;
      } catch (err) {
        if (!/to the past/.test(String(err))) throw err;
      }
    }
    if (!live || (await page.evaluate(livePage))) break;
    await page.clock.resume();
    await within(page, 'paused: the page live again, its clock running', page.waitForFunction(livePage, null, { timeout: 0 }));
  }
  // The link's evidence dated now, at the stopped clock (T-hold): live at the stop says only that the newest pong is
  // less than GATE_MS (3 s) old as the page's time stands, and pauseAt has just moved that time on by up to 1 s. With
  // evidence 2.5 s old, fn's runFor(600) crosses 3 s before the keep-alive's first pong lands: the gate shuts, the
  // store's open → checking abandons every press (control.tsx's onLinkDown), and a hold begun in fn opens nothing.
  // One ping sent at the stopped clock and its pong taken (its ago is 0) gives fn the gate's whole 3 s of page time.
  if (live) {
    await page.evaluate(() => window.glowstack?.pingNow?.());
    await within(page, "paused: the link's evidence dated at the stopped clock", page.waitForFunction(() => typeof window.glowstack?.stamp !== 'function' || window.glowstack.stamp()?.ago === 0, null, { polling: 20, timeout: 0 }));
  }
  const state = { barriers: [] };
  pauses.set(page, state);
  // The keep-alive (live only), on this process's real time, stopped before the clock runs again.
  const keepAlive = live ? setInterval(() => void page.evaluate(() => window.glowstack?.pingNow?.()).catch(() => {}), KEEP_ALIVE_MS) : null;
  let ok = false;
  try {
    const out = await fn();
    ok = true;
    return out;
  } finally {
    if (keepAlive) clearInterval(keepAlive);
    pauses.delete(page);
    await page.clock.resume();
    // Only on the way out of a fn that finished: a failure is reported as it is, not as a barrier's timeout.
    if (ok) for (const b of state.barriers) await b();
  }
}

/**
 * freshPong waits until the page has taken a pong to a ping it sent after its own clock read at (performance.now(),
 * the clock the socket measures with): its stamp's ping (now - ago) came later. While the page's clock is stopped
 * no such ping can be sent, so this waits for the clock to run again (review 5 of WP8, M3). A press after it
 * carries evidence of the link from after the hold, never one counted before a long pause (which reads as pressed
 * while the link was failing: stale).
 */
function freshPong(page, at) {
  return page.waitForFunction((t) => {
    const s = typeof window.glowstack?.stamp === 'function' ? window.glowstack.stamp() : null;
    return s !== null && performance.now() - s.ago > t + 1; // ago is rounded to the ms
  }, at, { polling: 50 });
}

/**
 * holdAnswer holds the answers to this page's requests matching pattern
 * (decision 28, item 5; review 4 of WP8, M2): each request goes on at once
 * (route.fetch), so whatever answers it (the server, an asset) has it as
 * the page sent it, and its answer reaches the page only on release(). A
 * held request is never sent late: a command's freshness stamp is checked
 * by the server when the page pressed it, not when a test let it go. times
 * is how many requests it takes (1), 0 for every one until stop().
 * Resolves to { arrived, release, stop }: arrived resolves as the first is
 * fetched; release() answers every one held and resolves once they are
 * answered and the page has taken a fresh pong once its clock runs (freshPong:
 * review 5 of WP8, M3), so a press after it is as fresh as any. Inside paused
 * it resolves once they are answered, and paused waits for the pong after it
 * lets the clock run.
 */
export async function holdAnswer(page, pattern, { times = 1 } = {}) {
  return intercept(page, pattern, { hold: true }, times);
}

/**
 * failAnswer fails this page's next request matching pattern (times of them, 0 for every one until stop()), as a
 * link that drops it would: the page's fetch rejects and nothing reaches the server. For a read (a GET), never a
 * command (commandAnswer's { unsent: true } is that). Resolves to { arrived, stop }, as holdAnswer's.
 */
export async function failAnswer(page, pattern, { times = 1 } = {}) {
  return intercept(page, pattern, { unsent: true }, times);
}

/**
 * commandAnswer is the one way a test holds or fakes a command's answer
 * (ui/tools/holds.test.ts holds every test file to it). name is a command
 * ("tryon.change"); form is one of:
 *   { hold: true }                  the server does it at once; its answer reaches the page on release()
 *   { refuse: { code, text, fix? }, hold? }
 *                                   the server never sees it; the page is answered 409 with that, at once
 *                                   or (hold) on release()
 *   { lost: true }                  the server does it; the page's request fails: an answer that never arrives
 *   { unsent: true }                the request fails before the server sees it
 *   { unsent: true, hold: true }    the request waits, unsent, and fails on release(): the server never sees it, so
 *                                   it is never late there (the window before a command reaches its server: K2b
 *                                   review 1, S2)
 *   { late: true }                  the request waits, unsent, and goes to the server on release(): the server
 *                                   sees it after whatever happened meanwhile (a move on its way when another
 *                                   screen deleted its path: WP16 review 2, R2-M1)
 * Resolves to { arrived, release, stop }, as holdAnswer's.
 */
export async function commandAnswer(page, name, form, { times = 1 } = {}) {
  return intercept(page, new RegExp(`/api/ui/v1/do/${name.replace(/\./g, '\\.')}$`), form, times);
}

/**
 * ARRIVAL_MS is how long a held or faked command may take to reach its route once a case awaits its arrival: what
 * sends it is the page's (a screen committed, a press made), so a case whose prerequisite never happened fails here,
 * named, rather than holding the machine's one end-to-end slot until the runner's limit (K2b review 1, M4).
 */
export const ARRIVAL_MS = 20_000;

/**
 * loadCommands watches the commands a page sends while a route loads (a link's try-on: /try?look=…&on=…, ?pattern=,
 * ?edit=, ?add=, ?swap=, whose useSeed sends tryon.start, tryon.change or tryon.add as the screen opens; T-seed).
 * Started before the load; answered() stops watching and waits, bounded and named (within), until each has been
 * answered, and says which they were. A screen read before its own command is answered is in the window that
 * command's lock makes (app/lock.ts: what waits for it is drawn disabled), which is not the screen the route names.
 * The sweep, its motion pass and the shots read a route only after it (T-seed). To read that window on purpose, a
 * case holds the answer (commandAnswer) and reads before calling answered().
 */
export function loadCommands(page) {
  const sent = [];
  const listen = (r) => {
    if (r.method() === 'POST' && /\/api\/ui\/v1\/do\/[^/?]+$/.test(r.url())) sent.push(r);
  };
  page.on('request', listen);
  const names = () => sent.map((r) => r.url().slice(r.url().lastIndexOf('/do/') + 4));
  let listening = true;
  const stop = () => {
    if (listening) page.off('request', listen);
    listening = false;
  };
  return {
    names,
    /** stop lets go of the page's requests (answered does too); a second call does nothing. */
    stop,
    async answered() {
      stop();
      if (!sent.length) return [];
      const done = Promise.all(sent.map(async (r) => {
        const res = await r.response();
        await res?.finished();
      }));
      await within(page, `the route's own ${names().join(', ')} answered before it is read`, done);
      return names();
    },
  };
}

/** DIAGNOSE_MS is how long within waits for the page to say what it showed, once its bound has passed. */
export const DIAGNOSE_MS = 1000;

/**
 * within is a browser case's bounded wait (K2b review 1, M4: an await in a browser case always has a bound that fails
 * and names what it waited for): promise, or a failure naming what, and what the page showed then (its address,
 * whether it can act, its try-on, the start of its main text), which says which prerequisite was unmet. The failure
 * comes at ms, plus at most diagnose for the page's answer: the page's reading is best-effort, with its own bound,
 * so a page that no longer answers (the very thing that may have stalled) cannot hold the failure back (K2c review
 * 1, S2). page.evaluate runs with the page's clock stopped, so it reads inside paused too. page may be null, for a
 * wait with no page (a process's exit, a probe's socket: WP20 review 2, M3).
 */
export async function within(page, what, promise, ms = ARRIVAL_MS, { diagnose = DIAGNOSE_MS } = {}) {
  const op = begin(what); // the operation in flight, should the watchdog's ceiling come first (progress.mjs)
  let timer;
  let quiet;
  /** What the page shows now (its address, readiness and the reason, its try-on, its main text), bounded: best-effort. */
  const showing = () => {
    const read = Promise.resolve()
        .then(() =>
          page.evaluate(() => ({
            at: location.pathname + location.search,
            ready: typeof window.glowstack?.ready === 'function' ? window.glowstack.ready() : null,
            // What it still waits for, in its own words (app/ready.ts).
            notReady: typeof window.glowstack?.notReady === 'function' ? window.glowstack.notReady() : null,
            tryon: window.glowstack?.mine?.()?.tryon ?? null,
            main: (document.querySelector('main')?.innerText ?? document.body.innerText).slice(0, 160),
          })),
        )
        .catch((e) => `(the page could not be read: ${e.message})`);
    const silent = new Promise((ok) => (quiet = setTimeout(() => ok(`(the page did not answer within ${diagnose / 1000} s)`), diagnose)));
    return Promise.race([read, silent]).then(async (showed) => {
      clearTimeout(quiet);
      // The page's requests still unanswered (chrome tracks every context's): what a page that never became ready waits on.
      const waiting = await outstanding(page);
      return `the page then: ${JSON.stringify(showed)}; its requests unanswered: ${waiting.length ? waiting.join(', ') : 'none'}`;
    });
  };
  const late = new Promise((_, no) => {
    timer = setTimeout(() => {
      // A wait with no page (a process's exit, a probe's socket): what it waited for is all there is to say.
      if (!page) return no(new Error(`${what}: not within ${ms / 1000} s`));
      void showing().then((said) => no(new Error(`${what}: not within ${ms / 1000} s; ${said}`)));
    }, ms);
  });
  try {
    let out;
    try {
      out = await Promise.race([promise, late]);
    } catch (e) {
      fail(what, op);
      // What it waited for is named whichever bound came first (K2e review 2, S1r): an inner wait's own timeout
      // (Playwright's, its 20 s against ours) said only "page.waitForFunction: Timeout 20000ms exceeded". The inner
      // error is kept as the cause, its words after the name, then what the page still waits for (T-unroute: its own
      // not-ready reason and its requests unanswered), as at this bound. For every caller.
      const inner = e instanceof Error ? e : new Error(String(e));
      if (inner.message.startsWith(`${what}: `)) throw inner;
      const said = page ? await showing() : null;
      throw new Error(`${what}: ${inner.message}${said ? `; ${said}` : ''}`, { cause: inner });
    }
    checkpoint(what, op); // a wait met is an operation done (progress.mjs)
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * until polls fn (every 200 ms) until it is true, or fails at ms naming what. Each attempt is raced against the
 * time left, so an attempt that never settles (a page that stopped answering) cannot hold the failure back (K2c
 * review 1, S2: the same shape as within's reading).
 */
export async function until(fn, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const left = end - Date.now();
    if (left <= 0) break;
    let timer;
    const late = new Promise((ok) => (timer = setTimeout(() => ok('late'), left)));
    const got = await Promise.race([Promise.resolve().then(fn), late]).finally(() => clearTimeout(timer));
    if (got === 'late') break;
    if (got) {
      checkpoint(what); // a wait met is an operation done (progress.mjs)
      return;
    }
    await new Promise((ok) => setTimeout(ok, Math.min(200, Math.max(0, end - Date.now()))));
  }
  throw new Error(`timed out: ${what} (not within ${ms / 1000} s)`);
}

/**
 * routed is the one way a test routes a page's requests through a handler of its own, and takes the route away safely
 * (T-unroute). Playwright's unroute does not wait for a handler still running, and a request the handler has taken
 * but not yet answered (an answer it holds, or one it is fetching) then goes on without it: its later fulfill is
 * refused ("Route is already handled!"), and a rejection nobody awaits fails the file after every case passed.
 *
 * The handler is given the route as usual. Resolves to { stop }: stop() closes the route (a request arriving now goes
 * straight on, never into the handler), waits for every handler call still running to end (bounded and named: a
 * handler waiting on something that never comes fails here, saying so), lets each request still held go on as if
 * unrouted (its kept fulfill, called later, then does nothing), removes the route (these two even when the bound is
 * reached, before its failure is thrown), and throws the first error any handler call threw, where the test awaits it. Nothing a handler does is left to reject unawaited.
 */
export async function routed(page, pattern, handler, opts) {
  let closed = false;
  const running = new Set(); // the handler's calls not yet returned
  const taken = new Set(); // requests taken by the handler and not yet answered
  const errors = [];
  const wrap = (route) => {
    let done = false;
    const end = (p) => {
      taken.delete(route);
      heldBy.delete(route.request());
      done = true;
      return p;
    };
    // Answered by stop already (gone on): a later answer does nothing, rather than being refused.
    const once = (fn) => (...args) => (done ? Promise.resolve() : end(fn(...args)));
    taken.add(route);
    heldBy.set(route.request(), String(pattern));
    return {
      fetch: (o) => route.fetch(o),
      request: () => route.request(),
      fulfill: once((o) => route.fulfill(o)),
      abort: once((c) => route.abort(c)),
      fallback: once((o) => route.fallback(o)),
      goneOn: () => (done ? null : end(route.fallback())),
    };
  };
  const wraps = new Map();
  const onRoute = (route, request) => {
    if (closed) return route.fallback();
    const r = wrap(route);
    wraps.set(route, r);
    const call = (async () => {
      try {
        await handler(r, request);
      } catch (e) {
        errors.push(e);
      }
    })();
    running.add(call);
    void call.finally(() => running.delete(call));
    return call;
  };
  await page.route(pattern, onRoute, opts);
  return {
    async stop() {
      closed = true;
      try {
        await within(null, `the handler of ${pattern} done before it is removed`, (async () => {
          while (running.size) await Promise.all([...running]);
        })());
      } finally {
        // Even when a handler call outlasts the bound: what it holds goes on and the route is removed, so nothing of
        // it stays on the page; the bound's failure is then thrown.
        for (const route of [...taken]) await wraps.get(route)?.goneOn();
        await page.unroute(pattern, onRoute);
      }
      if (errors.length) throw errors[0];
    },
  };
}

async function intercept(page, pattern, form, times) {
  let first;
  const came = new Promise((ok) => (first = ok));
  // Bounded where it is awaited (a thenable: the bound starts when a case waits on it, not when the route is set).
  const arrived = { then: (ok, bad) => within(page, `the request ${pattern} reaching the test`, came).then(ok, bad) };
  const held = [];
  let releasing = null;
  const handler = async (route) => {
    if (form.late) {
      first();
      // Fetched only on release, then fulfilled with the server's own answer (the harness continues nothing).
      const go = async () => route.fulfill({ response: await route.fetch() });
      if (releasing) await go();
      else held.push(go);
      return;
    }
    if (form.unsent && form.hold) {
      first();
      const fail = () => route.abort('failed');
      if (releasing) await fail();
      else held.push(fail);
      return;
    }
    if (form.unsent) {
      first();
      await route.abort('failed');
      return;
    }
    if (form.refuse && !form.hold) {
      first();
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: form.refuse }) });
      return;
    }
    // Fetched at once (a refusal is the server's never-seen request: nothing fetched).
    const response = form.refuse ? null : await route.fetch();
    first();
    if (form.lost) {
      await route.abort('failed');
      return;
    }
    const answer = () =>
      response ? route.fulfill({ response }) : route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: form.refuse }) });
    if (releasing) await answer();
    else held.push(answer);
  };
  // Routed (above): stop() leaves nothing of the handler running or held, so no answer is refused after it.
  const route = await routed(page, pattern, handler, times ? { times } : undefined);
  return {
    arrived,
    async release() {
      const at = await page.evaluate(() => performance.now());
      releasing = true;
      for (const a of held.splice(0)) await a();
      const barrier = () => freshPong(page, at);
      const p = pauses.get(page);
      if (p) p.barriers.push(barrier);
      else await barrier();
    },
    stop: () => route.stop(),
  };
}
