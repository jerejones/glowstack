// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Frames, from the socket straight to whatever draws them (the house),
// never through React or the store (plan 3.4). The feed also asks the
// server for frames: at the rate the pictures on screen want, none while
// the page is hidden (plan 3.2: "The client subscribes at 0 fps when
// hidden"), and none when no picture wants them. Pure apart from the
// connection it is given, so node --test runs it.

import type { Frame } from './frames.ts';
import type { Watch } from './socket.ts';
import type { FrameWatch, WatchingMessage } from './types.gen.ts';

/** The most frames a second the server sends (plan 3.2). */
export const MAX_FPS = 20;

export type Sink = (frame: Frame, watching: WatchingMessage) => void;

export interface Feed {
  /** From the socket: a frame, and what the frames hold. */
  frame(f: Frame): void;
  watching(w: WatchingMessage): void;
  /** attach gives the feed the connection's watch, and asks for what is wanted. */
  attach(watch: (w: Watch) => void): void;
  /**
   * want asks for frames at fps for as long as it is subscribed; it gets
   * every frame that arrives meanwhile. show "mine" asks for this screen's
   * own feed (its try-on, frames flagged as this screen's only) while any
   * picture wants it; else the house's.
   */
  want(fps: number, sink: Sink, show?: 'mine' | 'house'): () => void;
  /** show changes what a picture already subscribed asks for (Hold to see what's on now). */
  show(id: () => void, show: 'mine' | 'house'): void;
  /** setHidden: the page is hidden (0 frames a second) or shown again. */
  setHidden(hidden: boolean): void;
  /** last is the newest frame and what it holds, for a picture that starts after it came. */
  last(): { frame: Frame; watching: WatchingMessage } | null;
  /** asked is the frames part of the last watch sent: null for none. */
  asked(): FrameWatch | null;
}

export function createFeed(): Feed {
  let send: ((w: Watch) => void) | null = null;
  let hidden = false;
  let watching: WatchingMessage | null = null;
  let latest: { frame: Frame; watching: WatchingMessage } | null = null;
  const wants = new Map<number, { fps: number; sink: Sink; show: 'mine' | 'house' }>();
  const ids = new Map<() => void, number>();
  let nextId = 1;
  let sent: string | undefined;
  let asked: FrameWatch | null = null;

  const update = () => {
    if (!send) return;
    let fps = 0;
    let show: 'mine' | 'house' = 'house';
    for (const w of wants.values()) {
      fps = Math.max(fps, w.fps);
      if (w.show === 'mine') show = 'mine';
    }
    fps = Math.min(MAX_FPS, fps);
    const frames: FrameWatch | null = wants.size === 0 ? null : { fps: hidden ? 0 : fps, show, areas: null };
    const key = JSON.stringify(frames);
    // Nothing asked for yet: the socket's own default (no frames) stands.
    if (key === sent || (sent === undefined && frames === null)) return;
    sent = key;
    asked = frames;
    send({ topics: null, frames });
  };

  return {
    frame(f) {
      if (!watching) return; // nothing says what it holds yet
      latest = { frame: f, watching };
      for (const w of wants.values()) w.sink(f, watching);
    },
    watching(w) {
      watching = w;
    },
    attach(watch) {
      send = watch;
      update();
    },
    want(fps, sink, show = 'house') {
      const id = nextId++;
      wants.set(id, { fps, sink, show });
      update();
      const off = () => {
        wants.delete(id);
        ids.delete(off);
        update();
      };
      ids.set(off, id);
      return off;
    },
    show(off, show) {
      const w = wants.get(ids.get(off) ?? -1);
      if (!w || w.show === show) return;
      w.show = show;
      update();
    },
    setHidden(h) {
      hidden = h;
      update();
    },
    last: () => latest,
    asked: () => asked,
  };
}

/** The app's feed (main.tsx attaches it to the connection). */
export const feed: Feed = createFeed();
