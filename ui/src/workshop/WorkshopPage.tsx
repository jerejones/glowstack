// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop's desktop pages (Health, Calibrate, Views, Places, Travel
// paths, Schedule), loaded only when a desktop opens one (lazy, from the
// desktop shell). Slices W1 to W8 build them; until then each is the
// placeholder in a Workshop page's shape.

import { Placeholder } from '../app/Screens.tsx';

export default function WorkshopPage({ title }: { title: string }) {
  return <Placeholder title={title} shape="workshop" shell="desktop" />;
}
