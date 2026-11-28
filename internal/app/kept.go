// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"strings"

	"github.com/jerejones/glowstack/internal/storage"
)

// Files the app keeps (the build's decision 25): presets.saved.yaml,
// places.yaml, mappings.saved.yaml, shows.saved.yaml, descriptions.json
// and library.json, each changed by commands and each also the owner's
// to edit by hand and have read by a reload.
//
// One lock, the data gate (LockData), serializes every writer and every
// reload of every one of them. Every read, write, sync and rename of such
// a file happens with it held, and nowhere else. Everyone else reads what
// was last published (Current, or a writer's own published value), behind
// locks held only for memory work. The frame loop, anything that runs on
// a recording goroutine (the journal's, the stack's, the dimmers' and the
// places' listeners), and anyone holding the dimmers' or the stack's lock
// never take the gate: so a disk that is slow or stuck can delay a
// command, never a frame.
//
// The order the locks are taken in, and no other: the command lock (the
// UI's), the gate, the dimmers', the stack's, the publication locks
// (a.mu, a writer's own), the marks'. A house transaction (Change) does no
// file work.
//
// A write, in order, with the gate held throughout: read the published
// value; decide everything from it (the version a screen named, whether
// undo may go ahead, whether an id is free, whether the result is valid)
// and take from it what the write replaces; encode; Keep, which replaces
// the file (decision 16: the deadline, the comparison with what was last
// read, the rename), publishes the new value in memory and registers the
// marks and the undo item; let go of the gate; then tell the history and
// the screens (Held.Later, or the command's own telling). A reload is the
// same without the decision and the undo item, so it comes wholly before
// or wholly after a write and its marks.
//
// Under the house's locks and under any publication lock there is no file
// work, no log call and no telling (the history, the hub, a listener):
// only memory work. The gate itself may wait on a disk or a log; nothing
// on the way to the lights takes it.

// Held is proof that the data gate is held. Only LockData makes one; a
// function that reads or writes a kept file takes one, so a caller
// without the gate cannot call it.
type Held struct {
	a *App
	// later is what is to be told once the gate is let go (Later).
	later *[]func()
}

// LockData takes the data gate: it holds off every reload and every other
// write of a kept file until the returned function is called. Never call
// it holding the dimmers' or the stack's lock, or on the frame loop.
func (a *App) LockData() (Held, func()) {
	a.lockData()
	h := Held{a: a, later: new([]func())}
	return h, func() {
		later := *h.later
		*h.later = nil
		a.dataMu.Unlock()
		for _, fn := range later {
			fn()
		}
	}
}

// warnDurability formats a post-replace durability error as a single line
// and defers a warning log until the data gate is released.
func (h Held) warnDurability(name string, after error) string {
	if after == nil {
		return ""
	}
	problem := strings.ReplaceAll(after.Error(), "\n", "; ")
	h.Later(func() {
		h.a.Log.Warn(name+" was replaced, but not all of it was kept safe", "problem", problem)
	})
	return problem
}

// Later has fn run once the gate is let go, on the goroutine that held
// it, after everything Later was given before it: what a writer or a
// reload tells (the history, the listeners, its log lines), so nothing is
// told with the gate held. A Held not made by LockData (a test's) runs fn
// at once.
func (h Held) Later(fn func()) {
	if h.later == nil {
		fn()
		return
	}
	*h.later = append(*h.later, fn)
}

// Read reads a kept file in the data folder.
func (h Held) Read(name string) ([]byte, error) { return h.a.Store.Read(name) }

// Write writes a kept file in the data folder atomically while the data gate is held.
func (h Held) Write(name string, data []byte) error { return h.a.Store.Write(name, data) }

// ErrKeptChanged is Keep's refusal: the file on disk is not what was last
// read, so it was not written over.
var ErrKeptChanged = storage.ErrChanged

// Keep replaces the kept file name with data, if it is still read (nil:
// there was no file), and then publishes and commits.
//
// Everything that can fail comes first, in Replace: the new file staged
// and synced, last (the command's deadline; nil for none), the comparison
// with read, and at once the rename, which is the change. A refusal by
// last is returned as last gave it; a file changed on disk since it was
// read is ErrKeptChanged; either way nothing is written. Then, with
// nothing left that can fail, publish (the new value in memory: a pointer
// swap under a publication lock) and commit (the marks of other screens'
// items and this command's own undo item, which must not fail; nil for
// none), both with the gate still held and both memory work only: no
// file, no log, no telling, which go after Keep or to Later. after is what could not
// be done once the file was in place (keeping the previous generation,
// syncing the folder), for the caller to say beside the change.
func (h Held) Keep(name string, read, data []byte, last func() error, publish, commit func()) (after, err error) {
	r, ok := h.a.Store.(storage.Replacer)
	if !ok {
		return nil, errors.New("the data folder can't replace a file safely")
	}
	var refused error
	check := func() error {
		if last != nil {
			refused = last()
		}
		return refused
	}
	after, err = r.Replace(name, data, read, read != nil, check)
	switch {
	case refused != nil:
		return nil, refused
	case err != nil:
		return nil, err
	}
	publish()
	if commit != nil {
		commit()
	}
	return after, nil
}
