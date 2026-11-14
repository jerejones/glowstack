// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The show editor's one key dispatcher: it names the key and where the
// keyboard is, asks the editor's column of the key table
// (studio/keys.ts, SHOW_TABLE) what that does, and does it. Nothing else
// in the editor listens for a key that means something screen-wide; a key
// the table leaves to the focused control ('native') is not touched.
// Installed only while the editor is on screen (the studio's own
// dispatcher is not: they are different screens).
//
// The arrows are named with their modifiers here (Shift for ten seconds,
// Alt for a tenth: show/drags.ts, nudge), so a cue, a handle, an act and
// the playhead step by the same key the table gives them.

import { useEffect, useRef, useLayoutEffect, type RefObject } from 'react';
import { showKeyFor, showWhereOf, type Key, type ShowAction, type ShowContext, type ShowFacts } from '../studio/keys.ts';
import { factsOf } from '../studio/useKeys.ts';
import { escapePress } from '../kit/press.ts';

export type ShowDoers = Record<Exclude<ShowAction, 'native' | 'quiet'>, (e: KeyboardEvent) => void>;

/** showFactsOf is what the editor's table needs of the focused element. */
export function showFactsOf(el: Element | null): ShowFacts | null {
  const f = factsOf(el);
  if (!f || !el) return f;
  return { ...f, part: el.getAttribute('data-show-part') };
}

/** keyOf names a key event as the editor's table does, or null for one it gives no meaning. */
function keyOf(e: KeyboardEvent): Key | null {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'Enter' && ctrl && !e.altKey) return 'CtrlEnter';
  if (e.key === 'Enter' && !ctrl && !e.altKey && !e.shiftKey) return 'Enter';
  if ((e.key === 'z' || e.key === 'Z') && ctrl && !e.shiftKey && !e.altKey) return 'CtrlZ';
  if (e.key === 'Escape') return 'Escape';
  if (e.key === ' ' && !ctrl && !e.altKey) return 'Space';
  if (e.key === 'Delete' && !ctrl && !e.altKey && !e.shiftKey) return 'Delete';
  if (e.key.startsWith('Arrow') && !ctrl) return 'Arrow';
  if (e.key.startsWith('Arrow') && ctrl && !e.altKey && !e.shiftKey) return 'CtrlArrow';
  return null;
}

/** useShowKeys installs the dispatcher while the editor is on screen; context is asked at each key (it reads where the keyboard is). */
export function useShowKeys(context: () => ShowContext, doers: ShowDoers, save: RefObject<(() => void) | null> | null = null, redo: RefObject<(() => void) | null> | null = null): void {
  const ctx = useRef(context);
  useLayoutEffect(() => {
    ctx.current = context;
  });
  const act = useRef(doers);
  useLayoutEffect(() => {
    act.current = doers;
  });
  useEffect(() => {
    // A held key belongs to the subject it went down on, and its sequence ends when the keyboard moves at all (the
    // kit's rule on every shell: kit/heldKey.ts, listenHeld, which the editor's controls start as they first render,
    // on the document's capture, registered before this effect; review 2, S3). A repeat it stops never reaches this dispatcher, so the editor keeps no
    // record of its own.
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      // Ctrl S (Cmd S) saves, from anywhere in the editor (FX4, T21): no text field here has a use of its own for it,
      // and the browser's own save of the page is never what is meant here.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        e.stopPropagation();
        save?.current?.();
        return;
      }
      // Its Redo (FX4, T34): Ctrl Shift Z, or Ctrl Y, the step offered to put back, as the committed render has it.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && ((e.shiftKey && (e.key === 'z' || e.key === 'Z')) || (!e.shiftKey && (e.key === 'y' || e.key === 'Y')))) {
        if (!redo?.current) return;
        e.preventDefault();
        e.stopPropagation();
        redo.current();
        return;
      }
      const key = keyOf(e);
      if (!key) return;
      // Escape's first rule (kit/press.ts, escapePress): a drag in progress ends, and this Escape does nothing else.
      if (key === 'Escape' && escapePress()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // A held Space repeats: the rehearsal is played or paused once a press.
      if (key === 'Space' && e.repeat) {
        if (showKeyFor('Space', showWhereOf(showFactsOf(document.activeElement)), ctx.current()) === 'play') e.preventDefault();
        return;
      }
      const a = showKeyFor(key, showWhereOf(showFactsOf(document.activeElement)), ctx.current());
      if (a === 'native') return;
      e.preventDefault();
      e.stopPropagation();
      if (a !== 'quiet') act.current[a](e);
    };
    document.addEventListener('keydown', down, true);
    return () => document.removeEventListener('keydown', down, true);
  }, []);
}
