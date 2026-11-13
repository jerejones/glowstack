// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The manifest and its icons, from wherever the page is mounted (slice
// F1b): every link index.html writes to the manifest and the icons, and
// every URL in the manifest, is relative (tools/style.ts, pageProblems);
// here, each names a file the build ships from public/, each PNG is the
// size the manifest says (its IHDR: 24 bytes, no decoder), and the
// manifest starts and stays at its own folder. Serving the page and
// these files under a proxy's prefix is Go's TestBehindProxy; resolving
// a relative URL against <base> is the browser's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const UI = join(import.meta.dirname, '..');
const PUBLIC = join(UI, 'public');
const manifest = JSON.parse(readFileSync(join(PUBLIC, 'manifest.webmanifest'), 'utf8')) as { start_url: string; scope: string; icons: { src: string; sizes: string; type: string }[] };

/** pngSize reads a PNG's width and height from its header. */
function pngSize(file: string): string {
  const b = readFileSync(file);
  assert.deepEqual([...b.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${file} is a PNG`);
  assert.equal(String.fromCharCode(...b.slice(12, 16)), 'IHDR', `${file}: IHDR first`);
  const be = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
  return `${be(16)}x${be(20)}`;
}

test('every icon the manifest names is shipped, each PNG the size it says; it starts and stays at its own folder', () => {
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(manifest.icons.length >= 3);
  for (const i of manifest.icons) {
    assert.ok(existsSync(join(PUBLIC, i.src)), `${i.src} is in public/`);
    if (i.type === 'image/png') assert.equal(pngSize(join(PUBLIC, i.src)), i.sizes, `${i.src}: sizes`);
    else assert.equal(i.sizes, 'any', `${i.src}: a vector is any size`);
  }
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512') && manifest.icons.some((i) => i.sizes === '192x192'), 'the two sizes an install asks for');
});

test('the manifest names icons of the install sizes only, and icon-512.png is 512 px (the deleted styles case)', () => {
  // Each icon's own size: a PNG's from its header, a vector's as declared.
  const size = (i: { src: string; type: string; sizes: string }) => (i.type === 'image/png' ? pngSize(join(PUBLIC, i.src)) : i.sizes);
  for (const i of manifest.icons) assert.match(size(i), /^(any|192x192|512x512)$/, `${i.src}: ${size(i)}`);
  const big = manifest.icons.find((i) => i.src === 'icon-512.png');
  assert.ok(big, 'the manifest names icon-512.png');
  assert.equal(size(big), '512x512', 'icon-512.png');
});

test('every icon and the manifest index.html links to is shipped; the touch icon is 180 px', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const links = [...html.matchAll(/<link rel="(icon|apple-touch-icon|manifest)" href="\.\/([^"]+)"/g)].map((m) => [m[1]!, m[2]!] as const);
  assert.deepEqual(links.map(([rel]) => rel).sort(), ['apple-touch-icon', 'icon', 'manifest']);
  for (const [, href] of links) assert.ok(existsSync(join(PUBLIC, href)), `${href} is in public/`);
  assert.equal(pngSize(join(PUBLIC, 'apple-touch-icon.png')), '180x180');
});
