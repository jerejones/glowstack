// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The screen's connection to Glowstack: its session and its one socket.
// docs/architecture.md, "The socket", is the contract; in short:
//
//  1. POST sessions with the session this tab had (sessionStorage), if
//     any. When the server no longer knows it (it restarted), the store
//     says the session was lost: the try-on and undo are gone.
//  2. Open the socket (ws: or wss:, as the page) with that session. Its
//     first message carries every watched topic, the epoch, and the
//     session it is bound to, which is a new one for a duplicated tab;
//     that one is kept from then on.
//  3. Send the screen's watch again on every new socket, and acknowledge
//     each frame as it arrives: the server sends the next only then.
//  4. The server sends something at least every 5 seconds (a heartbeat
//     when there is nothing else). When the client has heard nothing for
//     15 seconds (a phone that walked out of Wi-Fi range, one that slept,
//     a proxy that hung) it takes the link for dead and closes it.
//  5. When the socket closes, the store says so at once and the client
//     tries again 1, 2, 4, 8, then every 10 seconds, or at once when the
//     page is shown again or the device comes back online (nudge). Nothing
//     is queued while it is closed: commands made under the old epoch are
//     refused by the server and the screen asks the person again.

import { apiURL } from './base.ts';
import { frameSeq, parseFrame, type Frame } from './frames.ts';
import type { Store } from './store.ts';
import type { FrameWatch, SessionReply, StateMessage, Topics, WatchingMessage } from './types.gen.ts';

/** Close codes the server ends a socket with (uiapi socket.go). */
export const CLOSE_NO_SESSION = 4404;
export const CLOSE_REPLACED = 4409;
export const CLOSE_TOO_MANY = 4429;

/** The waits between tries, in ms; the last repeats. */
export const RETRY_MS = [1000, 2000, 4000, 8000, 10000];

/** How long the client waits without hearing anything before it takes the link for dead. */
export const SILENT_MS = 15000;
/** How often it checks. */
export const WATCHDOG_MS = 500;

/** Every topic, in the order the server lists them; what a watch of null asks for. */
export const ALL_TOPICS: (keyof Topics)[] = ['server', 'house', 'strips', 'dimmers', 'looks', 'presence'];

/** Where this tab keeps its session. */
export const SESSION_KEY = 'glowstack.session';

/** The parts of WebSocket the connection uses, so tests can stand in. */
export interface SocketLike {
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface ConnectOptions {
  /** The API's root URL (apiBase). */
  base: string;
  store: Store;
  /** The kind of screen, and the name its person gave it. */
  device: string;
  name: string;
  /** sessionStorage, or null where there is none. */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  onFrame?: (frame: Frame) => void;
  onWatching?: (w: WatchingMessage) => void;
  // Stand-ins for tests.
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  socket?: (url: string) => SocketLike;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

/** What the screen wants sent: topics (null for every topic) and frames (null for none). */
export interface Watch {
  topics: (keyof Topics)[] | null;
  frames: FrameWatch | null;
}

export interface Connection {
  /**
   * watch replaces what the socket sends, now and on every later socket.
   * The server is always sent a list: null here is every topic.
   */
  watch(w: Watch): void;
  /** nudge tries again at once, if the connection is lost (the page was shown, the device is online). */
  nudge(): void;
  /** close ends the connection for good. */
  close(): void;
}

/** socketURL is the socket's URL: the API's, with ws: or wss: as the page has http: or https:. */
export function socketURL(base: string, session: string): string {
  const u = new URL(apiURL(base, 'ws'));
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.searchParams.set('session', session);
  return u.href;
}

interface Saved {
  session: string;
  boot: string;
}

function readSaved(storage: ConnectOptions['storage']): Saved | null {
  try {
    const raw = storage?.getItem(SESSION_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Saved>) : null;
    return v && typeof v.session === 'string' && typeof v.boot === 'string' ? { session: v.session, boot: v.boot } : null;
  } catch {
    return null;
  }
}

function save(storage: ConnectOptions['storage'], s: Saved) {
  try {
    storage?.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    // A page with no storage keeps its session for as long as it is open.
  }
}

/** connect starts the connection and keeps it up until close. */
export function connect(o: ConnectOptions): Connection {
  const doFetch = o.fetch ?? ((url, init) => fetch(url, init));
  const open = o.socket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const now = o.now ?? (() => Date.now());
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((h: unknown) => clearTimeout(h as number));

  let saved = readSaved(o.storage);
  let watch: Watch | null = null;
  let ws: SocketLike | null = null;
  let ready = false; // ws is open
  let tries = 0;
  let timer: unknown = null;
  let closed = false;

  const retry = (ms?: number, tooMany?: string) => {
    if (closed) return;
    const wait = ms ?? RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]!;
    tries++;
    const was = o.store.getSnapshot().status;
    const since = was.kind === 'lost' ? was.since : now();
    o.store.setStatus(tooMany ? { kind: 'lost', since, retryAt: now() + wait, tooMany } : { kind: 'lost', since, retryAt: now() + wait });
    timer = later(start, wait);
  };

  // lost forgets the socket, if it is still the current one.
  const lost = (sock: SocketLike) => {
    if (ws === sock) {
      ws = null;
      ready = false;
    }
  };

  const sendWatch = () => {
    if (ws && ready && watch) ws.send(JSON.stringify({ type: 'watch', topics: watch.topics ?? ALL_TOPICS, frames: watch.frames }));
  };

  async function start() {
    timer = null;
    if (closed) return;
    let reply: SessionReply;
    try {
      const res = await doFetch(apiURL(o.base, 'sessions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: o.device, name: o.name, ...(saved ? { resume: saved.session } : {}) }),
      });
      if (!res.ok) throw new Error(`sessions answered ${res.status}`);
      reply = (await res.json()) as SessionReply;
    } catch {
      retry();
      return;
    }
    if (closed) return;
    if (saved && !reply.resumed) o.store.setSessionLost(true);
    saved = { session: reply.session, boot: reply.boot };
    save(o.storage, saved);

    const sock = open(socketURL(o.base, reply.session));
    ws = sock;
    ready = false;
    let heard = now();
    // The watchdog: a socket nothing has come from for SILENT_MS is dead,
    // whatever the browser says. It runs from the time the socket is made,
    // so a handshake that hangs is caught too. Timers stop while a phone
    // sleeps; the first check after it wakes finds the silence.
    const check = () => {
      if (ws !== sock || closed) return;
      if (now() - heard > SILENT_MS) {
        lost(sock);
        sock.close();
        retry();
        return;
      }
      later(check, WATCHDOG_MS);
    };
    later(check, WATCHDOG_MS);
    sock.binaryType = 'arraybuffer';
    sock.onopen = () => {
      heard = now();
      ready = true;
      sendWatch();
    };
    sock.onmessage = (ev) => {
      heard = now();
      if (ev.data instanceof ArrayBuffer) {
        // Acknowledge at once: the server sends no next frame until then.
        sock.send(JSON.stringify({ type: 'ack', frame: frameSeq(ev.data) }));
        const fr = parseFrame(ev.data);
        if (fr) o.onFrame?.(fr);
        return;
      }
      if (typeof ev.data !== 'string') return;
      let msg: { type?: string };
      try {
        msg = JSON.parse(ev.data) as { type?: string };
      } catch {
        return;
      }
      if (msg.type === 'state') {
        const st = msg as StateMessage;
        if (st.first) {
          tries = 0;
          if (st.session && saved && st.session !== saved.session) {
            // A duplicated tab: the server gave this one its own session.
            saved = { session: st.session, boot: saved.boot };
            save(o.storage, saved);
          }
        }
        o.store.apply(st);
      } else if (msg.type === 'watching') {
        o.onWatching?.(msg as WatchingMessage);
      }
    };
    sock.onerror = () => {};
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      lost(sock);
      if (closed) return;
      if (ev.code === CLOSE_REPLACED) {
        // Another socket took this screen's session: it is that screen's
        // now, try-on and undo with it. Start a new one, and say so.
        saved = null;
        o.store.setSessionLost(true);
        retry(0);
      } else if (ev.code === CLOSE_NO_SESSION) {
        // The server forgot the session between the two steps: ask again,
        // at once the first time.
        retry(tries === 0 ? 0 : undefined);
      } else if (ev.code === CLOSE_TOO_MANY) {
        retry(RETRY_MS[RETRY_MS.length - 1], ev.reason || 'Glowstack is open on too many screens.');
      } else {
        retry();
      }
    };
  }

  void start();
  return {
    watch(w) {
      watch = w;
      sendWatch();
    },
    nudge() {
      if (closed || ws || timer === null) return;
      cancel(timer);
      timer = null;
      void start();
    },
    close() {
      closed = true;
      if (timer !== null) cancel(timer);
      const s = ws;
      ws = null;
      s?.close(1000, 'closed');
    },
  };
}
