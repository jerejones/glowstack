// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The dimmers sheet (p-dimmers; slice P4b): the whole house, then each
// zone, on top of each look's own brightness. These are mostly moved by
// the home-automation system, so they are one tap from Tonight rather than
// on it. A dimmer at 0% says who set it and when. A drag is one step for
// Undo; the thumb keeps its value until the house holds it. When someone
// else moves a dimmer its row pulses once and carries a tag for a minute.
// Nothing here is a power command: 0% is a dimmer, not off.

import { Subject } from '../kit/subject.ts';
import { press } from '../api/client.ts';
import { useTopic } from '../api/useTopic.ts';
import { useLive } from './useLive.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import { Tag } from '../kit/Notes.tsx';
import { Shape } from './Shape.tsx';
import { clock } from '../words.ts';
import { dimmerRows, type DimmerRow } from './dimmers.ts';
import { tagText } from './others.ts';
import { useMark } from './useOthers.ts';
import { useSite } from './useSite.ts';
import { KeyMark } from './KeyMark.tsx';
import styles from './Dimmers.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { Failed } from './Failed.tsx';

const SAY = {
  lead: "These turn whole parts of the house up and down, on top of each look's own brightness.",
  label: (name: string) => (name === 'Whole house' ? 'Whole house dimmer' : `${name} dimmer`),
};

function Row({ row }: { row: DimmerRow }) {
  const mark = useMark('dimmer', row.zone);
  const live = useLive(['zone'], Math.round(row.level * 100), (v, group, zone) => press('dimmer.set', { zone, level: v / 100 }, { group }), { things: [`dimmer:${row.zone}`] });
  return (
    <li className={cx(styles.row, mark.pulse && styles.pulse)} data-zone={row.zone} data-pulse={mark.pulse || undefined}>
      <div className={cx(styles.head)}>
        <p className={cx(styles.words)}>
          <span className={cx(text.h, styles.name)}>{row.name}</span>
          {row.sub && (
            <>
              {' '}
              {/* A line that carries state, one size up from the smallest (FX1c, PT23). */}
              <span className={cx(text.b, row.off ? styles.off : styles.sub)}>
                {/* The key's mark for a zone that cannot light, or is not known (FX1c, PT1). */}
                {row.mark && <KeyMark entry={row.mark} />}
                {row.sub}
              </span>
            </>
          )}
          {mark.tag && (
            <>
              {' '}
              <Tag>{tagText({ label: mark.tag })}</Tag>
            </>
          )}
        </p>
        <span className={cx(text.h, styles.pct)} aria-hidden="true">
          {live.value}%
        </span>
      </div>
      <BrightnessStrip label={SAY.label(row.name)} value={live.value} noSun noNumber changesLights reasonElsewhere setting={live.setting} />
      {/* Said here and in the phone's dock, in view and announced (FX1c, PT20). */}
      <Failed className={styles.error}>{live.error}</Failed>
    </li>
  );
}

export function Dimmers({ dense = false }: { /** At a desk, in a popover: the panels' body size (S59). */ dense?: boolean } = {}) {
  const dimmers = useTopic('dimmers');
  const house = useTopic('house');
  const strips = useTopic('strips');
  const site = useSite();
  if (!dimmers) return <Shape kind="list" />;
  const rows = dimmerRows(dimmers, site, house?.looks, strips?.strips, clock);
  return (
    <div className={cx(styles.sheet)}>
      <p className={cx(dense ? text.m : text.b, styles.lead)}>{SAY.lead}</p>
      <ul className={cx(styles.rows)} data-dimmer-rows>
        {rows.map((r) => (
          <Subject key={r.zone} kind="zone" id={r.zone}>
            <Row row={r} />
          </Subject>
        ))}
      </ul>
    </div>
  );
}
