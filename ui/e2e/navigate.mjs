// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Full page loads a test makes, and the requests they cut off.
//
// A full page load (a goto, a reload, a Back or Forward to another
// document) ends the document the test leaves, and the browser aborts
// that document's requests still in flight: net::ERR_ABORTED. That is the
// test's own doing, not the page's failure. Every full page load in
// ui/e2e goes through leave (or goto), which marks, on a page watch()
// follows, each request in flight at that moment and each the leaving
// document makes until the next document commits (the main frame's next
// navigation) as left. watch() does not count a left request that aborts.
// Every other failure is an error still: an abort of a request of the
// current document, a refused connection, any failure of a request the
// test did not leave.

/** The pages watch() follows: page → its requests' state. */
const followed = new WeakMap();

/**
 * follow starts keeping, for page, which requests are in flight and which
 * were left by the test (watch calls it). left(request) says whether a
 * request was left.
 */
export function follow(page) {
  const st = { inflight: new Set(), left: new Set(), leaving: false };
  followed.set(page, st);
  page.on('request', (r) => {
    st.inflight.add(r);
    if (st.leaving) st.left.add(r);
  });
  page.on('requestfinished', (r) => st.inflight.delete(r));
  page.on('requestfailed', (r) => st.inflight.delete(r));
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) st.leaving = false;
  });
  return { left: (r) => st.left.has(r) };
}

/**
 * leave makes a full page load (go) on page: the leaving document's
 * requests in flight now, and those it makes until the next document
 * commits, are the test's to cut off.
 */
export async function leave(page, go) {
  const st = followed.get(page);
  if (st) {
    for (const r of st.inflight) st.left.add(r);
    st.leaving = true;
  }
  return go();
}

/** goto is page.goto(url, opts) through leave. */
export function goto(page, url, opts) {
  return leave(page, () => page.goto(url, opts));
}
