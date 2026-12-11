// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Frames, from the socket straight to whatever draws them (the house),
// never through React or the store. The feed also says what the pictures
// on screen want: the frame rate (0 while the page is hidden or nothing
// wants frames) and which frames, the house's, this screen's try-on, or
// one show's preview. Pure apart from what it is attached to, so node
// --test runs it.

import type { Frame } from './frames.ts';
import type { FrameWatch, WatchingMessage } from './model.ts';

/** The most frames a second a picture asks for. */
export const MAX_FPS = 20;

export type Sink = (frame: Frame, watching: WatchingMessage) => void;

/** What a picture asks for: the house's frames, this screen's own (its try-on), or one show's preview. */
export type FeedShow = 'mine' | 'house' | { rehearsal: string };

const ofShow = (s: FeedShow): string | null => (typeof s === 'object' ? s.rehearsal : null);

/** takes says whether a picture asking for show takes frames that hold w. */
export function takes(show: FeedShow, w: WatchingMessage): boolean {
  const of = ofShow(show);
  if (of !== null) return w.show === 'rehearsal' && w.of === of;
  return w.show !== 'rehearsal';
}

/** What the feed asks of the socket. */
export interface FeedLink {
  rate(fps: number): void;
  show(show: FeedShow): void;
}

export interface Feed {
  /** From the socket: a frame. */
  frame(f: Frame): void;
  /** The site's light count and generation, so a frame says which lights it holds. */
  site(lights: number, gen: number): void;
  attach(link: FeedLink): void;
  want(fps: number, sink: Sink, show?: FeedShow): () => void;
  show(id: () => void, show: FeedShow): void;
  setHidden(hidden: boolean): void;
  last(): { frame: Frame; watching: WatchingMessage } | null;
  asked(): FrameWatch | null;
}

export function createFeed(): Feed {
  let link: FeedLink | null = null;
  let hidden = false;
  let lights = 0;
  let gen = 0;
  let latest: { frame: Frame; watching: WatchingMessage } | null = null;
  const wants = new Map<number, { fps: number; sink: Sink; show: FeedShow }>();
  const ids = new Map<() => void, number>();
  let nextId = 1;
  let asked: FrameWatch | null = null;
  let sentRate = -1;
  let sentShow = '"house"';

  const current = (): FeedShow => {
    let show: FeedShow = 'house';
    for (const w of wants.values()) {
      if (ofShow(w.show) !== null) return w.show;
      if (w.show === 'mine') show = 'mine';
    }
    return show;
  };
  const update = () => {
    let fps = 0;
    for (const w of wants.values()) fps = Math.max(fps, w.fps);
    fps = hidden ? 0 : Math.min(MAX_FPS, fps);
    const show = current();
    const of = ofShow(show);
    asked = wants.size === 0 ? null : of !== null ? { fps, show: 'rehearsal', of, areas: null } : { fps, show: show as 'mine' | 'house', areas: null };
    if (!link) return;
    if (fps !== sentRate) link.rate((sentRate = fps));
    const key = JSON.stringify(show);
    if (key !== sentShow) {
      sentShow = key;
      link.show(show);
    }
  };
  const watching = (): WatchingMessage => {
    const show = current();
    const of = ofShow(show);
    return {
      type: 'watching', gen, topics: null, fps: asked?.fps ?? 0, show: of !== null ? 'rehearsal' : show === 'mine' ? 'mine' : 'house',
      ...(of !== null ? { of } : {}), count: lights, ranges: lights > 0 ? [[0, lights - 1]] : [], unknown: null,
    };
  };

  return {
    frame(f) {
      const w = watching();
      latest = { frame: f, watching: w };
      for (const x of wants.values()) if (takes(x.show, w)) x.sink(f, w);
    },
    site(n, g) {
      lights = n;
      gen = g;
    },
    attach(l) {
      link = l;
      sentRate = -1;
      sentShow = '"house"';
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
      if (!w || JSON.stringify(w.show) === JSON.stringify(show)) return;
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
