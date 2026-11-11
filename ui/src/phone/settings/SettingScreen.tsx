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
import { pathTo, settingTitle } from '../../app/routes.ts';
import { errorFor } from '../../kit/SettingsColumn.tsx';
import { SettingEditor } from '../../app/SettingEditor.tsx';
import { sections, type Row } from '../../kit/settings.ts';
import { Frame, Gone, Waiting } from './Frame.tsx';
import { useLookScreen } from './useLookScreen.ts';
import styles from './SettingScreen.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';


export default function SettingScreen({ id, name, band }: { id: string; name: string; band?: string | undefined }) {
  const d = useLookScreen(id);
  if (d.look === null) return <Gone />;
  const more = pathTo('look-more', { look: id });
  const bandAt = band === undefined ? null : Number(band);
  const title = settingTitle(name, band);
  const back = bandAt !== null ? pathTo('look-setting', { look: id }, { name }) : more;
  if (d.look === undefined || !d.site || !d.pattern || d.perMeter === null)
    return (
      <Frame title={title} look={d.look?.name ?? ''} back={back}>
        <Waiting failed={d.siteFailed} retry={d.retry} />
      </Frame>
    );
  const perMeter = d.perMeter;
  const rows = sections(d.look.name, d.pattern.settings ?? [], d.site.common_settings ?? []).flatMap((s) => s.rows);
  const row: Row | undefined = rows.find((r) => r.key === name);
  if (!row)
    return (
      <Frame title={title} look={d.look.name} back={more}>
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
      onRecolor={(i) => navigate(pathTo('look-setting', { look: id }, { name, band: String(i) }))}
    />
  );
  return (
    <Frame title={title} look={d.look.name} back={back}>
      {body}
      {error && (
        <p className={cx(text.m, styles.error)} role="alert">
          {error}
        </p>
      )}
    </Frame>
  );
}
