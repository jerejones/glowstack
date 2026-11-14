// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a restart of the server leaves this screen with (client.ts): the
// record restart() gives the page (window.glowstack.restart), kept until
// the next restart. The commands' own rule for a restart is
// commands.test.ts's; here they are played by the test.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Commands, Restart } from './commands.ts';
import { booted, provideCommands, restart } from './client.ts';

const restarts = new Map<string, Restart>([
  ['B2', { hadUndo: false, hadPending: true }],
  ['B3', { hadUndo: true, hadPending: false }],
]);
const cmds: Commands = {
  floor() {},
  send() { throw new Error('not used'); },
  press() { throw new Error('not used'); },
  booted: (boot) => restarts.get(boot) ?? null,
  waiting: () => 0,
};
provideCommands(cmds, () => null);

test('restart() is what the last restart left: nothing before one, then each restart\'s own', () => {
  booted('B1', null);
  assert.equal(restart(), null, 'the first boot is no restart');
  booted('B2', null);
  assert.deepEqual(restart(), { hadUndo: false, hadPending: true }, 'a command was unanswered at the restart');
  booted('B2', null);
  assert.deepEqual(restart(), { hadUndo: false, hadPending: true }, 'the same boot again keeps what the restart left');
  booted('B3', 'Take Quiet blue off Fence');
  assert.deepEqual(restart(), { hadUndo: true, hadPending: false }, 'the next restart replaces it');
});
