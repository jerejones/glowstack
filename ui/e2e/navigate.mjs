// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Full page loads a test makes, and the requests of the document it leaves.
//
// A full page load (a goto, a reload, a Back or Forward to another
// document) ends the document the test leaves, and the browser aborts that
// document's requests still in flight: net::ERR_ABORTED. That is the
// test's own doing, not the page's failure. Every full page load a test
// makes goes through leave (or goto); ui/tools/navigation.ts holds that no
// other code in ui/e2e calls page.goto, reload, goBack or goForward. The
// page's own navigations (a link, location.href) are not wrapped, and what
// they cut off is recorded, as it should be.
//
// What is excused is decided by ownership, never by time:
//
//   - Each request belongs to the document committed in the main frame
//     when it starts. A main-frame navigation request (the destination's
//     document, and each hop of a redirect) belongs to no document that is
//     being left: its failure is always recorded.
//   - A document is committed when a main-frame navigation has had its
//     response and the main frame then navigates (framenavigated). A
//     same-document navigation (the history API, a fragment) commits no
//     document.
//   - leave starts a transition: the requests of the current document in
//     flight now, and those it starts until a document commits, are the
//     ones it may cut off. An abort of one of them while the transition is
//     open is kept aside. If a document commits, the transition ends and
//     those aborts were the test's leaving: not errors. If the action
//     rejects, or resolves with no document committed, the transition ends
//     and everything is as before the call: the kept-aside aborts are
//     recorded, and the requests are the current document's again.
//   - A request's identity is let go once it settles.

/** The pages follow() watches: page → its state. */
import { begin, checkpoint, fail } from './progress.mjs';

const followed = new WeakMap();

/**
 * follow takes over the decision on page's failed requests: record(line)
 * is called for each that is the page's error ('failed: <url> <reason>'),
 * now or once the transition it waits on ends. watch() calls it.
 */
export function follow(page, record) {
  const st = {
    doc: 0, // the committed document's number
    owner: new Map(), // request → its document, while in flight
    left: new Map(), // request → the transition that may cut it off
    t: null, // the open transition
    responded: false, // the main frame's navigation has had its response
    record,
  };
  followed.set(page, st);
  const main = (r) => {
    try {
      return r.isNavigationRequest() && r.frame() === page.mainFrame();
    } catch {
      return false; // a request with no frame (a service worker's)
    }
  };
  const settle = (r) => {
    st.owner.delete(r);
    st.left.delete(r);
  };
  page.on('request', (r) => {
    if (main(r)) {
      st.responded = false; // a new navigation, or a redirect's next hop
      return;
    }
    st.owner.set(r, st.doc);
    if (st.t && st.t.from === st.doc) st.left.set(r, st.t);
  });
  page.on('response', (res) => {
    if (main(res.request())) st.responded = true;
  });
  page.on('framenavigated', (f) => {
    if (f !== page.mainFrame() || !st.responded) return; // a same-document navigation
    st.responded = false;
    st.doc++;
    const t = st.t;
    if (t) {
      t.committed = true; // what it kept aside was its leaving
      t.kept = [];
      st.t = null;
    }
  });
  page.on('requestfinished', settle);
  page.on('requestfailed', (r) => {
    const why = r.failure()?.errorText ?? '';
    const line = 'failed: ' + r.url() + ' ' + why;
    const t = st.left.get(r);
    settle(r);
    if (main(r)) st.responded = false;
    if (t && why === 'net::ERR_ABORTED') {
      if (t.committed) return; // cut off by the test's own page load
      if (t.open) {
        t.kept.push(line); // decided when the transition ends
        return;
      }
    }
    record(line);
  });
  return st;
}

/**
 * leave makes a full page load (go) on page: the current document's
 * requests in flight now, and those it starts until the next document
 * commits, are the test's to cut off. It returns what go returns.
 */
export async function leave(page, go) {
  const st = followed.get(page);
  if (!st) return go();
  const t = { from: st.doc, open: true, committed: false, kept: [] };
  st.t = t;
  for (const [r, doc] of st.owner) if (doc === t.from) st.left.set(r, t);
  try {
    return await go();
  } finally {
    t.open = false;
    if (!t.committed) {
      // No document committed: as before the call.
      if (st.t === t) st.t = null;
      for (const [r, by] of st.left) if (by === t) st.left.delete(r);
      for (const line of t.kept) st.record(line);
      t.kept = [];
    }
  }
}

/** goto is page.goto(url, opts) through leave; a load that finished is a checkpoint (progress.mjs). */
export async function goto(page, url, opts) {
  const op = begin(`loading ${url}`);
  let out;
  try {
    out = await leave(page, () => page.goto(url, opts));
  } catch (e) {
    fail(`loading ${url}`, op);
    throw e;
  }
  checkpoint(`loaded ${url}`, op);
  return out;
}
