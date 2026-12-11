// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Boot: pin the page to its mount, start the router and the connection
// (the socket, api/socket.ts, whose store the shells read through
// api/useTopic.ts), and draw the app (app/App.tsx, one shell for every screen).
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { pageAPIBase } from './api/base.ts';
import { provideNudge } from './api/client.ts';
import { onDrafts, previewFor } from './api/drafts.ts';
import { feed, type FeedShow } from './api/feed.ts';
import { loadSite, onSite, siteStatus, wireSite } from './api/site.ts';
import { connect } from './api/socket.ts';
import { store } from './api/store.ts';
import { App } from './app/App.tsx';
import { startRouter } from './app/router.ts';
import { keepTools } from './app/deviceStore.ts';
import { followPage } from './app/pageEvents.ts';

startRouter(document);
// ?tools=off (or on) on the address the app was opened at is kept as this device's setting (This phone).
keepTools(location.search);

const base = pageAPIBase(document);
const connection = connect({
  base,
  store,
  // Frames go straight to the picture of the house (api/feed.ts), never through React.
  onFrame: (f) => feed.frame(f),
  // On every open (a reconnect too): the try-on and the playhead as they are then.
  previewFor: () => previewFor(wanted),
});
// The frames the pictures ask for: the house's, this screen's try-on, or a show's rehearsal (api/drafts.ts).
let wanted: FeedShow = 'house';
feed.attach({
  rate: (n) => connection.rate(n),
  show: (s) => {
    wanted = s;
    connection.preview(previewFor(s));
  },
});
onDrafts(() => connection.preview(previewFor(wanted)));
// The site document: loaded once, again when the server's generation moves on (or a retry loads it).
onSite(() => {
  const site = siteStatus().site;
  if (site) store.setSite(site, wireSite()?.practice ?? false);
});
const load = (g?: number, fresh = false) =>
  loadSite(g, fresh)
    .then((site) => feed.site(site.lights, store.getSnapshot().gen))
    .catch(() => undefined);
let asked = 0;
store.subscribe(() => {
  const g = store.getSnapshot().gen;
  const site = siteStatus().site;
  if (!g || g === asked || (site && site.gen === g)) return;
  asked = g;
  void load(g, site !== null);
});
void load();
// The page's own events: hidden or shown (the frames), running again (the link wakes), online (it tries again now).
followPage({ doc: document, win: window }, connection, feed);
provideNudge(() => connection.wake());

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
