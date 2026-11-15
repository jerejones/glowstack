// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A tile's detail (W1; p-health-detail, p-health-detail-down): one screen
// for all four tiles. The back arrow to the Workshop, the tile's name and
// its figure, the key where the list has marks, and a list with one row
// open at a time. A needs-you card opens it with its row open (?row=).
// Nothing on it changes the lights or switches a controller's power: the
// one switch, "Expected to be off", is a note (MarkSwitch).
//
// The rows (health.ts, detail) say what is known. A controller that stopped
// answering leads with when it last answered and gives its figures "then";
// its strips are "Strips it feeds", with "Light state unknown": nothing here
// says they are dark.

import { Subject } from '../kit/subject.ts';
import { useState } from 'react';
import { Button } from 'react-aria-components';
import { Link } from '../app/Link.tsx';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSite } from '../app/useSite.ts';
import { Icon } from '../kit/Icon.tsx';
import { MARKS } from '../kit/marks.ts';
import type { Site } from '../api/types.gen.ts';
import { detail, notLately, openRow, rowWords, TILE_NAMES, type Detail, type Line, type Row, type Tile } from './health.ts';
import { Phrases } from './Phrases.tsx';
import { MarkSwitch } from './MarkSwitch.tsx';
import { LightsOut } from './calibrate/LightsOut.tsx';
import { StateKey, StateMark } from './Marks.tsx';
import { useHealth } from './useHealth.ts';
import { WhereSet } from './WhereSet.tsx';
import styles from './Health.module.css';
import text from '../styles/type.module.css';
import read from './Read.module.css';
import { cx } from '../styles/cx.ts';
import { count } from '../words.ts';
import { vars } from '../styles/vars.ts';

/** wiringFor is the Wiring view on a controller or a strip. */
export function wiringFor(q: { controller?: string; strip?: string }): string {
  const p = new URLSearchParams(q as Record<string, string>).toString();
  return `workshop/views/wiring${p ? `?${p}` : ''}`;
}

/**
 * Names, one to a line (FX6a, WT17): each strip a link of its own with its whole target, no comma beside it; "and N
 * more" the last line. On the phone each is tapped, and a wrapped line of links left commas standing alone.
 */
function Names({ names, more, links, moreTo }: { names: string[]; more: number; links?: ((i: number) => string) | undefined; moreTo?: string | undefined }) {
  return (
    <ul className={styles.names} data-names>
      {names.map((n, i) => (
        <li key={`${n}:${i}`} className={styles.name}>
          {links ? (
            <Link to={links(i)} className={cx(styles.nameLink)}>
              {n}
            </Link>
          ) : (
            n
          )}
        </li>
      ))}
      {more > 0 && (
        <li className={styles.name}>
          {moreTo ? (
            <Link to={moreTo} className={cx(styles.nameLink)}>
              and {more} more
            </Link>
          ) : (
            `and ${more} more`
          )}
        </li>
      )}
    </ul>
  );
}

export function Lines({ lines, stripLinks, moreTo }: { lines: readonly Line[]; stripLinks?: ((i: number) => string) | undefined; moreTo?: string | undefined }) {
  return (
    <dl className={styles.lines}>
      {lines.map((l) => (l.list ? (
        // A list of strips: rows, left-aligned, each an ordinary link to its card (FX3a, WS19).
        <div key={l.label} className={cx(styles.line, styles.listLine)}>
          <dt className={styles.helpLabel}>{l.label}</dt>
          <dd className={styles.stripList}>
            {l.list.map((g, gi) => (
              <div key={g.name ?? gi} className={styles.stripGroup}>
                {/* A place's heading says how many of its strips are in the list (FX5a, WR27). */}
                {g.name && <span className={cx(text.cap, styles.groupName)}>{g.name} · {g.items.length === 1 ? '1 strip' : `${count(g.items.length)} strips`}</span>}
                <ul className={styles.stripRows}>
                  {g.items.map((it) => (
                    <li key={it.i}>{stripLinks ? <Link to={stripLinks(it.i)} className={cx(text.m, styles.stripLink)}>{it.name}</Link> : <span className={text.m}>{it.name}</span>}</li>
                  ))}
                </ul>
              </div>
            ))}
          </dd>
        </div>
      ) : l.where ? (
        // Where a setting is made, under the steps (FX6a, WT7): quieter, headed, with the files' names.
        <div key={l.label} className={cx(styles.line, styles.whereLine)} data-where>
          <dt className={cx(text.cap, styles.whereHead)}>{l.label}</dt>
          <dd className={cx(text.m, styles.help)}>{l.value}</dd>
        </div>
      ) : l.help ? (
        // Help text (WS25): under the line it explains, ordinary weight, left-aligned; its label is for assistive technology.
        <div key={l.label} className={cx(styles.line, styles.helpLine)} data-help>
          <dt className={styles.helpLabel}>{l.label}</dt>
          <dd className={cx(text.m, read.read, styles.help)}>{l.value}</dd>
        </div>
      ) : (
        <div key={l.label} className={cx(styles.line, l.bar && styles.withBar)}>
          <dt className={cx(text.b, styles.lineLabel)}>{l.label}</dt>
          <dd className={cx(text.b, styles.lineValue, l.quiet && styles.then)}>
            {l.bar?.held && <Icon name="bolt" size={18} className={styles.bolt} />}
            {l.names ? <Names names={l.names.names} more={l.names.more} links={stripLinks} moreTo={moreTo} /> : l.value}
          </dd>
          {l.bar && (
            <span className={styles.bar} aria-hidden="true">
              <span className={cx(styles.fill, l.bar.held && styles.held)} style={vars({ '--share': `${Math.round(l.bar.share * 1000) / 10}%` })} />
            </span>
          )}
        </div>
      )))}
    </dl>
  );
}

function RowView({ row, open, onToggle, site }: { row: Row; open: boolean; onToggle: () => void; site: Site | null }) {
  const c = row.controller;
  const stripIds = (row.strips ?? c?.strips ?? []).map((k) => site?.strips?.[k]?.id ?? '');
  // A strip's name opens its card in the Wiring view; "and N more" opens the view on the controller.
  const stripLinks = stripIds.length > 0 ? (i: number) => wiringFor({ strip: stripIds[i] ?? '' }) : undefined;
  const id = `row-${row.id}`;
  // One short value on the right; the value's other parts join the line, each part kept whole (FX5a, WR15).
  const words = rowWords(row.line, row.value?.text ?? null);
  return (
    <li className={cx(styles.row, open && styles.open)} data-row={row.id} data-open={open || undefined}>
      <Button className={cx(styles.rowHead)} aria-expanded={open} aria-controls={id} onPress={onToggle}>
        {row.state ? <StateMark state={row.state} /> : <span className={styles.noMark} />}
        <span className={styles.rowWords}>
          <span className={cx(text.h, styles.rowName)}>{row.name}</span>
          <span className={cx(text.b, styles.rowLine, row.state === 'not_answering' && styles.warn)}><Phrases parts={words.line} /></span>
        </span>
        {row.value && (
          <span className={cx(text.b, styles.rowValue)}>
            {row.value.held && <Icon name="bolt" size={18} className={styles.bolt} />}
            {words.value}
          </span>
        )}
        <Icon name={open ? 'up' : 'down'} size={18} className={styles.chevron} />
      </Button>
      {open && (
        <div id={id} className={styles.rowBody}>
          <Lines lines={row.lines} stripLinks={stripLinks} moreTo={c ? wiringFor({ controller: c.id }) : undefined} />
          {c && (c.can_mark || c.expected) && (
            <Subject key={c.id} kind="controller" id={c.id}>
              <MarkSwitch controller={c} />
            </Subject>
          )}
          {c && (
            <Link to={wiringFor({ controller: c.id })} className={cx(text.b, styles.seeIt)}>
              <Icon name="view" size={18} />
              See it in the Wiring view
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

/** DetailList is a tile's key and rows, one open at a time, the address's row first: the phone's detail screen and the desk's tile pages draw it. */
export function DetailList({ d, site, row }: { d: Detail; site: Site | null; row: string | undefined }) {
  const [chosen, setChosen] = useState<{ for: string | undefined; id: string | null } | null>(null);
  // The row the address names opens first; one row is open at a time.
  const open = chosen && chosen.for === row ? chosen.id : openRow(d, row);
  return (
    <>
      <StateKey states={d.key} className={styles.key} notLately={d.rows.some((r) => !!r.controller && notLately(r.controller))} />
      <ul className={styles.rows} data-detail={d.tile}>
        {d.rows.map((r) => (
          <RowView key={r.id} row={r} site={site} open={open === r.id} onToggle={() => setChosen({ for: row, id: open === r.id ? null : r.id })} />
        ))}
        {d.last && (
          <li className={cx(styles.row, styles.lastRow)}>
            {d.last.to ? (
              <Link to={d.last.to} className={cx(text.b, styles.lastLink)}>
                {d.last.mark && <span className={styles.markBox} data-mark-meaning={d.last.mark}><Icon name={MARKS[d.last.mark].icon} size={18} /></span>}
                <span className={styles.rowWords}>{d.last.text}</span>
                <Icon name="right" size={18} className={styles.chevron} />
              </Link>
            ) : (
              <p className={cx(text.b, styles.lastText)}>{d.last.text}</p>
            )}
            {d.last.help && <p className={cx(text.m, read.read, styles.help, styles.lastHelp)} data-help>{d.last.help}</p>}
            {d.last.where && <WhereSet className={styles.lastHelp}>{d.last.where}</WhereSet>}
          </li>
        )}
      </ul>
    </>
  );
}

export function HealthDetail({ tile, row }: { tile: Tile; row: string | undefined }) {
  const { health, now } = useHealth();
  const site = useSite();
  const d = health ? detail(tile, health, site, now) : null;
  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Link to="workshop" className={cx(styles.back)} aria-label="Back to the Workshop">
          <Icon name="left" />
        </Link>
        <div className={styles.titles}>
          <span className={cx(text.cap)}>Health</span>
          <Heading className={cx(text.d2, styles.title)}>{TILE_NAMES[tile]}</Heading>
        </div>
        {d && (
          <span className={styles.figure}>
            <span className={cx(text.d2, text.num)}>{d.figure}</span>
            <span className={cx(text.b, styles.word)}>{d.word}</span>
          </span>
        )}
      </header>
      {!d ? <Shape kind="list" /> : <DetailList key={tile} d={d} site={site} row={row} />}
      {/* The lights Calibrate recorded as out, each with "That light works after all" (WP17, N2). */}
      {tile === 'strips' && <LightsOut shell="phone" />}
    </div>
  );
}
