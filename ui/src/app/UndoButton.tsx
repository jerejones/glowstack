// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Undo, on Tonight and in the studio's top bar: the kit's quiet button,
// "Undo: {what was done}", taking back this screen's newest change; it asks
// first when someone else changed it since, and is busy until its answer is
// settled. Loaded only when there is something to undo on the phone
// (phone/Tonight.tsx); the studio's Ctrl Z presses it (pressUndo).
//
// Redo, beside it at the desk (decision 33): the same button for this
// screen's newest redo entry, "Redo: {what it will apply}", then "Redone:
// {what it did}"; Ctrl Shift Z and Ctrl Y press it (pressRedo). Both say
// a step in the label's form (E-words): the label on the button, the full
// form, with where, on its tip and to assistive technology.
//
// The phone's form (layout "row", FX1b): Undo and, after an undo, Redo
// under it, each its own row's button, full width, its words on up to two
// lines and never cut (Fitted: a long name shortens in its middle), in one
// row (data-undo) there while it has something to say. The same buttons,
// presses, offers and questions as the desk's.

import { Suspense, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { later } from './later.ts';
import { act, useUndo } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { useTopic } from '../api/useTopic.ts';
import { useSite } from './useSite.ts';
import { Button } from '../kit/Button.tsx';
import { ShareReason } from '../kit/control.tsx';
import { useLights } from './LightsGate.tsx';
import { WORDS } from './tryWords.ts';
import { answered, doneWords, fitLabel, IDLE, REDO_WORDS, UNDO_WORDS, undoCommand, undoLine, undoneShort, undoneText, type StepWords, type Undoing } from './undoing.ts';
import { cx } from '../styles/cx.ts';
import styles from './UndoButton.module.css';
import { Waiting } from './Shape.tsx';

const ConfirmDialog = later(() => import('../kit/Overlays.tsx').then((m) => m.ConfirmDialog), () => null);

/** The Undo and the Redo on screen, pressed as their buttons would be: the studio's Ctrl Z, Ctrl Shift Z and Ctrl Y (studio/useKeys.ts). */
let undoOnScreen: (() => boolean) | null = null;
let redoOnScreen: (() => boolean) | null = null;

/** pressUndo presses the Undo on screen, as a press of its button; false when there is none, or it cannot be pressed now. */
export function pressUndo(): boolean {
  return undoOnScreen?.() ?? false;
}

/** pressRedo presses the Redo on screen, as a press of its button; false when there is none, or it cannot be pressed now. */
export function pressRedo(): boolean {
  return redoOnScreen?.() ?? false;
}

/**
 * UndoButton takes back the step its words describe: the press names that
 * step (decision 19), so the server undoes exactly it or nothing. When the
 * screen's newest step is no longer it ("changed"), the button says "That
 * changed." at once, and "Here is what it is now" only once the state
 * naming another step has arrived, never over the step pressed; the person
 * presses again. It asks
 * first when someone else changed what the step covers, and the
 * confirmation names the same step.
 */
/**
 * Eyes up's form (WP6): `short` is the large button, its words still what it
 * takes back in full (FX1, D5: a visible label never says less than its
 * action), and `className` is the button's.
 * `onAsking` is told when its question opens and closes, so the screen can
 * stop taking gestures meanwhile; `armAfter` arms the question's confirm
 * only that long after it opens (the kit's ConfirmDialog). Otherwise
 * `className` is the wrapper's, and `size` the button's (the studio's top
 * bar, Tonight).
 */
export interface UndoButtonProps {
  short?: boolean;
  className?: string | undefined;
  size?: 'sm' | 'md';
  onAsking?: (open: boolean) => void;
  armAfter?: number;
  /**
   * 'row' is the phone's one form (FX1b): Undo, and after an undo Redo under it, in a row of their own, full width,
   * each button's words on up to two lines of a fixed height, never cut. 'bar' (the default) is the desk's top bar.
   */
  layout?: 'bar' | 'row';
}

export function UndoButton({ layout = 'bar', ...props }: UndoButtonProps = {}) {
  const undo = useUndo();
  // While Undo says "Undone: …" the row is that one line, at Undo's height (FX1, D9); Redo comes under it after.
  const [undoSaying, setUndoSaying] = useState(false);
  if (layout === 'row') {
    // The row is there only while one of its buttons has something to say; each says nothing (null) otherwise.
    return (
      <div className={cx(styles.row, props.className)} data-undo>
        <StepButton {...props} className={undefined} row onSaying={setUndoSaying} w={UNDO_WORDS} label={undo.label} full={undo.full} step={undo.step} restarted={undo.restarted} />
        {!undoSaying && <StepButton {...(props.onAsking ? { onAsking: props.onAsking } : {})} armAfter={props.armAfter ?? 0} row w={REDO_WORDS} label={undo.redo?.label ?? null} full={undo.redo?.full ?? null} step={undo.redo?.step ?? null} restarted={false} />}
      </div>
    );
  }
  return <StepButton {...props} w={UNDO_WORDS} label={undo.label} full={undo.full} step={undo.step} restarted={undo.restarted} />;
}

/** RedoButton is the desk's Redo (decision 33): this screen's newest redo entry, said as what it will apply; nothing when there is none. */
export function RedoButton({ className }: { className?: string | undefined }) {
  const { redo } = useUndo();
  return <StepButton className={className} w={REDO_WORDS} label={redo?.label ?? null} full={redo?.full ?? null} step={redo?.step ?? null} restarted={false} />;
}

interface StepProps extends UndoButtonProps {
  w: StepWords;
  /** The step's label (the button's words), its full form (the tip's, and the line once done), and its id. */
  label: string | null;
  full: string | null;
  step: string | null;
  restarted: boolean;
  /** The phone's row form (UndoButton's layout "row"). */
  row?: boolean;
  /** Told when its "Undone: …" begins and ends being said (the row's Undo: Redo waits under it until then). */
  onSaying?: (saying: boolean) => void;
}

function StepButton({ short = false, className, size = 'sm', onAsking, armAfter = 0, w, label, full, step, restarted, row = false, onSaying }: StepProps) {
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState(false);
  const tipId = useId();
  // The last answer's line, a "changed" refusal's step, the question (undoing.ts).
  const [u, setU] = useState<Undoing>(IDLE);
  const lights = useLights();
  const press = useRef<() => boolean>(() => false);
  useEffect(() => {
    const mine = () => press.current();
    if (w.command === 'redo') redoOnScreen = mine;
    else undoOnScreen = mine;
    return () => {
      if (redoOnScreen === mine) redoOnScreen = null;
      if (undoOnScreen === mine) undoOnScreen = null;
    };
  }, [w.command]);
  const asking = u.ask !== null;
  useEffect(() => {
    onAsking?.(asking);
  }, [asking, onAsking]);
  useEffect(() => () => onAsking?.(false), [onAsking]);
  const go = (at: string | null, confirm: boolean) => {
    const sent = undoCommand(at, confirm);
    if (!sent) return;
    setBusy(true);
    setU(IDLE);
    // Settled: the button is busy until the state shows what the press did.
    const pressed = full ?? label ?? '';
    // Each by its own name: an undo names this screen's newest step, a redo its newest redo entry (decision 19, 33).
    const outcome = w.command === 'redo' ? act('redo', sent.args, sent.opts).outcome : act('undo', sent.args, sent.opts).outcome;
    void outcome.then((out) => {
      setBusy(false);
      // In the row, "Undone" falls back to the label without where when the full form cannot fit (Fitted's or).
      const short = w.command === 'redo' && out.kind === 'done' ? (out.reply.undo_label ?? label ?? undefined) : (label ?? undefined);
      setU(answered(sent.args.step, out, doneWords(w, out, pressed), Date.now(), w, short));
    });
  };
  const ask = u.ask;
  // A done press is said, "Undone: …", long enough to read, before the next older step is offered; a press
  // meanwhile does nothing (FX1, D14). The timer only ends the saying: what it says is undoneText's.
  const said = undoneText(u, Date.now(), w);
  const saying = said !== null;
  useEffect(() => {
    onSaying?.(saying);
  }, [saying, onSaying]);
  useEffect(() => () => onSaying?.(false), [onSaying]);
  useEffect(() => {
    if (!u.done) return;
    const t = setTimeout(() => setU((x) => (x.done === u.done ? IDLE : x)), Math.max(0, u.done.until - Date.now()));
    return () => clearTimeout(t);
  }, [u.done]);
  // A key presses it only as the button could be pressed: enabled, not busy, not asking, with a step to name. It is
  // published at the commit, never written in a render (decision 34): a key reads what the screen shows.
  useLayoutEffect(() => {
    press.current = () => {
      // A key is a deliberate press (the desk's Ctrl Z, again and again): the reading time holds only a tap.
      if (!lights.live || busy || ask || !label || !step) return false;
      go(step, false);
      return true;
    };
  });
  if (!label && !restarted && !said) return null;
  // Why it cannot be pressed now (SB13): the link's reason first (a reconnect), then a restart's.
  const why = !lights.live ? lights.reason : said || (label && step) ? null : WORDS.restartedUndo;
  // The button says the label; its tip and its name say the full form, which begins with the label's words.
  const words = said ?? (label ? w.what(label) : null);
  const whole = said ?? (full ? w.what(full) : words);
  if (row) {
    return (
      <>
        <Button
          tone="quiet"
          size="md"
          block
          className={styles.rowButton}
          label={whole ?? undefined}
          icon={said ? 'check' : w.command}
          busy={busy}
          error={undoLine(u, step)}
          changesLights
          disabled={said || (label && step) ? null : WORDS.restartedUndo}
          // The step shown is the press's offer, kept at its down (decision 34; FX2 review 2, B4), as below.
          offer={step ?? ''}
          onPress={(pressed) => {
            if (!said && typeof pressed === 'string' && pressed) go(pressed, false);
          }}
        >
          <Fitted text={words ?? WORDS.nothingToUndo} or={said ? undoneShort(u, Date.now(), w) : null} />
        </Button>
        {ask && (
          <Suspense fallback={<Waiting />}>
            <ConfirmDialog
              open={ask !== null}
              title={w.command === 'redo' ? WORDS.redoAskTitle : WORDS.undoAskTitle}
              confirm={ask?.fix ?? w.anyway}
              confirmOffer={ask?.step ?? ''}
              onConfirm={(asked) => {
                if (typeof asked === 'string' && asked) go(asked, true);
              }}
              onCancel={() => setU({ ...u, ask: null })}
              changesLights
              armAfter={armAfter}
            >
              {ask?.text}
            </ConfirmDialog>
          </Suspense>
        )}
      </>
    );
  }
  return (
    <div
      className={cx(styles.wrap, !short && className)}
      data-step-button={w.command}
      data-tip={tip || undefined}
      // Its tip while the pointer is over it, or the keyboard is on it; gone when either leaves (FX2b, SB12): a pointer
      // leaving takes it away even with the keyboard still there, so it never stays over a panel.
      onPointerEnter={() => setTip(true)}
      onPointerLeave={() => setTip(false)}
      onFocus={(e) => setTip(e.target.matches(':focus-visible'))}
      onBlur={() => setTip(false)}
    >
      {/* Disabled in place (FX2b, SB13): in the top bar its reason is on its tip and in its spoken description (the
          tip's line, shared), never a paragraph under it that would grow the bar. Short (the phone's), as before. */}
      <ShareReason id={short ? undefined : tipId}>
      <Button
        tone="quiet"
        size={short ? 'lg' : size}
        className={cx(styles.line, short && className)}
        label={whole ?? undefined}
        icon={said ? 'check' : w.command}
        busy={busy}
        error={undoLine(u, step)}
        changesLights
        reasonElsewhere={!short}
        disabled={said || (label && step) ? null : WORDS.restartedUndo}
        // The step shown is the press's offer, kept at its down (decision 34; FX2 review 2, B4): a release attempts the
        // step pressed, which the server may refuse ("changed"), never one offered since.
        offer={step ?? ''}
        onPress={(pressed) => {
          if (!said && typeof pressed === 'string' && pressed) go(pressed, false);
        }}
      >
        <FittedLine text={words ?? WORDS.nothingToUndo} />
      </Button>
      </ShareReason>
      {/* Its words in full, under it, while the pointer is over it or the keyboard is on it (FX2, S11): the button is
          one line, cut, and says them whole only to assistive technology. Disabled, its reason (SB13), which it is
          described by. */}
      {!short && (why || whole) && (
        <span id={tipId} className={styles.full} aria-hidden={why ? undefined : 'true'} data-undo-full data-undo-why={why ? '' : undefined}>
          {why ?? whole}
        </span>
      )}
      {ask && (
        <Suspense fallback={<Waiting />}>
          <ConfirmDialog
        open={ask !== null}
        title={WORDS.undoAskTitle}
        confirm={ask?.fix ?? w.anyway}
        confirmOffer={ask?.step ?? ''}
        onConfirm={(asked) => {
          if (typeof asked === 'string' && asked) go(asked, true);
        }}
        onCancel={() => setU({ ...u, ask: null })}
        changesLights
        armAfter={armAfter}
      >
        {ask?.text}
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}

/**
 * FittedLine is a top-bar step's words on its one line (FX2b, SB11): whole while they fit, else cut in the middle of a
 * look's name (fitLabel, given the looks' names only), never in the act or the place, a tenth at a time as the cascade
 * lays it out; past the names' shortest, the line's own ellipsis. A new width or text size starts again.
 */
function FittedLine({ text }: { text: string }) {
  const names = useNames(false);
  const ref = useRef<HTMLSpanElement>(null);
  const [budget, setBudget] = useState(Infinity);
  useLayoutEffect(() => setBudget(Infinity), [text]);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e || e.scrollWidth <= e.clientWidth + 1) return;
    if (fitLabel(text, names, budget) !== fitLabel(text, names, 0)) setBudget((b) => Math.floor(Math.min(b, text.length) * 0.92));
  });
  useEffect(() => {
    const e = ref.current;
    if (!e || typeof ResizeObserver === 'undefined') return;
    let w = e.clientWidth;
    const o = new ResizeObserver(() => {
      if (e.clientWidth !== w) {
        w = e.clientWidth;
        setBudget(Infinity);
      }
    });
    o.observe(e);
    return () => o.disconnect();
  }, []);
  return (
    <span ref={ref} className={styles.stepWords} data-step-words>
      {fitLabel(text, names, budget)}
    </span>
  );
}

/** The names a label can hold, from what this screen knows: the looks' (the house's, the library's, its own try-on's) and, unless `places` is false, the places'. */
function useNames(places = true): string[] {
  const house = useTopic('house');
  const library = useTopic('looks');
  const mine = useMine();
  const site = useSite();
  return [...(house?.looks ?? []).map((l) => l.name), ...(library?.looks ?? []).map((l) => l.name), ...(mine?.tryon?.looks ?? []).map((l) => l.name), ...(places ? (site?.places ?? []).map((p) => p.name) : [])];
}

/**
 * Fitted is one button's words in the row: the whole label while it fits
 * two lines, else the label with its names (a look's, a place's)
 * shortened in their middles (fitLabel) until it does. When even its
 * names at their shortest leave more than two lines, the shorter form
 * `or` is fitted the same way ("Undone" without where, E-words' label in
 * place of its full form); past that, the words wrap, whole. The full
 * words stay the button's spoken name.
 */
function Fitted({ text, or }: { text: string; or?: string | null | undefined }) {
  const names = useNames();
  const ref = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<{ alt: boolean; budget: number }>({ alt: false, budget: Infinity });
  const words = fit.alt && or ? or : text;
  // Measured, as the cascade lays it out: a new label starts whole; while its words take more than two lines, the
  // budget falls by a tenth (its names shortening in their middles, never under 8 characters), then the shorter
  // form is tried. A new width or text size (a ResizeObserver) starts again.
  useLayoutEffect(() => setFit({ alt: false, budget: Infinity }), [text, or]);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const line = parseFloat(getComputedStyle(e).lineHeight) || 20;
    if (e.getBoundingClientRect().height <= line * 2 + 1) return;
    if (fitLabel(words, names, fit.budget) !== fitLabel(words, names, 0)) setFit((f) => ({ ...f, budget: Math.floor(Math.min(f.budget, words.length) * 0.9) }));
    else if (or && !fit.alt) setFit({ alt: true, budget: Infinity });
  });
  useEffect(() => {
    const e = ref.current;
    if (!e || typeof ResizeObserver === 'undefined') return;
    let w = e.clientWidth;
    const o = new ResizeObserver(() => {
      if (e.clientWidth !== w) {
        w = e.clientWidth;
        setFit({ alt: false, budget: Infinity });
      }
    });
    o.observe(e);
    return () => o.disconnect();
  }, []);
  return (
    <span ref={ref} className={styles.fit}>
      {fitLabel(words, names, fit.budget)}
    </span>
  );
}
