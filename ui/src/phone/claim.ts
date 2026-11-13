// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a screen says about light is what the server says now, with its
// kind (WP4 review 2, R1 and R2; decision 20). The light path (GET /why)
// answers for a look, a strip, a place or one light with WP2's claims:
// measured, or not known with the reason, each for the house version it
// read. useClaim asks again whenever the house topic's version (a look, a
// setting, a dimmer, a fix) or the power topic's measured (a sample that
// adds to what is known) changes, or a strip's state does, and gives an answer only while
// it is for the house as it is now. Between a change and the answer for
// it there is none: the screen says it is checking, never what it said
// before or what it works out itself.

import { useEffect, useState } from 'react';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { Why } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';

export type Claim =
  /** Not asked yet, or the answer is not for the house as it is now. */
  | { kind: 'checking' }
  | { kind: 'ok'; why: Why }
  /** The look (or the place) is not there. */
  | { kind: 'gone' }
  | { kind: 'failed' };

/** CHECKING is what a screen says of light while it has no answer for the house as it is. */
export const CHECKING = 'Checking… What it shows is not known: the house has changed since it was last measured.';

/**
 * current is the answer to show, or what stands in for it: an answer is
 * shown only while it is for the house's version now (version), and a
 * failure or a gone look stays what it is.
 */
export function current(got: { query: string; claim: Claim } | null, query: string, version: string | undefined): Claim {
  if (!got || got.query !== query) return { kind: 'checking' };
  const c = got.claim;
  if (c.kind === 'ok' && (version === undefined || c.why.version !== version)) return { kind: 'checking' };
  return c;
}

/** useClaim is the light path's answer for query (look=, strip=, place=, light=), as current gives it; null query asks nothing. */
export function useClaim(query: string | null): Claim {
  const house = useTopic('house');
  const power = useTopic('power');
  const strips = useTopic('strips');
  const version = house?.version;
  const measured = power?.measured;
  // A controller answering or not, or a strip's condition, changes what is not known without changing the house.
  const stripKey = JSON.stringify((strips?.strips ?? []).map((x) => [x.condition, x.answers]));
  const [got, setGot] = useState<{ query: string; claim: Claim } | null>(null);
  useEffect(() => {
    if (query === null || version === undefined) return;
    let alive = true;
    fetch(apiURL(pageAPIBase(document), `why?${query}`))
      .then(async (r) => {
        // A refusal's body is read too, or the request stays open.
        if (r.status === 404) {
          await r.text();
          return { kind: 'gone' } as const;
        }
        if (!r.ok) throw new Error(String(await r.text()));
        return { kind: 'ok', why: (await r.json()) as Why } as const;
      })
      .then(
        (claim) => alive && setGot({ query, claim }),
        () => alive && setGot({ query, claim: { kind: 'failed' } }),
      );
    return () => {
      alive = false;
    };
  }, [query, version, measured, stripKey]);
  return query === null ? { kind: 'checking' } : current(got, query, version);
}
