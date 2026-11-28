// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Shared desktop keyboard inspection & pass-through utilities, used by the
// Studio (studio/useKeys.ts, studio/StepLine.tsx), Show Editor
// (show/useShowKeys.ts), and Workshop pages (useCalKeys.ts, useViewKeys.ts).

import { whereOf, type FocusFacts, type Key, type Where } from './keys.ts';

/** Key events handed on to a control as its own (the house's turn, 'turn'): dispatchers let them through. */
export const passOn = new WeakSet<Event>();

/** turnHouse hands a plain arrow key to a focused 3D house canvas so the camera turns without re-entering dispatchers. */
export function turnHouse(el: Element, e: KeyboardEvent): void {
  const own = new KeyboardEvent('keydown', { key: e.key, code: e.code, bubbles: true, cancelable: true });
  passOn.add(own);
  el.dispatchEvent(own);
}

/** factsOf reads what desktop key dispatchers need to know about the focused element. */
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

/** keyOf names a key event as the desktop key table does, or null for a key it gives no meaning. */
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
