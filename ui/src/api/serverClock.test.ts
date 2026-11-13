// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteServerWall, offsetOf, serverNow } from './serverClock.ts';

test("the server's clock: the phone's own until a pong, then the phone's plus the difference a pong showed", () => {
  assert.equal(serverNow(1000), 1000, 'before any pong, the phone\'s own');
  const server = Date.UTC(2026, 10, 13, 20, 0);
  const phone = Date.UTC(2030, 0, 1, 12, 0); // a phone years ahead
  assert.equal(offsetOf(server, phone), server - phone);
  noteServerWall(server, phone);
  assert.equal(serverNow(phone + 60_000), server + 60_000, 'a minute later on the phone is a minute later on the server');
  noteServerWall(0, phone + 1);
  assert.equal(serverNow(phone), server, 'a pong with no clock changes nothing');
});
