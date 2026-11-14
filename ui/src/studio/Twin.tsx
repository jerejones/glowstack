// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A brightness drawn by two controls as one (FX2b, SB24; twin.ts): the
// value a control draws, by the subject it is made under (the look's edit,
// the same for the chosen row's strip and the panel's Brightness).

import type { ReactNode } from 'react';
import { useSubjectOf } from '../kit/subject.ts';
import type { HeldSetting } from '../kit/useSetting.ts';
import { useTwin } from './twin.ts';

export function Twin({ setting, children }: { setting: HeldSetting<number>; children: (value: number) => ReactNode }) {
  const { kind, id } = useSubjectOf(['edit', 'item'], 'Twin');
  return children(useTwin(`${kind}:${id}:brightness`, setting.active, setting.value));
}
