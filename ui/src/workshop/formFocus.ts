// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A form that opens takes the keyboard (FX6c, WT9): its first field has
// focus, and on a rename the whole name is selected, so typing at once
// changes it. When it closes (Cancel, Escape, a Save that closes it) and its
// going left the keyboard nowhere, focus goes back to the control that
// opened it, or, where that control is gone (a row's menu, a button the form
// stood in for), to what the form names as its way back: the row it was
// about. A landing of its own after a save (WR11: the saved group's row,
// chosen) moves it on from there, as it did.
//
// Opened once per draft (its key): a form remounted under the keyboard by
// another hand's write, or a development build's replayed mount, is not
// opened again, and takes nothing from where the keyboard is.

import { useLayoutEffect, useRef, type RefObject } from 'react';

const FIELD = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** Each open form's opener, by its key, while it is open. */
const openers = new Map<string, HTMLElement | null>();

/**
 * The keys down now, each with the time of its latest down (a held key repeats). A form opened by a key's own down (a
 * menu line acts on Enter's down: K2f) takes the keyboard once that key is up: the kit judges a field's changes by
 * the gesture they belong to, and that key's up makes its gesture, older than the field, the current one again; taken
 * after it, the field's focus is a gesture of its own, so what is put in it with no key of its own (a fill, dictation)
 * is the field's. A key whose up never came (the window lost the keyboard with it held) counts for a second.
 */
const down = new Map<string, number>();
const upWaiting = new Set<() => void>();
const HELD_MS = 1000;
const keyHeld = (): boolean => {
  const now = performance.now();
  for (const at of down.values()) if (now - at < HELD_MS) return true;
  return false;
};
function upNow(): void {
  const fns = [...upWaiting];
  upWaiting.clear();
  for (const fn of fns) fn();
}
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => down.set(e.code || e.key, performance.now()), true);
  document.addEventListener('keyup', (e) => {
    down.delete(e.code || e.key);
    // After the up has gone where it was going.
    if (!keyHeld() && upWaiting.size) setTimeout(upNow, 0);
  }, true);
}

let keys = 0;
/** formKey is a new key for a form opened with no draft of its own to name it. */
export function formKey(): string {
  keys += 1;
  return `form-${keys}`;
}

/** buttonNamed is the button in scope whose words are name: a way back for a form whose opener is gone. */
export function buttonNamed(scope: ParentNode | null, name: string): HTMLElement | null {
  return [...(scope?.querySelectorAll<HTMLElement>('button') ?? [])].find((b) => b.textContent?.trim() === name) ?? null;
}

/** fieldOf is a form's first field. */
export const fieldOf = (form: HTMLElement | null): HTMLElement | null => form?.querySelector<HTMLElement>(FIELD) ?? null;

/**
 * useFormFocus: the form at ref, opened as key, takes the keyboard into its first field (its text selected with
 * select); gone, it gives the keyboard back to its opener, or to back() when the opener is gone.
 */
export function useFormFocus(ref: RefObject<HTMLElement | null>, key: string, back: () => HTMLElement | null | undefined, opts: { select?: boolean } = {}): void {
  const backNow = useRef(back);
  useLayoutEffect(() => {
    backNow.current = back;
  });
  const select = opts.select ?? false;
  useLayoutEffect(() => {
    const form = ref.current;
    if (!openers.has(key)) {
      const a = document.activeElement;
      // A menu, or the button that opens one, is not what opened the form: its item did, and that is gone; the form's
      // way back (its row) stands for it.
      const menu = a instanceof HTMLElement && (!!a.closest('[role="menu"]') || !!a.getAttribute('aria-haspopup'));
      openers.set(key, a instanceof HTMLElement && a !== document.body && !form?.contains(a) && !menu ? a : null);
      const take = () => {
        const field = fieldOf(form);
        if (!field) return;
        field.focus();
        if (select && field instanceof HTMLInputElement) field.select();
      };
      // Where the keyboard is not a person's own choice: nowhere, a menu, the button that opens one, or the opener.
      const astray = () => {
        if (!form?.isConnected) return false;
        const a = document.activeElement;
        return !form.contains(a) && (!a || a === document.body || !!a.closest('[role="menu"]') || !!a.getAttribute('aria-haspopup') || a === openers.get(key));
      };
      if (!keyHeld()) take();
      else {
        let done = false;
        const once = () => {
          if (done) return;
          done = true;
          if (astray()) take();
        };
        upWaiting.add(once);
        setTimeout(once, HELD_MS);
      }
      // A menu that opened it gives the keyboard back to its trigger as it closes, after this (React Aria restores
      // focus once the menu has gone): for the next frames, the keyboard is taken back from there, from a menu, or
      // from nowhere, never from anywhere else a person put it; never while a key is down (above).
      let frames = 0;
      const again = () => {
        if (!form?.isConnected) return;
        if (!keyHeld() && astray()) take();
        if (++frames < 4) requestAnimationFrame(again);
      };
      requestAnimationFrame(again);
    }
    return () => {
      // After the commit that took it away: a remount has put it back by then, with its own field in place.
      queueMicrotask(() => {
        if (document.querySelector(`[data-form-key="${CSS.escape(key)}"]`)) return;
        const opener = openers.get(key) ?? null;
        openers.delete(key);
        const a = document.activeElement;
        // The keyboard is somewhere already (a landing, a press elsewhere): kept; but not a menu's button that is not its
        // opener (a list's keeper may have put it there already: below).
        const onMenu = (el: Element | null) => el instanceof HTMLElement && el !== opener && !!el.getAttribute('aria-haspopup');
        if (a && a !== document.body && !onMenu(a)) return;
        const to = opener?.isConnected ? opener : backNow.current();
        to?.focus({ preventScroll: true });
        // A list's own focus keeper (PlaceTree's useTreeFocus) looks once the control has gone, and puts the keyboard
        // on the control at the same place in its row, which, where the form stood, is the row's menu button: moved
        // on to where it was given, for the next frames.
        {
          let frames = 0;
          const onward = () => {
            const now = document.activeElement;
            // Moved by a keeper within the row it was given (the control at the form's place), or to a menu's button.
            const row = to?.closest('li');
            if (to?.isConnected && now !== to && (onMenu(now) || (!!row && row.contains(now)))) {
              to.focus({ preventScroll: true });
              return;
            }
            if (++frames < 4) requestAnimationFrame(onward);
          };
          queueMicrotask(onward);
        }
      });
    };
  }, [key, ref, select]);
}
