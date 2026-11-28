// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Undo and Redo at a desk (FX11): no control, only the keys (Ctrl Z; Ctrl
// Shift Z and Ctrl Y) and one line in the top bar that says what a key
// did ("Undone: …", "Redone: …"), or why it did nothing ("Nothing to
// undo"), until this screen's undo list next changes. The line's box has
// one size whether or not it says anything, so nothing else in the bar
// moves when a step comes or goes or the line does. It is words only:
// nothing in it can be pressed. It is a live region, so what it says is
// heard as well as seen; cut to its box, it says itself whole on its tip
// (the pointer over it) and to assistive technology.
//
// When someone else changed what a step covers since (decision 18), the
// server asks first: the question opens from the key, a dialog with the
// keyboard in it, Escape answering no, and the line says what the answer did.
//
// The house's (HouseSteps): in the top bar of every desk screen but the
// show editor's, whose own list says itself in the same line (SaidLine,
// show/ShowEditor.tsx). Its keys are the studio's dispatcher's
// (studio/useKeys.ts, the command bar's "undo" too) and, on the other desk
// screens, the shell's (useStepKeys): pressUndo and pressRedo press them.

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { later } from '../app/later.ts';
import { act, useUndo } from '../api/client.ts';
import { whenCurrent } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { useSiteStatus } from '../app/useSite.ts';
import { useLights } from '../app/LightsGate.tsx';
import { answered, keyPress, lineStands, offerOf, offerOfReply, REDO_WORDS, UNDO_WORDS, undoCommand, type Ask, type StepWords } from '../app/undoing.ts';
import { SaidLine } from '../app/SaidLine.tsx';
import { keyFor, type Context } from '../app/keys.ts';
import { keyOf, whereNow } from '../app/deskKeys.ts';
import { Waiting } from '../app/Shape.tsx';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

/** The house's keys, as the line on screen takes them: Ctrl Z, and Ctrl Shift Z or Ctrl Y. */
let onScreen: ((w: StepWords) => void) | null = null;

/** pressUndo is Ctrl Z: the line on screen undoes this screen's newest step, or says why it cannot. */
export function pressUndo(): void {
  onScreen?.(UNDO_WORDS);
}

/** pressRedo is Ctrl Shift Z or Ctrl Y: the line on screen redoes this screen's newest redo entry, or says why it cannot. */
export function pressRedo(): void {
  onScreen?.(REDO_WORDS);
}

/** What the line says: its words, and the undo list it was said against (null until the screen has drawn it). */
interface Said {
  text: string;
  at: string | null;
  /** A new key's line is a new announcement, even in the same words. */
  n: number;
}

/**
 * HouseSteps is the house's Undo and Redo at a desk: the keys' line, in the top bar's box (className). The keys send
 * the step the screen offers when they go down; the line says the answer.
 */
export function HouseSteps({ className }: { className?: string | undefined }) {
  const undo = useUndo();
  const lights = useLights();
  const [said, setSaid] = useState<Said | null>(null);
  const [ask, setAsk] = useState<{ ask: Ask; w: StepWords; full: string } | null>(null);
  const busy = useRef(false);
  const count = useRef(0);
  const offerNow = offerOf(undo);
  // The list as committed, for a key's answer to compare with (decision 34: what the screen shows, never a render's own).
  const offerRef = useRef(offerNow);
  useLayoutEffect(() => {
    offerRef.current = offerNow;
  });
  // at: the list the line stands with; null takes it as the screen next draws it.
  const say = (text: string, at: string | null = null) => setSaid({ text, at, n: ++count.current });
  const go = (w: StepWords, step: string, full: string, confirm: boolean) => {
    const sent = undoCommand(step, confirm);
    if (!sent) return;
    busy.current = true;
    setSaid(null);
    const sentAt = offerRef.current;
    // Settled: what the line says is said against the state that holds the answer (api/settle.ts).
    const outcome = w.command === 'redo' ? act('redo', sent.args, sent.opts).outcome : act('undo', sent.args, sent.opts).outcome;
    void outcome.then(async (out) => {
      const a = answered(step, out, full, w);
      // Refused because a newer step had come: said once the screen shows it, so that state does not end the line.
      if (out.kind === 'refused' && out.code === 'changed') await whenCurrent(Date.now(), { within: 5000 });
      busy.current = false;
      if ('ask' in a) setAsk({ ask: a.ask, w, full });
      // The line stands with the list as the action itself left it (FX11 review 1, M1): done, the reply's; refused, the
      // list as it was at the key, which a refusal does not change. An answer that comes after this screen has changed
      // again is then never shown: its list is already another. Otherwise (changed, unconfirmed, restarted), the list
      // as the screen next draws it.
      else if (out.kind === 'done') say(a.say, offerOfReply(out.reply));
      else if (out.kind === 'refused' && out.code !== 'changed') say(a.say, sentAt);
      else say(a.say);
    });
  };
  // The key reads what the screen shows, as published at the commit (decision 34): never a render's own.
  const key = useRef<(w: StepWords) => void>(() => undefined);
  useLayoutEffect(() => {
    key.current = (w) => {
      const k = keyPress(w, undo, lights, busy.current || ask !== null);
      if (!k) return;
      if ('say' in k) say(k.say);
      else go(w, k.send, k.full, false);
    };
  });
  useEffect(() => {
    const mine = (w: StepWords) => key.current(w);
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
  return (
    <>
      <SaidLine className={className} text={shown?.text ?? null} n={shown?.n ?? 0} names={useNames()} data-house-steps />
      {ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog
            open
            title={ask.w.askTitle}
            confirm={ask.ask.fix}
            confirmOffer={ask.ask.step}
            onConfirm={(asked) => {
              const a = ask;
              setAsk(null);
              if (typeof asked === 'string' && asked) go(a.w, asked, a.full, true);
            }}
            onCancel={() => setAsk(null)}
            changesLights
          >
            {ask.ask.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </>
  );
}

/**
 * The names a line can hold, from what this screen knows: the looks' (the house's, the library's, its own try-on's) and
 * the places', from the site document as this page already has it. It asks for none itself: the line is on every desk
 * page, and a page that waits on the document (Places) owns its request, its failure and its Retry (WP18c).
 */
function useNames(): string[] {
  const house = useTopic('house');
  const library = useTopic('looks');
  const mine = useMine();
  const { site } = useSiteStatus();
  return [...(house?.looks ?? []).map((l) => l.name), ...(library?.looks ?? []).map((l) => l.name), ...(mine?.tryon?.looks ?? []).map((l) => l.name), ...(site?.places ?? []).map((p) => p.name)];
}

/** The neutral studio context the other desk screens' keys are read with: nothing chosen, nothing waiting. */
const NEUTRAL: Context = { waiting: false, canPutOn: false, pending: false, sub: false, chosen: false, holding: false, walking: false, place: false };

/**
 * useStepKeys gives the desk screens other than the studio and the show editor (the Workshop's pages, a page not
 * found) the house's keys, where the studio's table has them (studio/keys.ts): not in a text field, a menu or a
 * dialog, nor on a picture with keys of its own (Calibrate's, a view's), each of which keeps Ctrl Z for itself.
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
      if (a === 'undo') pressUndo();
      else pressRedo();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [on]);
}
