// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a try-on's settings screens read (WP7 review 1, N1): the same as a
// look that is on (useLookScreen.ts), for one sentence of this screen's
// try-on. Its values are the try-on's (mine), and a change goes to the
// try-on alone, with tryon.change: nothing reaches the house until Put on.
// It sends through the one sender (api/sender.ts, decision 27: paced, one in
// flight per setting, the newest waiting, ends, abandoned gestures and
// leaving), as a look that is on does (useLookEdit.ts); each change is
// tracked with the sentence's others
// (edits.ts), so Put on waits while one is unanswered and names the
// version that holds it (decision 19), and none is sent while Put on is.

import { useLayoutEffect, useMemo, useState } from 'react';
import type { Outcome } from '../../api/commands.ts';
import { pressAct } from '../../api/client.ts';
import { createSender, type Values } from '../../api/sender.ts';
import { useSubjectOf } from '../../kit/subject.ts';
import type { Pattern, Setting, Site } from '../../api/types.gen.ts';
import type { Phase } from '../../kit/setting.ts';
import type { Reading } from '../../kit/seeThrough.ts';
import { lockedFor, useLock } from '../../app/lock.ts';
import { forget, useShownTryOn } from '../../app/putting.ts';
import { refuse, track } from '../../app/edits.ts';
import { WORDS } from '../../app/tryWords.ts';
import { useSiteDoc } from './useLookScreen.ts';

/** A try-on's look as its settings screens read it. */
export interface TriedLook {
  name: string;
  pattern: string;
  main: string[] | null;
  /** Its lights, as inclusive ranges of global ids: the strip's (TryStrip). */
  spans: [number, number][];
}

export interface TryScreen {
  /** The sentence's item: the one named, or the first. */
  item: string;
  /** undefined while the try-on is not known yet; null when this sentence is not there (dropped, put on, lost). */
  look: TriedLook | null | undefined;
  values: Values;
  errors: Record<string, string>;
  set(values: Values, end: Phase): void;
  site: Site | null;
  siteFailed: string | null;
  retry: () => void;
  pattern: Pattern | undefined;
  schema: Setting[];
  perMeter: number | null;
  underneath: string | null;
  reading: (prefix: string) => Reading;
  /** Why the try-on cannot be changed now (app/lock.ts: a Put on, a clear or a replacing start unanswered): its controls are inert. */
  lock: string | null;
}

/** settingsPart is the part of the try-on a sentence's settings are tracked as (edits.ts). */
export const settingsPart = (item: string) => `settings:${item}`;

/**
 * useTryScreen reads the sentence open here (decision 31: its subject, kind item, opened by TryItem below once
 * "named or first" is resolved): it takes no item, so what the screen shows and what its changes name are one.
 */
export function useTryScreen(): TryScreen {
  const { id: item } = useSubjectOf(['item'], 'useTryScreen');
  const shown = useShownTryOn();
  const all = shown?.looks ?? [];
  const tried = shown === undefined ? undefined : (all.find((l) => l.item === item) ?? null);
  const { site, siteFailed, retry } = useSiteDoc();
  const [errors, setErrors] = useState<Record<string, string>>({});

  const done = (key: string, out: Outcome) =>
    setErrors((e) => {
      const { [key]: _, ...rest } = e;
      if (out.kind === 'refused') return { ...rest, [key]: out.fix ? `${out.text} ${out.fix}` : out.text };
      if (out.kind === 'unconfirmed') return { ...rest, [key]: WORDS.editUnconfirmed };
      if (out.kind === 'restarted') return { ...rest, [key]: WORDS.restartedPending };
      return rest;
    });

  // Made once: another item is another instance (kit/subject.ts).
  const [sender] = useState(() =>
    createSender(
      (vals) => {
        // To this screen's try-on alone; its answer is tracked with the sentence's others, so Put on and Save wait.
        const p = pressAct('tryon.change', { item, settings: vals });
        return { id: p.id, fire: () => { const s = p.fire(); return { id: s.id, outcome: track(settingsPart(item), s.outcome) }; } };
      },
      { outcome: (key, _vals, out) => done(key, out) },
    ),
  );
  // Leaving (the screen, or its item): what is not sent is retired, its leases revoked; at commit (decision 29).
  useLayoutEffect(() => () => sender.leave(), [sender]);

  const set = (values: Values, phase: Phase) => {
    if (phase === 'claim') {
      sender.set(values, 'claim'); // the gesture's claim of the key: nothing is sent, and no lock asked
      return;
    }
    if (!tried && phase !== 'cancel') return;
    // Put on is unanswered: the sentence holds still. The gesture is abandoned ('cancel'): nothing of it is sent,
    // and a step already waiting is retired (lock.ts).
    const why = phase === 'cancel' ? null : lockedFor();
    if (why) {
      refuse(settingsPart(item), WORDS.notChanged(why));
      setErrors((e) => ({ ...e, [Object.keys(values).sort().join('+')]: WORDS.notChanged(why) }));
    } else if (phase !== 'cancel') forget();
    sender.set(values, why ? 'cancel' : phase);
  };

  const look: TriedLook | null | undefined = tried === undefined ? undefined : tried && !tried.gone ? { name: tried.name, pattern: tried.pattern, main: null, spans: tried.place.spans ?? [] } : null;
  const pattern = site?.patterns?.find((p) => p.id === tried?.pattern);
  const schema = useMemo(() => [...(pattern?.settings ?? []), ...(site?.common_settings ?? [])], [pattern, site]);
  const perMeter = tried?.pitch ? 1 / tried.pitch : null;
  const gaps = tried?.see_through?.gaps ?? null;
  const reading = (prefix: string): Reading => ({ leavesGaps: prefix === '' ? gaps : null, replaceBelowFull: 'over' });
  const lock = useLock();
  return { item, look, values: tried?.values ?? tried?.settings ?? {}, errors, set, site, siteFailed, retry, pattern, schema, perMeter, underneath: null, reading, lock };
}
