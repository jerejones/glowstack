// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
)

// probeStore is the data folder's store with a probe at every read, write,
// stage and replace of a file.
type probeStore struct {
	storage.Store
	probe func(at string)
}

func (s probeStore) Read(name string) ([]byte, error) {
	s.probe("read " + name)
	return s.Store.Read(name)
}

func (s probeStore) Write(name string, data []byte) error {
	s.probe("write " + name)
	return s.Store.Write(name, data)
}

func (s probeStore) Stage(name string, data []byte) (storage.Staged, error) {
	s.probe("stage " + name)
	return storage.Stage(s.Store, name, data)
}

func (s probeStore) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	s.probe("replace " + name)
	return s.Store.(storage.Replacer).Replace(name, data, want, present, last)
}

// The structural test of the build's decision 25: no file the app keeps is
// read, staged, replaced or renamed while anyone holds the dimmers' lock,
// the stack's or the previews' (which the frame loop takes first, every
// frame), or the publication lock (a.mu), on every writer's path and on a
// reload; and that each is touched with the data gate held, both of its
// mutexes. The probe is in the store itself (every Read, Write, Stage and
// Replace), inside Replace (after staging, after the rename) and in the
// config loader's one read function, so a lock taken around the real read
// or write is seen. At each such point, each lock is tried and let go of at once:
// Go's mutexes are not reentrant, so a try fails exactly when the lock is
// held, by the writer's own goroutine or anyone's. Nothing else runs in
// this app (no frame loop, no services), so a lock found held is the
// writer's. Each case also checks the probe ran at the points it names,
// so it can't pass by not looking.
//
// Not parallel: it sets the storage and config packages' hooks.
func TestNoKeptFileIsTouchedUnderAHouseLock(t *testing.T) {
	cases := []struct {
		name string
		// at are points the probe must have seen.
		at    []string
		write func(t *testing.T, a *App)
	}{
		{"places", []string{"replacing " + config.PlacesFileName, "renamed " + config.PlacesFileName}, func(t *testing.T, a *App) {
			h, unlock := a.LockData()
			defer unlock()
			_, told, err := h.SetPlaces(PlacesWrite{Places: config.Places{Names: map[string]string{"yard": "Garden"}}, By: journal.API, Text: "renamed"})
			check(t, err)
			told()
		}},
		{"travels", []string{"replacing " + config.TravelsFileName, "renamed " + config.TravelsFileName}, func(t *testing.T, a *App) {
			h, unlock := a.LockData()
			defer unlock()
			_, told, err := h.SetTravels(TravelsWrite{Travels: a.Current().Config.Travels.Clone(), By: journal.API, Text: "saved"})
			check(t, err)
			told()
		}},
		{"library", []string{"replace " + config.SavedPresetsFileName, "renamed " + config.SavedPresetsFileName, "stage library.json"}, func(t *testing.T, a *App) {
			h, unlock := a.LockData()
			defer unlock()
			p := config.Preset{Name: "Kept", Effect: "solid", Params: map[string]any{"color": "#ff0000"}}
			told, err := h.SetSavedLook(journal.API, LibraryChange{ID: "kept", Look: SavedLook{Preset: &p}, Before: map[string][]byte{"library.json": []byte("{}\n")}})
			check(t, err)
			told()
		}},
		{"shows", []string{"replacing " + config.SavedShowsFileName, "renamed " + config.SavedShowsFileName}, func(t *testing.T, a *App) {
			told, err := setSavedShow(a, journal.API, ShowChange{ID: "porch-glow", Show: porchShow("#ff0000"), What: journal.SaveShow})
			check(t, err)
			told()
		}},
		{"a file of another package (descriptions)", []string{"read descriptions.json", "replacing descriptions.json", "renamed descriptions.json"}, func(t *testing.T, a *App) {
			h, unlock := a.LockData()
			defer unlock()
			read, _ := h.Read("descriptions.json")
			_, err := h.Keep("descriptions.json", read, []byte("{}\n"), nil, func() {}, nil)
			check(t, err)
		}},
		{"the old API's library write", []string{"read " + config.SavedPresetsFileName, "replace " + config.SavedPresetsFileName, "reading " + config.SavedPresetsFileName}, func(t *testing.T, a *App) {
			_, _, err := a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}})
			check(t, err)
		}},
		{"a data config write (calibration's)", []string{"read " + config.AnchorsFileName, "write " + config.AnchorsFileName, "reading " + config.AnchorsFileName}, func(t *testing.T, a *App) {
			data, err := os.ReadFile(filepath.Join(a.opts.DataDir, config.AnchorsFileName)) // the test's own read, not the app's
			check(t, err)
			_, err = a.WriteDataConfig(config.AnchorsFileName, data)
			check(t, err)
		}},
		{"reload", []string{"reading " + config.PlacesFileName, "read descriptions.json"}, func(t *testing.T, a *App) {
			_, err := a.Reload()
			check(t, err)
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			data := dataDir(t)
			a := newFramerOn(t, clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)), data).App
			seen := map[string]bool{}
			probe := func(at string) {
				seen[at] = true
				var held []string
				if a.levels.mu.TryLock() {
					a.levels.mu.Unlock()
				} else {
					held = append(held, "the dimmers'")
				}
				if a.Stack.Locked() {
					held = append(held, "the stack's")
				}
				if a.Preview.Locked() {
					held = append(held, "the previews'")
				}
				if a.mu.TryLock() {
					a.mu.Unlock()
				} else {
					held = append(held, "a.mu")
				}
				if len(held) > 0 {
					t.Errorf("%s: at %s, %s lock is held", c.name, at, strings.Join(held, " and "))
				}
				// And the gate is: both its mutexes.
				for name, mu := range map[string]*sync.Mutex{"presetMu": &a.presetMu, "reloadMu": &a.reloadMu} {
					if mu.TryLock() {
						mu.Unlock()
						t.Errorf("%s: at %s, the data gate's %s isn't held", c.name, at, name)
					}
				}
			}
			mine := func(path string) bool { return strings.HasPrefix(path, data) }
			a.Store = probeStore{Store: a.Store, probe: probe}
			replacing := func(path string) {
				if mine(path) {
					probe("replacing " + filepath.Base(path))
				}
			}
			renamed := func(path string) error {
				if mine(path) {
					probe("renamed " + filepath.Base(path))
				}
				return nil
			}
			reading := func(path string) {
				if mine(path) {
					probe("reading " + filepath.Base(path))
				}
			}
			storage.Replacing.Store(&replacing)
			storage.Renamed.Store(&renamed)
			config.Reading.Store(&reading)
			defer func() {
				storage.Replacing.Store(nil)
				storage.Renamed.Store(nil)
				config.Reading.Store(nil)
			}()
			// A file of another package, read again at each reload under the
			// gate, as the UI's descriptions are.
			a.OnReloadHeld(func(h Held) { _, _ = h.Read("descriptions.json") })
			c.write(t, a)
			for _, at := range c.at {
				if !seen[at] {
					t.Errorf("%s: the probe never ran at %s (it saw %v)", c.name, at, seen)
				}
			}
		})
	}
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
