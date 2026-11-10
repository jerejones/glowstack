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
//  4. The server sends a text message at least every second (a heartbeat
//     when there is nothing else), each with its clock. When the client
//     has heard nothing for 4 seconds (a phone that walked out of Wi-Fi
//     range, one that slept, a proxy that hung) it takes the link for dead
//     and closes it. A command carries stamp(), so the server refuses one
//     that took too long to arrive.
//  5. When the socket closes, the store says so at once and the client
//     tries again 1, 2, 4, 8, then every 10 seconds, or at once when the
//     page is shown again or the device comes back online (nudge). Nothing
//     is queued while it is closed: commands made under the old epoch are
//     refused by the server and the screen asks the person again.

import { apiURL } from './base.ts';
import { frameSeq, parseFrame, type Frame } from './frames.ts';
import type { Store } from './store.ts';
import type { FrameWatch, Freshness, SessionReply, StateMessage, Topics, WatchingMessage } from './types.gen.ts';

/** Close codes the server ends a socket with (uiapi socket.go). */
export const CLOSE_NO_SESSION = 4404;
export const CLOSE_REPLACED = 4409;
export const CLOSE_TOO_MANY = 4429;

/** The waits between tries, in ms; the last repeats. */
export const RETRY_MS = [1000, 2000, 4000, 8000, 10000];

/**
 * How long the client waits without hearing anything before it takes the
 * link for dead. The server says something at least every second (a
 * heartbeat when there is nothing else), so this is four missed beats.
 */
export const SILENT_MS = 4000;
/** How often it checks. */
export const WATCHDOG_MS = 250;
/**
 * After a page's timers were held up (a phone asleep, a hidden tab the
 * browser throttles), the messages that came meanwhile may not have been
 * read yet: the link gets this long to be heard before it counts as lost.
 */
export const RESUME_GRACE_MS = 2000;
/** How long the request for a session may take before it counts as a failed try. */
export const SESSION_LIMIT_MS = 5000;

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
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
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
  /**
   * stamp is how fresh this screen's view is, for a command pressed now:
   * the server's clock in the newest text message heard, and how long ago
   * it was heard. Every command carries it, read at the press (decision
   * F3b.10), and the server refuses one that arrives too late. It is null
   * while the link is not open: no command may be made then.
   */
  stamp(): Freshness | null;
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
  let asking: AbortController | null = null; // the request for a session under way
  // The server's clock in the newest text message, and when it was heard
  // (by this page's clock).
  let serverAt = 0;
  let serverHeard = 0;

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
    // The request for a session has SESSION_LIMIT_MS: on a link that came
    // back after an outage, a request sent while it was down can wait out
    // TCP's backoff for a minute or more. Past the limit it is a failed
    // try, and the next try is a new request.
    const mine = new AbortController();
    asking = mine;
    const limit = later(() => mine.abort(), SESSION_LIMIT_MS);
    let reply: SessionReply;
    try {
      const res = await doFetch(apiURL(o.base, 'sessions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: o.device, name: o.name, ...(saved ? { resume: saved.session } : {}) }),
        signal: mine.signal,
      });
      if (!res.ok) throw new Error(`sessions answered ${res.status}`);
      reply = (await res.json()) as SessionReply;
    } catch {
      cancel(limit);
      if (asking !== mine) return; // nudge started another
      asking = null;
      retry();
      return;
    }
    cancel(limit);
    if (asking !== mine || closed) return;
    asking = null;
    if (saved && !reply.resumed) o.store.setSessionLost(true);
    saved = { session: reply.session, boot: reply.boot };
    save(o.storage, saved);

    const sock = open(socketURL(o.base, reply.session));
    ws = sock;
    ready = false;
    let heard = now();
    let checked = now();
    // The watchdog: a socket nothing has come from for SILENT_MS is dead,
    // whatever the browser says. It runs from the time the socket is made,
    // so a handshake that hangs is caught too. When its timer comes late
    // (a phone that slept, a hidden tab the browser throttles), what came
    // meanwhile may not have been read yet, so the link gets
    // RESUME_GRACE_MS to be heard: a woken phone on a dead link says so
    // within that, and one on a live link hears a beat first.
    const check = () => {
      if (ws !== sock || closed) return;
      const t = now();
      if (t - checked > 4 * WATCHDOG_MS) heard = Math.max(heard, t - SILENT_MS + RESUME_GRACE_MS);
      checked = t;
      if (t - heard > SILENT_MS) {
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
      let msg: { type?: string; at?: number };
      try {
        msg = JSON.parse(ev.data) as { type?: string; at?: number };
      } catch {
        return;
      }
      if (typeof msg.at === 'number' && msg.at > 0) {
        serverAt = msg.at;
        serverHeard = now();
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
    stamp() {
      if (closed || !ws || !ready || o.store.getSnapshot().status.kind !== 'open' || serverAt === 0) return null;
      return { heard: serverAt, ago: Math.max(0, Math.round(now() - serverHeard)) };
    },
    nudge() {
      // Open, or never lost: nothing to do. Otherwise start again now,
      // abandoning a request or a socket that has not answered yet.
      if (closed || (ws && ready) || o.store.getSnapshot().status.kind !== 'lost') return;
      if (timer !== null) cancel(timer);
      timer = null;
      asking?.abort();
      asking = null;
      if (ws) {
        const s = ws;
        lost(s);
        s.close();
      }
      void start();
    },
    close() {
      closed = true;
      asking?.abort();
      if (timer !== null) cancel(timer);
      const s = ws;
      ws = null;
      s?.close(1000, 'closed');
    },
  };
}
