// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Boot: pin the page to its mount, start the router and the connection
// (the session and the socket, api/socket.ts, whose store the shells read
// through api/connection.ts), and draw the app (app/App.tsx picks the
// shell).
import { whyNotReady } from './app/ready.ts';
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { pageAPIBase } from './api/base.ts';
import { createCommands, subjectGone, type CommandArgs, type SendOptions } from './api/commands.ts';
import { booted, provideCommands, restart, send } from './api/client.ts';
import { feed } from './api/feed.ts';
import { connect } from './api/socket.ts';
import { createTopicWants, topicsFor } from './api/topics.ts';
import { provideNudge } from './api/retry.ts';
import { provideTopicWants, workshopTopics } from './api/useTopic.ts';
import { store } from './api/store.ts';
import { App, bootShell } from './app/App.tsx';
import { startRouter } from './app/router.ts';
import { houseDiag, houseDiags } from './app/houseDiag.ts';
import { keepTools, storedName } from './app/deviceStore.ts';
import { followPage } from './app/pageEvents.ts';
import { deleting } from './workshop/paths/deleting.ts';

startRouter(document);
// ?tools=off (or on) on the address the app was opened at is kept as this device's setting (This phone).
keepTools(location.search);

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const base = pageAPIBase(document);
// The screen's commands (api/commands.ts): each stamped at its press and
// sent once. Made before the socket, which gives them the session's seq
// floor (onFloor) before it makes the screen live.
const commands = createCommands({
  base,
  storage: storage(),
  stamp: () => connection.stamp(),
  stampAfter: () => connection.stampAfter(),
  gone: (name, args) => subjectGone(name, args, store.getSnapshot().topics),
  session: () => {
    const s = store.getSnapshot();
    return { session: s.session, epoch: s.epoch, boot: s.topics.server?.boot ?? '' };
  },
});

const connection = connect({
  base,
  store,
  device: bootShell(),
  // What this device is called (This phone), carried by every session the tab asks for.
  name: storedName,
  storage: storage(),
  // Frames go straight to the picture of the house (api/feed.ts), never through React.
  onFrame: (f) => feed.frame(f),
  onWatching: (w) => feed.watching(w),
  onFloor: (n) => commands.floor(n),
});
// Every topic the client reads, mine and power included, from the first socket on, with no frames
// until a picture of the house asks for them: a screen that draws no house (the dashboard card, Manage
// looks opened from a link) would otherwise keep the socket's default six topics, with no Undo.
// The Workshop's topics (health) are added while a screen that shows one is open (api/topics.ts).
connection.watch({ topics: null, frames: null });
feed.attach((w) => connection.watch({ ...w, topics: topicsFor(workshopTopics.names()) }));
provideTopicWants(
  createTopicWants(
    () => connection.watch({ topics: topicsFor(workshopTopics.names()), frames: feed.asked() }),
    (name) => store.drop(name),
  ),
);
// The page's own events: hidden or shown (the frames), stopped and running
// again (the link wakes), online (it tries again now): app/pageEvents.ts.
followPage({ doc: document, win: window }, connection, feed);

provideCommands(commands, () => connection.stamp());
provideNudge(() => connection.nudge());

// A restart of the server ends every command still waiting and every id
// from before; what the screen was left with is what it says
// (WORDS.restartedUndo, restartedPending), shown by the screens that send
// (api/client.ts).
store.subscribe(() => {
  const { topics } = store.getSnapshot();
  const boot = topics.server?.boot;
  if (boot) booted(boot, topics.mine?.undo ?? null);
});

// For diagnostics and the end-to-end tests: what a command would be
// stamped with now, the socket it would go under, and sending one as a
// control would (the outcome, with the id to send again for "Try again").
Object.defineProperty(window, 'glowstack', {
  value: Object.freeze({
    stamp: () => connection.stamp(),
    /** One ping now, outside the page's clock (the harness's paused keeps a held page able to act with it). */
    pingNow: () => connection.pingNow(),
    /** The state version this screen holds: a test waits for a write's reply version to arrive (FX2 review 2, B1). */
    v: () => store.getSnapshot().v,
    session: () => store.getSnapshot().session,
    epoch: () => store.getSnapshot().epoch,
    /** The picture of the house on screen (app/houseDiag.ts), or null: read only, but for its `home`, which HS2's reads give it. */
    house: () => houseDiag(),
    /** Whether the screen is its route's own, settled: the sweep's and the shots' one signal (app/ready.ts). */
    ready: () => whyNotReady(document, houseDiags()) === null,
    /** What it still waits for, or null. */
    notReady: () => whyNotReady(document, houseDiags()),
    /** The frames this screen asked for: null for none. */
    frames: () => feed.asked(),
    restart: () => restart(),
    /** This screen's private topic as the store holds it (its try-on), read only. */
    mine: () => store.getSnapshot().topics.mine ?? null,
    /** How many of this screen's travel deletes have decided where the page goes after their answer (FX5a review 3). */
    travelDeletes: () => deleting.decided(),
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
