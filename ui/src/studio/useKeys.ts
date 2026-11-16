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
import { keyFor, whereOf, type Action, type Context, type FocusFacts, type Key, type Where } from './keys.ts';
import { studio } from './state.ts';
import { escapePress } from '../kit/press.ts';
import { createHeldKeys } from '../kit/heldKey.ts';

/** What the screen does for each action the table can name; 'native' and the hold are the dispatcher's own. */
export type Doers = Record<Exclude<Action, 'native' | 'holdStart' | 'holdEnd'>, (e: KeyboardEvent) => void>;

/** Key events the studio hands on to a control as its own (the house's turn, 'turn'): the dispatcher lets them through. */
export const passOn = new WeakSet<Event>();

/** factsOf reads what the dispatcher needs to know about the focused element. */
export function factsOf(el: Element | null): FocusFacts | null {
  if (!el || el === document.body || el === document.documentElement) return null;
  const h = el as HTMLElement;
  return {
    tag: el.tagName.toLowerCase(),
    type: el instanceof HTMLInputElement ? el.type : undefined,
    role: el.getAttribute('role'),
    contentEditable: h.isContentEditable,
    house: el.tagName === 'CANVAS' && el.closest('[data-house]') !== null,
    view: el.tagName === 'CANVAS' && el.closest('[data-show="view"]') !== null,
    calibrate: el.tagName === 'CANVAS' && el.closest('[data-calibrate-locator]') !== null,
    // An open menu, popover or dialog: the innermost thing, which has its own keys.
    inMenu: el.closest('[role="menu"], [role="dialog"], [role="alertdialog"], dialog[open], [data-popover]') !== null,
    bar: el.closest('[data-command-bar]') !== null,
    // The command bar's panel has its own row (review 1, M4): Escape there closes the bar, Ctrl K goes to its field.
    barPanel: el.closest('[data-command-panel]') !== null,
    // The stack's stops (D3a): a place's or zone's name, a look's row (chosen or not), a handle of the chosen bar.
    stack: el.closest('[data-stack-names]') ? 'names' : el.hasAttribute('data-handle') ? 'handle' : el.hasAttribute('data-row') && el.closest('[data-stack]') ? (el.getAttribute('aria-current') === 'true' ? 'chosenRow' : 'row') : undefined,
  };
}

/** whereNow is where the keyboard is now. */
export function whereNow(): Where {
  return whereOf(factsOf(document.activeElement));
}

/** keyOf names a key event as the table does, or null for a key it gives no meaning. */
export function keyOf(e: KeyboardEvent): Key | null {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Enter' && ctrl && !e.altKey) return 'CtrlEnter';
  if (e.key === 'Enter' && !ctrl && !e.altKey && !e.shiftKey) return 'Enter';
  if (e.key === 'Enter' && !ctrl && !e.altKey && e.shiftKey) return 'ShiftEnter';
  if ((e.key === 'z' || e.key === 'Z') && ctrl && !e.shiftKey && !e.altKey) return 'CtrlZ';
  // Redo: the platform's two keys (the design names none).
  if ((((e.key === 'z' || e.key === 'Z') && e.shiftKey) || ((e.key === 'y' || e.key === 'Y') && !e.shiftKey)) && ctrl && !e.altKey) return 'Redo';
  if (e.key === 'Escape') return 'Escape';
  if (e.key === ' ' && !ctrl && !e.altKey) return 'Space';
  if ((e.key === 'k' || e.key === 'K') && ctrl && !e.shiftKey && !e.altKey) return 'CtrlK';
  if (e.key === 'Delete' && !ctrl && !e.altKey && !e.shiftKey) return 'Delete';
  if (e.key.startsWith('Arrow') && !ctrl && !e.altKey && !e.shiftKey) return 'Arrow';
  if (e.key.startsWith('Arrow') && !ctrl && !e.altKey && e.shiftKey) return 'ShiftArrow';
  if (e.key.startsWith('Arrow') && ctrl && !e.altKey && !e.shiftKey) return 'CtrlArrow';
  // The menu key, or Shift F10 (D3a).
  if ((e.key === 'ContextMenu' && !ctrl && !e.altKey) || (e.key === 'F10' && e.shiftKey && !ctrl && !e.altKey)) return 'Menu';
  return null;
}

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
