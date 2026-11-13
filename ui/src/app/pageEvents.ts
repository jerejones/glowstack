// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The page's own events, handed to the link and the frames (main.tsx).
// The page was stopped or hidden, and is running again: what it knows is
// unproven until it hears the server (docs/architecture.md, "The socket",
// section 8), so shown, pageshow and resume wake the link. Wi-Fi that
// comes back (online) tries again now, not at the end of the current
// wait. Hidden, the screen asks for no frames (0 a second); shown, again.
//
// Pure: the document and the window are given, so pageEvents.test.ts can
// fire each event at a stand-in.

/** The page's targets: the document (visibility, resume) and the window (pageshow, online). */
export interface PageTargets {
  doc: { visibilityState: string; addEventListener(type: string, fn: () => void): void };
  win: { addEventListener(type: string, fn: () => void): void };
}

/** followPage hands the page's events to link (api/socket.ts, Connection) and frames (api/feed.ts). */
export function followPage({ doc, win }: PageTargets, link: { wake(): void; nudge(): void }, frames: { setHidden(hidden: boolean): void }): void {
  const hidden = () => doc.visibilityState === 'hidden';
  frames.setHidden(hidden());
  doc.addEventListener('visibilitychange', () => {
    frames.setHidden(hidden());
    if (!hidden()) link.wake();
  });
  win.addEventListener('pageshow', () => link.wake());
  doc.addEventListener('resume', () => link.wake());
  win.addEventListener('online', () => link.nudge());
}
