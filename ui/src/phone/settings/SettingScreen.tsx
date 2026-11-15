// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One setting of a look that is on, on a screen of its own
// (look/{id}/setting?name=…): what a row of More settings opens. Each
// opens over the screen it came from and closes with the down arrow.
//
//   a color             Color (p-color): the color as the lights will make
//                       it, its name, the swatches, the wheel, warm white
//   a list of bands     Bands (p-bands); a band's Change color opens Color
//                       for that band (&band=2)
//   a list of colors    the same screen without widths
//   a palette           the palette list, favorites first, as its own sheet
//   one of more than    the list of rows, each with what it does
//   four, a travel
//   See-through         the list and "This look" under it
//   a list of parts     each part's settings (a firework's centers)
//
// Changes go to the house as they are made (useLookEdit).

import { navigate } from '../../app/router.ts';
import { settingTitle } from '../../app/routes.ts';
import { SettingEditor } from '../../app/SettingEditor.tsx';
import { errorFor } from '../../kit/SettingsColumn.tsx';
import { sections, type Row } from '../../kit/settings.ts';
import { Frame, Gone, TryGone, Waiting } from './Frame.tsx';
import { TryStrip } from './TryStrip.tsx';
import { useLookScreen, type LookScreen } from './useLookScreen.ts';
import { useTryScreen, type TryScreen } from './useTryScreen.ts';
import { placesOf, type Subject } from './subject.ts';
import { useSubjectOf } from '../../kit/subject.ts';
import styles from './SettingScreen.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';
import { Failed } from '../../app/Failed.tsx';


/** SettingScreen is one setting of the look open here (its subject, decision 31), its name and band opened inside it. */
export default function SettingScreen({ name, band }: { name: string; band?: string | undefined }) {
  const { id } = useSubjectOf(['look'], 'SettingScreen');
  return <SettingBody d={useLookScreen()} subject={{ kind: 'look', id }} name={name} band={band} />;
}

/** TrySettingScreen is a setting's own screen for a sentence of this screen's try-on: the cool context, nothing sent to the house. */
export function TrySettingScreen({ name, band }: { name: string; band?: string | undefined }) {
  const d = useTryScreen();
  return <SettingBody d={d} subject={{ kind: 'try', item: d.item }} name={name} band={band} />;
}

function SettingBody({ d, subject, name, band }: { d: LookScreen | TryScreen; subject: Subject; name: string; band?: string | undefined }) {
  const cool = subject.kind === 'try';
  const title = settingTitle(name, band);
  if (d.look === null) return cool ? <TryGone title={title} /> : <Gone />;
  const at = placesOf(subject);
  const more = at.more;
  const bandAt = band === undefined ? null : Number(band);
  const back = bandAt !== null ? at.setting(name) : more;
  if (d.look === undefined || !d.site || !d.pattern || d.perMeter === null)
    return (
      <Frame title={title} look={d.look?.name ?? ''} back={back} cool={cool}>
        <Waiting failed={d.siteFailed} retry={d.retry} />
      </Frame>
    );
  const perMeter = d.perMeter;
  const rows = sections(d.look.name, d.pattern.settings ?? [], d.site.common_settings ?? []).flatMap((s) => s.rows);
  const row: Row | undefined = rows.find((r) => r.key === name);
  if (!row)
    return (
      <Frame title={title} look={d.look.name} back={more} cool={cool}>
        <p className={cx(text.b, styles.line)}>{d.look.name} has no setting by that name.</p>
      </Frame>
    );
  const error = errorFor(d.errors, row);

  const body = (
    <SettingEditor
      row={row}
      values={d.values}
      schema={d.schema}
      perMeter={perMeter}
      palettes={d.site.palettes ?? []}
      travels={d.site.travels ?? []}
      reading={d.reading}
      band={bandAt}
      set={d.set}
      disabled={'lock' in d ? d.lock : null}
      onRecolor={(i) => navigate(at.setting(name, i))}
    />
  );
  // Color and Bands draw the look themselves, at the top: a sheet never has two strips.
  const strip = 'spans' in d.look && !['color', 'bands', 'colors'].includes(row.kind) ? <TryStrip spans={d.look.spans} /> : null;
  return (
    <Frame title={title} look={d.look.name} back={back} cool={cool} strip={strip}>
      {body}
      {/* Said here and in the phone's dock, in view and announced (FX1c, PT20). */}
      <Failed className={styles.error}>{error}</Failed>
    </Frame>
  );
}
