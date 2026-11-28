// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// /kit's travel handles (W6b, S3): the grips D6 draws on the house and
// Travel paths uses, in each state side by side (at rest, pointer over,
// pressed, keyboard focus, disabled with its reason), and the marks of a
// moved path (the chip on the house, the hollow mark where it is saved,
// the row's tag). They are pictures of the states, not controls: a live
// grip needs the house under it (studio/Handles.tsx).

import { Section } from './KitParts.tsx';
import handles from '../app/Handles.module.css';
import paths from '../workshop/paths/TravelPaths.module.css';
import s from './KitPage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import { Icon } from '../kit/Icon.tsx';

const STATES = [
  { demo: undefined, words: 'At rest' },
  { demo: 'hover', words: 'Pointer over' },
  { demo: 'pressed', words: 'Pressed, dragging' },
  { demo: 'focus', words: 'Keyboard focus' },
] as const;

export function HandleKinds() {
  return (
    <Section id="kit-handles" title="Travel handles" intro="The grips that aim a path on the house, in the studio and on Travel paths: a pin for a start or a middle, a ring for a turn. Arrow keys move a grip that has focus.">
      {(['pin', 'turn'] as const).map((kind) => (
        <ul key={kind} className={s.handleRow} aria-label={kind === 'pin' ? 'A pin' : 'A turn handle'}>
          {STATES.map((st) => (
            <li key={st.words} className={s.handleCell}>
              <span className={s.handleBox}>
                <span role="img" aria-label={`${kind === 'pin' ? 'Pin' : 'Turn handle'}: ${st.words.toLowerCase()}`} className={cx(handles.grip, kind === 'pin' ? handles.pin : handles.turn)} data-demo={st.demo} style={vars({ '--x': '50%', '--y': '50%' })} />
              </span>
              <span className={text.m}>{st.words}</span>
            </li>
          ))}
          <li className={s.handleCell}>
            <span className={s.handleBox}>
              <span role="img" aria-label={`${kind === 'pin' ? 'Pin' : 'Turn handle'}: disabled`} data-demo="disabled" className={cx(handles.grip, kind === 'pin' ? handles.pin : handles.turn)} style={vars({ '--x': '50%', '--y': '50%' })} />
            </span>
            <span className={text.m}>Disabled: “Wait for your last change to reach the house.”</span>
          </li>
        </ul>
      ))}
      <ul className={s.handleRow} aria-label="A moved path">
        <li className={s.handleCell}>
          <span className={cx(text.m, paths.movedChip)}>
            <Icon name="eye" size={18} />
            Moved on this screen only
          </span>
          <span className={text.m}>On the house: changed on this screen only</span>
        </li>
        <li className={s.handleCell}>
          <span className={s.handleBox}>
            <svg className={paths.savedMark} role="img" aria-label="Where it is saved">
              <circle cx="50%" cy="50%" r={10} />
            </svg>
          </span>
          <span className={text.m}>Where it is saved</span>
        </li>
        <li className={s.handleCell}>
          <span className={cx(text.m, paths.tag, paths.cool)}>Moved, not saved</span>
          <span className={text.m}>The row’s tag</span>
        </li>
      </ul>
    </Section>
  );
}
