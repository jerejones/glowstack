// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/storage"
)

// WP1 review 2's two findings, as it found them.

// faultStore is the real store with the saved-looks file's write held up
// or failed. Its write is made in two steps where the store can (Stage,
// then Commit), as the folder on disk does, or in one (Write).
type faultStore struct {
	storage.Store
	mu sync.Mutex
	// late, when set, runs as the saved file's write starts: before it
	// writes anything.
	late func()
	// failAfter makes the saved file's write fail once it is in place, as
	// a folder that can't be synced after the rename does; failBefore
	// makes it fail with nothing written.
	failAfter, failBefore bool
}

func (f *faultStore) take() (late func(), after, before bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	late, after, before = f.late, f.failAfter, f.failBefore
	f.late, f.failAfter, f.failBefore = nil, false, false
	return
}

var errInjected = errors.New("injected I/O error")

func (f *faultStore) Write(name string, data []byte) error {
	if name != config.SavedPresetsFileName {
		return f.Store.Write(name, data)
	}
	late, after, before := f.take()
	if late != nil {
		late()
	}
	if before {
		return errInjected
	}
	if err := f.Store.Write(name, data); err != nil {
		return err
	}
	if after {
		return errInjected
	}
	return nil
}

func (f *faultStore) Stage(name string, data []byte) (storage.Staged, error) {
	if name != config.SavedPresetsFileName {
		return storage.Stage(f.Store, name, data)
	}
	late, after, before := f.take()
	if late != nil {
		late()
	}
	if before {
		return nil, errInjected
	}
	s, err := storage.Stage(f.Store, name, data)
	if err != nil {
		return nil, err
	}
	return &faultStaged{Staged: s, after: after}, nil
}

type faultStaged struct {
	storage.Staged
	after bool
}

func (s *faultStaged) Commit(guard func() error) error {
	if err := s.Staged.Commit(guard); err != nil {
		return err
	}
	if s.after {
		return errInjected
	}
	return nil
}

// R2. A save held up inside its own write, past its deadline, is refused
// and changes nothing.
func TestALibraryChangeHeldInItsWriteIsRefused(t *testing.T) {
	t.Parallel()
	var fs *faultStore
	r := newRig(t, rigOptions{store: func(s storage.Store) storage.Store { fs = &faultStore{Store: s}; return fs }})
	sc := r.screen("")
	u := r.uiOf()
	fs.mu.Lock()
	fs.late = func() { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
	fs.mu.Unlock()
	a := sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Late library change"})
	u.clock.skew.Store(0)
	if p, _ := r.a.Current().Config.Preset("glitter"); p.Name != "Glitter" {
		t.Fatalf("a rename held in its write was made (%d %s)", a.status, a.raw)
	}
	a.refused(t, "stale")
	if raw, _ := r.a.Store.Read(config.SavedPresetsFileName); len(raw) > 0 {
		t.Fatalf("the saved file was written: %s", raw)
	}
}

// R5. A save whose write fails can never reach the lights later: a write
// that failed with nothing written is refused and leaves nothing for a
// later reload, and one that failed once in place is a save made, with
// the look on the house kept as it was.
func TestAFailedSaveNeverReachesTheLights(t *testing.T) {
	t.Parallel()
	var fs *faultStore
	r := newRig(t, rigOptions{fakes: true, store: func(s storage.Store) storage.Store { fs = &faultStore{Store: s}; return fs }})
	a, b := r.screen("A"), r.screen("B")
	a.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	a.do("tryon.put_on", "", a.withTry(nil)).must(t)
	porch := func(ok func([]byte) bool) bool {
		f, _ := r.fakes["yard"].Frame()
		return len(f) >= 480*3 && ok(f[390*3:])
	}
	shown(t, r.fakes["yard"], "warm on the porch", func(f []byte) bool { return len(f) >= 480*3 && warm(f[390*3:]) })
	stillWarm := func(what string) {
		t.Helper()
		time.Sleep(200 * time.Millisecond) // frames after the change
		if !porch(warm) {
			f, _ := r.fakes["yard"].Frame()
			t.Fatalf("%s: the porch shows %v", what, f[390*3:390*3+3])
		}
	}
	red := map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}, "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}

	for _, c := range []struct {
		name   string
		before bool
	}{{"failed before it was written", true}, {"failed once in place", false}} {
		try := a.do("tryon.start", "", red).must(t)
		fs.mu.Lock()
		fs.failBefore, fs.failAfter = c.before, !c.before
		fs.mu.Unlock()
		save := a.do("looks.save", "", map[string]any{"item": try.Item, "replace": "warm-white"})
		p, _ := r.a.Current().Config.Preset("warm-white")
		if c.before {
			save.refused(t, "bad_request")
			if p.Params["color"] == "#ff0000" {
				t.Fatalf("%s: the refused save is in the library", c.name)
			}
		} else {
			save.must(t) // it is in place: a save made, and kept
			if p.Params["color"] != "#ff0000" {
				t.Fatalf("%s: the save in place isn't in the library: %v", c.name, p.Params)
			}
		}
		stillWarm(c.name)
		// An unrelated change to the library reloads it.
		b.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": !c.before}).must(t)
		stillWarm(c.name + ", then an unrelated favorite")
	}
	// Its undo, failing once in place, is an undo made, and the lights
	// stay as they are.
	fs.mu.Lock()
	fs.failAfter = true
	fs.mu.Unlock()
	a.do("undo", "", nil).must(t)
	if p, _ := r.a.Current().Config.Preset("warm-white"); p.Params["color"] == "#ff0000" {
		t.Fatalf("the undo in place isn't in the library: %v", p.Params)
	}
	b.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": false}).must(t)
	stillWarm("after the undo and an unrelated favorite")
}
