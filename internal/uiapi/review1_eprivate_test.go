// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/stack"
)

func TestReviewPrivateCommitAfterReloadPrune(t *testing.T) {
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	r := newRig(t, rigOptions{config: cfg, quiet: true, clock: clock.NewManual(time.Unix(1790000000, 0))})
	sc := r.screen("A")
	out := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "place": map[string]any{"targets": []string{"shed-west"}}}).must(t)
	u := r.uiOf()
	inside, free := make(chan struct{}), make(chan struct{})
	hook := func(name string) {
		if name == "tryon.change" {
			close(inside)
			<-free
		}
	}
	u.hooks.committing.Store(&hook)
	req := sc.req("")
	done := make(chan answer, 1)
	go func() {
		done <- r.send("tryon.change", req, map[string]any{"item": out.Item, "settings": map[string]any{"brightness": 0.4}})
	}()
	<-inside
	path := filepath.Join(cfg, "areas.yaml")
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	text := strings.Replace(string(b), "  - id: shed-west\n    include: [{ run: shed-eave, after: shed-sw, before: shed-nw }]\n", "", 1)
	if text == string(b) {
		t.Fatal("fixture was not changed")
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
	tr := sc.sess().try.Load()
	before := len(tr.load().items)
	close(free)
	ans := <-done
	ans.must(t)
	u.hooks.committing.Store(nil)
	st := u.view(tr, r.a.Stack.List())
	t.Logf("after reload pruning=%d, after private commit and next view=%d", before, len(st.items))
	if len(st.items) > 0 {
		l := st.items[0].layer
		t.Errorf("private command restored reload-pruned item; current engine check: %v", r.a.Current().Engine.Check(&l))
	}
}

func TestReviewMineUsesOnlyPrivateCaches(t *testing.T) {
	r := newRig(t, rigOptions{quiet: true})
	u := r.uiOf()
	s := u.sessions.create("desk", "A")
	tr := u.tryOnOf(s)
	l := stack.Layer{ID: "probe", Effect: "solid", Targets: []string{"porch", "shed-west"}, Params: map[string]any{"color": "#ff0000"}}
	l, err := u.layerFor(u.privEngine(), tr, l)
	if err != nil {
		t.Fatal(err)
	}
	tr.state.Store(&tryState{items: []tryItem{{key: "probe", layer: l}}})
	// No frame or hub workers run in this quiet rig; no concurrent cache access.
	size := func() int { return reflect.ValueOf(r.a.Current().Engine).Elem().FieldByName("places").Len() }
	before := size()
	got := u.tryOnTopic(s, tr, nil, func(*tryState) string { return "v" })
	after := size()
	t.Logf("house place-cache entries before=%d after=%d, private topic lights=%d", before, after, got.Looks[0].Place.Lights)
	if after != before {
		t.Error("private topic populated the house engine place cache")
	}
}

// reloadWithout removes area id from the rig's copied config and reloads.
func reloadWithout(t *testing.T, r *rig, cfg, id string) {
	t.Helper()
	path := filepath.Join(cfg, "areas.yaml")
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// The area's entry: its id's line and the lines indented under it.
	var keep []string
	skipping := false
	for _, ln := range strings.SplitAfter(string(b), "\n") {
		switch {
		case ln == "  - id: "+id+"\n":
			skipping = true
			continue
		case skipping && strings.HasPrefix(ln, "    "):
			continue
		}
		skipping = false
		keep = append(keep, ln)
	}
	text := strings.Join(keep, "")
	if text == string(b) {
		t.Fatalf("no area %s in the copied config", id)
	}
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := r.a.Reload(); err != nil {
		t.Fatal(err)
	}
}

// eprivRig is a quiet rig on a copied config, with a screen whose try-on
// has a look on shed-west (made invalid below) and, when two, one on the
// porch.
func eprivRig(t *testing.T, two bool) (r *rig, cfg string, sc *screen, west, porch string) {
	t.Helper()
	cfg = t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	r = newRig(t, rigOptions{config: cfg, quiet: true, clock: clock.NewManual(time.Unix(1790000000, 0))})
	sc = r.screen("A")
	west = sc.do("tryon.start", "", map[string]any{"pattern": "solid", "place": map[string]any{"targets": []string{"shed-west"}}}).must(t).Item
	if two {
		porch = sc.do("tryon.add", "", map[string]any{"pattern": "solid", "place": map[string]any{"targets": []string{"porch"}}}).must(t).Item
	}
	return
}

// allDrawable fails the test if any look of the screen's try-on, as a
// reader has it, can't be drawn on the config there is; it returns the
// looks' keys.
func allDrawable(t *testing.T, r *rig, sc *screen) []string {
	t.Helper()
	st := r.uiOf().view(sc.sess().try.Load(), r.a.Stack.List())
	var keys []string
	for _, it := range st.items {
		l := it.layer
		if err := r.a.Current().Engine.Check(&l); err != nil {
			t.Errorf("%s is back in the try-on, and can't be drawn: %v", it.key, err)
		}
		keys = append(keys, it.key)
	}
	return keys
}

// E-private review 1, M1, the second form: a change of a surviving look is
// held while a reload makes another look of the try-on invalid and prunes
// it; released, the change is kept and the invalid look stays out.
func TestReviewPrivateCommitKeepsAnEditAndNotAPrunedLook(t *testing.T) {
	r, cfg, sc, _, porch := eprivRig(t, true)
	release, done := heldAtCommit(t, sc, "tryon.change", map[string]any{"item": porch, "settings": map[string]any{"brightness": 0.4}})
	reloadWithout(t, r, cfg, "shed-west")
	release()
	(<-done).must(t)
	keys := allDrawable(t, r, sc)
	st := r.uiOf().view(sc.sess().try.Load(), r.a.Stack.List())
	if len(keys) != 1 || keys[0] != porch || st.items[0].layer.Params["brightness"] != 0.4 {
		t.Fatalf("the try-on: %v, %v", keys, st.items)
	}
}

// The reverse order: the command's store first (on the config before the
// reload), then the reload: its prune takes the now-invalid look out.
func TestReviewAStoreFirstIsPrunedByTheReloadAfter(t *testing.T) {
	r, cfg, sc, west, _ := eprivRig(t, false)
	sc.do("tryon.change", "", map[string]any{"item": west, "settings": map[string]any{"brightness": 0.4}}).must(t)
	reloadWithout(t, r, cfg, "shed-west")
	if keys := allDrawable(t, r, sc); len(keys) != 0 {
		t.Fatalf("the try-on after the reload: %v", keys)
	}
}

// The crossing: the reload's prune has read the try-on and is about to put
// its pruned value in place when the command's store lands; the prune's
// compare-and-swap fails, it reads again, and nothing invalid is left.
func TestReviewAPruneCrossedByAStoreReadsAgain(t *testing.T) {
	r, cfg, sc, west, porch := eprivRig(t, true)
	u := r.uiOf()
	release, done := heldAtCommit(t, sc, "tryon.change", map[string]any{"item": porch, "settings": map[string]any{"brightness": 0.4}})
	inside, free := make(chan struct{}), make(chan struct{})
	once := false
	hold := func() {
		if once {
			return
		}
		once = true
		close(inside)
		<-free
	}
	u.hooks.pruning.Store(&hold)
	reloaded := make(chan struct{})
	go func() { reloadWithout(t, r, cfg, "shed-west"); close(reloaded) }()
	<-inside
	u.hooks.pruning.Store(nil)
	release()
	(<-done).must(t)
	close(free)
	<-reloaded
	keys := allDrawable(t, r, sc)
	if len(keys) != 1 || keys[0] != porch {
		t.Fatalf("the try-on: %v (west was %s)", keys, west)
	}
}

// heldAtCommit starts command name from sc, held just before its commit
// (hooks.committing), after its build and staging, until release.
func heldAtCommit(t *testing.T, sc *screen, name string, fields map[string]any) (release func(), done <-chan answer) {
	t.Helper()
	u := sc.r.uiOf()
	inside, free := make(chan struct{}), make(chan struct{})
	hook := func(n string) {
		if n == name {
			close(inside)
			<-free
		}
	}
	u.hooks.committing.Store(&hook)
	req := sc.req("")
	out := make(chan answer, 1)
	go func() { out <- sc.r.send(name, req, fields) }()
	<-inside
	u.hooks.committing.Store(nil)
	return func() { close(free) }, out
}

// E-private review 1, S1, through the commands: a try-on of a look on two
// places made and changed, its mine topic built and a reload's prune run,
// leave the house's engine's caches (places that are sets, inline
// mappings, shows built from copies) as they were: all of it is private
// work, done in the private engine. (The quiet rig runs no frame or hub,
// so nothing else fills them meanwhile.)
func TestReviewPrivateWorkLeavesTheHouseEnginesCaches(t *testing.T) {
	r := newRig(t, rigOptions{quiet: true})
	sc := r.screen("A")
	sizes := func() [3]int {
		e := reflect.ValueOf(r.a.Current().Engine).Elem()
		return [3]int{e.FieldByName("places").Len(), e.FieldByName("inline").Len(), e.FieldByName("copies").Len()}
	}
	before := sizes()
	item := sc.do("tryon.start", "", map[string]any{"pattern": "solid", "place": map[string]any{"targets": []string{"porch", "shed-west"}, "except": []string{}}}).must(t).Item
	sc.do("tryon.change", "", map[string]any{"item": item, "settings": map[string]any{"brightness": 0.4}}).must(t)
	u := r.uiOf()
	u.tryOnTopic(sc.sess(), sc.sess().try.Load(), r.a.Stack.List(), func(*tryState) string { return "v" })
	u.pruneTryOns()
	if after := sizes(); after != before {
		t.Fatalf("the house engine's caches (places, inline, copies) went from %v to %v", before, after)
	}
}
