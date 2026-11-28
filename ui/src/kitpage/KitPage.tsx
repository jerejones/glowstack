// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// /kit: every control in every state (the design's state sheets,
// d-states.png, p-states.png and p-states-2.png). Each control is the kit's
// own component; a state that is otherwise transient (pointer over it,
// pressed, keyboard focus) is drawn with the component's `demo` prop. The
// controls in the "Resting" cells are live: press them, drag them, tab to
// them. Pressed is drawn without the phone's small shrink, which shows only
// while a finger is down. The names on this page are the fictional
// installation's.
//
// Under the controls is the token and type specimen (F1b), measured from
// the rendered page.

import { CalibrateKinds } from './KitCalibrate.tsx';
import { Subject } from '../kit/subject.ts';
import { SubjectKinds } from './KitSubjects.tsx';
import { useState, type FormEvent } from 'react';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { Icon, ICON_NAMES, MARKS, TRAVELS } from '../kit/Icon.tsx';
import { Sheet, SheetFrame } from '../kit/Sheet.tsx';
import { Slider } from '../kit/Slider.tsx';
import { BrightnessStrip, type RGB } from '../kit/BrightnessStrip.tsx';
import { Card } from '../kit/Card.tsx';
import { collapseMs } from '../styles/motion.ts';
import { Switch } from '../kit/Switch.tsx';
import { Choice } from '../kit/Choice.tsx';
import { Chip, ChipRow } from '../kit/Chip.tsx';
import { Ladder } from '../kit/Ladder.tsx';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { ListRow } from '../kit/ListRow.tsx';
import { StackRow } from '../kit/StackRow.tsx';
import { HoldChip } from '../kit/HoldChip.tsx';
import { TextField } from '../kit/TextField.tsx';
import { ContextLine, Notice, Tag } from '../kit/Notes.tsx';
import { AddRow, ProgressRing, Skeleton, Tile } from '../kit/Parts.tsx';
import { Tab } from '../phone/TabBar.tsx';
import { ConfirmDialog, Menu, TaskTop, Tip } from '../kit/Overlays.tsx';
import { Length, NumberEditor, Seed, Stepper, Swatches, Token, TravelTiles, WMark, type Swatch } from '../kit/Settings.tsx';
import type { IconName } from '../kit/Icon.tsx';
import { lights as lightsWords, spokenSpeed, type Unit } from '../kit/units.ts';
import type { Demo } from '../kit/control.tsx';
import type { Setting } from '../kit/setting.ts';
import { Specimen } from '../styles/Specimen.tsx';
import { HandleKinds } from './KitHandles.tsx';
import { Heading } from '../app/Screens.tsx';
import { Fed, heard, Section, States } from './KitParts.tsx';
import { ColorKinds, BandKinds, OtherKinds, SeeThroughKinds, GeneratedSettings } from './KitSettings.tsx';
import s from './KitPage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';


function Buttons() {
  const [count, setCount] = useState(0);
  return (
    <Section id="kit-buttons" title="Buttons" intro="One warm button per screen: it makes real light. The others are gray, quiet (an outline), cool (this screen only) or amber (it needs you).">
      <States
        name="Main button"
        sub="One per screen"
        cells={[
          { state: 'rest', children: <Button tone="primary" size="md" icon="arrowup" changesLights onPress={heard(() => setCount(count + 1))}>Put on the house</Button> },
          { state: 'hover', children: <Button tone="primary" size="md" icon="arrowup" demo="hover">Put on the house</Button> },
          { state: 'pressed', children: <Button tone="primary" size="md" icon="arrowup" demo="pressed">Put on the house</Button> },
          { state: 'focus', children: <Button tone="primary" size="md" icon="arrowup" demo="focus">Put on the house</Button> },
          { state: 'disabled', children: <Button tone="primary" size="md" icon="arrowup" disabled="Nothing is being tried on">Put on the house</Button> },
          { state: 'loading', note: 'Until the house confirms', children: <Button tone="primary" size="md" busy>Putting on…</Button> },
        ]}
      />
      <States
        name="Quiet button"
        sub="A second action"
        cells={[
          { state: 'rest', children: <Button tone="quiet" size="md">Take off</Button> },
          { state: 'hover', children: <Button tone="quiet" size="md" demo="hover">Take off</Button> },
          { state: 'pressed', children: <Button tone="quiet" size="md" demo="pressed">Take off</Button> },
          { state: 'focus', children: <Button tone="quiet" size="md" demo="focus">Take off</Button> },
          { state: 'disabled', children: <Button tone="quiet" size="md" disabled="Nothing is on here">Take off</Button> },
          { state: 'loading', children: <Button tone="quiet" size="md" error="Couldn’t reach the house">Try again</Button> },
        ]}
      />
      <States
        name="Gray button"
        sub="Filled, not the main one"
        cells={[
          { state: 'rest', children: <Button icon="save">Save as a look</Button> },
          { state: 'hover', children: <Button icon="save" demo="hover">Save as a look</Button> },
          { state: 'pressed', children: <Button icon="save" demo="pressed">Save as a look</Button> },
          { state: 'focus', children: <Button icon="save" demo="focus">Save as a look</Button> },
          { state: 'disabled', children: <Button icon="save" disabled="It is already saved">Save as a look</Button> },
          { state: 'loading', children: <Button icon="save" busy>Saving…</Button> },
        ]}
      />
      <States
        name="Dimmers pill"
        sub="Opens the dimmers"
        cells={[
          { state: 'rest', children: <Button tone="pill" size="sm" icon="sun" trail="right">Dimmers · 100%</Button> },
          { state: 'hover', children: <Button tone="pill" size="sm" icon="sun" trail="right" demo="hover">Dimmers · 100%</Button> },
          { state: 'pressed', children: <Button tone="pill" size="sm" icon="sun" trail="right" demo="pressed">Dimmers · 100%</Button> },
          { state: 'focus', children: <Button tone="pill" size="sm" icon="sun" trail="right" demo="focus">Dimmers · 100%</Button> },
          { state: 'disabled', children: <Button tone="pill" size="sm" icon="sun" trail="right" disabled="Lost touch with Glowstack">Dimmers · 100%</Button> },
          { state: 'loading', note: 'At 0%: everything is dark', children: <Button tone="pill" size="sm" icon="sun" trail="right" warn>Dimmers · 0%</Button> },
        ]}
      />
      <States
        name="Cool button"
        sub="This screen only"
        cells={[
          { state: 'rest', children: <Button tone="cool" size="md" icon="eye">Show here</Button> },
          { state: 'hover', children: <Button tone="cool" size="md" icon="eye" demo="hover">Show here</Button> },
          { state: 'pressed', children: <Button tone="cool" size="md" icon="eye" demo="pressed">Show here</Button> },
          { state: 'focus', children: <Button tone="cool" size="md" icon="eye" demo="focus">Show here</Button> },
          { state: 'disabled', children: <Button tone="cool" size="md" icon="eye" disabled="Nothing is being tried on">Show here</Button> },
          { state: 'loading', children: <Button tone="cool" size="md" busy>Showing…</Button> },
          { state: 'loading', children: <Button tone="cool" size="md" error="Couldn’t start the try-on">Try again</Button> },
        ]}
      />
      <States
        name="Amber button"
        sub="It needs you"
        cells={[
          { state: 'rest', children: <Button tone="warn" size="md" icon="sun">Raise the dimmers</Button> },
          { state: 'hover', children: <Button tone="warn" size="md" icon="sun" demo="hover">Raise the dimmers</Button> },
          { state: 'pressed', children: <Button tone="warn" size="md" icon="sun" demo="pressed">Raise the dimmers</Button> },
          { state: 'focus', children: <Button tone="warn" size="md" icon="sun" demo="focus">Raise the dimmers</Button> },
          { state: 'disabled', children: <Button tone="warn" size="md" icon="sun" disabled="The dimmers are already up">Raise the dimmers</Button> },
          { state: 'loading', children: <Button tone="warn" size="md" busy>Raising…</Button> },
          { state: 'loading', children: <Button tone="warn" size="md" error="Couldn’t reach the house">Try again</Button> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Buttons that share a line</h3>
        <p className={text.m}>Each takes its width from its words, and the room left is shared, so no label touches its edge.</p>
        <ButtonRow>
          <Button tone="quiet" size="md">Skip</Button>
          <Button tone="quiet" size="md">Strip ends early</Button>
          <Button tone="quiet" size="md">Can’t see it</Button>
        </ButtonRow>
        <ButtonRow>
          <Button size="md" icon="sliders">Adjust</Button>
          <Button tone="primary" size="md" icon="arrowup" changesLights onPress={heard(() => setCount(count + 1))}>
            Put on the house
          </Button>
        </ButtonRow>
        <p className={text.m} aria-live="polite">
          {count === 0 ? 'The warm buttons on this page change nothing: press one to see it count.' : `Pressed ${count === 1 ? 'once' : `${count} times`}. Nothing was sent.`}
        </p>
      </div>
      <LongLabels />
      <Waiting />
      <HeldThenAble />
    </Section>
  );
}

/** A 60-character label, in a box narrower than its words (WR9). /kit's labels read holds it at 100% and 130% text. */
const LONG_LABEL = 'Undo: the gap from the porch corner to the north fence posts';

/**
 * LongLabels is the kit's rule for a label longer than its room, in a row like Calibrate's (one line that may not wrap,
 * its words beside their Undo): the label wraps, whole, and the button grows; or, with cut, it keeps one or two lines,
 * cut in its middle, its whole words its name and its tip. None draws outside its box.
 */
function LongLabels() {
  return (
    <div className={s.example}>
      <h3 className={s.name}>A label longer than its room</h3>
      <p className={text.m}>A button is never wider than its box. Its label wraps, whole; or it keeps one or two lines, cut in the middle, and says its whole words when pointed at.</p>
      <div className={s.longLabels} data-long-labels>
        <Button tone="quiet" size="sm" icon="undo">{LONG_LABEL}</Button>
        <Button tone="quiet" size="sm" icon="undo" cut={2}>{LONG_LABEL}</Button>
        <Button tone="quiet" size="sm" icon="undo" cut={1}>{LONG_LABEL}</Button>
      </div>
    </div>
  );
}

/**
 * HeldThenAble is a button held (disabled, its reason said) until another
 * button lets it act: a press on it while held does nothing, and the first
 * fresh press once it can act counts, once (FX2 review 3, R3-B2: a pointer
 * down on a disabled button left React Aria's press marked as pressed, and
 * the first press after it was able did nothing). A press held across the
 * moment it becomes able does nothing either.
 */
function HeldThenAble() {
  const [able, setAble] = useState(false);
  const [n, setN] = useState(0);
  return (
    <div className={s.example} data-held-then-able>
      <h3 className={s.name}>A button held until something else is done</h3>
      <p className={text.m}>Held, a press does nothing. Once it can act, its first press counts.</p>
      <ButtonRow>
        <Button size="md" disabled={able ? null : 'Something else comes first'} onPress={heard(() => setN((x) => x + 1))}>
          Count it
        </Button>
        <Button tone="quiet" size="md" onPress={() => setAble((a) => !a)}>
          {able ? 'Hold it again' : 'Let it act'}
        </Button>
      </ButtonRow>
      <p className={text.m} aria-live="polite" data-held-count={n}>
        {n === 0 ? 'Not counted yet.' : `Counted ${n === 1 ? 'once' : `${n} times`}.`}
      </p>
      <HeldKinds able={able} />
    </div>
  );
}

/**
 * HeldKinds: every other kind of kit control over React Aria's press, held with the button above and let act with it
 * (FX2 review 4, R4-N1: the guard stops an inert pointer down on any of them, not on Button alone). Each counts its own
 * presses (data-held-kind's count), so kit.test.mjs runs one schedule on each.
 */
function HeldKinds({ able }: { able: boolean }) {
  const [count, setCount] = useState<Record<string, number>>({});
  const [chosen, setChosen] = useState(false);
  const [on, setOn] = useState(false);
  const why = able ? null : 'Something else comes first';
  const counted = (k: string) => heard(() => setCount((c) => ({ ...c, [k]: (c[k] ?? 0) + 1 })));
  return (
    <div className={s.line}>
      <span data-held-kind="icon" data-count={count.icon ?? 0}>
        <IconButton icon="plus" label="Tally by its icon" disabled={why} onPress={counted('icon')} />
      </span>
      <span data-held-kind="chip" data-count={count.chip ?? 0}>
        <ChipRow label="Tally by a chip" reason={why}>
          <Chip chosen={chosen} disabled={why} onChange={(c) => { setChosen(c); counted('chip')(); }}>
            Count by a chip
          </Chip>
        </ChipRow>
      </span>
      <span data-held-kind="switch" data-count={count.switch ?? 0}>
        <Switch label="Tally by a switch" on={on} disabled={why} onChange={(v) => { setOn(v); counted('switch')(); }} />
      </span>
    </div>
  );
}

/**
 * Waiting is a form whose submit button waits while what it sent is
 * answered (`busy`): a press begun while it waits, or held when it starts
 * to wait, never sends the form (F6 review 6, M12; gestures.test.ts holds
 * the rule).
 */
function Waiting() {
  const [sent, setSent] = useState(0);
  return (
    <div className={s.example}>
      <h3 className={s.name}>A button that sends its form</h3>
      <p className={text.m}>While it waits for an answer it takes no press; one begun then does nothing when it is over.</p>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          heard(() => setSent((n) => n + 1))();
        }}
      >
        <Button size="md" icon="save" submit>
          Send
        </Button>
      </form>
      <p className={text.m} aria-live="polite">
        {sent === 0 ? 'Nothing sent yet.' : `Sent ${sent === 1 ? 'once' : `${sent} times`}.`}
      </p>
    </div>
  );
}

/**
 * AtLimit is a stepper that starts at a limit, its minus (or plus)
 * disabled with the reason, and steps: the walks press the disabled bound,
 * step away with the other, and hold that the first press never acts.
 */
function AtLimit({ start, ...props }: { start: number; label: string; words: (n: number) => string; max?: number; minReason?: string; maxReason?: string }) {
  const [n, setN] = useState(start);
  return <Stepper value={n} onChange={heard(setN)} {...props} />;
}

function IconButtons() {
  const [star, setStar] = useState(true);
  return (
    <Section id="kit-icon-buttons" title="Icon buttons" intro="A 44 px circle with only an icon. It carries a spoken name.">
      <States
        name="Icon button"
        sub="Close, more, a favorite"
        cells={[
          { state: 'rest', children: <span className={s.line}><IconButton icon="down" label="Close" filled /><IconButton icon="more" label="More for this look" filled /><IconButton icon="star" label="Favorite" on={star} onPress={heard(() => setStar(!star))} /></span> },
          { state: 'hover', children: <IconButton icon="down" label="Close" filled demo="hover" /> },
          { state: 'pressed', children: <IconButton icon="down" label="Close" filled demo="pressed" /> },
          { state: 'focus', children: <IconButton icon="x" label="Leave" filled demo="focus" /> },
          { state: 'disabled', children: <IconButton icon="undo" label="Undo" filled disabled="Nothing to undo" /> },
          { state: 'loading', note: 'Something needs you', children: <IconButton icon="wrench" label="Workshop" dot /> },
        ]}
      />
    </Section>
  );
}


// Sample colors: the fictional site's "ember" palette, and a cool one.
const EMBER: readonly RGB[] = [
  [255, 32, 0],
  [255, 128, 0],
  [255, 208, 96],
];
const LAGOON: readonly RGB[] = [
  [0, 96, 128],
  [0, 192, 160],
  [160, 255, 224],
];

/** A look's card as Tonight draws it, around the brightness strip. */
function LookCard({ value, setting, demo, disabled }: { value: number; setting?: Setting<number>; demo?: Demo; disabled?: string }) {
  return (
    <Card compact className={s.lookCard}>
      <p className={s.cardTop}>
        <span className={s.cardName}>Hearth glow</span> <span className={s.cardOn}>on Porch</span>
      </p>
      <BrightnessStrip label="Brightness of Hearth glow" value={value} colors={EMBER} noSun demo={demo} disabled={disabled} changesLights setting={setting} />
    </Card>
  );
}

function Sliders() {
  const [card, setCard] = useState(80);
  const [big, setBig] = useState(80);
  const [dimmer, setDimmer] = useState(70);
  const [fade, setFade] = useState(2);
  const [speed, setSpeed] = useState(0.6);
  const [sparkles, setSparkles] = useState(6);
  const [ended, setEnded] = useState<string | null>(null);
  const toward = (v: number) => (v === 0 ? 'Stopped' : `${Math.abs(v).toFixed(1)} m/s, toward the ${v < 0 ? 'gate' : 'shed'}`);
  return (
    <Section id="kit-sliders" title="Sliders and the brightness strip" intro="Native range inputs: the arrows step, Page Up and Down take bigger steps, Home and End go to the ends. A sideways drag or a tap on the row moves the thumb; a finger moving up or down scrolls the page instead. Keyboard focus rings the whole slider, track and thumb together, 3 px out.">
      <States
        name="Brightness strip"
        sub="A look card"
        cells={[
          { state: 'rest', children: <Fed value={card} set={setCard}>{(f) => <LookCard value={f.value} setting={f} />}</Fed> },
          { state: 'hover', children: <LookCard value={80} demo="hover" /> },
          { state: 'pressed', note: 'Dragging: the number follows', children: <LookCard value={64} demo="pressed" /> },
          { state: 'focus', children: <LookCard value={80} demo="focus" /> },
          { state: 'disabled', children: <LookCard value={80} disabled="Lost touch with Glowstack" /> },
          { state: 'loading', note: 'Loading', children: <Card compact className={s.lookCard}><Skeleton shape="line" width={130} /><Skeleton shape="strip" width={170} /></Card> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>The large strip, and a dimmer’s</h3>
        <p className={text.m}>Adjust’s strip is 44 px tall with the number large. A dimmer has no look behind it, so its strip is warm white. The bolt says the power supply is holding the lights back.</p>
        <Fed value={big} set={setBig} end={(v) => setEnded(`Let go at ${v}%.`)} cancel={() => setEnded('Abandoned: nothing set.')}>
          {(f) => <BrightnessStrip label="Brightness of Plum dusk" heading="Brightness" size="big" value={f.value} colors={LAGOON} limited={f.value > 66} changesLights setting={f} />}
        </Fed>
        <Fed value={dimmer} set={setDimmer}>
          {(f) => <BrightnessStrip label="The whole house dimmer" value={f.value} changesLights setting={f} />}
        </Fed>
        <p className={text.m} aria-live="polite">
          {ended ?? 'Each strip reports every movement as it is dragged, and once more when it is let go.'}
        </p>
      </div>
      <States
        name="Slider"
        sub="Fraction, number, duration"
        cells={[
          { state: 'rest', children: <Fed value={fade} set={setFade}>{(f) => <Slider label="Fades in over" valueText={`${f.value} ${f.value === 1 ? 'second' : 'seconds'}`} value={f.value} min={0} max={10} step={0.5} changesLights setting={f} />}</Fed> },
          { state: 'hover', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} demo="hover" /> },
          { state: 'pressed', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} demo="pressed" /> },
          { state: 'focus', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} demo="focus" /> },
          { state: 'disabled', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} disabled="Last known · 3 min old" /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Speed, and rate</h3>
        <p className={text.m}>Speed has a zero mark in the middle and is filled from zero to the thumb; its ends are real directions. A rate puts its unit in the value.</p>
        <Fed value={speed} set={setSpeed}>
          {(f) => <Slider label="Speed" valueText={toward(f.value)} spoken={spokenSpeed(f.value, ['toward the gate', 'toward the shed'])} value={f.value} min={-2} max={2} step={0.1} signed ends={['Toward the gate', 'Stopped', 'Toward the shed']} changesLights setting={f} />}
        </Fed>
        <Fed value={sparkles} set={setSparkles}>
          {(f) => <Slider label="Sparkles" valueText={`${f.value} per meter, each second`} value={f.value} min={1} max={20} changesLights setting={f} />}
        </Fed>
      </div>
    </Section>
  );
}


const FOR = [
  { id: '10m', label: '10 min' },
  { id: '1h', label: '1 hour' },
] as const;
const QUICK = [
  { id: '10m', label: '10 minutes' },
  { id: '1h', label: '1 hour' },
  { id: 'off', label: 'Until I take it off' },
] as const;
const RUNGS = [
  { id: 'gate', label: 'Cart gate' },
  { id: 'west-fence', label: 'West fence' },
  { id: 'yard', label: 'Yard' },
  { id: 'everything', label: 'Everything' },
];
const SEE = [
  { id: 'off', name: 'Off', says: 'Covers what is underneath' },
  { id: 'mix', name: 'Mixes with it', says: 'Both show, by the amount you set' },
  { id: 'add', name: 'Adds its light', says: 'The two add up: brightest where both are lit' },
  { id: 'max', name: 'Keeps the brighter', says: 'Each light shows whichever is brighter' },
  { id: 'tint', name: 'Tints it', says: 'Colors what is underneath' },
];
const FILTERS = ['Favorites', 'Calm', 'Warm', 'Moving', 'Sparkle', 'Holiday', 'Shows', 'Cool', 'Bright'];

function Choices() {
  const [bounce, setBounce] = useState(false);
  const [white, setWhite] = useState(true);
  const [span, setSpan] = useState<'10m' | '1h'>('10m');
  const [quick, setQuick] = useState<'10m' | '1h' | 'off'>('10m');
  const [rung, setRung] = useState('west-fence');
  const [see, setSee] = useState('mix');
  const [chips, setChips] = useState<Set<string>>(new Set(['Favorites']));
  const flip = (c: string) => setChips((cur) => {
    const next = new Set(cur);
    if (next.has(c)) next.delete(c);
    else next.add(c);
    return next;
  });
  const sw = (on: boolean, extra: { demo?: Demo; disabled?: string }) => <Switch label="Bounces at the ends" on={on} {...extra} />;
  return (
    <Section id="kit-choices" title="Switches and choices" intro="Chosen is a fill with a check. Focus is the warm ring around it, and both can show at once. Where I am (the current tab, a selected row) is neither.">
      <States
        name="Switch"
        sub="On or off"
        cells={[
          { state: 'rest', children: <Switch label="Bounces at the ends" on={bounce} changesLights onChange={heard(setBounce)} /> },
          { state: 'rest', children: <Switch label="White LED" on={white} changesLights onChange={heard(setWhite)} /> },
          { state: 'hover', children: sw(false, { demo: 'hover' }) },
          { state: 'pressed', children: sw(true, { demo: 'pressed' }) },
          { state: 'focus', children: sw(true, { demo: 'focus' }) },
          { state: 'disabled', children: sw(false, { disabled: 'This pattern does not bounce' }) },
          { state: 'disabled', children: sw(true, { disabled: 'Lost touch with Glowstack' }) },
        ]}
      />
      <States
        name="Choice of a few"
        sub="Chosen has a check"
        cells={[
          { state: 'rest', children: <Choice label="Stays on for" options={FOR} value={span} changesLights onChange={heard(setSpan)} /> },
          { state: 'hover', children: <Choice label="Stays on for" options={FOR} value="10m" demo="hover" /> },
          { state: 'pressed', children: <Choice label="Stays on for" options={FOR} value="10m" demo="pressed" /> },
          { state: 'focus', note: 'Chosen and focused at once', children: <Choice label="Stays on for" options={FOR} value="10m" demo="focus" /> },
          { state: 'disabled', children: <Choice label="Stays on for" options={FOR} value="10m" disabled="Not for a show" /> },
          { state: 'loading', note: 'Loading', children: <Skeleton shape="choice" /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Unequal segments</h3>
        <p className={text.m}>Each segment takes its width from its words and keeps a slot for the check, so nothing moves when the choice does.</p>
        <Choice label="Quick light, for" options={QUICK} value={quick} changesLights onChange={heard(setQuick)} />
      </div>
      <States
        name="Filter chip"
        sub="Chosen has a check"
        cells={[
          { state: 'rest', children: <span className={s.line}><Chip chosen={chips.has('Favorites')} onChange={heard(() => flip('Favorites'))}>Favorites</Chip><Chip chosen={chips.has('Calm')} onChange={heard(() => flip('Calm'))}>Calm</Chip></span> },
          { state: 'hover', children: <span className={s.line}><Chip chosen demo="hover">Favorites</Chip><Chip chosen={false} demo="hover">Calm</Chip></span> },
          { state: 'pressed', children: <span className={s.line}><Chip chosen demo="pressed">Favorites</Chip><Chip chosen={false} demo="pressed">Calm</Chip></span> },
          { state: 'focus', note: 'Chosen, beside focused', children: <span className={s.line}><Chip chosen>Favorites</Chip><Chip chosen={false} demo="focus">Calm</Chip></span> },
          { state: 'disabled', children: <ChipRow label="Filters, none to choose" reason="No looks in that group"><Chip chosen disabled="No looks in that group">Favorites</Chip><Chip chosen={false} disabled="No looks in that group">Calm</Chip></ChipRow> },
          { state: 'loading', note: 'Loading', children: <span className={s.line}><Skeleton shape="chip" width={84} /><Skeleton shape="chip" width={60} /></span> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>A row of chips that scrolls</h3>
        <p className={text.m}>Where there is more, the row fades and the last chip is cut; at a desk an arrow scrolls it.</p>
        <ChipRow label="Filters">
          {FILTERS.map((c) => (
            <Chip key={c} chosen={chips.has(c)} onChange={heard(() => flip(c))}>
              {c}
            </Chip>
          ))}
        </ChipRow>
        <ChipRow label="Filters, while reconnecting" reason="Lost touch with Glowstack">
          {FILTERS.slice(0, 4).map((c) => (
            <Chip key={c} chosen={c === 'Favorites'} disabled="Lost touch with Glowstack">
              {c}
            </Chip>
          ))}
        </ChipRow>
      </div>
      <div className={s.example}>
        <h3 className={s.name}>The place ladder</h3>
        <p className={text.m}>A strip’s places, smallest first; tapping again widens the choice.</p>
        <Ladder label="Where" rungs={RUNGS} value={rung} onChange={heard(setRung)} />
      </div>
      <States
        name="Ladder"
        sub="One rung chosen"
        cells={[
          { state: 'hover', children: <Ladder label="Where, pointer over" rungs={RUNGS.slice(0, 2)} value="gate" demo="hover" /> },
          { state: 'pressed', children: <Ladder label="Where, pressed" rungs={RUNGS.slice(0, 2)} value="gate" demo="pressed" /> },
          { state: 'focus', note: 'Chosen and focused at once', children: <Ladder label="Where, focused" rungs={RUNGS.slice(0, 2)} value="gate" demo="focus" /> },
          { state: 'disabled', children: <Ladder label="Where, disabled" rungs={RUNGS.slice(0, 2)} value="gate" disabled="Lost touch with Glowstack" /> },
          { state: 'loading', note: 'Loading', children: <Skeleton shape="choice" /> },
        ]}
      />
      <States
        name="A row you choose"
        sub="One of several, as a list"
        cells={[
          { state: 'rest', children: <ChoiceList label="See-through" rows={SEE} value={see} changesLights onChange={heard(setSee)} /> },
          { state: 'hover', children: <ChoiceList label="See-through, pointer over" rows={SEE.slice(0, 2)} value="mix" demo={{ id: 'off', state: 'hover' }} /> },
          { state: 'pressed', children: <ChoiceList label="See-through, pressed" rows={SEE.slice(0, 2)} value="mix" demo={{ id: 'off', state: 'pressed' }} /> },
          { state: 'focus', note: 'Focus beside chosen, and both at once', children: <ChoiceList label="See-through, focused" rows={SEE.slice(0, 3)} value="mix" demo={{ id: 'off', state: 'focus' }} /> },
          { state: 'focus', children: <ChoiceList label="See-through, chosen and focused" rows={SEE.slice(0, 2)} value="mix" demo={{ id: 'mix', state: 'focus' }} /> },
          { state: 'disabled', children: <ChoiceList label="See-through, disabled" rows={SEE.slice(0, 2)} value="mix" disabled="Lost touch with Glowstack" /> },
          { state: 'loading', note: 'Loading. A choice has no error of its own: a command it sends that fails shows the red line where it was sent.', children: <span className={s.stack}><Skeleton shape="line" width={140} /><Skeleton shape="line" width={200} /><Skeleton shape="line" width={120} /></span> },
        ]}
      />
    </Section>
  );
}


const HEARTH: readonly RGB[] = [
  [255, 182, 46],
  [255, 122, 24],
  [255, 182, 46],
];

function Rows() {
  const [search, setSearch] = useState('');
  const [seed, setSeed] = useState('4271');
  const [bands, setBands] = useState(5);
  const harvest = () => <Ribbon colors={HEARTH} />; // a disabled row takes the picture treatment itself (ListRow)
  const seedError = /^\d{1,5}$/.test(seed) && Number(seed) <= 65535 ? null : 'Use a number up to 65535';
  return (
    <Section id="kit-rows" title="Rows, fields, tabs and tiles">
      <States
        name="Row in a list"
        sub="Looks, tools"
        cells={[
          { state: 'rest', children: <ListRow name="Hearth glow" sub="Drifts along the eaves" picture={harvest()} arrow={false} onPress={heard(() => {})} /> },
          { state: 'hover', children: <ListRow name="Hearth glow" sub="Drifts along the eaves" picture={harvest()} arrow={false} demo="hover" /> },
          { state: 'pressed', children: <ListRow name="Hearth glow" sub="Drifts along the eaves" picture={harvest()} arrow={false} demo="pressed" /> },
          { state: 'focus', children: <ListRow name="Hearth glow" sub="Drifts along the eaves" picture={harvest()} arrow={false} demo="focus" /> },
          { state: 'disabled', children: <ListRow name="Hearth glow" sub="Drifts along the eaves" picture={harvest()} arrow={false} disabled="Needs a strip that is wired" /> },
          { state: 'loading', note: 'Loading', children: <span className={s.line}><Skeleton shape="row" /><span className={s.stack}><Skeleton shape="line" width={80} /><Skeleton shape="line" width={110} /></span></span> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Where I am, and a row that opens a setting</h3>
        <p className={text.m}>The selected row is a firmer surface with a hairline: no check, and never the warm ring.</p>
        <ListRow name="Lighthouse sweep" sub="Selected" picture={<Ribbon colors={LAGOON} />} current arrow={false} onPress={heard(() => {})} />
        <ListRow name="Stays on" value="Until I take it off" picture={<Icon name="clock" />} onPress={heard(() => {})} />
        <ListRow name="See-through" sub="Plum dusk shows through it" value="On" picture={<Icon name="layers" />} onPress={heard(() => {})} />
      </div>
      <States
        name="Row in the stack"
        sub="Desk: choosing it opens its settings"
        cells={[
          { state: 'rest', children: <StackRow name="Plum dusk" percent={80} place="Shed, Porch rail" label="Plum dusk, 80%, on Shed, Porch rail" onPress={heard(() => {})} /> },
          { state: 'hover', children: <StackRow name="Plum dusk" percent={80} place="Shed, Porch rail" label="Plum dusk, 80%, on Shed, Porch rail" demo="hover" /> },
          { state: 'pressed', children: <StackRow name="Plum dusk" percent={80} place="Shed, Porch rail" label="Plum dusk, 80%, on Shed, Porch rail" demo="pressed" /> },
          { state: 'focus', note: 'Chosen, and the keyboard on it', children: <StackRow name="Plum dusk" percent={80} place="Shed, Porch rail" label="Plum dusk, 80%, on Shed, Porch rail" chosen demo="focus" /> },
          { state: 'disabled', children: <StackRow name="Plum dusk" percent={80} place="Shed, Porch rail" label="Plum dusk, 80%, on Shed, Porch rail" disabled="Wait for the house to answer." /> },
          { state: 'loading', note: 'An edit waiting, see-through, a long name', children: <StackRow name="Lanterns drifting past the far cart gate" percent={40} place="Fence, except All gates" sheer editing label="Lanterns drifting past the far cart gate, 40%, on Fence, except All gates, see-through" onPress={heard(() => {})} /> },
        ]}
      />
      <States
        name="Hold to see what's on now"
        sub="Desk, on the house while trying on"
        cells={[
          // Holding changes no value and no light: it shows the house's own frames while held, so nothing is heard.
          { state: 'rest', note: 'Space does it from here', children: <HoldChip cap onHold={() => {}} /> },
          { state: 'hover', children: <HoldChip demo="hover" /> },
          { state: 'pressed', children: <HoldChip demo="pressed" /> },
          { state: 'focus', note: 'On the chip, Space presses it', children: <HoldChip demo="focus" onHold={() => {}} /> },
          { state: 'disabled', children: <HoldChip disabled="Nothing is being tried on" /> },
        ]}
      />
      <States
        name="Text field"
        sub="Search, a number"
        cells={[
          { state: 'rest', children: <TextField label="Search looks" placeholder="Search looks" icon="search" value={search} onChange={heard(setSearch)} /> },
          { state: 'hover', children: <TextField label="Search looks" placeholder="Search looks" icon="search" value="" demo="hover" /> },
          { state: 'pressed', note: 'Typing', children: <TextField label="Search looks, typing" icon="search" value="porch whi" /> },
          { state: 'focus', children: <TextField label="Search looks, focused" placeholder="Search looks" icon="search" value="" demo="focus" /> },
          { state: 'disabled', children: <TextField label="Search looks, disabled" placeholder="Search looks" icon="search" value="" disabled="Lost touch with Glowstack" /> },
          { state: 'loading', children: <TextField label="Search looks, no match" icon="search" value="porch purple" error="No look called “purple”" /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>A setting’s field</h3>
        <TextField label="Seed" showLabel numeric value={seed} onChange={heard(setSeed)} error={seedError} />
        <TextField label="Seed, for a pattern with none" value="4271" numeric disabled="This pattern has no seed" />
      </div>
      <States
        name="Tab"
        sub="Phone, bottom bar"
        cells={[
          { state: 'rest', note: 'Here, and elsewhere', children: <span className={s.tabs}><Tab to="" label="Tonight" icon="home" current /><Tab to="looks" label="Looks" icon="looks" current={false} /></span> },
          { state: 'hover', children: <Tab to="looks" label="Looks" icon="looks" current={false} demo="hover" /> },
          { state: 'pressed', children: <Tab to="looks" label="Looks" icon="looks" current={false} demo="pressed" /> },
          { state: 'focus', children: <Tab to="" label="Tonight" icon="home" current demo="focus" /> },
          { state: 'disabled', children: <p className={text.m}>Tabs are never disabled: moving between pages changes no lights.</p> },
          { state: 'loading', note: 'Something needs you', children: <Tab to="workshop" label="Workshop" icon="wrench" current={false} dot /> },
        ]}
      />
      <States
        name="Tile"
        sub="Health numbers"
        cells={[
          { state: 'rest', children: <Tile name="Controllers" value="2" of="of 6 lighting" onPress={heard(() => {})} /> },
          { state: 'hover', children: <Tile name="Controllers" value="2" of="of 6 lighting" demo="hover" /> },
          { state: 'pressed', children: <Tile name="Controllers" value="2" of="of 6 lighting" demo="pressed" /> },
          { state: 'focus', children: <Tile name="Controllers" value="2" of="of 6 lighting" demo="focus" /> },
          { state: 'disabled', children: <Tile name="Controllers" value="2" of="of 6 lighting" stale="Last known · 3 min old" /> },
          { state: 'loading', children: <Tile name="Controllers" value={null} of="" error="Can’t reach Glowstack" /> },
        ]}
      />
      <States
        name="Add one more"
        sub="A dashed row"
        cells={[
          { state: 'rest', children: <AddRow disabled={bands >= 12 ? '12 bands is the most' : null} onPress={heard(() => setBands(bands + 1))}>Add a band ({bands} now)</AddRow> },
          { state: 'hover', children: <AddRow demo="hover">Add a band</AddRow> },
          { state: 'focus', children: <AddRow demo="focus">Add a band</AddRow> },
          { state: 'disabled', children: <AddRow disabled="12 bands is the most">Add a band</AddRow> },
        ]}
      />
    </Section>
  );
}

function Notes() {
  return (
    <Section id="kit-notes" title="Tags, context lines and notices" intro="None of these is a control. A tag sits on its own line under a name; a context line says once, at the top, where a screen’s changes go.">
      <div className={s.line}>
        <Tag>Changed here</Tag>
        <Tag tone="real">On the house</Tag>
        <Tag tone="cool">Trying on</Tag>
        <Tag tone="warn">Needs you</Tag>
      </div>
      <div className={s.stackWide}>
        <ContextLine />
        <ContextLine cool />
      </div>
      <div className={s.stackWide}>
        <Notice tone="warn">
          You asked for <b>80%</b>. The house shows <b>66%</b>: the power supply is at its limit.
        </Notice>
        <Notice tone="bad" action={<Button tone="quiet" size="sm">Try again</Button>}>
          <b>We couldn’t confirm it went on.</b> Checking…
        </Notice>
        <Notice tone="bad" icon="retry">
          <b>Reconnecting to Glowstack…</b> This is how the house looked at 9:41 pm. Nothing can be changed from this phone until it is back.
        </Notice>
        <Notice tone="cool">Practice mode: the real lights are not connected</Notice>
      </div>
      <div className={s.line}>
        <ProgressRing share={7 / 19} />
        <span className={text.b}>7 of 19 measured</span>
      </div>
    </Section>
  );
}


function Overlays() {
  const [did, setDid] = useState<string | null>(null);
  // Every action the menu ran, in order, for kit.test.mjs (K2f: once per key, never on the key and its click).
  const [ran, setRan] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  return (
    <Section id="kit-overlays" title="Menus, tips, asking first, a task screen’s top" intro="A menu says what it is on, then its actions; an action that cannot be done says why on its second line. A tip is shown on pointer-over and on keyboard focus, and is never the only place a thing is said.">
      <div className={s.line}>
        <Menu
          label="More for Hearth glow"
          title="Hearth glow, on Porch"
          mark={<Icon name="sun" size={18} />}
          actions={[
            { id: 'save', label: 'Save as a look', icon: 'save' },
            { id: 'top', label: 'Move to the top', icon: 'layers', says: 'It goes on top of everything' },
            { id: 'off', label: 'Take off', icon: 'x', disabled: 'Nothing is on here' },
          ]}
          onAction={heard((id) => {
            setDid(id === 'save' ? 'Chose “Save as a look”.' : 'Chose “Move to the top”.');
            setRan((r) => [...r, id]);
          })}
        />
        <Tip tip="Lanterns drifting past the far cart gate">
          <Button tone="quiet" size="sm">
            Lanterns drifting…
          </Button>
        </Tip>
        <Button opens="dialog" tone="quiet" size="md" onPress={heard(() => setAsking(true))}>
          Restore original
        </Button>
      </div>
      <p className={text.m} aria-live="polite" data-menu-ran={ran.join(' ')}>
        {did ?? 'Open the menu with the button, or Enter on it; the arrows move and Escape closes it.'}
      </p>
      <ConfirmDialog
        open={asking}
        title="Restore the original?"
        confirm="Restore original"
        onCancel={() => setAsking(false)}
        onConfirm={heard(() => {
          setAsking(false);
          setDid('Restored. Undo takes it back.');
        })}
      >
        Hearth glow goes back to how the config file has it. The version changed here is kept, so Undo takes it back.
      </ConfirmDialog>
      <div className={s.taskDemo}>
        <TaskTop title="Plum dusk" sub="on Porch, Tower" onClose={() => setDid('Left the task.')} end={<Button tone="quiet" size="sm" icon="undo">Undo</Button>} />
      </div>
    </Section>
  );
}


const SWATCHES: readonly Swatch[] = [
  { id: 'red', name: 'Red', rgb: [255, 59, 48] },
  { id: 'orange', name: 'Orange', rgb: [255, 128, 26] },
  { id: 'yellow', name: 'Yellow', rgb: [255, 214, 79] },
  { id: 'green', name: 'Green', rgb: [61, 220, 132] },
  { id: 'blue', name: 'Blue', rgb: [25, 168, 255] },
  { id: 'warm', name: 'Warm white', rgb: [255, 217, 168], white: true },
];

function Kinds() {
  const [travel, setTravel] = useState<IconName>('travel-roofline');
  const [color, setColor] = useState<string | null>('red');
  const [band, setBand] = useState(18);
  const [seed, setSeed] = useState(4271);
  const [span, setSpan] = useState(3);
  const [unit, setUnit] = useState<Unit>('m');
  const [note, setNote] = useState<string | null>(null);
  const name = SWATCHES.find((x) => x.id === color);
  return (
    <Section id="kit-kinds" title="The kinds of setting" intro="Each kind of setting has one control, used wherever that kind appears. Color, bands, the dial, the other kinds and See-through follow in their own sections.">
      <div className={s.example}>
        <h3 className={s.name}>Travels</h3>
        <TravelTiles value={travel} changesLights onChange={heard(setTravel)} />
      </div>
      <States
        name="Travel tiles"
        sub="The chosen one, in each state"
        wide
        cells={[
          { state: 'hover', children: <TravelTiles value="travel-sweep" demo="hover" /> },
          { state: 'pressed', children: <TravelTiles value="travel-sweep" demo="pressed" /> },
          { state: 'focus', children: <TravelTiles value="travel-sweep" demo="focus" /> },
          { state: 'disabled', children: <TravelTiles value="travel-sweep" disabled="This pattern does not travel" /> },
          { state: 'disabled', note: 'A house with no travel of two kinds: those tiles say so', children: <TravelTiles value="travel-sweep" missing={['travel-around', 'travel-route']} changesLights onChange={heard(() => undefined)} /> },
          { state: 'loading', note: 'Loading', children: <Skeleton shape="tile" /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Color</h3>
        <p className={cx(text.b, s.colorName)}>
          {name ? name.name : 'A color of your own'} {name?.white && <WMark />}
        </p>
        <Swatches swatches={SWATCHES} value={color} changesLights onChange={heard(setColor)} onMore={heard(() => setNote('The wheel opens here (P7a).'))} />
      </div>
      <States
        name="Swatches"
        sub="The chosen one, in each state"
        cells={[
          { state: 'hover', children: <Swatches swatches={SWATCHES.slice(0, 3)} value="yellow" demo="hover" /> },
          { state: 'pressed', children: <Swatches swatches={SWATCHES.slice(0, 3)} value="yellow" demo="pressed" /> },
          { state: 'focus', children: <Swatches swatches={SWATCHES.slice(0, 3)} value="yellow" demo="focus" /> },
          { state: 'disabled', children: <Swatches swatches={SWATCHES.slice(0, 3)} value="red" disabled="Lost touch with Glowstack" onMore={heard(() => {})} /> },
          { state: 'loading', note: 'Loading', children: <span className={s.line}><Skeleton shape="chip" width={44} /><Skeleton shape="chip" width={44} /><Skeleton shape="chip" width={44} /></span> },
        ]}
      />
      <div className={s.example}>
        <p className={cx(text.m, s.wLine)}>
          <WMark /> This color uses the white LED. On the house it is warmer and softer than a screen can show.
        </p>
        {note && <p className={text.m}>{note}</p>}
      </div>
      <div className={s.example}>
        <h3 className={s.name}>Stepper and seed</h3>
        <Stepper label="Band width" value={band} words={lightsWords} minReason="A band is at least 1 light" changesLights onChange={heard(setBand)} />
        <Seed value={seed} changesLights onChange={heard(setSeed)} />
      </div>
      <States
        name="Stepper"
        sub="The number types it"
        wide
        cells={[
          { state: 'hover', note: 'Over one more', children: <Stepper label="Band width, pointer over" value={9} words={lightsWords} demo="hover" /> },
          { state: 'pressed', note: 'One more, held: it repeats', children: <Stepper label="Band width, pressed" value={9} words={lightsWords} demo="pressed" /> },
          { state: 'focus', note: 'On the number, which types it', children: <Stepper label="Band width, focused" value={9} words={lightsWords} demo="focus" /> },
          { state: 'disabled', children: <AtLimit start={1} label="Band width, at its least" words={lightsWords} minReason="A band is at least 1 light" /> },
          { state: 'disabled', children: <AtLimit start={12} max={12} label="Bands, at the most" words={(n) => `${n} ${n === 1 ? 'band' : 'bands'}`} maxReason="12 bands is the most" /> },
          { state: 'disabled', children: <Stepper label="Band width, while reconnecting" value={6} words={lightsWords} disabled="Lost touch with Glowstack" /> },
          { state: 'loading', note: 'Typing it, with an error. A stepper has no loading form of its own: it is drawn once its number is known, and its screen shows the loading shape until then.', children: <NumberEditor label="Band width, typed" initial="0" decimal={false} autoFocus={false} read={() => ({ error: 'A band is at least 1 light' })} onApply={heard(() => {})} onCancel={() => {}} /> },
          { state: 'disabled', note: 'Typing it when the link is lost: Apply waits, and nothing is applied later', children: <NumberEditor label="Band width, typed while reconnecting" initial="24" decimal={false} autoFocus={false} disabled="Lost touch with Glowstack" read={(t) => ({ value: Number(t) })} onApply={heard(() => {})} onCancel={() => {}} /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Length, in three units</h3>
        <Fed value={span} set={setSpan}>
          {(f) => <Length label="Palette repeats every" meters={f.value} min={0.5} max={20} perMeter={60} unit={unit} onUnit={heard(setUnit)} changesLights setting={f} />}
        </Fed>
      </div>
      <States
        name="Length"
        sub="A slider and three units"
        wide
        cells={[
          { state: 'hover', note: 'Over the slider', children: <Length label="Tail, pointer over" meters={3} min={0.5} max={20} perMeter={60} unit="ft" demo="hover" /> },
          { state: 'pressed', note: 'Dragging the slider', children: <Length label="Tail, pressed" meters={3} min={0.5} max={20} perMeter={60} unit="ft" demo="pressed" /> },
          { state: 'focus', note: 'On the slider', children: <Length label="Tail, focused" meters={3} min={0.5} max={20} perMeter={60} unit="ft" demo="focus" /> },
          { state: 'disabled', children: <Length label="Tail" meters={3} min={0.5} max={20} perMeter={60} unit="ft" disabled="This pattern has no tail" /> },
          { state: 'loading', note: 'Typing it, out of range. Like the stepper, a length has no loading form of its own.', children: <NumberEditor label="Tail, in feet" initial="90" decimal autoFocus={false} read={() => ({ error: 'Between 1 ft 8 in and 66 ft' })} onApply={heard(() => {})} onCancel={() => {}} /> },
        ]}
      />
      <States
        name="A word of the sentence"
        sub="Try on: Put … on …"
        cells={[
          { state: 'rest', children: <Token picture={<Ribbon colors={LAGOON} width={30} height={30} round />}>Plum dusk</Token> },
          { state: 'hover', children: <Token demo="hover">Porch</Token> },
          { state: 'pressed', children: <Token demo="pressed">Porch</Token> },
          { state: 'focus', children: <Token demo="focus">Porch</Token> },
          { state: 'disabled', children: <Token disabled="Putting on…">Porch</Token> },
        ]}
      />
    </Section>
  );
}

function Icons() {
  return (
    <Section id="kit-icons" title="Icons and travel pictograms" intro="One family: a 24 px grid, a 1.75 px stroke, round ends. Each of the six ways a pattern travels has its own pictogram, and each meaning its own mark: a light that is out, a gap between strips, no controller yet.">
      <ul className={s.travels}>
        {TRAVELS.map((t) => (
          <li key={t.icon} className={s.travel}>
            <Icon name={t.icon} />
            <span className={text.m}>{t.word}</span>
          </li>
        ))}
      </ul>
      {/* WR24: one meaning, one mark. /kit's computed read holds that these three are drawn differently. */}
      <ul className={s.travels} data-marks>
        {Object.entries(MARKS).map(([meaning, m]) => (
          <li key={meaning} className={s.travel} data-mark={meaning}>
            <Icon name={m.icon} />
            <span className={text.m}>{m.word}</span>
          </li>
        ))}
      </ul>
      <ul className={s.icons} data-icons>
        {ICON_NAMES.filter((n) => !n.startsWith('travel-')).map((n) => (
          <li key={n} className={s.iconCell}>
            <Icon name={n} />
            <span className={text.m}>{n}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Sheets() {
  const [open, setOpen] = useState(false);
  const [speed, setSpeed] = useState(1.9);
  const [level, setLevel] = useState(80);
  const [moved, setMoved] = useState(0);
  const [letGo, setLetGo] = useState(0);
  const [bounce, setBounce] = useState(false);
  const [quick, setQuick] = useState<'10m' | '1h' | 'off'>('10m');
  const [band, setBand] = useState(12);
  return (
    <Section id="kit-sheets" title="The sheet" intro="One sheet: it slides up over the screen it opened from and closes with its down arrow, Back, Escape, or a tap above it. The one here scrolls, with sliders in it: a finger scrolling it moves none of them.">
      <div className={s.sheetDemo}>
        <SheetFrame title="Dimmers" icon="dimmer">
          <p className={cx(text.m, s.sheetBody)}>These turn whole parts of the house up and down, on top of each look’s own brightness.</p>
        </SheetFrame>
      </div>
      {/* A title long enough to wrap at a phone's width: its mark stays on the title's first line (PT22). */}
      <div className={s.sheetDemo} data-kit-long-sheet>
        <SheetFrame title="Every dimmer in the house, the whole house’s first" icon="dimmer">
          <p className={cx(text.m, s.sheetBody)}>A sheet whose title takes two lines keeps its mark before the first.</p>
        </SheetFrame>
      </div>
      <Button opens="dialog" tone="quiet" size="md" icon="up" onPress={heard(() => setOpen(true))}>
        Open a sheet
      </Button>
      {open && (
        <Sheet title="A sheet" onClose={() => setOpen(false)}>
          <div className={s.sheetBody}>
            <p className={text.b}>Focus is on the title. The down arrow, Escape or a tap above closes it, and focus goes back to the button that opened it.</p>
            <p className={text.m} aria-live="polite" data-testid="sheet-counts">
              Moved {moved} {moved === 1 ? 'time' : 'times'} · let go {letGo} {letGo === 1 ? 'time' : 'times'}
            </p>
            {/* /kit keeps no value of its own: an abandoned drag has nothing to drop. */}
            <Fed value={speed} set={setSpeed} move={() => setMoved((n) => n + 1)} end={() => setLetGo((n) => n + 1)}>
              {(f) => (
                <Slider
                  label="Speed"
                  valueText={f.value === 0 ? 'Stopped' : `${Math.abs(f.value).toFixed(1)} m/s, toward the ${f.value < 0 ? 'gate' : 'shed'}`}
                  spoken={spokenSpeed(f.value, ['toward the gate', 'toward the shed'])}
                  value={f.value}
                  min={-2}
                  max={2}
                  step={0.1}
                  signed
                  ends={['Toward the gate', 'Stopped', 'Toward the shed']}
                  setting={f}
                />
              )}
            </Fed>
            <Fed value={level} set={setLevel} move={() => setMoved((n) => n + 1)} end={() => setLetGo((n) => n + 1)}>
              {(f) => <BrightnessStrip label="Brightness of Hearth glow, in the sheet" heading="Brightness" size="big" value={f.value} colors={EMBER} setting={f} />}
            </Fed>
            <Stepper
              label="Band width, in the sheet"
              value={band}
              words={lightsWords}
              minReason="A band is at least 1 light"
              onChange={heard((n) => {
                setBand(n);
                setMoved((m) => m + 1);
              })}
            />
            <Switch label="Bounces at the ends" on={bounce} onChange={heard(setBounce)} />
            <Choice label="Quick light, for" options={QUICK} value={quick} onChange={heard(setQuick)} />
            {SEE.map((r) => (
              <ListRow key={r.id} name={r.name} sub={r.says} onPress={heard(() => {})} />
            ))}
          </div>
        </Sheet>
      )}
    </Section>
  );
}

function Cards() {
  const [pulse, setPulse] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  return (
    <Section id="kit-cards" title="Cards: a pulse, and taken off" intro="A card someone else changed pulses once. A card taken off folds away. Under reduced motion neither moves; the card is simply changed, or gone.">
      <div className={s.example}>
        {gone ? (
          <p className={text.m}>Taken off.</p>
        ) : (
          <Card key={pulse} compact pulse={pulse > 0} leaving={leaving} className={s.lookCard} label="Hearth glow on Porch">
            <p className={s.cardTop}>
              <span className={s.cardName}>Hearth glow</span> <span className={s.cardOn}>on Porch</span>
            </p>
            <BrightnessStrip label="Brightness of Hearth glow, on its card" value={60} colors={EMBER} noSun />
          </Card>
        )}
        <ButtonRow>
          <Button size="md" onPress={heard(() => setPulse(pulse + 1))} disabled={gone ? 'Put it back first' : null}>
            Someone else changed it
          </Button>
          {gone ? (
            <Button tone="quiet" size="md" onPress={heard(() => { setGone(false); setLeaving(false); })}>
              Put it back
            </Button>
          ) : (
            <Button tone="quiet" size="md" onPress={heard(() => { setLeaving(true); setTimeout(() => setGone(true), collapseMs()); })}>
              Take off
            </Button>
          )}
        </ButtonRow>
      </div>
    </Section>
  );
}

/** KitPage draws the kit. */
export default function KitPage() {
  // Every demo control sends to the page's own state: one subject, the demo page (decision 31).
  return (
    <Subject kind="demo" id="kit">
      <Kit />
    </Subject>
  );
}

function Kit() {
  return (
    <main className={s.page}>
      <header className={s.head}>
        <Heading className={text.d2}>Every control, in every state</Heading>
        <p className={text.m}>
          Chosen is a fill with a check. Focus is a warm ring, 3 px out. Disabled keeps its shape, flat, with a reason. Loading keeps the shape. An error says what to do.
        </p>
      </header>
      <Buttons />
      <IconButtons />
      <Sliders />
      <Choices />
      <Rows />
      <Notes />
      <Overlays />
      <Kinds />
      <ColorKinds />
      <BandKinds />
      <OtherKinds />
      <SeeThroughKinds />
      <GeneratedSettings />
      <Sheets />
      <Cards />
      <Icons />
      <HandleKinds />
      <Specimen />
      <SubjectKinds />
      <CalibrateKinds />
    </main>
  );
}
