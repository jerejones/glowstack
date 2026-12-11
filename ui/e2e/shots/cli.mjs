// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Node half of scripts/shots.sh, which builds the commits and calls
// this. Two commands:
//
//   take OUT --url URL [--mount /] [--label TEXT]
//   take OUT --bin GLOWSTACK --ctl GLOWCTL --site SITE [--label TEXT]
//        a set of every route scripts/routes.sh lists, from a running
//        instance, or from one started here on SITE with its standard looks on
//   compare BEFORE AFTER OUT
//        which screens changed: OUT/changes.md and OUT/diff/
//
// PLAYWRIGHT must be the Playwright package, as for the end-to-end tests.

import { join, relative } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { listRoutes } from '../../tools/routes.ts';
import { busy, chrome, playwright, startGlowstack } from '../harness.mjs';
import { changesMarkdown, compare, modeProblem, takeShots } from './shots.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf('--' + name);
  return i < 0 ? undefined : rest[i + 1];
};
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')));
const usage = () => {
  console.error('usage: cli.mjs take OUT (--url URL | --bin BIN --ctl CTL --site SITE) [--mount /] [--label TEXT]\n       cli.mjs compare BEFORE AFTER OUT');
  process.exit(2);
};

const pw = playwright();
if (!pw) {
  console.error('shots: set PLAYWRIGHT to the Playwright package (see scripts/check.sh)');
  process.exit(2);
}
// Two sets taken in different GL modes are not compared (docs/architecture.md, C2.4).
if (cmd === 'compare' && positional.length === 3) {
  const set = (d) => JSON.parse(readFileSync(join(d, 'shots.json'), 'utf8'));
  const problem = modeProblem(set(positional[0]), set(positional[1]), positional[0], positional[1]);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
}
const browser = await chrome(pw);
try {
  if (cmd === 'take' && positional.length === 1) {
    const out = positional[0];
    const mount = opt('mount') ?? '/';
    let url = opt('url')?.replace(/\/$/, '');
    let gs;
    if (!url) {
      if (!opt('bin') || !opt('ctl') || !opt('site')) usage();
      process.env.GLOWSTACK_BIN = opt('bin');
      gs = await startGlowstack(opt('site'));
      url = gs.url;
      busy(url, opt('site'), opt('ctl'));
    }
    try {
      const routes = await listRoutes(url, mount);
      const shots = await takeShots(browser, url, routes, out, { mount, label: opt('label') ?? url });
      const failed = shots.filter((s) => s.failed);
      console.log(browser.gl.line);
      console.log(`shots: ${shots.length} screens (${routes.length} routes × ${shots.length / routes.length} widths) in ${out}${failed.length ? `; ${failed.length} failed to load` : ''}`);
    } finally {
      await gs?.stop();
    }
  } else if (cmd === 'compare' && positional.length === 3) {
    const [before, after, out] = positional;
    const result = await compare(browser, before, after, join(out, 'diff'));
    console.log(result.gl);
    writeFileSync(join(out, 'changes.md'), changesMarkdown(result, {
      beforeRel: relative(out, before) || '.', afterRel: relative(out, after) || '.', diffRel: 'diff',
    }));
    const n = (s) => result.rows.filter((r) => r.state === s).length;
    console.log(`shots: ${result.rows.length} screens: ${n('changed')} changed, ${n('new')} new, ${n('gone')} gone, ${n('same')} the same; see ${join(out, 'changes.md')}`);
  } else {
    usage();
  }
} finally {
  await browser.close();
}
