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

import { useState, type ReactNode } from 'react';
import { Button, ButtonRow } from './Button.tsx';
import { IconButton } from './IconButton.tsx';
import { Icon, ICON_NAMES, TRAVELS } from './Icon.tsx';
import { Sheet, SheetFrame } from './Sheet.tsx';
import { Slider } from './Slider.tsx';
import { BrightnessStrip, type RGB } from './BrightnessStrip.tsx';
import { Card } from './Card.tsx';
import type { Demo } from './control.tsx';
import { Specimen } from '../styles/Specimen.tsx';
import { Heading } from '../app/Screens.tsx';
import s from './KitPage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const STATE = {
  rest: 'Resting',
  hover: 'Pointer over it',
  pressed: 'Pressed',
  focus: 'Keyboard focus',
  disabled: 'Disabled',
  loading: 'Loading or error',
} as const;

interface Cell {
  state: keyof typeof STATE;
  /** A line under the control that is not its own reason or error. */
  note?: string;
  children: ReactNode;
}

/** One control in its states: its name at the left, a cell per state. */
function States({ name, sub, cells }: { name: string; sub?: string; cells: Cell[] }) {
  return (
    <div className={s.states}>
      <div className={s.rowHead}>
        <h3 className={s.name}>{name}</h3>
        {sub && <p className={text.m}>{sub}</p>}
      </div>
      <div className={s.cells}>
        {cells.map((c, i) => (
          <div key={i} className={s.cell}>
            <p className={cx(text.cap, s.stateName)}>{STATE[c.state]}</p>
            <div className={s.sample}>{c.children}</div>
            {c.note && <p className={text.m}>{c.note}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={text.cap}>
        {title}
      </h2>
      {intro && <p className={cx(text.m, s.intro)}>{intro}</p>}
      {children}
    </section>
  );
}

function Buttons() {
  const [count, setCount] = useState(0);
  return (
    <Section id="kit-buttons" title="Buttons" intro="One warm button per screen: it makes real light. The others are gray, quiet (an outline), cool (this screen only) or amber (it needs you).">
      <States
        name="Main button"
        sub="One per screen"
        cells={[
          { state: 'rest', children: <Button tone="primary" size="md" icon="arrowup" changesLights onPress={() => setCount(count + 1)}>Put on the house</Button> },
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
        name="Cool and amber"
        sub="This screen only; it needs you"
        cells={[
          { state: 'rest', children: <Button tone="cool" size="md" icon="eye">Show here</Button> },
          { state: 'hover', children: <Button tone="cool" size="md" icon="eye" demo="hover">Show here</Button> },
          { state: 'focus', children: <Button tone="cool" size="md" icon="eye" demo="focus">Show here</Button> },
          { state: 'rest', children: <Button tone="warn" size="md" icon="sun">Raise the dimmers</Button> },
          { state: 'disabled', children: <Button tone="warn" size="md" icon="sun" disabled="The dimmers are already up">Raise the dimmers</Button> },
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
          <Button tone="primary" size="md" icon="arrowup" changesLights onPress={() => setCount(count + 1)}>
            Put on the house
          </Button>
        </ButtonRow>
        <p className={text.m} aria-live="polite">
          {count === 0 ? 'The warm buttons on this page change nothing: press one to see it count.' : `Pressed ${count === 1 ? 'once' : `${count} times`}. Nothing was sent.`}
        </p>
      </div>
    </Section>
  );
}

function IconButtons() {
  const [star, setStar] = useState(true);
  return (
    <Section id="kit-icon-buttons" title="Icon buttons" intro="A 44 px circle with only an icon. It carries a spoken name.">
      <States
        name="Icon button"
        sub="Close, more, a favorite"
        cells={[
          { state: 'rest', children: <span className={s.line}><IconButton icon="down" label="Close" filled /><IconButton icon="more" label="More for this look" filled /><IconButton icon="star" label="Favorite" on={star} onPress={() => setStar(!star)} /></span> },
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
function LookCard({ value, onChange, demo, disabled }: { value: number; onChange?: (v: number) => void; demo?: Demo; disabled?: string }) {
  return (
    <Card compact className={s.lookCard}>
      <p className={s.cardTop}>
        <span className={s.cardName}>Hearth glow</span> <span className={s.cardOn}>on Porch</span>
      </p>
      <BrightnessStrip label="Brightness of Hearth glow" value={value} colors={EMBER} noSun demo={demo} disabled={disabled} changesLights {...(onChange ? { onChange } : {})} />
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
    <Section id="kit-sliders" title="Sliders and the brightness strip" intro="Native range inputs: the arrows step, Page Up and Down take bigger steps, Home and End go to the ends, and a drag anywhere on the row moves the thumb. The ring is drawn 3 px outside what is painted.">
      <States
        name="Brightness strip"
        sub="A look card"
        cells={[
          { state: 'rest', children: <LookCard value={card} onChange={setCard} /> },
          { state: 'hover', children: <LookCard value={80} demo="hover" /> },
          { state: 'pressed', note: 'Dragging: the number follows', children: <LookCard value={64} demo="pressed" /> },
          { state: 'focus', children: <LookCard value={80} demo="focus" /> },
          { state: 'disabled', children: <LookCard value={80} disabled="Lost touch with Glowstack" /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>The large strip, and a dimmer’s</h3>
        <p className={text.m}>Adjust’s strip is 44 px tall with the number large. A dimmer has no look behind it, so its strip is warm white. The bolt says the power supply is holding the lights back.</p>
        <BrightnessStrip label="Brightness of Plum dusk" size="big" value={big} colors={LAGOON} limited={big > 66} changesLights onChange={setBig} onChangeEnd={(v) => setEnded(`Let go at ${v}%.`)} />
        <BrightnessStrip label="The whole house dimmer" value={dimmer} changesLights onChange={setDimmer} />
        <p className={text.m} aria-live="polite">
          {ended ?? 'Each strip reports every movement as it is dragged, and once more when it is let go.'}
        </p>
      </div>
      <States
        name="Slider"
        sub="Fraction, number, duration"
        cells={[
          { state: 'rest', children: <Slider label="Fades in over" valueText={`${fade} ${fade === 1 ? 'second' : 'seconds'}`} value={fade} min={0} max={10} step={0.5} changesLights onChange={setFade} /> },
          { state: 'hover', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} demo="hover" /> },
          { state: 'pressed', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} demo="pressed" /> },
          { state: 'focus', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} demo="focus" /> },
          { state: 'disabled', children: <Slider label="Fades in over" valueText="2 seconds" value={2} max={10} disabled="Last known · 3 min old" /> },
        ]}
      />
      <div className={s.example}>
        <h3 className={s.name}>Speed, and rate</h3>
        <p className={text.m}>Speed has a zero mark in the middle and is filled from zero to the thumb; its ends are real directions. A rate puts its unit in the value.</p>
        <Slider label="Speed" valueText={toward(speed)} value={speed} min={-2} max={2} step={0.1} signed ends={['Toward the gate', 'Stopped', 'Toward the shed']} changesLights onChange={setSpeed} />
        <Slider label="Sparkles" valueText={`${sparkles} per meter, each second`} value={sparkles} min={1} max={20} changesLights onChange={setSparkles} />
      </div>
    </Section>
  );
}

function Icons() {
  return (
    <Section id="kit-icons" title="Icons and travel pictograms" intro="One family: a 24 px grid, a 1.75 px stroke, round ends. Each of the six ways a pattern travels has its own pictogram.">
      <ul className={s.travels}>
        {TRAVELS.map((t) => (
          <li key={t.icon} className={s.travel}>
            <Icon name={t.icon} />
            <span className={text.m}>{t.word}</span>
          </li>
        ))}
      </ul>
      <ul className={s.icons}>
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
  return (
    <Section id="kit-sheets" title="The sheet" intro="One sheet: it slides up over the screen it opened from and closes with its down arrow, Back, Escape, or a tap above it.">
      <div className={s.sheetDemo}>
        <SheetFrame title="Dimmers">
          <p className={cx(text.m, s.sheetBody)}>These turn whole parts of the house up and down, on top of each look’s own brightness.</p>
        </SheetFrame>
      </div>
      <Button tone="quiet" size="md" icon="up" onPress={() => setOpen(true)}>
        Open a sheet
      </Button>
      {open && (
        <Sheet title="A sheet" onClose={() => setOpen(false)}>
          <p className={cx(text.b, s.sheetBody)}>Focus is on the title. The down arrow, Escape or a tap above closes it, and focus goes back to the button that opened it.</p>
        </Sheet>
      )}
    </Section>
  );
}

export default function KitPage() {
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
      <Sheets />
      <Icons />
      <Specimen />
    </main>
  );
}
