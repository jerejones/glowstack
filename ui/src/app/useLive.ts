// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useLive is a dragged value on Tonight and the try-on (a card's
// brightness, a dimmer, the try-on's brightness), on the one path every
// gesture takes (decisions 27 and 29): the control is given its setting
// (kit/useSetting.ts), which the press the control claims feeds and ends
// (kit/press.ts: a system cancel, the link lost, the window blurred, the
// control gone), and which sends through the one sender (api/drag.ts); the screen going retires what was not sent. What Tonight needs beside it stays
// here: the value to show until the house holds it, the last answer that
// was not done, in words for the line under the control, the undo group
// (createLive below), and `touching` while a thumb is down, so nothing else on the
// screen moves under it (a tag arriving waits for it).

import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { createSender, type Phase, type SendMeta, type Values } from '../api/drag.ts';
import { randomID, type Outcome, type Pressed } from '../api/http.ts';
import { store } from '../api/store.ts';
import { storeAnswers, useSetting, type HeldSetting } from '../kit/useSetting.ts';
import { useSubjectOf } from '../kit/subject.ts';
import { hold } from './touching.ts';

export { useTouching } from './touching.ts';

/** failure writes an answer that was not done, for the line under the control. */
export function failure(out: Outcome | null): string | null {
  if (!out) return null;
  switch (out.kind) {
    case 'refused':
      return out.fix ? `${out.text} ${out.fix}` : out.text;
    case 'unconfirmed':
      return "We couldn't confirm the change. This shows what is set now.";
    case 'restarted':
      return "Glowstack restarted before it answered. This shows what is set now.";
    default:
      return null;
  }
}

export interface LiveControl {
  /** The value to show: the gesture's while it lasts, then the released value until the house holds it, else `server`. */
  value: number;
  error: string | null;
  /** What the control feeds: a press's values, and a key's step (kit/setting.ts). */
  setting: HeldSetting<number>;
}

export interface LiveOptions {
  /** What the value is, as the server names its writes (a dimmer's "dimmer:<zone>", a look's brightness), or [] for this screen's own (a try-on's): kit/setting.ts. */
  things: readonly string[];
  /** The control is inert now (the lost link ends a press by itself): what the setting holds lapses. */
  inert?: boolean | undefined;
  /** Asked before each step and end: false abandons the gesture instead (the try-on's lock). */
  allow?: (() => boolean) | undefined;
}

/**
 * useLive keeps a dragged value; press makes the command for one value in
 * an undo group (the sender presses it, and fires it in its turn), for the
 * subject open here of one of kinds (decision 31): its id is given to press,
 * which names nothing else, so the control and its command name one subject.
 */
export function useLive(kinds: readonly string[], server: number, press: (value: number, group: string, id: string) => Pressed, opts: LiveOptions): LiveControl {
  const { id } = useSubjectOf(kinds, 'useLive');
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const latest = useRef({ press, allow: opts.allow });
  useLayoutEffect(() => {
    latest.current = { press, allow: opts.allow };
  });
  const live = useMemo(
    () =>
      createLive({
        // This instance's subject for its whole life: another is another instance (kit/subject.ts).
        press: (v, g) => latest.current.press(v, g, id),
        newGroup: randomID,
        changed: tick,
      }),
    [],
  );
  useEffect(() => store.subscribe(() => live.check()), [live]);
  // One ending for what the control shows (FX2 review 3, R3-B1): another hand's write of the value ends the released
  // value here as it ends the setting's completed value (kit/setting.ts), so what the control shows, and what a next
  // key steps from, is the server's. An unrelated write, or this screen's own, ends nothing.
  const thingsKey = opts.things.join('\u0000');
  useEffect(() => storeAnswers.onForeign(thingsKey ? thingsKey.split('\u0000') : [], () => live.forget()), [live, thingsKey]);
  // The instance goes (its screen, or its subject): the steps not yet sent are retired, its leases revoked; an end
  // let go of still goes. At commit, in a layout cleanup (decision 29: nothing waits on a passive effect).
  useLayoutEffect(() => () => live.leave(), [live]);
  const h = useSetting<number>(server, {
    things: opts.things,
    inert: opts.inert,
    send(v, phase, meta) {
      const allow = latest.current.allow;
      // A step or an end the screen does not allow (the try-on's lock) abandons the gesture; a claim and a cancel pass as they are.
      // A stepped value goes with its adjustment's group (decision 36).
      live.send(v, typeof phase === 'boolean' && allow && !allow() ? 'cancel' : phase, meta);
    },
  });
  // A thumb down: counted while its gesture lasts, however it ends.
  useEffect(() => {
    if (!h.active) return;
    hold(1);
    return () => hold(-1);
  }, [h.active]);
  return {
    // The gesture's value; else the released value until the house holds it; else what the setting shows (its
    // completed value until its own command settles, or the server's).
    value: h.active ? h.value : (live.value() ?? h.value),
    error: failure(live.failed()),
    setting: h,
  };
}

interface Live {
  send(value: number, phase: Phase, meta?: SendMeta): void;
  leave(): void;
  /** The released value to show until the house holds it, or null to show the server's. */
  value(): number | null;
  /** The last answer that was not done, or null. */
  failed(): Outcome | null;
  /** The store moved: drop the released value once its last send was answered. */
  check(): void;
  /** Another hand wrote the value: show the server's. */
  forget(): void;
}

/**
 * createLive keeps a dragged value's undo group (one per gesture, or a stepped value's adjustment) and the released
 * value, shown until the house holds it: the store's next change after the last send was answered done, or at once
 * on an answer that was not done.
 */
function createLive(o: { press(value: number, group: string): Pressed; newGroup(): string; changed(): void }): Live {
  let group: string | null = null;
  let released: number | null = null;
  let answered = false;
  let failed: Outcome | null = null;
  const groupOf = new WeakMap<Values, string>();
  const sender = createSender((v) => o.press(v.level as number, groupOf.get(v) ?? group ?? o.newGroup()), {
    outcome(_key, _v, out) {
      failed = out.kind === 'done' ? null : out;
      answered = true;
      o.changed();
      if (failed) settle();
    },
  });
  const settle = () => {
    if (released === null || !answered || !sender.idle()) return;
    released = null;
    o.changed();
  };
  return {
    send(value, phase, meta) {
      if (phase === 'claim') return sender.set({ level: value }, 'claim');
      if (phase === 'cancel') {
        sender.set({ level: value }, 'cancel');
        group = null;
        o.changed();
        return;
      }
      if (meta || group === null) failed = null;
      if (!meta && group === null) group = o.newGroup();
      const values = { level: value };
      groupOf.set(values, meta?.group ?? group!);
      answered = false;
      sender.set(values, phase);
      if (phase) {
        if (!meta) group = null;
        released = value;
      }
      o.changed();
    },
    leave: () => sender.leave(),
    value: () => released,
    failed: () => failed,
    check: settle,
    forget() {
      if (released === null) return;
      released = null;
      o.changed();
    },
  };
}
