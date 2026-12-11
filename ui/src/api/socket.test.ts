// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, SILENT_MS, type Preview, type SocketLike } from './socket.ts';
import { createStore } from './store.ts';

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
