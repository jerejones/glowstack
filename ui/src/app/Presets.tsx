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

import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { act } from '../api/client.ts';
import { AskDialog, RenameDialog, said } from './LookDialogs.tsx';
import { wherePlaces } from './manage.ts';
import { Menu } from '../kit/Overlays.tsx';
import { Link } from './Link.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { manageActions, manageLabel } from './manageMenu.ts';
import { onWords } from './looks.ts';
import type { LibraryLook, Pattern } from '../api/model.ts';
import type { ThumbOf } from '../api/thumbs.ts';
import { useTopic } from '../api/useTopic.ts';
import { chips, defaultFilter, filterKey, LOOK_DRAG, noMatch, pick, type Filter } from './looks.ts';
import { TextField } from '../kit/TextField.tsx';
import { count, WORDS as SAY } from '../words.ts';
import { LookRibbon } from './Thumb.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { Button } from '../kit/Button.tsx';
import { Chip, ChipRow } from '../kit/Chip.tsx';
import { startFor } from '../kit/chipRow.ts';
import { ListRow } from '../kit/ListRow.tsx';
import { Shape } from './Shape.tsx';
import { WORDS } from './deskWords.ts';
import styles from './Presets.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** The kit's chip row's fade at an edge with more (kit/Chip.tsx, --fade-l and --fade-r). */
const CHIP_FADE = 44;

/** No places: one array for every look that is not on. */
const NONE: readonly string[] = [];

/**
 * Seen is a look's picture once its row has come into view: a library of
 * hundreds of looks fetches and reads only the pictures someone can see.
 */
function Seen({ of }: { of: ThumbOf }) {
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
  return <span ref={ref}>{seen ? <LookRibbon of={of} width={64} height={34} round={false} /> : <Ribbon colors={[[255, 217, 168]]} width={64} height={34} round={false} off />}</span>;
}


function ItemRow({ look, on, where, disabled, own, onTry, onDialog, onEdit, within }: { within: { el: Element; width: number } | null; look: LibraryLook; on: string | null; where: readonly string[]; disabled: string | null; own: string | null; onTry: (l: LibraryLook) => void; onDialog: (kind: 'rename' | 'delete' | 'restore', l: LibraryLook) => void; onEdit: ((l: LibraryLook) => void) | undefined }) {
  const [error, setError] = useState<string | null>(null);
  // The manage menu's Duplicate and Favorite: one completed action each on the library, no light, naming the row's look.
  const id = look.id;
  const manageLook = (which: string): Promise<string | null> =>
    which === 'duplicate' ? act('looks.duplicate', { look: id }).outcome.then(said) : act('looks.favorite', { look: id, favorite: !look.favorite }).outcome.then(said);
  const drag = (e: DragEvent) => {
    e.dataTransfer.setData(LOOK_DRAG, look.id);
    e.dataTransfer.setData('text/plain', look.name);
    e.dataTransfer.effectAllowed = 'copy';
  };
  return (
    <li className={styles.item} draggable={disabled === null && own === null} onDragStart={drag} data-look={look.id}>
      <div className={styles.itemRow}>
        <span className={styles.itemMain} data-try>
          {/* The panel's one reason is drawn in its foot; a reason of this look's own (own: the show editor's) is the row's
              own second line, inside its row, so it cannot be read as the next row's (FX4, T31). */}
          <ListRow name={look.name} sub={own ?? on ?? look.line} picture={<Seen of={{ url: look.thumb }} />} arrow={false} disabled={disabled ?? own} reasonElsewhere onPress={() => onTry(look)} />
        </span>
        {/* A show is a look (the design's Looks: "Shows are looks, so they are here too"); at a desk it also opens in the show editor (WP20). */}
        {look.show && onEdit && (
          <span className={styles.edit}>
            {/* A visible word and its full name on hover and focus (FX4, T13); its own icon, not Settings' sliders nor Rename's pencil (T14). */}
            <span title={WORDS.editShow(look.name)}>
              <Button tone="quiet" size="sm" icon="layers" label={WORDS.editShow(look.name)} onPress={() => onEdit(look)}>
                {WORDS.edit}
              </Button>
            </span>
          </span>
        )}
        <span className={styles.itemMenu} data-manage-menu>
          <Menu
            within={within}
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

/**
 * Empty is what an empty list says: no looks kept at all (start from a raw pattern), nothing under this chip, or nothing
 * that matches the search, with the wider search and the way to Build your own where there is one.
 */
function Empty({ filter, query, total, build, onWider, onClear, onBuild }: { filter: Filter; query: string; total: number; build: boolean; onWider: () => void; onClear: () => void; onBuild: () => void }) {
  const said =
    total === 0 && filter.kind !== 'build'
      ? { title: SAY.noLooksYet, line: build ? SAY.noLooksYetWhy : null, wider: null }
      : query.trim()
        ? noMatch(filter, query, total)
        : { title: SAY.noneHere, line: SAY.noneHereWhy, wider: filter.kind === 'all' ? null : `Search all ${count(total)} looks` };
  return (
    <div className={styles.empty} role="status" data-looks-empty>
      <p className={cx(text.b, styles.emptyTitle)}>{said.title}</p>
      {said.line && <p className={cx(text.m, styles.emptyLine)}>{said.line}</p>}
      <div className={styles.emptyActions}>
        {said.wider && (
          <Button tone="gray" size="sm" icon="search" onPress={onWider}>
            {said.wider}
          </Button>
        )}
        {query && (
          <Button tone="quiet" size="sm" onPress={onClear}>
            {SAY.clearTheSearch}
          </Button>
        )}
        {build && filter.kind !== 'build' && (
          <Button tone="quiet" size="sm" icon="plus" onPress={onBuild}>
            {SAY.buildYourOwn}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A look's row is drawn again only when what it shows changes. */
const Item = memo(ItemRow);

export const Presets = memo(function Presets({
  forName,
  manage = false,
  placeWhy = null,
  onTry,
  disabled,
  adding = false,
  onDoneAdding,
  reasonFor,
  hint,
  head,
  onEdit,
  onNew,
  only,
  title = true,
  footLine = true,
  filterLabel = false,
  search = false,
  patterns,
  onTryPattern,
}: {
  forName: string | null;
  /** Opened as Manage looks (S10): titled so, and says where managing is done. */
  manage?: boolean;
  /** The chosen place's lights not all showing, with its light path (S1). */
  placeWhy?: { words: string; to: string | null } | null;
  /** A look pressed: tried on. from says where it was pressed (the shows, FX2c: the try-on's Discard comes back there). */
  onTry: (look: LibraryLook, from?: 'shows') => void;
  disabled: string | null;
  adding?: boolean;
  onDoneAdding?: () => void;
  /** Why one look cannot be used here (the show editor's: it contains the show), or null. */
  reasonFor?: ((look: LibraryLook) => string | null) | undefined;
  /** The foot's line, where a press does something else than try on (the show editor adds a cue). */
  hint?: string | undefined;
  /** More under the title (the show editor's row to add to). */
  head?: ReactNode;
  /** The studio's: a show's row opens it in the show editor (WP20). */
  onEdit?: ((look: LibraryLook) => void) | undefined;
  /** The studio's: "New show", in the panel's footer, opens the show editor on a new show (WP20). */
  onNew?: (() => void) | undefined;
  /** Opened on the shows (FX4, T35: the show editor's "Shows", and leaving it for the studio it came from). */
  only?: 'shows' | undefined;
  /** Its title drawn (FX2c, the show editor's TB9: the editor's toolbar already says "Looks"). Default: drawn. */
  title?: boolean;
  /** The foot's sentence ("Click a look to try it on", or hint) drawn; the foot's buttons and the panel's reason are
   *  drawn either way (FX2c, the show editor's TB16). Default: drawn. */
  footLine?: boolean;
  /** The filter row's own label drawn in its line ("Show"), taking no height (the show editor's TB16, FX4b review 1,
   *  S3: both of its rows labelled). Default: not drawn, as before. */
  filterLabel?: boolean;
  /** The search field over the chips (the Looks page's): finds by name and tag, whatever the chip. Default: none. */
  search?: boolean;
  /** The raw patterns, under the "Build your own" chip (the Looks page's), each tried on at its defaults by onTryPattern. */
  patterns?: readonly Pattern[] | undefined;
  onTryPattern?: ((p: Pattern) => void) | undefined;
}) {
  const library = useTopic('looks');
  const house = useTopic('house');
  const looks = useMemo(() => library?.looks ?? [], [library]);
  const [chosen, setChosen] = useState<Filter | null>(only === 'shows' ? { kind: 'shows' } : null);
  // Asked for the shows again (an address with only=shows), the panel shows them.
  useEffect(() => {
    if (only === 'shows') setChosen({ kind: 'shows' });
  }, [only]);
  const [query, setQuery] = useState('');
  const filter = chosen ?? defaultFilter(looks);
  const raw = onTryPattern ? (patterns ?? []) : [];
  // A look pressed is tried with where it was pressed: the shows (FX2c, TB10). Each row's onTry is this one.
  const shows = filter.kind === 'shows';
  const tryHere = useCallback((l: LibraryLook) => onTry(l, shows ? 'shows' : undefined), [onTry, shows]);
  // The chosen chip is kept in view in its row (FX2c, TB17; review 1, M3), by the row's own measured layout, as the kit's
  // ladder keeps its chosen rung (kit/Ladder.tsx, startFor): whole and clear of both fades, landing on a chip's start.
  // Again whenever the layout changes: the panel's width (a window resized), any chip's size (the fonts arriving, the
  // text size), and the row's own width, which its arrows change as it scrolls (kit/Chip.tsx), while the row is where
  // this put it; a row the person has scrolled away is left there until the layout changes again. Never from under a
  // chip the keyboard is on that is not the chosen one (a roving row's arrows move the keyboard, not the choice).
  const chipsRef = useRef<HTMLDivElement>(null);
  const drawn = library !== undefined;
  const chosenKey = filterKey(filter);
  const rowKeys = useMemo(() => chips(looks, raw.length).map((c) => c.key).join('\n'), [looks, raw.length]);
  useEffect(() => {
    const box = chipsRef.current;
    const scroller = box?.querySelector<HTMLElement>('[role="group"]');
    if (!drawn || !box || !scroller) return;
    let ours: number | null = null;
    const show = () => {
      const all = [...scroller.querySelectorAll<HTMLElement>('button')];
      const at = all.findIndex((x) => x.getAttribute('aria-pressed') === 'true');
      if (at < 0) return;
      const a = document.activeElement;
      if (a instanceof HTMLElement && scroller.contains(a) && a !== all[at]) return;
      const v = scroller.getBoundingClientRect();
      const chips = all.map((x) => {
        const r = x.getBoundingClientRect();
        return { start: r.left - v.left + scroller.scrollLeft, end: r.right - v.left + scroller.scrollLeft };
      });
      scroller.scrollLeft = startFor(chips, at, scroller.clientWidth, CHIP_FADE, CHIP_FADE);
      ours = scroller.scrollLeft;
    };
    const away = () => ours !== null && Math.abs(scroller.scrollLeft - ours) > 1;
    const sizes = new ResizeObserver((seen) => {
      if (seen.some((e) => e.target !== scroller) || !away()) show();
    });
    sizes.observe(box);
    sizes.observe(scroller);
    for (const c of scroller.querySelectorAll('button')) sizes.observe(c);
    show();
    return () => sizes.disconnect();
  }, [drawn, chosenKey, rowKeys]);
  // The panel's element: a look's menu opens inside it (S66).
  const [panelEl, setPanelEl] = useState<HTMLElement | null>(null);
  const [panelW, setPanelW] = useState(0);
  useEffect(() => {
    if (!panelEl) return;
    const ro = new ResizeObserver(([e]) => setPanelW(e?.contentRect.width ?? 0));
    ro.observe(panelEl);
    return () => ro.disconnect();
  }, [panelEl]);
  const within = useMemo(() => (panelEl && panelW > 0 ? { el: panelEl, width: panelW } : null), [panelEl, panelW]);
  // What each library look is on the house (S38): shown, or on and hidden everywhere under a newer look.
  const on = new Map<string, string>();
  for (const id of new Set((house?.looks ?? []).map((l) => l.look).filter(Boolean))) {
    const words = onWords((house?.looks ?? []).filter((l) => l.look === id), { on: WORDS.onTheHouseNow, hidden: WORDS.onHidden });
    if (words) on.set(id, words);
  }
  const list = pick(looks, filter, query);
  const wanted = query.trim().toLowerCase();
  const pats = filter.kind === 'build' ? raw.filter((p) => p.name.toLowerCase().includes(wanted)) : [];
  const empty = library !== undefined && list.length === 0 && pats.length === 0;
  const [dialog, setDialog] = useState<{ kind: 'rename' | 'delete' | 'restore'; look: LibraryLook } | null>(null);
  // Stable, so a look's row is drawn again only when the look changes (the studio draws this panel on every focus move).
  // Where each look is on, once per change of the house, so each row's list is the same array until then.
  const whereOf = useMemo(() => new Map(looks.map((l) => [l.id, wherePlaces(l.id, house?.looks)])), [looks, house]);
  const onDialog = useCallback((kind: 'rename' | 'delete' | 'restore', look: LibraryLook) => setDialog({ kind, look }), []);
  // The chips: Build your own where the screen has the raw patterns to try (the Looks page's).
  const row = chips(looks, raw.length).map((c) => (c.key === 'all' ? { ...c, label: WORDS.allN(looks.length) } : c));

  return (
    <section ref={setPanelEl} className={styles.panel} {...(title ? { 'aria-labelledby': 'looks-title' } : { 'aria-label': adding ? WORDS.tryAnother : manage ? WORDS.manageLooks : forName ? WORDS.looksFor(forName) : WORDS.looks })} data-panel="looks">
      {/* Its title, unless the screen it is on says it already (FX2c: the show editor's toolbar); its Close stays. */}
      {(title || (adding && onDoneAdding)) && (
        <div className={styles.head}>
          {title && (
            <h2 id="looks-title" className={cx(text.d2, styles.title)}>
              {adding ? WORDS.tryAnother : manage ? WORDS.manageLooks : forName ? WORDS.looksFor(forName) : WORDS.looks}
            </h2>
          )}
          {adding && onDoneAdding && <IconButton icon="x" label={WORDS.close} onPress={onDoneAdding} />}
        </div>
      )}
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
      {/* More under the title, on its own line, so the title keeps its room (the show editor's rows: WP20 review 1, S4). */}
      {head && <div className={styles.under}>{head}</div>}
      {library === undefined ? (
        <Shape kind="list" />
      ) : (
        <>
          {search && (
            <div className={styles.search}>
              <TextField label={SAY.searchLooks} placeholder={SAY.searchLooks} icon="search" value={query} onChange={setQuery} />
              {query && <IconButton icon="x" label={SAY.clearSearch} className={styles.clear} onPress={() => setQuery('')} />}
            </div>
          )}
          <div ref={chipsRef} className={cx(styles.chips, filterLabel && styles.chipsLabelled)}>
            {/* Its visible label on its own line, when the screen asks (the show editor's TB16: both rows labelled). */}
            {filterLabel && (
              <span className={cx(text.m, styles.chipsLabel)} aria-hidden="true">
                {WORDS.showLooks}
              </span>
            )}
            <ChipRow label={WORDS.showLooks} things={WORDS.filters} roving>
              {row.map((c) => (
                <Chip key={c.key} chosen={c.key === filterKey(filter)} onChange={() => setChosen(c.filter)}>
                  {c.label}
                </Chip>
              ))}
            </ChipRow>
          </div>
          <div className={styles.listWrap}>
            {empty ? (
              <Empty filter={filter} query={query} total={looks.length} build={raw.length > 0} onWider={() => setChosen({ kind: 'all' })} onClear={() => setQuery('')} onBuild={() => setChosen({ kind: 'build' })} />
            ) : (
            <ul className={styles.list} aria-label={filter.kind === 'build' ? SAY.buildYourOwn : WORDS.looks}>
              {filter.kind === 'build'
                ? pats.map((p) => (
                    <li key={p.id} className={styles.item} data-pattern={p.id}>
                      <ListRow name={p.name} sub={SAY.rawPattern} picture={<Seen of={{ pattern: p.id }} />} arrow={false} disabled={disabled} reasonElsewhere onPress={() => onTryPattern?.(p)} />
                    </li>
                  ))
                : list.map((l) => (
                  <Item key={l.id} within={within} look={l} on={on.get(l.id) ?? null} where={whereOf.get(l.id) ?? NONE} disabled={disabled} own={reasonFor?.(l) ?? null} onTry={tryHere} onDialog={onDialog} onEdit={onEdit} />
                ))}
            </ul>
            )}
            <div className={styles.fade} aria-hidden="true" />
          </div>
          {/* The foot: its sentence (unless left out: FX2c, TB16), the panel's reason whatever, and its buttons; none of
              them, no foot. */}
          {(footLine || disabled !== null || onNew || filter.kind !== 'all') && (
          <div className={styles.foot} data-looks-foot>
            {(footLine || disabled !== null) && <span className={cx(text.m, styles.hint)}>{disabled ?? hint ?? (adding ? WORDS.clickToAdd : WORDS.clickToTry)}</span>}
            {onNew && (
              <Button tone="quiet" size="sm" icon="plus" className={styles.all} onPress={onNew}>
                {WORDS.newShow}
              </Button>
            )}
            {filter.kind !== 'all' && (
              <Button tone="quiet" size="sm" trail="right" className={styles.all} onPress={() => setChosen({ kind: 'all' })}>
                {WORDS.allN(looks.length)}
              </Button>
            )}
          </div>
          )}
        </>
      )}
      {dialog?.kind === 'rename' && (
        <RenameDialog key={dialog.look.id} look={dialog.look} onDone={() => setDialog(null)} />
      )}
      {(dialog?.kind === 'delete' || dialog?.kind === 'restore') && (
        <AskDialog key={dialog.look.id} kind={dialog.kind} look={dialog.look} on={wherePlaces(dialog.look.id, house?.looks)} desk onDone={() => setDialog(null)} />
      )}
    </section>
  );
});
