// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Wiring view on the phone (slice W2a; p-view-wiring): the house in
// view mode, a switch between the front and the back of the house, and a
// list. The list is the controllers, lighting first; each opens to the
// strips it feeds, and a strip to its card. The last row is the strips no
// controller feeds. The chosen controller's strips are at full strength
// with a dotted line from it to where each strip's data comes in, the
// others stepped down; an open strip gets the halo. A tap on the house
// opens that strip's controller and its row. Nothing here sends anything:
// a pick in a view chooses what to show.
//
// The list here is the one W5b reuses for the other views (rows inside
// rows, one open at each level).

import { useState } from 'react';
import { Button } from 'react-aria-components';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import { Link } from '../../app/Link.tsx';
import { Heading } from '../../app/Screens.tsx';
import { navigate } from '../../app/router.ts';
import { Button as KitButton } from '../../kit/Button.tsx';
import { calibrateIt, SAY as SAY_CAL } from '../calibrate/cal.ts';
import { Shape } from '../../app/Shape.tsx';
import type { Site } from '../../api/types.gen.ts';
import { Icon } from '../../kit/Icon.tsx';
import { Badge, StateSample } from './Badge.tsx';
import { useClaim } from '../../phone/claim.ts';
import type { Health } from '../health.ts';
import { STATE_ORDER, STATE_WORDS, stateLineFor, type State } from '../health.ts';
import { WiringOverlay } from './Overlay.tsx';
import { useWiring } from './useWiring.ts';
import { card, fedBy, type Corners, inks, placeOf, stripName, unassignedOf, type CardLine, type WireController } from './wiring.ts';
import styles from './Views.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';

export const WIRING = {
  question: 'Which controller and output feed each strip, and where the controllers are.',
  list: 'Controllers · tap one to see what it feeds',
  unassigned: 'Not assigned to a controller',
  sides: ['From the front', 'From the back'] as const,
  noPositions: 'Where the controllers are is not recorded in the scene, so they are listed, not drawn.',
};

/** CardLines are a strip's technical card, the line that answers the view first, on its plate. */
export function CardLines({ lines }: { lines: readonly CardLine[] }) {
  return (
    <dl className={styles.lines2}>
      {lines.map((l, i) => (
        <div key={l.label} className={cx(styles.cardLine, i === 0 && styles.first)}>
          <dt className={cx(text.m)}>{l.label}</dt>
          <dd className={cx(text.b)}>{l.value}</dd>
          {l.more && <dd className={cx(text.m, styles.more)}>{l.more}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** The legend: what the view's marks mean, in words, wrapping; it names only the controllers' states on the screen (W2a). */
export function WiringLegend({ unassigned, states }: { unassigned: boolean; states: readonly (State | null)[] }) {
  return (
    <ul className={cx(text.m, styles.legend)} aria-label="Key">
      <li>
        <span className={styles.swatch} data-color={1} aria-hidden="true" />A strip, in its controller’s color
      </li>
      {unassigned && (
        <li>
          <span className={styles.hair} aria-hidden="true" />
          Not assigned to a controller yet
        </li>
      )}
      {STATE_ORDER.filter((s) => states.includes(s)).map((s) => (
        <li key={s} data-key-state={s}>
          <StateSample state={s} />
          {STATE_WORDS[s]}
        </li>
      ))}
    </ul>
  );
}

/**
 * StripCard is a strip's technical card. Its "Showing now" is the server's
 * light path for the strip (useClaim: one GET why?strip= while the card is
 * on screen, asked again when the house, the measured power or a strip's
 * state changes), never worked out here. One card per strip: keyed by it.
 */
export function StripCard({ site, strip, health, progress }: { site: Site; strip: number; health: Health | null; progress: readonly Corners[] | null }) {
  const id = site.strips?.[strip]?.id;
  const claim = useClaim(id ? `strip=${encodeURIComponent(id)}` : null);
  const cal = calibrateIt(progress?.find((p) => p.run === id));
  return (
    <>
      <CardLines lines={card(site, strip, claim, health, progress)} />
      {/* "Calibrate it" opens Calibrate idle, aimed at this strip: an address; it lights nothing (W2b). */}
      <KitButton tone="quiet" size="md" disabled={cal.reason} trail="right" data-calibrate-it onPress={() => cal.to && navigate(cal.to)}>
        {SAY_CAL.link} it
      </KitButton>
    </>
  );
}

function StripRow({ site, strip, open, onToggle, health, progress }: { site: Site; strip: number; open: boolean; onToggle: () => void; health: Health | null; progress: readonly Corners[] | null }) {
  const s = site.strips?.[strip];
  const fed = fedBy(site, strip);
  return (
    <li className={cx(styles.row, styles.inner, open && styles.open)} data-strip={s?.id}>
      <Button className={cx(styles.rowHead)} aria-expanded={open} onPress={onToggle}>
        <span className={styles.words}>
          <span className={cx(text.h)}>{stripName(site, strip)}</span>
          <span className={cx(text.m, styles.sub)}>
            {placeOf(site, strip)} · {(s?.lights ?? 0).toLocaleString('en-US')} lights
          </span>
        </span>
        <span className={cx(text.b, styles.value)}>{fed ? fed.outputs.map((o) => `output ${o.output}`).join(', ') || 'no output' : 'No output yet'}</span>
        <Icon name={open ? 'up' : 'down'} size={18} className={styles.chevron} />
      </Button>
      {open && (
        <div className={styles.card}>
          <StripCard key={strip} site={site} strip={strip} health={health} progress={progress} />
        </div>
      )}
    </li>
  );
}

export function PhoneWiring({ query }: { query: { controller?: string; strip?: string } }) {
  const { site, health, now: clock, controllers, colors, progress } = useWiring();
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [stage, setStage] = useState<StageAPI | null>(null);
  // What is open: a controller (or the unassigned row, ''), and a strip inside it. The address opens them first.
  const asked = site ? openFor(site, controllers, query) : { controller: null, strip: null };
  const [open, setOpen] = useState<{ controller: string | null; strip: number | null } | null>(null);
  const now = open ?? asked;
  if (!site) return <Shape kind="picture" />;
  const ink = inks(site, controllers, colors, now.controller || null);
  const unassigned = unassignedOf(site);
  const chosenStrip = now.strip !== null ? site.strips?.[now.strip] : undefined;
  const chosenSpans = chosenStrip ? [[chosenStrip.first, chosenStrip.last] as [number, number]] : null;
  const placed = controllers.some((c) => c.at);
  const toggle = (c: WireController | null) => setOpen((o) => {
    const id = c?.id ?? '';
    const cur = o ?? asked;
    return cur.controller === id ? { controller: null, strip: null } : { controller: id, strip: null };
  });
  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Link to="workshop" className={cx(styles.back)} aria-label="Back to the Workshop">
          <Icon name="left" />
        </Link>
        <div className={styles.titles}>
          <span className={text.cap}>View</span>
          <Heading className={cx(text.d2, styles.title)}>Wiring</Heading>
        </div>
      </header>
      <div className={styles.chips} aria-label="Views">
        <span className={cx(text.m, styles.chip)} aria-current="page">
          <Icon name="check" size={14} />
          Wiring
        </span>
      </div>
      <p className={cx(text.m, styles.question)}>{WIRING.question}</p>
      <HouseStage
        shell="phone"
        show="view"
        ink={ink}
        side={side}
        chosen={chosenSpans}
        keysLabel="Arrows turn the picture. A tap on a strip opens its controller and its row."
        legend={<WiringLegend unassigned={unassigned.length > 0} states={controllers.map((c) => c.state)} />}
        onReady={setStage}
        onPick={(e) => {
          if (e.strip === null) return;
          const s = site.strips?.[e.strip];
          const c = s ? controllers.find((x) => site.controllers?.[s.controller]?.id === x.id) : undefined;
          setOpen({ controller: c?.id ?? '', strip: e.strip });
          requestAnimationFrame(() => document.querySelector(`[data-strip="${CSS.escape(s?.id ?? '')}"]`)?.scrollIntoView({ block: 'nearest' }));
        }}
        overlay={(project) => <WiringOverlay site={site} controllers={controllers} chosen={now.controller} project={project} position={stage?.position ?? null} />}
      />
      <div className={styles.sides} role="group" aria-label="Which side">
        {(['front', 'back'] as const).map((s, i) => (
          <Button key={s} className={cx(text.b, styles.side)} aria-pressed={side === s} onPress={() => setSide(s)}>
            {WIRING.sides[i]}
          </Button>
        ))}
      </div>
      {!placed && <p className={cx(text.m, styles.none)}>{WIRING.noPositions}</p>}
      <h2 className={cx(text.cap, styles.label)}>{WIRING.list}</h2>
      {controllers.length === 0 && <p className={cx(text.b, styles.none)}>No controllers yet. They are set in the config files.</p>}
      <ul className={styles.rows}>
        {controllers.map((c) => {
          const isOpen = now.controller === c.id;
          const meta = site.controllers?.find((x) => x.id === c.id);
          return (
            <li key={c.id} className={cx(styles.row, isOpen && styles.open)} data-controller={c.id} data-state={c.state ?? undefined}>
              <Button className={cx(styles.rowHead)} aria-expanded={isOpen} onPress={() => toggle(c)}>
                <Badge number={c.number} color={c.color} state={c.state} />
                <span className={styles.words}>
                  <span className={cx(text.h)}>{c.name}</span>
                  <span className={cx(text.m, styles.sub)}>
                    Controller {c.number} · {meta?.outputs?.length ?? 0} outputs · {c.strips.length} strips
                  </span>
                </span>
                <span className={cx(text.b, styles.value)}>{stateLineFor(health, c.id, clock)}</span>
                <Icon name={isOpen ? 'up' : 'down'} size={18} className={styles.chevron} />
              </Button>
              {isOpen && (
                <ul className={styles.rows}>
                  {c.strips.length === 0 && <li className={cx(text.b, styles.none)}>It feeds no strip yet.</li>}
                  {c.strips.map((k) => (
                    <StripRow key={k} site={site} strip={k} open={now.strip === k} health={health} progress={progress}
                      onToggle={() => setOpen({ controller: c.id, strip: now.strip === k ? null : k })} />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {unassigned.length > 0 && (
          <li className={cx(styles.row, now.controller === '' && styles.open)} data-controller="">
            <Button className={cx(styles.rowHead)} aria-expanded={now.controller === ''} onPress={() => toggle(null)}>
              <span className={styles.hair} aria-hidden="true" />
              <span className={styles.words}>
                <span className={cx(text.h)}>{WIRING.unassigned}</span>
                <span className={cx(text.m, styles.sub)}>{unassigned.length} strips</span>
              </span>
              <Icon name={now.controller === '' ? 'up' : 'down'} size={18} className={styles.chevron} />
            </Button>
            {now.controller === '' && (
              <ul className={styles.rows}>
                {unassigned.map((k) => (
                  <StripRow key={k} site={site} strip={k} open={now.strip === k} health={health} progress={progress}
                    onToggle={() => setOpen({ controller: '', strip: now.strip === k ? null : k })} />
                ))}
              </ul>
            )}
          </li>
        )}
      </ul>
    </div>
  );
}

/** openFor is what the address opens: a controller (?controller=), or a strip and its controller (?strip=). */
export function openFor(site: Site, controllers: readonly WireController[], q: { controller?: string; strip?: string }): { controller: string | null; strip: number | null } {
  if (q.strip) {
    const k = site.strips?.findIndex((s) => s.id === q.strip) ?? -1;
    if (k >= 0) {
      const c = site.controllers?.[site.strips![k]!.controller];
      return { controller: c && !c.unassigned ? c.id : '', strip: k };
    }
  }
  if (q.controller && controllers.some((c) => c.id === q.controller)) return { controller: q.controller, strip: null };
  return { controller: controllers.length === 1 ? controllers[0]!.id : null, strip: null };
}
