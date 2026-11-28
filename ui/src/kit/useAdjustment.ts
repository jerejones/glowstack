// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useAdjustment binds a stepped control instance's adjustment (adjustment.ts,
// decision 36) to the page: the control's root (focus leaving it, a pointer
// going down outside it, a key on it that is not a step key), and, while one
// is open, the page hidden, the window losing focus, the link lost and another
// source's write of what the control shows. The instance unmounting ends it.
// Every write of the cell is an event's (a handler, a listener, a layout
// cleanup); a render only makes the cell, once.

import { useCallback, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react';
import { onCommandPressed, randomID } from '../api/commands.ts';
import { store } from '../api/store.ts';
import { createAdjustment, isStepKey, type Adjustment } from './adjustment.ts';
import { storeAnswers } from './useSetting.ts';

/** What a stepped value is sent with: its adjustment's identity, as the command's group. */
export interface StepMeta {
  group: string;
}

export interface Adjusting {
  /** A stepped value is given: what it is sent with (the identity made at the first). From an event only. */
  step(): StepMeta;
  /** A drag begins on the control: the adjustment ends (the drag keeps its own group). */
  drag(): void;
  /** The control's root: its element, focus leaving it, a key on it. Spread on the element that holds the whole control. */
  root: {
    ref: (el: Element | null) => void;
    onBlur: (e: FocusEvent) => void;
    onKeyDownCapture: (e: KeyboardEvent) => void;
  };
}

/**
 * useAdjustment: a stepped control's adjustment. things are what the control shows, as the server names its writes
 * (its setting's footprint): another source's write of one ends it. stepKey says which keys on the control step it
 * (a slider's arrows by default): any other ends it.
 */
export function useAdjustment(things: readonly string[], stepKey: (e: KeyboardEvent) => boolean = isStepKey): Adjusting {
  const cell = useRef<Adjustment | null>(null);
  cell.current ??= createAdjustment(randomID);
  const a = cell.current;
  const el = useRef<Element | null>(null);
  // What the committed render gave: read by the listeners (decision 34: a render's values reach events at commit).
  const latest = useRef({ things, stepKey });
  useLayoutEffect(() => {
    latest.current = { things, stepKey };
  });
  // While one is open: the page's endings. None is listened for when none is open.
  useLayoutEffect(() => {
    let off: (() => void) | null = null;
    const stop = () => {
      off?.();
      off = null;
    };
    const offOpen = a.onOpen((open) => {
      stop();
      if (!open) return;
      const down = (e: Event) => {
        const t = e.target;
        if (!(t instanceof Node) || !el.current?.contains(t)) a.end('pointer');
      };
      const hidden = () => {
        if (document.visibilityState === 'hidden') a.end('hidden');
      };
      const away = () => a.end('window');
      document.addEventListener('pointerdown', down, true);
      document.addEventListener('visibilitychange', hidden);
      window.addEventListener('blur', away);
      const offLink = store.subscribe(() => {
        const s = store.getSnapshot().status.kind;
        if (s !== 'open') a.end('link'); // the link lost (or not yet proved again): connecting, checking, lost
      });
      const offForeign = storeAnswers.onForeign(latest.current.things, () => a.end('foreign'));
      const offCommand = onCommandPressed((group) => a.pressed(group));
      off = () => {
        document.removeEventListener('pointerdown', down, true);
        document.removeEventListener('visibilitychange', hidden);
        window.removeEventListener('blur', away);
        offLink();
        offForeign();
        offCommand();
      };
    });
    return () => {
      offOpen();
      stop();
      a.end('unmount');
    };
  }, [a]);
  const ref = useCallback((e: Element | null) => {
    el.current = e;
  }, []);
  const onBlur = useCallback((e: FocusEvent) => {
    // An element taken out of the page (a stepper's steps giving way to its typed number) is not focus leaving.
    if (e.target instanceof Node && !e.target.isConnected) return;
    const to = e.relatedTarget;
    if (!(to instanceof Node) || !el.current?.contains(to)) a.end('focus');
  }, [a]);
  const onKeyDownCapture = useCallback((e: KeyboardEvent) => {
    // A modifier alone (Shift for a tenth's step, Control before Z) ends nothing: the key it modifies decides.
    if (/^(Shift|Control|Alt|Meta)$/.test(e.key)) return;
    if (!latest.current.stepKey(e)) a.end('key');
  }, [a]);
  return {
    step: () => ({ group: a.step() }),
    drag: () => a.end('drag'),
    root: { ref, onBlur, onKeyDownCapture },
  };
}
