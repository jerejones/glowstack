// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Sending a command: POST do/{command} with this screen's session, its
// socket's epoch and the stamp read at the press (decision F3b.10 in
// docs/architecture.md), and one of three outcomes:
//
//   done        the server did it; reply.v is the state version holding
//               its effect (the change is pending until the store has it)
//   refused     the server did nothing, and says why in its own words
//   unconfirmed no answer within 5 s, or none that can be read: it may or
//               may not have happened. The screen says "We couldn't confirm
//               it went on. Checking…" and then shows what the state says.
//
// Nothing here sends a command again by itself. "Try again" is the
// person's: the screen calls send again with the same id (sent.id), which
// a command that did take effect answers with its first reply. With no
// stamp (the screen is Checking or Lost) nothing is sent at all: the
// control should have been disabled.

import type { CommandReply, ConflictSettle, DimmerRaise, DimmerSet, ErrorReply, Freshness, LookChange, LookTakeOff, QuickLight } from './types.gen.ts';
import { apiURL } from './base.ts';

/** How long a command has to answer before it is "unconfirmed". */
export const CONFIRM_MS = 5000;

/** Each command's own fields. */
export interface CommandArgs {
  'look.change': LookChange;
  'look.take_off': LookTakeOff;
  quick_light: QuickLight;
  'dimmer.set': DimmerSet;
  'dimmer.raise': DimmerRaise;
  undo: Record<string, never>;
  'conflict.settle': ConflictSettle;
}

export type Outcome =
  | { kind: 'done'; reply: CommandReply }
  | { kind: 'refused'; code: string; text: string; fix?: string }
  | { kind: 'unconfirmed' };

/** The refusal for a press made while the link is not live: nothing was sent. */
export const NOT_SENT: Outcome = {
  kind: 'refused', code: 'not_live',
  text: "Glowstack isn't answering this screen right now, so nothing was sent.",
  fix: 'Wait for the connection, then try again.',
};

export interface SendOptions {
  /** The id: give the first send's again for "Try again"; a new one otherwise. */
  id?: string;
  /** The undo step: a drag's commands share one. */
  group?: string;
  /** The person's yes to a command that asked first ("needs_confirm"). */
  confirm?: boolean;
}

export interface Sent {
  id: string;
  outcome: Promise<Outcome>;
}

/** A press: stamped when made, sent by fire (once). */
export interface Pressed {
  id: string;
  fire(): Sent;
}

export interface CommandsOptions {
  base: string;
  /** The stamp at the press: Connection.stamp(). */
  stamp(): Freshness | null;
  /** This screen's session, its socket's epoch and the server's boot, now. */
  session(): { session: string; epoch: number; boot: string };
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  /** A new id; random by default. */
  newID?: () => string;
}

export interface Commands {
  /** send presses and sends at once. */
  send<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Sent;
  /**
   * press reads the stamp now, at the press, and sends when fired: for a
   * value held back while another is in flight (newest). The hub judges
   * it by when it was pressed, so one fired late is refused, not done late.
   */
  press<N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions): Pressed;
}

/** randomID is 16 random bytes as hex: crypto.randomUUID needs a secure page, which a home network's http is not. */
export function randomID(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function createCommands(o: CommandsOptions): Commands {
  const doFetch = o.fetch ?? ((url, init) => fetch(url, init));
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((h: unknown) => clearTimeout(h as number));
  const newID = o.newID ?? randomID;
  let seq = 0;
  const post = (name: string, body: string): Promise<Outcome> => {
    const abort = new AbortController();
    return new Promise<Outcome>((resolve) => {
      let settled = false;
      const settle = (out: Outcome) => {
        if (settled) return;
        settled = true;
        cancel(timer);
        resolve(out);
      };
      const timer = later(() => {
        // No answer in time: it may still arrive and be refused, or may
        // have been done. Either way the state will say; nothing is sent
        // again.
        abort.abort();
        settle({ kind: 'unconfirmed' });
      }, CONFIRM_MS);
      doFetch(apiURL(o.base, 'do/' + name), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: abort.signal,
      }).then(async (res) => {
        const data = (await res.json()) as Partial<CommandReply & ErrorReply>;
        if (res.ok && typeof data.v === 'number') {
          settle({ kind: 'done', reply: data as CommandReply });
        } else if (!res.ok && res.status < 500 && data.error && typeof data.error.text === 'string') {
          const e = data.error;
          settle({ kind: 'refused', code: e.code, text: e.text, ...(e.fix ? { fix: e.fix } : {}) });
        } else {
          settle({ kind: 'unconfirmed' }); // an answer that says nothing for sure
        }
      }).catch(() => settle({ kind: 'unconfirmed' }));
    });
  };
  const press = <N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts: SendOptions = {}): Pressed => {
    const id = opts.id ?? newID();
    const fresh = o.stamp();
    const { session, epoch, boot } = o.session();
    seq += 1;
    const body = fresh && JSON.stringify({
      ...args, boot, session, epoch, fresh, seq, id,
      ...(opts.group ? { group: opts.group } : {}),
      ...(opts.confirm ? { confirm: true } : {}),
    });
    let sent: Sent | null = null;
    return {
      id,
      fire() {
        sent ??= { id, outcome: body ? post(name, body) : Promise.resolve(NOT_SENT) };
        return sent;
      },
    };
  };
  return {
    press,
    send: (name, args, opts) => press(name, args, opts).fire(),
  };
}

/** applied reports whether a store at version v holds a done command's effect (plan 3.2, "Pending"). */
export function applied(v: number, reply: CommandReply): boolean {
  return v >= reply.v;
}

/**
 * newest keeps at most one command in flight for one value (a dimmer, a
 * look's brightness) while it is dragged (plan 3.2, "Order"). Each value is
 * pressed when set, so it carries the stamp of its own moment; it is sent
 * at once if nothing is in flight, and otherwise only the newest press
 * waits, sent when the reply to the one in flight comes back, whatever it
 * was. Presses in between are dropped, never queued, and nothing is sent
 * twice.
 */
export function newest<T>(press: (value: T) => Pressed, onOutcome?: (value: T, out: Outcome) => void): (value: T) => void {
  let busy = false;
  let waiting: { value: T; pressed: Pressed } | null = null;
  const go = (value: T, pressed: Pressed) => {
    busy = true;
    void pressed.fire().outcome.then((out) => {
      onOutcome?.(value, out);
      busy = false;
      const next = waiting;
      waiting = null;
      if (next) go(next.value, next.pressed);
    });
  };
  return (value: T) => {
    const pressed = press(value);
    if (busy) waiting = { value, pressed };
    else go(value, pressed);
  };
}
