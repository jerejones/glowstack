// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What each of Glowstack's screens should say it is, for the sweep's
// title, heading and link checks (sweep.mjs, judgePage): from the app's
// own route table and page rule (ui/src/app/routes.ts, page.ts) and the
// shell each width gets (shell.ts), with the site's names for the routes
// that name a place.
import { segments } from '../../src/app/paths.ts';
import { pageOf, pageTitle } from '../../src/app/page.ts';
import { documentTitle, match } from '../../src/app/routes.ts';
import { chooseShell } from '../../src/app/shell.ts';

/**
 * BUILT is every screen a link may lead to: Tonight, Looks, a try-on and
 * the studio, all at the mount ('', 'looks', 'try'). A link to any other
 * path leads to a screen not built yet. Grow it as screens are built.
 */
export const BUILT = /^(|looks|try)$/;

/**
 * /kit is the controls kit, not a screen: its heading is its own ("Every
 * control, in every state"), and its tab bar's demo leads to the Workshop
 * as the real one does. Its title is the route's, as every page's is.
 */
const KIT = { heading: 'Every control, in every state', links: /^workshop$/ };

/**
 * appExpect says, for a route ("/v2/looks?for=porch") at a width, what
 * its screen should show: its title, the heading shown (null where the
 * screen is a not-found one: its words are its own), and which links may
 * leave it. site is the server's site document; mount, where the page is.
 */
export function appExpect(site, mount = '/v2/') {
  return (route, width) => {
    const url = new URL(route, 'http://h');
    const parts = segments(url.href, 'http://h' + mount) ?? [];
    const m = match(parts, url.search.replace(/^\?/, ''));
    const page = pageOf(m, parts.join('/'), site, chooseShell(width, null));
    const kit = m?.route.name === 'kit';
    return {
      title: documentTitle(pageTitle(page)),
      heading: kit ? KIT.heading : page.kind === 'page' ? page.heading : null,
      link: (path) => path.startsWith(mount) && (BUILT.test(path.slice(mount.length)) || (kit && KIT.links.test(path.slice(mount.length)))),
    };
  };
}
