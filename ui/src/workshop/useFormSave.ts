// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A form's saves on Places or the Schedule: which press is busy until its
// answer, and what the answer says when it was not done (saveWords). It is
// the form's own state: a form closed or left forgets it (reset, or the
// form's unmounting), and a save still on the way then does nothing on the
// page. Nothing is sent again by itself.

import { useCallback, useEffect, useRef, useState } from 'react';
import { followSave, idOf, type Known } from '../api/client.ts';
import type { Sent } from '../api/http.ts';
import { makes, notKnown, saveWords, type SaveAction } from './saveWords.ts';

export type Done = Extract<Known, { kind: 'done' } | { kind: 'saved' }>;

export interface FormSave {
  /** Which press is waiting for its answer, or null. */
  busy: string | null;
  /** What the last answer said when it was not done. */
  error: string | null;
  /** A save that makes a new thing is not known: the form offers only to close. */
  closeOnly: boolean;
  /** send follows a sent save: busy (press names which) until answered; done runs once it was done. */
  send(action: SaveAction, sent: Sent, done?: (k: Done) => void, press?: string): void;
  /** clear lets the last answer's words go. */
  clear(): void;
  /** reset forgets everything: for a form closed or opened again, so an earlier save's answer does nothing. */
  reset(): void;
}

export function useFormSave(): FormSave {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closeOnly, setCloseOnly] = useState(false);
  const live = useRef(true);
  const newest = useRef(0);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const send = useCallback((action: SaveAction, sent: Sent, done?: (k: Done) => void, press = 'save') => {
    const mine = ++newest.current;
    setBusy(press);
    setError(null);
    setCloseOnly(false);
    followSave(sent, (k) => {
      // An older save's answer arriving after a newer one says nothing.
      if (!live.current || newest.current !== mine) return;
      const words = saveWords(action, k);
      setBusy(null);
      setError(words);
      setCloseOnly(makes(action) && notKnown(k));
      if (!words && (k.kind === 'done' || k.kind === 'saved')) done?.(k);
    });
  }, []);
  const clear = useCallback(() => setError(null), []);
  const reset = useCallback(() => {
    newest.current++;
    setBusy(null);
    setError(null);
    setCloseOnly(false);
  }, []);
  return { busy, error, closeOnly, send, clear, reset };
}

/** savedId is the id a done save made or changed: from its answer, or from the write the server listed. */
export function savedId(k: Done, kind: 'timed' | 'group'): string | null {
  return k.kind === 'done' ? (k.reply.ids?.[0] ?? null) : idOf(k.things, kind);
}
