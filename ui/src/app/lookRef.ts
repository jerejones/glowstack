// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a look in the library is tried on, or placed in a show, as (FX4,
// T19). "Shows are looks": the library lists a show with no saved look of
// its own (one saved in a session, or one from the configuration that no
// look plays) as a look whose pattern is the show itself, its id the
// show's. Such a look is no saved look, so it is named by its pattern;
// every other look by its id. Pure, so node --test runs it.

/** lookRef is the command's way of naming a library look: { look } for a saved look, { pattern } for a show that is only a show. */
export function lookRef(l: { id: string; pattern: string; show?: boolean | undefined }): { look: string } | { pattern: string } {
  return l.show && l.pattern === l.id ? { pattern: l.pattern } : { look: l.id };
}
