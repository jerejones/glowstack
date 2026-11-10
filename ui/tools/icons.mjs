// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Draws the app's PNG icons from icons/icon.svg and icons/maskable.svg into
// public/, with Chrome through Playwright:
//
//   PLAYWRIGHT=/path/to/playwright node ui/tools/icons.mjs
//
// The PNGs are committed; run this after changing either SVG. public/favicon.svg
// is a copy of icons/icon.svg, made here too.
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const ui = join(import.meta.dirname, '..');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT);
const exe = existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
const browser = await chromium.launch({ headless: true, executablePath: exe });
const page = await browser.newPage();
for (const [svg, png, size] of [
  ['icon.svg', 'icon-192.png', 192],
  ['icon.svg', 'icon-512.png', 512],
  ['maskable.svg', 'icon-maskable-512.png', 512],
  ['maskable.svg', 'apple-touch-icon.png', 180],
]) {
  const src = readFileSync(join(ui, 'icons', svg), 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent">${src}</body>`);
  await page.screenshot({ path: join(ui, 'public', png), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  console.log(png);
}
copyFileSync(join(ui, 'icons/icon.svg'), join(ui, 'public/favicon.svg'));
await browser.close();
