// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The note beside Brightness while a brightness waits (FX2b, SB24; FX2d, SC8): what waits and what the house has, both
// whole, on the heading's one line, which is there before the change. Its words are fitted, never cut: the longest
// form that fits the room. Pure: waitFit.test.ts.

/** A form of the note: the cool word, and what the house has. */
export interface WaitForm {
  cool: string;
  house: string;
}

/** waitForms is every form of the note, longest first, for the house's value ("100%"). */
export function waitForms(house: string): WaitForm[] {
  return [
    { cool: 'Waiting', house: `${house} on the house` },
    { cool: 'Waiting', house: `house ${house}` },
    { cool: 'Waits', house: `house ${house}` },
  ];
}

/**
 * fitWait is the first form whose words fit the room (fits measures one at the line's own size); none fits, the
 * shortest, which then wraps under the heading rather than being cut: what is on the house is never hidden.
 */
export function fitWait(forms: readonly WaitForm[], fits: (form: WaitForm) => boolean): WaitForm | null {
  return forms.find(fits) ?? forms.at(-1) ?? null;
}
