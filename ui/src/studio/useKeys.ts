// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's one key dispatcher (plan 3.4, "Keys on the desktop"): it
// names the key and where the keyboard is, asks the table (keys.ts) what
// that does, and does it. Nothing else in the studio listens for a key
// that means something screen-wide. A key the table leaves to the focused
// control ('native') is not touched: the control or the browser has it.
//
// It also keeps the studio's record of where the keyboard is, which the
// hints read (the Space cap on the hold chip, the Enter cap on Put on),
// and ends a held Space when it is let go, when focus moves, or when the
// window loses focus (rule 4).

import { useEffect, useRef, useLayoutEffect } from 'react';
import { keyFor, type Action, type Context } from '../app/keys.ts';
import { keyOf, passOn, whereNow } from '../app/deskKeys.ts';
import { studio } from './state.ts';
import { escapePress } from '../kit/press.ts';
import { createHeldKeys } from '../kit/heldKey.ts';

/** What the screen does for each action the table can name; 'native' and the hold are the dispatcher's own. */
export type Doers = Record<Exclude<Action, 'native' | 'holdStart' | 'holdEnd'>, (e: KeyboardEvent) => void>;

/**
 * useKeys installs the dispatcher while the studio is on screen. context
 * is read at each key, so it is always what the screen shows now.
 */
export function useKeys(context: Omit<Context, 'holding'>, doers: Doers): void {
  const ctx = useRef(context);
  useLayoutEffect(() => {
    ctx.current = context;
  });
  const act = useRef(doers);
  useLayoutEffect(() => {
    act.current = doers;
  });

  useEffect(() => {
    const now = (): Context => ({ ...ctx.current, holding: studio.get().holding });
    const run = (a: Action, e: KeyboardEvent) => {
      if (a === 'native') return;
      e.preventDefault();
      e.stopPropagation();
      if (a === 'holdStart') studio.setHolding(true);
      else if (a === 'holdEnd') studio.setHolding(false);
      else act.current[a](e);
    };
    const held = createHeldKeys<Element | null>();
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || passOn.has(e)) return;
      // A held key belongs to the subject it went down on (kit/heldKey.ts): a repeat after the keyboard moved does
      // nothing, the control's own action included, until the key is let go.
      if (!held.down(e.key, e.repeat, document.activeElement)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const key = keyOf(e);
      if (!key) return;
      // Escape's first rule, the same in every desk screen (kit/press.ts, escapePress): a drag in progress is the
      // innermost thing; it ends, abandoned, and this Escape does nothing else.
      if (key === 'Escape' && escapePress()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const where = whereNow();
      const c = now();
      // A held Space repeats: while it shows what is on now, the repeats are swallowed, never typed or pressed.
      if (key === 'Space' && e.repeat) {
        if (c.holding) e.preventDefault();
        return;
      }
      run(keyFor(key, where, c), e);
    };
    const up = (e: KeyboardEvent) => {
      held.up(e.key);
      if (e.key !== ' ') return;
      run(keyFor('SpaceUp', whereNow(), now()), e);
    };
    const focus = () => {
      // Focus moved: a held Space ends (rule 4), every held key's sequence is over (kit/heldKey.ts, moved: also when the
      // keyboard comes back), and the hints follow the keyboard.
      held.moved();
      if (studio.get().holding) studio.setHolding(false);
      studio.setWhere(whereNow());
    };
    const blur = () => studio.setHolding(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', focus);
    window.addEventListener('blur', blur);
    studio.setWhere(whereNow());
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', focus);
      window.removeEventListener('blur', blur);
      studio.setHolding(false);
    };
  }, []);
}
