// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// More settings (p-more): one scrolling screen, the look's own settings
// under its name, a part's under the part's, then the ones every look has
// under "Every look", each with its one control, generated from the
// pattern's schema. Changes go to the house as they are made, one undo
// step for the visit. A row that opens a list, a color or the bands opens
// it as its own screen (look/{id}/setting?name=…).
//
// It leaves out what Adjust shows itself (phone/adjust.ts, shownOnAdjust):
// brightness, the look's main settings, its travel and See-through, so
// every setting has one control between the two screens.

import { navigate } from '../../app/router.ts';
import { pathTo } from '../../app/routes.ts';
import { SettingsColumn } from '../../kit/SettingsColumn.tsx';
import { sections } from '../../kit/settings.ts';
import { Frame, Gone, Waiting } from './Frame.tsx';
import { useLookScreen } from './useLookScreen.ts';
import { shownOnAdjust } from '../adjust.ts';

export default function MoreSettings({ id }: { id: string }) {
  const d = useLookScreen(id);
  if (d.look === null) return <Gone />;
  const back = pathTo('look', { look: id });
  if (d.look === undefined || !d.site || !d.pattern || d.perMeter === null)
    return (
      <Frame title="More settings" look={d.look?.name ?? ''} back={back}>
        <Waiting failed={d.siteFailed} retry={d.retry} />
      </Frame>
    );
  const secs = sections(d.look.name, d.pattern.settings ?? [], d.site.common_settings ?? [], shownOnAdjust(d.look.main, d.schema));
  return (
    <Frame title="More settings" look={d.look.name} back={back}>
      <SettingsColumn
        sections={secs}
        values={d.values}
        errors={d.errors}
        schema={d.schema}
        perMeter={d.perMeter}
        palettes={d.site.palettes ?? []}
        travels={d.site.travels ?? []}
        reading={d.reading}
        underneath={d.underneath}
        changesLights
        onSet={d.set}
        onOpen={(row) => navigate(pathTo('look-setting', { look: id }, { name: row.key }))}
      />
    </Frame>
  );
}
