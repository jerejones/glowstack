// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A test file's operations, for the end-to-end runner's watchdog
// (select/run.mjs, lanes; WP20 review 2, M3, and review 3, M2). The runner
// names a file in GLOWSTACK_E2E_PROGRESS; each record is one line of JSON
// appended to it: { kind, at, what, where }. begin says an operation
// started (a bounded wait, a page load), checkpoint that one finished (or
// that a piece of divisible work did: one screen of the sweep measured).
// where is the test's own line that asked for it (the first frame of the
// stack outside this file, the harness and navigate.mjs).
//
// What the watchdog counts is advancement: a finished operation counts the
// first time its name comes from its place, and the same name again from
// the same place does not (a loop that waits on what is already true
// renews nothing). Output is not progress, and nothing here says "still
// alive". An operation with no checkpoint inside it cannot be told from a
// hang before the watchdog's ceiling: the run then says the file stalled,
// naming the operation that was active and the last one that finished.
// Run outside the runner (no file named), it does nothing.

import { appendFileSync } from 'node:fs';

const FILE = process.env.GLOWSTACK_E2E_PROGRESS || null;
const HELPERS = /[/\\](progress|harness|navigate)\.mjs:/;

/** where is the first frame of the stack outside the helpers: the test's line that asked. */
function where() {
  for (const l of (new Error().stack ?? '').split('\n').slice(1)) {
    if (HELPERS.test(l)) continue;
    const m = /\(?((?:file:\/\/)?[^()\s]+:\d+):\d+\)?\s*$/.exec(l.trim());
    if (m) return m[1].replace(/^file:\/\//, '').replace(/^.*[/\\]ui[/\\]e2e[/\\]/, '');
  }
  return '';
}

let next = 0;

function record(kind, what, id) {
  if (!FILE) return;
  try {
    appendFileSync(FILE, JSON.stringify({ kind, at: Date.now(), what: String(what).slice(0, 200), where: where(), ...(id ? { id } : {}) }) + '\n');
  } catch {}
}

/**
 * begin records that an operation named what started, and returns its identity (review 4, S1): its finish
 * (checkpoint) or its failure (fail) names the same, so an operation is closed by its own end, whatever words
 * each says, and two that overlap under one name are told apart.
 */
export function begin(what) {
  const id = `${process.pid}.${++next}`;
  record('begin', what, id);
  return id;
}

/** checkpoint records that an operation (or a piece of divisible work) named what finished; id closes the one begun. */
export function checkpoint(what, id) {
  record('done', what, id);
}

/** fail records that the operation begun as id ended without finishing (named what). */
export function fail(what, id) {
  record('fail', what, id);
}
