// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The REST helpers: every request goes to /api/v1/..., relative to the
// page's <base>, and ends as an Outcome a control can show.

import { apiURL, pageAPIBase } from './base.ts';
import type { CommandReply } from './model.ts';

/** How long a request may take before a control calls it unconfirmed. */
export const CONFIRM_MS = 5000;

export type Outcome =
  | { kind: 'done'; reply: CommandReply }
  | { kind: 'refused'; code: string; text: string; fix?: string }
  | { kind: 'unconfirmed'; pressed?: number }
  | { kind: 'restarted' };

/** The refusal for a press made while the link is not live: nothing was sent. */
export const NOT_SENT: Outcome = {
  kind: 'refused', code: 'not_live',
  text: "Glowstack isn't answering this screen right now, so nothing was sent.",
  fix: 'Wait for the connection, then try again.',
};

/** A request on its way. */
export interface Sent {
  id: string;
  outcome: Promise<Outcome>;
}

/** A request made when fired (once): a dragged value held back while another is on its way. */
export interface Pressed {
  id: string;
  fire(): Sent;
}

/** randomID is 16 random bytes as hex: crypto.randomUUID needs a secure page, which a home network's http is not. */
export function randomID(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** url is the address of an API path (no leading slash). */
export function url(path: string): string {
  return apiURL(typeof document === 'undefined' ? '/api/v1/' : pageAPIBase(document), path);
}

/** getJSON fetches an API path's JSON, throwing the server's error words on a failure. */
export async function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url(path), signal ? { signal } : {});
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()) as T;
}

async function errorText(res: Response): Promise<string> {
  try {
    const b = (await res.json()) as { error?: string };
    if (b.error) return b.error;
  } catch {
    // not JSON
  }
  return `The server answered ${res.status}.`;
}

/** call sends one request and resolves to its outcome; the body's JSON is the reply's data. */
export async function call(method: string, path: string, body?: unknown): Promise<Outcome> {
  let res: Response;
  try {
    res = await fetch(url(path), {
      method,
      signal: AbortSignal.timeout(CONFIRM_MS),
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    return { kind: 'unconfirmed', pressed: performance.now() };
  }
  let data: unknown = null;
  try {
    data = res.status === 204 ? null : await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const e = (data ?? {}) as { error?: string; code?: string };
    return { kind: 'refused', code: e.code ?? `http_${res.status}`, text: e.error ?? `The server answered ${res.status}.` };
  }
  return { kind: 'done', reply: replyOf(data) };
}

/** replyOf is a REST body as the reply the screens read. */
export function replyOf(data: unknown): CommandReply {
  const d = (data ?? {}) as { id?: string };
  return { v: 0, text: '', ids: d.id ? [d.id] : [], undo: null, undo_step: null, data };
}

// Who waits for the answer of a press another fired (kit/setting.ts): the ids pressed while a caller sends, and
// the outcome of each once fired.
let collecting: string[] | null = null;
const fired = new Map<string, Promise<Outcome>>();
const waiting = new Map<string, Set<(out: Promise<Outcome>) => void>>();
const pressListeners = new Set<(group: string | undefined) => void>();

/** collectPresses runs fn and gives the ids of the presses it made, in order. */
export function collectPresses(fn: () => void): string[] {
  const was = collecting;
  const ids: string[] = [];
  collecting = ids;
  try {
    fn();
  } finally {
    collecting = was;
  }
  return ids;
}

/** answerOf is the outcome of the press with this id once it is fired, and a way to stop waiting. */
export function answerOf(id: string): { outcome: Promise<Outcome>; cancel: () => void } {
  const f = fired.get(id);
  if (f) return { outcome: f, cancel: () => {} };
  let mine: (out: Promise<Outcome>) => void = () => {};
  const outcome = new Promise<Outcome>((resolve) => {
    mine = (out) => resolve(out);
  });
  const set = waiting.get(id) ?? new Set();
  set.add(mine);
  waiting.set(id, set);
  return { outcome, cancel: () => set.delete(mine) };
}

/** onCommandPressed tells fn of every press, with its undo group. */
export function onCommandPressed(fn: (group: string | undefined) => void): () => void {
  pressListeners.add(fn);
  return () => pressListeners.delete(fn);
}

/** pressOf makes a press that runs request when fired, and tells the listeners above of it. */
export function pressOf(request: () => Promise<Outcome>, group?: string): Pressed {
  const id = randomID();
  collecting?.push(id);
  for (const fn of pressListeners) fn(group);
  let sent: Sent | null = null;
  return {
    id,
    fire() {
      if (sent) return sent;
      const outcome = request();
      sent = { id, outcome };
      fired.set(id, outcome);
      void outcome.then(() => fired.delete(id));
      const set = waiting.get(id);
      waiting.delete(id);
      for (const fn of set ?? []) fn(outcome);
      return sent;
    },
  };
}
