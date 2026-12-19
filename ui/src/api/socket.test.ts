// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, SILENT_MS, type Preview, type SocketLike } from './socket.ts';
import { createStore, store } from './store.ts';
import { editShow, previewFor, rehearse, resetDrafts, showUndo } from './drafts.ts';
import { msToEnd, showTime, wireTime } from './rehearsal.ts';

/** A fake socket, a fake clock and timers that run when the clock passes them. */
function rig(previewFor?: () => Preview) {
  let t = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  const sockets: (SocketLike & { sent: unknown[]; closed: boolean })[] = [];
  const store = createStore();
  const conn = connect({
    base: 'http://h.example/api/v1/', store, onFrame: () => undefined,
    ...(previewFor ? { previewFor } : {}),
    open: () => {
      const s = {
        binaryType: '', readyState: 0, sent: [] as unknown[], closed: false,
        send(d: string) { this.sent.push(JSON.parse(d)); },
        close() { this.closed = true; this.readyState = 3; },
        onopen: null, onclose: null, onerror: null, onmessage: null,
      } as SocketLike & { sent: unknown[]; closed: boolean };
      sockets.push(s);
      return s;
    },
    setTimeout: (fn, ms) => { const id = ++ids; timers.push({ at: t + ms, fn, id }); return id; },
    clearTimeout: (id) => { timers = timers.filter((x) => x.id !== id); },
    now: () => t,
  });
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((x) => x !== next);
      t = next.at;
      next.fn();
    }
    t = end;
  };
  const opened = () => {
    const s = sockets[sockets.length - 1]!;
    s.readyState = 1;
    s.onopen?.({});
    return s;
  };
  return { store, conn, sockets, advance, opened };
}

test('every open sends the preview as it is then: a reconnect sends the try-on edited while lost', () => {
  let layers: unknown[] = [{ id: 'a' }];
  const r = rig(() => ({ type: 'preview', mode: 'tryon', layers, hide: [] }));
  const first = r.opened();
  assert.deepEqual(first.sent[1], { type: 'preview', mode: 'tryon', layers: [{ id: 'a' }], hide: [] });
  first.readyState = 3;
  first.onclose?.({});
  assert.equal(r.store.getSnapshot().status.kind, 'lost');
  layers = [{ id: 'a' }, { id: 'b' }];
  r.advance(500);
  const second = r.opened();
  assert.deepEqual(second.sent[1], { type: 'preview', mode: 'tryon', layers: [{ id: 'a' }, { id: 'b' }], hide: [] });
});

test('the server\'s pings keep a socket; one silent for SILENT_MS is lost and replaced, and wake replaces it at once', () => {
  const r = rig();
  const s = r.opened();
  for (let i = 0; i < 5; i++) {
    r.advance(3000);
    s.onmessage?.({ data: '{"type":"ping"}' });
  }
  assert.equal(r.store.getSnapshot().status.kind, 'open', 'pinged: still open');
  assert.equal(r.sockets.length, 1);
  r.advance(SILENT_MS + SILENT_MS / 2);
  assert.equal(s.closed, true, 'silent: closed');
  assert.equal(r.store.getSnapshot().status.kind, 'lost');
  r.advance(500);
  assert.equal(r.sockets.length, 2, 'and tried again');

  // A page shown again after a sleep: the socket says open but has heard nothing, so wake replaces it now.
  const t = r.opened();
  r.advance(SILENT_MS + 1);
  r.conn.wake();
  assert.equal(t.closed, true);
  assert.equal(r.sockets.length, 3);
});

test('rehearsal sends the displayed lap on reconnect and leaves the saved show alone', () => {
  const saved = { id: 'duet', saved: true, loop: true, speed: 2, cues: [{ effect: 'solid', for: '4 s' }] };
  store.setWire('shows', [saved]);
  const read = () => store.getSnapshot().topics.mine!.rehearsal!;
  const preview = () => previewFor({ rehearsal: saved.id });
  const r = rig(preview);
  const now = performance.now;
  let t = 0;
  performance.now = () => t;
  try {
    rehearse({ show: saved.id, play: true, at: 1.5, speed: 0.5 });
    const first = r.opened();
    const message = { type: 'preview', mode: 'show', show: saved.id, at: 1.5, speed: 0.5, loop: true, paused: false };
    assert.deepEqual(first.sent[1], message);
    for (t of [3000, 7000]) {
      assert.equal(showTime(read().clock, read().length), 0.5);
      assert.deepEqual(preview(), { ...message, at: 0.5 });
    }
    rehearse({ show: saved.id, loop: false });
    assert.equal(msToEnd(read().clock, read().length), 3500);
    first.onclose?.({});
    r.advance(500);
    t += 500;
    assert.deepEqual(r.opened().sent[1], { ...message, at: 1, loop: false });
    rehearse({ show: saved.id, play: false });
    t += 6000;
    assert.deepEqual(preview(), { ...message, at: 1, loop: false, paused: true });
    rehearse({ show: saved.id, at: 2.5, speed: 1, play: true });
    t += 500;
    assert.equal(showTime(read().clock, read().length), 3.5);
    editShow(saved.id, 'Extend and slow down', (d) => {
      d.show.length = '6s';
      d.show.speed = 1;
      d.show.hold = false;
      return undefined;
    });
    assert.equal(msToEnd(read().clock, read().length), 2500);
    t += 3000;
    assert.equal(showTime(read().clock, read().length), 6);
    assert.equal(wireTime(read().clock, read().length), 6.5);
    assert.equal(msToEnd(read().clock, read().length), 0);
    rehearse({ show: saved.id, play: false });
    const after = preview();
    assert(after.mode === 'show');
    assert.equal(after.at, 6.5);
    assert.equal(after.loop, false);
    showUndo(saved.id);
    assert.deepEqual(preview(), { ...message, at: 4, speed: 1, paused: true, loop: false });
    assert.deepEqual(saved, { id: 'duet', saved: true, loop: true, speed: 2, cues: [{ effect: 'solid', for: '4 s' }] });
  } finally {
    performance.now = now;
    resetDrafts();
    store.setWire('shows', []);
  }
});
