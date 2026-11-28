// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Calibrate's own parts on /kit, in their states (W3a, W3b's carryovers;
// review 2, N2): the pad, the progress button, the answers to "Can't see
// it", a corner's tile and a strip's row. Drawn from the same components
// the screens use, given the page's own state: nothing here sends a
// command (the kit's demo subject; no Calibrate subject is opened).

import { useState } from 'react';
import { heard, Section, States } from './KitParts.tsx';
import type { Cursor, StripProgress } from '../api/types.gen.ts';
import { answers, padLimits, type PadLimits, type Session } from '../workshop/calibrate/cal.ts';
import { AnswerButton, Pad, ProgressPill, StripHead, TileButton } from '../workshop/calibrate/Parts.tsx';

/** A made-up corner, for the kit only: the mark on light 140 (its side, 0, is the cursor it names; review 5, S5). */
const SESSION = {
  lighting: true,
  side: 0,
  target: { kind: 'anchor', run: 'kit-strip', node: 'kit-corner' },
  cursors: [{ light: 140, dead: false }],
  strip: { name: 'Shed eave', corners: [{ node: 'kit-corner', number: 2, light: 140, index: 139, source: 'measured' }] },
} as unknown as Session;

const STOPS: PadLimits = padLimits({ light: 140, lo: { light: 131, reason: 'Corner 1 is measured at light 130' }, hi: { light: 149, reason: 'Corner 3 is measured at light 150. To move them all, use Measure all 5 again.' } } as unknown as Cursor);

function strip(group: string, measured: number, total: number, lights = true): StripProgress {
  return {
    run: `kit-${group}`, name: group === 'waiting' ? 'Fence e4' : 'Shed eave', group, lights, measured, total,
    corners: Array.from({ length: total }, (_, i) => ({ node: `c${i}`, number: i + 1, light: 10 + i * 20, index: 9 + i * 20, source: i < measured ? 'measured' : 'estimated' })),
    end: { end: 'last', light: 420, config: 420, source: 'config' },
  };
}

/** The pad, fed by the page's own state. */
function KitPad({ start }: { start: number }) {
  const [light, setLight] = useState(start);
  return <Pad value={light} lim={STOPS} s={SESSION} onStep={heard(setLight)} shell="phone" />;
}

export function CalibrateKinds() {
  const way = answers(SESSION);
  const works = answers({ ...SESSION, cursors: [{ light: 140, dead: true }] } as unknown as Session)[1]!;
  return (
    <Section id="kit-calibrate" title="Calibrate" intro="The parts of the tool that lights the house on purpose, at the phone's sizes: every button 56 px or more. The pad's numerals are the second named type exception. A pad button is disabled only at its stop, with the reason under the pad. Each part shows the states that apply to it: the progress button and a strip's row only open something, so they have no loading, error or disabled state; an answer and a tile send, so they do.">
      <States
        name="The pad"
        sub="Hold to repeat; one light, or ten"
        wide
        cells={[
          { state: 'rest', note: 'Between its stops', children: <KitPad start={140} /> },
          { state: 'disabled', note: 'At a stop: its buttons that way are disabled, the reason under the pad', children: <KitPad start={131} /> },
        ]}
      />
      <States
        name="The progress button"
        sub="Corners, never gaps; it opens the menu"
        cells={[{ state: 'rest', children: <ProgressPill measured={12} of={26} /> }]}
      />
      <States
        name="An answer to Can't see it"
        sub="Tapping one does it"
        wide
        cells={[
          { state: 'rest', children: <AnswerButton a={way[0]!} shell="phone" onPress={heard(() => {})} /> },
          { state: 'rest', note: 'On a light recorded as out', children: <AnswerButton a={works} shell="phone" onPress={heard(() => {})} /> },
          { state: 'hover', children: <AnswerButton a={way[2]!} shell="phone" demo="hover" /> },
          { state: 'focus', children: <AnswerButton a={way[1]!} shell="phone" demo="focus" /> },
          { state: 'loading', note: 'Its answer on its way', children: <AnswerButton a={way[0]!} shell="phone" busy /> },
          { state: 'loading', note: 'Its answer: not done', children: <AnswerButton a={way[0]!} shell="phone" error="Calibrate moved on before this press arrived; nothing was done." /> },
          { state: 'disabled', children: <AnswerButton a={way[0]!} shell="phone" disabled="Lost touch with Glowstack" /> },
        ]}
      />
      <States
        name="A corner's tile"
        sub="In progress by strip; outlined while estimated"
        wide
        cells={[
          { state: 'rest', note: 'Measured', children: <TileButton title="Corner 2" sub="Light 140 · north step" outlined={false} shell="phone" onPress={heard(() => {})} /> },
          { state: 'rest', note: 'Estimated', children: <TileButton title="Corner 3" sub="Estimated" outlined shell="phone" onPress={heard(() => {})} /> },
          { state: 'rest', note: 'Held in Measure all again, not saved yet', children: <TileButton title="Corner 1" sub="Held at light 64, not saved yet" outlined={false} shell="phone" /> },
          { state: 'rest', note: 'Its end, the config’s', children: <TileButton title="Its end" sub="Light 420, from config" outlined shell="phone" /> },
          { state: 'hover', children: <TileButton title="Corner 2" sub="Light 140" outlined={false} shell="phone" demo="hover" /> },
          { state: 'focus', children: <TileButton title="Corner 2" sub="Light 140" outlined={false} shell="phone" demo="focus" /> },
          { state: 'loading', note: 'While Calibrate lights: the ruler on its way there', children: <TileButton title="Corner 2" sub="Light 140" outlined={false} shell="phone" busy /> },
          { state: 'loading', note: 'The ruler not moved there', children: <TileButton title="Corner 2" sub="Light 140" outlined={false} shell="phone" error="Lost touch with Glowstack, so the ruler didn't move." /> },
        ]}
      />
      <States
        name="A strip's row"
        sub="Pips: filled is measured"
        wide
        cells={[
          { state: 'rest', note: 'Left to do today', children: <StripHead p={strip('left', 2, 5)} place="Shed" open={false} /> },
          { state: 'rest', note: 'Measured, open', children: <StripHead p={strip('measured', 4, 4)} place="Shed" open /> },
          { state: 'rest', note: 'Waiting for wiring', children: <StripHead p={strip('waiting', 0, 3, false)} place="Fence" open={false} /> },
        ]}
      />
    </Section>
  );
}
