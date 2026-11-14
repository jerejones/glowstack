// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useSetting makes a screen's setting (setting.ts): what a control shows
// and what it sends, for one value the house holds. The screen gives it to
// the control (`setting`), in place of the control's change, end and
// cancel: a press the control claims feeds it (press.ts), and nothing else
// gives it a pointer's value. React's part is only to draw it (its
// subscription) and to lapse it when the screen says it is inert (a
// question open, the control disabled) or goes away; both are seen at
// commit, before the control can be used again. A press's endings, the
// window's blur and the lost link reach it without React (press.ts).
//
// Its destination (decision 31): a setting is made under a subject
// (kit/subject.ts), and throws without one. Its instance has that subject
// for its whole life, so the send its consumer gives always names it; a
// different subject is a different instance, and this one's unmount lapses
// what it holds (its layout cleanup below).

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createSetting, type Answers, type Setting, type SettingOptions } from './setting.ts';
import { useSubject } from './subject.ts';
import { answerOf, collectPresses } from '../api/commands.ts';
import { settle } from '../api/settle.ts';
import { store } from '../api/store.ts';
import { foreign, storeAttribution, type Attribution } from './members.ts';

/**
 * answersOf is a completed value's facts (setting.ts, S50) from the commands, the store, and who wrote what
 * (attribution): the commands a send pressed, a command's answer once the store holds it, and another hand's write of
 * one of the value's things, never of anything else (decision 34; FX2 review 2, B1). A value that is this screen's own
 * (things: []) is ended by no other hand's write, nor a gap.
 */
export function answersOf(from: Attribution): Answers {
  return {
    collect: collectPresses,
    settled(id) {
      const a = answerOf(id);
      return { outcome: settle(store, a.outcome), cancel: a.cancel };
    },
    onForeign: (things, fn) =>
      from.onTouched((touched, gap) => {
        if (foreign(touched, gap, things, from.me())) fn();
      }),
  };
}

export type { Phase, Setting } from './setting.ts';

/** The store's facts: what every setting a screen makes is shown by. */
export const storeAnswers: Answers = answersOf(storeAttribution);

export interface SettingHookOptions<T> extends SettingOptions<T> {
  /** The screen holds it still now: whatever it holds is abandoned. */
  inert?: boolean | undefined;
  /** What the value is, as the server names its writes; [] for this screen's own (setting.ts, S50; review 2, B1). Every caller says. */
  things: readonly string[];
}

/** A setting as a screen holds it: the setting, and what it shows now. */
export type HeldSetting<T> = Setting<T> & { readonly value: T };

export function useSetting<T>(server: T, opts: SettingHookOptions<T>): HeldSetting<T> {
  useSubject('useSetting');
  // Its options, as the render committed last gave them (decision 34): what an event of the setting reads.
  const o = useRef(opts);
  useLayoutEffect(() => {
    o.current = opts;
  });
  const made = useRef<{ setting: Setting<T>; held: { value: T } & Setting<T> } | null>(null);
  made.current ??= (() => {
    const setting = createSetting<T>(() => o.current, storeAnswers);
    // One object for the screen's whole life (a claim binds it), whose value is the committed render's.
    const held = Object.create(setting, { value: { value: server, writable: true } }) as { value: T } & Setting<T>;
    return { setting, held };
  })();
  const { setting, held } = made.current;
  useSyncExternalStore(setting.subscribe, () => setting.version, () => setting.version);
  // What this render shows: its own view of the one held object (a claim through it binds the same setting), whose
  // value is this render's; the held object's own value is the committed render's, published at commit.
  const shown = setting.shown(server);
  useLayoutEffect(() => {
    held.value = shown;
    setting.showing(server);
  });
  const view = useMemo(() => Object.create(held, { value: { value: shown, enumerable: true } }) as HeldSetting<T>, [held, shown]);
  const inert = opts.inert === true;
  useLayoutEffect(() => {
    if (inert) setting.lapse();
  }, [inert, setting]);
  useLayoutEffect(() => () => setting.lapse(), [setting]);
  return view;
}

/** SettingValue gives a part of a screen that is not its own component the same hook, as a render prop. */
export function SettingValue<T>({ server, children, ...opts }: SettingHookOptions<T> & { server: T; children: (s: HeldSetting<T>) => ReactNode }): ReactNode {
  return children(useSetting(server, opts));
}
