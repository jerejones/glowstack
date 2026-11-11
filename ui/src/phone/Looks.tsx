// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Looks (p-library, p-library-none): a wall of moving thumbnails, each made
// by the real pattern, each with its name and one plain line about how it
// moves, led by the pictogram for the way it travels. Search finds by name
// and tag; the chips are by mood and occasion (the looks' tags), then
// Shows and Build your own (the raw patterns). Opened from a place, the
// title says so ("Looks for Porch"); that chip is the only "where" on the
// screen, and one tap clears it.
//
// Tapping a look starts a try-on: it changes no lights. Nothing on this
// screen changes the lights, so nothing here waits for the connection.

import { useMemo, useState } from 'react';
import type { Pattern, Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { useMine } from '../api/mine.ts';
import { Link } from '../app/Link.tsx';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookThumb } from '../app/Thumb.tsx';
import { pathTo } from '../app/routes.ts';
import { Button } from '../kit/Button.tsx';
import { Chip, ChipRow } from '../kit/Chip.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { TextField } from '../kit/TextField.tsx';
import { WORDS } from '../words.ts';
import { chips, defaultFilter, filterKey, noMatch, pick, type Described, type Filter } from './looks.ts';
import { useSite } from './useSite.ts';
import styles from './Looks.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** The pictogram for each kind of travel (kit/Icon.tsx's six). */
const TRAVEL_ICON: Record<string, IconName> = {
  flow: 'travel-roofline',
  axis: 'travel-sweep',
  plan: 'travel-sweep',
  radial: 'travel-ripple',
  angular: 'travel-around',
  route: 'travel-route',
  index: 'travel-each',
  local: 'travel-each',
};

/** howItMoves is a look's line: the one the house gives it, else the name of the way it travels. */
function howItMoves(l: Described, site: Site | null): { icon: IconName | null; words: string } {
  const travel = site?.travels?.find((t) => t.id === (l.travel || site.default_travel));
  const icon = l.show ? 'play' : travel ? (TRAVEL_ICON[travel.kind] ?? null) : null;
  if (l.line) return { icon, words: l.line };
  if (l.show) return { icon, words: WORDS.aShow };
  return { icon, words: travel ? WORDS.travels(travel.name) : '' };
}

function LookTile({ look, site, on, swap }: { look: Described; site: Site | null; on: string | undefined; swap: boolean }) {
  const line = howItMoves(look, site);
  const to = pathTo('try', {}, { look: look.id, ...(on ? { on } : {}), ...(swap ? { swap: '1' } : {}) });
  return (
    <li className={styles.cell}>
      <Link to={to} className={cx(styles.tile)} aria-label={`${WORDS.tryOnLook(look.name)}${look.favorite ? `, ${WORDS.favorite}` : ''}`}>
        <span className={styles.thumb}>
          <LookThumb of={{ url: look.thumb }} />
          {look.favorite && (
            <span className={styles.star}>
              <Icon name="star" size={14} filled />
            </span>
          )}
        </span>
        <span className={cx(text.b, styles.name)}>{look.name}</span>
        {line.words && (
          <span className={cx(text.m, styles.line)}>
            {line.icon && <Icon name={line.icon} size={14} className={styles.lineIcon} />}
            {line.words}
          </span>
        )}
      </Link>
    </li>
  );
}

function PatternTile({ pattern, on, swap }: { pattern: Pattern; on: string | undefined; swap: boolean }) {
  const to = pathTo('try', {}, { pattern: pattern.id, ...(on ? { on } : {}), ...(swap ? { swap: '1' } : {}) });
  return (
    <li className={styles.cell}>
      <Link to={to} className={cx(styles.tile)} aria-label={WORDS.tryOnLook(pattern.name)}>
        <span className={styles.thumb}>
          <LookThumb of={{ pattern: pattern.id }} />
        </span>
        <span className={cx(text.b, styles.name)}>{pattern.name}</span>
        <span className={cx(text.m, styles.line)}>{WORDS.rawPattern}</span>
      </Link>
    </li>
  );
}

export function Looks({ forPlace }: { forPlace: string | undefined }) {
  const library = useTopic('looks');
  const site = useSite();
  // A try-on is open: the look tapped takes the place of the one in its sentence.
  const swap = Boolean(useMine()?.tryon?.looks?.length);
  const looks = useMemo(() => (library?.looks ?? []) as Described[], [library]);
  const patterns = useMemo(() => (site?.patterns ?? []).filter((p) => !p.show), [site]);
  const [chosen, setChosen] = useState<Filter | null>(null);
  const [query, setQuery] = useState('');
  const filter = chosen ?? defaultFilter(looks);
  const place = forPlace ? (site?.places?.find((p) => p.id === forPlace)?.name ?? null) : null;

  const list = pick(looks, filter, query);
  const pats = filter.kind === 'build' ? patterns.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const empty = library !== undefined && list.length === 0 && pats.length === 0;

  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Heading className={text.d1}>{WORDS.looks}</Heading>
        {forPlace && (
          <Link to={pathTo('looks')} className={cx(text.m, styles.for)} aria-label={WORDS.clearFor(place ?? forPlace)}>
            {WORDS.forPlace(place ?? forPlace)}
            <Icon name="x" size={18} />
          </Link>
        )}
      </header>
      <div className={styles.search}>
        <TextField label={WORDS.searchLooks} placeholder={WORDS.searchLooks} icon="search" value={query} onChange={setQuery} />
        {query && <IconButton icon="x" label={WORDS.clearSearch} className={cx(styles.clear)} onPress={() => setQuery('')} />}
      </div>
      {library === undefined ? (
        <Shape kind="looks" />
      ) : (
        <>
          <div className={styles.chips}>
            <ChipRow label={WORDS.showLooks}>
              {chips(looks, patterns.length).map((c) => (
                <Chip key={c.key} chosen={c.key === filterKey(filter)} onChange={() => setChosen(c.filter)}>
                  {c.label}
                </Chip>
              ))}
            </ChipRow>
          </div>
          {empty ? (
            <NoMatch filter={filter} query={query} total={looks.length} onWider={() => setChosen({ kind: 'all' })} onClear={() => setQuery('')} onBuild={() => setChosen({ kind: 'build' })} />
          ) : (
            <ul className={styles.grid} aria-label={WORDS.looks}>
              {filter.kind === 'build' ? pats.map((p) => <PatternTile key={p.id} pattern={p} on={forPlace} swap={swap} />) : list.map((l) => <LookTile key={l.id} look={l} site={site} on={forPlace} swap={swap} />)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function NoMatch({ filter, query, total, onWider, onClear, onBuild }: { filter: Filter; query: string; total: number; onWider: () => void; onClear: () => void; onBuild: () => void }) {
  const said = query.trim() ? noMatch(filter, query, total) : { title: WORDS.noneHere, line: WORDS.noneHereWhy, wider: `Search all ${total} looks` };
  return (
    <div className={styles.none} role="status">
      <span className={styles.noneIcon}>
        <Icon name="search" size={26} />
      </span>
      <h2 className={cx(text.d2, styles.noneTitle)}>{said.title}</h2>
      <p className={cx(text.b, styles.noneLine)}>{said.line}</p>
      <div className={styles.noneActions}>
        {said.wider && (
          <Button tone="gray" icon="search" block onPress={onWider}>
            {said.wider}
          </Button>
        )}
        {query && (
          <Button tone="quiet" block onPress={onClear}>
            {WORDS.clearTheSearch}
          </Button>
        )}
      </div>
      {filter.kind !== 'build' && (
        <p className={cx(text.m, styles.noneBuild)}>
          {WORDS.orBuild}{' '}
          <Button tone="quiet" size="sm" onPress={onBuild}>
            {WORDS.buildYourOwn}
          </Button>
        </p>
      )}
    </div>
  );
}
