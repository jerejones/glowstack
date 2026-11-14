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
// Its destination (review 7, M1): a screen whose controls stay on screen
// while what they change is replaced (the studio's panel, from one look to
// another) says what they change, by SettingTarget around them or by the
// identity option. A change of it voids what the setting holds in that
// render (setting.ts's identify), and its commit retires it (settle).

import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createSetting, type Setting, type SettingOptions } from './setting.ts';

export type { Phase, Setting } from './setting.ts';

export interface SettingHookOptions<T> extends SettingOptions<T> {
  /** The screen holds it still now: whatever it holds is abandoned. */
  inert?: boolean | undefined;
  /** What it changes (a look's id): another ends what it holds. Without it, the nearest SettingTarget's. */
  identity?: unknown;
}

/** What the settings under it change (a look's id, the same for a look and its edit): another ends their gestures. */
export const SettingTarget = createContext<unknown>(undefined);

/** A setting as a screen holds it: the setting, and what it shows now. */
export type HeldSetting<T> = Setting<T> & { readonly value: T };

export function useSetting<T>(server: T, opts: SettingHookOptions<T> = {}): HeldSetting<T> {
  const o = useRef(opts);
  o.current = opts;
  const made = useRef<{ setting: Setting<T>; held: { value: T } & Setting<T> } | null>(null);
  if (!made.current) {
    const setting = createSetting<T>(() => o.current);
    // One object for the screen's whole life (a claim binds it), whose value is the latest render's.
    const held = Object.create(setting, { value: { value: server, writable: true } }) as { value: T } & Setting<T>;
    made.current = { setting, held };
  }
  const { setting, held } = made.current;
  const target = useContext(SettingTarget);
  const identity = 'identity' in opts ? opts.identity : target;
  // In the render: a different destination voids what is held before anything shows it or reaches it.
  setting.identify(identity);
  useSyncExternalStore(setting.subscribe, () => setting.version, () => setting.version);
  held.value = setting.shown(server);
  // At its commit: the old destination is told its cancel.
  useLayoutEffect(() => setting.settle(), [identity, setting]);
  const inert = opts.inert === true;
  useLayoutEffect(() => {
    if (inert) setting.lapse();
  }, [inert, setting]);
  useLayoutEffect(() => () => setting.lapse(), [setting]);
  return held;
}

/** SettingValue gives a part of a screen that is not its own component the same hook, as a render prop. */
export function SettingValue<T>({ server, children, ...opts }: SettingHookOptions<T> & { server: T; children: (s: HeldSetting<T>) => ReactNode }): ReactNode {
  return children(useSetting(server, opts));
}
