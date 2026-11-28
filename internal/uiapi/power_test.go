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
	"sync"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
	"github.com/jerejones/glowstack/internal/uiapi/power"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// wireSink keeps the bytes of the last frame sent to each controller: what
// a controller receives.
type wireSink struct {
	mu   sync.Mutex
	data map[int][]byte
	ch   map[int]int
}

func (s *wireSink) Send(f *output.Frame) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data == nil {
		s.data, s.ch = map[int][]byte{}, map[int]int{}
	}
	s.data[f.Controller] = append(s.data[f.Controller][:0], f.Data...)
	s.ch[f.Controller] = f.Channels
	return nil
}

func (s *wireSink) Close() error { return nil }

// red is the red byte a light was last sent, 0 to 1.
func (s *wireSink) red(t testing.TB, a *app.App, px int32) float64 {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	p := a.Current().Layout.Pixels[px]
	d := s.data[int(p.Controller)]
	if d == nil {
		t.Fatalf("nothing sent for light %d", px)
	}
	return float64(d[int(p.Index)*s.ch[int(p.Controller)]]) / 255
}

// powerApp is the large fictional site with every current limit divided
// by div, its UI mounted (the hub is not running: tests drive it), and
// the frames kept by a wireSink instead of being sent anywhere.
func powerApp(t testing.TB, div int, opts ...func(*app.Options)) (*app.App, *ui, *wireSink) {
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
	sink := &wireSink{}
	o := app.Options{ConfigDir: cfg, Sink: sink, Log: slog.New(slog.DiscardHandler)}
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
	return a, uiFor(a), sink
}

// put puts a look on.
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

// frameAt renders one frame at time at.
func frameAt(t testing.TB, a *app.App, seq uint64, at time.Time) {
	t.Helper()
	if err := a.RenderFrame(clock.Frame{Seq: seq, Time: at, T: clock.Seconds(at), Dt: 0.025}); err != nil {
		t.Fatal(err)
	}
}

// sample takes a power sample at time at (two frames, as the sampler
// does) and returns the house built after it.
func sample(t testing.TB, a *app.App, u *ui, at time.Time) Power {
	t.Helper()
	u.power.Request()
	frameAt(t, a, 1, at)
	frameAt(t, a, 2, at.Add(25*time.Millisecond))
	return u.powerTopic()
}

// later is a time when every fade has finished.
func later() time.Time { return time.Now().Add(time.Minute) }

// figures is a look's figures in the power topic; Delivered is nil when
// the topic does not list it.
type figures struct {
	Delivered *float64
	Held      *Held
}

func lookByID(t *testing.T, p Power, id string) figures {
	t.Helper()
	for _, l := range p.Looks {
		if l.ID == id {
			return figures{&l.Delivered, l.Held}
		}
	}
	return figures{}
}

// lightsOfPlaces is the lights of the places, less those of except.
func lightsOfPlaces(t *testing.T, a *app.App, places []string, except ...string) []int32 {
	t.Helper()
	var l stack.Layer
	l.SetPlace(places, except)
	pix, err := a.Current().Engine.Pixels(&l)
	if err != nil {
		t.Fatal(err)
	}
	return pix
}

// sentRange is the lowest and highest drive the lights were sent (white looks:
// the red byte, 0 to 1), the second frame's.
func sentRange(t *testing.T, a *app.App, w *wireSink, lights []int32) (lo, hi float64) {
	t.Helper()
	lo, hi = 1, 0
	for _, px := range lights {
		r := w.red(t, a, px)
		lo, hi = min(lo, r), max(hi, r)
	}
	return lo, hi
}

// near is how close a whole-percent figure must be to the bytes sent: its
// own rounding plus one 8-bit step of dithering.
const near = 0.005 + 1.0/255

// The line a look's screen shows is true of the light the controllers are
// sent: with the dimmers at full or lowered, and on a look that is
// covered, partly covered, at part opacity or fading, where it then says
// nothing it cannot say exactly. The power supply is never blamed for what
// a dimmer or a covering look does.
func TestTheLineIsTrueOfTheLight(t *testing.T) {
	t.Parallel()
	white := func(b float64) map[string]any { return map[string]any{"color": "#ffffff", "brightness": b} }
	ofShed := func(t *testing.T, a *app.App) []int32 { return lightsOfPlaces(t, a, []string{"shed"}) }

	t.Run("plain", func(t *testing.T) {
		a, u, w := powerApp(t, 1)
		l := put(t, a, "solid", white(0.8), "shed")
		h := lookByID(t, sample(t, a, u, later()), l.ID)
		lo, hi := sentRange(t, a, w, ofShed(t, a))
		if h.Held == nil || h.Delivered == nil {
			t.Fatalf("not held back: %+v", h)
		}
		want := fmt.Sprintf("You asked for 80%%. The house shows %d%%: the power supply is at its limit.", int(*h.Delivered*100))
		if h.Held.Text != want || h.Held.Shows != *h.Delivered || hi-lo > 1.0/255 || math.Abs(lo-*h.Delivered) > near {
			t.Errorf("%q (shows %v), the shed was sent %v to %v", h.Held.Text, h.Held.Shows, lo, hi)
		}
		if *h.Delivered >= 0.8 || *h.Delivered <= 0 {
			t.Errorf("delivered %v", *h.Delivered)
		}
	})

	for _, dim := range []string{"house", "zone"} {
		t.Run("half "+dim+" dimmer", func(t *testing.T) {
			a, u, w := powerApp(t, 1)
			var err error
			if dim == "house" {
				err = a.SetMaster(journal.API, 0.5)
			} else {
				err = a.SetZoneBrightness(journal.API, "shed", 0.5)
			}
			if err != nil {
				t.Fatal(err)
			}
			l := put(t, a, "solid", white(0.8), "shed")
			h := lookByID(t, sample(t, a, u, later()), l.ID)
			lo, _ := sentRange(t, a, w, ofShed(t, a))
			if h.Delivered == nil || math.Abs(lo-*h.Delivered) > near {
				t.Fatalf("delivered %v, sent %v", h.Delivered, lo)
			}
			if h.Held == nil {
				t.Fatalf("not held back at %v", *h.Delivered)
			}
			want := fmt.Sprintf("You asked for 80%% and the dimmers leave 40%%. The house shows %d%%: the power supply is at its limit.", int(*h.Delivered*100))
			if h.Held.Text != want {
				t.Errorf("%q, want %q", h.Held.Text, want)
			}
		})
	}

	t.Run("zero dimmer", func(t *testing.T) {
		a, u, w := powerApp(t, 1)
		if err := a.SetMaster(journal.API, 0); err != nil {
			t.Fatal(err)
		}
		l := put(t, a, "solid", white(0.8), "shed")
		h := lookByID(t, sample(t, a, u, later()), l.ID)
		_, hi := sentRange(t, a, w, ofShed(t, a))
		if h.Delivered == nil || *h.Delivered != 0 || h.Held != nil || hi != 0 {
			t.Errorf("delivered %v held %+v, sent up to %v", h.Delivered, h.Held, hi)
		}
	})

	t.Run("covered", func(t *testing.T) {
		a, u, _ := powerApp(t, 1)
		under := put(t, a, "solid", white(0.8), "shed")
		over := put(t, a, "solid", white(0.6), "shed")
		hs := sample(t, a, u, later())
		if h := lookByID(t, hs, under.ID); h.Delivered != nil || h.Held != nil {
			t.Errorf("a covered look: delivered %v held %+v", h.Delivered, h.Held)
		}
		if h := lookByID(t, hs, over.ID); h.Delivered == nil || h.Held == nil {
			t.Errorf("the look over it: %+v", h)
		}
	})

	t.Run("partly covered", func(t *testing.T) {
		a, u, w := powerApp(t, 1)
		site := siteOf(t, a)
		var strip Strip
		for _, st := range site.Strips {
			if st.Zone == "shed" && st.Condition == "working" {
				strip = st
				break
			}
		}
		under := put(t, a, "solid", white(0.8), "shed")
		put(t, a, "solid", white(1), strip.Place)
		h := lookByID(t, sample(t, a, u, later()), under.ID)
		// The lights it shows on: of the shed, not under the look above, on strips that can light (WP21: a light on a
		// strip not wired is given no figure).
		cannot := power.CannotLight(len(a.Current().Layout.Pixels), site)
		var shown []int32
		for _, px := range lightsOfPlaces(t, a, []string{"shed"}, strip.Place) {
			if !cannot[px] {
				shown = append(shown, px)
			}
		}
		lo, _ := sentRange(t, a, w, shown)
		if h.Held == nil || h.Delivered == nil {
			t.Fatalf("not held back: %+v", h)
		}
		if h.Held.Lights != len(shown) || math.Abs(lo-h.Held.Shows) > near ||
			!strings.HasPrefix(h.Held.Text, "You asked for 80%. Part of it shows ") {
			t.Errorf("%d held of %d shown: %q, sent %v", h.Held.Lights, len(shown), h.Held.Text, lo)
		}
	})

	t.Run("part opacity", func(t *testing.T) {
		a, u, _ := powerApp(t, 1)
		l := put(t, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.8, "opacity": 0.25}, "shed")
		if h := lookByID(t, sample(t, a, u, later()), l.ID); h.Delivered != nil || h.Held != nil {
			t.Errorf("at quarter opacity: delivered %v held %+v", h.Delivered, h.Held)
		}
	})

	t.Run("fading in", func(t *testing.T) {
		a, u, _ := powerApp(t, 1)
		l := put(t, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.8, "fade_in": "4s"}, "shed")
		if h := lookByID(t, sample(t, a, u, l.Created.Add(time.Second)), l.ID); h.Delivered != nil || h.Held != nil {
			t.Errorf("a second into its fade: delivered %v held %+v", h.Delivered, h.Held)
		}
		if h := lookByID(t, sample(t, a, u, l.Created.Add(time.Minute)), l.ID); h.Delivered == nil {
			t.Errorf("after its fade: %+v", h)
		}
	})
}

// A look on lights the records say cannot light is given no figure where
// the power limit holds their output back: nothing there shows, so "The
// house shows N%" is not said of them (WP21). A look on a place with
// strips of both kinds is told of the lights that can light, and only of
// those. The limit is forced low, so every output is held.
func TestNoFigureForLightsThatCannotLight(t *testing.T) {
	t.Parallel()
	white := map[string]any{"color": "#ffffff", "brightness": 0.8}
	a, u, _ := powerApp(t, 50)
	site := siteOf(t, a)
	working := func(i int) bool { return site.Strips[i].Condition == ConditionWorking }
	var none, mixed *Place
	for i := range site.Places {
		p := &site.Places[i]
		if p.Everything || len(p.Strips) == 0 {
			continue
		}
		w := 0
		for _, s := range p.Strips {
			if working(s) {
				w++
			}
		}
		if w == 0 && none == nil {
			none = p
		}
		if w > 0 && w < len(p.Strips) && mixed == nil {
			mixed = p
		}
	}
	if none == nil || mixed == nil {
		t.Fatalf("the large site has a place with no strip working (%v) and one with both kinds (%v)", none, mixed)
	}
	l := put(t, a, "solid", white, none.ID)
	hs := sample(t, a, u, later())
	// The state this is for: the place's lights are held back by the stage.
	sc := u.power.Latest().Scales
	px := site.Strips[none.Strips[0]].First
	if sc.Scale[sc.Class[px]] >= power.AtLimit {
		t.Fatalf("%s's lights are not held back (scale %v): the limit is not low enough for this read", none.Name, sc.Scale[sc.Class[px]])
	}
	if h := lookByID(t, hs, l.ID); h.Held != nil || h.Delivered != nil {
		t.Errorf("a look on %s, whose strips cannot light: held %+v, delivered %v", none.Name, h.Held, h.Delivered)
	}

	b, u2, _ := powerApp(t, 50)
	m := put(t, b, "solid", white, mixed.ID)
	h := lookByID(t, sample(t, b, u2, later()), m.ID)
	can := 0
	for _, s := range mixed.Strips {
		if working(s) {
			can += int(site.Strips[s].Last-site.Strips[s].First) + 1
		}
	}
	if h.Held == nil {
		t.Fatalf("a look on %s, partly wired, behind a held limit: no line", mixed.Name)
	}
	// Every light that can light is held, and only those: the line is of them, as of the whole look (no "Part of it").
	if h.Held.Lights != can || !strings.HasPrefix(h.Held.Text, "You asked for 80%. The house shows ") {
		t.Errorf("a look on %s: %d lights held, %d can light: %q", mixed.Name, h.Held.Lights, can, h.Held.Text)
	}
}

// With the large site's limits forced low, each controller's scale is the
// output stage's: the lowest it applied to the controller's lights, and
// its own limits at their limit.
func TestControllerScalesAreTheOutputStages(t *testing.T) {
	t.Parallel()
	a, u, _ := powerApp(t, 2)
	site := siteOf(t, a)
	put(t, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.8}, site.Everything)
	h := sample(t, a, u, later())
	r := a.Stage().(output.PowerReporter).Power()
	if h.Controllers == nil {
		t.Fatal("no power figures")
	}
	held := 0
	for _, cp := range h.Controllers {
		i := slices.IndexFunc(r.Controllers, func(m output.MeterReport) bool { return m.Controller == cp.Controller })
		if i < 0 {
			t.Fatalf("%s is not in the stage's report", cp.Controller)
		}
		m := r.Controllers[i]
		if cp.Scale != math.Round(m.Applied*100)/100 {
			t.Errorf("%s: scale %v, the stage applied %v", cp.Controller, cp.Scale, m.Applied)
		}
		want := []int{}
		if m.MaxMA > 0 && m.Need < power.AtLimit {
			want = append(want, 0)
		}
		for _, o := range r.Outputs {
			if o.Controller == cp.Controller && o.MaxMA > 0 && o.Need < power.AtLimit {
				want = append(want, o.Output)
			}
		}
		if !slices.Equal(cp.AtLimit, want) {
			t.Errorf("%s: at its limit %v, the stage says %v", cp.Controller, cp.AtLimit, want)
		}
		if cp.Scale < 1 {
			held++
		}
	}
	if held == 0 {
		t.Fatal("nothing is held back with the limits forced low")
	}
}

// A look the limit does not hold back shows what it asks for, in whole
// percent, with no line.
func TestDeliveredWhenNotHeld(t *testing.T) {
	t.Parallel()
	a, u, _ := powerApp(t, 1)
	site := siteOf(t, a)
	dim := put(t, a, "solid", map[string]any{"color": "#202020", "brightness": 0.333}, site.Everything)
	h := lookByID(t, sample(t, a, u, later()), dim.ID)
	if h.Delivered == nil || *h.Delivered != 0.33 || h.Held != nil {
		t.Errorf("delivered %v held %+v, want 0.33 and no line", h.Delivered, h.Held)
	}
}

func TestHeldText(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		dimmed            float64
		part              bool
		supplies, outputs int
		want              string
	}{
		{-1, false, 1, 0, "You asked for 80%. The house shows 66%: the power supply is at its limit."},
		{-1, false, 1, 3, "You asked for 80%. The house shows 66%: the power supply is at its limit."},
		{-1, false, 2, 0, "You asked for 80%. The house shows 66%: the power supplies are at their limit."},
		{-1, true, 1, 0, "You asked for 80%. Part of it shows 66%: the power supply is at its limit."},
		{-1, false, 0, 1, "You asked for 80%. The house shows 66%: a controller's output is at its limit."},
		{-1, false, 0, 2, "You asked for 80%. The house shows 66%: controllers' outputs are at their limit."},
		{70, false, 1, 0, "You asked for 80% and the dimmers leave 70%. The house shows 66%: the power supply is at its limit."},
	} {
		if got := power.HeldText(80, c.dimmed, 66, c.part, c.supplies, c.outputs); got != c.want {
			t.Errorf("%+v: %q", c, got)
		}
	}
}

// silentStage is an output stage that does not say what it did.
type silentStage struct{}

func (silentStage) Process(clock.Frame, *render.Buffer, []output.Frame) {}

// A stage that does not say what the limit did, or no sample yet, leaves
// the figures null, never a guess.
func TestDeliveredNotKnown(t *testing.T) {
	t.Parallel()
	for _, quiet := range []bool{true, false} {
		var opts []func(*app.Options)
		if quiet {
			opts = append(opts, func(o *app.Options) { o.Stage = silentStage{} })
		}
		a, u, _ := powerApp(t, 1, opts...)
		site := siteOf(t, a)
		put(t, a, "solid", map[string]any{"color": "#ffffff"}, site.Everything)
		var p Power
		if quiet {
			p = sample(t, a, u, later())
		} else {
			p = u.powerTopic() // no frame yet, so no sample
		}
		raw, _ := json.Marshal(p)
		if string(raw) != `{"looks":[],"controllers":null}` {
			t.Errorf("stage silent %v: power %s", quiet, raw)
		}
	}
}

// hasDelivered reports whether a state message carries a delivered figure:
// the power topic is the only place one is.
func hasDelivered(t testing.TB, raw []byte) bool {
	t.Helper()
	var m struct {
		Topics map[string]json.RawMessage `json:"topics"`
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	for name, topic := range m.Topics {
		if name != topicPower && strings.Contains(string(topic), `"delivered"`) {
			t.Fatalf("topic %s carries a delivered figure: %.200s", name, topic)
		}
	}
	return m.Topics[topicPower] != nil
}

// A brightness drag at frame rate for 3 seconds of simulated time (six of
// the hub's half-second rereads; each further second takes the same path), over
// a pattern the limit holds back: every message two screens are sent is
// counted. House goes out for every change; messages carrying a delivered
// figure go out only when a sample changed it, at most one per half-second
// reread, so at most twice a second.
func TestADragSendsDeliveredAtMostTwiceASecond(t *testing.T) {
	t.Parallel()
	a, u, _ := powerApp(t, 1)
	site := siteOf(t, a)
	var strip Strip
	for _, st := range site.Strips {
		if st.Zone == "shed" && st.Condition == "working" {
			strip = st
			break
		}
	}
	// Breathe on one of the shed's strips at full white: more than its
	// supply gives, by more or less as it breathes.
	id := put(t, a, "breathe", map[string]any{"color": "#ffffff"}, strip.Place).ID
	h := u.hub
	t0 := later()
	sample(t, a, u, t0)
	h.Update()
	screens := []*hub.Sent[*session]{{Topics: map[string]uint64{}}, {Topics: map[string]uint64{}}}
	for i, st := range screens {
		h.Message(st, allTopics, 1, &hub.FirstInfo{Session: fmt.Sprint("x", i), Screen: fmt.Sprint("s", i), Seq: 0})
	}
	const fps, seconds = 40, 3
	frames := fps * seconds
	houses, carrying := make([]int, 2), make([]int, 2)
	perSecond := map[int]int{}
	for i := range frames {
		b := 0.3 + 0.7*float64(i%fps)/fps // a drag, every frame
		if _, err := a.Stack.Edit(journal.API, id, func(l *stack.Layer) { l.Params["brightness"] = b }); err != nil {
			t.Fatal(err)
		}
		if i%(fps/2) == 0 { // the hub's reread, every half second
			u.power.Request()
		}
		frameAt(t, a, uint64(i+3), t0.Add(time.Second+time.Duration(i)*time.Second/fps))
		h.Update()
		for k, st := range screens {
			msg := h.Message(st, allTopics, 1, nil)
			if msg == nil {
				continue
			}
			if strings.Contains(string(msg), `"house":`) {
				houses[k]++
			}
			if hasDelivered(t, msg) {
				carrying[k]++
				if k == 0 {
					perSecond[i/fps]++
				}
			}
		}
	}
	t.Logf("in %d s, each screen: %v house messages, %v carrying a delivered figure", seconds, houses, carrying)
	for k := range screens {
		if houses[k] < frames*9/10 || carrying[k] == 0 || carrying[k] > 2*seconds {
			t.Errorf("screen %d: %d house messages, %d carrying a delivered figure in %d s", k, houses[k], carrying[k], seconds)
		}
	}
	for sec, n := range perSecond {
		if n > 2 {
			t.Errorf("second %d: %d messages carried a delivered figure", sec, n)
		}
	}
}

// BenchmarkHouse builds the house topic on the busy large site with the
// power limit holding it back, as an event does between samples: with the
// sample's figures, and with a stage that says nothing.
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
			a, u, _ := powerApp(b, 2, opts...)
			busy(b, a)
			sample(b, a, u, later())
			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				_ = u.house()
			}
		})
	}
}

// BenchmarkPowerFigures computes the figures from one sample of the busy
// large site: what the first house built after each sample pays, twice a
// second.
func BenchmarkPowerFigures(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	sample(b, a, u, later())
	st := site.Build(a.Current(), a.Effects, buildTravels)
	p := u.power.Latest()
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = p.ComputeFigures(st)
	}
}

// busy puts 12 looks on the large site's first 12 places.
func busy(b testing.TB, a *app.App) {
	st := site.Build(a.Current(), a.Effects, buildTravels)
	for i, p := range st.Places[:12] {
		put(b, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.5 + float64(i)/30}, p.ID)
	}
}
