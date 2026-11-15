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
// The phone's form (layout "row", FX1c, M4): one row of two fixed halves,
// Undo the left and Redo the right, each its own bordered button with its
// word on the first line and what it takes back whole under it (RowWords),
// never cut or shortened; stacked, Undo over Redo, only where a word of
// theirs is wider than a half. The row (data-undo) is there while it has
// something to say. The same buttons, presses, offers and questions as the
// desk's.

import { Fragment, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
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
import { useHeld } from './pressHold.ts';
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
  /**
   * The look the screen is showing, on a screen that cannot scroll (Eyes up; FX1c, M4, the orchestrator's answer): a
   * step about it leaves its name out of the row (the screen's title says it), and a step about another look has that
   * name cut in its middle until the words hold two lines. The spoken names stay whole.
   */
  look?: string | undefined;
  /**
   * The row's room kept with nothing in it to read or press (Eyes up while its change is on its way: FX1c, review 2,
   * R2-M3): no older step and no Redo that change will discard is offered meanwhile.
   */
  veiled?: boolean | undefined;
}

export function UndoButton({ layout = 'bar', ...props }: UndoButtonProps = {}) {
  // On a phone the row is as it was when a press began, until the lift (FX1c, review 2, R2-M2): a step arriving
  // under a held finger changes the row's words, and so its height, only once the press is delivered.
  const live = useUndo();
  const held = useHeld(live);
  const undo = layout === 'row' ? held : live;
  // While Undo says "Undone: …" the row is that one line, at Undo's height (FX1, D9); Redo comes under it after.
  const [undoSaying, setUndoSaying] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  // On a screen that cannot scroll (look): a half whose words cannot come to two lines, even cut, stacks the row, where
  // a full width holds them; kept until the words change, so it never swings.
  const words = `${undo.label ?? ''}|${undo.redo?.label ?? ''}`;
  const [cramped, setCramped] = useState<string | null>(null);
  const stacked = useStacked(rowRef) || cramped === words;
  const onCramped = () => setCramped(words);
  if (layout === 'row') {
    // The row is there only while one of its buttons has something to say; each says nothing (null) otherwise.
    // One row of two fixed halves (FX1c, M4, the council's arrangement): Undo always the left half, Redo always the
    // right, each slot held (empty when it has nothing to say) so neither changes width or place when the other comes
    // or goes, and a second press lands on the same control. No row when neither has a button.
    return (
      <div ref={rowRef} className={cx(styles.row, props.veiled && styles.veiled, props.className)} data-undo data-stacked={stacked || undefined} data-veiled={props.veiled || undefined} aria-hidden={props.veiled || undefined}>
        <div className={styles.half} data-undo-half="undo">
          <StepButton {...props} className={undefined} row onSaying={setUndoSaying} onCramped={onCramped} w={UNDO_WORDS} label={undo.label} full={undo.full} step={undo.step} restarted={undo.restarted} />
        </div>
        <div className={styles.half} data-undo-half="redo">
          {!undoSaying && <StepButton {...(props.onAsking ? { onAsking: props.onAsking } : {})} armAfter={props.armAfter ?? 0} look={props.look} onCramped={onCramped} row w={REDO_WORDS} label={undo.redo?.label ?? null} full={undo.redo?.full ?? null} step={undo.redo?.step ?? null} restarted={false} />}
        </div>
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
  /** Told when its words, cut as far as they go, still take more than two lines in a half (look). */
  onCramped?: () => void;
}

function StepButton({ short = false, className, size = 'sm', onAsking, armAfter = 0, w, label, full, step, restarted, row = false, onSaying, look, onCramped }: StepProps) {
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
      // "Undone" names the label without where when the full form is not known.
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
          {/* "Undone" in the label's own words (without where), so saying it keeps the half's height (FX1, D9); its
              full form stays its spoken name. */}
          <RowWords text={(said ? undoneShort(u, Date.now(), w) : null) ?? words ?? WORDS.nothingToUndo} look={look} onCramped={onCramped} />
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
 * RowWords are a half's words (FX1c, M4): its word on the first line ("Undo", "Redo", "Undone") and what it takes back
 * whole on the lines under it, wrapping; never cut, never shortened, never in smaller type.
 */
function RowWords({ text, look, onCramped }: { text: string; look?: string | undefined; onCramped?: (() => void) | undefined }) {
  const at = text.indexOf(': ');
  const head = at > 0 ? text.slice(0, at) : text;
  const told = at > 0 ? text.slice(at + 2) : '';
  // On the look's own screen (look): its name left out of a step about it ("Brightness 65%"); another look's kept,
  // cut in its middle to two lines (TwoLines).
  const own = look && told.startsWith(`${look} changed: `) ? told.slice(look.length + ' changed: '.length) : look && told.startsWith(`${look} `) ? capitalFirst(told.slice(look.length + 1)) : null;
  const what = own ?? told;
  // Each word its own box, so the row can measure its widest against a half's room (useStacked).
  const words = (t: string) => t.split(' ').map((w, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span data-row-word>{w}</span>
    </Fragment>
  ));
  return (
    <span className={styles.rowWords}>
      {/* One sentence as text ("Undo: …"), for whoever reads it so; drawn as the word on its own line, then what it
          takes back: the break is the stylesheet's (not text), the colon is in the text and not drawn. */}
      <span className={cx(styles.rowHead, what && styles.rowHeadBreak)}>
        {words(head)}
        {what && <i className={styles.joint}>:</i>}
      </span>
      {what && ' '}
      {what && (look && own === null ? <TwoLines text={what} split={words} onCramped={onCramped} /> : <span className={styles.rowWhat} data-row-what>{words(what)}</span>)}
    </span>
  );
}

const capitalFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * TwoLines is another look's step on a screen that cannot scroll (Eyes up): its words whole while they hold two lines,
 * else with the names in them (a look's, a place's) cut in their middles (fitLabel) until they do. The one place the
 * phone's row has an ellipsis (FX1c, M4, the orchestrator's answer); the button's spoken name stays whole.
 */
function TwoLines({ text, split, onCramped }: { text: string; split: (t: string) => ReactNode; onCramped?: (() => void) | undefined }) {
  const names = useNames();
  const ref = useRef<HTMLSpanElement>(null);
  const [budget, setBudget] = useState(Infinity);
  useLayoutEffect(() => setBudget(Infinity), [text]);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const line = parseFloat(getComputedStyle(e).lineHeight) || 20;
    if (e.getBoundingClientRect().height <= line * 2 + 1) return;
    if (fitLabel(text, names, budget) !== fitLabel(text, names, 0)) setBudget((b) => Math.floor(Math.min(b, text.length) * 0.9));
    else onCramped?.();
  });
  useEffect(() => {
    const e = ref.current?.closest('button');
    if (!e || typeof ResizeObserver === 'undefined') return;
    let wide = e.clientWidth;
    const o = new ResizeObserver(() => {
      if (e.clientWidth !== wide) {
        wide = e.clientWidth;
        setBudget(Infinity);
      }
    });
    o.observe(e);
    return () => o.disconnect();
  }, []);
  return (
    <span ref={ref} className={styles.rowWhat} data-row-what>
      {split(fitLabel(text, names, budget))}
    </span>
  );
}

/**
 * useStacked says whether the row's halves stack (FX1c, M4): only where a word of theirs is wider than a half's room
 * (320 px wide at 130% text with a long name), so no word is ever broken. The room is a half's as if side by side,
 * whichever way they stand now, so stacking never undoes itself.
 */
function useStacked(row: RefObject<HTMLDivElement | null>): boolean {
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const gap = parseFloat(cs.columnGap) || 0;
      const inner = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const button = el.querySelector('button');
      const bs = button ? getComputedStyle(button) : null;
      const icon = button?.querySelector('svg, [aria-hidden="true"]')?.getBoundingClientRect().width ?? 0;
      const used = bs ? (parseFloat(bs.paddingLeft) || 0) + (parseFloat(bs.paddingRight) || 0) + (parseFloat(bs.borderLeftWidth) || 0) * 2 + icon + (parseFloat(bs.columnGap) || 0) : 0;
      const room = (inner - gap) / 2 - used;
      const widest = Math.max(0, ...[...el.querySelectorAll('[data-row-word]')].map((w) => w.getBoundingClientRect().width));
      setStacked(widest > room + 0.5);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    const words = new MutationObserver(measure);
    words.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      words.disconnect();
    };
  }, [row]);
  return stacked;
}

