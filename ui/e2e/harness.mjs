// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Shared by the end-to-end tests: start Glowstack on an example site, open
// a browser, put a proxy in front. Nothing here reaches a controller:
// Glowstack runs with --output none and its WLED devices off.
//
// Playwright is not a dependency of this repo. It is loaded from
// $PLAYWRIGHT, a path to the package (scripts/check.sh skips these tests
// without it). The browser is $CHROME, else /usr/bin/google-chrome if it
// exists, else Playwright's own, with the software WebGL flags measure.js
// uses. $GLOWSTACK_BIN is the binary to test; without it one is built.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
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

/** chrome launches Chromium the way measure.js does. */
export function chrome(pw) {
  const exe = process.env.CHROME || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
  return pw.chromium.launch({
    headless: true,
    executablePath: exe,
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
  });
}

/** webkit launches WebKit, or returns null when Playwright has none installed. */
export async function webkit(pw) {
  if (!existsSync(pw.webkit.executablePath())) return null;
  return pw.webkit.launch({ headless: true });
}

let builtBin;
function binary(dir) {
  if (process.env.GLOWSTACK_BIN) return process.env.GLOWSTACK_BIN;
  if (!builtBin) {
    builtBin = join(dir, 'glowstack');
    execFileSync('go', ['build', '-o', builtBin, './cmd/glowstack'], { cwd: ROOT, stdio: 'inherit' });
  }
  return builtBin;
}

/**
 * startGlowstack runs Glowstack on a site, with a copy of its data folder in
 * a temporary directory (never the committed one), on a free loopback port.
 * bin is the binary to run (default: $GLOWSTACK_BIN, or one built here).
 * It resolves to { url, stop }.
 */
export async function startGlowstack(site = SITE, { bin } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'glowstack-e2e-'));
  const data = join(tmp, 'data');
  cpSync(join(site, 'data'), data, { recursive: true });
  const child = spawn(bin ?? binary(tmp), [
    '--config', join(site, 'config'), '--data', data,
    '--http', '127.0.0.1:0', '--output', 'none', '--wled-bind', 'off',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  // Never outlive the test run, even when it is killed mid-way.
  const orphan = () => child.kill('SIGKILL');
  process.once('exit', orphan);
  let log = '';
  const url = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('glowstack did not start:\n' + log)), 30_000);
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const m = /msg="http listening" addr=(\S+)/.exec(log);
      if (m) { clearTimeout(timer); ok('http://' + m[1]); }
    });
    child.on('exit', (code) => { clearTimeout(timer); fail(new Error(`glowstack exited ${code}:\n${log}`)); });
  });
  const stop = async () => {
    if (child.exitCode === null) {
      const done = new Promise((ok) => child.once('exit', ok));
      child.kill('SIGINT');
      await done;
    }
    process.off('exit', orphan);
    rmSync(tmp, { recursive: true, force: true });
  };
  return { url, stop, log: () => log };
}

let builtCtl;
/**
 * busy puts a site's standard looks on with its busy.sh (twelve looks,
 * among them the 40-character name), through glowctl: ctl, else
 * $GLOWCTL_BIN, else one built into the system's temporary directory and
 * removed on exit.
 */
export function busy(url, site = SITE, ctl = process.env.GLOWCTL_BIN) {
  if (!ctl) {
    if (!builtCtl) {
      const dir = mkdtempSync(join(tmpdir(), 'glowstack-e2e-ctl-'));
      process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
      builtCtl = join(dir, 'glowctl');
      execFileSync('go', ['build', '-o', builtCtl, './cmd/glowctl'], { cwd: ROOT, stdio: 'inherit' });
    }
    ctl = builtCtl;
  }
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
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }),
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

/** watch records a page's requests and every error it reports. */
export function watch(page) {
  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('uncaught: ' + e.message));
  page.on('requestfailed', (r) => errors.push('failed: ' + r.url() + ' ' + (r.failure()?.errorText ?? '')));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  return { requests, errors };
}
