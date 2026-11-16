// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_TOPICS, CHECKING_MS, CLOSE_NO_SESSION, CLOSE_REPLACED, CLOSE_TOO_MANY, GATE_MS, HANDSHAKE_MS, PING_MS, RETRY_MS, SESSION_KEY, SESSION_LIMIT_MS, WATCHDOG_MS, connect, socketURL, type SocketLike } from './socket.ts';
import { readFileSync } from 'node:fs';
import { parseFrame } from './frames.ts';
import { createStore } from './store.ts';
import type { SessionReply } from './types.gen.ts';
import { createCommands, LOOK_GONE_NOT_SENT, NOT_SENT, subjectGone, TRYON_GONE_NOT_SENT } from './commands.ts';
import { createSender, under, type Lease } from './sender.ts';

test('the socket is beside the API, ws for http and wss for https, prefix kept', () => {
  assert.equal(socketURL('http://h/prefix/api/ui/v1/', 'a b'), 'ws://h/prefix/api/ui/v1/ws?session=a+b');
  assert.equal(socketURL('https://h:8443/api/ui/v1/', 'S'), 'wss://h:8443/api/ui/v1/ws?session=S');
});

test('a frame message', () => {
  const b = new ArrayBuffer(16 + 6);
  const v = new DataView(b);
  v.setUint8(0, 1);
  v.setUint8(1, 3);
  v.setUint32(4, 77, true);
  v.setFloat64(8, 1.5, true);
  new Uint8Array(b, 16).set([1, 2, 3, 4, 5, 6]);
  const f = parseFrame(b);
  assert.ok(f);
  assert.deepEqual([f.seq, f.own, f.paused, f.time, [...f.rgb]], [77, true, true, 1.5, [1, 2, 3, 4, 5, 6]]);
  v.setUint8(0, 2);
  assert.equal(parseFrame(b), null);
  assert.equal(parseFrame(new ArrayBuffer(4)), null);
});

/** A stand-in for the server: sessions it knows, sockets it opened, timers. */
function rig(opts: { boot?: string; known?: string[]; hang?: () => boolean; pageClocks?: boolean; onFloor?: (seq: number) => void } = {}) {
  const boot = opts.boot ?? 'B1';
  const known = new Set(opts.known ?? []);
  const posts: Record<string, unknown>[] = [];
  const sockets: Sock[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const stored = new Map<string, string>();
  let next = 0;
  const store = createStore();
  // t is the monotonic clock; the wall clock is t plus an offset a test can
  // jump either way.
  let t = 0;
  let wallOffset = 1_700_000_000_000;
  const conn = connect({
    base: 'https://h/p/api/ui/v1/',
    store,
    device: 'phone',
    name: '',
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v) },
    // pageClocks: none given, so the socket reads the page's own (performance.now, Date.now), which the test sets
    ...(opts.pageClocks ? {} : { mono: () => t, wall: () => t + wallOffset }),
    ...(opts.onFloor ? { onFloor: opts.onFloor } : {}),
    fetch: async (url, init) => {
      assert.equal(url, 'https://h/p/api/ui/v1/sessions');
      const body = JSON.parse(init.body) as { resume?: string };
      posts.push(body);
      if (opts.hang?.()) {
        // A request on a link that is down: it never answers, unless given up.
        await new Promise((_ok, fail) => init.signal.addEventListener('abort', () => fail(new Error('aborted'))));
      }
      const resumed = body.resume !== undefined && known.has(body.resume);
      const session = resumed ? body.resume! : `S${++next}`;
      known.add(session);
      const reply: SessionReply = { session, screen: 's' + next, boot, resumed };
      return { ok: true, status: 200, json: async () => reply };
    },
    socket: (url) => {
      const s: Sock = { url, sent: [], pings: [], answered: 0, binaryType: '', onopen: null, onmessage: null, onclose: null, onerror: null,
        send(d: string) {
          this.sent.push(d);
          const m = JSON.parse(d) as { type: string; n?: number };
          if (m.type === 'ping') this.pings.push({ n: m.n!, at: t });
        },
        close() {} };
      sockets.push(s);
      return s;
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  });
  const settle = () => new Promise((ok) => setTimeout(ok, 0));
  // The last wait before a try; the watchdog's checks and the session
  // request's limit are timers too.
  const retry = () => timers.filter((x) => x.ms !== WATCHDOG_MS && x.ms !== SESSION_LIMIT_MS).at(-1)!;
  const watchdog = () => timers.filter((x) => x.ms === WATCHDOG_MS).at(-1)!;
  const limit = () => timers.filter((x) => x.ms === SESSION_LIMIT_MS).at(-1)!;
  // run lets ms pass as a running page sees it: the watchdog checks every
  // WATCHDOG_MS. It returns how long passed when stop() first held.
  const run = (ms: number, stop: () => boolean = () => false) => {
    for (let at = WATCHDOG_MS; at <= ms; at += WATCHDOG_MS) {
      t += WATCHDOG_MS;
      watchdog().fn();
      if (stop()) return at;
    }
    return ms;
  };
  // answer is the hub: it answers every ping this socket sent at least
  // delay ms ago and not answered yet, in order, with its own clock.
  const answer = (s: Sock, delay = 0) => {
    for (const p of s.pings) {
      if (p.n > s.answered && t - p.at >= delay) {
        s.answered = p.n;
        s.onmessage!({ data: JSON.stringify({ type: 'pong', n: p.n, at: 1_000_000 + t }) });
      }
    }
  };
  // up opens a socket and brings it to open: the first state, then a pong.
  const up = (s: Sock, session = 'S1', epoch = 1) => {
    s.onopen!({});
    s.onmessage!({ data: first(session, epoch) });
    answer(s);
  };
  return {
    store, conn, posts, sockets, timers, stored, settle, retry, watchdog, limit, run, answer, up,
    now: () => t,
    wallNow: () => t + wallOffset,
    tick: (ms: number) => { t += ms; },
    jump: (ms: number) => { wallOffset += ms; },
  };
}

type Sock = SocketLike & { url: string; sent: string[]; pings: { n: number; at: number }[]; answered: number };

const first = (session: string, epoch: number, seq?: number) =>
  JSON.stringify({ type: 'state', first: true, v: 3, gen: 0, epoch, session, screen: 's1', ...(seq !== undefined ? { seq } : {}), topics: {}, changes: [] });

test('each first message gives the session\'s seq floor, before it applies and before any stamp can be made', async () => {
  const seen: { seq: number; v: number; stamp: unknown }[] = [];
  const r = rig({ onFloor: (seq) => seen.push({ seq, v: r.store.getSnapshot().v, stamp: r.conn.stamp() }) });
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1, 41) });
  assert.deepEqual(seen, [{ seq: 41, v: 0, stamp: null }], 'given before the state is applied, with no stamp yet');
  r.answer(s);
  assert.notEqual(r.conn.stamp(), null, 'live only after it, on a pong');
  // A later state gives no floor.
  s.onmessage!({ data: JSON.stringify({ type: 'state', v: 4, gen: 0, epoch: 1, seq: 99, topics: {}, changes: [] }) });
  assert.equal(seen.length, 1);
});

test('a session, then the socket with it; the watch is sent on open', async () => {
  const r = rig();
  await r.settle();
  assert.deepEqual(r.posts, [{ device: 'phone', name: '' }]);
  const s = r.sockets[0]!;
  assert.equal(s.url, 'wss://h/p/api/ui/v1/ws?session=S1');
  assert.equal(s.binaryType, 'arraybuffer');
  r.conn.watch({ topics: null, frames: { fps: 20, show: 'house', areas: [] } });
  assert.deepEqual(s.sent, []); // not open yet
  s.onopen!({});
  assert.deepEqual(s.sent.map((m) => JSON.parse(m).type), ['watch', 'ping']);
  s.onmessage!({ data: first('S1', 1) });
  assert.equal(r.store.getSnapshot().status.kind, 'checking', 'the first state is not evidence');
  r.answer(s);
  assert.equal(r.store.getSnapshot().status.kind, 'open', 'a pong to its ping is');
  assert.deepEqual(JSON.parse(r.stored.get(SESSION_KEY)!), { session: 'S1', boot: 'B1' });
});

test('every frame is acknowledged as it arrives', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  const b = new ArrayBuffer(19);
  new DataView(b).setUint8(0, 1);
  new DataView(b).setUint32(4, 4242, true);
  s.onmessage!({ data: b });
  assert.deepEqual(JSON.parse(s.sent.at(-1)!), { type: 'ack', frame: 4242 });
});

test('a lost socket: the store says so at once, and the tries are 1 to 10 s apart, the session kept', async () => {
  const r = rig();
  await r.settle();
  r.sockets[0]!.onopen!({});
  r.sockets[0]!.onmessage!({ data: first('S1', 1) });
  for (let i = 0; i < 7; i++) {
    r.sockets.at(-1)!.onclose!({ code: 1006, reason: '' });
    const st = r.store.getSnapshot().status;
    assert.equal(st.kind, 'lost');
    assert.equal(r.retry().ms, RETRY_MS[Math.min(i, RETRY_MS.length - 1)]);
    r.retry().fn();
    await r.settle();
  }
  // Each try resumed the same session.
  assert.ok(r.posts.slice(1).every((p) => p.resume === 'S1'));
  assert.ok(r.sockets.every((s) => s.url.endsWith('session=S1')));
  // Back: the waits start again from 1 s.
  r.up(r.sockets.at(-1)!, 'S1', 9);
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  r.sockets.at(-1)!.onclose!({ code: 1006, reason: '' });
  assert.equal(r.retry().ms, RETRY_MS[0]);
});

test('a duplicated tab keeps the session the server gave it', async () => {
  const r = rig();
  await r.settle();
  r.sockets[0]!.onmessage!({ data: first('S7', 1) });
  assert.equal(JSON.parse(r.stored.get(SESSION_KEY)!).session, 'S7');
  assert.equal(r.store.getSnapshot().session, 'S7');
});

test('the server restarted: a new session, and the store says the old one was lost', async () => {
  const r = rig({ boot: 'B2' });
  // This tab had a session from before.
  r.stored.set(SESSION_KEY, JSON.stringify({ session: 'OLD', boot: 'B1' }));
  r.conn.close();
  const r2 = rigWith(r.stored, 'B2');
  await r2.settle();
  assert.equal(r2.posts[0]!.resume, 'OLD');
  assert.equal(r2.store.getSnapshot().sessionLost, true);
  assert.equal(JSON.parse(r2.stored.get(SESSION_KEY)!).boot, 'B2');
});

function rigWith(stored: Map<string, string>, boot: string) {
  const posts: Record<string, unknown>[] = [];
  const store = createStore();
  connect({
    base: 'http://h/api/ui/v1/', store, device: 'phone', name: '',
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v) },
    fetch: async (_url, init) => {
      posts.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ session: 'NEW', screen: 's1', boot, resumed: false }) };
    },
    socket: () => ({ binaryType: '', onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} }),
    setTimeout: () => 0, clearTimeout: () => {},
  });
  return { store, posts, stored, settle: () => new Promise((ok) => setTimeout(ok, 0)) };
}

test('an unknown session asks again at once; too many screens waits and says why', async () => {
  const r = rig();
  await r.settle();
  r.sockets[0]!.onclose!({ code: CLOSE_NO_SESSION, reason: 'unknown session' });
  assert.equal(r.retry().ms, 0);
  r.retry().fn();
  await r.settle();
  r.sockets.at(-1)!.onclose!({ code: CLOSE_TOO_MANY, reason: 'Open on 16 screens.' });
  const st = r.store.getSnapshot().status;
  assert.equal(st.kind === 'lost' && st.tooMany, 'Open on 16 screens.');
  assert.equal(r.retry().ms, RETRY_MS.at(-1));
});

test('closed for good: no more tries', async () => {
  const r = rig();
  await r.settle();
  const n = r.timers.filter((x) => x.ms !== WATCHDOG_MS).length;
  r.conn.close();
  r.sockets[0]!.onclose!({ code: 1006, reason: '' });
  r.watchdog().fn();
  assert.equal(r.timers.filter((x) => x.ms !== WATCHDOG_MS).length, n);
});

test('a healthy link: pings every PING_MS, each answered, and the gate stays open', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  for (let i = 0; i < 240; i++) {
    r.run(WATCHDOG_MS);
    r.answer(s);
    assert.equal(r.store.getSnapshot().status.kind, 'open');
  }
  const gaps = s.pings.slice(2).map((p, i) => p.at - s.pings[i + 1]!.at);
  assert.ok(gaps.every((g) => g === PING_MS), `ping gaps ${[...new Set(gaps)]}`);
});

test('the link dies on a running page: the gate shuts within 3.25 s, Lost 1.5 s later', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.run(2000, () => (r.answer(s), false));
  // Dead from now: nothing more is answered.
  // The contract's figures (docs/architecture.md, "The socket"), not the constants: a constant changed
  // would move the test with it.
  const shut = r.run(10_000, () => r.store.getSnapshot().status.kind !== 'open');
  assert.ok(shut <= 3250, `live for ${shut} ms after the link died`);
  const lost = r.run(10_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(lost <= 1500, `Lost ${lost} ms after Checking began`);
});

test('a resume onto a dead link, with pongs to older pings buffered: the gate never opens', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.run(1000, () => (r.answer(s), false));
  // Pings sent just before the page stopped; their pongs are buffered.
  r.run(1000);
  const buffered = s.pings.filter((p) => p.n > s.answered).map((p) => p.n);
  assert.ok(buffered.length >= 1);
  r.tick(8000); // stopped 8 s
  r.conn.wake(); // resumed: an uncertainty
  assert.equal(r.store.getSnapshot().status.kind, 'checking');
  assert.equal(r.conn.stamp(), null);
  // The backlog drains, one a while apart, but the link is dead now.
  for (const n of buffered) {
    s.onmessage!({ data: JSON.stringify({ type: 'pong', n, at: 1 }) });
    s.onmessage!({ data: JSON.stringify({ type: 'state', v: 9, gen: 0, epoch: 1, topics: {}, changes: [] }) });
    assert.notEqual(r.store.getSnapshot().status.kind, 'open', `opened on the buffered pong ${n}`);
    assert.equal(r.conn.stamp(), null);
    r.run(250);
  }
  const lost = r.run(10_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(lost <= CHECKING_MS, `Lost ${lost} ms later`);
});

test('the floor: a young pong to a ping from before an uncertainty does not open the gate', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.run(WATCHDOG_MS, () => (r.answer(s), false));
  r.run(PING_MS); // a ping goes out; its pong has not come yet
  const young = s.pings.at(-1)!;
  assert.ok(young.n > s.answered);
  r.conn.wake(); // an uncertainty: the floor rises past that ping
  r.tick(100);
  // Its pong arrives now, well inside GATE_MS of its sending: without the
  // floor it would open the gate.
  s.onmessage!({ data: JSON.stringify({ type: 'pong', n: young.n, at: 1_000_000 + r.now() }) });
  assert.equal(r.store.getSnapshot().status.kind, 'checking');
  assert.equal(r.conn.stamp(), null);
  // A pong to the ping sent at the uncertainty does open it.
  r.answer(s);
  assert.equal(r.store.getSnapshot().status.kind, 'open');
});

test('a healthy 8 s pause: Checking, then open after one round trip, never Lost', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(8000);
  r.watchdog().fn(); // the first check after the pause: the evidence is 8 s old, and a ping goes
  assert.equal(r.store.getSnapshot().status.kind, 'checking');
  assert.equal(r.conn.stamp(), null);
  r.tick(40);
  r.answer(s); // the ping sent on resuming is answered
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  assert.ok(r.conn.stamp());
});

test('timers late on every tick: no false loss on a healthy link; a dead one is Lost', async () => {
  for (const dead of [false, true]) {
    const r = rig();
    await r.settle();
    const s = r.sockets[0]!;
    r.up(s);
    let lostAt = 0;
    for (let i = 1; i <= 20; i++) {
      r.tick(1500); // review 3, M2: checks clamped to 1.5 s
      r.watchdog().fn();
      if (!dead) r.answer(s);
      if (r.store.getSnapshot().status.kind === 'lost') { lostAt = i * 1500; break; }
    }
    // dead: shut once the evidence is 3 s old, Lost 1.5 s later, each seen at the next late check
    if (dead) assert.ok(lostAt > 0 && lostAt <= GATE_MS + CHECKING_MS + 1500, `dead: Lost after ${lostAt} ms`);
    else assert.equal(lostAt, 0, 'healthy: never Lost');
  }
});

test('hidden for minutes, timers a minute apart, healthy: never Lost, open when shown', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  for (let i = 0; i < 5; i++) {
    r.tick(60_000);
    r.watchdog().fn();
    r.tick(30);
    r.answer(s);
    assert.notEqual(r.store.getSnapshot().status.kind, 'lost');
  }
  r.conn.wake(); // shown
  r.tick(30);
  r.answer(s);
  assert.equal(r.store.getSnapshot().status.kind, 'open');
});

test('a link delaying 1 s each way opens and stays open; 2 s each way never opens and says Lost', async () => {
  for (const [delay, works] of [[2000, true], [4000, false]] as const) {
    const r = rig();
    await r.settle();
    const s = r.sockets[0]!;
    s.onopen!({});
    s.onmessage!({ data: first('S1', 1) });
    let openedAt = -1;
    let lostSeen = false;
    for (let i = 0; i < 80; i++) {
      r.run(WATCHDOG_MS);
      r.answer(s, delay);
      const k = r.store.getSnapshot().status.kind;
      if (k === 'open' && openedAt < 0) openedAt = r.now();
      if (k === 'lost') lostSeen = true;
      if (openedAt >= 0) assert.equal(k, 'open', `closed again at ${r.now()} ms with a ${delay} ms round trip`);
    }
    if (works) assert.ok(openedAt >= 0 && openedAt <= delay + WATCHDOG_MS, `${delay} ms round trip: opened at ${openedAt}`);
    else assert.ok(openedAt < 0 && lostSeen, `${delay} ms round trip: opened at ${openedAt}, Lost ${lostSeen}`);
  }
});

test('Lost keeps asking on the socket, and closes it to start again 5 s later with no answer', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  const lost = r.run(10_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(lost <= GATE_MS + CHECKING_MS + WATCHDOG_MS);
  const pings = s.pings.length;
  r.run(2000);
  assert.ok(s.pings.length > pings, 'still asking while Lost');
  // An answer, while Lost, to a ping sent since: open again, same socket.
  r.answer(s);
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  assert.equal(r.sockets.length, 1);
  // Dead again, and this time for good: a new try after Checking, Lost and 5 s.
  const posts = r.posts.length;
  r.run(GATE_MS + CHECKING_MS + 5000 + 500);
  assert.equal(r.posts.length, posts, 'the try waits for its timer');
  assert.ok(r.retry().ms >= RETRY_MS[0]!, 'a try is set');
});

test('the wall clock set back a minute: a dead link still shuts within 3.25 s', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.jump(-60_000);
  const shut = r.run(10_000, () => r.store.getSnapshot().status.kind !== 'open');
  assert.ok(shut <= GATE_MS + WATCHDOG_MS, `live for ${shut} ms`);
});

test('the wall clock set forward: an uncertainty; stamp null until a new ping is answered; ago is monotonic', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(100);
  r.jump(2800); // review 3, M1's +2.8 s
  assert.equal(r.conn.stamp(), null, 'a forward jump proves nothing about the link');
  r.tick(40);
  r.answer(s);
  const sent = s.pings.at(-1)!;
  r.tick(100);
  assert.deepEqual(r.conn.stamp(), { n: sent.n, at: 1_000_000 + sent.at + 40, ago: 140 }, 'ago runs from the ping, on the monotonic clock');
});

test('with no clocks given, durations are performance.now\'s and the time of day Date.now\'s: the wall set back a minute, a dead link still shuts within 3.25 s; set forward, an uncertainty', async () => {
  const [perfNow, dateNow] = [performance.now, Date.now];
  try {
    for (const way of ['back', 'forward']) {
      const r = rig({ pageClocks: true });
      performance.now = () => r.now();
      Date.now = () => r.wallNow();
      await r.settle();
      const s = r.sockets[0]!;
      r.up(s);
      r.tick(100);
      if (way === 'back') {
        r.jump(-60_000);
        const shut = r.run(10_000, () => r.store.getSnapshot().status.kind !== 'open');
        assert.ok(shut <= GATE_MS + WATCHDOG_MS, `live for ${shut} ms`);
      } else {
        r.jump(2800);
        assert.equal(r.conn.stamp(), null, 'a forward jump of the wall is an uncertainty');
        r.tick(40);
        r.answer(s);
        assert.ok(r.conn.stamp(), 'and an answer opens it');
      }
    }
  } finally {
    [performance.now, Date.now] = [perfNow, dateNow];
  }
});

test('stamp: the newest counted pong and the ping\'s age; null from GATE_MS on', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  assert.equal(r.conn.stamp(), null, 'not before the socket is open');
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1) });
  assert.equal(r.conn.stamp(), null, 'not before a pong');
  r.tick(20);
  r.answer(s);
  assert.deepEqual(r.conn.stamp(), { n: 1, at: 1_000_020, ago: 20 });
  // Nothing more is answered: the stamp lives until the ping is 3 s old.
  r.run(GATE_MS - 250);
  assert.ok(r.conn.stamp(), 'still within the gate');
  r.run(250);
  assert.equal(r.conn.stamp(), null);
  // A pong to a ping this socket never sent counts for nothing.
  s.onmessage!({ data: JSON.stringify({ type: 'pong', n: 999, at: 5 }) });
  assert.equal(r.conn.stamp(), null);
});

test('a handshake that never completes is a failed try after HANDSHAKE_MS', async () => {
  const r = rig();
  await r.settle();
  const took = r.run(10_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(took > HANDSHAKE_MS && took <= HANDSHAKE_MS + WATCHDOG_MS, `lost after ${took} ms`);
});

test('a request for a session that never answers is given up after SESSION_LIMIT_MS, and tried again', async () => {
  let down = true;
  const r = rig({ hang: () => down });
  await r.settle();
  assert.equal(r.posts.length, 1);
  assert.equal(r.sockets.length, 0);
  r.limit().fn(); // the limit passes
  await r.settle();
  assert.equal(r.store.getSnapshot().status.kind, 'lost');
  assert.equal(r.retry().ms, RETRY_MS[0]);
  // The link is back: the next try connects.
  down = false;
  r.retry().fn();
  await r.settle();
  assert.equal(r.sockets.length, 1);
});

test('nudge gives up a request still waiting and asks again at once', async () => {
  let down = true;
  const r = rig({ hang: () => down });
  await r.settle();
  r.limit().fn();
  await r.settle(); // lost; a try is set for later
  r.retry().fn(); // that try's request hangs too
  await r.settle();
  assert.equal(r.posts.length, 2);
  down = false;
  r.conn.nudge(); // the page is shown again
  await r.settle();
  assert.equal(r.posts.length, 3);
  assert.equal(r.sockets.length, 1, 'the new request answered and the socket is made');
  r.up(r.sockets[0]!);
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  const n = r.posts.length;
  r.conn.nudge();
  await r.settle();
  assert.equal(r.posts.length, n, 'nudge does nothing while open');
});

test('replaced: another tab took the session, so this screen says so and starts a new one', async () => {
  const r = rig();
  await r.settle();
  r.sockets[0]!.onmessage!({ data: first('S1', 1) });
  r.sockets[0]!.onclose!({ code: CLOSE_REPLACED, reason: '' });
  assert.equal(r.store.getSnapshot().sessionLost, true);
  assert.equal(r.retry().ms, 0);
  r.retry().fn();
  await r.settle();
  assert.equal(r.posts.at(-1)!.resume, undefined);
});

test('a watch of null asks for every topic by name', async () => {
  const r = rig();
  await r.settle();
  r.sockets[0]!.onopen!({});
  r.conn.watch({ topics: ['house'], frames: null });
  r.conn.watch({ topics: null, frames: null });
  assert.deepEqual(JSON.parse(r.sockets[0]!.sent.at(-1)!).topics, ALL_TOPICS);
});

test('ALL_TOPICS is every field of Topics', () => {
  const src = readFileSync(new URL('./types.gen.ts', import.meta.url).pathname, 'utf8');
  const body = /export interface Topics \{([^}]*)\}/.exec(src)?.[1] ?? '';
  const fields = [...body.matchAll(/^\s+(\w+)\?:/gm)].map((m) => m[1]);
  assert.deepEqual(fields, ALL_TOPICS);
});

test('nudge tries again at once while lost, and does nothing while open', async () => {
  const r = rig();
  await r.settle();
  r.sockets[0]!.onmessage!({ data: first('S1', 1) });
  r.conn.nudge();
  assert.equal(r.sockets.length, 1);
  r.sockets[0]!.onclose!({ code: 1006, reason: '' });
  r.conn.nudge();
  await r.settle();
  assert.equal(r.sockets.length, 2);
  assert.equal(r.posts.at(-1)!.resume, 'S1');
});

// A busy device, not a sleeping one (the late check is no uncertainty):
// the monotonic clock ran through every late check, so the evidence's age
// is exact, and only its age shuts the gate.

test('a busy page, its checks 1.2 s late on a healthy link: the gate stays open and every press between them is stamped', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  for (let i = 0; i < 10; i++) {
    r.tick(1200);
    assert.ok(r.conn.stamp(), `a press as the stall ends, before the late check has run, ${i}`);
    r.watchdog().fn(); // late, and it pings
    r.tick(20);
    r.answer(s);
    r.tick(600);
    assert.equal(r.store.getSnapshot().status.kind, 'open', `check ${i}`);
    assert.ok(r.conn.stamp(), `a press between late checks, ${i}`);
  }
});

test('a busy page on a link that died: a press is refused the moment the evidence is 3 s old, with no check between', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  const sent = s.pings.at(-1)!.at;
  r.tick(GATE_MS - 100 - (r.now() - sent));
  assert.ok(r.conn.stamp(), 'young evidence, no check run');
  r.tick(200);
  assert.equal(r.conn.stamp(), null, 'old evidence, still no check run');
});

test('a stall with the monotonic clock running: a pong to a ping sent before it counts with its true age', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.run(PING_MS); // a ping goes out
  const before = s.pings.at(-1)!;
  r.tick(2000); // the page stalls 2 s, the pong waits in the queue
  s.onmessage!({ data: JSON.stringify({ type: 'pong', n: before.n, at: 1 }) });
  assert.ok(r.conn.stamp(), 'its ping was sent 2 s ago: under 3 s, live');
  r.tick(1100);
  assert.equal(r.conn.stamp(), null, 'and 3.1 s after it was sent, not');
  // with a stall long enough, the same pong never opens it
  const q = rig();
  await q.settle();
  const t = q.sockets[0]!;
  q.up(t);
  q.run(PING_MS);
  const old = t.pings.at(-1)!;
  q.tick(GATE_MS + 500); // dead meanwhile; the pong was already on its way
  q.watchdog().fn();
  t.onmessage!({ data: JSON.stringify({ type: 'pong', n: old.n, at: 1 }) });
  assert.notEqual(q.store.getSnapshot().status.kind, 'open');
  assert.equal(q.conn.stamp(), null);
});

test('a sleep the monotonic clock did not count, and no resume: the tripwire raises the floor, and pongs from before it never count', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.run(PING_MS);
  const before = s.pings.at(-1)!;
  // asleep a minute: the wall clock ran, the monotonic clock barely moved, nothing told the page
  r.jump(60_000);
  r.tick(10);
  r.watchdog().fn();
  assert.equal(r.store.getSnapshot().status.kind, 'checking', 'an uncertainty');
  s.onmessage!({ data: JSON.stringify({ type: 'pong', n: before.n, at: 1 }) });
  assert.equal(r.conn.stamp(), null, 'a pong to a ping from before the sleep, young by the stopped clock, proves nothing');
  r.answer(s);
  assert.ok(r.conn.stamp(), 'the ping sent at the tripwire, answered, does');
});

test('WP21: a press on a page that could not run for 3 s is stamped by the answer to a ping sent at the press; Lost first, none', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  // The page's main thread busy for 3.5 s: no check ran, no ping went, no pong was read; the gate as drawn is open.
  r.tick(GATE_MS + 500);
  assert.equal(r.store.getSnapshot().status.kind, 'open', 'the screen still shows the link open');
  assert.equal(r.conn.stamp(), null, 'the evidence at the press is old');
  const pings = s.pings.length;
  let got: unknown = 'waiting';
  void r.conn.stampAfter().then((f) => (got = f));
  assert.equal(s.pings.length, pings + 1, 'a ping goes at the press');
  await r.settle();
  assert.equal(got, 'waiting', 'nothing until the link answers');
  r.tick(30);
  r.answer(s);
  await r.settle();
  const p = s.pings.at(-1)!;
  assert.deepEqual(got, { n: p.n, at: 1_000_000 + p.at + 30, ago: 30 }, "stamped by that ping's answer, ago from it");

  // The link really gone: the answer never comes; the press gets null once the screen is Lost, and not before.
  r.tick(GATE_MS + 500);
  let gone: unknown = 'waiting';
  void r.conn.stampAfter().then((f) => (gone = f));
  r.run(CHECKING_MS - WATCHDOG_MS);
  await r.settle();
  assert.equal(gone, 'waiting', 'still Checking: still waiting');
  r.run(WATCHDOG_MS * 2, () => r.store.getSnapshot().status.kind === 'lost');
  await r.settle();
  assert.equal(r.store.getSnapshot().status.kind, 'lost');
  assert.equal(gone, null, 'Lost: nothing may be sent');
  // Pressed while Lost: none at once.
  assert.equal(await r.conn.stampAfter(), null);
});

// WP21 review 1, M1: a press waiting for the link's answer has a deadline fixed at the press, CHECKING_MS later, and it
// is held where the press is settled, not only by the watchdog. The reviewer's order: the link open; the page could not
// run for 3.5 s; a dimmer pressed; the watchdog runs once (Checking); 2.2 s without it running; then the held pong is
// read. The pong is under 3 s old at that moment, so without the deadline it opened the gate and the press was sent
// 2.2 s after it was made. Now it is refused, said not sent, and never posted, then or after.
test('WP21 review 1, M1: a pong read after a waiting press\'s deadline, by a page that could not run, sends nothing', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(GATE_MS + 500);
  const posts: unknown[] = [];
  const commands = createCommands({
    base: 'https://h/api/', stamp: () => r.conn.stamp(), stampAfter: () => r.conn.stampAfter(),
    session: () => ({ session: 'S1', epoch: 1, boot: 'B1' }), now: r.now, newID: () => 'probe',
    fetch: async (_url, init) => {
      posts.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ v: 4, undo: null }) };
    },
    setTimeout: () => 0, clearTimeout: () => {},
  });
  const sent = commands.send('dimmer.set', { zone: 'all', level: 0.2 });
  r.watchdog().fn(); // Checking
  assert.equal(r.store.getSnapshot().status.kind, 'checking');
  r.tick(2200); // the page busy again: no check runs
  r.answer(s); // the held pong, read first
  assert.deepEqual(await sent.outcome, NOT_SENT, 'past its deadline: refused, and said not sent');
  assert.equal(r.store.getSnapshot().status.kind, 'open', 'the link itself is open again');
  // Nothing later sends it: more checks, more answers.
  r.run(WATCHDOG_MS * 4);
  r.answer(s);
  await r.settle();
  assert.deepEqual(posts, [], 'never posted');
});

test('WP21 review 1, M1: a later ping does not renew an earlier press; two presses behind one ping settle in their order', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(GATE_MS + 500);
  const order: string[] = [];
  const got: Record<string, unknown> = {};
  const wait = (k: string) => void r.conn.stampAfter().then((f) => { order.push(k); got[k] = f; });
  // A, then B a second later (its own ping): the answer comes 0.6 s after B, 1.6 s after A.
  wait('A');
  r.tick(1000);
  wait('B');
  r.tick(600);
  r.answer(s);
  await r.settle();
  assert.equal(got.A, null, "A's deadline passed: B's ping did not renew it");
  assert.ok(got.B && typeof got.B === 'object', `B within its own: stamped (${JSON.stringify(got.B)})`);
  assert.deepEqual(order, ['A', 'B'], 'settled in the order pressed');

  // Two presses behind one unanswered ping: both stamped by its answer, in the order pressed.
  r.tick(GATE_MS + 500);
  const both: string[] = [];
  void r.conn.stampAfter().then((f) => f && both.push('C'));
  void r.conn.stampAfter().then((f) => f && both.push('D'));
  r.tick(100);
  r.answer(s);
  await r.settle();
  assert.deepEqual(both, ['C', 'D'], 'both sent, in their order');
});

test('WP21 review 1, M1: a page asleep a minute, woken: its new ping\'s answer does not release the press made before', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(GATE_MS + 500);
  let got: unknown = 'waiting';
  void r.conn.stampAfter().then((f) => (got = f));
  r.watchdog().fn(); // Checking
  r.tick(60_000); // no task ran: neither Lost nor a pong
  r.conn.wake(); // the page shown again: a new ping
  r.answer(s);
  await r.settle();
  assert.equal(got, null, 'a minute old: refused');
});

test('WP21 review 1, M1: with no answer, a waiting press is refused at the first check past its deadline', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(GATE_MS + 500);
  let got: unknown = 'waiting';
  void r.conn.stampAfter().then((f) => (got = f));
  r.run(CHECKING_MS);
  await r.settle();
  assert.equal(got, 'waiting', 'at its deadline, not past it: waiting');
  r.run(WATCHDOG_MS);
  await r.settle();
  assert.equal(got, null, 'past it: refused');
  r.answer(s);
  await r.settle();
  assert.equal(got, null, 'a pong after: nothing changes');
});

// WP21 review 1, M2: a gesture's step fired while the link's evidence was old waits inside the press, unposted; the
// sender takes it for in flight. Asked again just before it is posted, it goes only if it was made the end or its
// gesture still lives. Each order forced on the real sender, commands and connection: the page could not run for
// 3.5 s, a step is given, then the gesture or screen ends, then the link answers.
type Topics = Parameters<typeof subjectGone>[2];
const waitingRig = async (topics?: Topics) => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  r.up(s);
  r.tick(GATE_MS + 500);
  const posts: Record<string, unknown>[] = [];
  let ids = 0;
  const cmds = createCommands({
    base: 'https://h/api/', stamp: () => r.conn.stamp(), stampAfter: () => r.conn.stampAfter(),
    ...(topics ? { gone: (name: string, args: unknown) => subjectGone(name, args, topics) } : {}),
    session: () => ({ session: 'S1', epoch: 1, boot: 'B1' }), now: r.now, newID: () => 'p' + ++ids,
    fetch: async (url, init) => {
      posts.push({ cmd: url.split('/').at(-1), ...JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ v: 4, undo: null }) };
    },
    setTimeout: () => 0, clearTimeout: () => {},
  });
  const outcomes: string[] = [];
  const withdrawn: unknown[] = [];
  const sender = createSender((v) => cmds.press('dimmer.set', { zone: 'all', level: v.level as number }), {
    outcome: (_k, _v, out) => outcomes.push(out.kind),
    withdrawn: (_k, v) => withdrawn.push(v.level),
  });
  let pressing = true;
  const lease: Lease = { live: () => pressing && !lease.revoked, refused: false, revoked: false };
  const answer = async () => {
    r.tick(30);
    r.answer(s);
    await r.settle();
    await r.settle();
  };
  return { r, s, cmds, posts, sender, lease, outcomes, withdrawn, end: () => (pressing = false), answer };
};

test('WP21 review 1, M2: a step waiting for the link when its screen leaves is never posted, and not said', async () => {
  const w = await waitingRig();
  under(w.lease, () => w.sender.set({ level: 0.2 }, 'claim'));
  under(w.lease, () => w.sender.set({ level: 0.2 }, false));
  assert.equal(w.posts.length, 0, 'waiting for the link');
  w.sender.leave();
  await w.answer();
  assert.deepEqual(w.posts, [], 'never posted');
  assert.deepEqual(w.outcomes, [], 'no outcome to say');
  assert.deepEqual(w.withdrawn, [0.2], 'withdrawn, and the sender told so');
  assert.ok(w.sender.idle(), 'idle after');
});

test('WP21 review 1, M2: a step waiting when its drag is cancelled is never posted', async () => {
  const w = await waitingRig();
  under(w.lease, () => w.sender.set({ level: 0.3 }, 'claim'));
  under(w.lease, () => w.sender.set({ level: 0.3 }, false));
  w.end(); // the press is over: a system cancel
  under(w.lease, () => w.sender.set({ level: 0.3 }, 'cancel'));
  await w.answer();
  assert.deepEqual(w.posts, [], 'never posted');
});

test('WP21 review 1, M2: let go at the value that waits, it is the end: posted once, though the gesture is over', async () => {
  const w = await waitingRig();
  under(w.lease, () => w.sender.set({ level: 0.4 }, 'claim'));
  under(w.lease, () => w.sender.set({ level: 0.4 }, false));
  under(w.lease, () => w.sender.set({ level: 0.4 }, true)); // released where the last step was
  w.end();
  w.sender.leave();
  await w.answer();
  assert.deepEqual(w.posts.map((p) => p.level), [0.4], 'the end, once');
  assert.deepEqual(w.outcomes, ['done']);
});

test('WP21 review 1, M2: a completed change waiting when its screen leaves still goes; two presses waiting go in their order', async () => {
  const w = await waitingRig();
  w.sender.set({ level: 0.5 }, true); // a key's step: a completed change, no Lease
  w.sender.leave();
  await w.answer();
  assert.deepEqual(w.posts.map((p) => p.level), [0.5], 'a completed change keeps its meaning');

  // A try-on's Put on, then Discard (tryon.clear), both pressed while the link's evidence was old: posted in the order pressed.
  w.r.tick(GATE_MS + 500);
  const a = w.cmds.send('tryon.put_on', {} as never);
  const b = w.cmds.send('tryon.clear', {});
  await w.answer();
  await Promise.all([a.outcome, b.outcome]);
  assert.deepEqual(w.posts.slice(1).map((p) => p.cmd), ['tryon.put_on', 'tryon.clear'], 'in their order');
});

// WP21 review 1: a press whose subject goes while it waits for the link is refused at the moment it would be posted,
// said, and never posted: a look's change whose look another device takes off, Put on whose try-on is discarded. The
// screen's topics are what the gone check reads, as main.tsx gives it the store's.
test('WP21 review 1: a look\'s change waiting when another device takes the look off is refused, said, never posted', async () => {
  const topics = { house: { looks: [{ id: 'L1' }] }, mine: { tryon: null } };
  const w = await waitingRig(topics);
  const sent = w.cmds.send('look.change', { look: 'L1', settings: { brightness: 0.4 } } as never);
  topics.house.looks = []; // taken off by another device: the state that says so has come
  await w.answer();
  assert.deepEqual(await sent.outcome, LOOK_GONE_NOT_SENT);
  assert.deepEqual(w.posts, [], 'never posted');
  // The look still on: posted as ever.
  topics.house.looks = [{ id: 'L1' }];
  w.r.tick(GATE_MS + 500);
  const again = w.cmds.send('look.change', { look: 'L1', settings: { brightness: 0.5 } } as never);
  await w.answer();
  assert.equal((await again.outcome).kind, 'done');
  assert.equal(w.posts.length, 1);
});

test('WP21 review 1: Put on waiting when its try-on is discarded is refused, said, never posted', async () => {
  const topics: { house: { looks: { id: string }[] }; mine: { tryon: { looks: unknown[] } | null } } = { house: { looks: [] }, mine: { tryon: { looks: [{}] } } };
  const w = await waitingRig(topics);
  const sent = w.cmds.send('tryon.put_on', {} as never);
  topics.mine.tryon = null; // discarded (on this screen's other tab, or by its own Discard first)
  await w.answer();
  assert.deepEqual(await sent.outcome, TRYON_GONE_NOT_SENT);
  assert.deepEqual(w.posts, [], 'never posted');
});

test('WP21 review 1: subjectGone judges only what it knows: none before the topics come, none for other commands', () => {
  assert.equal(subjectGone('look.change', { look: 'L1' }, {}), null, 'no house yet: the server judges');
  assert.equal(subjectGone('tryon.put_on', {}, {}), null, 'no mine yet: the server judges');
  assert.equal(subjectGone('tryon.start', {}, { mine: { tryon: null } }), null, 'a try-on begun: never gone');
  assert.equal(subjectGone('looks.save', { look: 'L9' }, { house: { looks: [] } }), null, "the library's commands: the server's");
  assert.deepEqual(subjectGone('look.take_off', { look: 'L9' }, { house: { looks: [] } }), LOOK_GONE_NOT_SENT);
  assert.deepEqual(subjectGone('tryon.drop', { item: 'x' }, { mine: { tryon: { looks: [] } } }), TRYON_GONE_NOT_SENT);
});
