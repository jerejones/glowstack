// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOSE_NO_SESSION, CLOSE_TOO_MANY, RETRY_MS, SESSION_KEY, connect, socketURL, type SocketLike } from './socket.ts';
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
function rig(opts: { boot?: string; known?: string[] } = {}) {
  const boot = opts.boot ?? 'B1';
  const known = new Set(opts.known ?? []);
  const posts: Record<string, unknown>[] = [];
  const sockets: (SocketLike & { url: string; sent: string[] })[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const stored = new Map<string, string>();
  let next = 0;
  const store = createStore();
  let t = 0;
  const conn = connect({
    base: 'https://h/p/api/ui/v1/',
    store,
    device: 'phone',
    name: '',
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v) },
    now: () => t,
    fetch: async (url, init) => {
      assert.equal(url, 'https://h/p/api/ui/v1/sessions');
      const body = JSON.parse(init.body) as { resume?: string };
      posts.push(body);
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
  return { store, conn, posts, sockets, timers, stored, settle, tick: (ms: number) => { t += ms; } };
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
    assert.equal(r.timers.at(-1)!.ms, RETRY_MS[Math.min(i, RETRY_MS.length - 1)]);
    r.timers.at(-1)!.fn();
    await r.settle();
  }
  // Each try resumed the same session.
  assert.ok(r.posts.slice(1).every((p) => p.resume === 'S1'));
  assert.ok(r.sockets.every((s) => s.url.endsWith('session=S1')));
  // Back: the waits start again from 1 s.
  r.sockets.at(-1)!.onmessage!({ data: first('S1', 9) });
  assert.equal(r.store.getSnapshot().status.kind, 'open');
  r.sockets.at(-1)!.onclose!({ code: 1006, reason: '' });
  assert.equal(r.timers.at(-1)!.ms, RETRY_MS[0]);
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
  assert.equal(r.timers.at(-1)!.ms, 0);
  r.timers.at(-1)!.fn();
  await r.settle();
  r.sockets.at(-1)!.onclose!({ code: CLOSE_TOO_MANY, reason: 'Open on 16 screens.' });
  const st = r.store.getSnapshot().status;
  assert.equal(st.kind === 'lost' && st.tooMany, 'Open on 16 screens.');
  assert.equal(r.timers.at(-1)!.ms, RETRY_MS.at(-1));
});

test('closed for good: no more tries', async () => {
  const r = rig();
  await r.settle();
  const n = r.timers.length;
  r.conn.close();
  r.sockets[0]!.onclose!({ code: 1006, reason: '' });
  assert.equal(r.timers.length, n);
});
