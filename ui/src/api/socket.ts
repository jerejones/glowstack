// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one socket (/api/v1/ws). Topics arrive as {type, data} text
// messages, each whole, and go to the store; frames arrive as binary
// messages, go to the feed and are acked, one in flight. The socket says
// connecting, open or lost in the store, reconnects with backoff, and
// sends the frame rate and the active preview again on every open. The
// server says {"type":"ping"} every few seconds: a socket silent for
// SILENT_MS is dead (a phone asleep, a network gone) and is replaced.

import { apiURL } from './base.ts';
import { parseFrame, type Frame } from './frames.ts';
import type { Wire } from './adapt.ts';
import type { Store } from './store.ts';

/** The waits between tries after a socket is lost, the last repeated. */
export const RETRY_MS = [500, 1000, 2000, 4000, 8000];

/** How long a socket may take to open before it counts as lost. */
export const OPEN_MS = 5000;

/** How long an open socket may say nothing before it counts as lost (the server pings every 3 s). */
export const SILENT_MS = 10000;

export interface SocketLike {
  binaryType: string;
  readyState: number;
  send(data: string): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

export interface ConnectOptions {
  base: string;
  store: Store;
  onFrame(f: Frame): void;
  /** The preview to send on every open, worked out then (the try-on and the playhead as they are now). */
  previewFor?: () => Preview;
  /** For tests: makes the socket. */
  open?: (url: string) => SocketLike;
  /** For tests: the timers. */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  now?: () => number;
}

/** A preview message: the try-on's or a show's frames, or the house's. */
export type Preview =
  | { type: 'preview'; mode: 'house' }
  | { type: 'preview'; mode: 'tryon'; layers: unknown[]; hide: string[] }
  | { type: 'preview'; mode: 'show'; show: string; spec?: unknown; at: number; paused: boolean; speed: number; loop?: boolean };

export interface Connection {
  /** rate sets the frames a second; 0 pauses. */
  rate(fps: number): void;
  /** preview sets which frames this screen gets, kept and sent again on every open. */
  preview(p: Preview): void;
  /** wake checks the socket now (the page shown again, the network back): a lost or silent one is replaced at once. */
  wake(): void;
  close(): void;
}

/** socketURL is the socket's address under the API base. */
export function socketURL(base: string): string {
  return apiURL(base, 'ws').replace(/^http/, 'ws');
}

const TOPICS = new Set(['site_gen', 'house', 'dimmers', 'presets', 'shows', 'schedule', 'health', 'calibration']);

export function connect(o: ConnectOptions): Connection {
  const open = o.open ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const later = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const now = o.now ?? (() => Date.now());
  let ws: SocketLike | null = null;
  let tries = 0;
  let timer: unknown = null;
  let closed = false;
  let fps = 0;
  let preview: Preview = { type: 'preview', mode: 'house' };
  let heard = 0;
  let watch: unknown = null;

  const send = (m: unknown) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
  };
  const lost = () => {
    const s = o.store.getSnapshot().status;
    o.store.setStatus({ kind: 'lost', since: s.kind === 'lost' ? s.since : now() });
  };
  const retry = () => {
    if (closed || timer !== null) return;
    const ms = RETRY_MS[Math.min(tries, RETRY_MS.length - 1)] ?? 8000;
    tries++;
    timer = later(() => {
      timer = null;
      start();
    }, ms);
  };
  const silent = () => ws !== null && ws.readyState === 1 && now() - heard > SILENT_MS;
  // drop lets a socket go: it no longer counts, and the next try is planned.
  const drop = (s: SocketLike) => {
    if (ws !== s) return;
    ws = null;
    if (watch !== null) cancel(watch);
    watch = null;
    s.close();
    lost();
    retry();
  };
  const watchSilence = (s: SocketLike) => {
    watch = later(() => {
      watch = null;
      if (ws !== s) return;
      if (silent()) drop(s);
      else watchSilence(s);
    }, SILENT_MS / 2);
  };
  const start = () => {
    if (closed) return;
    const s = open(socketURL(o.base));
    ws = s;
    s.binaryType = 'arraybuffer';
    const deadline = later(() => {
      if (ws === s && s.readyState !== 1) s.close();
    }, OPEN_MS);
    s.onopen = () => {
      if (ws !== s) return;
      cancel(deadline);
      tries = 0;
      heard = now();
      watchSilence(s);
      send({ type: 'frames', rate: fps });
      if (o.previewFor) preview = o.previewFor();
      if (preview.mode !== 'house') send(preview);
      o.store.setStatus({ kind: 'open' });
    };
    s.onmessage = (ev) => {
      if (ws !== s) return;
      heard = now();
      if (typeof ev.data === 'string') {
        let m: { type?: string; data?: unknown; error?: string };
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.type === 'presets') o.store.setWire('presets', (m.data as { presets?: Wire['presets'] })?.presets ?? []);
        else if (m.type === 'site_gen') o.store.setWire('site_gen', (m.data as { gen: number }).gen);
        else if (m.type && TOPICS.has(m.type)) o.store.setWire(m.type as keyof Wire, m.data as never);
        else if (m.type === 'error') console.warn('glowstack:', m.error);
        return;
      }
      if (ev.data instanceof ArrayBuffer) {
        const f = parseFrame(ev.data);
        send({ type: 'ack' });
        if (f) o.onFrame(f);
      }
    };
    s.onclose = () => {
      cancel(deadline);
      drop(s);
    };
    s.onerror = () => undefined;
  };

  start();
  return {
    rate(n) {
      fps = n;
      send(n > 0 ? { type: 'frames', rate: n } : { type: 'pause' });
    },
    preview(p) {
      preview = p;
      send(p);
    },
    wake() {
      if (ws && silent()) drop(ws);
      if (ws || closed) return;
      if (timer !== null) cancel(timer);
      timer = null;
      start();
    },
    close() {
      closed = true;
      if (timer !== null) cancel(timer);
      if (watch !== null) cancel(watch);
      ws?.close();
    },
  };
}
