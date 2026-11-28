// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The controls on a card on Tonight (slice P4a), in Tonight's first load:
// a card draws with them, and its menu opens at once (decision 23; WP4
// review 3, N1, which found no duplication in what they bring):
//
//   CardStrip  the look's brightness, the largest control on the screen.
//              A drag sends as it moves (one change in flight, the newest
//              waiting) and is one step for Undo; the thumb keeps its
//              value until the house holds it (app/useLive.ts). The amber
//              bolt says the power limit is holding the look back; how
//              much it shows is said to a screen reader and on the look's
//              own screen, as a sample up to half a second old, never as
//              a number that moves with the thumb.
//   CardMenu   the kit's menu: Take off, Change where it is, Save as a
//              look. Take off is also a swipe; the menu is the way for the
//              keyboard, a screen reader and a dashboard that swipes.
//   SaveDialog the kit's dialog with one text field and a line saying
//              where the look will appear. Saving changes no lights.

import { useSubjectOf } from '../kit/subject.ts';
import { useState } from 'react';
import { act, press } from '../api/client.ts';
import { outcomeText } from '../app/edits.ts';
import type { HouseLook } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import { hrefFor, navigate } from '../app/router.ts';
import { pathTo } from '../app/routes.ts';
import { LookRibbon, useSprite } from '../app/Thumb.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { useLive } from '../app/useLive.ts';
import { restColors, type ThumbOf } from '../api/thumbs.ts';
import { BrightnessStrip } from '../kit/BrightnessStrip.tsx';
import { Icon } from '../kit/Icon.tsx';
import { loweredBy } from '../app/dimmers.ts';
import { useSite } from '../app/useSite.ts';
import { ConfirmDialog, Menu, type MenuAction } from '../kit/Overlays.tsx';
import { TextField } from '../kit/TextField.tsx';
import { WORDS } from '../app/tryWords.ts';
import styles from './Tonight.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { Failed } from '../app/Failed.tsx';

const SAY = {
  more: (name: string) => `More for ${name}`,
  adjust: 'Adjust',
  adjustSays: 'Brightness, its settings, where it is: changed on the house as you go.',
  takeOff: 'Take off',
  takeOffSays: 'What is underneath shows again.',
  where: 'Change where it is',
  whereSays: 'Moves it on the house as you choose.',
  save: 'Save as a look',
  open: 'Open in Glowstack',
  openSays: 'Adjust it, move it, see why it is dark: in a window of its own.',
  saveSays: 'Keeps it in Looks. The lights stay as they are.',
  saveTitle: 'Save as a look',
  saveName: 'Name',
  saveWhere: 'It will appear in Looks, with its settings as they are now.',
  saveButton: 'Save',
  saved: (name: string) => `Saved. ${name} is in Looks.`,
  needName: 'Give it a name.',
  shows: (pct: number) => `the house shows ${pct}%`,
};

/** `quiet`: another failure line of the card's is newer, and the card says one line, the latest (FX1, D40). */
export function CardStrip({ look, of, quiet = false }: { look: HouseLook; of: ThumbOf | null; quiet?: boolean }) {
  const power = useTopic('power');
  const sprite = useSprite(of);
  const mine = power?.looks?.find((p) => p.id === look.id);
  const live = useLive(['look'], Math.round(look.brightness * 100), (v, group, id) => press('look.change', { look: id, settings: { brightness: v / 100 } }, { group }), { things: [`look:${look.id}/settings/brightness`] });
  // Dimmers under 100% that cover it, said beside the look's own number and in its spoken name (FX1b, P35).
  const dimmers = useTopic('dimmers');
  const site = useSite();
  const lowered = loweredBy(look.place.spans, dimmers, (site?.zones ?? []).map((z) => ({ zone: z.id, spans: site?.places?.find((p) => p.id === z.place)?.spans })));
  return (
    <div className={cx(styles.stripRow)}>
      <BrightnessStrip
        label={WORDS.brightnessOf(look.name)}
        value={live.value}
        colors={sprite ? restColors(sprite, 8) : undefined}
        limited={Boolean(mine?.held)}
        shows={mine ? SAY.shows(Math.round(mine.delivered * 100)) : undefined}
        changesLights
        // Off while the link is not live: the reconnecting bar says why once, not on every card.
        reasonElsewhere
        setting={live.setting}
        lowered={lowered}
      />
      {lowered && (
        <p className={cx(text.m, styles.lowered)} data-lowered>
          <Icon name="dimmer" size={18} />
          {lowered}
        </p>
      )}
      {/* Said here and in the phone's dock, in view and announced (FX1c, PT20). */}
      <Failed className={styles.error}>{!quiet && live.error}</Failed>
    </div>
  );
}

/** MenuMark is a card's menu's mark of its look (FX1c, PT17): the colors the card's strip shows, as a ribbon. */
function MenuMark({ of }: { of: ThumbOf | null }) {
  const sprite = useSprite(of);
  return sprite ? <Ribbon colors={restColors(sprite, 8)} width={22} height={16} /> : <LookRibbon of={of} width={22} height={16} round={false} />;
}

export function CardMenu({ look, of = null, onTakeOff, inCard = false }: { look: HouseLook; of?: ThumbOf | null; onTakeOff: () => void; inCard?: boolean }) {
  const [saving, setSaving] = useState(false);
  // In the dashboard card only Take off works in place; the rest is Glowstack's, opened in its own window.
  const actions: MenuAction[] = inCard
    ? [
        { id: 'off', label: SAY.takeOff, says: SAY.takeOffSays, icon: 'x' },
        { id: 'open', label: SAY.open, says: SAY.openSays, icon: 'ext' },
      ]
    : [
    { id: 'adjust', label: SAY.adjust, says: SAY.adjustSays, icon: 'sliders' },
    { id: 'off', label: SAY.takeOff, says: SAY.takeOffSays, icon: 'x' },
    { id: 'where', label: SAY.where, says: SAY.whereSays, icon: 'pin' },
    { id: 'save', label: SAY.save, says: SAY.saveSays, icon: 'save' },
  ];
  return (
    <>
      <Menu
        label={SAY.more(look.name)}
        // Which look it acts on, as its first line: the look's own dots and its name (FX1c, PT17), so a menu that opens
        // beside another card cannot be read as that card's.
        title={look.name}
        mark={<MenuMark of={of} />}
        actions={actions}
        onAction={(id) => {
          if (id === 'open') window.open(hrefFor(pathTo('look', { look: look.id })), '_blank', 'noopener');
          else if (id === 'adjust') navigate(pathTo('look', { look: look.id }));
          else if (id === 'off') onTakeOff();
          else if (id === 'where') navigate(pathTo('look-place', { look: look.id }));
          else if (id === 'save') setSaving(true);
        }}
      />
      {saving && <SaveDialog look={look} onDone={() => setSaving(false)} />}
    </>
  );
}

export function SaveDialog({ look, onDone }: { look: HouseLook; onDone: () => void }) {
  // The look open here: its card's boundary (decision 31's addendum, item 1).
  const { id } = useSubjectOf(['look'], 'SaveDialog');
  const [name, setName] = useState(look.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = () => {
    const n = name.trim();
    if (!n) {
      setError(SAY.needName);
      return;
    }
    if (busy) return;
    setBusy(true);
    void act('looks.save', { look: id, name: n }).outcome.then((out) => {
      setBusy(false);
      if (out.kind === 'done') onDone();
      else setError(outcomeText(out, "We couldn't confirm it was saved. Looks shows what is kept.", "We couldn't confirm it was saved. Looks shows what is kept."));
    });
  };
  return (
    <ConfirmDialog open title={SAY.saveTitle} confirm={SAY.saveButton} onConfirm={save} onCancel={onDone}>
      <TextField label={SAY.saveName} showLabel value={name} onChange={setName} error={error} />
      <p className={cx(text.m, styles.saveWhere)}>{SAY.saveWhere}</p>
    </ConfirmDialog>
  );
}
