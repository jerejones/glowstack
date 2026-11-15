// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Health at a desk (slice W4; d-health): a picture of the signal.
// Glowstack at the left, a line to each controller, and for each what it
// is doing, its power against its limit and its strips. A warm line is
// carrying light; a dashed gray line is a controller idle or powered off,
// which is expected and so quiet; a dashed amber line is one not
// answering. The marks are keyed under the table, the strips no
// controller feeds have their own line, and what needs the owner is at
// the top. Nothing is a paragraph.
//
// A controller's row opens to the same lines as the phone's (health.ts):
// a stopped controller leads with when it last answered and its figures
// then, names the strips it feeds, says "Light state unknown", and never
// that they are dark. The "Expected to be off" switch is there where E5
// offers it. Nothing on the page changes the lights.
//
// At a desk text in sentence case is 13 px or more; only column names and
// labels in capitals are 12 px (W4, the review's R6).

import { Subject } from '../kit/subject.ts';
import { useState } from 'react';
import { Button } from 'react-aria-components';
import { useLink } from '../api/connection.ts';
import { Link } from '../app/Link.tsx';
import { Heading } from '../app/Screens.tsx';
import { useSite } from '../app/useSite.ts';
import { Icon } from '../kit/Icon.tsx';
import { MARKS } from '../kit/marks.ts';
import { amps, clock, age, controllerLines, controllerValue, detail, framesTile, noController, notLately, powerTile, rowFor, stateLine, STATE_ORDER, stripsTile, TILE_NAMES, type ControllerHealth, type Health, type Tile } from './health.ts';
import { PageHeader } from './PageHeader.tsx';
import { DetailList, Lines, wiringFor } from './HealthDetail.tsx';
import { MarkSwitch } from './MarkSwitch.tsx';
import { StateKey, StateMark } from './Marks.tsx';
import { useHealth } from './useHealth.ts';
import { HourLine, NeedCards, SAY } from './Workshop.tsx';
import styles from './DeskHealth.module.css';
import text from '../styles/type.module.css';
import read from './Read.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import { LightsOut } from './calibrate/LightsOut.tsx';

const pct = (a: number, b: number) => `${b > 0 ? Math.min(100, Math.round((a / b) * 1000) / 10) : 0}%`;

function Bar({ share, held, hatched = false }: { share: string; held?: boolean; hatched?: boolean }) {
  return (
    <span className={cx(styles.bar, hatched && styles.hatched)} aria-hidden="true">
      <span className={cx(styles.fill, held && styles.held)} style={vars({ '--share': share })} />
    </span>
  );
}

/** One controller's row of the table: its line from Glowstack, its name, what it is doing, its power, its strips. */
function ControllerRow({ c, open, onToggle, health, now }: { c: ControllerHealth; open: boolean; onToggle: () => void; health: Health; now: number }) {
  const site = useSite();
  const value = controllerValue(c, now);
  const meta = site?.controllers?.find((x) => x.id === c.id);
  const outputs = meta?.outputs?.length ?? 0;
  const working = c.working;
  const id = `ctl-${c.id}`;
  return (
    <li className={styles.signal} data-state={c.state} data-controller={c.id}>
      <span className={styles.stub} aria-hidden="true" />
      <div className={cx(styles.row, open && styles.open)}>
        <Button className={cx(styles.rowHead)} aria-expanded={open} aria-controls={id} onPress={onToggle}>
          <span className={styles.cName}>
            <span className={cx(text.h, styles.name)}>{c.name}</span>
            <span className={cx(text.m, read.read)}>{[c.board || null, outputs ? `${outputs} outputs` : null].filter(Boolean).join(' · ') || c.host}</span>
          </span>
          <span className={cx(text.m, read.read, styles.cState, c.state === 'not_answering' && styles.warn)}>
            <StateMark state={c.state} size={16} />
            <span className={styles.stateWords}>{stateLine(c, now)}</span>
          </span>
          <span className={styles.cPower}>
            {c.power?.known && c.power.max_ma > 0 && <Bar share={pct(c.power.drawn_ma, c.power.max_ma)} held={c.power.held} />}
            <span className={cx(text.m, value?.held && styles.warn)}>
              {value ? `${value.text}${value.held ? ' · at limit' : ''}${value.then ? ' (then)' : ''}` : c.state === 'powered_off' ? 'No figures' : '—'}
            </span>
          </span>
          <span className={styles.cStrips}>
            {c.strips.length > 0 && <Bar share={pct(working, c.strips.length)} />}
            <span className={cx(text.m)}>{c.strips.length === 0 ? 'None yet' : `${working} of ${c.strips.length} working`}</span>
          </span>
          <Icon name={open ? 'up' : 'down'} size={18} className={styles.chevron} />
        </Button>
        {open && (
          <div id={id} className={styles.rowBody}>
            <Lines lines={controllerLines(c, site, now)} stripLinks={(i) => wiringFor({ strip: site?.strips?.[c.strips[i] ?? -1]?.id ?? '' })} moreTo={wiringFor({ controller: c.id })} />
            {(c.can_mark || c.expected) && (
            <Subject key={c.id} kind="controller" id={c.id}>
              <MarkSwitch controller={c} />
            </Subject>
          )}
            <Link to={wiringFor({ controller: c.id })} className={cx(text.m, styles.seeIt)}>
              <Icon name="view" size={18} />
              See it in the Wiring view
            </Link>
          </div>
        )}
      </div>
    </li>
  );
}

/** What each of Health's pages is for, the line under its name (WS52). */
const TILE_SAYS: Readonly<Record<Tile, string>> = {
  controllers: 'What needs you, and what each controller is doing.',
  frames: 'How fast Glowstack draws the house, and what each controller is sent.',
  power: 'What each controller’s supply draws against its limit.',
  strips: 'Every strip, by its condition.',
};

/**
 * HealthPages is the way among Health's four pages at a desk (FX5a, WR28): on all four, Health's own included, in the
 * same place in their header, as pages (the current one marked), not a line of small links.
 */
function HealthPages({ tile }: { tile: Tile }) {
  return (
    <nav className={styles.tileNav} aria-label="Health’s pages">
      {(['controllers', 'frames', 'power', 'strips'] as const).map((t) => (
        <Link key={t} to={t === 'controllers' ? 'workshop' : rowFor(t, null)} className={cx(text.b, styles.tileLink)} current={t === tile}>
          {/* The first page holds the status line, the controllers and the three tiles, under the title "Health": its
              pill says so in a word of its own, not the title again (FX6a, WT35). */}
          {t === 'controllers' ? 'Overview' : TILE_NAMES[t]}
        </Link>
      ))}
    </nav>
  );
}

/** A tile's page at a desk (W4): its figure, key and rows, one open; Power on a controller opens its outputs' bars. */
function DeskTile({ title, tile, row, health, now }: { title: string; tile: Tile; row: string | undefined; health: Health; now: number }) {
  const site = useSite();
  const d = detail(tile, health, site, now);
  return (
    <div className={styles.page} data-health={tile}>
      {/* One header (WS52): the total with its title, over the list it totals; a way back to Health and between the
          details in the page's own header (WS18). Controllers is Health's first screen at a desk. */}
      <PageHeader
        title={title}
        says={TILE_SAYS[tile]}
        figure={<><span className={cx(text.h, text.num)}>{d.figure}</span> {d.word}</>}
        nav={<HealthPages tile={tile} />}
      />
      <div className={styles.tileList}>
        <DetailList d={d} site={site} row={row} />
      </div>
      {/* The lights Calibrate recorded as out, each with "That light works after all", as on the phone (review 5, S4). */}
      {tile === 'strips' && <LightsOut shell="desktop" />}
    </div>
  );
}

export default function DeskHealth({ title, tile, row }: { title: string; tile: Tile | null; row: string | undefined }) {
  const { health, now } = useHealth();
  const site = useSite();
  const link = useLink();
  const [chosen, setChosen] = useState<{ for: string | undefined; id: string | null } | null>(null);
  if (!health) {
    return (
      <div className={styles.page} data-health="loading">
        <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
        <p className={cx(text.b, styles.loading)}>{link.kind === 'lost' ? SAY.cant : 'Reading the controllers…'}</p>
      </div>
    );
  }
  // Frames, Power and Strips are their own pages; Controllers is the signal picture, its row open.
  if (tile && tile !== 'controllers') return <DeskTile title={title} tile={tile} row={row} health={health} now={now} />;
  const d = detail('controllers', health, site, now);
  const open = chosen && chosen.for === row ? chosen.id : health.controllers.some((c) => c.id === row) ? (row ?? null) : null;
  const f = framesTile(health);
  const p = powerTile(health);
  const s = stripsTile(health);
  const lighting = health.controllers.filter((c) => c.state === 'lighting').length;
  return (
    <div className={styles.page} data-health="drawn">
      <PageHeader title={title} says={TILE_SAYS.controllers} nav={<HealthPages tile="controllers" />} />
      {link.kind === 'lost' && (
        <p className={cx(text.b, styles.stale)} role="status">
          {SAY.cant}. {SAY.lastKnown(link.since !== null ? clock(link.since) : 'a moment ago')}
          {link.since !== null ? `, ${age(now - link.since)} old.` : '.'} It can’t tell what the lights are doing now.
        </p>
      )}
      <section className={styles.needs} aria-label="Needs you">
        <NeedCards health={health} now={now} site={site} />
      </section>
      <section className={styles.signals} aria-label="The signal">
        <div className={styles.source} aria-hidden="true">
          <Icon name="looks" />
          <span className={cx(text.h)}>Glowstack</span>
          <span className={cx(text.m)}>drawing {health.frames.fps}/s</span>
        </div>
        <div className={styles.table}>
          {/* The list's heading row; the key sits in it, under "Right now", at the column of the dots it explains (FX6a,
              WT34): the list's own key, not a row of it or a line after it. */}
          <div className={cx(styles.columns)}>
            <span className={text.cap} aria-hidden="true">Controller</span>
            <span className={styles.rightNow}>
              <span className={text.cap} aria-hidden="true">Right now</span>
              <StateKey states={STATE_ORDER.filter((st) => health.controllers.some((c) => c.state === st))} className={styles.key} notLately={health.controllers.some(notLately)} />
            </span>
            <span className={text.cap} aria-hidden="true">Power</span>
            <span className={text.cap} aria-hidden="true">Its strips</span>
          </div>
          {health.controllers.length === 0 ? (
            <p className={cx(text.b, styles.none)}>{d.last?.text}</p>
          ) : (
            <ul className={styles.list} aria-label={`Controllers: ${lighting} of ${health.controllers.length} lighting`}>
              {health.controllers.map((c) => (
                <ControllerRow key={c.id} c={c} health={health} now={now} open={open === c.id} onToggle={() => setChosen({ for: row, id: open === c.id ? null : c.id })} />
              ))}
            </ul>
          )}
          {health.unassigned.strips.length > 0 && (
            // The phone's words and its way: the Strips detail on "Not wired yet" (FX3a, WS50).
            <Link to={rowFor('strips', 'not_wired')} className={cx(styles.unassigned)}>
              <span className={styles.markBox} data-mark-meaning="noController"><Icon name={MARKS.noController.icon} size={18} /></span>
              <span className={cx(text.b, styles.name)}>{noController(health.unassigned.strips.length)}</span>
              <span className={cx(text.m)}>{health.unassigned.lights.toLocaleString('en-US')} lights</span>
              <Icon name="right" size={18} className={styles.chevron} />
            </Link>
          )}
        </div>
      </section>
      <section className={styles.tiles} aria-label="The whole house">
        <Link to={rowFor('frames', null)} className={cx(styles.tile)}>
          <span className={cx(text.m)}>Frames</span>
          <span><span className={cx(text.d2, text.num)}>{f.fps}</span> <span className={cx(text.m)}>a second</span></span>
          <HourLine hour={f.hour} className={styles.hour} />
          <span className={cx(text.m)}>{f.line}</span>
        </Link>
        <Link to={rowFor('power', null)} className={cx(styles.tile)}>
          <span className={cx(text.m)}>Power, whole house</span>
          <span><span className={cx(text.d2, text.num)}>{p.known ? amps(p.drawnMA).replace(' A', '') : '—'}</span> <span className={cx(text.m)}>{p.known ? `of ${amps(p.maxMA)}` : 'amps'}</span></span>
          <Bar share={pct(p.drawnMA, p.maxMA)} held={p.held > 0} />
          <span className={cx(text.m)}>{p.line}</span>
        </Link>
        <Link to={rowFor('strips', null)} className={cx(styles.tile)}>
          <span className={cx(text.m)}>Strips</span>
          <span><span className={cx(text.d2, text.num)}>{s.working}</span> <span className={cx(text.m)}>of {s.of} working</span></span>
          <Bar share={pct(s.working, s.of)} hatched />
          <span className={cx(text.m)}>{s.line}</span>
        </Link>
      </section>
    </div>
  );
}
