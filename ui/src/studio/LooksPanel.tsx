// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Looks, on the left of the studio (d-studio): the chips, then the looks,
// each a still ribbon of its colors, its name and one line ("On the house
// now" for a look that is), the list scrolling inside the panel and
// ending above its footer under a fade. Click a look to try it on; drag
// one onto the house to choose where as you drop it. Nothing here changes
// the lights: trying on is this screen's own.
//
// Managing looks at a desk (D3c): each look has a menu with the phone's
// actions (Manage looks, app/manage.ts): Rename, Duplicate, Favorite, and
// Delete or Restore original (a config look has neither until it is
// changed here, and says why). Each changes the library only, never the
// lights, and is one step for Undo; Delete and Restore ask first
// (app/LookDialogs.tsx).

import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { act } from '../api/client.ts';
import { AskDialog, RenameDialog, said } from '../app/LookDialogs.tsx';
import { wherePlaces } from '../app/manage.ts';
import { Menu } from '../kit/Overlays.tsx';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { Link } from '../app/Link.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { manageActions, manageLabel } from './manageMenu.ts';
import type { LibraryLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { chips, defaultFilter, filterKey, pick, type Filter } from '../app/looks.ts';
import { LookRibbon } from '../app/Thumb.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { Button } from '../kit/Button.tsx';
import { Chip, ChipRow } from '../kit/Chip.tsx';
import { ListRow } from '../kit/ListRow.tsx';
import { Shape } from '../app/Shape.tsx';
import { WORDS } from './words.ts';
import styles from './LooksPanel.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** No places: one array for every look that is not on. */
const NONE: readonly string[] = [];

/** The type a look carries while it is dragged onto the house. */
export const LOOK_DRAG = 'application/x-glowstack-look';

/**
 * Seen is a look's picture once its row has come into view: a library of
 * hundreds of looks fetches and reads only the pictures someone can see.
 */
function Seen({ url }: { url: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return <span ref={ref}>{seen ? <LookRibbon of={{ url }} width={64} height={34} round={false} /> : <Ribbon colors={[[255, 217, 168]]} width={64} height={34} round={false} off />}</span>;
}


function ItemRow({ look, on, where, disabled, onTry, onDialog }: { look: LibraryLook; on: boolean; where: readonly string[]; disabled: string | null; onTry: (l: LibraryLook) => void; onDialog: (kind: 'rename' | 'delete' | 'restore', l: LibraryLook) => void }) {
  const [error, setError] = useState<string | null>(null);
  // The manage menu's Duplicate and Favorite: one completed action each on the library, no light, naming the look of
  // the row's subject (kind library, decision 31).
  const { id } = useSubjectOf(['library'], 'ItemRow');
  const manageLook = (which: string): Promise<string | null> =>
    which === 'duplicate' ? act('looks.duplicate', { look: id }).outcome.then(said) : act('looks.favorite', { look: id, favorite: !look.favorite }).outcome.then(said);
  const drag = (e: DragEvent) => {
    e.dataTransfer.setData(LOOK_DRAG, look.id);
    e.dataTransfer.setData('text/plain', look.name);
    e.dataTransfer.effectAllowed = 'copy';
  };
  return (
    <li className={styles.item} draggable={disabled === null} onDragStart={drag} data-look={look.id}>
      <div className={styles.itemRow}>
        <span className={styles.itemMain} data-try>
          <ListRow name={look.name} sub={on ? WORDS.onTheHouseNow : look.line} picture={<Seen url={look.thumb} />} arrow={false} disabled={disabled} reasonElsewhere onPress={() => onTry(look)} />
        </span>
        <span className={styles.itemMenu} data-manage-menu>
          <Menu
            label={manageLabel(look.name)}
            title={look.name}
            actions={manageActions(look, where)}
            changesLights
            reasonElsewhere
            onAction={(which) => {
              setError(null);
              if (which === 'rename' || which === 'delete' || which === 'restore') onDialog(which, look);
              else void manageLook(which).then(setError);
            }}
          />
        </span>
      </div>
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** A look's row is drawn again only when what it shows changes. */
const Item = memo(ItemRow);

export const LooksPanel = memo(function LooksPanel({ forName, manage = false, placeWhy = null, onTry, disabled, adding = false, onDoneAdding }: { forName: string | null; /** Opened as Manage looks (S10): titled so, and says where managing is done. */ manage?: boolean; placeWhy?: { words: string; to: string | null } | null; onTry: (look: LibraryLook) => void; disabled: string | null; adding?: boolean; onDoneAdding?: () => void }) {
  const library = useTopic('looks');
  const house = useTopic('house');
  const looks = useMemo(() => library?.looks ?? [], [library]);
  const [chosen, setChosen] = useState<Filter | null>(null);
  const filter = chosen ?? defaultFilter(looks);
  const on = new Set((house?.looks ?? []).map((l) => l.look).filter(Boolean));
  const list = pick(looks, filter, '');
  const [dialog, setDialog] = useState<{ kind: 'rename' | 'delete' | 'restore'; look: LibraryLook } | null>(null);
  // Stable, so a look's row is drawn again only when the look changes (the studio draws this panel on every focus move).
  // Where each look is on, once per change of the house, so each row's list is the same array until then.
  const whereOf = useMemo(() => new Map(looks.map((l) => [l.id, wherePlaces(l.id, house?.looks)])), [looks, house]);
  const onDialog = useCallback((kind: 'rename' | 'delete' | 'restore', look: LibraryLook) => setDialog({ kind, look }), []);
  // The studio's chips: Build your own is the phone's Looks tab's until the desk has a way to name a new look.
  const row = chips(looks, 0).map((c) => (c.key === 'all' ? { ...c, label: WORDS.allN(looks.length) } : c));

  return (
    <section className={styles.panel} aria-labelledby="looks-title" data-panel="looks">
      <div className={styles.head}>
        <h2 id="looks-title" className={cx(text.d2, styles.title)}>
          {adding ? WORDS.tryAnother : manage ? WORDS.manageLooks : forName ? WORDS.looksFor(forName) : WORDS.looks}
        </h2>
        {adding && onDoneAdding && <IconButton icon="x" label={WORDS.close} onPress={onDoneAdding} />}
      </div>
      {manage && !adding && (
        <p className={cx(text.m, styles.placeWhy)} data-manage-line>
          {WORDS.manageLine}
        </p>
      )}
      {/* The chosen place's lights not all showing: said here, where the choice is, with its light path (S1). */}
      {!adding && placeWhy && (
        <p className={cx(text.m, styles.placeWhy)} data-place-why>
          {placeWhy.words}{' '}
          {placeWhy.to && (
            <Link to={placeWhy.to} className={cx(styles.whyLink)} aria-label={WORDS.whyOf(forName ?? '')}>
              {WORDS.why}
            </Link>
          )}
        </p>
      )}
      {library === undefined ? (
        <Shape kind="list" />
      ) : (
        <>
          <div className={styles.chips}>
            <ChipRow label={WORDS.showLooks}>
              {row.map((c) => (
                <Chip key={c.key} chosen={c.key === filterKey(filter)} onChange={() => setChosen(c.filter)}>
                  {c.label}
                </Chip>
              ))}
            </ChipRow>
          </div>
          <div className={styles.listWrap}>
            <ul className={styles.list} aria-label={WORDS.looks}>
              {list.map((l) => (
                <Subject key={l.id} kind="library" id={l.id}>
                  <Item look={l} on={on.has(l.id)} where={whereOf.get(l.id) ?? NONE} disabled={disabled} onTry={onTry} onDialog={onDialog} />
                </Subject>
              ))}
            </ul>
            <div className={styles.fade} aria-hidden="true" />
          </div>
          <div className={styles.foot}>
            <span className={cx(text.m, styles.hint)}>{disabled ?? (adding ? WORDS.clickToAdd : WORDS.clickToTry)}</span>
            {filter.kind !== 'all' && (
              <Button tone="quiet" size="sm" trail="right" className={styles.all} onPress={() => setChosen({ kind: 'all' })}>
                {WORDS.allN(looks.length)}
              </Button>
            )}
          </div>
        </>
      )}
      {dialog?.kind === 'rename' && (
        <Subject kind="library" id={dialog.look.id}>
          <RenameDialog look={dialog.look} onDone={() => setDialog(null)} />
        </Subject>
      )}
      {(dialog?.kind === 'delete' || dialog?.kind === 'restore') && (
        <Subject kind="library" id={dialog.look.id}>
          <AskDialog kind={dialog.kind} look={dialog.look} on={wherePlaces(dialog.look.id, house?.looks)} onDone={() => setDialog(null)} />
        </Subject>
      )}
    </section>
  );
});
