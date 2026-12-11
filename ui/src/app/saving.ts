// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A screen's saves: what a command's answer says when it did not take, and
// useSave, a screen's own state for what it sent (busy until the answer,
// then the line if it did not take). Each screen keeps its own; nothing is
// queued to send later, and a screen that is offline sends nothing (the
// lights gate disables what would).
//
// Try-on edits are this screen's own drafts, applied at once (api/drafts.ts),
// so Put on never waits for a change: it sends the try-on shown.

import { useCallback, useEffect, useRef, useState } from 'react';
import { act, useMine } from '../api/client.ts';
import { randomID, type Outcome } from '../api/http.ts';
import type { TryOn } from '../api/model.ts';
import { WORDS as SAY } from '../words.ts';
import { navigate } from './router.ts';
import { WORDS } from './tryWords.ts';

/** refusedText formats a refused command outcome as one sentence (text plus optional fix). */
export function refusedText(out: Extract<Outcome, { kind: 'refused' }>): string {
  return out.fix ? `${out.text} ${out.fix}` : out.text;
}

/** outcomeText formats any non-done command outcome using caller-supplied unconfirmed/restarted wording; null when done. */
export function outcomeText(out: Outcome, unconfirmed: string, restarted: string = WORDS.restartedPending): string | null {
  switch (out.kind) {
    case 'done':
      return null;
    case 'refused':
      return refusedText(out);
    case 'unconfirmed':
      return unconfirmed;
    case 'restarted':
      return restarted;
  }
}

/** says is what a change shows after an answer that was not done; null when it was. */
export function says(out: Outcome): string | null {
  return outcomeText(out, WORDS.editUnconfirmed);
}

export interface Save {
  /** Something sent and not yet answered. */
  busy: boolean;
  /** The last answer's line when it did not take, or a refusal the screen made itself. */
  error: string | null;
  /** run tracks one command's outcome: busy until it is answered, then its line. */
  run(outcome: Promise<Outcome>, words?: (out: Outcome) => string | null): Promise<Outcome>;
  /** fail shows a line of the screen's own (nothing was sent). */
  fail(why: string | null): void;
}

/** useSave is one screen's saves: how many are unanswered and the last one's line. */
export function useSave(): Save {
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const run = useCallback((outcome: Promise<Outcome>, words: (out: Outcome) => string | null = says) => {
    setPending((n) => n + 1);
    setError(null);
    return outcome.then((out) => {
      if (live.current) {
        setPending((n) => Math.max(0, n - 1));
        setError(words(out));
      }
      return out;
    });
  }, []);
  return { busy: pending > 0, error, run, fail: setError };
}

/** raise sets each dimmer a try-on's amber line names to the level it names, as one undo step. */
export function raise(save: Save, dark: TryOn['dark']): void {
  const group = randomID();
  for (const d of dark ?? []) void save.run(act('dimmer.set', { zone: d.zone, level: d.to }, { group }).outcome);
}

/**
 * onTryOn is whether the screen shows the try-on now, and not a link asking for one: a link opened while Put on was
 * answered is the screen's to handle (FX1 review 1, M1).
 */
const onTryOn = () => /\/try(\/[^/]*)?$/.test(location.pathname) && !/[?&](look|pattern|edit)=/.test(location.search);

/**
 * putOn sends tryon.put_on naming the try-on the screen shows (held): its version, read at the press. Done, the
 * screen goes to Tonight if it still shows the try-on; otherwise it resolves with the line to show.
 */
export async function putOn(held: TryOn, only: boolean): Promise<string | null> {
  const expect = held.version;
  const out = await act('tryon.put_on', only ? { only: true, expect } : { expect }).outcome;
  if (out.kind === 'done') {
    if (onTryOn()) navigate('', { replace: true });
    return null;
  }
  if (out.kind === 'refused' && out.code === 'changed') return SAY.changed;
  return outcomeText(out, WORDS.editUnconfirmed);
}

/** useShownTryOn is this screen's try-on: undefined while not known yet, null when there is none. */
export function useShownTryOn(): TryOn | null | undefined {
  const mine = useMine();
  return mine === undefined ? undefined : (mine?.tryon ?? null);
}
