// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The palette list (the design's Palette): a list of strips, favorites
// first, the chosen one filled with a check. Each row ends in a star, the
// same 44 px toggle as on Manage looks, and that is how a palette becomes
// a favorite. The star is an action beside its row, never a button inside
// the choice (F6 review 2, N7): the rows are one radio group, the arrows
// move among them, and each star is a toggle of its own after the group in
// the Tab order. A star is this device's (localStorage): it changes no
// light, so it stays live while the link is lost. On a real screen the list is its own sheet, titled with
// the setting's name.
//
// The rows and the stars share one grid's rows (subgrid), so a star stays
// beside its row however the words wrap; the chosen row's fill reaches
// under its star.

import type { Key } from 'react-aria-components';
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import type { Palette } from '../api/types.gen.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { Ribbon } from './Ribbon.tsx';
import type { RGB } from './ledColor.ts';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { vars } from '../styles/vars.ts';
import styles from './PaletteList.module.css';
import { cx } from '../styles/cx.ts';
import { OWN_PALETTE } from './settings.ts';

/** The key of the look's own palette's row: no palette's id begins with #. */
const OWN = '#own';

export { paletteColors, paletteShown } from './palettes.ts';
import { paletteColors, paletteShown } from './palettes.ts';

/** isPalette says whether a written value names this palette (by id or by name, as the engine reads it). */
export const isPalette = (p: Pick<Palette, 'id' | 'name'>, value: unknown): boolean =>
  typeof value === 'string' && (value === p.id || value.toLowerCase() === p.name.toLowerCase());

/** ordered puts the favorites first, each part in the site's order. */
export function ordered<T extends { id: string }>(palettes: readonly T[], favorites: ReadonlySet<string>): T[] {
  return [...palettes.filter((p) => favorites.has(p.id)), ...palettes.filter((p) => !favorites.has(p.id))];
}

export interface PaletteListProps extends Gated {
  label: string;
  palettes: readonly Palette[];
  /** The palette chosen: its id or its name. */
  value: string;
  favorites: ReadonlySet<string>;
  onChange?: (id: string) => void;
  onFavorite?: (id: string, on: boolean) => void;
  /** Draws a state on one row (/kit only). */
  demo?: { id: string; state: Demo } | undefined;
  /**
   * The look's own palette, as its stops (review 4, N1): drawn first, with
   * its strip and OWN_PALETTE for its name, chosen while the value names no
   * palette, with no star. Choosing it changes nothing; choosing a palette
   * below it does.
   */
  own?: readonly { at: number; color: string }[] | undefined;
  /** The look's own colors, its first, second and third, for the palettes made of them (paletteShown). */
  lookColors?: readonly RGB[] | undefined;
}

export function PaletteList({ label, palettes, value, favorites, onChange, onFavorite, demo, own, lookColors, disabled, ...gate }: PaletteListProps) {
  const { isDisabled, reason, report, guard } = useGated({ disabled, ...gate });
  const named = ordered(palettes, favorites);
  const list: Palette[] = own ? [{ id: OWN, name: OWN_PALETTE, stops: [...own] }, ...named] : named;
  const chosen = named.find((p) => isPalette(p, value))?.id ?? (own ? OWN : '');
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <div className={styles.grid} style={vars({ '--n': list.length })}>
          <ToggleButtonGroup
            className={cx(styles.rows)}
            aria-label={label}
            orientation="vertical"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={chosen ? [chosen] : []}
            isDisabled={isDisabled}
            // Reported in the render: a choice runs the handler committed at its event, with the option it pressed (committed.ts).
            onSelectionChange={report('change', (keys: Set<Key>) => {
              const [k] = keys;
              if (k !== undefined && k !== OWN) onChange?.(String(k));
            })}
            {...defined({ 'aria-describedby': describedBy })}
          >
            {list.map((p) => (
              <ToggleButton key={p.id} id={p.id} className={cx(styles.row)} {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })} {...demoAttrs(demo?.id === p.id ? demo.state : undefined)}>
                <span className={styles.slot} aria-hidden="true">
                  {p.id === chosen && <Icon name="check" size={18} />}
                </span>
                <span className={styles.strip}>
                  <Ribbon colors={p.id === OWN ? paletteColors(p) : paletteShown(p, lookColors).colors} width={120} height={28} round off={isDisabled} />
                </span>
                <span className={styles.name}>{p.id === OWN ? p.name : paletteShown(p).name}</span>
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <div className={styles.stars}>
            {list.map((p) =>
              p.id === OWN ? (
                <span key={p.id} className={cx(styles.star, p.id === chosen && styles.onChosen)} aria-hidden="true" />
              ) : (
              <span key={p.id} className={cx(styles.star, p.id === chosen && styles.onChosen)} data-stays-live>
                <IconButton
                  icon="star"
                  label={`Favorite: ${paletteShown(p).name}`}
                  on={favorites.has(p.id)}
                  disabled={disabled ?? null}
                  reasonElsewhere
                  onPress={() => onFavorite?.(p.id, !favorites.has(p.id))}
                />
              </span>
              ),
            )}
          </div>
        </div>
      )}
    </Reasoned>
  );
}

const KEY = 'glowstack.palettes.favorites';

/** loadFavorites reads this device's favorite palettes; none where there is no storage. */
export function loadFavorites(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** saveFavorites keeps this device's favorite palettes. */
export function saveFavorites(f: ReadonlySet<string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...f]));
  } catch {
    // no storage: the stars hold for this visit only
  }
}
