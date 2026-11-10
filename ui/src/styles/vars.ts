// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one way to set an inline style: custom properties, which the
// component's stylesheet uses with its tokens.
//
//   <span className={s.bar} style={vars({ '--w': `${pct}%`, '--swatch': cssColor(r, g, b) })} />
//   .bar { width: var(--w); background: var(--swatch); }
//
// A style that depends on a condition keeps vars() outside it:
//
//   style={vars(on ? { '--w': w } : {})}      not  style={on ? vars(…) : undefined}
//
// Its type takes only names that start with "--", so a color, an opacity or
// a font size cannot be set inline (ui/tools/style.ts refuses any other
// `style=`). Never set a type, text or meaning token this way; those live in
// tokens.css.
import type { CSSProperties } from 'react';

export type Vars = Record<`--${string}`, string | number>;

/** vars turns custom properties into a style prop. */
export function vars(props: Vars): CSSProperties {
  return props as CSSProperties;
}
