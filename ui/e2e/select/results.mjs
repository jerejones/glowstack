// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A node --test reporter for run.mjs: one line of JSON per test that
// passed or failed, with its file, so the run knows which files passed;
// also when each test was taken up and finished, by the clock of the
// process running them all. Each line says what node reported it as
// (kind: a test or a suite) and whether it was skipped or a todo, so a
// run can tell a test that ran from one that did not (run.mjs, account).
// A file that fails to load is reported as a failed test named after it;
// a file in which no test ran is reported as a passing test named after
// it, which is not a test that ran.
// A diagnostic a test file writes starting with "glowstack:" is passed on
// (the sweep's count of the routes it measured).
export default async function* results(source) {
  for await (const e of source) {
    if (e.type === 'test:diagnostic') {
      if (typeof e.data.message === 'string' && e.data.message.startsWith('glowstack:')) yield JSON.stringify({ type: e.type, at: Date.now(), file: e.data.file ?? null, message: e.data.message }) + '\n';
      continue;
    }
    if (e.type !== 'test:pass' && e.type !== 'test:fail' && e.type !== 'test:dequeue' && e.type !== 'test:complete') continue;
    yield JSON.stringify({ type: e.type, at: Date.now(), file: e.data.file ?? null, name: e.data.name, nesting: e.data.nesting, kind: e.data.details?.type ?? null, skip: e.data.skip ?? false, todo: e.data.todo ?? false }) + '\n';
  }
}
