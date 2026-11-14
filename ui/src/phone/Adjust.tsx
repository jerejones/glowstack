// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Adjust (slice P6a, p-adjust): a look that is on, changed on the house as
// the person changes it. The person is outside looking at the house, so
// every change goes to the house as it is made, and the warm line at the
// top says so. The whole visit, here and on every screen it opens (More
// settings, a setting's own screen, the place list, Stays on, Eyes up),
// is one step for Undo (phone/settings/visit.ts).
//
// Top to bottom, by how often each is used: brightness, with the power
// limit's line under it when the supply holds the look back; the look's
// own main controls, at most three; the six travels; See-through, Stays on
// and More settings; then Save as a look and Take off. The place in the
// title opens the list of places in its second form (the live house, the
// warm line), which moves the look at once. The menu has "Try it on this
// screen first" and Eyes up; Eyes up is also beside Brightness.
//
// Someone else changing the look while it is open: the kit's notice at
// the top, "Changed on {screen}", with Keep theirs and Put mine back
// (conflict.settle). A look that ends while open: "That look is no longer
// on" (Frame.tsx's Gone), and the id in the address is checked against
// the house the same way.

import { useEffect, useState } from 'react';
import { act } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import type { HouseLook, Setting } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { ending, lockedFor } from '../app/lock.ts';
import { closeTo, navigate } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { Heading } from '../app/Screens.tsx';
import { Shape } from '../app/Shape.tsx';
import { useSetting } from '../kit/useSetting.ts';
import { useSubjectOf } from '../kit/subject.ts';
import { useSprite } from '../app/Thumb.tsx';
import { restColors } from '../api/thumbs.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { chosenSwatch, SWATCHES, wordsFor } from '../kit/ColorEditor.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Guarded, useGated } from '../kit/control.tsx';
import { Button as AriaButton } from 'react-aria-components';
import { parseLed } from '../kit/ledColor.ts';
import { ListRow } from '../kit/ListRow.tsx';
import { ContextLine, Notice } from '../kit/Notes.tsx';
import { Menu, TaskTop } from '../kit/Overlays.tsx';
import { Swatches, TravelTiles } from '../kit/Settings.tsx';
import { errorFor, SettingRow } from '../kit/SettingsColumn.tsx';
import { read, rowFor, sections, type Row } from '../kit/settings.ts';
import { rowOf, rowWords } from '../kit/seeThrough.ts';
import { onServerClock, serverNow } from '../api/serverClock.ts';
import { endWords, phoneZone } from '../app/wallEnd.ts';
import { WORDS } from '../app/tryWords.ts';
import { ChoiceList } from '../kit/ChoiceList.tsx';
import { TIMES } from '../app/tryon.ts';
import { mainSettings, moreWords, settleCommand, shownOnAdjust, stayWords, TRAVEL_ICON, travelTiles } from './adjust.ts';
import { SaveDialog } from './CardControls.tsx';
import { Gone, Waiting } from './settings/Frame.tsx';
import { useLookScreen, type LookScreen } from './settings/useLookScreen.ts';
import { visitGroup } from './settings/visit.ts';
import { thumbFor } from './Tonight.tsx';
import styles from './Adjust.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const SAY = {
  on: (place: string) => `on ${place}`,
  changePlace: (look: string, place: string) => `${look} is on ${place}. Change where it is`,
  more: (name: string) => `More for ${name}`,
  eyesUp: 'Eyes up',
  eyesUpSays: 'The whole screen is a dimmer for this look, to use while you look at the house.',
  eyesUpLabel: (name: string) => `Eyes up: the whole screen a dimmer for ${name}`,
  tryFirst: 'Try it on this screen first',
  tryFirstSays: 'Changes stay on this phone until you put them on the house.',
  tryOpen: 'Put on or leave the try-on you have open first.',
  changedOn: (who: string) => `Changed on ${who}`,
  changedSays: 'Your change and theirs are different now. Choose which the house keeps.',
  keepTheirs: 'Keep theirs',
  putMineBack: 'Put mine back',
  color: 'Color',
  travels: 'Travels',
  placeOwn: "The place's own",
  seeThrough: 'See-through',
  staysOn: 'Stays on',
  moreSettings: 'More settings',
  settings: "The look's settings",
  nothingMore: 'Nothing else to set',
  save: 'Save as a look',
  takeOff: 'Take off',
  unconfirmed: "We couldn't confirm it. The screen shows what the house has.",
  goneHere: 'That look is no longer on, so there is nothing here to change.',
  nowStays: (words: string) => `Now: ${words.charAt(0).toLowerCase()}${words.slice(1)}.`,
  untilOff: 'Until I take it off',
  forFromNow: (label: string) => `For ${label} from now`,
};

const outcomeWords = (out: { kind: string; text?: string; fix?: string }): string | null =>
  out.kind === 'done' ? null : out.kind === 'refused' ? (out.fix ? `${out.text} ${out.fix}` : (out.text ?? SAY.unconfirmed)) : SAY.unconfirmed;

/** Adjust is the look open here (its subject, decision 31: PhoneShell opens it, the same key under Stays on's sheet). */
export function Adjust() {
  const d = useLookScreen();
  if (d.look === null) return <Gone />;
  if (d.look === undefined) return <Shape kind="task" />;
  return <AdjustLook d={d} look={d.look} />;
}

function AdjustLook({ d, look }: { d: LookScreen; look: HouseLook }) {
  const id = look.id;
  const close = () => closeTo('');
  return (
    <div className={styles.screen}>
      <TaskTop
        close="down"
        onClose={close}
        title={<Heading className={cx(text.h, styles.name)}>{look.name}</Heading>}
        sub={<PlaceButton look={look} />}
        end={<AdjustMenu look={look} />}
      />
      <div className={styles.context}>
        <ContextLine />
      </div>
      <Conflict />
      <div className={styles.body}>
        <Brightness d={d} look={look} />
        {/* The look's main controls and travels come from the site document: until it is in, its loading
            shape; if it could not be read, that, why, and Try again (WP6 review 1, S2). Never just absent. */}
        {d.site ? (
          <>
            <Main d={d} look={look} />
            <Travels d={d} look={look} />
          </>
        ) : (
          <section className={styles.section} aria-label={SAY.settings}>
            <Waiting failed={d.siteFailed} retry={d.retry} />
          </section>
        )}
        <Rows d={d} look={look} />
      </div>
      <Footer look={look} />
    </div>
  );
}

/**
 * The place under the look's name: it opens the list of places, where a
 * choice moves the look. Opening it changes no light, so it stays usable
 * with the link down; it reports through the kit's guard all the same.
 */
function PlaceButton({ look }: { look: HouseLook }) {
  const g = useGated({});
  return (
    <Guarded guard={g.guard}>
      <AriaButton className={cx(text.m, styles.place)} aria-label={SAY.changePlace(look.name, look.place.name)} onPress={g.report(() => navigate(pathTo('look-place', { look: look.id })))}>
        {SAY.on(look.place.name)}
      </AriaButton>
    </Guarded>
  );
}

/** The menu: Eyes up, and trying the changes on this screen first. */
function AdjustMenu({ look }: { look: HouseLook }) {
  // Its commands name the look open here (decision 31's addendum, item 1).
  const { id } = useSubjectOf(['look'], 'AdjustMenu');
  const mine = useMine();
  const [error, setError] = useState<string | null>(null);
  const tryOpen = Boolean(mine?.tryon?.looks?.length);
  return (
    <>
      <Menu
        label={SAY.more(look.name)}
        title={look.name}
        actions={[
          { id: 'eyes', label: SAY.eyesUp, says: SAY.eyesUpSays, icon: 'eye' },
          { id: 'try', label: SAY.tryFirst, says: SAY.tryFirstSays, icon: 'eye', disabled: tryOpen ? SAY.tryOpen : undefined },
        ]}
        onAction={(a) => {
          if (a === 'eyes') navigate(pathTo('eyes-up', { look: look.id }));
          if (a === 'try') {
            setError(null);
            // The look as it is now becomes this screen's try-on, an edit of the look on the house:
            // what changes there stays on this phone until Put on (WP1's tryon.start with edit).
            // A replacing start: this screen's try-on changes wait for its answer (app/lock.ts, ending); while an end
            // is unanswered it waits itself.
            const why = lockedFor();
            if (why) {
              setError(why);
              return;
            }
            void ending(act('tryon.start', { edit: id }).outcome).then((out) => {
              if (out.kind === 'done') navigate(pathTo('try'));
              else setError(outcomeWords(out));
            });
          }
        }}
      />
      {error && (
        <p className={cx(text.m, styles.menuError)} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** The conflict: someone else changed this look after this screen did. */
function Conflict() {
  const { id } = useSubjectOf(['look'], 'Conflict');
  const c = useMine()?.conflict;
  const [busy, setBusy] = useState<'theirs' | 'mine' | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!c || c.look !== id) return null;
  // The conflict as shown at the press (decision 19): the server settles that one or nothing, and
  // refuses as "changed" if this screen's step on the look has changed or ended since.
  const settle = (keep: 'theirs' | 'mine', expect: string) => {
    setBusy(keep);
    setError(null);
    // "Put mine back" is a change of this visit's too: one step with the rest.
    void act('conflict.settle', settleCommand(id, keep, { version: expect }), keep === 'mine' ? { group: visitGroup(id) } : {}).outcome.then((out) => {
      setBusy(null);
      setError(outcomeWords(out));
    });
  };
  // The notice's two ways on, directly under it.
  const choices = (
    <ButtonRow>
      <Button size="sm" tone="quiet" busy={busy === 'theirs'} changesLights onPress={() => settle('theirs', c.version)}>
        {SAY.keepTheirs}
      </Button>
      <Button size="sm" busy={busy === 'mine'} changesLights onPress={() => settle('mine', c.version)}>
        {SAY.putMineBack}
      </Button>
    </ButtonRow>
  );
  return (
    <div className={styles.conflict}>
      <Notice tone="warn" icon="alert" live>
        <strong>{SAY.changedOn(c.by.label)}</strong> {SAY.changedSays}
      </Notice>
      {choices}
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Brightness, the largest control, and the power limit's line under it
 * when the supply holds the look back. It shows the server's value except
 * during its own gesture (useSetting, WP5.11), and sends as every
 * setting here does (useLookEdit: paced, the end at once, in the visit's
 * step).
 */
function Brightness({ d, look }: { d: LookScreen; look: HouseLook }) {
  const power = useTopic('power');
  const library = useTopic('looks');
  const sprite = useSprite(thumbFor(look, library?.looks));
  const mine = power?.looks?.find((p) => p.id === look.id);
  const now = Number(d.values.brightness ?? look.brightness);
  // Its setting (kit/useSetting.ts), fed by the press the strip claims (kit/press.ts), sends its steps and its end, and retires what
  // waits when it is abandoned by any route (a lost link, a blur, leaving), as every setting's row does.
  const h = useSetting(Math.round((Number.isFinite(now) ? now : look.brightness) * 100), { send: (n: number, end) => d.set({ brightness: n / 100 }, end) });
  const error = d.errors.brightness;
  return (
    <section className={styles.section} aria-label={WORDS.brightnessOf(look.name)}>
      <BrightnessStrip
        label={WORDS.brightnessOf(look.name)}
        heading="Brightness"
        size="big"
        value={h.value}
        colors={sprite ? restColors(sprite, 12) : undefined}
        limited={Boolean(mine?.held)}
        shows={mine?.held ? `the house shows ${Math.round(mine.delivered * 100)}%` : undefined}
        changesLights
        setting={h}
        aside={
          <Button tone="pill" size="sm" icon="eye" label={SAY.eyesUpLabel(look.name)} onPress={() => navigate(pathTo('eyes-up', { look: look.id }))}>
            {SAY.eyesUp}
          </Button>
        }
      />
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
      {/* A sample up to half a second old (E3b): said as what the house shows, never as a number that moves with the thumb. */}
      {mine?.held && (
        <div className={styles.limit}>
          <Notice tone="warn">{mine.held.text}</Notice>
        </div>
      )}
    </section>
  );
}

/** The look's own main controls, at most three, each the one control for its kind; color as swatches. */
function Main({ d, look }: { d: LookScreen; look: HouseLook }) {
  const names = mainSettings(look.main, d.schema);
  if (!d.site || !d.pattern || d.perMeter === null) return names.length ? <Shape kind="list" /> : null;
  const rows = names.map((n) => rowFor(d.schema.find((s) => s.name === n) as Setting));
  return (
    <>
      {rows.map((row) => (
        <section key={row.key} className={styles.section} data-setting={row.key}>
          {row.kind === 'color' ? (
            <ColorMain d={d} row={row} />
          ) : (
            <SettingRow
              row={row}
              values={d.values}
              schema={d.schema}
              perMeter={d.perMeter ?? 1}
              palettes={d.site?.palettes ?? []}
              travels={d.site?.travels ?? []}
              reading={d.reading}
              underneath={d.underneath}
              changesLights
              onSet={d.set}
              onOpen={(r) => navigate(pathTo('look-setting', { look: look.id }, { name: r.key }))}
            />
          )}
          {errorFor(d.errors, row) && (
            <p className={cx(text.m, styles.error)} role="alert">
              {errorFor(d.errors, row)}
            </p>
          )}
        </section>
      ))}
    </>
  );
}

/** Adjust's swatches: the six colors and the wheel (p-adjust); warm white is on Color's own screen, behind the wheel. */
const ON_ADJUST = SWATCHES.filter((s) => !s.white);

/** A color among the main controls: the swatches, the color in words, and the wheel behind the last one (Color's own screen). */
function ColorMain({ d, row }: { d: LookScreen; row: Row }) {
  const v = read(row, d.values, d.schema, d.perMeter ?? 1);
  const c = v.kind === 'text' ? parseLed(v.value) : null;
  const id = d.look?.id ?? '';
  return (
    <div className={styles.stack}>
      <div className={styles.label}>
        <h2 className={cx(text.h)}>{row.label}</h2>
        <span className={cx(text.h, styles.value)}>{c ? wordsFor(c) : ''}</span>
      </div>
      <Swatches
        swatches={ON_ADJUST}
        value={c ? chosenSwatch(c, ON_ADJUST) : null}
        changesLights
        onChange={(sw) => {
          const s = ON_ADJUST.find((x) => x.id === sw);
          if (s) d.set({ [row.key]: s.value }, true);
        }}
        onMore={() => navigate(pathTo('look-setting', { look: id }, { name: row.key }))}
      />
    </div>
  );
}

/** The six ways to travel, in one grid; the travel's own name at the right. A show plays its cues along their own. */
function Travels({ d, look }: { d: LookScreen; look: HouseLook }) {
  if (look.travel_kind === 'show' || !d.site) return null;
  const travels = d.site.travels ?? [];
  const tiles = travelTiles(travels, look.travel, d.site.default_travel);
  // What the chosen chip is moving along, named (FX1, D38): "along Street" beside a chosen Roofline.
  const travel = travels.find((t) => t.id === look.travel);
  const named = travel ? `along ${travel.name}` : look.travel ? `along ${look.travel}` : SAY.placeOwn;
  return (
    <section className={styles.section} data-setting="mapping">
      <div className={styles.label}>
        <h2 className={cx(text.h)}>{SAY.travels}</h2>
        <span className={cx(text.h, styles.value)}>{named}</span>
      </div>
      <TravelTiles
        value={TRAVEL_ICON[look.travel_kind]}
        missing={tiles.filter((t) => !t.travel).map((t) => t.icon)}
        changesLights
        onChange={(icon) => {
          const t = tiles.find((x) => x.icon === icon)?.travel;
          if (t && t.id !== look.travel) d.set({ mapping: t.id }, true);
        }}
      />
      {d.errors.mapping && (
        <p className={cx(text.m, styles.error)} role="alert">
          {d.errors.mapping}
        </p>
      )}
    </section>
  );
}

/** See-through, Stays on and More settings: each opens its own screen. */
function Rows({ d, look }: { d: LookScreen; look: HouseLook }) {
  const now = useNow();
  const id = look.id;
  const own = d.pattern?.settings ?? [];
  const common = d.site?.common_settings ?? [];
  const all = sections(look.name, own, common);
  const see = all.flatMap((s) => s.rows).find((r) => r.key === 'see-through');
  const more = d.site ? moreWords(sections(look.name, own, common, shownOnAdjust(look.main, d.schema))) : null;
  let seeWords: { value: string; sub: string | null } = { value: '', sub: null };
  if (see) {
    const v = read(see, d.values, d.schema, d.perMeter ?? 1);
    if (v.kind === 'seeThrough') seeWords = rowWords(rowOf(v.blend, v.opacity, d.reading('')), d.underneath);
  }
  return (
    <section className={styles.rows} aria-label={SAY.moreSettings}>
      <ListRow
        name={SAY.seeThrough}
        sub={seeWords.sub ?? undefined}
        value={seeWords.value || undefined}
        picture={<Icon name="layers" />}
        changesLights
        onPress={() => navigate(pathTo('look-setting', { look: id }, { name: 'see-through' }))}
      />
      {see && errorFor(d.errors, see) && (
        <p className={cx(text.m, styles.error, styles.rowError)} role="alert">
          {errorFor(d.errors, see)}
        </p>
      )}
      <ListRow name={SAY.staysOn} value={stayWords(look.until, now, (ms) => (look.ends ? endWords(look.ends, phoneZone(), now) : clock(ms)))} picture={<Icon name="clock" />} changesLights onPress={() => navigate(pathTo('look-time', { look: id }))} />
      <ListRow name={SAY.moreSettings} value={more ?? (d.site ? SAY.nothingMore : undefined)} picture={<Icon name="sliders" />} changesLights onPress={() => navigate(pathTo('look-more', { look: id }))} />
    </section>
  );
}

/** Save as a look (changes no lights), and Take off. Taking it off is part of the visit's one undo step. */
function Footer({ look }: { look: HouseLook }) {
  const { id } = useSubjectOf(['look'], 'Footer');
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const takeOff = () => {
    setBusy(true);
    setError(null);
    void act('look.take_off', { look: id }, { group: visitGroup(id) }).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'done') closeTo('');
      else setError(outcomeWords(out));
    });
  };
  return (
    <div className={styles.footer}>
      <ButtonRow>
        <Button size="md" icon="save" opens="dialog" onPress={() => setSaving(true)}>
          {SAY.save}
        </Button>
        <Button size="md" tone="quiet" busy={busy} error={error} changesLights onPress={takeOff}>
          {SAY.takeOff}
        </Button>
      </ButtonRow>
      {saving && <SaveDialog look={look} onDone={() => setSaving(false)} />}
    </div>
  );
}

const clockFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const clock = (ms: number) => clockFormat.format(ms).toLowerCase();

/** useNow is the time, again each 20 seconds: for "9 min left". */
function useNow(): number {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 20000);
    const off = onServerClock(() => setNow(serverNow()));
    return () => {
      clearInterval(t);
      off();
    };
  }, []);
  return now;
}

/**
 * StaysOnRows is the Stays on sheet over Adjust (look/{id}/time): how
 * long the look stays on, counted from now, or until it is taken off. A
 * choice goes to the house at once, as part of the visit's step, and the
 * sheet closes when the house has it; otherwise it says why and stays.
 */
export function StaysOnRows() {
  // The look open here: the sheet's own boundary (PhoneShell), the same look as Adjust's under it.
  const { id } = useSubjectOf(['look'], 'StaysOnRows');
  const house = useTopic('house');
  const look = house?.looks?.find((l) => l.id === id);
  const now = useNow();
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (house === undefined) return <Shape kind="list" />;
  if (!look) return <p className={cx(text.b, styles.sheetLine)}>{SAY.goneHere}</p>;
  return (
    <div className={styles.sheetBody}>
      <p className={cx(text.m, styles.sheetLine)}>{SAY.nowStays(stayWords(look.until, now, (ms) => (look.ends ? endWords(look.ends, phoneZone(), now) : clock(ms))))}</p>
      <ChoiceList
        label={SAY.staysOn}
        rows={TIMES.map((t) => ({ id: t.key, name: t.key === 'off' ? SAY.untilOff : SAY.forFromNow(t.label) }))}
        value={asked ?? (look.until ? '' : 'off')}
        changesLights
        onChange={(k) => {
          const t = TIMES.find((x) => x.key === k);
          if (!t) return;
          setAsked(k);
          setError(null);
          void act('look.change', { look: id, lifetime: t.lifetime ?? {} }, { group: visitGroup(id) }).outcome.then((out) => {
            setAsked(null);
            if (out.kind === 'done') closeTo(pathTo('look', { look: id }));
            else setError(outcomeWords(out));
          });
        }}
      />
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
