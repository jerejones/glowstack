// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_TOPICS, CLOSE_NO_SESSION, CLOSE_REPLACED, CLOSE_TOO_MANY, RESUME_GRACE_MS, RETRY_MS, SESSION_KEY, SESSION_LIMIT_MS, SILENT_MS, WATCHDOG_MS, connect, socketURL, type SocketLike } from './socket.ts';
import { readFileSync } from 'node:fs';
import { parseFrame } from './frames.ts';
import { createStore } from './store.ts';
import type { SessionReply } from './types.gen.ts';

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
function rig(opts: { boot?: string; known?: string[]; hang?: () => boolean } = {}) {
  const boot = opts.boot ?? 'B1';
  const known = new Set(opts.known ?? []);
  const posts: Record<string, unknown>[] = [];
  const sockets: (SocketLike & { url: string; sent: string[] })[] = [];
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
    mono: () => t,
    wall: () => t + wallOffset,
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
      const s = { url, sent: [] as string[], binaryType: '', onopen: null, onmessage: null, onclose: null, onerror: null,
        send(d: string) { this.sent.push(d); }, close() {} } as SocketLike & { url: string; sent: string[] };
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
  return {
    store, conn, posts, sockets, timers, stored, settle, retry, watchdog, limit, run,
    tick: (ms: number) => { t += ms; },
    jump: (ms: number) => { wallOffset += ms; },
  };
}

const first = (session: string, epoch: number) => JSON.stringify({ type: 'state', first: true, v: 3, gen: 0, epoch, session, screen: 's1', topics: {}, changes: [] });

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
  assert.deepEqual(s.sent.map((m) => JSON.parse(m).type), ['watch']);
  s.onmessage!({ data: first('S1', 1) });
  assert.equal(r.store.getSnapshot().status.kind, 'open');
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
  r.sockets.at(-1)!.onmessage!({ data: first('S1', 9) });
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

test('a silent link is lost within SILENT_MS and one check; a heard link never is', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  let closedIt = false;
  s.close = () => { closedIt = true; };
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1) });
  // A heartbeat a second keeps it alive, for a long while.
  for (let i = 0; i < 120; i++) {
    r.run(1000);
    s.onmessage!({ data: JSON.stringify({ type: 'beat', at: 0 }) });
  }
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  assert.equal(closedIt, false);
  // Then nothing: a phone out of range.
  const took = r.run(30_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(took > SILENT_MS && took <= SILENT_MS + WATCHDOG_MS, `lost after ${took} ms`);
  assert.equal(closedIt, true);
  assert.equal(r.retry().ms, RETRY_MS[0]);
  // The browser's close comes later, or never: it changes nothing.
  const n = r.timers.length;
  s.onclose!({ code: 1006, reason: '' });
  assert.equal(r.timers.length, n);
  // The next try resumes the session.
  r.retry().fn();
  await r.settle();
  assert.equal(r.posts.at(-1)!.resume, 'S1');
});

test('a page that slept: not lost on waking, but nothing may be sent until it hears the server', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: JSON.stringify({ ...JSON.parse(first('S1', 1)), at: 5000 }) });
  assert.ok(r.conn.stamp());
  // Asleep for a minute: no timer ran, and no message was read.
  r.tick(60_000);
  r.watchdog().fn();
  assert.equal(r.store.getSnapshot().status.kind, 'checking', 'not lost on waking, not open either');
  assert.equal(r.conn.stamp(), null, 'nothing may be sent');
  // A live link: the beat that came meanwhile is read now.
  s.onmessage!({ data: JSON.stringify({ type: 'beat', at: 65_000 }) });
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  assert.deepEqual(r.conn.stamp(), { heard: 65_000, ago: 0 });
  r.run(1000);
  // Asleep again, and the link died meanwhile: lost within the grace.
  r.tick(60_000);
  r.watchdog().fn();
  const took = r.run(10_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(took <= RESUME_GRACE_MS + WATCHDOG_MS, `lost ${took} ms after waking`);
});

test('the grace is granted once: pause after pause with nothing read does not renew it', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1) });
  // The link dies. The page is paused 5 s, runs 1 s, paused 5 s again: the
  // first pause grants the grace; the second, with nothing read, does not.
  r.tick(5000);
  r.watchdog().fn();
  assert.equal(r.store.getSnapshot().status.kind, 'checking');
  r.run(1000);
  assert.notEqual(r.store.getSnapshot().status.kind, 'lost', 'within the grace');
  r.tick(5000);
  r.watchdog().fn();
  assert.equal(r.store.getSnapshot().status.kind, 'lost', 'no second grace');
});

test('timers late on every tick, no messages: lost at the first late check past SILENT_MS, never a grace', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1) });
  // Review 3, M2: each check clamped to 1.5 s, the link dead.
  let took = 0;
  for (let i = 1; i <= 20 && r.store.getSnapshot().status.kind !== 'lost'; i++) {
    r.tick(1500);
    r.watchdog().fn();
    took = i * 1500;
    assert.notEqual(r.store.getSnapshot().status.kind, 'checking', 'a late timer is not a resume');
  }
  assert.equal(r.store.getSnapshot().status.kind, 'lost');
  assert.ok(took > SILENT_MS && took <= SILENT_MS + 1500, `lost after ${took} ms`);
});

test('timers late on every tick on a healthy link: never lost', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1) });
  for (let i = 0; i < 60; i++) {
    for (let k = 0; k < 3; k++) {
      r.tick(500);
      s.onmessage!({ data: JSON.stringify({ type: 'beat', at: 1 + i }) });
    }
    r.watchdog().fn(); // a check every 1.5 s
  }
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  assert.ok(r.conn.stamp());
});

test('the wall clock set back a minute: a dead link is still lost in SILENT_MS and one check', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: first('S1', 1) });
  r.jump(-60_000);
  const took = r.run(30_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(took > SILENT_MS && took <= SILENT_MS + WATCHDOG_MS, `lost after ${took} ms`);
});

test('the wall clock set forward: the stamp is unproven until a message is read, and its ago never shrinks', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: JSON.stringify({ ...JSON.parse(first('S1', 1)), at: 9000 }) });
  r.tick(265);
  r.jump(2800); // review 3, M1's +2.8 s
  assert.equal(r.conn.stamp(), null, 'a forward jump proves nothing about the link');
  s.onmessage!({ data: JSON.stringify({ type: 'beat', at: 9500 }) });
  r.tick(100);
  assert.deepEqual(r.conn.stamp(), { heard: 9500, ago: 100 }, 'ago is monotonic: the jump is not in it');
});

test('a wall clock constantly wrong changes nothing', async () => {
  const r = rig();
  r.jump(86_400_000);
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: JSON.stringify({ ...JSON.parse(first('S1', 1)), at: 300 }) });
  r.run(500);
  assert.deepEqual(r.conn.stamp(), { heard: 300, ago: 500 });
  const took = r.run(30_000, () => r.store.getSnapshot().status.kind === 'lost');
  assert.ok(took > SILENT_MS - 500 && took <= SILENT_MS + WATCHDOG_MS - 500, `lost after ${took} ms`);
});

test('wake: the page shown again proves nothing until a message is read', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  s.onopen!({});
  s.onmessage!({ data: JSON.stringify({ ...JSON.parse(first('S1', 1)), at: 7 }) });
  r.conn.wake();
  assert.equal(r.store.getSnapshot().status.kind, 'checking');
  assert.equal(r.conn.stamp(), null);
  s.onmessage!({ data: JSON.stringify({ type: 'beat', at: 8 }) });
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  assert.ok(r.conn.stamp());
});

test('a handshake that never completes is lost too', async () => {
  const r = rig();
  await r.settle();
  r.run(SILENT_MS + WATCHDOG_MS);
  assert.equal(r.store.getSnapshot().status.kind, 'lost');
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
  r.sockets[0]!.onmessage!({ data: first('S1', 1) });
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

test('stamp: the server clock heard last and how long ago, only while open', async () => {
  const r = rig();
  await r.settle();
  const s = r.sockets[0]!;
  assert.equal(r.conn.stamp(), null, 'not before the socket is open');
  s.onopen!({});
  s.onmessage!({ data: JSON.stringify({ ...JSON.parse(first('S1', 1)), at: 1_700_000_000_000 }) });
  r.tick(300);
  assert.deepEqual(r.conn.stamp(), { heard: 1_700_000_000_000, ago: 300 });
  // A heartbeat brings a newer clock; frames carry none.
  s.onmessage!({ data: JSON.stringify({ type: 'beat', at: 1_700_000_001_000 }) });
  r.tick(50);
  s.onmessage!({ data: new ArrayBuffer(19) });
  r.tick(50);
  assert.deepEqual(r.conn.stamp(), { heard: 1_700_000_001_000, ago: 100 });
  // Lost: no stamp, so no command.
  s.onclose!({ code: 1006, reason: '' });
  assert.equal(r.conn.stamp(), null);
});
