// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every full page load a test makes goes through e2e/navigate.mjs (K1
// review 2, R2-S3): no file under e2e/ but navigate.mjs calls a page's
// goto, reload, goBack or goForward, except as the action of a leave call
// (`leave(page, () => page.goBack())`). A load made any other way would
// count the requests it cuts off as the page's own errors. The page's own
// navigations (location.reload(), a link) are not the test's, and stay
// observable: a receiver named location is not a page.
//
//   node ui/tools/navigation.ts [UI_DIR]

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOADS = /([\w$.]+)\.(goto|reload|goBack|goForward)\s*\(/g;

/** navigationProblems are the full page loads in source not made through leave. */
export function navigationProblems(file: string, source: string): string[] {
  if (file === 'e2e/navigate.mjs') return [];
  const out: string[] = [];
  source.split('\n').forEach((line, i) => {
    const code = line.trimStart();
    if (code.startsWith('//') || code.startsWith('*')) return;
    for (const m of line.matchAll(LOADS)) {
      const receiver = m[1] ?? '';
      if (receiver === 'location' || receiver.endsWith('.location')) continue; // the page's own
      const before = line.slice(0, m.index);
      const inLeave = new RegExp(`leave\\(\\s*${receiver.replace(/[.$]/g, '\\$&')}\\s*,\\s*(async\\s*)?\\(\\)\\s*=>\\s*$`).test(before);
      if (!inLeave) out.push(`${file}:${i + 1}: ${receiver}.${m[2]}() is a full page load made outside leave: use goto(page, url) or leave(page, () => …) (e2e/navigate.mjs)`);
    }
  });
  return out;
}

/** files are the scripts under ui/e2e, by path relative to ui. */
function files(ui: string): string[] {
  return readdirSync(join(ui, 'e2e'), { recursive: true })
    .filter((f) => !f.split('/').includes('node_modules') && /\.(mjs|js|ts)$/.test(f))
    .map((f) => 'e2e/' + f);
}

export function main(ui: string): number {
  const all = files(ui);
  const problems = all.flatMap((f) => navigationProblems(f, readFileSync(join(ui, f), 'utf8')));
  if (problems.length) {
    console.error('test navigations:\n  ' + problems.join('\n  '));
    return 1;
  }
  console.log(`test navigations: ${all.length} files make every full page load through leave`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2] ?? join(import.meta.dirname, '..'));
}
