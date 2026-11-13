// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// navigate.mjs's decision, on a stand-in page that emits the events
// Playwright emits, in the order it emits them: one case per path. The
// same paths against Chrome are in ../navigate.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { follow, leave } from '../navigate.mjs';

const ABORTED = 'net::ERR_ABORTED';

/** page is a stand-in Playwright page; errors are what follow records. */
function page() {
  const p = new EventEmitter();
  const frame = {};
  p.mainFrame = () => frame;
  p.errors = [];
  p.state = follow(p, (line) => p.errors.push(line));
  let n = 0;
  /** request starts a request: a subresource, or the main frame's navigation. */
  p.request = (nav = false) => {
    const url = `http://h/${nav ? 'doc' : 'r'}${++n}`;
    const r = { url: () => url, isNavigationRequest: () => nav, frame: () => frame, why: null };
    r.failure = () => (r.why ? { errorText: r.why } : null);
    p.emit('request', r);
    return r;
  };
  p.abort = (r, why = ABORTED) => {
    r.why = why;
    p.emit('requestfailed', r);
  };
  p.finish = (r) => p.emit('requestfinished', r);
  p.respond = (r) => p.emit('response', { request: () => r });
  /** commit loads a new document: its navigation, response and commit. */
  p.commit = () => {
    const doc = p.request(true);
    p.respond(doc);
    p.emit('framenavigated', frame);
    return doc;
  };
  return p;
}

test('a load the test makes: the old page\'s requests it cuts off, a late one included, are not errors', async () => {
  const p = page();
  const early = p.request();
  await leave(p, async () => {
    const late = p.request(); // the old page starts it after the call
    p.commit();
    p.abort(early);
    p.abort(late);
  });
  assert.deepEqual(p.errors, []);
  assert.equal(p.state.owner.size + p.state.left.size, 0, 'settled requests are let go');
});

test('a redirect: each hop is the destination\'s, and the old page\'s abort is not an error', async () => {
  const p = page();
  const old = p.request();
  await leave(p, async () => {
    const hop = p.request(true);
    p.respond(hop); // 302
    p.commit(); // the hop it was sent to, committed
    p.abort(old);
  });
  assert.deepEqual(p.errors, []);
});

test('a leave whose action fails: an abort after it, and one during it, are errors', async () => {
  const p = page();
  const during = p.request();
  await assert.rejects(leave(p, async () => {
    p.abort(during); // nothing committed: not the test's doing
    throw new Error('the navigation failed');
  }));
  const after = p.request();
  p.abort(after);
  assert.deepEqual(p.errors, [`failed: ${during.url()} ${ABORTED}`, `failed: ${after.url()} ${ABORTED}`]);
});

test('the destination\'s own request, aborted, is an error, whatever commits after it', async () => {
  for (const retried of [false, true]) {
    const p = page();
    await leave(p, async () => {
      p.abort(p.request(true));
      if (retried) p.commit(); // another document commits all the same
    });
    assert.equal(p.errors.length, 1, `retried: ${retried}`);
    assert.match(p.errors[0], /doc\d+ net::ERR_ABORTED$/);
  }
});

test('a same-document navigation excuses nothing', async () => {
  const p = page();
  const r = p.request();
  await leave(p, async () => {
    p.emit('framenavigated', p.mainFrame()); // the history API: no document
    p.abort(r);
  });
  assert.deepEqual(p.errors, [`failed: ${r.url()} ${ABORTED}`]);
});

test('the new document\'s own aborts, and any other failure, are errors', async () => {
  const p = page();
  const old = p.request();
  await leave(p, async () => {
    p.commit();
    p.abort(old, 'net::ERR_CONNECTION_RESET'); // not an abort: the network's
  });
  p.abort(p.request()); // the current document's
  assert.equal(p.errors.length, 2);
});
