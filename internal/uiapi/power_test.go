// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/color"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// powerApp is the large fictional site with every current limit divided
// by div, its UI mounted (the hub is not running: tests drive it), and
// nothing sent anywhere.
func powerApp(t testing.TB, div int, opts ...func(*app.Options)) (*app.App, *ui) {
	t.Helper()
	cfg := t.TempDir()
	if err := os.CopyFS(cfg, os.DirFS("../../examples/fictional-large/config")); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(cfg, "controllers.yaml")
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	b = regexp.MustCompile(`max_ma: (\d+)`).ReplaceAllFunc(b, func(m []byte) []byte {
		n, _ := strconv.Atoi(string(m[len("max_ma: "):]))
		return fmt.Appendf(nil, "max_ma: %d", n/div)
	})
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
	o := app.Options{ConfigDir: cfg, Log: slog.New(slog.DiscardHandler)}
	for _, f := range opts {
		f(&o)
	}
	a, err := app.New(o)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	if err := httpserver.New("", Mount(Options{})).Mount(a); err != nil {
		t.Fatal(err)
	}
	mountedMu.Lock()
	defer mountedMu.Unlock()
	return a, mounted[a]
}

// put puts a look on, at a brightness.
func put(t testing.TB, a *app.App, effect string, params map[string]any, targets ...string) stack.Layer {
	t.Helper()
	l := stack.Layer{Effect: effect, Params: params}
	l.SetPlace(targets, nil)
	l, err := a.Stack.Push(journal.API, l)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

// renderFrames renders frames well after every fade has finished.
func renderFrames(t testing.TB, a *app.App, frames int) {
	t.Helper()
	at := time.Now().Add(time.Minute)
	for i := range frames {
		f := at.Add(time.Duration(i) * 25 * time.Millisecond)
		if err := a.RenderFrame(clock.Frame{Seq: uint64(i + 1), Time: f, T: clock.Seconds(f), Dt: 0.025}); err != nil {
			t.Fatal(err)
		}
	}
}

func lookByID(t *testing.T, h House, id string) HouseLook {
	t.Helper()
	for _, l := range h.Looks {
		if l.ID == id {
			return l
		}
	}
	t.Fatalf("no look %s", id)
	return HouseLook{}
}

func pct(x float64) float64 { return math.Round(x*100) / 100 }

// With the large site's limits forced low, every figure in house is the
// output stage's: each controller's is the lowest scale it applied to the
// controller's lights, and a look on one strip shows its brightness times
// the scale that strip's output got.
func TestDeliveredIsTheOutputStages(t *testing.T) {
	a, u := powerApp(t, 2)
	site := siteOf(t, a)
	white := map[string]any{"color": "#ffffff", "brightness": 0.8}
	all := put(t, a, "solid", white, site.Everything)
	var strip Strip
	for _, st := range site.Strips {
		if st.Condition == "working" && !site.Controllers[st.Controller].Unassigned {
			strip = st
			break
		}
	}
	one := put(t, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.5}, strip.Place)
	renderFrames(t, a, 3)
	h := u.house()
	r := a.Stage().(output.PowerReporter).Power()

	if h.Power == nil {
		t.Fatal("no power figures")
	}
	var held int
	lowest := 1.0
	for _, cp := range h.Power {
		i := slices.IndexFunc(r.Controllers, func(m output.MeterReport) bool { return m.Controller == cp.Controller })
		if i < 0 {
			t.Fatalf("%s is not in the stage's report", cp.Controller)
		}
		m := r.Controllers[i]
		if cp.Delivered != pct(m.Applied) {
			t.Errorf("%s: delivered %v, the stage applied %v", cp.Controller, cp.Delivered, m.Applied)
		}
		var want []int
		if m.MaxMA > 0 && m.Need < atLimit {
			want = append(want, 0)
		}
		for _, o := range r.Outputs {
			if o.Controller == cp.Controller && o.MaxMA > 0 && o.Need < atLimit {
				want = append(want, o.Output)
			}
		}
		if !slices.Equal(cp.AtLimit, want) && !(len(want) == 0 && len(cp.AtLimit) == 0) {
			t.Errorf("%s: at its limit %v, the stage says %v", cp.Controller, cp.AtLimit, want)
		}
		if cp.Delivered < 1 {
			held++
		}
		if site.Controllers[slices.IndexFunc(site.Controllers, func(c Controller) bool { return c.ID == cp.Controller })].Lights > 0 {
			lowest = min(lowest, m.Applied)
		}
	}
	if held == 0 {
		t.Fatal("nothing is held back with the limits forced low")
	}

	// The look on everything: 80% times the lowest scale anywhere.
	la := lookByID(t, h, all.ID)
	if la.Delivered == nil || *la.Delivered != pct(0.8*lowest) || la.Held == nil {
		t.Fatalf("on everything: delivered %v held %+v, want %v", la.Delivered, la.Held, pct(0.8*lowest))
	}
	if *la.Delivered <= 0 || *la.Delivered >= 0.8 {
		t.Errorf("on everything: delivered %v, want between 0 and 80%%", *la.Delivered)
	}
	if la.Held.Reason != "supply" || !strings.HasPrefix(la.Held.Text, "You asked for 80%. ") ||
		!strings.HasSuffix(la.Held.Text, "is at its limit.") && !strings.HasSuffix(la.Held.Text, "are at their limit.") {
		t.Errorf("on everything: %+v", la.Held)
	}

	// The look on one strip: 50% times its output's applied scale.
	c := site.Controllers[strip.Controller]
	var out output.MeterReport
	for _, o := range r.Outputs {
		start := int32(0)
		for _, x := range a.Current().Layout.Controllers {
			if x.ID == c.ID {
				for _, oc := range x.Config.Outputs {
					if oc.Number == o.Output {
						start = x.Base + int32(oc.Start)
					}
				}
			}
		}
		if o.Controller == c.ID && start <= strip.First {
			out = o
		}
	}
	lo := lookByID(t, h, one.ID)
	if lo.Delivered == nil || *lo.Delivered != pct(0.5*out.Applied) {
		t.Errorf("on %s: delivered %v, want 0.5 × %v (%s output %d)", strip.ID, lo.Delivered, out.Applied, c.ID, out.Output)
	}
	if lo.Held == nil || lo.Held.Lights != lo.Place.Lights || len(lo.Held.By) == 0 {
		t.Errorf("on %s: held %+v, %d lights", strip.ID, lo.Held, lo.Place.Lights)
	}
	for _, by := range lo.Held.By {
		if by.Output == 0 && lo.Held.Reason != "supply" {
			t.Errorf("held by a supply with reason %q", lo.Held.Reason)
		}
	}
}

// A look the limit does not hold back shows what it asks for, in whole
// percent, with no line; a look on part of what is held back says so.
func TestDeliveredWhenNotHeld(t *testing.T) {
	a, u := powerApp(t, 1)
	site := siteOf(t, a)
	dim := put(t, a, "solid", map[string]any{"color": "#202020", "brightness": 0.333}, site.Everything)
	off := put(t, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0}, site.Everything)
	renderFrames(t, a, 2)
	h := u.house()
	for _, c := range []struct {
		l    stack.Layer
		want float64
	}{{dim, 0.33}, {off, 0}} {
		l := lookByID(t, h, c.l.ID)
		if l.Delivered == nil || *l.Delivered != c.want || l.Held != nil {
			t.Errorf("look %s: delivered %v held %+v, want %v and no line", l.ID, l.Delivered, l.Held, c.want)
		}
	}
	for _, cp := range h.Power {
		if cp.Delivered != 1 || len(cp.AtLimit) != 0 || cp.AtLimit == nil {
			t.Errorf("%+v, want nothing held back", cp)
		}
	}
}

// Only some of a look's lights held back: the line gives their figure and
// says it is part of the look.
func TestDeliveredForPartOfALook(t *testing.T) {
	a, u := powerApp(t, 2)
	site := siteOf(t, a)
	// Two working strips in different zones; the large site's power group
	// is zone, so a limit in one does not hold back the other.
	var s1, s2 Strip
	for _, st := range site.Strips {
		if st.Condition != "working" || site.Controllers[st.Controller].Unassigned {
			continue
		}
		if s1.ID == "" {
			s1 = st
		} else if st.Zone != s1.Zone {
			s2 = st
			break
		}
	}
	if s2.ID == "" {
		t.Fatal("no two working strips in different zones")
	}
	// A dim look on both, and full white over the first alone.
	part := put(t, a, "solid", map[string]any{"color": "#101010", "brightness": 0.5}, s1.Place, s2.Place)
	put(t, a, "solid", map[string]any{"color": "#ffffff"}, s1.Place)
	renderFrames(t, a, 2)
	l := lookByID(t, u.house(), part.ID)
	if l.Held == nil || l.Held.Lights != s1.Lights || l.Place.Lights != s1.Lights+s2.Lights {
		t.Fatalf("held %+v, %d lights", l.Held, l.Place.Lights)
	}
	if !strings.HasPrefix(l.Held.Text, "You asked for 50%. Part of it shows ") || *l.Delivered >= 0.5 {
		t.Errorf("%q, delivered %v", l.Held.Text, *l.Delivered)
	}
}

func TestHeldText(t *testing.T) {
	for _, c := range []struct {
		part              bool
		supplies, outputs int
		want              string
	}{
		{false, 1, 0, "You asked for 80%. The house shows 66%: the power supply is at its limit."},
		{false, 1, 3, "You asked for 80%. The house shows 66%: the power supply is at its limit."},
		{false, 2, 0, "You asked for 80%. The house shows 66%: the power supplies are at their limit."},
		{true, 1, 0, "You asked for 80%. Part of it shows 66%: the power supply is at its limit."},
		{false, 0, 1, "You asked for 80%. The house shows 66%: a controller's output is at its limit."},
		{false, 0, 2, "You asked for 80%. The house shows 66%: controllers' outputs are at their limit."},
	} {
		if got := heldText(80, 66, c.part, c.supplies, c.outputs); got != c.want {
			t.Errorf("%+v: %q", c, got)
		}
	}
}

// silentStage is an output stage that does not say what it did.
type silentStage struct{}

func (silentStage) Process(clock.Frame, *render.Buffer, []output.Frame) {}

// A stage that does not say what the limit did leaves the figures null,
// never a guess.
func TestDeliveredNotKnown(t *testing.T) {
	a, u := powerApp(t, 4, func(o *app.Options) { o.Stage = silentStage{} })
	site := siteOf(t, a)
	put(t, a, "solid", map[string]any{"color": "#ffffff"}, site.Everything)
	raw, err := json.Marshal(u.house())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"delivered":null,"held":null`) || !strings.HasSuffix(string(raw), `"power":null}`) {
		t.Errorf("house %s", raw)
	}
}

// Delivered brightness reaches screens only when the house is reread: a
// change of the limit alone is not published by an update that did not
// read the house, and the house is read every rereadEvery, so it is sent
// at most twice a second for that. Rereading a house that did not change
// sends nothing.
func TestDeliveredIsPublishedOnlyByTheReread(t *testing.T) {
	if rereadEvery != 500*time.Millisecond {
		t.Fatalf("reread every %v", rereadEvery)
	}
	house, other := 0, 0
	for n := 1; n <= 4; n++ { // two seconds
		ts := rereadTopics(n)
		if slices.Contains(ts, topicHouse) {
			house++
		}
		if slices.Contains(ts, topicStrips) && slices.Contains(ts, topicPresence) {
			other++
		}
	}
	if house != 4 || other != 2 {
		t.Errorf("in two seconds the house is reread %d times and the rest %d, want 4 and 2", house, other)
	}

	a, u := powerApp(t, 2)
	site := siteOf(t, a)
	put(t, a, "solid", map[string]any{"color": "#ffffff"}, site.Everything)
	renderFrames(t, a, 2)
	h := u.hub
	h.mark(allTopics...)
	h.update()
	houseV := func() uint64 { h.mu.Lock(); defer h.mu.Unlock(); return h.topics[topicHouse].v }
	start := houseV()

	// The same frames again: the house is reread and nothing is sent.
	renderFrames(t, a, 2)
	h.mark(topicHouse)
	h.update()
	if houseV() != start {
		t.Fatal("an unchanged house was published again")
	}

	// The limit lets everything through: the stage's scales change with no
	// event. An update for another topic does not carry it.
	stage := a.Stage()
	l := a.Current().Layout
	buf := render.NewBuffer(len(l.Pixels))
	for i := range buf.Pix {
		buf.Pix[i] = color.Color{A: 1}
	}
	stage.Process(clock.Frame{Seq: 100, T: 1e9, Dt: 3600}, buf, output.Frames(l))
	h.mark(topicStrips)
	h.update()
	if houseV() != start {
		t.Fatal("the house was published by an update that did not reread it")
	}
	h.mark(rereadTopics(1)...)
	h.update()
	if houseV() == start {
		t.Fatal("the reread did not publish the new figures")
	}
	for _, l := range u.house().Looks {
		if l.Held != nil {
			t.Errorf("still held back: %+v", l.Held)
		}
	}
}

// BenchmarkHouse builds the house topic on the busy large site with the
// power limit holding it back, with and without the delivered figures.
func BenchmarkHouse(b *testing.B) {
	for _, c := range []struct {
		name  string
		stage bool
	}{{"delivered", true}, {"without", false}} {
		b.Run(c.name, func(b *testing.B) {
			var opts []func(*app.Options)
			if !c.stage {
				opts = append(opts, func(o *app.Options) { o.Stage = silentStage{} })
			}
			a, u := powerApp(b, 2, opts...)
			site := buildSite(a.Current(), a.Effects)
			for i, p := range site.Places[:12] {
				put(b, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.5 + float64(i)/30}, p.ID)
			}
			if c.stage {
				renderFrames(b, a, 2)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				_ = u.house()
			}
		})
	}
}

// Lights are counted per class across runs and spans that cut each other
// anywhere.
func TestPerClass(t *testing.T) {
	s := output.LightScales{Class: []uint16{0, 0, 1, 1, 1, 0, 2, 2}, Scale: []float32{1, 0.5, 0.25}}
	var c runCache
	runs := c.get(s)
	if want := []classRun{{0, 1, 0}, {2, 4, 1}, {5, 5, 0}, {6, 7, 2}}; !slices.Equal(runs, want) {
		t.Fatalf("runs %v", runs)
	}
	n, lights := perClass(s, runs, [][2]int32{{1, 2}, {4, 6}})
	if !slices.Equal(n, []int{2, 2, 1}) || lights != 5 {
		t.Errorf("per class %v, %d lights", n, lights)
	}
}
