// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"errors"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// The rehearsal clock (slice E9a): play, pause, seek, step by act, loop and
// speed, for this screen's draft alone. It is the clock the draft is drawn
// at (showDraft.clock), a clock.Preview of the house's clock: moving it
// moves nothing else, and nothing on the house runs on it.

// rehearse is rehearse.
func rehearse(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*Rehearse)
	d, st, bad := x.draftFor()
	if bad != nil {
		return CommandReply{}, bad
	}
	if c.Speed != nil && (math.IsNaN(*c.Speed) || *c.Speed < 0 || *c.Speed > 16) {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "The rehearsal's speed is 0 to 16."}
	}
	if c.At != nil {
		if bad := checkTime("The moment", *c.At); bad != nil {
			return CommandReply{}, bad
		}
	}
	// Where the rehearsal goes, worked out now, against the clock as it is
	// at the commit (staged): a seek or a step lands at its moment of the
	// show whatever the clock did meanwhile.
	var to *float64
	var said []string
	pos := x.u.rehearsalAt(d, st)
	if c.At != nil && x.inOrder("rehearse/at") {
		t := *c.At
		to = &t
		said = append(said, "moved")
	}
	if c.Step != 0 {
		t := stepTo(st, pos.at, pos.length, c.Step)
		to = &t
		said = append(said, "stepped")
	}
	if to != nil {
		if !st.drawable {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "The show has no cues yet, so there is nothing to move through."}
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
	u := x.u
	x.h.Also(func() {
		if loop && !*c.Loop && to == nil {
			// Out of a loop where it is, not where the unlooped clock is.
			p := u.rehearsalAt(d, st)
			t := p.at
			to = &t
		}
		if loop {
			d.loop.Store(*c.Loop)
		}
		if speed {
			d.clock.SetSpeed(*c.Speed)
		}
		if to != nil {
			u.seek(d, st, *to)
		}
		if play {
			if *c.Play {
				d.clock.Resume()
			} else {
				d.clock.Pause()
			}
		}
	})
	return CommandReply{IDs: []string{}, Text: "The rehearsal is " + joinAnd(said)}, nil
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

// layerValues are the draft layer's values as the rehearsal draws them,
// with its anchors, and its age at clock time now.
func (u *ui) layerValues(d *showDraft, st *draftState, now time.Time) (*render.Values, float64, bool) {
	l := u.rehearsalLayer(d, st)
	r, err := u.app.Current().Engine.Inspect(&l)
	if err != nil {
		return nil, 0, false
	}
	return r.Params, now.Sub(l.Created).Seconds(), true
}

// rehearsalAt is where the rehearsal is now.
func (u *ui) rehearsalAt(d *showDraft, st *draftState) rehearsalPos {
	if !st.drawable {
		return rehearsalPos{}
	}
	v, age, ok := u.layerValues(d, st, d.clock.Now())
	if !ok {
		return rehearsalPos{}
	}
	t, length := effects.ShowTime(v, cueNames(st.spec), age)
	rate := v.Travel("rate", age+1, age+1) - v.Travel("rate", age, age)
	return rehearsalPos{at: t, length: length, rate: rate}
}

// seek moves the rehearsal clock so the show's time is t (held at its
// end, for a show that doesn't loop). The show's time is its travel at
// its own speed since its latest change of speed, which is a straight
// line in the clock's time from there; the clock is set on that line.
func (u *ui) seek(d *showDraft, st *draftState, t float64) {
	now := d.clock.Now()
	v, age, ok := u.layerValues(d, st, now)
	if !ok {
		return
	}
	_, length := effects.ShowTime(v, cueNames(st.spec), age)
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
	d.clock.Seek(d.origin.Add(time.Duration(target * float64(time.Second))))
}

// stepTo is the moment a step of n acts from t goes to: the start of the
// next act (n > 0), or of this act, or the one before when within a
// second of its start (n < 0). With no acts, the cues' starts are the
// steps. Never past the end or before 0.
func stepTo(st *draftState, t, length float64, n int) float64 {
	var marks []float64
	for _, a := range st.spec.Acts {
		marks = append(marks, secs(a.At))
	}
	if len(marks) == 0 {
		for _, c := range st.spec.Cues {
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

// rehearsalLayer is what the rehearsal draws: the draft's layer, looping
// exactly when the rehearsal loops, whatever the show's own setting (WP19
// review 1, R4): the clock's Loop and what is drawn never differ.
func (u *ui) rehearsalLayer(d *showDraft, st *draftState) stack.Layer {
	l := st.layer
	p := make(map[string]any, len(l.Params)+1)
	for k, v := range l.Params {
		p[k] = v
	}
	p["loop"] = d.loop.Load()
	l.Params = p
	return l
}

// rehearsalActive is what the screen's own frame draws while it has a
// draft: the draft by itself, on the rehearsal clock; nothing when it
// can't be drawn yet.
func (u *ui) rehearsalActive(d *showDraft, dst []stack.Active) []stack.Active {
	st := d.load()
	if st == nil || !st.drawable {
		return dst
	}
	return append(dst, stack.Active{Layer: u.rehearsalLayer(d, st), Fade: 1})
}

// draftTopic is the mine topic's draft.
func (u *ui) draftTopic(s *session, d *showDraft, st *draftState) *ShowDraft {
	v := u.app.Current()
	cfg := v.Config
	out := &ShowDraft{Version: draftVersion(st), Show: st.from, Source: st.source, Name: showName(st.spec),
		LengthSet: secs(st.spec.Length), Loop: st.spec.Loop, Hold: st.spec.Holds(), Speed: 1,
		Acts: []ShowDraftAct{}, Cues: []ShowDraftCue{}}
	if st.spec.Speed != nil {
		out.Speed = *st.spec.Speed
	}
	all := showsByID(cfg.ShowsInEffect())
	if st.from != "" {
		saved, ok := all[st.from]
		switch {
		case !ok:
			out.Gone, out.Changed = true, true
		default:
			ver := u.app.ShowCopy(cfg, st.from).Version
			out.Saved = &ShowSavedInfo{Version: ver, Name: showName(saved)}
			out.Moved = ver != st.opened
			out.Changed = showHash(withID(st.spec, st.from)) != showHash(withID(saved, st.from))
		}
	} else {
		out.Changed = true
	}
	if st.prev != nil {
		t := st.undo
		out.Undo = &t
	}
	if st.problem != "" {
		out.Draws = &ShowDraftProblem{Text: st.problem}
	}
	pos := u.rehearsalAt(d, st)
	if !math.IsInf(pos.length, 1) {
		out.Length = pos.length
	}
	paused := d.clock.Paused()
	out.Clock = RehearsalClock{Playing: !paused, At: pos.at, Since: u.app.Clock.Now(), Speed: d.clock.Speed(), Loop: d.loop.Load()}
	if !paused {
		out.Clock.Rate = d.clock.Speed() * pos.rate
	}
	if u.tries.tooMany(s) {
		out.Clock.TooMany = tooManyTryOns
	}
	length := out.Length
	if length == 0 {
		length = math.Inf(1)
	}
	for i, a := range st.spec.Acts {
		at, f := secs(a.At), secs(a.For)
		end := f + at
		if f == 0 {
			end = length
			if i+1 < len(st.spec.Acts) {
				end = secs(st.spec.Acts[i+1].At)
			}
		}
		if math.IsInf(end, 1) {
			end = 0
		}
		out.Acts = append(out.Acts, ShowDraftAct{Key: st.acts[i], Name: a.Name, At: at, For: f, End: end})
	}
	site := u.gens.get(u.app)
	for i, c := range st.spec.Cues {
		at, f := secs(c.At), secs(c.For)
		end := at + f
		if f == 0 {
			end = out.Length
		}
		cue := ShowDraftCue{Key: st.cues[i], Name: cueWords(c), Pattern: c.Effect, At: at, For: f, End: end,
			FadeIn: secs(c.FadeIn), FadeOut: secs(c.FadeOut), Place: c.Target, Blend: cmpOr(c.Blend, "over"), Opacity: 1,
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
		for k, val := range c.Params {
			cue.Settings[k] = val
		}
		cue.Light = u.cueLight(site, all, c, 0)
		out.Cues = append(out.Cues, cue)
	}
	return out
}

// withID is s with id as its id, for comparing a draft with what it was
// opened from.
func withID(s config.Show, id string) config.Show {
	s.ID = id
	return s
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
