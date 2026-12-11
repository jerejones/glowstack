// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's Undo and Redo at a desk (FX11): the keys (Ctrl or Cmd Z;
// Ctrl Shift Z and Ctrl Y), a compact Undo and Redo while there is a step
// to take, and one line that says what a key did ("Undone: …") or why it
// did nothing, until this screen's undo list next changes (undoing.ts has
// the rules). When someone else changed what a step covers since, the
// server asks first: the question opens as a dialog, Escape answering no.
//
// One HouseSteps is drawn at a time (pages/Shell.tsx: in the stack beside
// the column, else at the top of a wide page); useStepKeys presses it. The
// show editor keeps its own history and its own keys, so neither is drawn
// there.

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { act, useMine, useUndo } from '../api/client.ts';
import { useTopic } from '../api/useTopic.ts';
import { Button } from '../kit/Button.tsx';
import { cx } from '../styles/cx.ts';
import { WORDS } from '../words.ts';
import { keyOf, whereNow } from './deskKeys.ts';
import { keyFor, type Context } from './keys.ts';
import { later } from './later.ts';
import { useLights } from './LightsGate.tsx';
import { SaidLine } from './SaidLine.tsx';
import { Waiting } from './Shape.tsx';
import { answered, keyPress, lineStands, offerOf, offerOfReply, REDO_WORDS, UNDO_WORDS, undoCommand, type Ask, type StepWords } from './undoing.ts';
import { useSiteStatus } from './useSite.ts';
import styles from './HouseSteps.module.css';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

/** The HouseSteps on screen, as the keys press it. */
let onScreen: ((w: StepWords) => void) | null = null;

/** What the line says: its words, and the undo list it was said against (null until the screen has drawn it). */
interface Said {
  text: string;
  at: string | null;
  /** A new key's line is a new announcement, even in the same words. */
  n: number;
}

/** HouseSteps is the house's Undo and Redo: the line, and with `buttons` a compact Undo and Redo while each has a step. */
export function HouseSteps({ buttons = false, className }: { buttons?: boolean; className?: string | undefined }) {
  const undo = useUndo();
  const lights = useLights();
  const [said, setSaid] = useState<Said | null>(null);
  const [ask, setAsk] = useState<{ ask: Ask; w: StepWords; full: string } | null>(null);
  const busy = useRef(false);
  const count = useRef(0);
  const offerNow = offerOf(undo);
  // The list as committed, for an answer to compare with: never a render's own.
  const offerRef = useRef(offerNow);
  useLayoutEffect(() => {
    offerRef.current = offerNow;
  });
  const say = (text: string, at: string | null = null) => setSaid({ text, at, n: ++count.current });
  const go = (w: StepWords, step: string, full: string, confirm: boolean) => {
    const sent = undoCommand(step, confirm);
    if (!sent) return;
    busy.current = true;
    setSaid(null);
    const sentAt = offerRef.current;
    const outcome = w.command === 'redo' ? act('redo', sent.args, sent.opts).outcome : act('undo', sent.args, sent.opts).outcome;
    void outcome.then((out) => {
      const a = answered(step, out, full, w);
      busy.current = false;
      if ('ask' in a) setAsk({ ask: a.ask, w, full });
      // The line stands with the list as the action left it: done, the reply's; refused, the list at the key.
      else if (out.kind === 'done') say(a.say, offerOfReply(out.reply));
      else if (out.kind === 'refused' && out.code !== 'changed') say(a.say, sentAt);
      else say(a.say);
    });
  };
  // A press reads what the screen shows, as committed.
  const press = useRef<(w: StepWords) => void>(() => undefined);
  useLayoutEffect(() => {
    press.current = (w) => {
      const k = keyPress(w, undo, lights, busy.current || ask !== null);
      if (!k) return;
      if ('say' in k) say(k.say);
      else go(w, k.send, k.full, false);
    };
  });
  useEffect(() => {
    const mine = (w: StepWords) => press.current(w);
    onScreen = mine;
    return () => {
      if (onScreen === mine) onScreen = null;
    };
  }, []);
  // A line is said against the list as the screen first draws it; it goes when the list next changes.
  useLayoutEffect(() => {
    if (said && said.at === null) setSaid({ ...said, at: offerNow });
  }, [said, offerNow]);
  const shown = said && (said.at === null || lineStands(said.at, offerNow)) ? said : null;
  const canUndo = !!(undo.step && undo.label);
  return (
    <div className={cx(styles.steps, className)}>
      {buttons && canUndo && (
        <Button size="sm" icon="undo" label={`${WORDS.undo}: ${undo.full ?? undo.label}`} changesLights onPress={() => press.current(UNDO_WORDS)}>
          {WORDS.undo}
        </Button>
      )}
      {buttons && undo.redo && (
        <Button size="sm" label={`${WORDS.redo}: ${undo.redo.full}`} changesLights onPress={() => press.current(REDO_WORDS)}>
          {WORDS.redo}
        </Button>
      )}
      <SaidLine className={styles.line} text={shown?.text ?? null} n={shown?.n ?? 0} names={useNames()} data-house-steps />
      {ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog
            open
            title={ask.w.askTitle}
            confirm={ask.ask.fix}
            onConfirm={() => {
              const a = ask;
              setAsk(null);
              if (a.ask.step) go(a.w, a.ask.step, a.full, true);
            }}
            onCancel={() => setAsk(null)}
            changesLights
          >
            {ask.ask.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}

/** The names a line can hold, from what this screen already knows: the looks' and the places'. */
function useNames(): string[] {
  const house = useTopic('house');
  const library = useTopic('looks');
  const mine = useMine();
  const { site } = useSiteStatus();
  return [...(house?.looks ?? []).map((l) => l.name), ...(library?.looks ?? []).map((l) => l.name), ...(mine?.tryon?.looks ?? []).map((l) => l.name), ...(site?.places ?? []).map((p) => p.name)];
}

/** The context the keys are read with: nothing chosen, nothing waiting. */
const NEUTRAL: Context = { waiting: false, canPutOn: false, sub: false, chosen: false, holding: false, walking: false, place: false };

/**
 * useStepKeys gives a desk the house's keys where the key table has them: not in a text field, a menu or a dialog,
 * nor on a picture with keys of its own (Calibrate's, a view's), each of which keeps Ctrl Z for itself.
 */
export function useStepKeys(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      const k = keyOf(e);
      if (k !== 'CtrlZ' && k !== 'Redo') return;
      const a = keyFor(k, whereNow(), NEUTRAL);
      if (a !== 'undo' && a !== 'redo') return;
      e.preventDefault();
      onScreen?.(a === 'undo' ? UNDO_WORDS : REDO_WORDS);
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [on]);
}
