// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/schedule"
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
		{"schedule.save", schedule.File, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("schedule.save", sc.req(""), map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}))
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
			// Quiet: no frame loop, no service, no worker, so a probe that
			// has to wait for a lock waits for the writer's.
			r := newRig(t, rigOptions{quiet: true})
			sc := r.screen("")
			if c.prep != nil {
				c.prep(sc)
			}
			// A probe that finds a lock held says which, at once.
			waited := make(chan string, 16)
			signal := func(lock string) {
				select {
				case waited <- lock:
				default:
				}
			}
			r.a.OnContended(func(lock string) { signal("the app's " + lock + " lock") })
			stackWait, previewWait, schedWait := func() { signal("the stack's lock") }, func() { signal("the previews' lock") }, func() { signal("the schedule's lock") }
			r.a.Stack.Contended.Store(&stackWait)
			r.a.Preview.Contended.Store(&previewWait)
			r.uiOf().sched.contended.Store(&schedWait)
			t.Cleanup(func() {
				r.a.OnContended(nil)
				r.a.Stack.Contended.Store(nil)
				r.a.Preview.Contended.Store(nil)
				r.uiOf().sched.contended.Store(nil)
			})
			parked, freed := make(chan struct{}), make(chan struct{})
			var arrive, free sync.Once
			release := func() { free.Do(func() { close(freed) }) }
			t.Cleanup(release) // the writer is let go however the test ends
			hold := func(path string) {
				if strings.HasPrefix(path, r.data) && filepath.Base(path) == c.file {
					arrive.Do(func() {
						close(parked)
						<-freed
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
			select {
			case <-parked:
			case err := <-done:
				t.Fatalf("the write finished without reaching the disk: %v", err)
			}
			probed := make(chan error, 1)
			go func() {
				now := r.a.Clock.Now()
				if err := r.a.RenderFrame(clock.Frame{Seq: 1, Time: now, T: clock.Seconds(now), Dt: 0.025}); err != nil {
					probed <- err
					return
				}
				r.a.Journal.Record(journal.Entry{By: journal.API, What: journal.Place, Text: "noted"})
				notify, err := r.a.Change(nil, func(h *app.House) error {
					_, err := h.SetDimmer(journal.API, "", 0.5)
					return err
				})
				if err == nil {
					notify()
				}
				probed <- err
			}()
			select {
			case err := <-probed:
				if err != nil {
					t.Fatal(err)
				}
			case lock := <-waited:
				release()
				<-probed
				<-done
				t.Fatalf("%s: with the write on the disk, a frame, the history or a house change waited for %s", c.name, lock)
			}
			release()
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

// keptFiles are the files the app keeps in the data folder (the build's
// decision 25), and calibration's anchors.yaml, written the same way.
var keptFiles = []string{config.SavedPresetsFileName, config.PlacesFileName, config.TravelsFileName, config.SavedShowsFileName,
	descriptionsFile, libraryFile, schedule.File, config.AnchorsFileName}

// watchedStore is the data folder's store with each read, write, stage and
// replace of a kept file told to see, on the goroutine that makes it,
// before it is made: the real file boundary, whoever calls it.
type watchedStore struct {
	storage.Store
	see func(op, name string)
}

func (w *watchedStore) look(op, name string) {
	if slices.Contains(keptFiles, name) {
		w.see(op, name)
	}
}

func (w *watchedStore) Read(name string) ([]byte, error) {
	w.look("read", name)
	return w.Store.Read(name)
}

func (w *watchedStore) Write(name string, data []byte) error {
	w.look("write", name)
	return w.Store.Write(name, data)
}

func (w *watchedStore) Replace(name string, data, want []byte, present bool, last func() error) (error, error) {
	w.look("replace", name)
	return w.Store.(storage.Replacer).Replace(name, data, want, present, last)
}

func (w *watchedStore) Stage(name string, data []byte) (storage.Staged, error) {
	w.look("stage", name)
	st, err := w.Store.(storage.Stager).Stage(name, data)
	if err != nil {
		return nil, err
	}
	return watchedStaged{st, w, name}, nil
}

// watchedStaged is a staged write whose commit and discard (a rename, a
// folder's sync, a removal) are watched too.
type watchedStaged struct {
	storage.Staged
	w    *watchedStore
	name string
}

func (s watchedStaged) Commit(guard func() error) error {
	s.w.look("commit", s.name)
	return s.Staged.Commit(guard)
}

func (s watchedStaged) Discard() {
	s.w.look("discard", s.name)
	s.Staged.Discard()
}

// No file the app keeps is read, written, staged or replaced while the
// dimmers', the stack's, the previews', the app's config (a.mu) or the
// schedule's publication lock is held, and each is touched with the data
// gate held, both its mutexes (the build's decision 25). One case for each
// caller that reaches a kept file by its own code: each kind of command's
// write and its undo's, the old API's library write, a data config write
// (calibration's), a reload, and a places write (which reads no other
// kept file). The mount's reads, under the gate before anything is
// served, are before the watch starts.
//
// The rig is quiet: no frame loop, no runner, no hub loop and no service
// run, and nothing here changes the house, so the app's savers have
// nothing to write. A lock held at a file is then the writer's own: the
// test's screen's socket takes none of these. The store is watched at its
// real read, write, stage and replace; inside the replace, after staging
// and after the rename; and the config loader at its one read function.
// (Plants: the publication lock taken around the schedule's real read;
// the stack's lock taken around a replace; a write with one of the gate's
// two mutexes.)
func TestNoKeptFileIsTouchedUnderAHouseOrPublicationLock(t *testing.T) {
	now := time.Date(2026, 11, 11, 12, 0, 0, 0, siteZone(t))
	var rig atomic.Pointer[schedRig]
	var mu sync.Mutex
	var seen []string
	see := func(op, name string) {
		s := rig.Load()
		if s == nil {
			return // the mount's reads, before the watch starts
		}
		at := op + " " + name
		mu.Lock()
		seen = append(seen, at)
		mu.Unlock()
		switch {
		case s.a.HouseHeld():
			t.Errorf("%s: a house lock is held", at)
		case s.a.ConfigHeld():
			t.Errorf("%s: the app's config lock is held", at)
		case !s.a.DataHeld():
			t.Errorf("%s: the data gate is not held", at)
		}
		if !s.u.sched.mu.TryLock() {
			t.Errorf("%s: the schedule's publication lock is held", at)
		} else {
			s.u.sched.mu.Unlock()
		}
	}
	store := func(st storage.Store) storage.Store { return &watchedStore{Store: st, see: see} }
	s := newSchedRig(t, now, docOf(&fictionalSite, timed("t1", "aurora-drift", "porch", "18:00", "1 h")), rigOptions{quiet: true, store: store})
	inData := func(p string) (string, bool) {
		name := filepath.Base(p)
		return name, filepath.Dir(p) == filepath.Clean(s.data) && slices.Contains(keptFiles, name)
	}
	staged := func(p string) {
		if name, ok := inData(p); ok {
			see("staged", name)
		}
	}
	renamed := func(p string) error {
		if name, ok := inData(p); ok {
			see("renamed", name)
		}
		return nil
	}
	reading := func(p string) {
		if name, ok := inData(p); ok {
			see("load", name)
		}
	}
	storage.Replacing.Store(&staged)
	storage.Renamed.Store(&renamed)
	config.Reading.Store(&reading)
	t.Cleanup(func() {
		storage.Replacing.Store(nil)
		storage.Renamed.Store(nil)
		config.Reading.Store(nil)
	})
	a := s.screen("Phone")
	a.do("show.open", "", a.replacing(map[string]any{"show": "evening"})).must(t)
	a.do("show.set", "", a.on(map[string]any{"speed": 2.0})).must(t)
	rig.Store(s)
	took := func() []string {
		mu.Lock()
		defer mu.Unlock()
		out := seen
		seen = nil
		return out
	}
	written := func(file string) []string { return []string{"replace " + file, "staged " + file, "renamed " + file} }
	undo := func() { a.do("undo", "", nil).must(t) }
	for _, c := range []struct {
		name string
		do   func()
		want []string
		not  []string
	}{
		{"looks.describe", func() { a.do("looks.describe", "", map[string]any{"look": "glitter", "line": "Sparkles"}).must(t) }, written(descriptionsFile), nil},
		{"looks.rename", func() { a.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t) },
			append(written(config.SavedPresetsFileName), written(libraryFile)...), nil},
		{"the library's undo", undo, written(config.SavedPresetsFileName), nil},
		{"show.save", func() { a.do("show.save", "", map[string]any{"expect": a.expect()}).must(t) }, written(config.SavedShowsFileName), nil},
		{"a show's undo", undo, written(config.SavedShowsFileName), nil},
		{"place.rename", func() { a.do("place.rename", "", map[string]any{"place": "yard", "name": "Back garden"}).must(t) },
			written(config.PlacesFileName), []string{"read " + schedule.File, "read " + descriptionsFile}},
		{"places' undo", undo, written(config.PlacesFileName), nil},
		{"travel.rename", func() { a.do("travel.rename", "", map[string]any{"travel": "front-sweep", "name": "Sweep"}).must(t) },
			written(config.TravelsFileName), nil},
		{"travels' undo", undo, written(config.TravelsFileName), nil},
		{"schedule.switch", func() {
			a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": s.timedLook("t1").Rev}).must(t)
		}, written(schedule.File), nil},
		{"the schedule's undo", undo, written(schedule.File), nil},
		{"the old API's library write", func() {
			if _, _, err := s.a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}}); err != nil {
				t.Fatal(err)
			}
		}, []string{"read " + config.SavedPresetsFileName, "replace " + config.SavedPresetsFileName, "load " + config.SavedPresetsFileName}, nil},
		{"a data config write (calibration's)", func() {
			data, err := os.ReadFile(s.dataFile(config.AnchorsFileName)) // the test's own read
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.a.WriteDataConfig(config.AnchorsFileName, data); err != nil {
				t.Fatal(err)
			}
		}, []string{"read " + config.AnchorsFileName, "write " + config.AnchorsFileName, "load " + config.AnchorsFileName}, nil},
		{"a reload", func() { s.reload() }, []string{"load " + config.PlacesFileName, "load " + config.SavedShowsFileName,
			"read " + descriptionsFile, "read " + schedule.File}, nil},
	} {
		took()
		c.do()
		got := took()
		for _, w := range c.want {
			if !slices.Contains(got, w) {
				t.Errorf("%s: the files were %v, without %s", c.name, got, w)
			}
		}
		for _, n := range c.not {
			if slices.Contains(got, n) {
				t.Errorf("%s: the files were %v, with %s", c.name, got, n)
			}
		}
	}
}

// A descriptions file that a reload read and that does not load (not
// JSON, or another schema) is kept as it is: describing a look is refused,
// saying to fix it and reload, and writes nothing; once it is fixed and
// reloaded, a describe works and keeps what the owner wrote (K1 review 1,
// M2). A missing file is an empty one (TestLooksDescribe).
func TestADescriptionsFileThatDoesNotLoadIsNeverWrittenOver(t *testing.T) {
	t.Parallel()
	for name, text := range map[string]string{
		"not JSON":       "{\"schema\": 1, \"looks\": {\"glitter\": {\"line\": \"Owner typing",
		"another schema": "{\"schema\": 2, \"looks\": {\"glitter\": {\"line\": \"Owner's\"}}}\n",
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t, rigOptions{quiet: true})
			sc := r.screen("")
			path := filepath.Join(r.data, descriptionsFile)
			writeFile(t, path, text)
			if _, err := r.a.Reload(); err != nil {
				t.Fatal(err)
			}
			a := sc.do("looks.describe", "", map[string]any{"look": "warm-white", "line": "Soft"})
			a.refused(t, "descriptions_unreadable")
			if !strings.Contains(a.err.Fix, "reload") {
				t.Errorf("the refusal doesn't say what to do: %+v", a.err)
			}
			if got := readFile(t, path); got != text {
				t.Fatalf("written over:\n%s", got)
			}
			fixed := "{\"schema\": 1, \"looks\": {\"glitter\": {\"line\": \"Owner's\"}}}\n"
			writeFile(t, path, fixed)
			if _, err := r.a.Reload(); err != nil {
				t.Fatal(err)
			}
			sc.do("looks.describe", "", map[string]any{"look": "warm-white", "line": "Soft"}).must(t)
			if got := readFile(t, path); !strings.Contains(got, "Owner's") || !strings.Contains(got, "Soft") {
				t.Fatalf("after the fix: %s", got)
			}
		})
	}
}

// library.json is a kept file like any other (K1 review 1, M3): an edit a
// reload read is kept by the next write, which adds to it; one not yet
// read is never written over (library_changed); one that does not load
// refuses every write that would change it (library_unreadable). Written
// before the saved file (a hash kept: renaming a config look), it is put
// back if the saved file is then refused, only if it is still what was
// written; written after (a hash forgotten: restoring), an edit made
// meanwhile is kept, and the reply says it wasn't changed.
//
// Not parallel: it sets the storage package's hooks.
func TestLibraryJSONIsAKeptFile(t *testing.T) {
	edited := "{\"schema\": 1, \"originals\": {\"by-hand\": \"abc\"}}\n"
	rename := func(sc *screen, name string) answer {
		return sc.r.send("looks.rename", sc.req(""), map[string]any{"look": "glitter", "name": name})
	}
	setup := func(t *testing.T) (*rig, *screen, string) {
		r := newRig(t, rigOptions{quiet: true})
		return r, r.screen(""), filepath.Join(r.data, libraryFile)
	}
	t.Run("an edit a reload read is kept", func(t *testing.T) {
		r, sc, path := setup(t)
		writeFile(t, path, edited)
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
		rename(sc, "Sparkles").must(t)
		if got := readFile(t, path); !strings.Contains(got, "by-hand") || !strings.Contains(got, "glitter") {
			t.Fatalf("library.json: %s", got)
		}
	})
	t.Run("an edit not yet read is not written over", func(t *testing.T) {
		_, sc, path := setup(t)
		writeFile(t, path, edited)
		rename(sc, "Sparkles").refused(t, "library_changed")
		if got := readFile(t, path); got != edited {
			t.Fatalf("written over: %s", got)
		}
	})
	t.Run("a file that does not load is not written over", func(t *testing.T) {
		r, sc, path := setup(t)
		writeFile(t, path, "{\"schema\": 1, \"originals\": {")
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
		rename(sc, "Sparkles").refused(t, "library_unreadable")
		if got := readFile(t, path); got != "{\"schema\": 1, \"originals\": {" {
			t.Fatalf("written over: %s", got)
		}
	})
	// The saved file changed by hand while it is written: refused there.
	editSaved := func(r *rig, also func()) {
		saved := filepath.Join(r.data, config.SavedPresetsFileName)
		hook := func(p string) {
			if p == saved {
				writeFile(t, saved, "schema: 1\n")
				if also != nil {
					also()
				}
			}
		}
		storage.Replacing.Store(&hook)
	}
	t.Cleanup(func() { storage.Replacing.Store(nil) })
	t.Run("written first, put back when the saved file is refused", func(t *testing.T) {
		r, sc, path := setup(t)
		was, _ := os.ReadFile(path)
		editSaved(r, nil)
		rename(sc, "Sparkles").refused(t, "library_changed")
		storage.Replacing.Store(nil)
		if got, _ := os.ReadFile(path); string(got) != string(was) && !(len(was) == 0 && !strings.Contains(string(got), "glitter")) {
			t.Fatalf("not put back: %q, was %q", got, was)
		}
	})
	t.Run("written first, an edit made meanwhile is not put back over", func(t *testing.T) {
		r, sc, path := setup(t)
		editSaved(r, func() { writeFile(t, path, edited) })
		rename(sc, "Sparkles").refused(t, "library_changed")
		storage.Replacing.Store(nil)
		if got := readFile(t, path); got != edited {
			t.Fatalf("written over: %s", got)
		}
		// Not known now: refused until a reload reads it.
		rename(sc, "Shiny").refused(t, "library_unreadable")
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
		rename(sc, "Shiny").must(t)
	})
	t.Run("written after, an edit made meanwhile is kept and said", func(t *testing.T) {
		r, sc, path := setup(t)
		rename(sc, "Sparkles").must(t) // warm-white's hash is kept now; glitter's too
		sc.do("looks.save", "", map[string]any{"look": "", "replace": "warm-white", "name": "Warm"})
		saved := filepath.Join(r.data, config.SavedPresetsFileName)
		hook := func(p string) {
			if p == saved {
				writeFile(t, path, edited)
			}
		}
		storage.Replacing.Store(&hook)
		a := sc.r.send("looks.restore", sc.req(""), map[string]any{"look": "glitter"}).must(t)
		storage.Replacing.Store(nil)
		if !strings.Contains(a.Text, libraryFile) {
			t.Errorf("the reply doesn't say %s wasn't changed: %q", libraryFile, a.Text)
		}
		if got := readFile(t, path); got != edited {
			t.Fatalf("written over: %s", got)
		}
	})
}

// Nothing is told with the data gate held (K1 review 1, S3): a reload's
// listeners, and the history's record of a reload, of an old API's save
// and of a command that writes a kept file, each run once the gate is let
// go. The rig is quiet, so the gate is held only by the writer.
func TestNothingIsToldWithTheGateHeld(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{quiet: true})
	sc := r.screen("")
	var mu sync.Mutex
	var told []string
	note := func(what string) {
		mu.Lock()
		defer mu.Unlock()
		told = append(told, what)
		if r.a.DataHeld() {
			t.Errorf("%s was told with the data gate held", what)
		}
	}
	r.a.OnReload(func() { note("a reload's listener") })
	r.a.Journal.OnRecord(func(e journal.Entry) { note("the history's " + string(e.What)) })
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}}); err != nil {
		t.Fatal(err)
	}
	sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t)
	sc.do("place.rename", "", map[string]any{"place": "yard", "name": "Garden"}).must(t)
	mu.Lock()
	defer mu.Unlock()
	for _, want := range []string{"a reload's listener", "the history's " + string(journal.SaveLook), "the history's " + string(journal.Place)} {
		if !slices.Contains(told, want) {
			t.Errorf("never told: %s (told %v)", want, told)
		}
	}
}

// A problem once a kept file is in place (the folder not synced) is said,
// not dropped, and the change stands (K1 review 1, S4): in the reply of a
// describe, and in an old API save's warnings.
//
// Not parallel: it sets the storage package's hooks.
func TestADurabilityProblemIsSaid(t *testing.T) {
	r := newRig(t, rigOptions{quiet: true})
	sc := r.screen("")
	fail := func(string) error { return errors.New("sync directory: injected") }
	storage.Renamed.Store(&fail)
	t.Cleanup(func() { storage.Renamed.Store(nil) })
	if rep := sc.do("looks.describe", "", map[string]any{"look": "glitter", "line": "Sparkles"}).must(t); !strings.Contains(rep.Text, "power cut") {
		t.Errorf("describe: %q", rep.Text)
	}
	res, err := func() (*app.ReloadResult, error) {
		_, res, err := r.a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}})
		return res, err
	}()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(res.Warnings, func(w string) bool { return strings.Contains(w, "power cut") }) {
		t.Errorf("the old API's save: %v", res.Warnings)
	}
}

// library.json's own durability problems are said, as the other files'
// are (K1 review 2, S2): written before the saved file, in the reply; put
// back after the saved file was refused, as put back (logged), not as a
// refusal of its own: the file is known, and the next write goes on.
//
// Not parallel: it sets the storage package's hooks.
func TestLibraryJSONsDurabilityIsSaid(t *testing.T) {
	fail := func(p string) error {
		if filepath.Base(p) == libraryFile {
			return errors.New("sync directory: companion injection")
		}
		return nil
	}
	storage.Renamed.Store(&fail)
	t.Cleanup(func() { storage.Renamed.Store(nil) })
	t.Run("written first", func(t *testing.T) {
		r := newRig(t, rigOptions{quiet: true})
		a := r.screen("").do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t)
		if !strings.Contains(a.Text, "power cut") {
			t.Fatalf("the companion's durability problem was dropped: %q", a.Text)
		}
	})
	t.Run("put back", func(t *testing.T) {
		r := newRig(t, rigOptions{quiet: true})
		saved := filepath.Join(r.data, config.SavedPresetsFileName)
		edit := func(p string) {
			if p == saved {
				writeFile(t, saved, "schema: 1\n")
			}
		}
		storage.Replacing.Store(&edit)
		defer storage.Replacing.Store(nil)
		r.screen("").do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).refused(t, "library_changed")
		if doc := r.uiOf().lib.now(); doc.err != nil {
			t.Fatalf("put back, but published as not known: %v", doc.err)
		}
	})
}
