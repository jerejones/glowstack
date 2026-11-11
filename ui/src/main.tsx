// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Boot: pin the page to its mount, start the router and the connection
// (the session and the socket, api/socket.ts, whose store the shells read
// through api/connection.ts), and draw the app (app/App.tsx picks the
// shell).
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { pageAPIBase } from './api/base.ts';
import { feed } from './api/feed.ts';
import { connect } from './api/socket.ts';
import { store } from './api/store.ts';
import { App, bootShell } from './app/App.tsx';
import { startRouter } from './app/router.ts';
import { houseDiag } from './app/houseDiag.ts';

startRouter(document);

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const connection = connect({
  base: pageAPIBase(document),
  store,
  device: bootShell(),
  name: '',
  storage: storage(),
  // Frames go straight to the picture of the house (api/feed.ts), never through React.
  onFrame: (f) => feed.frame(f),
  onWatching: (w) => feed.watching(w),
});
feed.attach((w) => connection.watch(w));
// Hidden, the screen asks for no frames (0 a second); shown, again.
feed.setHidden(document.visibilityState === 'hidden');
// The page was stopped or hidden, and is running again: what it knows is
// unproven until it hears the server (docs/architecture.md, "The socket",
// section 8). Wi-Fi that comes back: try again now, not at the end of the
// current wait.
document.addEventListener('visibilitychange', () => {
  feed.setHidden(document.visibilityState === 'hidden');
  if (document.visibilityState === 'visible') connection.wake();
});
window.addEventListener('pageshow', () => connection.wake());
document.addEventListener('resume', () => connection.wake());
window.addEventListener('online', () => connection.nudge());

// For diagnostics and the end-to-end tests: what a command would be
// stamped with now, and the socket it would go under. Read only.
Object.defineProperty(window, 'glowstack', {
  value: Object.freeze({
    stamp: () => connection.stamp(),
    session: () => store.getSnapshot().session,
    epoch: () => store.getSnapshot().epoch,
    /** The picture of the house on screen, read only (app/houseDiag.ts), or null. */
    house: () => houseDiag(),
    /** The frames this screen asked for: null for none. */
    frames: () => feed.asked(),
  }),
});

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
