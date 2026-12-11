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
import { url } from '../api/http.ts';
import type { Dimmers, RaisedDimmer, Why, WhyFix, WhyStep } from '../api/model.ts';
import type { Why as WireWhy } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { useSite } from './useSite.ts';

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
  const dimmers = useTopic('dimmers');
  const site = useSite();
  const version = house?.version;
  const measured = power?.measured;
  // A controller answering or not, or a strip's condition, changes what is not known without changing the house.
  const stripKey = JSON.stringify((strips?.strips ?? []).map((x) => [x.condition, x.answers]));
  const [got, setGot] = useState<{ query: string; claim: Claim } | null>(null);
  useEffect(() => {
    if (query === null || version === undefined) return;
    let alive = true;
    const asked = whyQuery(query);
    fetch(url(`why?${asked.query}`))
      .then(async (r) => {
        // A refusal's body is read too, or the request stays open.
        if (r.status === 404) {
          await r.text();
          return { kind: 'gone' } as const;
        }
        if (!r.ok) throw new Error(String(await r.text()));
        const id = new URLSearchParams(query).get(asked.kind) ?? '';
        const name = asked.kind === 'look' ? house?.looks?.find((l) => l.id === id)?.name
          : asked.kind === 'place' ? site?.places?.find((p) => p.id === id)?.name
          : asked.kind === 'strip' ? site?.strips?.find((x) => x.id === id)?.name : undefined;
        return { kind: 'ok', why: whyOf((await r.json()) as WireWhy, asked.kind, version, { ...(name ? { name } : {}), ...(dimmers ? { dimmers } : {}) }) } as const;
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

const SUBJECT = { look: 'layer', place: 'zone', strip: 'strip', light: 'light' } as const;

/** whyQuery is the screen's question (look=, place=, strip=, light=) in the server's words (layer=, zone=, strip=, light=). */
export function whyQuery(query: string): { query: string; kind: Why['kind'] } {
  const q = new URLSearchParams(query);
  for (const k of Object.keys(SUBJECT) as Why['kind'][]) {
    const v = q.get(k);
    if (v !== null) return { query: new URLSearchParams({ [SUBJECT[k]]: v }).toString(), kind: k };
  }
  return { query, kind: 'place' };
}

/** What whyOf can tell from the topics besides the answer: the subject's name, and the dimmers to raise. */
export interface WhyContext {
  name?: string;
  dimmers?: Dimmers;
}

const step = (st: WhyStep['step'], title: string, status: WhyStep['status'], cause = '', text = '', lights = 0, fix: WhyFix | null = null): WhyStep => ({
  step: st, status, cause, title, text, lights, fix,
});

/**
 * whyOf is the server's answer as the screens read it, for the house version
 * it was asked at: what is lit counts only the subject look's own visible
 * lights, none under a dimmer at 0, and none on dead, unwired or
 * unanswering hardware; the steps say which of those stops the light.
 */
export function whyOf(w: WireWhy, kind: Why['kind'], version: string, ctx: WhyContext = {}): Why {
  const showing = w.showing ?? [];
  const controllers = w.controllers ?? [];
  const off = controllers.filter((c) => c.reachable === false || (c.reachable && !c.sending));
  // A look's own lights are those it shows on; any other subject's, those some look shows on.
  const seen = kind === 'look' ? (showing.find((s) => s.id === w.id)?.lights ?? 0) : w.lights - w.dark;
  const can = w.lights - w.dead - w.unwired;
  const lit = !w.known || w.dimmer === 0 || (controllers.length > 0 && off.length === controllers.length) ? 0 : Math.max(0, Math.min(seen, can));
  const shows: Why['shows'] = !w.known ? 'unknown' : lit === 0 ? 'none' : lit === w.lights && off.length === 0 ? 'all' : 'part';

  const raises: RaisedDimmer[] = [
    ...(ctx.dimmers?.house.level === 0 ? [{ zone: '', name: 'House', from: 0, to: 1 }] : []),
    ...(ctx.dimmers?.zones ?? []).filter((z) => z.level === 0).map((z) => ({ zone: z.zone, name: z.name, from: 0, to: 1 })),
  ];
  const covered = w.lights - seen;
  const steps: WhyStep[] = [
    !w.known
      ? step('look', 'Look', 'not_checked')
      : kind === 'look'
        ? covered > 0 ? step('look', 'Look', 'blocking', 'covered', seen === 0 ? 'Looks above it cover it.' : `Looks above it cover ${covered} of its lights.`, covered) : step('look', 'Look', 'fine')
        : showing.length === 0 ? step('look', 'Look', 'blocking', 'no_look', 'No look is on it.', w.lights) : step('look', 'Look', 'fine'),
    w.dimmer === 0
      ? step('dimmers', 'Dimmers', 'blocking', 'dimmed', 'A dimmer is at 0%.', w.lights, raises.length ? { text: 'Raise the dimmers', also_looks: null, raises } : null)
      : step('dimmers', 'Dimmers', 'fine', w.dimmer < 1 ? 'lowered' : ''),
    w.power_scale === undefined
      ? step('power', 'Power', 'not_checked')
      : w.power_scale === 0 ? step('power', 'Power', 'blocking', 'power', 'The power limit holds it dark.', w.lights) : step('power', 'Power', 'fine', w.power_scale < 0.999 ? 'lowered' : ''),
    controllers.length === 0
      ? step('controllers', 'Controllers', 'not_applicable')
      : off.length > 0
        ? step('controllers', 'Controllers', 'blocking', off.some((c) => c.reachable === false) ? 'not_answering' : 'not_sent', off.map((c) => c.error || `${c.id} isn't answering.`).join(' '))
        : controllers.every((c) => c.reachable === null) ? step('controllers', 'Controllers', 'not_checked') : step('controllers', 'Controllers', 'fine'),
    w.dead + w.unwired > 0
      ? step('strips', 'Strips', 'blocking', w.unwired > 0 ? 'not_wired' : 'repair', [w.unwired ? `${w.unwired} not wired.` : '', w.dead ? `${w.dead} dead.` : ''].filter(Boolean).join(' '), w.dead + w.unwired)
      : step('strips', 'Strips', 'fine'),
  ];
  return {
    gen: 0,
    version,
    kind,
    id: w.id,
    name: ctx.name || (kind === 'look' ? showing.find((s) => s.id === w.id)?.name : undefined) || (kind === 'light' ? `Light ${w.id}` : w.id),
    shows,
    says: (w.reasons ?? []).join(' '),
    looks: showing.map((l) => ({ id: l.id, name: l.name ?? l.id, lights: l.lights, lit: w.known ? l.lights : 0, unknown: w.known ? 0 : l.lights, shows: w.known ? 'all' : 'unknown', text: '' })),
    lights: w.lights,
    lit,
    unknown: w.known ? 0 : w.lights,
    first: steps.findIndex((st) => st.status === 'blocking'),
    steps,
    dark_strips: [],
    unknown_strips: [],
  };
}
