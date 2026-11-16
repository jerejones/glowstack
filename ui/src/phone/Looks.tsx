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

import { nameOf } from '../app/placeAddress.ts';
import { useMemo, useState } from 'react';
import { ListBox, ListBoxItem } from 'react-aria-components';
import type { Pattern } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { useMine } from '../api/mine.ts';
import { Link } from '../app/Link.tsx';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { LookThumb } from '../app/Thumb.tsx';
import { pathTo } from '../app/routes.ts';
import { lookRef } from '../app/lookRef.ts';
import { navigate } from '../app/router.ts';
import { Button } from '../kit/Button.tsx';
import { Chip, ChipRow } from '../kit/Chip.tsx';
import { Icon, type IconName } from '../kit/Icon.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { TextField } from '../kit/TextField.tsx';
import { count, WORDS } from '../words.ts';
import { chips, defaultFilter, filterKey, noMatch, pick, type Described, type Filter } from '../app/looks.ts';
import { useSite } from '../app/useSite.ts';
import { TRAVEL_ICON } from './adjust.ts';
import styles from './Looks.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';


// This screen's own words (it loads after the first paint; words.ts is in it).
const SAY = {
  manage: 'Manage',
  addingTo: (name: string) => `To try with ${name}`,
  stopAdding: 'Back to the try-on, adding nothing',
};

/** howItMoves is a look's line, led by the pictogram for the way it travels (a show's is play). */
function howItMoves(l: Described): { icon: IconName | null; words: string } {
  const icon = l.travel_kind === 'show' ? 'play' : (TRAVEL_ICON[l.travel_kind as keyof typeof TRAVEL_ICON] ?? null);
  return { icon: l.moves || l.travel_kind === 'show' ? icon : null, words: l.line };
}

function LookTile({ look, on, swap }: { look: Described; on: string | undefined; swap: Record<string, string> }) {
  const line = howItMoves(look);
  const to = pathTo('try', {}, { ...lookRef(look), ...(on ? { on } : {}), ...swap });
  return (
    <ListBoxItem id={look.id} href={to} textValue={look.name} className={cx(styles.tile)} aria-label={`${WORDS.tryOnLook(look.name)}${look.favorite ? `, ${WORDS.favorite}` : ''}`}>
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
    </ListBoxItem>
  );
}

function PatternTile({ pattern, on, swap }: { pattern: Pattern; on: string | undefined; swap: Record<string, string> }) {
  const to = pathTo('try', {}, { pattern: pattern.id, ...(on ? { on } : {}), ...swap });
  return (
    <ListBoxItem id={`pattern:${pattern.id}`} href={to} textValue={pattern.name} className={cx(styles.tile)} aria-label={WORDS.tryOnLook(pattern.name)}>
        <span className={styles.thumb}>
          <LookThumb of={{ pattern: pattern.id }} />
        </span>
        <span className={cx(text.b, styles.name)}>{pattern.name}</span>
        <span className={cx(text.m, styles.line)}>{WORDS.rawPattern}</span>
    </ListBoxItem>
  );
}

/**
 * Looks. Opened from a try-on's look (?swap=: which sentence), the look
 * tapped takes that sentence's look; from "Try another look with it"
 * (?add=1), it is added as a sentence of its own. A try-on open and
 * neither asked: the look tapped takes the first sentence's look.
 */
export function Looks({ forPlace, add = false, swap: swapItem }: { forPlace: string | undefined; add?: boolean; swap?: string | undefined }) {
  const library = useTopic('looks');
  const site = useSite();
  const tried = useMine()?.tryon?.looks ?? [];
  const adding = add && tried.length > 0;
  const swap: Record<string, string> = adding ? { add: '1' } : tried.length > 0 ? { swap: swapItem ?? '1' } : {};
  const looks = useMemo(() => (library?.looks ?? []) as Described[], [library]);
  const patterns = useMemo(() => (site?.patterns ?? []).filter((p) => !p.show), [site]);
  const [chosen, setChosen] = useState<Filter | null>(null);
  const [query, setQuery] = useState('');
  const filter = chosen ?? defaultFilter(looks);
  // One place or a set made at a desk (app/placeAddress.ts, FX7 review 1, M3): named as the server names it.
  const place = nameOf(forPlace, site);

  const list = pick(looks, filter, query);
  const pats = filter.kind === 'build' ? patterns.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const empty = library !== undefined && list.length === 0 && pats.length === 0;

  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Heading className={text.d1}>{WORDS.looks}</Heading>
        <span className={styles.manage}>
          <Button tone="quiet" size="sm" onPress={() => navigate(pathTo('looks-manage'))}>
            {SAY.manage}
          </Button>
        </span>
        {adding && (
          <Link to={pathTo('try')} className={cx(text.m, styles.for, styles.adding)} aria-label={SAY.stopAdding}>
            {SAY.addingTo(tried[0]?.name ?? '')}
            <Icon name="x" size={18} />
          </Link>
        )}
        {forPlace && (
          <Link to={pathTo('looks', {}, adding ? { add: '1' } : {})} className={cx(text.m, styles.for)} aria-label={WORDS.clearFor(place ?? forPlace)}>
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
            <ChipRow label={WORDS.showLooks} things={WORDS.filters}>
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
            // One Tab stop for the wall: the arrow keys move from look to look in it (React Aria's list box, in a grid),
            // Enter opens the one with focus, and Tab goes on past it. Announced as one list of looks, two side by side
            // two items of it, never one-cell rows (FX1b, P44).
            <ListBox layout="grid" className={cx(styles.grid)} aria-label={WORDS.looks}>
              {filter.kind === 'build' ? pats.map((p) => <PatternTile key={p.id} pattern={p} on={forPlace} swap={swap} />) : list.map((l) => <LookTile key={l.id} look={l} on={forPlace} swap={swap} />)}
            </ListBox>
          )}
        </>
      )}
    </div>
  );
}

function NoMatch({ filter, query, total, onWider, onClear, onBuild }: { filter: Filter; query: string; total: number; onWider: () => void; onClear: () => void; onBuild: () => void }) {
  // No looks kept at all: what the screen is for, and the next step (the raw patterns).
  const said = total === 0 && filter.kind !== 'build' ? { title: WORDS.noLooksYet, line: WORDS.noLooksYetWhy, wider: null } : query.trim() ? noMatch(filter, query, total) : { title: WORDS.noneHere, line: WORDS.noneHereWhy, wider: `Search all ${count(total)} looks` };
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
