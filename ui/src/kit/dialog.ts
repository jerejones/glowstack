// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sheet's dialog and its route, kept together (Sheet.tsx): what the
// sheet does as it opens and closes, with the dialog, its title, what
// opened it and the route's close passed in, so node --test drives it
// with an EventTarget for the dialog (dialog.test.ts).

/** What followDialog needs of a <dialog>. */
export interface DialogLike extends EventTarget {
  readonly open: boolean;
  showModal(): void;
  close(): void;
}

/** Something focus can go to. */
export interface Focusable {
  focus(options?: FocusOptions): void;
  readonly isConnected?: boolean;
}

/**
 * followDialog opens the dialog as a modal, puts focus on its title, and
 * closes the route when the dialog asks to close: on its cancel event
 * (Escape, a phone's Back), whose default is prevented so the route closes
 * it, and on a close the browser made itself, with no cancel event (a
 * close request with no user activation since the last one). A close
 * event that arrives while the dialog is open again (one queued by an
 * earlier close()) is not a close request, and is ignored. It returns the
 * undoing: the dialog closed, and focus back on what opened it, or, when
 * that is gone or was the page itself, on the screen's heading.
 */
export function followDialog(
  dialog: DialogLike,
  { title, opener, page, heading, close }: { title: Focusable | null; opener: Focusable | null; page: unknown; heading: () => Focusable | null; close: () => void },
): () => void {
  if (!dialog.open) dialog.showModal();
  title?.focus();
  const cancel = (e: Event) => {
    e.preventDefault(); // the route closes it, so Back and Escape are the same thing
    close();
  };
  const closed = () => {
    if (!dialog.open) close();
  };
  dialog.addEventListener('cancel', cancel);
  dialog.addEventListener('close', closed);
  return () => {
    dialog.removeEventListener('cancel', cancel);
    dialog.removeEventListener('close', closed);
    dialog.close();
    const back = opener?.isConnected && opener !== page ? opener : heading();
    back?.focus({ preventScroll: true });
  };
}
