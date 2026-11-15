// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/config"
)

// The whole-session audit (review 6, R9). It reads every field of the
// Manager by reflection and says, for each, how it is checked around a
// call that must change nothing (a refusal, a late call, a no-op):
//
//   - value: the field and everything reachable from it, by value (a
//     pointer is followed, a map is read in key order; no address and no
//     String method is used), must be exactly as it was.
//   - view: the config generation the session holds is compared by value;
//     its handles (Config, Layout, Mappings, Palettes, Engine) are the
//     app's, immutable or the app's own machinery, and are checked for
//     coherence instead: unless a reload is marked, all five are the
//     app's current ones.
//   - cache: derived from the view and filled lazily by reads, so not
//     compared by value; checked for freshness instead: whatever it holds
//     is what would be worked out from the view now (the walk, the places
//     along each strip it holds, and the config's own figures, by value
//     against a fresh load, nil only when that load fails).
//   - excluded: not session state: the app handle, the clock function and
//     its timers,
//     the locks, the listeners, the run loop's flag, and the per-call
//     bookkeeping each call resets (checked, wrote, keep).
//
// TestEveryFieldIsClassified fails when a field is added unclassified.
var fieldPolicy = map[string]string{
	"lighting": "value", "target": "value", "plan": "value", "side": "value", "layers": "value", "seq": "value",
	"message": "value", "previous": "value", "checks": "value", "touched": "value", "wide": "value",
	"origin": "value", "back": "value", "pass": "value", "photo": "value", "flash": "value", "walk": "value",
	"steps": "value", "stepN": "value", "lit": "value", "stopped": "value", "done": "value", "doneN": "value", "reloaded": "value",
	"view":  "view",
	"cache": "cache",
	"app":   "excluded", "now": "excluded", "calls": "excluded", "writing": "excluded", "revoked": "excluded", "walkEnded": "excluded", "callLit": "excluded", "afterStop": "excluded", "litGen": "value", "rev": "value", "pressed": "excluded", "timers": "excluded", "mu": "excluded", "lmu": "excluded", "listeners": "excluded", "writes": "excluded",
	"running": "excluded", "checked": "excluded", "wrote": "excluded", "keep": "excluded",
}

func TestEveryFieldIsClassified(t *testing.T) {
	t.Parallel()
	typ := reflect.TypeFor[Manager]()
	for i := range typ.NumField() {
		if _, ok := fieldPolicy[typ.Field(i).Name]; !ok {
			t.Errorf("Manager.%s is not classified in fieldPolicy", typ.Field(i).Name)
		}
	}
	for name := range fieldPolicy {
		if _, ok := typ.FieldByName(name); !ok {
			t.Errorf("fieldPolicy names %s, which Manager doesn't have", name)
		}
	}
}

// deep writes v by value: every field, unexported included, pointers
// followed (a pointer seen before on the way down is a cycle), maps in key
// order, interfaces by their dynamic value; functions and channels as
// their kind only.
func deep(b *strings.Builder, v reflect.Value, path map[uintptr]bool) {
	switch v.Kind() {
	case reflect.Invalid:
		b.WriteString("<nil>")
	case reflect.Pointer:
		if v.IsNil() {
			b.WriteString("nil")
			return
		}
		p := v.Pointer()
		if path[p] {
			b.WriteString("<cycle>")
			return
		}
		path[p] = true
		b.WriteString("&")
		deep(b, v.Elem(), path)
		delete(path, p)
	case reflect.Interface:
		if v.IsNil() {
			b.WriteString("nil")
			return
		}
		fmt.Fprintf(b, "(%s)", v.Elem().Type())
		deep(b, v.Elem(), path)
	case reflect.Struct:
		b.WriteString(v.Type().String() + "{")
		for i := range v.NumField() {
			fmt.Fprintf(b, "%s:", v.Type().Field(i).Name)
			deep(b, v.Field(i), path)
			b.WriteString(" ")
		}
		b.WriteString("}")
	case reflect.Slice:
		if v.IsNil() {
			b.WriteString("nil")
			return
		}
		fallthrough
	case reflect.Array:
		b.WriteString("[")
		for i := range v.Len() {
			deep(b, v.Index(i), path)
			b.WriteString(",")
		}
		b.WriteString("]")
	case reflect.Map:
		if v.IsNil() {
			b.WriteString("nil")
			return
		}
		type kv struct{ k, v string }
		var out []kv
		for it := v.MapRange(); it.Next(); {
			var kb, vb strings.Builder
			deep(&kb, it.Key(), path)
			deep(&vb, it.Value(), path)
			out = append(out, kv{kb.String(), vb.String()})
		}
		slices.SortFunc(out, func(a, b kv) int { return strings.Compare(a.k, b.k) })
		b.WriteString("map[")
		for _, e := range out {
			b.WriteString(e.k + ":" + e.v + ",")
		}
		b.WriteString("]")
	case reflect.Func, reflect.Chan, reflect.UnsafePointer:
		b.WriteString(v.Kind().String())
	case reflect.Bool:
		fmt.Fprint(b, v.Bool())
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		fmt.Fprint(b, v.Int())
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		fmt.Fprint(b, v.Uint())
	case reflect.Float32, reflect.Float64:
		fmt.Fprint(b, v.Float())
	case reflect.String:
		fmt.Fprintf(b, "%q", v.String())
	default:
		b.WriteString("?" + v.Kind().String())
	}
}

// whole is the session by value, as fieldPolicy says, captured at once as
// a string, read with the session's lock held and without catching up
// with anything (no refresh, no state read).
func (f *fixture) whole() string {
	m := f.m
	m.mu.Lock()
	defer m.mu.Unlock()
	v := reflect.ValueOf(m).Elem()
	var b strings.Builder
	for i := range v.NumField() {
		name := v.Type().Field(i).Name
		switch fieldPolicy[name] {
		case "value":
			b.WriteString(name + "=")
			deep(&b, v.Field(i), map[uintptr]bool{})
			b.WriteString("\n")
		case "view":
			fmt.Fprintf(&b, "view.Gen=%d\n", m.view.Gen)
		}
	}
	return b.String()
}

// audit checks what is not compared by value: the view's coherence and
// the cache's freshness. It returns what is wrong.
func (f *fixture) audit() []string {
	m := f.m
	m.mu.Lock()
	defer m.mu.Unlock()
	var bad []string
	cur := f.app.Current()
	if !m.reloaded.Load() {
		if m.view.Gen != cur.Gen {
			bad = append(bad, fmt.Sprintf("the session holds generation %d, the app %d, with no reload marked", m.view.Gen, cur.Gen))
		} else if m.view.Config != cur.Config || m.view.Layout != cur.Layout || m.view.Engine != cur.Engine ||
			m.view.Mappings != cur.Mappings || m.view.Palettes != cur.Palettes {
			bad = append(bad, "the session's view is not the app's at the same generation")
		}
		if m.target != nil && m.plan != nil {
			if p, err := resolve(m.view.Layout, m.view.Config, *m.target); err == nil && len(p.cursors) == len(m.plan.cursors) {
				for i := range p.cursors {
					if m.target.Kind == KindDead {
						break // a dead range's cursors are its own ends, not the layout's
					}
					if p.cursors[i].Estimate != m.plan.cursors[i].Estimate || p.cursors[i].Controller != m.plan.cursors[i].Controller {
						bad = append(bad, fmt.Sprintf("cursor %d was resolved against another layout", i))
					}
				}
			} else if err != nil {
				bad = append(bad, "the target no longer resolves: "+err.Error())
			}
		}
	}
	if m.cache.ready && !m.reloaded.Load() {
		var have, want strings.Builder
		deep(&have, reflect.ValueOf(m.cache.walk), map[uintptr]bool{})
		deep(&want, reflect.ValueOf(tour(m.walkPoints())), map[uintptr]bool{})
		if have.String() != want.String() {
			bad = append(bad, "the cached walk is stale")
		}
	}
	for run, areas := range m.cache.areas {
		r, err := findRun(m.view.Layout, run)
		if err != nil {
			bad = append(bad, "areas cached for a run the view doesn't have: "+run)
			continue
		}
		delete(m.cache.areas, run)
		fresh := m.runAreas(r)
		m.cache.areas[run] = areas
		if !reflect.DeepEqual(fresh, areas) {
			bad = append(bad, "the cached places along "+run+" are stale")
		}
	}
	if m.cache.tried {
		// The config's own figures, loaded once: what a fresh load of the
		// view's config folder gives, by value; nil only when that load
		// fails.
		fresh, err := config.Load(m.view.Config.Dir, "")
		switch {
		case err != nil && m.cache.base != nil:
			bad = append(bad, "the config's figures are cached though they can't be loaded")
		case err == nil && m.cache.base == nil:
			bad = append(bad, "the config's figures loaded, but the cache lost them")
		case err == nil:
			var have, want strings.Builder
			deep(&have, reflect.ValueOf(m.cache.base), map[uintptr]bool{})
			deep(&want, reflect.ValueOf(fresh), map[uintptr]bool{})
			if have.String() != want.String() {
				bad = append(bad, "the cached config's figures are stale")
			}
		}
	}
	return bad
}

// The audit sees what the earlier dump didn't (review 6's blind spots):
// each field of a saved step and of an open pass, changed alone, changes
// the whole session; a stale cache, or a view that is not the app's, is
// found by the audit.
func TestTheAuditSeesEveryRetainedField(t *testing.T) {
	t.Parallel()
	setup := func() *fixture {
		f := newFixture(t, exampleDir+"/data", nil)
		f.m.SetClock(f.clock)
		op := f.m.As(screenA)
		f.ok(op.Start(&eaveMid))
		f.ok(op.Confirm(ConfirmOptions{})) // a saved step
		f.ok(op.Pass("shed-eave"))
		f.ok(op.Confirm(ConfirmOptions{})) // a pass, one held
		f.m.State()                        // fill the cache
		return f
	}
	probes := map[string]func(m *Manager){
		"pass.origin":              func(m *Manager) { m.pass.origin += "x" },
		"pass.before":              func(m *Manager) { m.pass.before = &Target{Kind: KindAnchor, Run: "x"} },
		"pass.before's run":        func(m *Manager) { t := *m.pass.before; t.Run += "x"; m.pass.before = &t },
		"pass.corners[0].oldIndex": func(m *Manager) { m.pass.corners[0].oldIndex++ },
		"pass.corners[0].index":    func(m *Manager) { m.pass.corners[0].index++ },
		"pass.order":               func(m *Manager) { m.pass.order = append(m.pass.order, 2) },
		"steps[0].text":            func(m *Manager) { m.steps[0].text += "x" },
		"steps[0].target":          func(m *Manager) { tt := *m.steps[0].target; tt.Node += "x"; m.steps[0].target = &tt },
		"steps[0].before":          func(m *Manager) { m.steps[0].before["x"] = 1 },
		"steps[0].after, a value": func(m *Manager) {
			for k := range m.steps[0].after {
				m.steps[0].after[k] = 7
			}
		},
		"plan.cursors[0].Hi.Reason": func(m *Manager) { m.plan.cursors[0].Hi.Reason += "x" },
		"flash, a parameter":        func(m *Manager) { m.flash = &flashSpec{spec: spec{"x", map[string]any{"a": 1}}} },
		"walk.left, a value":        func(m *Manager) { m.walk.leave("shed-eave") },
		"done.At":                   func(m *Manager) { d := *m.done; d.At = d.At.Add(time.Second); m.done = &d },
		"seq":                       func(m *Manager) { m.seq++ },
		"reloaded":                  func(m *Manager) { m.reloaded.Store(true) },
		"target.Indices":            func(m *Manager) { tt := *m.target; tt.Indices = []int{1}; m.target = &tt },
		"view.Gen":                  func(m *Manager) { m.view.Gen++ },
		"photo.was":                 func(m *Manager) { m.photo = &photoScope{was: true} },
	}
	for name, probe := range probes {
		f := setup()
		before := f.whole()
		f.m.mu.Lock()
		probe(f.m)
		f.m.mu.Unlock()
		if f.whole() == before {
			t.Errorf("changing %s is not seen", name)
		}
	}
	// What the audit sees instead of a comparison.
	audits := map[string]func(f *fixture){
		"cache.walk stale":  func(f *fixture) { f.m.cache.walk = f.m.cache.walk[1:] },
		"cache.ready alone": func(f *fixture) { f.m.cache.walk, f.m.cache.ready = nil, true },
		"view.Config, another at the same generation": func(f *fixture) {
			cfg := *f.m.view.Config
			f.m.view.Config = &cfg
		},
		"view.Mappings, another at the same generation": func(f *fixture) { f.m.view.Mappings = nil },
		"view.Palettes, another at the same generation": func(f *fixture) { f.m.view.Palettes = nil },
		"cache.base, a wrong gap length in the same folder": func(f *fixture) {
			f.m.configGap("gate-w", "gate-e", 0) // load it
			for i := range f.m.cache.base.Layout.Edges {
				f.m.cache.base.Layout.Edges[i].Length.Value = 8.2
			}
		},
		"cache.base lost after a load that worked": func(f *fixture) {
			f.m.configGap("gate-w", "gate-e", 0)
			f.m.cache.base = nil
		},
		"cache.areas stale": func(f *fixture) {
			for run, a := range f.m.cache.areas {
				f.m.cache.areas[run] = a[1:]
			}
		},
	}
	for name, probe := range audits {
		f := setup()
		f.m.mu.Lock()
		r, _ := findRun(f.m.view.Layout, "shed-eave")
		f.m.toward(r, 200) // fill the places cache
		probe(f)
		f.m.mu.Unlock()
		if len(f.audit()) == 0 {
			t.Errorf("the audit doesn't see %s", name)
		}
	}
}

// One call into a state, in one way.
type auditCall struct {
	name   string
	legacy bool // through the old API
	do     func(f *fixture, op Op) (State, error)
}

// The whole session around every call in every state (review 6, R9):
// every public and old-API entry point, in every class of state, made on
// time, refused at its first deadline check (before anything changes),
// and refused at its second (after the call has changed the session in
// memory, or at its write). After each: a refused call, and a call that
// reports it changed nothing, leave the whole session exactly as it was
// (and the file and the stack); a late call is refused unless its write
// met its deadline; and the view is coherent and the cache fresh. A state
// with a reload waiting is compared with a twin that only caught up.
// End is the old API's own and is never refused or late: it runs on time
// only, and must leave nothing lit.
//
// The cases are not the whole 22 × 47 × 3 product. Every rule above is
// enforced in one place, Op.run (save, restore, the checks), so what a
// case adds is a path through a call that changes something the save
// must have copied. The cases are the product's paths: each one below
// reaches statements of this package that no other case here reaches
// (chosen from the whole product by coverage, which reached nothing the
// cases do not), and every call is made at least once, refused at its
// first check.
func TestTheWholeSessionAroundEveryCall(t *testing.T) {
	t.Parallel()
	sw := Target{Kind: KindAnchor, Run: "shed-eave", Node: "shed-sw"}
	end := Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}
	calls := []auditCall{
		{"aim", false, func(_ *fixture, op Op) (State, error) { return op.Aim(sw, AimOptions{}) }},
		{"aim at its target", false, func(f *fixture, op Op) (State, error) {
			if f.m.State().Target == nil || forbidden(f.m.State().Target) {
				return op.Aim(eaveMid, AimOptions{})
			}
			st := f.m.State()
			return op.Aim(*st.Target, AimOptions{From: st.Origin})
		}},
		{"aim if idle", false, func(_ *fixture, op Op) (State, error) { return op.Aim(sw, AimOptions{IfIdle: true}) }},
		{"aim at an end from a corner", false, func(_ *fixture, op Op) (State, error) { return op.Aim(end, AimOptions{From: "corner"}) }},
		{"start", false, func(_ *fixture, op Op) (State, error) { return op.Start(nil) }},
		{"start elsewhere", false, func(_ *fixture, op Op) (State, error) { return op.Start(&sw) }},
		{"stop", false, func(_ *fixture, op Op) (State, error) { return op.Stop() }},
		{"keep going", false, func(_ *fixture, op Op) (State, error) { return op.Touch() }},
		{"nudge", false, func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 3) }},
		{"nudge by 0", false, func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 0) }},
		{"nudge past the bound", false, func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 100000) }},
		{"nudge side 1", false, func(_ *fixture, op Op) (State, error) { return op.Nudge(1, 3) }},
		{"set light", false, func(_ *fixture, op Op) (State, error) { return op.SetLight(420) }},
		{"set the light it is on", false, func(f *fixture, op Op) (State, error) {
			st := f.m.State()
			if len(st.Cursors) == 0 {
				return op.SetLight(1)
			}
			return op.SetLight(st.Cursors[st.Side].Light)
		}},
		{"side 0", false, func(_ *fixture, op Op) (State, error) { return op.SetSide(0) }},
		{"side 1", false, func(_ *fixture, op Op) (State, error) { return op.SetSide(1) }},
		{"confirm", false, func(_ *fixture, op Op) (State, error) { return op.Confirm(ConfirmOptions{}) }},
		{"confirm a length", false, func(_ *fixture, op Op) (State, error) { return op.Confirm(ConfirmOptions{Length: "1.3 m"}) }},
		{"confirm between the lights", false, func(_ *fixture, op Op) (State, error) {
			return op.Confirm(ConfirmOptions{Length: "1.3 m", Between: "lights"})
		}},
		{"restore", false, func(_ *fixture, op Op) (State, error) { return op.Forget(nil) }},
		{"restore a gap", false, func(_ *fixture, op Op) (State, error) { return op.Forget(&gate) }},
		{"skip", false, func(_ *fixture, op Op) (State, error) { return op.Skip() }},
		{"dark", false, func(_ *fixture, op Op) (State, error) { return op.Dark() }},
		{"out", false, func(_ *fixture, op Op) (State, error) { return op.Out(false) }},
		{"works", false, func(_ *fixture, op Op) (State, error) { return op.Out(true) }},
		{"pass", false, func(_ *fixture, op Op) (State, error) { return op.Pass("shed-eave") }},
		{"pass, a straight strip", false, func(_ *fixture, op Op) (State, error) { return op.Pass("fence-west") }},
		{"back", false, func(_ *fixture, op Op) (State, error) { return op.Back() }},
		{"undo", false, func(_ *fixture, op Op) (State, error) { return op.Undo(UndoOptions{}) }},
		{"undo, confirmed", false, func(_ *fixture, op Op) (State, error) { return op.Undo(UndoOptions{Confirm: true}) }},
		{"photo", false, func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{Scope: "everything"}) }},
		{"photo as it is", false, func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{}) }},
		{"photo, the strip", false, func(_ *fixture, op Op) (State, error) {
			return op.Photo(PhotoOptions{Scope: "strip", Run: "shed-eave"})
		}},
		{"photo brighter", false, func(_ *fixture, op Op) (State, error) { b := 0.8; return op.Photo(PhotoOptions{Bright: &b}) }},
		{"photo off", false, func(_ *fixture, op Op) (State, error) { return op.Photo(PhotoOptions{Off: true}) }},
		// The old API's entry points (/api/v1/calibration, glowctl cal).
		{"old start", true, func(_ *fixture, op Op) (State, error) { return op.Start(nil) }},
		{"old start an end", true, func(_ *fixture, op Op) (State, error) { return op.Start(&end) }},
		{"old select", true, func(_ *fixture, op Op) (State, error) { return op.Select(sw) }},
		{"old select bands", true, func(_ *fixture, op Op) (State, error) {
			return op.Select(Target{Kind: KindBands, Controller: "shed"})
		}},
		{"old next", true, func(_ *fixture, op Op) (State, error) { return op.Next(1) }},
		{"old previous", true, func(_ *fixture, op Op) (State, error) { return op.Next(-1) }},
		{"old nudge", true, func(_ *fixture, op Op) (State, error) { return op.Nudge(-1, 1) }},
		{"old set", true, func(_ *fixture, op Op) (State, error) { return op.Set(-1, 483) }},
		{"old side", true, func(_ *fixture, op Op) (State, error) { return op.SetSide(0) }},
		{"old confirm", true, func(_ *fixture, op Op) (State, error) { return op.Confirm(ConfirmOptions{}) }},
		{"old confirm and next", true, func(_ *fixture, op Op) (State, error) { return op.Confirm(ConfirmOptions{Next: true}) }},
		{"old forget", true, func(_ *fixture, op Op) (State, error) { return op.Forget(nil) }},
	}
	type state struct {
		setup    func(f *fixture)
		practice bool             // the calls are practice mode's
		reload   func(f *fixture) // a reload by another writer, waiting
	}
	ui := func(f *fixture) Op { return f.m.As(screenA) }
	reloadPoint := func(f *fixture) {
		b, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
		if _, err := f.app.WriteDataConfig(config.AnchorsFileName, []byte(strings.Replace(string(b), "offset: 186,", "offset: 196,", 1))); err != nil {
			f.t.Fatal(err)
		}
	}
	removeGap := func(f *fixture) {
		p := filepath.Join(f.config, config.LayoutFileName)
		b, _ := os.ReadFile(p)
		if err := os.WriteFile(p, []byte(strings.Replace(string(b), "  - { kind: gap,  from: gate-w, to: gate-e, length: 1.2 m }   # the gate\n", "", 1)), 0o644); err != nil {
			f.t.Fatal(err)
		}
		if _, err := f.app.Reload(); err != nil {
			f.t.Fatal(err)
		}
	}
	states := map[string]state{
		"idle, nothing": {setup: func(*fixture) {}},
		"idle, aimed":   {setup: func(f *fixture) { f.ok(ui(f).Aim(eaveMid, AimOptions{})) }},
		"lighting a corner, a step saved": {setup: func(f *fixture) {
			f.ok(ui(f).Start(&eaveMid))
			f.ok(ui(f).Confirm(ConfirmOptions{}))
			f.ok(ui(f).Aim(eaveMid, AimOptions{}))
		}},
		"at its bound": {setup: func(f *fixture) { f.ok(ui(f).Start(&eaveMid)); f.ok(ui(f).Nudge(-1, 100000)) }},
		"a light out":  {setup: func(f *fixture) { f.ok(ui(f).Start(&eaveMid)); f.ok(ui(f).Out(false)) }},
		"a pass, one held": {setup: func(f *fixture) {
			f.ok(ui(f).Start(nil))
			f.ok(ui(f).Pass("shed-eave"))
			f.ok(ui(f).Confirm(ConfirmOptions{}))
		}},
		"a pass, its last corner next (the save)": {setup: func(f *fixture) {
			f.ok(ui(f).Start(nil))
			f.ok(ui(f).Pass("shed-eave"))
			f.ok(ui(f).Confirm(ConfirmOptions{}))
			f.ok(ui(f).Confirm(ConfirmOptions{}))
		}},
		"a pass kept through the lease": {setup: func(f *fixture) {
			f.ok(ui(f).Start(nil))
			f.ok(ui(f).Pass("shed-eave"))
			f.ok(ui(f).Confirm(ConfirmOptions{}))
			f.clock.Advance(Lease)
			if err := f.m.Keep(); err != nil {
				f.t.Fatal(err)
			}
		}},
		"a gap":                 {setup: func(f *fixture) { f.ok(ui(f).Start(&gate)) }},
		"an end":                {setup: func(f *fixture) { f.ok(ui(f).Start(&end)) }},
		"a link, the old API's": {setup: func(f *fixture) { f.ok(f.m.Select(Target{Kind: KindLink, From: "tower-top", To: "shed-eave-mid"})) }},
		"an end past its strip, the old API's": {setup: func(f *fixture) {
			f.ok(f.m.Start(&end))
			f.ok(f.m.Set(-1, 483))
		}},
		"the band view, the old API's": {setup: func(f *fixture) { f.ok(f.m.Start(&Target{Kind: KindBands, Controller: "shed"})) }},
		"a dead range, the old API's": {setup: func(f *fixture) {
			f.ok(f.m.Start(&Target{Kind: KindDead, Controller: "shed", Indices: []int{10, 30}}))
		}},
		"photo mode on a strip": {setup: func(f *fixture) {
			f.ok(ui(f).Start(&eaveMid))
			f.ok(ui(f).Photo(PhotoOptions{Scope: "strip", Run: "shed-eave"}))
		}},
		"photo mode started while idle": {setup: func(f *fixture) {
			f.ok(ui(f).Aim(eaveMid, AimOptions{}))
			f.ok(ui(f).Photo(PhotoOptions{}))
		}},
		"stopped": {setup: func(f *fixture) { f.ok(ui(f).Start(&eaveMid)); f.ok(ui(f).Stop()) }},
		"practice": {practice: true, setup: func(f *fixture) {
			f.ok(ui(f).Start(&eaveMid))
			f.ok(f.m.Confirm(ConfirmOptions{})) // a saved step, by the old API
			f.ok(ui(f).Aim(eaveMid, AimOptions{}))
		}},
		"undo in conflict": {setup: func(f *fixture) {
			f.ok(ui(f).Start(&sw))
			f.ok(ui(f).Nudge(-1, 2))
			f.ok(ui(f).Confirm(ConfirmOptions{}))
			reloadPoint(f) // another writer moves the point the step saved
			f.m.State()
		}},
		"the whole undo history": {setup: func(f *fixture) {
			f.ok(ui(f).Start(&eaveMid))
			for range 11 {
				f.ok(ui(f).Out(false))
				f.ok(ui(f).Out(true))
			}
		}},
		"a reload waiting": {
			setup:  func(f *fixture) { f.ok(ui(f).Start(&sw)) },
			reload: reloadPoint,
		},
		"its target removed by a reload, waiting": {
			setup:  func(f *fixture) { f.ok(ui(f).Start(&gate)) },
			reload: removeGap,
		},
	}
	type mode int
	const (
		onTime mode = iota
		lateFirst
		lateSecond
	)
	build := func(t *testing.T, st state) *fixture {
		f := newFixture(t, exampleDir+"/data", nil)
		f.m.SetClock(f.clock)
		st.setup(f)
		f.clock.Advance(time.Minute)
		// What the minute ended (a flash) is the tick's: it runs now, so
		// the flash's own timer, firing in real time, finds nothing left to
		// do while a call is under test.
		if err := f.m.Keep(); err != nil {
			t.Fatal(err)
		}
		if st.reload != nil {
			st.reload(f)
		}
		return f
	}
	file := func(f *fixture) string {
		b, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
		return string(b)
	}
	// stack is the layers as the session shows them: which, where, what
	// they draw. (Seeds and the stack's own timestamps are the app's, and
	// differ between twins.)
	stack := func(f *fixture) string {
		var b strings.Builder
		for _, l := range f.app.Stack.List() {
			fmt.Fprintf(&b, "%s %s %s %s ", l.ID, l.Owner, l.Target, l.Effect)
			deep(&b, reflect.ValueOf(l.Params), map[uintptr]bool{})
			b.WriteString("\n")
		}
		return b.String()
	}
	type auditCase struct {
		state, call string
		md          mode
	}
	cases := []auditCase{
		{"a dead range, the old API's", "aim at an end from a corner", lateFirst},
		{"a dead range, the old API's", "aim if idle", onTime},
		{"a dead range, the old API's", "back", onTime},
		{"a dead range, the old API's", "old confirm", onTime},
		{"a dead range, the old API's", "old forget", onTime},
		{"a dead range, the old API's", "old next", lateFirst},
		{"a dead range, the old API's", "old nudge", lateFirst},
		{"a dead range, the old API's", "old previous", onTime},
		{"a dead range, the old API's", "old select bands", lateFirst},
		{"a dead range, the old API's", "old set", onTime},
		{"a dead range, the old API's", "old side", onTime},
		{"a dead range, the old API's", "old start", lateFirst},
		{"a dead range, the old API's", "old start an end", lateFirst},
		{"a dead range, the old API's", "pass", lateFirst},
		{"a dead range, the old API's", "pass, a straight strip", onTime},
		{"a dead range, the old API's", "stop", onTime},
		{"a dead range, the old API's", "stop", lateFirst},
		{"a dead range, the old API's", "undo, confirmed", onTime},
		{"a gap", "back", onTime},
		{"a gap", "confirm", onTime},
		{"a gap", "confirm a length", onTime},
		{"a gap", "confirm between the lights", onTime},
		{"a gap", "dark", lateFirst},
		{"a gap", "keep going", onTime},
		{"a gap", "keep going", lateFirst},
		{"a gap", "out", onTime},
		{"a gap", "photo", onTime},
		{"a gap", "photo off", onTime},
		{"a gap", "set light", onTime},
		{"a gap", "skip", onTime},
		{"a gap", "skip", lateFirst},
		{"a gap", "works", onTime},
		{"a light out", "confirm a length", lateFirst},
		{"a light out", "nudge side 1", onTime},
		{"a light out", "out", onTime},
		{"a light out", "set light", onTime},
		{"a light out", "undo, confirmed", lateFirst},
		{"a link, the old API's", "dark", lateSecond},
		{"a link, the old API's", "old confirm and next", onTime},
		{"a link, the old API's", "old forget", onTime},
		{"a link, the old API's", "skip", onTime},
		{"an end past its strip, the old API's", "old confirm and next", lateSecond},
		{"an end past its strip, the old API's", "restore", onTime},
		{"a pass, its last corner next (the save)", "confirm a length", lateSecond},
		{"a pass, its last corner next (the save)", "skip", onTime},
		{"a pass kept through the lease", "aim at an end from a corner", onTime},
		{"a pass kept through the lease", "aim at its target", onTime},
		{"a pass kept through the lease", "back", onTime},
		{"a pass kept through the lease", "back", lateFirst},
		{"a pass kept through the lease", "confirm a length", lateFirst},
		{"a pass kept through the lease", "dark", onTime},
		{"a pass kept through the lease", "old forget", onTime},
		{"a pass kept through the lease", "old previous", onTime},
		{"a pass kept through the lease", "old select bands", onTime},
		{"a pass kept through the lease", "old start an end", onTime},
		{"a pass kept through the lease", "pass", onTime},
		{"a pass kept through the lease", "pass, a straight strip", onTime},
		{"a pass kept through the lease", "restore a gap", onTime},
		{"a pass kept through the lease", "skip", onTime},
		{"a pass kept through the lease", "skip", lateFirst},
		{"a pass kept through the lease", "stop", onTime},
		{"a reload waiting", "old forget", onTime},
		{"at its bound", "confirm a length", onTime},
		{"idle, aimed", "confirm a length", onTime},
		{"idle, nothing", "confirm a length", onTime},
		{"idle, nothing", "dark", onTime},
		{"idle, nothing", "old forget", onTime},
		{"idle, nothing", "out", onTime},
		{"idle, nothing", "photo as it is", onTime},
		{"idle, nothing", "skip", onTime},
		{"its target removed by a reload, waiting", "old side", onTime},
		{"its target removed by a reload, waiting", "restore a gap", onTime},
		{"lighting a corner, a step saved", "old forget", onTime},
		{"photo mode on a strip", "photo brighter", lateFirst},
		{"photo mode on a strip", "photo off", onTime},
		{"photo mode on a strip", "photo off", lateFirst},
		{"photo mode started while idle", "old forget", onTime},
		{"practice", "confirm a length", onTime},
		{"practice", "confirm a length", lateFirst},
		{"practice", "old select bands", onTime},
		{"practice", "out", onTime},
		{"practice", "undo, confirmed", onTime},
		{"stopped", "skip", onTime},
		{"the band view, the old API's", "old confirm and next", onTime},
		{"the band view, the old API's", "old forget", onTime},
		{"the band view, the old API's", "old nudge", onTime},
		{"the whole undo history", "aim at an end from a corner", onTime},
		{"the whole undo history", "undo, confirmed", onTime},
		{"undo in conflict", "undo, confirmed", onTime},
		// Calls whose paths the cases above reach through other calls:
		// each entry point is still made once.
		{"lighting a corner, a step saved", "aim", lateFirst},
		{"lighting a corner, a step saved", "nudge", lateFirst},
		{"lighting a corner, a step saved", "nudge by 0", lateFirst},
		{"lighting a corner, a step saved", "nudge past the bound", lateFirst},
		{"lighting a corner, a step saved", "old select", lateFirst},
		{"lighting a corner, a step saved", "photo, the strip", lateFirst},
		{"lighting a corner, a step saved", "set the light it is on", lateFirst},
		{"lighting a corner, a step saved", "side 0", lateFirst},
		{"lighting a corner, a step saved", "side 1", lateFirst},
		{"lighting a corner, a step saved", "start", lateFirst},
		{"lighting a corner, a step saved", "start elsewhere", lateFirst},
		{"lighting a corner, a step saved", "undo", lateFirst},
	}
	byName := map[string]auditCall{}
	for _, c := range calls {
		byName[c.name] = c
	}
	run := map[string][]auditCase{}
	for _, k := range cases {
		if _, ok := byName[k.call]; !ok {
			t.Fatalf("no call %q", k.call)
		}
		if _, ok := states[k.state]; !ok {
			t.Fatalf("no state %q", k.state)
		}
		run[k.state] = append(run[k.state], k)
	}
	for _, c := range calls {
		if !slices.ContainsFunc(cases, func(k auditCase) bool { return k.call == c.name }) {
			t.Errorf("the call %q is never made", c.name)
		}
	}
	var runs atomic.Int64
	for name, st := range states {
		t.Run(name, func(t *testing.T) {
			t.Parallel() // each state's fixtures are its own
			for _, k := range run[name] {
				c, md := byName[k.call], k.md
				f := build(t, st)
				before, savedFile, savedStack := f.whole(), file(f), stack(f)
				if st.reload != nil {
					// What the session is once it has caught up, and nothing
					// else: a twin that only reads.
					g := build(t, st)
					g.m.State()
					before, savedFile, savedStack = g.whole(), file(g), stack(g)
				}
				call := Call{By: screenB.By, Practice: st.practice}
				if c.legacy {
					call = api
				}
				checks := 0
				switch md {
				case lateFirst:
					call.Check = func() error { checks++; return errLate }
				case lateSecond:
					call.Check = func() error {
						checks++
						if checks > 1 {
							return errLate
						}
						return nil
					}
				}
				res, err := c.do(f, f.m.As(call))
				runs.Add(1)
				what := fmt.Sprintf("%s: %s (mode %d, err %v)", name, c.name, md, err)
				wroteFile := file(f) != savedFile
				// Every call meets its deadline at least once, and a call any
				// of whose checks failed is refused.
				failed := md == lateFirst && checks > 0 || md == lateSecond && checks > 1
				switch {
				case err == nil && failed:
					t.Errorf("%s: answered though a deadline check failed", what)
				case err == nil && md != onTime && checks == 0:
					t.Errorf("%s: answered without checking its deadline", what)
				}
				unchanged := err != nil || !res.Changed
				if unchanged {
					if got := f.whole(); got != before {
						t.Errorf("%s: the session changed:\n%s", what, diff(before, got))
					}
					if wroteFile || stack(f) != savedStack {
						t.Errorf("%s: the file or the stack changed\n%s", what, diff(savedFile+"\n"+strings.ReplaceAll(savedStack, "stack.Layer{", "\nstack.Layer{"), file(f)+"\n"+strings.ReplaceAll(stack(f), "stack.Layer{", "\nstack.Layer{")))
					}
				}
				if bad := f.audit(); len(bad) > 0 {
					t.Errorf("%s: %v", what, bad)
				}
			}
		})
	}
	// End: the old API's own, never refused or late.
	for name, st := range states {
		f := build(t, st)
		f.m.End()
		if s := f.m.State(); s.Lighting || s.Target != nil || len(f.app.Stack.ByOwner("calibration")) != 0 {
			t.Errorf("%s: end left %+v", name, s.Target)
		}
		if bad := f.audit(); len(bad) > 0 {
			t.Errorf("%s: end: %v", name, bad)
		}
	}
	t.Cleanup(func() { t.Logf("%d calls in %d states", runs.Load(), len(states)) })
}

// diff is the lines of b that differ from a.
func diff(a, b string) string {
	al, bl := strings.Split(a, "\n"), strings.Split(b, "\n")
	var out []string
	for i := range max(len(al), len(bl)) {
		var x, y string
		if i < len(al) {
			x = al[i]
		}
		if i < len(bl) {
			y = bl[i]
		}
		if x != y {
			if len(x) > 300 {
				x = x[:300] + "…"
			}
			if len(y) > 300 {
				y = y[:300] + "…"
			}
			out = append(out, "- "+x, "+ "+y)
		}
	}
	return strings.Join(out, "\n")
}

// A refusal puts back what the call changed in place, not only what it
// replaced: the walk's skips, the strips left and the practiced points
// (maps), the cursors and a pass's corners and order (slices). save
// copies each, so changes made to the live session after it never reach
// what restore puts back. The audit's calls never skip twice before a
// refusal, so this is where an alias of the walk's maps shows.
func TestARestoreUndoesChangesMadeInPlace(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	f.m.SetClock(f.clock)
	op := f.m.As(screenA)
	f.ok(op.Start(nil))
	f.ok(op.Pass("shed-eave"))
	f.ok(op.Confirm(ConfirmOptions{}))
	m := f.m
	m.mu.Lock()
	m.walk.skip(eaveMid)
	m.walk.practiced(eaveMid)
	m.walk.leave("fence-west")
	ready := m.plan != nil && len(m.plan.cursors) > 0 && m.pass != nil && len(m.pass.corners) > 0 && len(m.pass.order) > 0
	m.mu.Unlock()
	if !ready {
		t.Fatal("the session has no cursor, pass corner or confirmation to change")
	}
	before := f.whole()

	m.mu.Lock()
	saved := m.save()
	m.walk.skip(eaveMid)
	m.walk.skip(gate)
	m.walk.practiced(gate)
	m.walk.leave("shed-eave")
	m.plan.cursors[0].Index++
	m.pass.corners[0].light++
	m.pass.order[0]++
	m.restore(saved)
	m.mu.Unlock()

	if got := f.whole(); got != before {
		t.Errorf("restore left changes made in place:\n%s", diff(before, got))
	}
}
