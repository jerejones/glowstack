// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"encoding/json"
	"errors"
	"maps"
	"math"
	"math/rand/v2"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// The rehearsal (slice E9a; decision 32): one slot per session, set whole
// by rehearse {show, …} and ordered by seq as the command bar's slot is
// (decision 30), of one show on its own clock: play, pause, seek, step by
// act, loop and speed. Playing is not editing: it makes no draft and no
// undo step. The show is drawn as this session has it (asHad), alone, so
// rehearsing a show inside another plays it by itself from its own 0:00.
// Its clock is a clock.Preview of the house's: moving it moves nothing
// else, and nothing on the house runs on it. It is drawn only in a
// rehearsal feed that names its show (tryfeed.go); a feed of another
// show draws that show paused at 0:00, with a still rehearsal of its own
// that no command moves.

// rehearsal is a session's rehearsal of one show. Its show, origin and
// seed never change; its clock and loop are moved by rehearse at its
// command's commit; its layer is built when it is read.
type rehearsal struct {
	show string
	// clock is the time the show is drawn at; its layer was made at
	// origin, so the show's age is clock - origin.
	clock  *clock.Preview
	origin time.Time
	seed   uint64
	// loop loops the rehearsal, whatever the show's own setting.
	loop atomic.Bool

	// state is what the layer was built from and the layer, a finished
	// value swapped whole: the slot has no lock that anyone waits on
	// (WP19b review 1, S3), and it is built with the private engine
	// (E-private).
	state atomic.Pointer[slotState]
}

// slotState is a rehearsal's layer and what it was built from. It is
// never changed once made. It is built again when the show as the
// session has it changes (asHad's version, or the config's generation),
// with its anchors carried on from the one before at the rehearsal's
// time, so a change to the show, or a save by someone else of a show
// inside it, doesn't make anything jump.
type slotState struct {
	cfg     *config.Config
	ed      *editing
	gen     uint64
	version string
	layer   stack.Layer
	spec    config.Show // the show's own cues and acts, as drawn
	ok      bool        // the layer can be drawn
	problem string      // why not, when it can't
}

// newRehearsal is a rehearsal of show key at 0:00, paused, looping as the
// show does as this session has it (WP19 review 1, R4).
func (u *ui) newRehearsal(s *session, key string) *rehearsal {
	r := &rehearsal{show: key, clock: clock.NewPreview(u.app.Clock), seed: rand.Uint64() | 1}
	// Paused first, then the origin read: its age is exactly 0 (a clock
	// read before the pause has moved on by it).
	r.clock.Pause()
	r.origin = r.clock.Now()
	if spec, ok := overlay(u.app.Current().Config, s.editingOf())[effectID(key)]; ok {
		r.loop.Store(spec.Loop)
	}
	return r
}

// built is r's layer, looping exactly when the rehearsal loops, whatever
// the show's own setting (WP19 review 1, R4); its show's top level; and
// whether it can be drawn (else why not). It is built again here when the
// show as session s has it changed since, and put in place unless
// another has been meanwhile.
//
// The state is loaded first, and what it is checked against and built
// from is read after (WP19b review 2, M2). So a build that is put in
// place was made from inputs read after the state it replaces was put
// there: every state put in place later (by a command, or another
// reader) makes its compare-and-swap fail, and it never replaces one made
// from newer inputs. A command puts its state in place only while the
// config it was built on is still the one there is (stageEditing).
func (u *ui) built(s *session, r *rehearsal) (stack.Layer, config.Show, bool, string) {
	st := r.state.Load()
	if h := u.hooks.reviewSnapshot.Load(); h != nil {
		(*h)()
	}
	v, ed := u.app.Current(), s.editingOf()
	if st == nil || st.cfg != v.Config || st.ed != ed || st.gen != v.Gen {
		if hook := u.hooks.building.Load(); hook != nil {
			(*hook)()
		}
		next := u.buildSlot(v, ed, r, st)
		if !r.state.CompareAndSwap(st, next) {
			next = r.state.Load()
		}
		st = next
	}
	l := st.layer
	p := make(map[string]any, len(l.Params)+1)
	for k, val := range l.Params {
		p[k] = val
	}
	p["loop"] = r.loop.Load()
	l.Params = p
	return l, st.spec, st.ok, st.problem
}

// buildSlot is r's state for show r.show as ed has it on v: was's layer
// kept when what it draws is the same, else built again and anchored
// from was's at the rehearsal's time now. Memory work only, with no lock.
func (u *ui) buildSlot(v app.View, ed *editing, r *rehearsal, was *slotState) *slotState {
	if was == nil {
		was = &slotState{}
	}
	next := *was
	next.cfg, next.ed = v.Config, ed
	cp, bad := u.asHad(v, ed, r.show)
	switch {
	case bad != nil:
		next.ok, next.problem, next.version = false, bad.Text, ""
	case cp.Version != was.version || v.Gen != was.gen || !was.ok:
		l := showLayer(cp, u.gens.get(u.app).site.Everything)
		l.Seed, l.Created, l.Updated = r.seed, r.origin, r.origin
		l.Revision = draftRevisions.Add(1) // a new one for every show drawn, for the engines' caches
		eng := u.privEngine()
		if err := eng.Check(&l); err != nil {
			next.ok, next.problem, next.version = false, "That can't be drawn: "+err.Error()+".", ""
			break
		}
		if was.ok {
			eng.Reanchor(was.layer, &l, r.clock.Now())
		} else {
			l.Phase = nil
		}
		next.layer, next.ok, next.problem, next.version = l, true, "", cp.Version
	}
	// Its cues and acts follow the show's document whenever it changes,
	// also when the layer drawn is kept (an act draws nothing): the steps
	// go to the acts as they are (WP19b review 1, M7).
	next.spec = overlay(v.Config, ed)[effectID(r.show)]
	next.gen = v.Gen
	return &next
}

// slotFor is session s's rehearsal's next state, if it has one, for the
// editing ed a command stages: built now, inside the command, so its
// commit only swaps it in, and anchored at the moment the command is made.
// renamed carries the anchors of a cue renamed by the command (its old
// and new names, in show key), since the layer keeps them by the cue's
// name. nil for no rehearsal.
func (u *ui) slotFor(s *session, ed *editing, renamed *[3]string) (*rehearsal, *slotState) {
	r := s.rehearsal.Load()
	if r == nil {
		return nil, nil
	}
	was := r.state.Load()
	if was != nil && renamed != nil && renamed[0] == r.show && len(was.layer.Phase) > 0 {
		c := *was
		ph := clock.Anchors{}
		for k, val := range was.layer.Phase {
			if rest, ok := strings.CutPrefix(k, renamed[1]+"."); ok {
				k = renamed[2] + "." + rest
			}
			ph[k] = val
		}
		c.layer.Phase = ph
		was = &c
	}
	return r, u.buildSlot(u.app.Current(), ed, r, was)
}

// skippedRehearse answers a rehearse pressed before the last one the
// slot took.
var skippedRehearse = CommandReply{IDs: []string{}, Skipped: true,
	Text: "That was pressed before the rehearsal's last change, so it wasn't done"}

// rehearse is rehearse.
func rehearse(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*Rehearse)
	if c.Show == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which show to rehearse (show): its id, or :new for a new show."}
	}
	if x.below("rehearsal") {
		return skippedRehearse, nil
	}
	if c.Speed != nil && (math.IsNaN(*c.Speed) || *c.Speed < 0 || *c.Speed > 16) {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "The rehearsal's speed is 0 to 16."}
	}
	if c.At != nil {
		if bad := checkTime("The moment", *c.At); bad != nil {
			return CommandReply{}, bad
		}
	}
	u, s := x.u, x.s
	r := s.rehearsal.Load()
	fresh := r == nil || r.show != c.Show
	var said []string
	if fresh {
		// The slot is set whole: to this show, at 0:00, paused, and then
		// what the command says. Its seq is the slot's mark.
		if _, ok := overlay(u.app.Current().Config, s.editingOf())[effectID(c.Show)]; !ok && c.Show != newShow {
			return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no show " + c.Show + "."}
		}
		r = u.newRehearsal(s, c.Show)
		said = append(said, "at the start")
	}
	// Where the rehearsal goes, worked out now, against the clock as it is
	// at the commit (staged): a seek or a step lands at its moment of the
	// show whatever the clock did meanwhile.
	var to *float64
	pos := u.rehearsalAt(s, r)
	if c.At != nil && x.inOrder("rehearse/at") {
		t := *c.At
		to = &t
		said = append(said, "moved")
	}
	if c.Step != 0 {
		_, spec, _, _ := u.built(s, r)
		t := stepTo(spec, pos.at, pos.length, c.Step)
		to = &t
		said = append(said, "stepped")
	}
	if to != nil {
		if _, _, ok, _ := u.built(s, r); !ok {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "The show can't be drawn yet, so there is nothing to move through."}
		}
		if pos.rate <= 0 {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "The show's own speed is 0, so its time doesn't move.",
				Fix: "Set the show's speed above 0."}
		}
	}
	play := c.Play != nil && x.inOrder("rehearse/play")
	loop := c.Loop != nil && x.inOrder("rehearse/loop")
	speed := c.Speed != nil && x.inOrder("rehearse/speed")
	if play {
		said = append(said, map[bool]string{true: "playing", false: "paused"}[*c.Play])
	}
	if loop {
		said = append(said, map[bool]string{true: "looping", false: "not looping"}[*c.Loop])
	}
	if speed {
		said = append(said, "at a new speed")
	}
	if len(said) == 0 {
		return CommandReply{IDs: []string{}, Skipped: true, Text: "Nothing changed"}, nil
	}
	// The slot is ordered whole by seq, whatever this command keeps or
	// changes of it (decision 30's slot; WP19b review 1, M6): its seq is
	// the slot's mark, and a rehearse pressed before it is skipped.
	x.mark("rehearsal")
	x.also(func() {
		if fresh {
			s.rehearsal.Store(r)
		}
		if loop && !*c.Loop && to == nil {
			// Out of a loop where it is, not where the unlooped clock is.
			p := u.rehearsalAt(s, r)
			t := p.at
			to = &t
		}
		if loop {
			r.loop.Store(*c.Loop)
		}
		if speed {
			r.clock.SetSpeed(*c.Speed)
		}
		if to != nil {
			u.seek(s, r, *to)
		}
		if play {
			if *c.Play {
				r.clock.Resume()
			} else {
				r.clock.Pause()
			}
		}
	})
	return CommandReply{IDs: []string{}, Item: c.Show, Text: "The rehearsal is " + joinAnd(said)}, nil
}

// rehearsalPos is where a rehearsal is: the show's time, its length (+Inf
// for one that never ends) and how fast the show's time goes for each
// second of the rehearsal clock (the show's own speed).
type rehearsalPos struct {
	at, length, rate float64
}

// showValues are a registered show's values at its defaults.
func (u *ui) showValues(id string) (*render.Values, error) {
	def, ok := u.app.Effects.Get(id)
	if !ok {
		return nil, errNoShowDef
	}
	return render.Resolve(def.Params, nil, render.Env{Pitch: 1, Palettes: u.app.Current().Palettes})
}

var errNoShowDef = errors.New("no such show")

// layerValues are layer l's values as the rehearsal draws them, with its
// anchors, and its age at clock time now.
func (u *ui) layerValues(l stack.Layer, now time.Time) (*render.Values, float64, bool) {
	r, err := u.privEngine().Inspect(&l)
	if err != nil {
		return nil, 0, false
	}
	return r.Params, now.Sub(l.Created).Seconds(), true
}

// rehearsalAt is where rehearsal r is now.
func (u *ui) rehearsalAt(s *session, r *rehearsal) rehearsalPos {
	l, spec, ok, _ := u.built(s, r)
	if !ok {
		return rehearsalPos{}
	}
	v, age, ok := u.layerValues(l, r.clock.Now())
	if !ok {
		return rehearsalPos{}
	}
	t, length := effects.ShowTime(v, cueNames(spec), age)
	rate := v.Travel("rate", age+1, age+1) - v.Travel("rate", age, age)
	return rehearsalPos{at: t, length: length, rate: rate}
}

// seek moves the rehearsal clock so the show's time is t (held at its
// end, for a show that doesn't loop). The show's time is its travel at
// its own speed since its latest change of speed, which is a straight
// line in the clock's time from there; the clock is set on that line.
func (u *ui) seek(s *session, r *rehearsal, t float64) {
	l, spec, ok, _ := u.built(s, r)
	if !ok {
		return
	}
	now := r.clock.Now()
	v, age, ok := u.layerValues(l, now)
	if !ok {
		return
	}
	_, length := effects.ShowTime(v, cueNames(spec), age)
	if !math.IsInf(length, 1) {
		t = math.Min(t, length)
	}
	at := v.Travel("rate", age, age)
	rate := v.Travel("rate", age+1, age+1) - at
	if rate <= 0 {
		return
	}
	target := age + (t-at)/rate
	target = math.Max(0, target)
	r.clock.Seek(r.origin.Add(time.Duration(target * float64(time.Second))))
}

// stepTo is the moment a step of n acts from t goes to: the start of the
// next act (n > 0), or of this act, or the one before when within a
// second of its start (n < 0). With no acts, the cues' starts are the
// steps. Never past the end or before 0.
func stepTo(spec config.Show, t, length float64, n int) float64 {
	var marks []float64
	for _, a := range spec.Acts {
		marks = append(marks, secs(a.At))
	}
	if len(marks) == 0 {
		for _, c := range spec.Cues {
			marks = append(marks, secs(c.At))
		}
	}
	marks = append(marks, 0)
	slices.Sort(marks)
	marks = slices.Compact(marks)
	// More steps than marks go no further: bounded whatever n is (WP19
	// review 1, R5).
	n = max(-len(marks)-1, min(n, len(marks)+1))
	for ; n > 0; n-- {
		next := math.Inf(1)
		for _, m := range marks {
			if m > t+1e-6 {
				next = m
				break
			}
		}
		if math.IsInf(next, 1) {
			if !math.IsInf(length, 1) {
				t = length
			}
			break
		}
		t = next
	}
	for ; n < 0; n++ {
		prev := 0.0
		for _, m := range marks {
			if m < t-1 {
				prev = m
			}
		}
		t = prev
	}
	return math.Max(0, t)
}

// rehearsalTopic is the mine topic's rehearsal: the slot, its clock and
// whether its feed is drawn; nil for no slot and nothing to say.
func (u *ui) rehearsalTopic(s *session) *RehearsalState {
	r := s.rehearsal.Load()
	too := u.tries.tooMany(s) && u.tries.wantOf(s) != ""
	if r == nil && !too {
		return nil
	}
	out := &RehearsalState{Clock: RehearsalClock{Speed: 1, Since: u.app.Clock.Now()}}
	if too {
		out.TooMany = tooManyRehearsals
	}
	if r == nil {
		return out
	}
	out.Show = r.show
	_, _, _, problem := u.built(s, r)
	if st := r.state.Load(); st != nil {
		out.Version = st.version
	}
	out.Problem = problem
	pos := u.rehearsalAt(s, r)
	if !math.IsInf(pos.length, 1) {
		out.Length = pos.length
	}
	paused := r.clock.Paused()
	out.Clock = RehearsalClock{Playing: !paused, At: pos.at, Since: u.app.Clock.Now(), Speed: r.clock.Speed(), Loop: r.loop.Load()}
	if !paused {
		out.Clock.Rate = r.clock.Speed() * pos.rate
	}
	return out
}

// showLength is the length of the show cp plays, spec its top level (0
// for one that never ends).
func (u *ui) showLength(cp *stack.ShowCopy, spec config.Show) float64 {
	l := showLayer(cp, u.gens.get(u.app).site.Everything)
	vals, _, ok := u.layerValues(l, time.Time{})
	if !ok {
		return 0
	}
	_, length := effects.ShowTime(vals, cueNames(spec), 0)
	if math.IsInf(length, 1) {
		return 0
	}
	return length
}

// showView is show key as a screen draws it: draft st, or with st nil the
// library's show, with what is drawn (lights, what it contains) as ed has
// it. lib is the library's shows by id.
func (u *ui) showView(v app.View, lib map[string]config.Show, ed *editing, key string, st *draftState) ShowView {
	all := overlay(v.Config, ed)
	spec := all[effectID(key)]
	cues, acts := libraryKeys(lib, key)
	out := ShowView{Show: key, Source: "new", Acts: []ShowViewAct{}, Cues: []ShowViewCue{}, Contains: []string{}, In: []string{}}
	if st != nil {
		spec, cues, acts = st.spec, st.cues, st.acts
		out.Version, out.Draft, out.Base, out.Source = draftVersion(st), true, st.base, st.source
		out.Changed = unsaved(lib, st)
	}
	saved, inLib := lib[key]
	if key != newShow {
		switch {
		case !inLib:
			out.Gone = true
		case st == nil:
			out.Version, out.Source = revision(lib, key), "saved"
			if _, mine := v.Config.ConfigShow(key); mine {
				out.Source = "config"
			}
		}
		if inLib {
			rev := revision(lib, key)
			out.Saved = &ShowSavedInfo{Version: effects.ShowVersion(lib, key), Revision: rev, Name: showName(saved)}
			out.Moved = st != nil && rev != st.base
		}
	} else if st == nil {
		out.Version, spec = newShow, config.Show{Name: "New show"}
	}
	out.Name = showName(withID(spec, key))
	out.LengthSet, out.Loop, out.Hold, out.Speed = secs(spec.Length), spec.Loop, spec.Holds(), 1
	if spec.Speed != nil {
		out.Speed = *spec.Speed
	}
	if cp, bad := u.asHad(v, ed, key); bad != nil {
		out.Draws = &ShowDraftProblem{Text: bad.Text}
	} else {
		out.Length, out.Drawn = u.showLength(cp, spec), cp.Version
	}
	id := effectID(key)
	for _, inner := range effects.ShowClosure(all, id) {
		if inner.ID != id {
			out.Contains = append(out.Contains, inner.ID)
		}
		k := inner.ID
		if k == draftID {
			k = newShow
		}
		if d := ed.drafts[k]; d != nil && unsaved(lib, d) {
			out.Unsaved = true
		}
	}
	for other := range all {
		if other != id && slices.ContainsFunc(effects.ShowClosure(all, other), func(s config.Show) bool { return s.ID == id }) {
			out.In = append(out.In, other)
		}
	}
	sort.Strings(out.In)
	length := out.Length
	if length == 0 {
		length = math.Inf(1)
	}
	for i, a := range spec.Acts {
		at, f := secs(a.At), secs(a.For)
		end := f + at
		if f == 0 {
			end = length
			if i+1 < len(spec.Acts) {
				end = secs(spec.Acts[i+1].At)
			}
		}
		if math.IsInf(end, 1) {
			end = 0
		}
		out.Acts = append(out.Acts, ShowViewAct{Key: acts[i], Name: a.Name, At: at, For: f, End: end})
	}
	site := u.gens.get(u.app)
	for i, c := range spec.Cues {
		at, f := secs(c.At), secs(c.For)
		end := at + f
		if f == 0 {
			end = out.Length
		}
		cue := ShowViewCue{Key: cues[i], Name: cueWords(c), Pattern: c.Effect, At: at, For: f, End: end,
			FadeIn: secs(c.FadeIn), FadeOut: secs(c.FadeOut), Place: c.Target, Blend: cmp.Or(c.Blend, "over"), Opacity: 1, Brightness: 1,
			Reverse: c.Reverse, Settings: map[string]any{}, Light: []string{}}
		if _, ok := all[c.Effect]; ok {
			cue.IsShow = true
		}
		cue.PlaceName = "Everything"
		if c.Target != "" {
			cue.PlaceName = u.app.PlaceWord(c.Target)
		}
		if m, ok := c.Mapping.(string); ok {
			cue.Travel = m
		}
		if c.Opacity != nil {
			cue.Opacity = *c.Opacity
		}
		if c.Brightness != nil {
			cue.Brightness = *c.Brightness
		}
		for k, val := range c.Params {
			cue.Settings[k] = val
		}
		cue.Light = u.cueLight(site, all, c, 0)
		out.Cues = append(out.Cues, cue)
	}
	return out
}

// showsTopic is the shows topic: every show in the library, as it has it.
func (u *ui) showsTopic() ShowsTopic {
	v := u.app.Current()
	shows := v.Config.ShowsInEffect()
	lib, ed := showsByID(shows), noEditing
	out := ShowsTopic{Shows: make([]ShowView, 0, len(shows))}
	for _, s := range shows {
		out.Shows = append(out.Shows, u.showView(v, lib, ed, s.ID, nil))
	}
	return out
}

// editingTopic is the mine topic's editing: this session's drafts and what
// its editor's Undo and Redo offer; nil when it has none of them.
func (u *ui) editingTopic(s *session) *ShowEditing {
	ed := s.editingOf()
	if len(ed.drafts) == 0 && len(ed.steps) == 0 && len(ed.redos) == 0 {
		return nil
	}
	v := u.app.Current()
	// Built once for each state of the drafts and the library: the mine
	// topic is built again for every change of the house.
	if c := s.views.Load(); c != nil && c.cfg == v.Config && c.ed == ed && c.gen == v.Gen {
		return c.out
	}
	lib := showsByID(v.Config.ShowsInEffect())
	out := &ShowEditing{Version: editVersion(ed), Shows: []ShowView{}, Offers: editOffers(v.Config, ed)}
	if o := offerOf(v.Config, ed, everyShow, undoList); o != nil {
		out.Undo, out.UndoShow = &o.text, &o.show // going (decision 35, item 5)
	}
	for _, key := range slices.Sorted(maps.Keys(ed.drafts)) {
		out.Shows = append(out.Shows, u.showView(v, lib, ed, key, ed.drafts[key]))
	}
	// And every saved show this session has no draft of that one of its
	// drafts is inside, at any depth: as this session draws it (Drawn,
	// lights, length), so a screen never reads the library's view of a
	// show it draws otherwise (WP19b review 1, M4). No draft is made.
	all := overlay(v.Config, ed)
	for _, s := range v.Config.ShowsInEffect() {
		if ed.drafts[s.ID] != nil {
			continue
		}
		if slices.ContainsFunc(effects.ShowClosure(all, s.ID), func(in config.Show) bool { return in.ID != s.ID && ed.drafts[in.ID] != nil }) {
			out.Shows = append(out.Shows, u.showView(v, lib, ed, s.ID, nil))
		}
	}
	s.views.Store(&editView{cfg: v.Config, ed: ed, gen: v.Gen, out: out})
	return out
}

// editView is a session's editing as its mine topic last had it, and
// what it was built from.
type editView struct {
	cfg *config.Config
	ed  *editing
	gen uint64
	out *ShowEditing
}

// cueLightN is how many colors a cue's light has.
const cueLightN = 6

// lights caches cues' lights by what they draw.
var lights struct {
	sync.Mutex
	m map[string][]string
}

// cueLight is a cue's own light: its pattern's picture's colors, as its
// thumbnail draws them; a show inside the show, its own cues' first
// colors in turn. Empty when it can't be drawn.
func (u *ui) cueLight(g *genData, all map[string]config.Show, c config.ShowCue, depth int) []string {
	if inner, ok := all[c.Effect]; ok {
		out := []string{}
		if depth > 4 {
			return out
		}
		for _, ic := range inner.Cues {
			if l := u.cueLight(g, all, ic, depth+1); len(l) > 0 {
				out = append(out, l[0])
			}
			if len(out) == cueLightN {
				break
			}
		}
		return out
	}
	def, ok := u.app.Effects.Get(c.Effect)
	if !ok {
		return []string{}
	}
	key, _ := json.Marshal(struct {
		E string
		V string
		P map[string]any
		G uint64
	}{c.Effect, def.Version, c.Params, g.view.Gen})
	lights.Lock()
	got, ok := lights.m[string(key)]
	lights.Unlock()
	if ok {
		return got
	}
	got, err := g.strips.StripLight(def, c.Params, render.Env{Palettes: g.view.Palettes}, cueLightN)
	if err != nil {
		got = []string{}
	}
	lights.Lock()
	if lights.m == nil || len(lights.m) > 512 {
		lights.m = map[string][]string{}
	}
	lights.m[string(key)] = got
	lights.Unlock()
	return got
}

// moved is r as a rehearsal of show to: the same clock, loop and layer,
// for a new show saved under a new id with its draft (show.save with a
// name), so the rehearsal goes on where it was. Its state is built again
// on its next read, under its new id, anchored from the one it had.
func (r *rehearsal) moved(to string) *rehearsal {
	m := &rehearsal{show: to, clock: r.clock, origin: r.origin, seed: r.seed}
	m.loop.Store(r.loop.Load())
	if st := r.state.Load(); st != nil {
		c := *st
		c.cfg = nil
		m.state.Store(&c)
	}
	return m
}
