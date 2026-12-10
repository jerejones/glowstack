// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/storage"
)

// The data folder holds three files: state.json (state.go), anchors.yaml
// (calibration's) and library.yaml, everything the app keeps of its
// library: saved looks and their pins, shows, places, travels, timed
// looks, the originals of looks changed here and the looks' descriptions,
// each a section (config.LibraryFileName).
//
// One lock, the data gate (dataMu, LockData), serializes every write of
// library.yaml and anchors.yaml and every reload. Nothing on the way to
// the lights takes it; the order is dataMu, then stateMu.

// Held is proof that the data gate is held. Only LockData makes one; a
// function that reads or writes a kept file takes one.
type Held struct {
	a *App
	// later is what is to be told once the gate is let go (Later).
	later *[]func()
}

// HasDataDir reports whether Glowstack was started with a data folder, so
// it can keep what it is told.
func (a *App) HasDataDir() bool { return a.opts.DataDir != "" }

// LockData takes the data gate until the returned function is called.
// Never call it holding stateMu, or on the frame loop.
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

// Later has fn run once the gate is let go, on the goroutine that held
// it, after everything Later was given before it. A Held not made by
// LockData (a test's) runs fn at once.
func (h Held) Later(fn func()) {
	if h.later == nil {
		fn()
		return
	}
	*h.later = append(*h.later, fn)
}

// ErrLibraryUnreadable refuses a write over a library.yaml that does not
// load.
var ErrLibraryUnreadable = errors.New(config.LibraryFileName + " does not load; fix it, then reload")

// Read reads a kept file: a library section (as last read or written) or
// a file of the data folder.
func (h Held) Read(name string) ([]byte, error) {
	if config.IsSection(name) {
		if b, ok := h.a.lib[name]; ok {
			return b, nil
		}
		return nil, fs.ErrNotExist
	}
	return h.a.Store.Read(name)
}

// Write writes a kept file: a library section, by writing library.yaml
// whole, or a file of the data folder.
func (h Held) Write(name string, data []byte) error {
	if !config.IsSection(name) {
		return h.a.Store.Write(name, data)
	}
	return h.WriteLibrary(map[string][]byte{name: data})
}

// WriteLibrary sets sections of the library and writes library.yaml at
// once, atomically: a change of two sections lands whole or not at all.
// The other sections are kept as the file has them, hand edits and all.
func (h Held) WriteLibrary(sections map[string][]byte) error {
	if h.a.opts.DataDir == "" {
		return ErrNoDataDir
	}
	// The file as it is: the sections not written stay as it has them.
	from := h.a.lib
	disk, err := h.a.Store.Read(config.LibraryFileName)
	switch {
	case err == nil:
		// A hand edit that does not load is the owner's to fix: never
		// written over (a reload refused it, so lib does not have it).
		if from, err = config.SplitLibrary(disk); err != nil {
			return fmt.Errorf("%w: %v", ErrLibraryUnreadable, err)
		}
	case !storage.IsNotExist(err):
		return fmt.Errorf("reading %s: %w", config.LibraryFileName, err)
	}
	data, err := config.JoinLibrary(withSections(from, sections))
	if err != nil {
		return err
	}
	if err := h.a.Store.Write(config.LibraryFileName, data); err != nil {
		return fmt.Errorf("writing %s: %w", config.LibraryFileName, err)
	}
	// Only the sections written change in memory; a hand edit of another
	// is the next reload's.
	h.a.lib = withSections(h.a.lib, sections)
	return nil
}

// withSections is a copy of lib with sections set.
func withSections(lib, sections map[string][]byte) map[string][]byte {
	out := make(map[string][]byte, len(lib)+len(sections))
	maps.Copy(out, lib)
	maps.Copy(out, sections)
	return out
}

// Keep writes kept file name (or library section) and then publishes and
// commits: last (a command's deadline; nil for none) is asked first and a
// refusal writes nothing; publish (the new value in memory) and commit
// (marks and undo items, which must not fail; nil for none) run once the
// file is in place, with the gate still held, and do memory work only.
func (h Held) Keep(name string, data []byte, last func() error, publish, commit func()) error {
	return h.keep(map[string][]byte{name: data}, last, publish, commit)
}

func (h Held) keep(files map[string][]byte, last func() error, publish, commit func()) error {
	if last != nil {
		if err := last(); err != nil {
			return err
		}
	}
	sections := map[string][]byte{}
	for _, name := range slices.Sorted(maps.Keys(files)) {
		if config.IsSection(name) {
			sections[name] = files[name]
		} else if err := h.a.Store.Write(name, files[name]); err != nil {
			return err
		}
	}
	if len(sections) > 0 {
		if err := h.WriteLibrary(sections); err != nil {
			return err
		}
	}
	if publish != nil {
		publish()
	}
	if commit != nil {
		commit()
	}
	return nil
}
