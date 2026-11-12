// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A node --test reporter for run.mjs: one line of JSON per test that
// passed or failed, with its file, so the run knows which files passed;
// also when each test was taken up and finished, by the clock of the
// process running them all.
// A file that fails to load is reported as a failed test named after it.
export default async function* results(source) {
  for await (const e of source) {
    if (e.type !== 'test:pass' && e.type !== 'test:fail' && e.type !== 'test:dequeue' && e.type !== 'test:complete') continue;
    yield JSON.stringify({ type: e.type, at: Date.now(), file: e.data.file ?? null, name: e.data.name, nesting: e.data.nesting, skip: e.data.skip ?? false }) + '\n';
  }
}
