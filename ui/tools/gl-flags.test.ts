// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One file in the repo names Chrome's WebGL and GPU flags: ui/e2e/launch.mjs,
// which every browser starts through (docs/architecture.md, C2.1). A copy of
// the flags anywhere else is a browser started some other way, and the
// reason every headless browser once rendered on the CPU. This fails on one,
// in any file git tracks or would add, docs included.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const HELPER = 'ui/e2e/launch.mjs';

// Each flag is split by a group so this file never matches itself.
export const GL_FLAG = /--(?:use-(?:angle|gl|vulkan)|enable-unsafe-(?:swiftshader)|ignore-(?:gpu)-blocklist|disable-(?:gpu|3d-apis|webgl|software-rasterizer)|enable-(?:webgl|gpu))\b|--enable-(?:features)=\S*Vulkan/;

/** glFlagLines lists "line: text" for each line of text that names a GL flag. */
export function glFlagLines(text: string): string[] {
  return text.split('\n').flatMap((l, i) => (GL_FLAG.test(l) ? [`${i + 1}: ${l.trim().slice(0, 120)}`] : []));
}

test('the pattern finds each flag the helper uses, and plain words pass', () => {
  for (const flag of ['use-angle=gl-egl', 'use-angle=vulkan', 'use-gl=angle', 'enable-unsafe-swiftshader', 'ignore-gpu-blocklist', 'disable-gpu', 'disable-3d-apis', 'enable-features=Vulkan', 'enable-features=Foo,Vulkan']) {
    assert.equal(glFlagLines(`args: ['--${flag}']`).length, 1, flag);
  }
  assert.deepEqual(glFlagLines('software WebGL, the GPU, SwiftShader and Vulkan, in words'), []);
});

test('no file but the launch helper names a GL flag', () => {
  let files: string[];
  try {
    files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch (e) {
    throw new Error(`this test lists the repo's files with git, which failed: ${String(e)}`);
  }
  const found: string[] = [];
  for (const f of files) {
    if (f === HELPER) continue;
    let text: string;
    try {
      text = readFileSync(join(ROOT, f), 'utf8');
    } catch {
      continue; // listed but deleted in the working tree
    }
    if (text.includes('\0')) continue; // binary
    for (const l of glFlagLines(text)) found.push(`${f}:${l}`);
  }
  assert.deepEqual(found, [], `start the browser through ${HELPER} instead of naming GL flags:\n${found.join('\n')}`);
  assert.ok(glFlagLines(readFileSync(join(ROOT, HELPER), 'utf8')).length > 0, 'the helper itself names the flags');
});
