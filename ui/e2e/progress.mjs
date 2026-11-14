// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A test file's completed operations, for the end-to-end runner's
// watchdog (select/run.mjs, lanes; WP20 review 2, M3). The runner names a
// file in GLOWSTACK_E2E_PROGRESS; each checkpoint is one line of JSON
// appended to it: { at, what }. A checkpoint is a finished operation (a
// bounded wait met, a page loaded, one screen of the sweep measured),
// never a log line: what the watchdog counts is work done, so a file that
// works for long without a word is left alone, and one that keeps
// talking while it waits on nothing is not. Run outside the runner (no
// file named), a checkpoint does nothing.

import { appendFileSync } from 'node:fs';

const FILE = process.env.GLOWSTACK_E2E_PROGRESS || null;

/** checkpoint records that an operation finished, named by what. */
export function checkpoint(what) {
  if (!FILE) return;
  try {
    appendFileSync(FILE, JSON.stringify({ at: Date.now(), what: String(what).slice(0, 200) }) + '\n');
  } catch {}
}
