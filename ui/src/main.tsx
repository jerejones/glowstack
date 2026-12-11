// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Boot: pin the page to its mount, start the router and the connection
// (the socket, api/socket.ts, whose store the shells read through
// api/useTopic.ts), and draw the app (app/App.tsx, one shell for every screen).
import { whyNotReady } from './app/ready.ts';
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { pageAPIBase } from './api/base.ts';
import { provideNudge, send, type CommandArgs, type SendOptions } from './api/client.ts';
import { onDrafts, previewFor } from './api/drafts.ts';
import { feed, type FeedShow } from './api/feed.ts';
import { loadSite, onSite, siteStatus, wireSite } from './api/site.ts';
import { connect } from './api/socket.ts';
import { store } from './api/store.ts';
import { App } from './app/App.tsx';
import { startRouter } from './app/router.ts';
import { houseDiag, houseDiags, travelDeletes } from './app/houseDiag.ts';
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

// For diagnostics and the end-to-end tests: what a command would be
// stamped with now, the socket it would go under, and sending one as a
// control would (the outcome, with the id to send again for "Try again").
Object.defineProperty(window, 'glowstack', {
  value: Object.freeze({
    /** The link checked now. */
    pingNow: () => connection.wake(),
    /** The state version this screen holds: a test waits for a write's reply version to arrive (FX2 review 2, B1). */
    v: () => store.getSnapshot().v,
    epoch: () => store.getSnapshot().epoch,
    /** The picture of the house on screen (app/houseDiag.ts), or null: read only, but for its `home`, which HS2's reads give it. */
    house: () => houseDiag(),
    /** Whether the screen is its route's own, settled: the sweep's and the shots' one signal (app/ready.ts). */
    ready: () => whyNotReady(document, houseDiags()) === null,
    /** What it still waits for, or null. */
    notReady: () => whyNotReady(document, houseDiags()),
    /** The frames this screen asked for: null for none. */
    frames: () => feed.asked(),
    /** This screen's private topic as the store holds it (its try-on), read only. */
    mine: () => store.getSnapshot().topics.mine ?? null,
    /** How many of this screen's travel deletes have decided where the page goes after their answer (FX5a review 3). */
    travelDeletes: () => travelDeletes(),
    /** The library's shows as published (the shows topic, while a screen watches it), read only. */
    shows: () => store.getSnapshot().topics.shows ?? null,
    /** The house's version now (house.version): a claim drawn at it is current (FX1c, review 1, M2), read only. */
    version: () => store.getSnapshot().topics.house?.version ?? null,
    /** Each zone's claim as published (house.zones; FX1c, review 1, M1), read only. */
    zones: () => store.getSnapshot().topics.house?.zones ?? null,
    /** The power topic as the store holds it (the cards' bolt and "the house shows"), read only, or null until it has come. */
    power: () => store.getSnapshot().topics.power ?? null,
    /** The ids of the looks on the house, sorted. */
    looksOn: () => (store.getSnapshot().topics.house?.looks ?? []).map((l) => l.id).sort(),
    /** The looks on the house with their names and the travels they move along (WP16's Travel paths read). */
    travelsOn: () => (store.getSnapshot().topics.house?.looks ?? []).map((l) => ({ name: l.name, travels: l.travels ?? [] })),
    /** The same, by the name another branch gives it. */
    looks: () => (store.getSnapshot().topics.house?.looks ?? []).map((l) => l.id).sort(),
    send: <N extends keyof CommandArgs>(name: N, args: CommandArgs[N], opts?: SendOptions) => {
      const sent = send(name, args, opts);
      return sent.outcome.then((outcome) => ({ id: sent.id, ...outcome }));
    },
  }),
});

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
