// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/storage"
)

// Two tests that close WP1 review 1's classes of finding, for every
// command this package added (the try-on's, dimmer.raise for a try-on,
// the library's, and undo of a library step):
//
//   - TestEveryNewCommandIsRefusedWhenLate: a command held up past its
//     deadline at any point where it can block is refused, and changes
//     nothing. Each change it makes is made in F5a's one transaction
//     (the house, the dimmers and a try-on, through App.Change and
//     House.Also) or, for the library, under the library's lock, with the
//     deadline checked at the moment of the write.
//   - TestEveryRefusalChangesNothing: a command refused for any of its
//     reasons leaves the session, its try-on and undo, the house, the
//     dimmers, the library's files and the history exactly as they were.

// opStore is a store that records the data folder's reads and writes, and
// can hold up a read or a write.
type opStore struct {
	storage.Store
	mu  sync.Mutex
	ops []string // "r:<file>" or "w:<file>"
	// onRead, when set, is called on the nth read of file (counting from
	// when it was set); hold blocks a write of file until released.
	file   string
	n      int
	onRead func()
	hold   string
	held   chan struct{}
	freed  chan struct{}
	// onStage, when set for a file, is called as its staged write starts;
	// failStage fails it with nothing written.
	onStage   map[string]func()
	failStage map[string]bool
	onCommit  map[string]func()
}

// Stage records a staged write ("s:<file>", then "c:<file>" at its
// commit), as the folder on disk makes one.
func (s *opStore) Stage(name string, data []byte) (storage.Staged, error) {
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
	st, err := storage.Stage(s.Store, name, data)
	if err != nil {
		return nil, err
	}
	return &opStaged{Staged: st, s: s, name: name}, nil
}

type opStaged struct {
	storage.Staged
	s    *opStore
	name string
}

func (o *opStaged) Commit(guard func() error) error {
	o.s.mu.Lock()
	o.s.ops = append(o.s.ops, "c:"+o.name)
	fire := o.s.onCommit[o.name]
	delete(o.s.onCommit, o.name)
	o.s.mu.Unlock()
	if fire != nil {
		fire()
	}
	return o.Staged.Commit(guard)
}

// commitHook sets what happens as file's staged write is about to be put
// in place.
func (s *opStore) commitHook(file string, fn func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.onCommit == nil {
		s.onCommit = map[string]func(){}
	}
	s.onCommit[file] = fn
}

// stageHook sets what happens as file's staged write starts.
func (s *opStore) stageHook(file string, fn func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.onStage == nil {
		s.onStage = map[string]func(){}
	}
	s.onStage[file] = fn
}

// failStaging makes file's next staged write fail.
func (s *opStore) failStaging(file string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.failStage == nil {
		s.failStage = map[string]bool{}
	}
	s.failStage[file] = true
}

func (s *opStore) Read(name string) ([]byte, error) {
	s.mu.Lock()
	s.ops = append(s.ops, "r:"+name)
	var fire func()
	if s.onRead != nil && name == s.file {
		if s.n--; s.n == 0 {
			fire, s.onRead = s.onRead, nil
		}
	}
	s.mu.Unlock()
	if fire != nil {
		fire()
	}
	return s.Store.Read(name)
}

func (s *opStore) Write(name string, data []byte) error {
	s.mu.Lock()
	s.ops = append(s.ops, "w:"+name)
	block := name == s.hold
	held, freed := s.held, s.freed
	s.mu.Unlock()
	if block {
		close(held)
		<-freed
	}
	return s.Store.Write(name, data)
}

// world is a screen with a try-on of two looks (a new one, t1, and a
// change to a look on the house), the porch's dimmer at 0%, a config
// look changed here (warm-white) and a saved one (glitter-copy), whose
// duplicate is this screen's newest step.
type world struct {
	t     *testing.T
	r     *rig
	sc    *screen
	u     *ui
	store *opStore
	look  string // the look on the house
}

func newWorld(t *testing.T) *world {
	t.Helper()
	w := &world{t: t}
	w.r = newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)),
		store: func(s storage.Store) storage.Store { w.store = &opStore{Store: s}; return w.store }})
	w.look = w.r.push("porch", "#ff0000")
	w.sc = w.r.screen("")
	w.u = w.r.uiOf()
	w.sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 0}).must(t)
	w.sc.do("tryon.start", "", map[string]any{"look": "warm-white", "place": map[string]any{"targets": []string{"porch"}, "except": []string{}}}).must(t)
	w.sc.do("tryon.add", "", map[string]any{"edit": w.look, "settings": map[string]any{"brightness": 0.5}}).must(t)
	w.sc.do("looks.rename", "", map[string]any{"look": "warm-white", "name": "Warm"}).must(t)
	w.sc.do("looks.duplicate", "", map[string]any{"look": "glitter"}).must(t)
	return w
}

// snapshot is everything a command could change, as text.
func (w *world) snapshot() string {
	w.t.Helper()
	s := w.u.sessions.get(w.sc.session.Session)
	var b strings.Builder
	enc := func(what string, v any) {
		raw, err := json.Marshal(v)
		if err != nil {
			w.t.Fatal(err)
		}
		fmt.Fprintf(&b, "%s: %s\n", what, raw)
	}
	for _, l := range w.r.a.Stack.List() {
		enc("look", []any{l.ID, l.Owner, l.Target, l.Targets, l.Except, l.Effect, l.Preset, l.Params, l.Lifetime, l.Seed})
	}
	enc("stack version", w.r.a.Stack.Version())
	enc("dimmers", w.r.a.Brightness())
	if t := s.try.Load(); t != nil {
		st := t.load()
		enc("next", st.next)
		for _, it := range st.items {
			l := it.layer
			enc("try", []any{it.key, it.edit, it.set, it.life, it.gone, it.base, l.Targets, l.Except, l.Target, l.Effect, l.Preset, l.Params,
				l.Seed, l.Revision, l.Created})
		}
	}
	w.u.commands.Lock()
	for _, st := range s.steps {
		enc("step", []any{st.group, st.kind, w.u.stepText(st)})
	}
	enc("applied", s.applied)
	for _, st := range s.steps {
		for _, it := range st.items {
			enc("item", []any{it.key(), it.putOn, it.off != nil, it.after != nil, len(it.fields)})
		}
	}
	w.u.sessions.mu.Lock()
	enc("remembered", []any{len(s.records), s.lowWater})
	w.u.sessions.mu.Unlock()
	w.u.commands.Unlock()
	if v := s.undo.Load(); v != nil && v.text != nil {
		enc("undo", *v.text)
	}
	for _, f := range []string{config.SavedPresetsFileName, libraryFile} {
		raw, _ := w.store.Store.Read(f)
		enc(f, string(raw))
	}
	for _, e := range w.r.a.Journal.Entries() {
		if e.By.Kind != journal.KindSystem {
			enc("entry", []any{e.What, e.IDs, e.Text})
		}
	}
	enc("saved", w.r.a.Current().Config.Presets)
	return b.String()
}

// same fails the test unless the world is as before.
func (w *world) same(what, before string) {
	w.t.Helper()
	if after := w.snapshot(); after != before {
		w.t.Fatalf("%s changed something:\nbefore:\n%s\nafter:\n%s", what, before, after)
	}
}

// newCommand is one command this package added, with fields that make it
// succeed in a new world.
type newCommand struct {
	name    string
	fields  map[string]any
	library bool // writes the library: blocks on its lock and its file
	// first is set when library.json is written before the saved file (a
	// hash kept for a config look first changed here): late there, the
	// command is refused. A command whose hash is unchanged writes no
	// library.json, and one that forgets a hash writes it after the saved
	// file, once the change is made (app.Companion).
	first bool
}

var newCommands = []newCommand{
	{name: "tryon.start", fields: map[string]any{"look": "glitter"}},
	{name: "tryon.add", fields: map[string]any{"look": "glitter"}},
	{name: "tryon.change", fields: map[string]any{"item": "t1", "settings": map[string]any{"brightness": 0.3}}},
	{name: "tryon.drop", fields: map[string]any{"item": "t1"}},
	{name: "tryon.clear"},
	{name: "tryon.put_on"},
	{name: "dimmer.raise", fields: map[string]any{"tryon": true}},
	{name: "looks.save", fields: map[string]any{"item": "t1", "name": "Kept look"}, library: true},
	{name: "looks.rename", fields: map[string]any{"look": "glitter", "name": "Sparkles"}, library: true, first: true},
	{name: "looks.duplicate", fields: map[string]any{"look": "glitter"}, library: true},
	{name: "looks.delete", fields: map[string]any{"look": "glitter-copy"}, library: true},
	{name: "looks.favorite", fields: map[string]any{"look": "glitter", "favorite": true}, library: true},
	{name: "looks.restore", fields: map[string]any{"look": "warm-white"}, library: true},
	{name: "undo", library: true}, // the world's newest step is a duplicate
}

func TestEveryNewCommandIsRefusedWhenLate(t *testing.T) {
	t.Parallel()
	for _, c := range newCommands {
		points := []string{"admitted", "the house's locks", "committing"}
		if c.library {
			points = []string{"admitted", "the library's lock", "staging the saved file", "putting the saved file in place"}
			if c.first {
				points = append(points, "staging "+libraryFile)
			}
		}
		for _, point := range points {
			t.Run(c.name+" at "+point, func(t *testing.T) {
				w := newWorld(t)
				late := func() { w.u.clock.skew.Add(commandMaxAge.Milliseconds() + 100) }
				before := w.snapshot()
				// The request is stamped before the hold, as a press is.
				w.sc.seq++
				req := w.sc.req("")
				if c.name == "undo" && point == "the library's lock" {
					// What holds the gate reloads, and a reload marks every
					// item on a look (the build's decision 18): confirmed,
					// the undo goes on to its deadline.
					req.Confirm = true
				}
				var a answer
				fields := w.sc.withTryFor(c.name, c.fields)
				send := func() { a = w.r.send(c.name, req, fields) }
				switch point {
				case "admitted", "committing":
					hook := func(string) { late() }
					if point == "admitted" {
						w.u.hooks.admitted.Store(&hook)
						defer w.u.hooks.admitted.Store(nil)
					} else {
						w.u.hooks.committing.Store(&hook)
						defer w.u.hooks.committing.Store(nil)
					}
					send()
				case "the house's locks":
					tx := w.r.a.Stack.Begin()
					waits := contended(func(fn func()) { w.r.a.Stack.Contended.Store(&fn) })
					done := make(chan struct{})
					go func() { send(); close(done) }()
					<-waits // it waits for the lock
					w.r.a.Stack.Contended.Store(nil)
					late()
					tx.Abort()
					<-done
				case "the library's lock":
					w.store.mu.Lock()
					w.store.hold, w.store.held, w.store.freed = "held.yaml", make(chan struct{}), make(chan struct{})
					held, freed := w.store.held, w.store.freed
					w.store.mu.Unlock()
					wrote := make(chan struct{})
					go func() { _, _ = w.r.a.WriteDataConfig("held.yaml", []byte("x\n")); close(wrote) }()
					<-held // the library's lock is held
					waits := contended(func(fn func()) { w.r.a.OnContended(func(lock string) { onlyIf(lock == "library", fn) }) })
					done := make(chan struct{})
					go func() { send(); close(done) }()
					<-waits // it waits for the lock
					w.r.a.OnContended(nil)
					late()
					close(freed)
					<-done
					<-wrote
				case "staging the saved file":
					w.store.stageHook(config.SavedPresetsFileName, late)
					send()
				case "staging " + libraryFile:
					w.store.stageHook(libraryFile, late)
					send()
				case "putting the saved file in place":
					w.store.commitHook(config.SavedPresetsFileName, late)
					send()
				}
				w.u.clock.skew.Store(0)
				a.refused(t, "stale")
				w.same(c.name+" held at "+point, before)
			})
		}
	}
}

// refusalCase is a command run into one of its refusals; prep, if set, makes
// the world ready for it first.
type refusalCase struct {
	name   string
	fields map[string]any
	code   string
	prep   func(*world)
}

// refusals are every refusal of the new commands this test file knows.
func refusals() []refusalCase {
	long := strings.Repeat("x", maxLookName+1)
	place := func(targets ...string) map[string]any {
		return map[string]any{"targets": append([]string{}, targets...), "except": []string{}}
	}
	return []refusalCase{
		{"tryon.start", map[string]any{}, "bad_request", nil},
		{"tryon.start", map[string]any{"look": "glitter", "pattern": "solid"}, "bad_request", nil},
		{"tryon.start", map[string]any{"look": "nope"}, "not_found", nil},
		{"tryon.start", map[string]any{"pattern": "nope"}, "not_found", nil},
		{"tryon.start", map[string]any{"edit": "nope"}, "not_found", nil},
		{"tryon.start", map[string]any{"look": "glitter", "place": place()}, "bad_request", nil},
		{"tryon.start", map[string]any{"look": "glitter", "place": place("nowhere")}, "not_found", nil},
		{"tryon.start", map[string]any{"pattern": "solid", "settings": map[string]any{"color": "not-a-color"}}, "bad_request", nil},
		{"tryon.start", map[string]any{"look": "glitter", "lifetime": map[string]any{"for": "soon"}}, "bad_request", nil},
		{"tryon.start", map[string]any{"look": "glitter", "lifetime": map[string]any{"for": "1 h", "until": time.Now().Add(time.Hour)}}, "bad_request", nil},
		{"tryon.add", map[string]any{"look": "nope"}, "not_found", nil},
		{"tryon.add", map[string]any{"edit": "LOOK"}, "already", nil},
		{"tryon.add", map[string]any{"look": "glitter"}, "too_many", func(w *world) {
			for range maxTryLooks - 2 {
				w.sc.do("tryon.add", "", map[string]any{"look": "glitter"}).must(w.t)
			}
		}},
		{"tryon.change", map[string]any{"item": "nope", "settings": map[string]any{"brightness": 0.2}}, "not_found", nil},
		{"tryon.change", map[string]any{"item": "t1"}, "bad_request", nil},
		{"tryon.change", map[string]any{"item": "eLOOK", "look": "glitter"}, "bad_request", nil},
		{"tryon.change", map[string]any{"item": "t1", "look": "glitter", "pattern": "solid"}, "bad_request", nil},
		{"tryon.change", map[string]any{"item": "t1", "look": "nope"}, "not_found", nil},
		{"tryon.change", map[string]any{"item": "t1", "settings": map[string]any{"color": "not-a-color"}}, "bad_request", nil},
		{"tryon.change", map[string]any{"item": "t1", "place": place("porch"), "add": "shed"}, "bad_request", nil},
		{"tryon.change", map[string]any{"item": "t1", "place": place("nowhere")}, "not_found", nil},
		{"tryon.change", map[string]any{"item": "t1", "lifetime": map[string]any{"for": "soon"}}, "bad_request", nil},
		{"tryon.drop", map[string]any{"item": "nope"}, "not_found", nil},
		// tryon.clear of an empty try-on is not refused: it records its mark, so a first change still on its way makes
		// nothing (decision 28; decision28_test.go).
		{"tryon.change", map[string]any{"edit": "nope", "settings": map[string]any{"brightness": 0.2}}, "not_found", nil},
		{"tryon.change", map[string]any{"item": "t1", "edit": "LOOK", "settings": map[string]any{"brightness": 0.2}}, "bad_request", nil},
		{"tryon.change", map[string]any{"settings": map[string]any{"brightness": 0.2}}, "bad_request", nil},
		{"tryon.change", map[string]any{"edit": "LOOK", "look": "glitter"}, "bad_request", nil},
		{"tryon.change", map[string]any{"edit": "LOOK", "settings": map[string]any{"brightness": 0.2}}, "too_many", func(w *world) {
			w.sc.do("tryon.drop", "", map[string]any{"item": "e" + w.look}).must(w.t)
			for range maxTryLooks - 1 {
				w.sc.do("tryon.add", "", map[string]any{"look": "glitter"}).must(w.t)
			}
		}},
		{"tryon.drop", map[string]any{"item": "t1"}, "no_tryon", func(w *world) { w.sc.do("tryon.clear", "", nil).must(w.t) }},
		{"tryon.change", map[string]any{"item": "t1", "settings": map[string]any{"brightness": 0.2}}, "no_tryon", func(w *world) { w.sc.do("tryon.clear", "", nil).must(w.t) }},
		{"tryon.put_on", nil, "no_tryon", func(w *world) { w.sc.do("tryon.clear", "", nil).must(w.t) }},
		{"tryon.put_on", nil, "gone", func(w *world) {
			w.r.do("DELETE", w.r.url+"/api/v1/layers/"+w.look, nil, nil)
			w.sc.mineAt(0, "gone", func(m *Mine) bool { return m.TryOn != nil && m.TryOn.Looks[1].Gone })
		}},
		{"dimmer.raise", map[string]any{"tryon": true}, "no_tryon", func(w *world) { w.sc.do("tryon.clear", "", nil).must(w.t) }},
		{"dimmer.raise", map[string]any{"tryon": true}, "nothing_to_raise", func(w *world) {
			w.sc.do("dimmer.set", "", map[string]any{"zone": "porch", "level": 1}).must(w.t)
		}},
		{"looks.save", map[string]any{}, "bad_request", nil},
		{"looks.save", map[string]any{"item": "t1", "look": "LOOK", "name": "Two"}, "bad_request", nil},
		{"looks.save", map[string]any{"item": "nope", "name": "Kept"}, "not_found", nil},
		{"looks.save", map[string]any{"look": "nope", "name": "Kept"}, "not_found", nil},
		{"looks.save", map[string]any{"item": "t1"}, "bad_request", nil},
		{"looks.save", map[string]any{"item": "t1", "name": long}, "bad_request", nil},
		{"looks.save", map[string]any{"item": "t1", "replace": "nope"}, "not_found", nil},
		{"looks.save", map[string]any{"item": "t1", "name": "Kept"}, "no_tryon", func(w *world) { w.sc.do("tryon.clear", "", nil).must(w.t) }},
		{"looks.rename", map[string]any{"look": "glitter", "name": " "}, "bad_request", nil},
		{"looks.rename", map[string]any{"look": "glitter", "name": long}, "bad_request", nil},
		{"looks.rename", map[string]any{"look": "nope", "name": "Sparkles"}, "not_found", nil},
		{"looks.duplicate", map[string]any{"look": "nope"}, "not_found", nil},
		{"looks.duplicate", map[string]any{"look": "glitter", "name": long}, "bad_request", nil},
		{"looks.delete", map[string]any{"look": "glitter"}, "config_look", nil},
		{"looks.delete", map[string]any{"look": "warm-white"}, "config_look", nil},
		{"looks.delete", map[string]any{"look": "nope"}, "not_found", nil},
		{"looks.favorite", map[string]any{"look": "nope", "favorite": true}, "not_found", nil},
		{"looks.restore", map[string]any{"look": "glitter"}, "not_changed", nil},
		{"looks.restore", map[string]any{"look": "nope"}, "not_found", nil},
		{"undo", nil, "needs_confirm", func(w *world) {
			w.r.screen("Other").do("looks.rename", "", map[string]any{"look": "glitter-copy", "name": "Theirs"}).must(w.t)
		}},
		// Kinds the first list missed (review 2, N2).
		{"tryon.start", map[string]any{"look": "glitter", "place": map[string]any{"targets": []string{"porch", "shed-north"}, "except": []string{"shed"}}}, "lights_nothing", nil},
		{"tryon.change", map[string]any{"item": "t1", "pattern": "nope"}, "not_found", nil},
		{"tryon.put_on", nil, "bad_request", func(w *world) {
			// The third look ends before it can go on: Put on fails partway,
			// after the first two were staged.
			w.sc.do("tryon.add", "", map[string]any{"look": "glitter", "lifetime": map[string]any{"until": pastUntil}}).must(w.t)
		}},
		{"looks.save", map[string]any{"item": "t1", "name": "Kept"}, "bad_request", func(w *world) { w.store.failStaging(config.SavedPresetsFileName) }},
		{"looks.rename", map[string]any{"look": "glitter", "name": "Sparkles"}, "bad_request", func(w *world) { w.store.failStaging(libraryFile) }},
		{"looks.favorite", map[string]any{"look": "glitter", "favorite": true}, "bad_request", func(w *world) { w.store.failStaging(config.SavedPresetsFileName) }},
		{"undo", nil, "cannot_undo", func(w *world) { w.store.failStaging(config.SavedPresetsFileName) }},
	}
}

func TestEveryRefusalChangesNothing(t *testing.T) {
	t.Parallel()
	refusals := refusals()
	// Every new command has a refusal here, but tryon.clear: it refuses nothing of its own since decision 28 (an
	// empty try-on is cleared, recording its mark); admission's refusals (stale, no session) are every command's.
	for _, c := range newCommands {
		if c.name == "tryon.clear" {
			continue
		}
		if !slices.ContainsFunc(refusals, func(r refusalCase) bool { return r.name == c.name }) {
			t.Errorf("no refusal of %s is tested", c.name)
		}
	}
	for _, rf := range refusals {
		t.Run(rf.name+" "+rf.code, func(t *testing.T) {
			w := newWorld(t)
			fields := map[string]any{}
			for k, v := range rf.fields {
				if s, ok := v.(string); ok {
					v = strings.ReplaceAll(s, "LOOK", w.look)
				}
				fields[k] = v
			}
			if rf.prep != nil {
				rf.prep(w)
			}
			before := w.snapshot()
			w.sc.do(rf.name, "", w.sc.withTryFor(rf.name, fields)).refused(t, rf.code)
			w.same(rf.name+" refused as "+rf.code, before)
		})
	}
}

// houseText is what the house shows: each look on it, top first, as the
// engine draws it (its pattern and every setting, expanded), where, and
// whose.
func houseText(t *testing.T, r *rig) string {
	t.Helper()
	var b strings.Builder
	eng := r.a.Current().Engine
	for _, l := range r.a.Stack.List() {
		effect, params, err := eng.Expand(&l)
		raw, _ := json.Marshal([]any{l.ID, l.Name, l.Owner, l.Areas(), l.Except, l.Lifetime, effect, params, err == nil})
		fmt.Fprintf(&b, "%s\n", raw)
	}
	return b.String()
}

// afterwards runs, in w, the events that follow a command in real use,
// and says what each left:
//
//  1. another screen changes the library (a reload);
//  2. this screen reconnects: what its own topic says;
//  3. this screen puts its try-on on, if it has one;
//  4. Glowstack restarts on the same data folder.
//
// Each says what the house shows and what the library holds; another
// screen's own topic must never hold a try-on.
func afterwards(t *testing.T, w *world) string {
	t.Helper()
	var b strings.Builder
	say := func(what string, v any) {
		raw, _ := json.Marshal(v)
		fmt.Fprintf(&b, "%s: %s\n", what, raw)
	}
	other := w.r.screen("Other hand")
	other.do("looks.favorite", "", map[string]any{"look": "glitter", "favorite": true}).must(t)
	say("1 house", houseText(t, w.r))
	say("1 library", w.r.a.Current().Config.Presets)

	// A reconnect: the old socket goes first, as a phone that lost its
	// link does, so the same session is taken up again, try-on and all.
	s := w.u.sessions.get(w.sc.session.Session)
	trying := s.try.Load().has()
	w.sc.c.cancel()
	w.sc.c.ws.CloseNow()
	w.sc.c.until(5*time.Second, "the old socket gone", func() bool { return w.u.sessions.current(s) == nil })
	c := w.r.dial(w.sc.session.Session)
	first := c.first()
	if first.Session != w.sc.session.Session {
		t.Fatalf("the reconnect got session %q, not its own", first.Session)
	}
	m := first.Topics.Mine
	if m == nil {
		t.Fatal("no mine on a reconnect")
	}
	if (m.TryOn != nil) != trying {
		t.Fatalf("the reconnect's own topic has a try-on: %v; the session has one: %v", m.TryOn != nil, trying)
	}
	say("2 trying at all", trying)
	if m.TryOn != nil {
		for _, l := range m.TryOn.Looks {
			say("2 trying", []any{l.Item, l.Edit, l.Name, l.Look, l.Pattern, l.Place.Name, l.Settings, l.Lifetime, l.Gone})
		}
	}
	say("2 undo", m.Undo)
	w.sc.c, w.sc.epoch = c, first.Epoch

	if trying {
		putOns.Add(1)
		a := w.sc.do("tryon.put_on", "", w.sc.withTry(nil))
		say("3 put on", []any{a.status, a.err.Code})
		say("3 house", houseText(t, w.r))
	}

	other.c.mu.Lock()
	for _, st := range other.c.states {
		if om := st.msg.Topics.Mine; om != nil && om.TryOn != nil {
			t.Errorf("another screen was sent a try-on: %+v", om.TryOn)
		}
	}
	other.c.mu.Unlock()

	w.r.stop()
	again := newRig(t, rigOptions{data: w.r.data})
	say("4 house", houseText(t, again))
	say("4 library", again.a.Current().Config.Presets)
	say("4 favorites", again.a.Current().Config.PresetPins)
	return b.String()
}

// A refusal leaves nothing behind that a later event could act on: no
// try-on staged, no save pending, nothing published late. Each refusal is
// run in one world, and not in a twin; both then go through the same
// events (afterwards), and must end the same: the lights, the library,
// this screen's own topic and every other screen never see the refused
// work.
//
// Only a refusal that comes once the world is in a state for it (its
// prep: a store that fails staging, a try-on cleared, a look gone, a
// step another screen touched, a try-on full) can come after the command
// began to change something. The others are refused while their request
// is checked, before any change, and TestEveryRefusalChangesNothing holds
// each of them to the whole world as it was.
func TestARefusalLeavesNothingBehind(t *testing.T) {
	t.Parallel()
	var behind []refusalCase
	for _, rf := range refusals() {
		if rf.prep != nil {
			behind = append(behind, rf)
		}
	}
	putOns.Store(0)
	defer func() {
		// Every world starts with a try-on; only the refusals whose prep
		// clears it, or whose Put on is refused, have nothing to put on.
		t.Logf("Put on ran in %d of %d worlds", putOns.Load(), 2*len(behind))
		if n := putOns.Load(); n < int64(len(behind)) {
			t.Errorf("Put on ran %d times for %d refusals' worlds (twice each)", n, len(behind))
		}
	}()
	for _, rf := range behind {
		t.Run(rf.name+" "+rf.code, func(t *testing.T) {
			run := func(refuse bool) string {
				w := newWorld(t)
				if rf.prep != nil {
					rf.prep(w)
				}
				if refuse {
					fields := map[string]any{}
					for k, v := range rf.fields {
						if s, ok := v.(string); ok {
							v = strings.ReplaceAll(s, "LOOK", w.look)
						}
						fields[k] = v
					}
					w.sc.do(rf.name, "", w.sc.withTryFor(rf.name, fields)).refused(t, rf.code)
				}
				// A fault armed for the refusal is spent either way.
				w.store.mu.Lock()
				w.store.failStage, w.store.onStage = nil, nil
				w.store.mu.Unlock()
				return afterwards(t, w)
			}
			refused, never := run(true), run(false)
			if refused != never {
				t.Fatalf("after the refusal:\n%s\nwithout it:\n%s", refused, never)
			}
		})
	}
}

// pastUntil is a time already past, the same in a world and its twin.
var pastUntil = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)

// putOns counts the Puts on afterwards ran.
var putOns atomic.Int64
