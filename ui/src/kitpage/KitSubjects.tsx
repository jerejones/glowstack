// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// /kit's demos of decision 31 (one subject per instance), read by
// kit.test.mjs: a subject boundary whose id changes (its children are a
// new instance, the old one's elements gone), and the bands list whose
// membership changes under a held stepper (review 8's harness: the hold
// ends with its band, and the next band's stepper is a new instance); and a
// render React abandons (K2c, after K2b review 1, M1): what is shown stays
// what a press runs.

import { startTransition, StrictMode, Suspense, useEffect, useMemo, useState } from 'react';
import { createSender } from '../api/sender.ts';
import type { Outcome } from '../api/commands.ts';
import { Bands } from '../kit/Bands.tsx';
import type { Band } from '../kit/bands.ts';
import { Waiting } from '../app/Shape.tsx';
import { Button } from '../kit/Button.tsx';
import { NumberEditor, Stepper } from '../kit/Settings.tsx';
import { Section } from './KitParts.tsx';
import { led } from '../kit/ledColor.ts';
import { Subject, useSubject } from '../kit/subject.ts';
import { SettingValue } from '../kit/useSetting.ts';
import { WholeList } from '../kit/WholeList.tsx';
import { Menu } from '../kit/Overlays.tsx';
import type { Attribution } from '../kit/members.ts';
import type { Touch } from '../api/types.gen.ts';

let made = 0;

/** One instance under a subject: its number, made once, and the subject it was made under. */
function Instance() {
  const [n] = useState(() => ++made);
  const path = useSubject('Instance').map((f) => f.id).join('/');
  return (
    <p data-k2-instance={n} data-k2-path={path}>
      Instance {n}, made under {path}
    </p>
  );
}

const START: Band[] = [
  { color: led(255, 0, 0), width: 10 },
  { color: led(0, 255, 0), width: 70 },
  { color: led(0, 0, 255), width: 40 },
];

/** What a command's answer is here: done at once, as a server would answer. */
const DONE = { kind: 'done', reply: { v: 0, text: '', ids: [], undo: null, undo_step: null } } as unknown as Outcome;
let pressedHere = 0;

/** /kit's stand-in for the server's attribution (decision 34): its own sends are this screen's, __k2Other another hand's. */
const KIT_SCREEN = 'kit-screen';
const BANDS = ['kit:bands'];
const kitListeners = new Set<(touched: readonly Touch[], gap: boolean) => void>();
const kitAttribution: Attribution = {
  onTouched: (fn) => {
    kitListeners.add(fn);
    return () => kitListeners.delete(fn);
  },
  me: () => KIT_SCREEN,
};
/** A write of the bands by screen, told before its list is drawn, as the store tells a state message's. */
const wrote = (...screens: string[]) => {
  const ts = screens.map((screen) => ({ v: 0, by: { kind: 'screen', label: screen, screen }, things: BANDS }) as unknown as Touch);
  for (const fn of [...kitListeners]) fn(ts, false);
};

/**
 * The bands list as a settings screen holds it (SettingEditor): its membership boundary on the list as the server
 * has it (WholeList), outside the held value, and its sends through a real sender (api/sender.ts: paced, one in
 * flight). Every list a command carries is kept as it leaves
 * (window.__k2Bands) and taken at once, as a server would answer, unless window.__k2Quiet holds the server's echo;
 * window.__k2Other(change, list?) is another hand changing the list from elsewhere.
 */
function BandsHarness() {
  const [bands, setBands] = useState<Band[]>(START);
  const sender = useMemo(
    () =>
      createSender((values) => ({
        id: `kit-${++pressedHere}`,
        fire() {
          const w = window as unknown as { __k2Bands?: Band[][]; __k2Quiet?: boolean };
          const v = values.bands as Band[];
          (w.__k2Bands ??= []).push(v);
          if (!w.__k2Quiet) {
            wrote(KIT_SCREEN);
            setBands(v);
          }
          return { id: `kit-${pressedHere}`, outcome: Promise.resolve(DONE) };
        },
      })),
    [],
  );
  useEffect(() => {
    // withOwn: the other hand's write arrives in the same message as one of this screen's own (decision 34's forced
    // schedule). only: one half of a write that landed during the server's build (K2d review 1, M1): its notice
    // ahead of its value ('notice'), or its value alone ('value', the shape the hub no longer sends: a plant's).
    const w = window as unknown as { __k2Other?: (change: 'reverse' | 'drop-first' | 'set', list?: Band[], o?: { withOwn?: boolean; only?: 'notice' | 'value' }) => void };
    w.__k2Other = (change, list, o) => {
      if (o?.only !== 'value') {
        if (o?.withOwn) wrote('another-screen', KIT_SCREEN);
        else wrote('another-screen');
      }
      if (o?.only === 'notice') return;
      setBands((b) => (change === 'reverse' ? [...b].reverse() : change === 'set' ? (list ?? b) : b.slice(1)));
    };
    return () => {
      delete w.__k2Other;
    };
  }, []);
  return (
    <div data-k2-bands>
      <WholeList setting="bands" things={BANDS} from={kitAttribution}>
        <SettingValue server={bands} things={[]} send={(v: Band[], phase) => sender.set({ bands: v }, phase)}>
          {(h) => <Bands bands={h.value} perMeter={60} setting={h} initialOpen={0} changesLights />}
        </SettingValue>
      </WholeList>
      <Button size="md" tone="quiet" onPress={() => setBands(START)}>
        Start the bands again
      </Button>
    </div>
  );
}

/** A promise that never settles: what a part that waits forever throws (Suspense). */
const forever = new Promise<never>(() => {});

/** A later part of the same boundary: it waits for ever once the transition asks for it. */
function WaitsForever({ asked }: { asked: number }) {
  if (asked > 0) throw forever;
  return null;
}

/** Records each render it is given, committed or not (window.__k2cRendered). */
function Renders({ asked }: { asked: number }) {
  ((window as unknown as { __k2cRendered?: number[] }).__k2cRendered ??= []).push(asked);
  return null;
}

/**
 * K2b review 1, M1's case: under StrictMode and Suspense, a transition renders the controls again and then suspends
 * in a later part, so React abandons that render and keeps the old one shown. A fresh press on what is shown runs
 * what is shown: the real NumberEditor's Apply and a Button, each recorded with the render it belongs to
 * (window.__k2cRan). window.__k2cSuspend() starts the transition.
 */
function AbandonedRender() {
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const w = window as unknown as { __k2cSuspend?: () => void };
    w.__k2cSuspend = () => startTransition(() => setAsked(1));
    return () => {
      delete w.__k2cSuspend;
    };
  }, []);
  const ran = (what: string) => ((window as unknown as { __k2cRan?: string[] }).__k2cRan ??= []).push(what);
  return (
    <StrictMode>
      <div data-k2c-abandoned>
        <Suspense fallback={<Waiting />}>
          <Renders asked={asked} />
          <Button size="md" tone="gray" onPress={() => ran(`button ${asked}`)}>
            Press once
          </Button>
          <NumberEditor label="Amount" initial="10" decimal={false} autoFocus={false} read={(t) => ({ value: Number(t) })} onApply={(n) => ran(`apply ${n} ${asked}`)} onCancel={() => ran('cancel')} />
          {/* K2c review 1, M1 (review.tsx, repeat.tsx): the transition would disable this button, and would show 100
              in this stepper; abandoned, neither is seen (decision 34). */}
          <Button size="md" tone="gray" disabled={asked ? 'No longer available' : null} onPress={() => ran(`offered ${asked}`)}>
            Offered action
          </Button>
          <Stepper label="Amount held" value={asked ? 100 : 10} words={(n) => String(n)} onChange={(n) => ran(`step ${n}`)} />
          <WaitsForever asked={asked} />
        </Suspense>
      </div>
    </StrictMode>
  );
}

/**
 * K2f: a kit Menu chosen by the keys, for kit.test.mjs. Each action it runs is recorded (window.__k2fRan);
 * window.__k2fOff(true) makes it unavailable while it is open, and window.__k2fRemount() draws it again, a new
 * instance, under a held key.
 */
function MenuKeys() {
  const [off, setOff] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    const w = window as unknown as { __k2fOff?: (v: boolean) => void; __k2fRemount?: () => void };
    w.__k2fOff = setOff;
    w.__k2fRemount = () => setN((x) => x + 1);
    return () => {
      delete w.__k2fOff;
      delete w.__k2fRemount;
    };
  }, []);
  const ran = (id: string) => ((window as unknown as { __k2fRan?: string[] }).__k2fRan ??= []).push(id);
  return (
    <div data-k2f-menu>
      <Menu
        key={n}
        label="Keys for the lantern"
        actions={[
          { id: 'one', label: 'First action' },
          { id: 'two', label: 'Second action' },
          { id: 'never', label: 'Not now', disabled: 'It cannot be done here' },
        ]}
        disabled={off ? 'Unavailable for now' : null}
        onAction={ran}
      />
    </div>
  );
}

/**
 * K2e: a stepper whose every change records the adjustment it came with (window.__k2eSteps: [value, group]), for
 * kit.test.mjs: one visit's taps and holds are one group, and what ends a visit (focus leaving, another command) makes
 * the next a new one. No app stepper today sends an undo step outside the phone's visit group, so the kit reads it.
 */
function StepperVisits() {
  const [n, setN] = useState(5);
  return (
    <div data-k2e-stepper>
      <Stepper
        label="Lanterns in the row"
        value={n}
        min={0}
        max={99}
        words={(x) => `${x} lanterns`}
        onChange={(x, meta) => {
          setN(x);
          ((window as unknown as { __k2eSteps?: [number, string | null][] }).__k2eSteps ??= []).push([x, meta?.group ?? null]);
        }}
      />
      <Button size="md" tone="quiet" onPress={() => {}}>
        Somewhere else
      </Button>
    </div>
  );
}

export function SubjectKinds() {
  const [which, setWhich] = useState('a');
  return (
    <Section id="kit-subjects" title="One subject per instance" intro="Another subject is another instance: what one held ends with it (decision 31).">
      <div data-k2-subject>
        <Subject kind="demo-part" id={which}>
          <Instance />
        </Subject>
        <Button size="md" tone="gray" onPress={() => setWhich((w) => (w === 'a' ? 'b' : 'a'))}>
          Change the subject
        </Button>
      </div>
      <BandsHarness />
      <AbandonedRender />
      <MenuKeys />
      <StepperVisits />
    </Section>
  );
}
