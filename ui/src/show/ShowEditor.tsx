// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor, loaded only when a desktop opens a show (lazy, from
// the desktop shell). Slices T1 to T2b build it; until then it is the
// placeholder in the editor's own shape.

import { Placeholder } from '../app/Screens.tsx';

export default function ShowEditor({ title }: { title: string }) {
  return <Placeholder title={title} shape="editor" shell="desktop" />;
}
