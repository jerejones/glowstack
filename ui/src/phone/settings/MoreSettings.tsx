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
import { SettingsColumn } from '../../kit/SettingsColumn.tsx';
import { sections } from '../../kit/settings.ts';
import { Frame, Gone, TryGone, Waiting } from './Frame.tsx';
import { TryStrip } from './TryStrip.tsx';
import { useLookScreen, type LookScreen } from './useLookScreen.ts';
import { useTryScreen, type TryScreen } from './useTryScreen.ts';
import { placesOf, SHOWN_IN_SENTENCE, type Subject } from './subject.ts';
import { useSubjectOf } from '../../kit/subject.ts';
import { shownOnAdjust } from '../adjust.ts';

/** MoreSettings is a look's More settings: the look open here (its subject, decision 31; PhoneShell opens it). */
export default function MoreSettings() {
  const { id } = useSubjectOf(['look'], 'MoreSettings');
  const d = useLookScreen();
  return <MoreBody d={d} subject={{ kind: 'look', id }} hide={d.look ? shownOnAdjust(d.look.main, d.schema) : new Set()} />;
}

/** TryMoreSettings is More settings for a sentence of this screen's try-on: the cool context, nothing sent to the house. */
export function TryMoreSettings() {
  const d = useTryScreen();
  return <MoreBody d={d} subject={{ kind: 'try', item: d.item }} hide={new Set(SHOWN_IN_SENTENCE)} />;
}

function MoreBody({ d, subject, hide }: { d: LookScreen | TryScreen; subject: Subject; hide: ReadonlySet<string> }) {
  const cool = subject.kind === 'try';
  if (d.look === null) return cool ? <TryGone title="More settings" /> : <Gone />;
  const at = placesOf(subject);
  if (d.look === undefined || !d.site || !d.pattern || d.perMeter === null)
    return (
      <Frame title="More settings" look={d.look?.name ?? ''} back={at.back} cool={cool}>
        <Waiting failed={d.siteFailed} retry={d.retry} />
      </Frame>
    );
  const secs = sections(d.look.name, d.pattern.settings ?? [], d.site.common_settings ?? [], hide);
  const strip = 'spans' in d.look ? <TryStrip spans={d.look.spans} /> : null;
  return (
    <Frame title="More settings" look={d.look.name} back={at.back} cool={cool} strip={strip}>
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
        disabled={'lock' in d ? d.lock : null}
        onSet={d.set}
        onOpen={(row) => navigate(at.setting(row.key))}
      />
    </Frame>
  );
}
