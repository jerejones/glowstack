// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/storage"
)

// WP1 review 1's four findings, each as it was found.

// R1. A refused tryon.start leaves the try-on it would have replaced.
func TestARefusedStartKeepsTheTryOn(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	sc.do("tryon.add", "", map[string]any{"look": "glitter"}).must(t)
	sc.do("tryon.start", "", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "not-a-color"}}).refused(t, "bad_request")
	sc.do("tryon.put_on", "", sc.withTry(nil)).must(t)
	if l := r.a.Stack.List(); len(l) != 2 || l[0].Preset != "glitter" || l[1].Preset != "warm-white" {
		t.Fatalf("after Put on: %+v", l)
	}
}

// delayedReads is a store that, once armed, moves the hub's clock past
// every deadline on the nth read of a file.
type delayedReads struct {
	storage.Store
	mu    sync.Mutex
	file  string
	n     int
	late  func()
	armed bool
}

func (d *delayedReads) Read(name string) ([]byte, error) {
	d.mu.Lock()
	if d.armed && name == d.file {
		d.n--
		if d.n == 0 {
			d.armed = false
			d.late()
		}
	}
	d.mu.Unlock()
	return d.Store.Read(name)
}

func (d *delayedReads) Stage(name string, data []byte) (storage.Staged, error) {
	return storage.Stage(d.Store, name, data)
}

func (d *delayedReads) arm(file string, n int, late func()) {
	d.mu.Lock()
	d.file, d.n, d.late, d.armed = file, n, late, true
	d.mu.Unlock()
}

// R2. A library change that is held up inside its write (here, reading
// the saved file, after the command's own checks) past its deadline is
// refused and changes nothing; so is a try-on change held up past it.
func TestLateLibraryAndTryOnChangesAreRefused(t *testing.T) {
	t.Parallel()
	var store *delayedReads
	r := newRig(t, rigOptions{store: func(s storage.Store) storage.Store { store = &delayedReads{Store: s}; return store }})
	sc := r.screen("")
	u := r.uiOf()
	late := func() { u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
	back := func() { u.clock.skew.Store(0) }

	// A rename reads nothing from the disk before it writes: it decides
	// from the library as last published, under the data gate (the
	// build's decision 25). Its write's comparison is its one read of
	// presets.saved.yaml, after the command's own checks.
	for n := 1; n <= 1; n++ {
		store.arm(config.SavedPresetsFileName, n, late)
		a := sc.do("looks.rename", "", map[string]any{"look": "glitter", "name": "Late name"})
		back()
		if p, _ := r.a.Current().Config.Preset("glitter"); p.Name != "Glitter" {
			t.Fatalf("a rename held at read %d went through (%d %s)", n, a.status, a.raw)
		}
		a.refused(t, "stale")
	}

	start := sc.do("tryon.start", "", map[string]any{"look": "glitter"}).must(t)
	hold := func(string) { late() }
	r.uiOf().hooks.committing.Store(&hold)
	sc.do("tryon.change", "", map[string]any{"item": start.Item, "settings": map[string]any{"brightness": 0.2}}).refused(t, "stale")
	r.uiOf().hooks.committing.Store(nil)
	back()
	if l := sc.tryLooks(u); l[0].layer.Params["brightness"] != nil {
		t.Fatalf("a late try-on change was made: %v", l[0].layer.Params)
	}
}

// tryLooks is the screen's try-on as it stands.
func (sc *screen) tryLooks(u *ui) []tryItem {
	return u.sessions.get(sc.session.Session).try.Load().load().items
}

// R3. A frame being drawn when the try-on is cleared never comes back
// as the screen's own once the house's frames have taken over.
func TestAClearedTryOnsLastFrameStaysGone(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.watchMine("mine")
	u := r.uiOf()
	entered, release := make(chan struct{}), make(chan struct{})
	var once atomic.Bool
	hook := func() {
		if once.CompareAndSwap(false, true) {
			close(entered)
			<-release
		}
	}
	r.uiOf().hooks.drawn.Store(&hook)
	defer r.uiOf().hooks.drawn.Store(nil)
	sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	<-entered
	s := u.sessions.get(sc.session.Session)
	sc.do("tryon.clear", "", nil).must(t)
	if u.tries.drawn() != 0 {
		t.Fatalf("%d drawn after clear", u.tries.drawn())
	}
	done := make(chan bool, 1)
	after := func(ok bool) { done <- ok }
	u.hooks.published.Store(&after)
	close(release)
	if <-done { // the held drawing finished
		t.Error("the cleared try-on's frame was published")
	}
	if fr, _ := u.feed.frames.Latest(tryStream(s)); fr != nil {
		t.Fatalf("frame %d of a cleared try-on was published after it was dropped", fr.Seq)
	}
}

// R4. The mine topic is built while the try-on changes, and while it is
// drawn: run under -race.
func TestMineIsBuiltWhileTheTryOnChanges(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{})
	id := r.push("porch", "#ff0000")
	sc := r.screen("")
	sc.watchMine("mine")
	u := r.uiOf()
	start := sc.do("tryon.start", "", map[string]any{"look": "warm-white"}).must(t)
	sc.do("tryon.add", "", map[string]any{"edit": id, "settings": map[string]any{"brightness": 0.5}}).must(t)
	s := u.sessions.get(sc.session.Session)
	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() {
		for {
			select {
			case <-stop:
				return
			default:
				_ = u.mine(s)
				d := newTryDraw(u, s, "")
				_ = d.frame()
			}
		}
	})
	for i := range 20 {
		sc.do("tryon.change", "", map[string]any{"item": start.Item, "lifetime": map[string]any{"for": []string{"10 min", "1 h"}[i%2]}}).must(t)
	}
	r.a.Stack.Remove(r.a.Stack.List()[0].ChangedBy, id)
	close(stop)
	wg.Wait()
}
