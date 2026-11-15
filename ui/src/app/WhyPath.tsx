// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The light path's six steps (p-why; slices P8 and D3b): the look, the
// dimmers, power, controllers, strips, the house. Light is drawn flowing
// down it as a warm line, once, to the first step that blocks it; that
// step is amber and carries the one button that fixes it, with a line
// saying what else that button affects. Steps below the break are still
// checked, and each says so. The phone's screen (phone/Why.tsx) and the
// studio's panel (studio/WhyPanel.tsx) draw the same path from the same
// answer (claim.ts).
//
// The button sets the dimmers it shows (dimmer.set) or the step explains
// what a person has to do; it is never a power command. A dimmer is a
// house command, not a try-on: it leaves what this screen tries on alone.

import { useId, useState } from 'react';
import { press } from '../api/client.ts';
import { randomID } from '../api/commands.ts';
import { settled } from '../api/settle.ts';
import { store } from '../api/store.ts';
import type { Why, WhyStep } from '../api/types.gen.ts';
import { Button } from '../kit/Button.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { flowTo } from './why.ts';
import styles from './WhyPath.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const ICONS: Record<WhyStep['step'], IconName> = {
  look: 'looks',
  dimmers: 'sun',
  power: 'bolt',
  controllers: 'chip',
  strips: 'strip',
  house: 'moon',
};

const SAY = {
  notChecked: 'Not checked yet',
  fine: 'Fine',
  /** A dimmer over these lights under 100% and above 0 (FX1c, PT15): not the break, not a fault, and not "Fine". */
  lowered: 'Dimmed',
  notApplicable: "Doesn't apply",
  /** The break on a place with no look on it (FX1c, PT24): marked as the break by form, never the amber of a fault. */
  stopsHere: 'The light stops here',
  unconfirmed: "We couldn't confirm the dimmer went up. The path shows what is set now.",
  steps: 'The light path, from the look to the house',
};

function Step({ step, at, first, body, brief }: { step: WhyStep; at: number; first: number; body: string | undefined; brief: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last step says what came of the others; only a step the light stops at is amber.
  const blocking = step.status === 'blocking' && step.step !== 'house';
  // A place nothing is on by choice stops the light, but nothing is wrong: neutral, never the amber of a fault (FX1b, P30).
  const fault = blocking && step.cause !== 'no_look';
  // The warm line flows down to the first break; below it, the path is dashed.
  const lit = first < 0 || at < first;
  const fix = blocking ? step.fix : null;
  // At a desk a step that is fine is its one line (FX2b, SB9); what it says is its tip, and is read by keys (S2).
  const tip = brief && !!step.text && (step.status === 'fine' || step.status === 'not_applicable');
  const tipId = useId();
  // The press sends exactly the raises shown, as dimmer.set, one undo step:
  // each command carries its whole meaning (the zone and the level shown),
  // so nothing that changes after the press can change what it does
  // (decision 19, item 4).
  const raise = () => {
    const raises = fix?.raises ?? [];
    if (raises.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const group = randomID();
    const presses = raises.map((r) => press('dimmer.set', { zone: r.zone, level: r.to }, { group }));
    const outs = presses.map((p) => settled(store, p.fire()).outcome);
    void Promise.all(outs).then((all) => {
      setBusy(false);
      const bad = all.find((out) => out.kind !== 'done');
      if (bad?.kind === 'refused') setError(bad.fix ? `${bad.text} ${bad.fix}` : bad.text);
      else if (bad) setError(SAY.unconfirmed);
    });
  };
  return (
    <li className={cx(styles.step, fault && styles.blocking, blocking && !fault && styles.chosen, lit && styles.lit, at === first && styles.break)} data-step={step.step} data-status={step.status} data-fault={fault || undefined} data-break={at === first || undefined} {...(tip ? { title: step.text, tabIndex: 0, 'aria-describedby': tipId } : {})}>
      <span className={cx(styles.node)} aria-hidden="true">
        <Icon name={ICONS[step.step]} size={22} />
      </span>
      <div className={cx(styles.words)}>
        <div className={cx(styles.head)}>
          <h2 className={cx(text.h, styles.stepTitle)}>{step.title}</h2>
          {step.status === 'fine' && (
            <span className={cx(text.m, styles.fine)} {...(step.cause === 'lowered' ? { 'data-mark': 'lowered' } : {})}>
              <Icon name={step.cause === 'lowered' ? 'dimmer' : 'check'} size={18} />
              {step.cause === 'lowered' ? SAY.lowered : SAY.fine}
            </span>
          )}
          {/* Not measured yet is its own state, with its own mark: never a tick (FX1, D4). */}
          {step.status === 'not_checked' && (
            <span className={cx(text.m, styles.na)} data-mark="not-checked">
              <Icon name="clock" size={18} />
              {SAY.notChecked}
            </span>
          )}
          {step.status === 'not_applicable' && <span className={cx(text.m, styles.na)}>{SAY.notApplicable}</span>}
          {blocking && !fault && (
            <span className={cx(text.m, styles.stops)} data-mark="stops">
              {SAY.stopsHere}
            </span>
          )}
        </div>
        {/* At a desk a step that is fine is its one line (FX2b, SB9): its title and its mark; what it says is its tip. */}
        {step.text && !tip && <p className={cx(body, styles.text)}>{step.text}</p>}
        {/* By keys too (FX2b, review 1, S2): the step takes focus, and while it has it its words show under its line
            and are its description; the pointer has them as its tip. */}
        {tip && <p id={tipId} className={cx(body, styles.text, styles.tipText)} data-step-tip>{step.text}</p>}
        {fix &&
          ((fix.raises ?? []).length > 0 ? (
            <div className={cx(styles.fix)}>
              <Button tone="warn" size="md" icon="dimmer" changesLights busy={busy} error={error} onPress={raise}>
                {fix.text}
              </Button>
              {fix.also && <p className={cx(body, styles.also)}>{fix.also}</p>}
            </div>
          ) : (
            <p className={cx(body, styles.text)}>{fix.text}</p>
          ))}
      </div>
    </li>
  );
}

/** WhyPath is the six steps of one answer, the warm line flowing to its break (why.ts's flowTo). */
export function WhyPath({ why, dense = false }: { why: Why; /** At a desk, in a panel: the panels' body size (S59). */ dense?: boolean }) {
  const steps = why.steps ?? [];
  // The light flows down the path only on a measured answer.
  const flow = flowTo(why, steps.length);
  return (
    <ol className={cx(styles.path)} aria-label={SAY.steps} data-first={why.first} data-shows={why.shows}>
      {steps.map((s, i) => (
        <Step key={s.step} step={s} at={i} first={flow} body={dense ? text.m : text.b} brief={dense} />
      ))}
    </ol>
  );
}

/** outlineOf is what the house outlines for an answer: its dark strips, as ranges of lights. */
export function outlineOf(why: Why | null, strips: readonly { id: string; first: number; last: number }[] | null | undefined): [number, number][] {
  return (why?.dark_strips ?? []).flatMap((id) => {
    const s = strips?.find((x) => x.id === id);
    return s ? [[s.first, s.last] as [number, number]] : [];
  });
}
