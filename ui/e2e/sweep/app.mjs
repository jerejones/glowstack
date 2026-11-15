// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What each of Glowstack's screens should say it is, for the sweep's
// title, heading and link checks (sweep.mjs, judgePage): from the app's
// own route table and page rule (ui/src/app/routes.ts, page.ts) and the
// shell each width gets (shell.ts), with the site's names for the routes
// that name a place.
import { segments } from '../../src/app/paths.ts';
import { deskJob, notAtDesk, notFound, pageOf, pageTitle } from '../../src/app/page.ts';
import { documentTitle, match } from '../../src/app/routes.ts';
import { chooseShell } from '../../src/app/shell.ts';
import { whyHeading } from '../../src/app/why.ts';
import { commandAnswer, goto, livePage, paused, within } from '../harness.mjs';
import { THRESHOLDS, inspect } from './inspect.mjs';
import { SETTINGS, judgeContrast } from './sweep.mjs';

/**
 * BUILT is every screen a link may lead to: Tonight, Looks, a try-on and
 * the studio, all at the mount ('', 'looks', 'try'); and WP4's: the list
 * of places, a place, one light, the light path for a look, a place or a strip,
 * and a look's list of places, and the dimmers' sheet; and WP6's: a look's own screen (Adjust), its
 * Stays on sheet and Eyes up; and WP7's: Manage looks, This phone, the
 * dashboard card, and a try-on's settings; and WP15's: the Workshop, a
 * tile of Health, and the Wiring view; and WP18's: Places and Schedule at a desk. A link to any other path leads
 * to a screen not built yet. Grow it as screens are built.
 */
export const BUILT = /^(|looks|looks\/manage|dimmers|try|try\/(more|setting)|device|card|places|(place|light|why\/look|why\/place|why\/strip)\/[^/]+|look\/[^/]+(\/(place|time|eyes-up))?|workshop|workshop\/health\/(controllers|frames|power|strips)|workshop\/views\/(wiring|travel|stretch|measured|places|power)|workshop\/(places|travel|schedule)|workshop\/calibrate(\/(strips|problem|menu))?)$/;

/**
 * /kit is the controls kit, not a screen: its heading is its own ("Every
 * control, in every state"), and its tab bar's demo leads to the Workshop
 * as the real one does. Its title is the route's, as every page's is.
 */
const KIT = { heading: 'Every control, in every state', links: /^workshop$/ };

/**
 * appExpect says, for a route ("/v2/looks?for=porch") at a width, what
 * its screen should show: its title, the heading shown, which links may
 * leave it, and which it must have: a screen that is not there, or a desk
 * job on the phone, or a view not built at the desk yet, leads back to the mount. site is the server's site document; mount, where the page is;
 * looks, the looks on the house ({ id, name }: tools/routes.ts's sources), by which a look's light path and
 * list of places are named.
 */
export function appExpect(site, mount = '/v2/', looks = null) {
  return (route, width) => {
    const url = new URL(route, 'http://h');
    const parts = segments(url.href, 'http://h' + mount) ?? [];
    const m = match(parts, url.search.replace(/^\?/, ''));
    const shell = chooseShell(width, null);
    const page = pageOf(m, parts.join('/'), site, shell, looks);
    const kit = m?.route.name === 'kit';
    const message = page.kind !== 'page' ? notFound(page, shell)
      : shell === 'phone' && m?.route.phone === 'deskJob' ? deskJob(page.heading, m.route.path)
      : shell === 'desktop' && m?.route.desk === 'later' ? notAtDesk(page.heading, m.route.name) // a later package's desk view (review 1, S4)
      : null;
    // The light path is headed by what is true of its subject now (whyHeading), any of its forms.
    const why = /^Why is (.+) dark\?$/.exec(page.heading ?? '');
    const also = why && m?.route.name.startsWith('why-') && !message ? ['all', 'part', 'none', 'unknown'].map((k) => whyHeading(why[1], k)).map((h) => ({ title: documentTitle(h), heading: h })) : [];
    // On the phone, the time address with nothing tried on is the try-on's one empty state, headed as the try-on is
    // (FX1b review 1, S3); its title stays the address's.
    if (shell === 'phone' && m?.route.name === 'try-time' && !message) {
      const tryOn = pageOf(match(['try'], ''), 'try', site, shell, looks);
      also.push({ title: documentTitle(pageTitle(page)), heading: tryOn.heading });
    }
    // "Can't see the white light?" while Calibrate is idle is the start screen (FX6b, WT11): it is never a dead end. The
    // sweep's server is idle, so the address shows Calibrate's title and heading.
    if (m?.route.name === 'calibrate-problem' && !message) {
      const start = pageOf(match(['workshop', 'calibrate'], ''), 'workshop/calibrate', site, shell, looks);
      also.push({ title: documentTitle(pageTitle(start)), heading: start.heading });
    }
    return {
      also,
      title: documentTitle(pageTitle(page)),
      // Only a route that asks for it (?tools=off) may show the owner-tools-off gate (sweep.mjs, judgePage).
      toolsOff: url.searchParams.get('tools') === 'off',
      heading: kit ? KIT.heading : message ? message.title : page.heading,
      needs: message ? [{ path: mount + message.to, words: message.action }] : [],
      // Counted on each fresh load as first drawn (sweep.mjs, landmarks): the navigation landmarks, and those named Tabs.
      count: [{ role: 'navigation' }, { role: 'navigation', name: 'Tabs' }],
      link: (path) => path.startsWith(mount) && (BUILT.test(path.slice(mount.length)) || (kit && KIT.links.test(path.slice(mount.length)))),
    };
  };
}

/**
 * readHeld reads a try-on route in its held state on purpose (FX1b; review 1, M3): the screen opened by the app's
 * own navigation from Tonight (live first), its seed's answer (tryon.start) held, and the reads made with the page's
 * clock stopped and its link kept live (harness.mjs, paused { live: true }), so the seed's lock cannot end under
 * them at the client's confirm timer. At each setting (100% and 130% text, with and without reduced motion) Put on
 * and Raise are asserted drawn disabled at the read itself, before the sweep's style read (inspect) and after its
 * pixel read (judgeContrast); a read where either is not is a failure, never counted held. The answer is let go
 * inside the same paused. Returns { route, reads: [{ setting, held, low }] }: each low a text under its contrast.
 */
export async function readHeld(browser, base, route, w = { width: 390, height: 844, touch: true, minTarget: 44 }) {
  const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, hasTouch: w.touch, isMobile: w.touch });
  try {
    const page = await ctx.newPage();
    await goto(page, base + '/v2/', { waitUntil: 'load' });
    await within(page, 'Tonight live before the try-on is opened', page.waitForFunction(livePage, null, { timeout: 0 }));
    const lockDrawn = () => page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].filter((x) => /^(Put |Raise)/.test(x.textContent.trim()));
      return b.length > 0 && b.every((x) => x.hasAttribute('data-disabled'));
    });
    const reads = [];
    const seed = await commandAnswer(page, 'tryon.start', { hold: true });
    await paused(page, async () => {
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, route);
      await seed.arrived;
      await within(page, `${route}: Put on drawn disabled while its seed is held`, page.getByRole('button', { name: /^Put (all \d+ )?on/ }).first().and(page.locator('[data-disabled]')).waitFor({ timeout: 0 }));
      for (const setting of SETTINGS) {
        await page.emulateMedia({ reducedMotion: setting.motion });
        await page.evaluate((t) => { document.documentElement.style.fontSize = t === 1 ? '' : `${t * 100}%`; }, setting.text);
        const before = await lockDrawn();
        const screen = await page.evaluate(inspect, { minTarget: w.minTarget, viewport: w.width, T: THRESHOLDS });
        const judged = await judgeContrast(page, screen.texts);
        const after = await lockDrawn();
        reads.push({ setting, held: before && after, low: judged.low });
      }
      await seed.release();
    }, { live: true });
    return { route, reads };
  } finally {
    await ctx.close();
  }
}
