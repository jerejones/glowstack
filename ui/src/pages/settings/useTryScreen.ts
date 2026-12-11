// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a try-on's settings screens read (WP7 review 1, N1): the same as a
// look that is on (useLookScreen.ts), for one sentence of this screen's
// try-on. Its values are the try-on's (mine), and a change goes to the
// try-on alone, with tryon.change: nothing reaches the house until Put on.
// It sends through the paced sender (api/drag.ts), as a look that is on does
// (useLookEdit.ts); an answer that did not take shows under its setting.

import { useLayoutEffect, useMemo, useState } from 'react';
import type { Outcome } from '../../api/http.ts';
import { pressAct } from '../../api/client.ts';
import { createSender, type Values } from '../../api/drag.ts';
import type { Pattern, Setting, Site } from '../../api/model.ts';
import type { Phase } from '../../kit/useDragValue.ts';
import type { Reading } from '../../kit/seeThrough.ts';
import { outcomeText, useShownTryOn } from '../../app/saving.ts';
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
}

/** useTryScreen reads one sentence of the try-on (TryItem resolves "named or first" and keys the screen by it). */
export function useTryScreen(item: string): TryScreen {
  const shown = useShownTryOn();
  const all = shown?.looks ?? [];
  const tried = shown === undefined ? undefined : (all.find((l) => l.item === item) ?? null);
  const { site, siteFailed, retry } = useSiteDoc();
  const [errors, setErrors] = useState<Record<string, string>>({});

  const done = (key: string, out: Outcome) =>
    setErrors((e) => {
      const { [key]: _, ...rest } = e;
      const msg = outcomeText(out, WORDS.editUnconfirmed);
      return msg ? { ...rest, [key]: msg } : rest;
    });

  // Made once: another item is another instance (TryItem keys it).
  const [sender] = useState(() =>
    createSender((vals) => pressAct('tryon.change', { item, settings: vals }), { outcome: (key, _vals, out) => done(key, out) }),
  );
  // Leaving (the screen, or its item): what is not sent is retired, its leases revoked; at commit (decision 29).
  useLayoutEffect(() => () => sender.leave(), [sender]);


  const set = (values: Values, phase: Phase) => {
    if (!tried && phase !== 'cancel') return;
    sender.set(values, phase);
  };

  const look: TriedLook | null | undefined = tried === undefined ? undefined : tried && !tried.gone ? { name: tried.name, pattern: tried.pattern, main: null, spans: tried.place.spans ?? [] } : null;
  const pattern = site?.patterns?.find((p) => p.id === tried?.pattern);
  const schema = useMemo(() => [...(pattern?.settings ?? []), ...(site?.common_settings ?? [])], [pattern, site]);
  const perMeter = tried?.pitch ? 1 / tried.pitch : null;
  const gaps = tried?.see_through?.gaps ?? null;
  const reading = (prefix: string): Reading => ({ leavesGaps: prefix === '' ? gaps : null, replaceBelowFull: 'over' });
  return { item, look, values: tried?.values ?? tried?.settings ?? {}, errors, set, site, siteFailed, retry, pattern, schema, perMeter, underneath: null, reading };
}
