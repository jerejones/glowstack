// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/storage"
)

// WP1 review 2's two findings, as it found them.

// faultStore is the real store with the next write of library.yaml
// failed, with nothing written.
type faultStore struct {
	storage.Store
	mu   sync.Mutex
	fail bool
}

var errInjected = errors.New("injected I/O error")

func (f *faultStore) Write(name string, data []byte) error {
	f.mu.Lock()
	fail := f.fail && name == config.LibraryFileName
	if fail {
		f.fail = false
	}
	f.mu.Unlock()
	if fail {
		return errInjected
	}
	return f.Store.Write(name, data)
}

// R5. A save whose write fails can never reach the lights later: it is
// refused and leaves nothing for a later reload, with the look on the
// house kept as it was.
func TestAFailedSaveNeverReachesTheLights(t *testing.T) {
	t.Parallel()
	var fs *faultStore
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk, store: func(s storage.Store) storage.Store { fs = &faultStore{Store: s}; return fs }})
	a, b := r.screen("A"), r.screen("B")
	a.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	a.do("tryon.put_on", "", a.withTry(nil)).must(t)
	// What the porch is sent, its fades over.
	porch := func() []byte {
		clk.Advance(10 * time.Second)
		return r.frame()["yard"][390*3:]
	}
	if !warm(porch()) {
		t.Fatal("the porch is not sent warm")
	}
	stillWarm := func(what string) {
		t.Helper()
		if f := porch(); !warm(f) {
			t.Fatalf("%s: the porch is sent %v", what, f[:3])
		}
	}
	red := map[string]any{"pattern": "solid", "settings": map[string]any{"color": "#ff0000"}, "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}

	try := a.do("tryon.start", "", red).must(t)
	fs.mu.Lock()
	fs.fail = true
	fs.mu.Unlock()
	a.do("looks.save", "", map[string]any{"item": try.Item, "replace": "warm-white"}).refused(t, "bad_request")
	if p, _ := r.a.Current().Config.Preset("warm-white"); p.Params["color"] == "#ff0000" {
		t.Fatal("the refused save is in the library")
	}
	stillWarm("a refused save")
	// An unrelated change to the library reloads it.
	b.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": true}).must(t)
	stillWarm("a refused save, then an unrelated favorite")
}
