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
//  4. The link is live only on an answer to a question this screen asked
//     (section 8, decision F3b.8): it pings, numbered, every 0.5 s and at
//     once on every uncertainty, and only the hub's pong to a ping sent
//     after the last uncertainty counts, dated from when that ping was
//     sent. Reading any other message, or a pong to an older ping, proves
//     nothing. The gate is open while the newest counted ping was sent less
//     than 3 s ago; otherwise the screen is Checking, and after 1.5 s of
//     that, Lost. It keeps asking on the same socket, and after 5 s more
//     of Lost with no answer it closes the socket and starts again.
//  5. When the socket closes, the store says so at once and the client
//     tries again 1, 2, 4, 8, then every 10 seconds, or at once when the
//     page is shown again or the device comes back online. Nothing is
//     queued while it is closed, and a command carries stamp(), so the hub
//     refuses one outside its deadline (F3b.10).

import { apiURL } from './base.ts';
import { noteServerWall } from './serverClock.ts';
import { frameSeq, parseFrame, type Frame } from './frames.ts';
import type { AllTopics, Store } from './store.ts';
import type { FrameWatch, Freshness, PongMessage, SessionReply, StateMessage, Topics, WatchingMessage } from './types.gen.ts';

/** Close codes the server ends a socket with (uiapi socket.go). */
export const CLOSE_NO_SESSION = 4404;
export const CLOSE_REPLACED = 4409;
export const CLOSE_TOO_MANY = 4429;

/** The waits between tries, in ms; the last repeats. */
export const RETRY_MS = [1000, 2000, 4000, 8000, 10000];

/** How often the client pings while nothing else asks it to. */
export const PING_MS = 500;
/** The gate is open while the newest counted ping was sent less than this ago. */
export const GATE_MS = 3000;
/** How long the screen may be Checking before it is Lost. */
export const CHECKING_MS = 1500;
/**
 * How long it may be Lost on this socket, still asking, before it closes
 * the socket and starts again. Lost is what the screen says; a counted
 * pong on the same socket opens it again (a slow link's first answers).
 */
export const RESTART_MS = 5000;
/**
 * How often the client checks. A check that runs late (a busy device, a
 * throttled tab) is no uncertainty: the monotonic clock ran meanwhile, so
 * the evidence's age is exact at every check and every press, and the 3 s
 * rule shuts the gate if the evidence grew old. What a late check cannot
 * show, a sleep the monotonic clock did not count, the tripwire shows.
 */
export const WATCHDOG_MS = 250;
/**
 * The wall clock running this much further than the monotonic clock
 * between two checks means the device slept with its monotonic clock
 * stopped, or the clock was set forward: an uncertainty.
 */
export const TRIPWIRE_MS = 2000;
/** How long a new socket has to open before it counts as a failed try. */
export const HANDSHAKE_MS = 5000;
/** How long the request for a session may take before it counts as a failed try. */
export const SESSION_LIMIT_MS = 5000;

/** Every topic, in the order the server lists them; what a watch of null asks for. */
export const ALL_TOPICS: (keyof Topics)[] = ['server', 'house', 'strips', 'dimmers', 'looks', 'presence', 'power', 'mine'];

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
  /** The kind of screen, and the name its person gave it (read again for each session asked for). */
  device: string;
  name: string | (() => string);
  /** sessionStorage, or null where there is none. */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  onFrame?: (frame: Frame) => void;
  onWatching?: (w: WatchingMessage) => void;
  /**
   * onFloor is given the session's seq floor from each socket's first
   * message (StateMessage.seq), before that message makes the screen live:
   * the commands raise their counter to it (Commands.floor).
   */
  onFloor?: (seq: number) => void;
  // Stand-ins for tests.
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  socket?: (url: string) => SocketLike;
  /** The clock every duration is measured with: monotonic (performance.now()). */
  mono?: () => number;
  /** The time of day (Date.now()): shown, and the tripwire, never a duration. */
  wall?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

/** What the screen wants sent: topics (null for every topic) and frames (null for none). */
export interface Watch {
  topics: (keyof AllTopics)[] | null;
  frames: FrameWatch | null;
}

export interface Connection {
  /**
   * watch replaces what the socket sends, now and on every later socket.
   * The server is always sent a list: null here is every topic.
   */
  watch(w: Watch): void;
  /** nudge tries again at once, if the connection is lost (the device is online). */
  nudge(): void;
  /**
   * wake says the page has resumed (shown again, pageshow, resume): an
   * uncertainty, so the gate shuts until a ping sent now is answered, and
   * a lost connection tries again at once.
   */
  wake(): void;
  /**
   * stamp is a command's stamp, read at the press (decision F3b.10): the
   * newest counted pong (its ping's number and the hub's time) and how
   * long ago, on the page's monotonic clock, that ping was sent. It is
   * null unless the gate is open, checked now: then nothing may be sent.
   */
  stamp(): Freshness | null;
  /**
   * stampAfter is the stamp for a press stamp() found no evidence for while the screen was not Lost (WP21): a page
   * whose own work or a busy device kept it from pinging and from reading its pongs for 3 s has old evidence at the
   * press, though the screen still showed the link open and the link may be fine. It pings now and resolves with the
   * stamp the answer to that ping (or a later one) gives, at the moment it is counted, so its ago is from that ping
   * to then; or null as soon as the link is Lost, its socket ends or the connection is closed, or once CHECKING_MS
   * have passed since the press (its deadline, fixed at the press: a later ping does not renew it, and a pong read
   * after it, by a page that could not run, is too late; WP21 review 1, M1): then nothing may be sent, and the press
   * is said not sent. The hub's rule (F3b.10) judges a stamp given within it as it judges any.
   */
  stampAfter(): Promise<Freshness | null>;
  /**
   * pingNow sends the socket's ordinary ping at once, outside the page's own pinging (for the end-to-end tests'
   * paused holds: the page's clock is stopped there, so it sends none of its own; harness.mjs, paused). Its pong is
   * taken as any pong is. It changes nothing a person sees and nothing about when the app itself pings.
   */
  pingNow(): void;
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

/** Liveness is one socket's evidence, on the monotonic clock (docs/architecture.md, "The socket", section 8). */
interface Liveness {
  sock: SocketLike;
  /** The number the next ping gets, and when each recent one was sent. */
  next: number;
  sent: Map<number, number>;
  lastPing: number;
  /** Only a pong to a ping numbered at least this counts. */
  floor: number;
  /** The newest counted pong, and when its ping was sent. */
  counted: { n: number; at: number; sent: number } | null;
  /** When the screen began Checking (and so, 1.5 s later, Lost), or null while open. */
  checkingSince: number | null;
  /** The last check, on both clocks, to see a late check and the tripwire. */
  checkMono: number;
  checkWall: number;
  /** Whether this socket's first state has come; the gate opens only after it. */
  first: boolean;
}

/** connect starts the connection and keeps it up until close. */
export function connect(o: ConnectOptions): Connection {
  const doFetch = o.fetch ?? ((url, init) => fetch(url, init));
  const open = o.socket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const mono = o.mono ?? (() => performance.now());
  const wall = o.wall ?? (() => Date.now());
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
  let cur: Liveness | null = null; // the current socket's evidence
  // Presses waiting for evidence (stampAfter), each with the socket it was made on and its deadline: CHECKING_MS
  // after the press, on the monotonic clock, fixed then. No later ping or pong moves it (WP21 review 1, M1).
  const waiting = new Set<{ lv: Liveness; until: number; done: (s: Freshness | null) => void }>();
  // settleWaiting answers each press waiting that can be answered now, in the order they were pressed: null once its
  // socket is no longer current, the link is Lost or its deadline has passed, whatever has come meanwhile (a pong read
  // after a page that could not run is read at the time it is read); its stamp once the gate is open, within it. It is
  // run wherever a waiting press can end: a pong, the watchdog's every check, Lost, a socket gone, close.
  const settleWaiting = () => {
    for (const w of [...waiting]) {
      const t = mono();
      const gone = closed || cur !== w.lv || ws !== w.lv.sock || !ready || o.store.getSnapshot().status.kind === 'lost' || t > w.until;
      const s = gone ? null : stampOf(w.lv, t);
      if (!gone && s === null) continue;
      waiting.delete(w);
      w.done(s);
    }
  };
  // stampOf is the stamp lv gives at t, or null while its gate is shut.
  const stampOf = (lv: Liveness, t: number): Freshness | null => {
    if (!live(lv, t) || lv.counted === null) return null;
    return { n: lv.counted.n, at: lv.counted.at, ago: Math.round(t - lv.counted.sent) };
  };

  const retry = (ms?: number, tooMany?: string) => {
    if (closed) return;
    const wait = ms ?? RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]!;
    tries++;
    const was = o.store.getSnapshot().status;
    // The time of day the bar shows: the one wall-clock reading.
    const since = was.kind === 'lost' ? was.since : wall();
    o.store.setStatus(tooMany ? { kind: 'lost', since, tooMany } : { kind: 'lost', since });
    settleWaiting();
    timer = later(start, wait);
  };

  // lost forgets the socket, if it is still the current one.
  const lost = (sock: SocketLike) => {
    if (ws === sock) {
      ws = null;
      ready = false;
      cur = null;
      settleWaiting();
    }
  };

  const sendWatch = () => {
    if (ws && ready && watch) ws.send(JSON.stringify({ type: 'watch', topics: watch.topics ?? ALL_TOPICS, frames: watch.frames }));
  };

  // ping asks the hub, numbered, and remembers when.
  const ping = (lv: Liveness, t: number) => {
    if (ws !== lv.sock || !ready) return;
    const n = lv.next++;
    lv.sent.set(n, t);
    if (lv.sent.size > 64) lv.sent.delete(lv.sent.keys().next().value!);
    lv.lastPing = t;
    lv.sock.send(JSON.stringify({ type: 'ping', n }));
  };

  const live = (lv: Liveness, t: number) => lv.first && lv.counted !== null && t - lv.counted.sent < GATE_MS;

  // checking shuts the gate; the 1.5 s start when it first shuts, and
  // further uncertainty does not restart them.
  const checking = (lv: Liveness, t: number) => {
    if (lv.checkingSince === null) lv.checkingSince = t;
    if (o.store.getSnapshot().status.kind === 'open') o.store.setStatus({ kind: 'checking' });
  };

  // uncertain: a new socket, a resume, the page shown, the tripwire. The evidence no longer counts: the floor rises to the ping
  // sent now, and only its answer, or a later one's, opens the gate.
  const uncertain = (lv: Liveness, t: number) => {
    lv.floor = lv.next;
    lv.counted = null;
    checking(lv, t);
    ping(lv, t);
  };

  // observe notes a check at t: with the wall clock run ahead of the
  // monotonic one (a sleep it did not count, or the clock set forward), it
  // is an uncertainty. A late check alone is not: it is the device's news,
  // not the link's (see WATCHDOG_MS).
  const observe = (lv: Liveness, t: number) => {
    const w = wall();
    const gap = t - lv.checkMono;
    const tripped = w - lv.checkWall - gap > TRIPWIRE_MS;
    lv.checkMono = t;
    lv.checkWall = w;
    if (tripped) uncertain(lv, t);
  };

  // pong: the hub answered. It counts only for a ping this socket sent at
  // or above the floor.
  const pong = (lv: Liveness, p: PongMessage) => {
    const sentAt = lv.sent.get(p.n);
    if (sentAt === undefined || p.n < lv.floor) return;
    if (lv.counted === null || p.n > lv.counted.n) lv.counted = { n: p.n, at: p.at, sent: sentAt };
    if (live(lv, mono())) {
      lv.checkingSince = null;
      const k = o.store.getSnapshot().status.kind;
      if (k === 'checking' || k === 'lost') {
        tries = 0;
        o.store.setStatus({ kind: 'open' });
      }
    }
    settleWaiting();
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
        body: JSON.stringify({ device: o.device, name: typeof o.name === 'function' ? o.name() : o.name, ...(saved ? { resume: saved.session } : {}) }),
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
    const made = mono();
    const lv: Liveness = { sock, next: 1, sent: new Map(), lastPing: made, floor: 1, counted: null, checkingSince: null,
      checkMono: made, checkWall: wall(), first: false };
    cur = lv;
    // The check: pings on time, shuts the gate when the evidence is 3 s
    // old, and calls the link lost after 1.5 s of Checking (or a socket
    // that has not opened in HANDSHAKE_MS). Every duration is on the
    // monotonic clock; only a counted pong is evidence.
    const check = () => {
      if (ws !== sock || closed) return;
      const t = mono();
      if (!ready) {
        if (t - made > HANDSHAKE_MS) {
          lost(sock);
          sock.close();
          retry();
          return;
        }
        later(check, WATCHDOG_MS);
        return;
      }
      observe(lv, t);
      if (t - lv.lastPing >= PING_MS) ping(lv, t);
      if (!live(lv, t)) checking(lv, t);
      // A press past its deadline is refused at the first check that sees it, answer or none.
      if (waiting.size > 0) settleWaiting();
      const unanswered = lv.checkingSince === null ? 0 : t - lv.checkingSince;
      if (unanswered >= CHECKING_MS + RESTART_MS) {
        // Lost, and still no answer on this socket: start again.
        lost(sock);
        sock.close();
        retry();
        return;
      }
      if (unanswered >= CHECKING_MS && o.store.getSnapshot().status.kind !== 'lost') {
        // Lost: the house grays and the bar says so. The socket keeps
        // asking; a counted pong opens it again.
        o.store.setStatus({ kind: 'lost', since: wall() });
        settleWaiting();
      }
      later(check, WATCHDOG_MS);
    };
    later(check, WATCHDOG_MS);
    sock.binaryType = 'arraybuffer';
    sock.onopen = () => {
      if (ws !== sock) return;
      ready = true;
      const t = mono();
      lv.checkMono = t;
      lv.checkWall = wall();
      sendWatch();
      uncertain(lv, t); // a new socket: Checking until a pong
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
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
          // First, before anything below can make a command possible.
          o.onFloor?.(st.seq ?? 0);
          if (st.session && saved && st.session !== saved.session) {
            // A duplicated tab: the server gave this one its own session.
            saved = { session: st.session, boot: saved.boot };
            save(o.storage, saved);
          }
        }
        o.store.apply(st);
        if (st.first) {
          lv.first = true;
          checking(lv, mono()); // the first state is not evidence: a pong is
        }
      } else if (msg.type === 'pong') {
        pong(lv, msg as PongMessage);
        noteServerWall((msg as PongMessage).wall, wall());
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

  const nudge = () => {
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
  };

  void start();
  return {
    watch(w) {
      watch = w;
      sendWatch();
    },
    stamp() {
      const lv = cur;
      if (closed || !lv || ws !== lv.sock || !ready) return null;
      const t = mono();
      observe(lv, t); // a press after a sleep or a clock jump proves nothing
      if (o.store.getSnapshot().status.kind !== 'open') return null;
      return stampOf(lv, t);
    },
    stampAfter() {
      const lv = cur;
      if (closed || !lv || ws !== lv.sock || !ready || !lv.first || o.store.getSnapshot().status.kind === 'lost') return Promise.resolve(null);
      const t = mono();
      observe(lv, t);
      return new Promise((done) => {
        waiting.add({ lv, until: t + CHECKING_MS, done });
        ping(lv, t); // its answer is the evidence; an older ping's still counts if it is under 3 s old when read
        settleWaiting();
      });
    },
    pingNow() {
      const lv = cur;
      if (lv && ws === lv.sock && ready && !closed) ping(lv, mono());
    },
    wake() {
      const lv = cur;
      if (lv && ws === lv.sock && ready && !closed) uncertain(lv, mono());
      nudge();
    },
    nudge,
    close() {
      closed = true;
      settleWaiting();
      asking?.abort();
      if (timer !== null) cancel(timer);
      const s = ws;
      ws = null;
      s?.close(1000, 'closed');
    },
  };
}
