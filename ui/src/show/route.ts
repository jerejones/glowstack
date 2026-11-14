// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where the show editor is, for a show (review 2, M2). A show's route is
// its own id: /shows/{id} for a saved show, and /shows/:new for this
// screen's new show, the engine's own key for it (decision 32). The two
// never meet, since a saved show's id begins with a letter or a digit
// (app.presetID; uiapi's newShow), so a show saved as "New" is /shows/new,
// a saved show like any other, and the creation slot is never mistaken
// for it. Used by the editor (its trail, nested navigation, Save as) and
// the studio (its ways in), which does not load the editor's chunk.
// Pure, so node --test runs it (route.test.ts).

import { pathTo } from '../app/routes.ts';

/** NEW_SHOW is the engine's key for this screen's new show, and its route's id. */
export const NEW_SHOW = ':new';

/** showPath is the editor's path for a show, with the query given (the trail's `in`). */
export function showPath(show: string, query: Readonly<Record<string, string>> = {}): string {
  return pathTo('show', { show }, query);
}

/** showOfRoute is the show a route's id names: the id itself. */
export const showOfRoute = (id: string): string => id;
