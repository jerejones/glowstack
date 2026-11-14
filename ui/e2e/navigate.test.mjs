// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// navigate.mjs against Chrome (K1 review 2, R2-M1): what a test's own
// full page load cuts off is not the page's error, by the document the
// requests belong to, and nothing else is excused. One case per path, on a
// server of its own that holds each request until the case lets it go (no
// Glowstack). The same decision on a stand-in page is unit/navigate.test.mjs.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { chrome, goto, leave, playwright, watch, within } from './harness.mjs';

describe('a test\'s own page loads', { concurrency: 1 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  let server, base, browser;
  // Held requests, by path: answered or dropped by the case; seen(path)
  // resolves once the server has one.
  const held = new Map();
  const waiting = new Map();
  // Bounded (WP20 review 2, M3): a request the page never made fails the case, naming it.
  const seen = (path) => within(null, `the page's request for ${path}, held at the server`, held.has(path) ? Promise.resolve() : new Promise((ok) => waiting.set(path, ok)));
  // The old page's first request after the next document was asked for
  // is held (lateFrom: the navigation has begun); the others answered at
  // once, so held requests never fill the browser's connections.
  let lateFrom = false;
  let lateHeld = null;
  before(async () => {
    if (skip) return;
    server = http.createServer((q, s) => {
      const path = new URL(q.url, 'http://x').pathname;
      if (path === '/redirect') {
        s.writeHead(302, { location: '/page' });
        s.end();
        return;
      }
      if (path.startsWith('/late')) {
        if (!lateFrom || lateHeld) {
          s.writeHead(204);
          s.end();
          return;
        }
        lateHeld = path;
        held.set('late', s);
        waiting.get('late')?.();
        return;
      }
      if (path.startsWith('/hold')) {
        held.set(path, s);
        waiting.get(path)?.();
        return;
      }
      s.setHeader('content-type', 'text/html');
      s.end('<!doctype html><title>page</title>');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
    server?.closeAllConnections();
    server?.close();
  });

  /** open is a page on /page, watched. */
  async function open() {
    const page = await browser.newPage();
    const w = watch(page);
    await goto(page, base + '/page');
    return { page, w };
  }

  /** fetchHeld starts a fetch the server holds, from the page, abortable as window.ac. */
  async function fetchHeld(page, path) {
    await page.evaluate((u) => {
      window.ac = new AbortController();
      fetch(u, { signal: window.ac.signal }).catch(() => {});
    }, base + path);
    await seen(path);
  }

  /** failed resolves once page reports url's request failed. */
  const failed = (page, path) => page.waitForEvent('requestfailed', (r) => r.url() === base + path);

  test('a load the test makes: the old page\'s requests, one it starts late included, are not errors', { skip }, async () => {
    const { page, w } = await open();
    try {
      await fetchHeld(page, '/hold-early');
      // The old page starts requests on its own every few milliseconds; the
      // next document is answered only once one has started after the
      // navigation began.
      await page.evaluate(() => { window.timer = setInterval(() => fetch('/late-' + Math.random()).catch(() => {}), 5); });
      const cut = failed(page, '/hold-early');
      const nav = goto(page, base + '/hold-next');
      await seen('/hold-next');
      lateFrom = true;
      await seen('late');
      const cutLate = failed(page, lateHeld);
      held.get('/hold-next').end('<!doctype html><title>next</title>');
      await nav;
      await Promise.all([cut, cutLate]);
      assert.deepEqual(w.errors, []);
    } finally {
      await page.close();
    }
  });

  test('a redirect: the old page\'s request is not an error', { skip }, async () => {
    const { page, w } = await open();
    try {
      await fetchHeld(page, '/hold-redirect');
      const cut = failed(page, '/hold-redirect');
      await goto(page, base + '/redirect');
      await cut;
      assert.deepEqual(w.errors, []);
    } finally {
      await page.close();
    }
  });

  test('a leave whose action fails: an abort after it is an error', { skip }, async () => {
    const { page, w } = await open();
    try {
      await assert.rejects(leave(page, () => Promise.reject(new Error('the navigation failed'))));
      await fetchHeld(page, '/hold-after');
      const cut = failed(page, '/hold-after');
      await page.evaluate(() => window.ac.abort());
      await cut;
      assert.deepEqual(w.errors, [`failed: ${base}/hold-after net::ERR_ABORTED`]);
    } finally {
      await page.close();
    }
  });

  test('the destination\'s own request, aborted, is an error', { skip }, async () => {
    const { page, w } = await open();
    try {
      await page.route('**/bad', (r) => r.abort('aborted'));
      await assert.rejects(goto(page, base + '/bad'));
      assert.deepEqual(w.errors, [`failed: ${base}/bad net::ERR_ABORTED`]);
    } finally {
      await page.close();
    }
  });

  test('a same-document navigation excuses nothing', { skip }, async () => {
    const { page, w } = await open();
    try {
      await fetchHeld(page, '/hold-same');
      await leave(page, () => page.evaluate(() => history.pushState(null, '', '/page#moved')));
      const cut = failed(page, '/hold-same');
      await page.evaluate(() => window.ac.abort());
      await cut;
      assert.deepEqual(w.errors, [`failed: ${base}/hold-same net::ERR_ABORTED`]);
    } finally {
      await page.close();
    }
  });
});
