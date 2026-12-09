// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// watch()'s one allowance for a request the page ends itself (review 4, N1):
// the studio's handles abort a roofline path's request a newer definition
// superseded. Only that abort is excused; the endpoint's error answers and
// every other request's failure are still the page's errors.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pathAborted } from '../harness.mjs';

test("a roofline path's request the handles ended is excused; nothing else is", () => {
  const at = 'http://127.0.0.1:44125';
  assert.ok(pathAborted(`failed: ${at}/api/ui/v1/travels/path?def=%7B%22origin%22%3A%22gate-w%22%7D net::ERR_ABORTED`));
  assert.ok(pathAborted(`failed: ${at}/prefix/api/ui/v1/travels/path?def=x net::ERR_ABORTED`), 'under a base path');
  assert.ok(!pathAborted(`failed: ${at}/api/ui/v1/travels/path?def=x net::ERR_FAILED`), 'a request that failed, not ended');
  assert.ok(pathAborted(`failed: ${at}/api/ui/v1/views/travel?path=fence-run&gen=1 net::ERR_ABORTED`), "a view's path another path overtook (WP16)");
  assert.ok(!pathAborted(`failed: ${at}/api/ui/v1/views/travel?path=x net::ERR_FAILED`), "a view's path that failed, not ended");
  assert.ok(!pathAborted(`failed: ${at}/api/ui/v1/views/wiring?path=x net::ERR_ABORTED`), 'another view');
  assert.ok(!pathAborted(`failed: ${at}/api/ui/v1/site net::ERR_ABORTED`), "another request's abort");
  assert.ok(!pathAborted(`failed: ${at}/api/ui/v1/travels?def=x net::ERR_ABORTED`), 'the travels list, not the path');
  assert.ok(!pathAborted(`http 413: ${at}/api/ui/v1/travels/path?def=x`), "the endpoint's refusal");
  assert.ok(!pathAborted(`failed: ${at}/api/ui/v1/travels/path?def=x net::ERR_ABORTED trailing`), 'the whole line');
});
