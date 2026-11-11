// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The site document: what changes only on a reload (plan 3.2). Fetched
// once, when a screen first needs it, and shared. The renderer (F4b)
// extends this with the generation, the geometry and the scene.

import { apiURL, pageAPIBase } from './base.ts';
import type { Site } from './types.gen.ts';

let pending: Promise<Site> | null = null;

/** loadSite fetches the site document once; a failure is forgotten so the next caller asks again. */
export function loadSite(): Promise<Site> {
  pending ??= fetch(apiURL(pageAPIBase(document), 'site'))
    .then((res) => {
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      return res.json() as Promise<Site>;
    })
    .catch((err: unknown) => {
      pending = null;
      throw err;
    });
  return pending;
}

/** forgetSite drops the document held, so the next loadSite fetches it again (the config was reloaded). */
export function forgetSite(): void {
  pending = null;
}
