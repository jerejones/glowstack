// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Loading one listed route the way the smoke check, the shots and the
// end-to-end specs do: its fixed "now", the load, the app's own ready
// signal, and the route's own commands answered.

import { availableParallelism } from 'node:os';
import { goto } from './navigate.mjs';
import { loadCommands } from './harness.mjs';

/** The widths a route is loaded at: two phones (touch) and two desks. */
export const WIDTHS = Object.freeze([
  { width: 390, height: 844, touch: true },
  { width: 768, height: 1024, touch: true },
  { width: 1024, height: 768, touch: false },
  { width: 1440, height: 900, touch: false },
]);

/** How long a route may take to come to rest. */
export const READY_MS = 15_000;

/** atRest runs in the page: whether the app says its screen is its route's own, settled (app/ready.ts); a page without the app, once its fonts are loaded. */
export function atRest() {
  if (document.getElementById('root')) return window.glowstack?.ready?.() === true;
  return document.fonts.status === 'loaded';
}

/**
 * fixedNowOf splits a listed route into the path to load and the fixed "now" its page is given (WP18b): a route may
 * carry one (#now=, routes.ts), and the Schedule always has one, so what is drawn does not depend on when it runs.
 */
export function fixedNowOf(listed) {
  const [route, named] = listed.split('#now=');
  return { route, now: named ?? (/\/workshop\/schedule(?:\?|$)/.test(route) ? 'from+60' : null) };
}

/**
 * loadRoute opens a listed route: the fixed now set before it loads, the load, then, once at rest, the route's own
 * commands answered (T-seed; harness.mjs, loadCommands) and at rest again. It returns { rested, commands, why? }.
 * With held, it returns at rest without waiting for the commands' answers.
 */
export async function loadRoute(page, base, listed, { rest = (p) => p.waitForFunction(atRest, null, { timeout: READY_MS }), held = false, timeout = 20_000 } = {}) {
  const { route, now } = fixedNowOf(listed);
  if (now) await page.context().addInitScript((n) => { window.__glowstackNow = n; }, now);
  let why = null;
  const atRestNow = () => Promise.resolve(rest(page)).then(() => true, (e) => ((why = String(e?.message ?? e).split('\n')[0]), false));
  const own = loadCommands(page);
  try {
    await goto(page, base + route, { waitUntil: 'load', timeout });
    const rested = await atRestNow();
    if (!rested || held) return { rested, commands: own.names(), ...(rested ? {} : { why }) };
    const commands = await own.answered();
    if (!commands.length) return { rested, commands };
    const again = await atRestNow();
    return { rested: again, commands, ...(again ? {} : { why }) };
  } finally {
    own.stop();
  }
}

/** The pages opened at once: half the machine's threads, between 2 and 8, or $SMOKE_JOBS. */
export function parallel() {
  const n = Number(process.env.SMOKE_JOBS) || Math.floor(availableParallelism() / 2);
  return Math.max(2, Math.min(8, n));
}

/** pool runs jobs with at most n at once, keeping their order. */
export async function pool(jobs, n) {
  const out = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
  return out;
}
