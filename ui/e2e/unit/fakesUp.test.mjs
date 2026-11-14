// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The harness's wait for the fakes ends, whatever they do (WP15 review 2,
// S1; the reviewer's probe, harness-exit.mjs): a fakewled that exits first
// fails the wait, a fakewled that never says it has started its fakes fails
// it at its deadline with what it was waiting for, and in both cases the
// wait's polling stops, so nothing of it keeps the process alive. Real
// children, no sleep: the deadline is the wait's own, made short here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fakesUp } from '../harness.mjs';

/** timers is how many of the process's active resources are timers (the wait's polling and deadline among them). */
const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

test('a fakewled that exits first: the wait fails at once, saying so, and leaves no timer running', async () => {
  const before = timers();
  const child = spawn('/bin/sh', ['-c', 'exit 1']);
  await assert.rejects(fakesUp(child, () => ''), /fakewled exited 1 while the harness waited for the "fakes started" line/);
  assert.equal(timers(), before, 'its polling and its deadline stopped');
});

test('a fakewled that never says it has started: the wait fails at its deadline with what it waited for, and stops', async () => {
  const before = timers();
  const child = spawn('/bin/sh', ['-c', 'read never']); // alive, says nothing, until its stdin closes
  try {
    await assert.rejects(fakesUp(child, () => 'msg="fake WLED" name=shed listen=127.0.0.1:1\n', { deadline: 50 }), /not ready after 0.05 s: the harness was waiting for the "fakes started" line/);
    assert.equal(timers(), before, 'its polling and its deadline stopped');
  } finally {
    child.kill('SIGKILL');
  }
});
