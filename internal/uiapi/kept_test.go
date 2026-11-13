// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
)

// reloadWaiting starts a reload of the config on another goroutine and
// returns once that reload is waiting for the data gate (app.OnContended
// says "library" as it waits), which a command running now holds: the
// reload then comes wholly after the command (the build's decision 25).
// wait joins it.
func reloadWaiting(t *testing.T, r *rig) (wait func()) {
	waiting := make(chan struct{})
	var once sync.Once
	r.a.OnContended(func(lock string) {
		if lock == "library" {
			once.Do(func() { close(waiting) })
		}
	})
	done := make(chan error, 1)
	go func() {
		_, err := r.a.Reload()
		done <- err
	}()
	<-waiting
	r.a.OnContended(nil)
	return func() {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
}

// replaceIn is st's Replace, for a test store that wraps one.
func replaceIn(st storage.Store, name string, data, want []byte, present bool, last func() error) (after, err error) {
	r, ok := st.(storage.Replacer)
	if !ok {
		return nil, errors.New("the wrapped store can't replace a file")
	}
	return r.Replace(name, data, want, present, last)
}

// Replace is the saved file's write as a kept file is written (app.Held
// Keep): its faults where its staged write had them, "late" as it starts,
// "before" with nothing written, "after" once it is in place (reported
// with the file replaced, as a folder that can't be synced is).
func (f *faultStore) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	if name != config.SavedPresetsFileName {
		return replaceIn(f.Store, name, data, want, present, last)
	}
	late, failAfter, before := f.take()
	if late != nil {
		late()
	}
	if before {
		return nil, errInjected
	}
	after, err = replaceIn(f.Store, name, data, want, present, last)
	if err == nil && failAfter {
		after = errInjected
	}
	return after, err
}

// Replace records a kept file's write as a staged write and its commit
// ("s:<file>", then "c:<file>" just before the deadline and the
// comparison), with the same hooks.
func (s *opStore) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	s.mu.Lock()
	s.ops = append(s.ops, "s:"+name)
	fire, fail := s.onStage[name], s.failStage[name]
	delete(s.onStage, name)
	delete(s.failStage, name)
	s.mu.Unlock()
	if fire != nil {
		fire()
	}
	if fail {
		return nil, errInjected
	}
	commit := func() error {
		s.mu.Lock()
		s.ops = append(s.ops, "c:"+name)
		fire := s.onCommit[name]
		delete(s.onCommit, name)
		s.mu.Unlock()
		if fire != nil {
			fire()
		}
		if last != nil {
			return last()
		}
		return nil
	}
	return replaceIn(s.Store, name, data, want, present, commit)
}

// Replace is the wrapped store's; its comparison reads the file, so it
// counts as a read of it (arm).
func (d *delayedReads) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	d.mu.Lock()
	var late func()
	if d.armed && name == d.file {
		if d.n--; d.n == 0 {
			d.armed, late = false, d.late
		}
	}
	d.mu.Unlock()
	if late != nil {
		late()
	}
	return replaceIn(d.Store, name, data, want, present, last)
}

// The build's decision 25, as the frame loop, the history and the house
// meet it: for each writer of a file the app keeps, the write is held
// just after its rename (where a folder's sync could stall), and while it
// is held a frame is drawn and sent, a history record is made (its
// listeners run, as on a recording goroutine), and another hand changes
// the house (both house locks); each returns. Then the write goes on. A
// writer that held a house lock across its file work would stop the
// first or the third. (A reload is held at its read of places.yaml.)
//
// Not parallel: it sets the storage and config packages' hooks.
func TestAKeptWriteHeldOnTheDiskHoldsUpNoFrame(t *testing.T) {
	cases := []struct {
		name, file string
		prep       func(sc *screen)
		write      func(r *rig, sc *screen) error
	}{
		{"looks.describe", descriptionsFile, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("looks.describe", sc.req(""), map[string]any{"look": "glitter", "line": "Sparkles"}))
		}},
		{"looks.rename", config.SavedPresetsFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("looks.rename", sc.req(""), map[string]any{"look": "glitter", "name": "Sparkles"}))
		}},
		{"show.save", config.SavedShowsFileName, func(sc *screen) {
			sc.do("show.open", "", sc.replacing(map[string]any{"show": "evening"})).must(sc.r.t)
			sc.do("show.set", "", sc.on(map[string]any{"speed": 2.0})).must(sc.r.t)
		}, func(r *rig, sc *screen) error {
			return answered(sc.r.send("show.save", sc.req(""), map[string]any{"expect": sc.expect()}))
		}},
		{"place.rename", config.PlacesFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("place.rename", sc.req(""), map[string]any{"place": "yard", "name": "Garden"}))
		}},
		{"travel.rename", config.TravelsFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("travel.rename", sc.req(""), map[string]any{"travel": "front-sweep", "name": "Sweep"}))
		}},
		{"the old API's save", config.SavedPresetsFileName, nil, func(r *rig, sc *screen) error {
			_, _, err := r.a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}})
			return err
		}},
		{"reload", config.PlacesFileName, nil, func(r *rig, sc *screen) error {
			_, err := r.a.Reload()
			return err
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := newRig(t, rigOptions{manual: true})
			sc := r.screen("")
			if c.prep != nil {
				c.prep(sc)
			}
			parked, release := make(chan struct{}), make(chan struct{})
			var once sync.Once
			hold := func(path string) {
				if strings.HasPrefix(path, r.data) && filepath.Base(path) == c.file {
					once.Do(func() {
						close(parked)
						<-release
					})
				}
			}
			if c.name == "reload" {
				reading := hold
				config.Reading.Store(&reading)
				defer config.Reading.Store(nil)
			} else {
				renamed := func(path string) error { hold(path); return nil }
				storage.Renamed.Store(&renamed)
				defer storage.Renamed.Store(nil)
			}
			done := make(chan error, 1)
			go func() { done <- c.write(r, sc) }()
			<-parked
			r.frame()
			r.a.Journal.Record(journal.Entry{By: journal.API, What: journal.Place, Text: "noted"})
			notify, err := r.a.Change(nil, func(h *app.House) error {
				_, err := h.SetDimmer(journal.API, "", 0.5)
				return err
			})
			if err != nil {
				t.Fatal(err)
			}
			notify()
			close(release)
			if err := <-done; err != nil {
				t.Fatalf("the write: %v", err)
			}
		})
	}
}

// answered is a command's answer as an error: nil when it was done.
func answered(a answer) error {
	if a.status != 200 {
		return fmt.Errorf("%d %s", a.status, a.raw)
	}
	return nil
}
