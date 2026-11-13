// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sheet's dialog (followDialog), with an EventTarget for the dialog and
// plain objects for what takes focus: what kit's sheet-focus case and
// shells' sheet-closing cases read off a page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { followDialog } from './dialog.ts';

function rig({ openerConnected = true, openerIsPage = false } = {}) {
  const focused: string[] = [];
  const closes: string[] = [];
  const dialog = Object.assign(new EventTarget(), {
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  const target = (name: string, isConnected = true) => ({ isConnected, focus: () => void focused.push(name) });
  const page = target('page');
  const opener = openerIsPage ? page : target('opener', openerConnected);
  const undo = followDialog(dialog, { title: target('title'), opener, page, heading: () => target('heading'), close: () => void closes.push('route') });
  return { dialog, focused, closes, undo };
}

test('opened: a modal, with focus on its title', () => {
  const r = rig();
  assert.equal(r.dialog.open, true);
  assert.deepEqual(r.focused, ['title']);
});

test('Escape or a phone\'s Back (cancel) closes the route, and the dialog is left to it', () => {
  const r = rig();
  const e = new Event('cancel', { cancelable: true });
  r.dialog.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true, 'the browser does not close it itself');
  assert.deepEqual(r.closes, ['route']);
});

test('a close the browser made itself, with no cancel, closes the route; one arriving while open again is ignored', () => {
  const r = rig();
  r.dialog.dispatchEvent(new Event('close'));
  assert.deepEqual(r.closes, [], 'open again: a close queued earlier');
  r.dialog.close();
  r.dialog.dispatchEvent(new Event('close'));
  assert.deepEqual(r.closes, ['route']);
});

test('closed: the dialog shut, its events no longer heard, and focus back on what opened it', () => {
  const r = rig();
  r.undo();
  assert.equal(r.dialog.open, false);
  assert.deepEqual(r.focused, ['title', 'opener']);
  r.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  assert.deepEqual(r.closes, []);
});

test('closed with its opener gone, or opened from the page itself (a link loaded): focus on the screen\'s heading', () => {
  const gone = rig({ openerConnected: false });
  gone.undo();
  assert.deepEqual(gone.focused, ['title', 'heading']);
  const loaded = rig({ openerIsPage: true });
  loaded.undo();
  assert.deepEqual(loaded.focused, ['title', 'heading']);
});
