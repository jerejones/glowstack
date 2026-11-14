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
import { commandAnswer, within } from '../harness.mjs';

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
export const BUILT = /^(|looks|looks\/manage|dimmers|try|try\/(more|setting)|device|card|places|(place|light|why\/look|why\/place|why\/strip)\/[^/]+|look\/[^/]+(\/(place|time|eyes-up))?|workshop|workshop\/health\/(controllers|frames|power|strips)|workshop\/views\/wiring|workshop\/(places|schedule))$/;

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
    return {
      also,
      title: documentTitle(pageTitle(page)),
      heading: kit ? KIT.heading : message ? message.title : page.heading,
      needs: message ? [{ path: mount + message.to, words: message.action }] : [],
      // Counted on each fresh load as first drawn (sweep.mjs, landmarks): the navigation landmarks, and those named Tabs.
      count: [{ role: 'navigation' }, { role: 'navigation', name: 'Tabs' }],
      link: (path) => path.startsWith(mount) && (BUILT.test(path.slice(mount.length)) || (kit && KIT.links.test(path.slice(mount.length)))),
    };
  };
}

/**
 * seedHeld is the sweep's held state for a try-on route (FX1b): the answer to the route's own seed (tryon.start)
 * held from before the page loads (harness.mjs, commandAnswer), measured once Put on shows it waits. The server has
 * done it, so the page shows the try-on with Put on held; the hold is never released, and the load's page is closed
 * after it. heldEverywhere says which screens were not read while held (none, when the window held throughout).
 */
export const seedHeld = async (page) => {
  await commandAnswer(page, 'tryon.start', { hold: true });
  return () => within(page, 'Put on waiting on its held seed', page.getByRole('button', { name: /^Put (all \d+ )?on/ }).first().and(page.locator('[data-disabled]')).waitFor({ timeout: 0 }));
};

export const notHeld = (result) => result.loads.flatMap((l) => l.screens.filter((s) => !s.held).map((s) => `${l.route} at ${s.width} px, ${s.setting.text * 100}% text, motion ${s.setting.motion}`));
