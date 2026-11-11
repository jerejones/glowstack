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
	mountedMu.Lock()
	defer mountedMu.Unlock()
	return a, mounted[a], sink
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
func sample(t testing.TB, a *app.App, u *ui, at time.Time) House {
	t.Helper()
	u.power.request()
	frameAt(t, a, 1, at)
	frameAt(t, a, 2, at.Add(25*time.Millisecond))
	return u.house()
}

// later is a time when every fade has finished.
func later() time.Time { return time.Now().Add(time.Minute) }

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
		shown := lightsOfPlaces(t, a, []string{"shed"}, strip.Place)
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

// With the large site's limits forced low, each controller's scale is the
// output stage's: the lowest it applied to the controller's lights, and
// its own limits at their limit.
func TestControllerScalesAreTheOutputStages(t *testing.T) {
	a, u, _ := powerApp(t, 2)
	site := siteOf(t, a)
	put(t, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.8}, site.Everything)
	h := sample(t, a, u, later())
	r := a.Stage().(output.PowerReporter).Power()
	if h.Power == nil {
		t.Fatal("no power figures")
	}
	held := 0
	for _, cp := range h.Power {
		i := slices.IndexFunc(r.Controllers, func(m output.MeterReport) bool { return m.Controller == cp.Controller })
		if i < 0 {
			t.Fatalf("%s is not in the stage's report", cp.Controller)
		}
		m := r.Controllers[i]
		if cp.Scale != math.Round(m.Applied*100)/100 {
			t.Errorf("%s: scale %v, the stage applied %v", cp.Controller, cp.Scale, m.Applied)
		}
		want := []int{}
		if m.MaxMA > 0 && m.Need < atLimit {
			want = append(want, 0)
		}
		for _, o := range r.Outputs {
			if o.Controller == cp.Controller && o.MaxMA > 0 && o.Need < atLimit {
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
	a, u, _ := powerApp(t, 1)
	site := siteOf(t, a)
	dim := put(t, a, "solid", map[string]any{"color": "#202020", "brightness": 0.333}, site.Everything)
	h := lookByID(t, sample(t, a, u, later()), dim.ID)
	if h.Delivered == nil || *h.Delivered != 0.33 || h.Held != nil {
		t.Errorf("delivered %v held %+v, want 0.33 and no line", h.Delivered, h.Held)
	}
}

func TestHeldText(t *testing.T) {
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
		if got := heldText(80, c.dimmed, 66, c.part, c.supplies, c.outputs); got != c.want {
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
	for _, quiet := range []bool{true, false} {
		var opts []func(*app.Options)
		if quiet {
			opts = append(opts, func(o *app.Options) { o.Stage = silentStage{} })
		}
		a, u, _ := powerApp(t, 1, opts...)
		site := siteOf(t, a)
		put(t, a, "solid", map[string]any{"color": "#ffffff"}, site.Everything)
		var h House
		if quiet {
			h = sample(t, a, u, later())
		} else {
			h = u.house() // no frame yet, so no sample
		}
		raw, _ := json.Marshal(h)
		if !strings.Contains(string(raw), `"delivered":null,"held":null`) || !strings.HasSuffix(string(raw), `"power":null}`) {
			t.Errorf("stage silent %v: house %s", quiet, raw)
		}
	}
}

// powerFields is what of the house the power figures are: each look's
// delivered and held, and house.power.
func powerFields(h *House) string {
	var b strings.Builder
	for _, l := range h.Looks {
		raw, _ := json.Marshal([]any{l.ID, l.Delivered, l.Held})
		b.Write(raw)
	}
	raw, _ := json.Marshal(h.Power)
	b.Write(raw)
	return b.String()
}

// A brightness drag at 120 changes a second, over a moving pattern the
// limit holds back, at frame rate: house is published for every change,
// and the delivered figures change only at a sample, so at most twice a
// second.
func TestADragDoesNotPublishDeliveredFaster(t *testing.T) {
	a, u, _ := powerApp(t, 1)
	site := siteOf(t, a)
	// Breathe over the shed, and over two of its strips: the shed's supply
	// holds them back, by a little more or less as they breathe.
	places := []string{"shed"}
	for _, st := range site.Strips {
		if st.Zone == "shed" && len(places) < 3 {
			places = append(places, st.Place)
		}
	}
	var ids []string
	for i, p := range places {
		l := put(t, a, "breathe", map[string]any{"color": "#ffffff", "brightness": 0.6 + float64(i)/10}, p)
		ids = append(ids, l.ID)
	}
	h := u.hub
	t0 := later()
	sample(t, a, u, t0)
	h.update()
	st := sent{topics: map[string]uint64{}}
	h.message(&st, allTopics, 1, &firstInfo{"x", "s1"})
	first := u.house()
	last := powerFields(&first)
	const rate, seconds = 120, 1.5
	houses, changes, samples := 0, 0, 0
	for i := range int(rate * seconds) {
		b := 0.3 + 0.6*float64(i%rate)/rate
		if _, err := a.Stack.Edit(journal.API, ids[0], func(l *stack.Layer) { l.Params["brightness"] = b }); err != nil {
			t.Fatal(err)
		}
		if i%(rate/2) == 0 { // the hub's reread, every half second
			u.power.request()
			samples++
		}
		frameAt(t, a, uint64(i+3), t0.Add(time.Second+time.Duration(i)*time.Second/rate))
		h.update()
		msg := h.message(&st, allTopics, 1, nil)
		if msg == nil {
			continue
		}
		var m StateMessage
		if err := json.Unmarshal(msg, &m); err != nil {
			t.Fatal(err)
		}
		if m.Topics.House == nil {
			continue
		}
		houses++
		if f := powerFields(m.Topics.House); f != last {
			changes++
			last = f
		}
	}
	if houses < int(rate*seconds)*9/10 {
		t.Errorf("house was published %d times for %v changes", houses, rate*seconds)
	}
	t.Logf("%d house messages, %d changes of the figures, %d samples", houses, changes, samples)
	if changes == 0 || changes > samples {
		t.Errorf("the delivered figures changed %d times in %v s, with %d samples", changes, seconds, samples)
	}
}

// The same through a real socket on the running program: a drag at about
// 120 changes a second for 1.5 s while the frame loop and the hub run on
// their own clocks. House is received for the changes, and its delivered
// figures change no more often than the half-second samples allow.
func TestADragOnTheSocket(t *testing.T) {
	r := newRig(t, rigOptions{})
	r.clear()
	id := r.push("shed", "#ffffff")
	c := r.dial(r.session(SessionRequest{}).Session)
	c.first()
	start := time.Now()
	for i := 0; time.Since(start) < 1500*time.Millisecond; i++ {
		b := 0.3 + 0.6*float64(i%120)/120
		if _, err := r.a.Stack.Edit(journal.API, id, func(l *stack.Layer) { l.Params["brightness"] = b }); err != nil {
			t.Fatal(err)
		}
		time.Sleep(8 * time.Millisecond)
	}
	elapsed := time.Since(start)
	time.Sleep(100 * time.Millisecond) // the last messages on their way
	c.mu.Lock()
	defer c.mu.Unlock()
	houses, changes, last := 0, 0, ""
	for _, s := range c.states[1:] {
		if s.at.Before(start) || s.msg.Topics.House == nil {
			continue
		}
		houses++
		if f := powerFields(s.msg.Topics.House); f != last {
			if last != "" {
				changes++
			}
			last = f
		}
	}
	// A sample at each half-second tick in the window, and one asked for
	// just before it that lands inside.
	bound := int((elapsed+100*time.Millisecond)/rereadEvery) + 2
	t.Logf("%d house messages in %v, the figures changed %d times (at most %d)", houses, elapsed, changes, bound)
	if houses < 20 || changes > bound {
		t.Errorf("%d house messages in %v, the figures changed %d times (at most %d)", houses, elapsed, changes, bound)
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
	site := buildSite(a.Current(), a.Effects)
	u.power.mu.Lock()
	p := u.power.latest
	u.power.mu.Unlock()
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		_ = lookPower(p)
		_ = controllerPower(p.scales, site)
	}
}

// busy puts 12 looks on the large site's first 12 places.
func busy(b *testing.B, a *app.App) {
	site := buildSite(a.Current(), a.Effects)
	for i, p := range site.Places[:12] {
		put(b, a, "solid", map[string]any{"color": "#ffffff", "brightness": 0.5 + float64(i)/30}, p.ID)
	}
}

// BenchmarkSampleOnTheFrameLoop is what a sample costs the frame loop, in
// its two frames: reading the compositor, then the stage's scales. It is
// paid twice a second; every other frame pays one atomic load.
func BenchmarkSampleOnTheFrameLoop(b *testing.B) {
	a, u, _ := powerApp(b, 2)
	busy(b, a)
	sample(b, a, u, later())
	s := u.power
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		s.request()
		s.onFrame(clock.Frame{}, nil) // the frame it is asked in
		s.onFrame(clock.Frame{}, nil) // the next
	}
}
