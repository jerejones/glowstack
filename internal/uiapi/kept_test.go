// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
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

// The build's decision 25, as the frame loop, the history and the house
// meet it: for each writer of a file the app keeps, the write is held
// just after its rename (where a folder's sync could stall), and while it
// is held a frame is drawn and sent, a history record is made (its
// listeners run, as on a recording goroutine), and another hand changes
// the house (both house locks); each returns. Then the write goes on. A
// writer that held a house lock across its file work would stop the
// first or the third. (A reload is held at its read of library.yaml's places.)
//
// Not parallel: it sets the storage and config packages' hooks.
func TestAKeptWriteHeldOnTheDiskHoldsUpNoFrame(t *testing.T) {
	cases := []struct {
		name, file string
		prep       func(sc *screen)
		write      func(r *rig, sc *screen) error
	}{
		{"looks.describe", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("looks.describe", sc.req(""), map[string]any{"look": "glitter", "line": "Sparkles"}))
		}},
		{"looks.rename", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("looks.rename", sc.req(""), map[string]any{"look": "glitter", "name": "Sparkles"}))
		}},
		{"show.save", config.LibraryFileName, func(sc *screen) {
			sc.do("show.set", "", sc.of("evening", map[string]any{"speed": 2.0})).must(sc.r.t)
		}, func(r *rig, sc *screen) error {
			return answered(sc.r.send("show.save", sc.req(""), sc.saving("evening", "")))
		}},
		{"place.rename", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("place.rename", sc.req(""), map[string]any{"place": "yard", "name": "Garden"}))
		}},
		{"travel.rename", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("travel.rename", sc.req(""), map[string]any{"travel": "front-sweep", "name": "Sweep"}))
		}},
		{"schedule.save", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
			return answered(sc.r.send("schedule.save", sc.req(""), map[string]any{"draft": draftOf(timed("", "aurora-drift", "porch", "18:00", "1 h"))}))
		}},
		{"the old API's save", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
			_, _, err := r.a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}})
			return err
		}},
		{"reload", config.LibraryFileName, nil, func(r *rig, sc *screen) error {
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
			stackWait, schedWait := func() { signal("the stack's lock") }, func() { signal("the schedule's lock") }
			r.a.Stack.Contended.Store(&stackWait)
			r.uiOf().sched.contended.Store(&schedWait)
			t.Cleanup(func() {
				r.a.OnContended(nil)
				r.a.Stack.Contended.Store(nil)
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
// decision 25): library.yaml, and calibration's anchors.yaml, written
// the same way.
var keptFiles = []string{config.LibraryFileName, config.AnchorsFileName}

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

// No file the app keeps is read, written, or replaced while the
// dimmers' (stateMu), the stack's, the previews' or the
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
	a.do("show.set", "", a.of("evening", map[string]any{"speed": 2.0})).must(t)
	rig.Store(s)
	took := func() []string {
		mu.Lock()
		defer mu.Unlock()
		out := seen
		seen = nil
		return out
	}
	lib := config.LibraryFileName
	written := func() []string { return []string{"write " + lib, "staged " + lib, "renamed " + lib} }
	undo := func() { a.do("undo", "", nil).must(t) }
	for _, c := range []struct {
		name string
		do   func()
		want []string
		not  []string
	}{
		{"looks.describe", func() { a.do("looks.describe", "", map[string]any{"look": "glitter", "line": "Sparkles"}).must(t) }, written(), nil},
		{"looks.rename", func() { a.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Sparkles"}).must(t) },
			written(), nil},
		{"the library's undo", undo, written(), nil},
		{"show.save", func() { a.do("show.save", "", a.saving("evening", "")).must(t) }, written(), nil},
		{"a show's undo", undo, written(), nil},
		{"place.rename", func() { a.do("place.rename", "", map[string]any{"place": "yard", "name": "Back garden"}).must(t) },
			written(), nil},
		{"places' undo", undo, written(), nil},
		{"travel.rename", func() { a.do("travel.rename", "", map[string]any{"travel": "front-sweep", "name": "Sweep"}).must(t) },
			written(), nil},
		{"travels' undo", undo, written(), nil},
		{"schedule.switch", func() {
			a.do("schedule.switch", "", map[string]any{"timed": "t1", "on": false, "expect": s.timedLook("t1").Rev}).must(t)
		}, written(), nil},
		{"the schedule's undo", undo, written(), nil},
		{"the old API's library write", func() {
			if _, _, err := s.a.SavePreset(journal.API, config.Preset{ID: "old-api", Effect: "solid", Params: map[string]any{"color": "#00ff00"}}); err != nil {
				t.Fatal(err)
			}
		}, []string{"write " + lib, "load " + lib}, nil},
		{"a data config write (calibration's)", func() {
			data, err := os.ReadFile(s.dataFile(config.AnchorsFileName)) // the test's own read
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.a.WriteDataConfig(config.AnchorsFileName, data); err != nil {
				t.Fatal(err)
			}
		}, []string{"read " + config.AnchorsFileName, "write " + config.AnchorsFileName, "load " + config.AnchorsFileName}, nil},
		{"a reload", func() { s.reload() }, []string{"load " + lib}, nil},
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

// A descriptions section that a reload read and that does not load
// (another schema) is kept as it is: describing a look is refused, saying
// to fix it and reload, and writes nothing; once it is fixed and reloaded,
// a describe works and keeps what the owner wrote (K1 review 1, M2). A
// missing section is an empty one (TestLooksDescribe).
func TestADescriptionsFileThatDoesNotLoadIsNeverWrittenOver(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{quiet: true})
	sc := r.screen("")
	text := "{\"schema\": 2, \"looks\": {\"glitter\": {\"line\": \"Owner's\"}}}\n"
	writeSection(t, r.data, descriptionsFile, text)
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	was := readSection(t, r.data, descriptionsFile)
	a := sc.do("looks.describe", "", map[string]any{"look": "warm-white", "line": "Soft"})
	a.refused(t, "descriptions_unreadable")
	if !strings.Contains(a.err.Fix, "reload") {
		t.Errorf("the refusal doesn't say what to do: %+v", a.err)
	}
	if got := readSection(t, r.data, descriptionsFile); got != was {
		t.Fatalf("written over:\n%s", got)
	}
	writeSection(t, r.data, descriptionsFile, "{\"schema\": 1, \"looks\": {\"glitter\": {\"line\": \"Owner's\"}}}\n")
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	sc.do("looks.describe", "", map[string]any{"look": "warm-white", "line": "Soft"}).must(t)
	if got := readSection(t, r.data, descriptionsFile); !strings.Contains(got, "Owner's") || !strings.Contains(got, "Soft") {
		t.Fatalf("after the fix: %s", got)
	}
}

// The originals section is kept like any other (K1 review 1, M3): an edit
// a reload read is kept by the next write, which adds to it; one that does
// not load refuses every write that would change it (library_unreadable).
func TestLibraryJSONIsAKeptFile(t *testing.T) {
	t.Parallel()
	rename := func(sc *screen, name string) answer {
		return sc.r.send("looks.rename", sc.req(""), map[string]any{"look": "glitter", "name": name})
	}
	t.Run("an edit a reload read is kept", func(t *testing.T) {
		r := newRig(t, rigOptions{quiet: true})
		sc := r.screen("")
		writeSection(t, r.data, libraryFile, "{\"schema\": 1, \"originals\": {\"by-hand\": \"abc\"}}\n")
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
		rename(sc, "Sparkles").must(t)
		if got := readSection(t, r.data, libraryFile); !strings.Contains(got, "by-hand") || !strings.Contains(got, "glitter") {
			t.Fatalf("originals: %s", got)
		}
	})
	t.Run("a section that does not load is not written over", func(t *testing.T) {
		r := newRig(t, rigOptions{quiet: true})
		sc := r.screen("")
		writeSection(t, r.data, libraryFile, "{\"schema\": 2, \"originals\": {}}\n")
		if _, err := r.a.Reload(); err != nil {
			t.Fatal(err)
		}
		was := readSection(t, r.data, libraryFile)
		rename(sc, "Sparkles").refused(t, "library_unreadable")
		if got := readSection(t, r.data, libraryFile); got != was {
			t.Fatalf("written over: %s", got)
		}
	})
}

// readSection and writeSection read and hand-edit one section of the data
// folder's library.yaml.
func readSection(t *testing.T, dir, name string) string {
	t.Helper()
	b, err := config.ReadSection(dir, name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func writeSection(t *testing.T, dir, name, text string) {
	t.Helper()
	if err := config.WriteSection(dir, name, []byte(text)); err != nil {
		t.Fatal(err)
	}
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
