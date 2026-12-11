// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Shared by the end-to-end specs: start Glowstack on an example site (with
// fakewled on loopback, or no output at all), open Chromium, wait for a
// page to be ready. Nothing here reaches a controller.
//
// Playwright is not a dependency of this repo: it is loaded from
// $PLAYWRIGHT, a path to the package (scripts/check.sh skips these specs
// without it). $GLOWSTACK_BIN and $GLOWCTL_BIN are the binaries to test,
// with fakewled beside the first; without them each is built here.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launch } from './launch.mjs';

export const ROOT = resolve(import.meta.dirname, '../..');
/** The large fictional site: the worst case. */
export const SITE = join(ROOT, 'examples/fictional-large');

export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export const DESK = { viewport: { width: 1440, height: 900 } };

/** playwright is the package at $PLAYWRIGHT, or null when it is unset. */
export function playwright() {
  return process.env.PLAYWRIGHT ? createRequire(import.meta.url)(process.env.PLAYWRIGHT) : null;
}

/** chrome launches headless Chromium through launch.mjs (the GPU, or software WebGL). */
export const chrome = (pw, options) => launch(pw, options);

const built = {};
/** bin is $<env>, a sibling of $GLOWSTACK_BIN, or one built here and removed at exit. */
function bin(name, env) {
  if (env && process.env[env]) return process.env[env];
  const beside = process.env.GLOWSTACK_BIN && join(process.env.GLOWSTACK_BIN, '..', name);
  if (beside && existsSync(beside)) return beside;
  if (!built[name]) {
    const dir = mkdtempSync(join(tmpdir(), 'glowstack-e2e-bin-'));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    built[name] = join(dir, name);
    execFileSync('go', ['build', '-o', built[name], './cmd/' + name], { cwd: ROOT, stdio: 'inherit' });
  }
  return built[name];
}

/** freePort asks the system for a free loopback port. */
const freePort = () => new Promise((ok, fail) => {
  const s = net.createServer().once('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => ok(port));
  });
});

/** waitLog resolves once re matches what read() returns, polling it, or fails after ms. */
async function waitLog(read, re, what, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (re.test(read())) return;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error(`${what} not seen in ${ms / 1000} s:\n${read()}`);
}

/** stopProc signals p and waits for it to exit, killing it after 10 s. */
async function stopProc(p, sig = 'SIGTERM') {
  if (!p || p.exitCode !== null || p.signalCode !== null) return;
  const done = new Promise((ok) => p.once('exit', ok));
  p.kill(sig);
  const t = setTimeout(() => p.kill('SIGKILL'), 10_000);
  await done;
  clearTimeout(t);
}

/**
 * startGlowstack runs Glowstack on site with a copy of its data folder (its
 * timed looks switched off: they start by the wall clock), on a free
 * loopback port. With fakes, its output goes to fakewled on loopback with
 * the site's fake/fakewled.flags; without, there is none. stop() ends both;
 * kill() ends Glowstack alone, and start() runs it again on the same port
 * and data. Resolves to { url, data, stop, kill, start, log }.
 */
export async function startGlowstack(site = SITE, { fakes = false, fps = 1 } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'glowstack-e2e-'));
  const data = join(tmp, 'data');
  if (existsSync(join(site, 'data'))) cpSync(join(site, 'data'), data, { recursive: true });
  const lib = join(data, 'library.yaml');
  if (existsSync(lib)) {
    const text = readFileSync(lib, 'utf8');
    writeFileSync(lib, text.replace(/^schedule:\n(?: .*\n|\n)*/m, (s) => s.replace(/^(\s+)on: true$/gm, '$1on: false')));
  }
  let fake = null;
  let out = ['--output', 'none'];
  let fakeLog = '';
  if (fakes) {
    const flagsFile = join(site, 'fake', 'fakewled.flags');
    const flags = existsSync(flagsFile) ? readFileSync(flagsFile, 'utf8').trim().split(/\s+/).filter(Boolean) : [];
    for (let attempt = 0; attempt < 8; attempt++) {
      const base = 20000 + ((process.pid * 19 + attempt * 29 + Math.floor(Math.random() * 100)) % 400) * 64;
      fakeLog = '';
      fake = spawn(bin('fakewled'), ['--from-config', join(site, 'config'), '--base-port', String(base), '--stats', '0', ...flags], { stdio: ['ignore', 'ignore', 'pipe'] });
      fake.stderr.on('data', (c) => (fakeLog += c));
      const exited = new Promise((_, fail) => fake.once('exit', (code) => fail(new Error(`fakewled exited ${code}:\n${fakeLog}`))));
      exited.catch(() => {});
      let ok = false;
      try {
        await Promise.race([waitLog(() => fakeLog, /msg="fakes started"/, 'fakewled start'), exited]);
        await new Promise((r) => setTimeout(r, 50));
        ok = fake.exitCode === null && !/address already in use/i.test(fakeLog);
      } catch {
        ok = false;
      }
      if (ok) {
        out = ['--loopback', String(base)];
        break;
      }
      await stopProc(fake);
      fake = null;
    }
    if (!fake) throw new Error(`fakewled failed to bind a free port block:\n${fakeLog}`);
  }
  const addr = `127.0.0.1:${await freePort()}`;
  let child = null;
  let log = '';
  const start = async () => {
    log = '';
    child = spawn(bin('glowstack', 'GLOWSTACK_BIN'), ['--config', join(site, 'config'), '--data', data, '--http', addr, ...out, '--wled-bind', 'off', '--fps', String(fps)], { stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (c) => (log += c));
    const exited = new Promise((_, fail) => child.once('exit', (code) => fail(new Error(`glowstack exited ${code}:\n${log}`))));
    exited.catch(() => {});
    await Promise.race([waitLog(() => log, /msg="http listening"/, 'glowstack start'), exited]);
  };
  const orphans = () => {
    child?.kill('SIGKILL');
    fake?.kill('SIGKILL');
  };
  process.once('exit', orphans);
  try {
    await start();
  } catch (e) {
    orphans();
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  return {
    url: `http://${addr}`,
    data,
    log: () => log,
    start,
    kill: () => stopProc(child, 'SIGKILL'),
    stop: async () => {
      await stopProc(child, 'SIGINT');
      await stopProc(fake);
      process.off('exit', orphans);
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

/** busy puts the site's standard looks on with its busy.sh, through glowctl. */
export function busy(url, site = SITE, ctl = bin('glowctl', 'GLOWCTL_BIN')) {
  execFileSync(join(site, 'busy.sh'), { env: { ...process.env, GLOWCTL: ctl, GLOWSTACK_URL: url }, stdio: ['ignore', 'ignore', 'inherit'] });
}

/** glowctl runs glowctl against url with args and returns what it printed. */
export const glowctl = (url, ...args) => execFileSync(bin('glowctl', 'GLOWCTL_BIN'), ['--server', url, ...args], { encoding: 'utf8' });

/** proxy serves target under prefix ("/lights"), stripping it, as a reverse proxy would; WebSockets pass as bytes. */
export async function proxy(target, prefix) {
  const to = new URL(target);
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(prefix + '/')) return void res.writeHead(404).end(`outside the prefix: ${req.url}`);
    const up = http.request({ host: to.hostname, port: to.port, method: req.method, path: req.url.slice(prefix.length), headers: { ...req.headers, host: to.host } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', (e) => res.writeHead(502).end(String(e)));
    req.pipe(up);
  });
  const sockets = new Set();
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(Number(to.port), to.hostname, () => {
      let h = `${req.method} ${req.url.slice(prefix.length)} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) h += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      up.write(h + '\r\n');
      if (head.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    for (const s of [socket, up]) {
      sockets.add(s);
      s.on('error', () => {
        socket.destroy();
        up.destroy();
      }).on('close', () => sockets.delete(s));
    }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}${prefix}`,
    close: () => new Promise((ok) => {
      for (const s of sockets) s.destroy();
      server.close(ok);
    }),
  };
}

/** watch collects a page's console errors, uncaught errors and failed responses, as lines. */
export function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`uncaught: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  return errors;
}

/**
 * readyNow runs in the page: whether the screen is drawn, from the DOM
 * alone: fonts loaded, the app mounted with its heading, every lights gate
 * live, no placeholder still loading and the house's picture drawn (or its
 * fallback). A page without the app needs its fonts only.
 */
export function readyNow() {
  if (document.fonts.status !== 'loaded') return false;
  const root = document.getElementById('root');
  if (!root) return true;
  return root.childElementCount > 0
    && document.querySelector('h1[data-heading]') !== null
    && [...document.querySelectorAll('[data-gate]')].every((g) => g.getAttribute('data-live') === 'true')
    && document.querySelector('[data-loading], [data-house="loading"]') === null;
}

/** waitReady waits for readyNow. */
export async function waitReady(page, { timeout = 20_000 } = {}) {
  await page.waitForFunction(readyNow, null, { timeout, polling: 50 });
}

/** open loads url in a new page of ctx, watched, and waits for it to be ready. Resolves to { page, errors }. */
export async function open(ctx, url, opts) {
  const page = await ctx.newPage();
  const errors = watch(page);
  await page.goto(url, { waitUntil: 'load' });
  await waitReady(page, opts);
  return { page, errors };
}
