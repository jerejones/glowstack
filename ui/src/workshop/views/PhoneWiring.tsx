// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Wiring view's pieces (slices W2a, W2b; p-view-wiring): its words,
// its key, the strip's technical card (every view's), and what an address
// opens. The phone's screen of every view is PhoneViews.tsx, the desk's
// DeskViews.tsx; Wiring's list there is the controllers, lighting first,
// each opening to the strips it feeds, then the strips no controller
// feeds. Nothing here sends anything: a pick in a view chooses what to show.

import { useEffect, useRef, useState } from 'react';
import { Button } from 'react-aria-components';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import { Link } from '../../app/Link.tsx';
import { Heading } from '../../app/Screens.tsx';
import { navigate } from '../../app/router.ts';
import { Button as KitButton } from '../../kit/Button.tsx';
import { IconButton } from '../../kit/IconButton.tsx';
import { calibrateIt, SAY as SAY_CAL } from '../calibrate/cal.ts';
import { Shape } from '../../app/Shape.tsx';
import type { Site } from '../../api/types.gen.ts';
import { Icon } from '../../kit/Icon.tsx';
import { Badge, StateSample } from './Badge.tsx';
import { useClaim } from '../../app/claim.ts';
import type { Health } from '../health.ts';
import { STATE_ORDER, keyWords, stateLineFor, type State } from '../health.ts';
import { WiringOverlay } from './Overlay.tsx';
import { useWiring } from './useWiring.ts';
import { card, fedBy, type CardLead, type Corners, inks, placeOf, stripName, unassignedOf, type CardLine, type WireController } from './wiring.ts';
import styles from './Views.module.css';
import text from '../../styles/type.module.css';
import read from '../Read.module.css';
import { cx } from '../../styles/cx.ts';

export const WIRING = {
  question: 'Which controller and output feed each strip, and where the controllers are.',
  // Both ways in (FX5a, WR12): a strip on the house, or a controller here (and the field above finds a strip by name).
  list: 'Controllers · tap a strip on the house, or a controller here',
  unassigned: 'Not assigned to a controller',
  sides: ['From the front', 'From the back'] as const,
  /** The switch's words on the phone's picture, where it sits on its top edge (WR13); its full words are its name. */
  sideShort: ['Front', 'Back'] as const,
  noPositions: 'Where the controllers are is not recorded in the scene, so they are listed, not drawn.',
};

/** CardLines are a strip's technical card, the line that answers the view first, on its plate. */
export function CardLines({ lines }: { lines: readonly CardLine[] }) {
  return (
    <dl className={styles.lines2}>
      {lines.map((l, i) => (
        <div key={l.label} className={cx(styles.cardLine, i === 0 && styles.first)}>
          <dt className={cx(text.m, read.read)}>{l.label}</dt>
          <dd className={cx(text.b)}>{l.value}</dd>
          {l.more && <dd className={cx(text.m, read.read, styles.more)}>{l.more}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** NoControllerMark is the Wiring view's mark for a strip no controller feeds: the key's, and the desk's list of them under that name (FX6a, WT10). */
export function NoControllerMark() {
  return <span className={styles.hair} aria-hidden="true" />;
}

/** The legend: what the view's marks mean, in words, wrapping; it names only the controllers' states on the screen (W2a). */
export function WiringLegend({ unassigned, controllers, notLately = false }: { unassigned: boolean; controllers: readonly Pick<WireController, 'number' | 'color' | 'state' | 'at'>[]; notLately?: boolean }) {
  const states = controllers.map((c) => c.state);
  // The first controller of a state the house draws a badge for (its place recorded), else the first of it at all.
  const firstOf = (s: State) => controllers.find((c) => c.state === s && c.at) ?? controllers.find((c) => c.state === s);
  return (
    <ul className={cx(text.m, styles.legend)} aria-label="Key">
      <li>
        <span className={styles.swatch} data-color={1} aria-hidden="true" />A strip, in its controller’s color
      </li>
      {unassigned && (
        <li>
          <NoControllerMark />
          {WIRING.unassigned}
        </li>
      )}
      {STATE_ORDER.filter((s) => states.includes(s)).map((s) => (
        <li key={s} data-key-state={s}>
          <StateSample state={s} of={firstOf(s)} />
          {keyWords(s, notLately)}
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
export function StripCard({ site, strip, health, progress, lead }: { site: Site; strip: number; health: Health | null; progress: readonly Corners[] | null; lead?: CardLead }) {
  const id = site.strips?.[strip]?.id;
  const claim = useClaim(id ? `strip=${encodeURIComponent(id)}` : null);
  const cal = calibrateIt(progress?.find((p) => p.run === id));
  // Whether the card's lines go on below its room (a desk's side column; on the phone they never do).
  const body = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const check = () => setMore(b.scrollHeight - b.scrollTop - b.clientHeight > 1);
    check();
    const sizes = new ResizeObserver(check);
    sizes.observe(b);
    for (const c of b.children) sizes.observe(c);
    b.addEventListener('scroll', check, { passive: true });
    return () => {
      sizes.disconnect();
      b.removeEventListener('scroll', check);
    };
  }, [strip]);
  return (
    <>
      {/* The card's lines, and its foot: at a desk the lines scroll inside a card taller than its room, and the foot,
          "Calibrate it" with a disabled one's reason, stays in view at the card's foot (FX5a review 1, M2). */}
      <div data-card-body ref={body}>
        <CardLines lines={card(site, strip, claim, health, progress, lead)} />
      </div>
      <div data-card-foot>
        {/* "Calibrate it" opens Calibrate idle, aimed at this strip: an address; it lights nothing (W2b). */}
        <KitButton tone="quiet" size="md" disabled={cal.reason} trail="right" onPress={() => cal.to && navigate(cal.to)}>
          {SAY_CAL.link} it
        </KitButton>
        {/* While the lines above go on past the card's room, the card says so, and this brings the rest up (FX6a, WT6:
            "Showing now" was under the card's edge with nothing to say it was there). It sends nothing. */}
        {more && <IconButton icon="down" label="More below" onPress={() => body.current?.scrollBy({ top: body.current.clientHeight - 24, behavior: 'smooth' })} />}
      </div>
    </>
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
