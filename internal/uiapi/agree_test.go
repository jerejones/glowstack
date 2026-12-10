// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"maps"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/fakewled"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/output/ddp"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
	"github.com/jerejones/glowstack/internal/uiapi/site"
)

// What the house topic and the light path say must be what the lights are
// sent (reviews 1 to 3 of WP2). The app measures it at the last stage
// before the sink (claim/record.go). This test holds that to:
//
//   - the bytes the fake controllers receive (their frame), for what was
//     sent: the app's own frame loop, through the output stage and a DDP
//     sink, to fakes on loopback;
//   - for what would have been sent otherwise, an oracle that shares none
//     of the measurement's code: frames rendered again by the engine and
//     the compositor at the same instants, with each look removed in
//     turn, and with each look replaced by opaque white (white LED
//     included) and by opaque black, put through a fresh production
//     output stage (output.Pipeline) built from the same config. It is
//     first checked to send what the fakes received.
//
// TestWhatTheHouseSaysIsWhatTheLightsAreSent turns dithering and the power
// limit off, so a frame rendered again is sent exactly as the app sends
// it; it asserts for every look and every light whether the look lit it
// (removing it changes what is sent, and what is sent is lit), whether
// looks above hid it (white or black in its place is sent the same), the
// house's showing, hidden_by, covered cells and amber line, /why?look's
// lit, unknown and dark strips, every strip's lit and unknown lights
// against the fakes; that the dimmer fix says exactly what it sets and
// names only looks on the dimmers it raises (decision 20); and, the fix
// run through the command, that it sets exactly that, is refused as
// "changed" after a look changed, and that every strip then reads as the
// fakes show. TestLitIsWhatTheFakesShow keeps the site's dithering and power
// limit and holds every lit claim to the fakes' bytes.
//
// The looks are solids in every blend (over at full and half strength,
// replace at half, add, max, multiply), black, at brightness 0, at
// strength 0, near the last step of 8 bits, and the white LED alone
// adding; effects that light only some lights (a still chase with gaps,
// over nothing and over its black background; Sparkle), only at some
// times (a chase with long gaps), never (a breath whose top is 0), with
// colors that vary along the strip (a gradient); a composite and a show.
// The site has an RGBW controller with explicit white and an RGB one that
// folds white into RGB. Dimmers at 100%, at 50%, one zone at 0% and the
// whole house at 0%. Some cases take the top look off with a slow fade
// and are measured while it fades out; some stop a fake controller (its
// frames dropped, its health "not answering"). Everything is enumerated.

type agreeKind struct {
	name   string
	effect string
	params func(color string) map[string]any
}

var agreeKinds = []agreeKind{
	{"opaque", "solid", func(c string) map[string]any { return map[string]any{"color": c} }},
	{"half", "solid", func(c string) map[string]any { return map[string]any{"color": c, "opacity": 0.5} }},
	{"replace-half", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "replace", "opacity": 0.5} }},
	{"adds", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "add"} }},
	{"max", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "max"} }},
	{"multiply", "solid", func(c string) map[string]any { return map[string]any{"color": c, "blend": "multiply"} }},
	{"black", "solid", func(string) map[string]any { return map[string]any{"color": "#000000"} }},
	{"zero-brightness", "solid", func(c string) map[string]any { return map[string]any{"color": c, "brightness": 0} }},
	{"zero-strength", "solid", func(c string) map[string]any { return map[string]any{"color": c, "opacity": 0} }},
	{"near-last-step", "solid", func(c string) map[string]any { return map[string]any{"color": c, "brightness": 0.002} }},
	{"white-led-adds", "solid", func(string) map[string]any { return map[string]any{"color": "#000000/ff", "blend": "add"} }},
	{"still-gaps", "chase", func(c string) map[string]any {
		return map[string]any{"colors": []any{c}, "speed": "0 m/s", "width": "0.2 m", "spacing": "1 m", "overlay": true}
	}},
	{"still-gaps-background", "chase", func(c string) map[string]any {
		return map[string]any{"colors": []any{c}, "speed": "0 m/s", "width": "0.2 m", "spacing": "1 m"}
	}},
	{"long-gaps", "chase", func(c string) map[string]any {
		return map[string]any{"colors": []any{c}, "speed": "1 m/s", "width": "0.1 m", "spacing": "30 m", "tail": "0 m", "overlay": true}
	}},
	{"breath-at-zero", "breathe", func(c string) map[string]any { return map[string]any{"color": c, "max": 0} }},
	{"sparkle", "sparkle", func(c string) map[string]any { return map[string]any{"color": c, "density": "20 /m/s"} }},
	{"gradient", "gradient", func(string) map[string]any { return map[string]any{"palette": "Rainbow"} }},
	{"composite", "glitter", func(string) map[string]any { return map[string]any{} }},
	{"show", "evening", func(string) map[string]any { return map[string]any{} }},
}

var agreePlaces = []struct {
	name            string
	targets, except []string
}{
	{"everything", []string{"everything"}, nil},
	{"porch", []string{"porch"}, nil},
	{"part of the eave", []string{"shed-north"}, nil},
	{"everything but the porch", []string{"everything"}, []string{"porch"}},
}

var agreeSchemes = [][]string{{"#ff0000", "#0000ff", "#ffffff"}, {"#ffffff", "#ffffff/ff", "#ff0000"}}

type agreeLook struct{ kind, place int }

type agreeCase struct {
	// n numbers the case: its instants, its looks' seeds, and whether a
	// look is changed before its dimmer fix runs (odd n) follow from it.
	n      int
	looks  []agreeLook // bottom first
	scheme int
	zone   string // a zone at 0%, or ""
	master float64
	half   bool // every zone at 50%
	// fadeOut takes the top look off with a slow fade after the first
	// samples, and measures it fading out.
	fadeOut bool
	// stopped is a fake controller stopped: its frames dropped, its health
	// "not answering".
	stopped string
	// lowFront leaves the whole front zone at 0.1% and the porch at 0%;
	// rememberLow has the porch at 0% after 0.2%, the level a raise
	// restores (review 4 of WP2, M2).
	lowFront, rememberLow bool
}

func (c agreeCase) String() string {
	s := ""
	for i, l := range c.looks {
		s += fmt.Sprintf("[%d %s on %s] ", i, agreeKinds[l.kind].name, agreePlaces[l.place].name)
	}
	s += fmt.Sprintf("colors %v, zone 0%%: %q, house %v", agreeSchemes[c.scheme], c.zone, c.master)
	if c.half {
		s += ", zones at 50%"
	}
	if c.fadeOut {
		s += ", the top taken off fading"
	}
	if c.stopped != "" {
		s += ", " + c.stopped + " stopped"
	}
	if c.lowFront {
		s += ", front at 0.1% and the porch at 0%"
	}
	if c.rememberLow {
		s += ", the porch at 0% after 0.2%"
	}
	return s
}

// lookOn is a look of the kind named on the place named.
func lookOn(kind, place string) agreeLook {
	k := slices.IndexFunc(agreeKinds, func(x agreeKind) bool { return x.name == kind })
	p := slices.IndexFunc(agreePlaces, func(x struct {
		name            string
		targets, except []string
	}) bool {
		return x.name == place
	})
	if k < 0 || p < 0 {
		panic("no look " + kind + " on " + place)
	}
	return agreeLook{k, p}
}

// The cases are the paths through the measurement and what reads it:
// each reaches statements of the uiapi, render, output, engine, effects,
// app and stack packages that no other case here reaches. They were
// chosen by coverage from every pair of the kinds above on three pairs of
// places, under every dimmer setting, with fades and a stopped
// controller, and 67 stacks of three (1,897 cases with the limited
// config's), which reached nothing these do not.

// freeCases run with dithering and the power limit off.
var freeCases = []agreeCase{
	{n: 118, looks: []agreeLook{lookOn("replace-half", "everything"), lookOn("half", "porch")}, zone: "porch", master: 1, stopped: "yard"},
	// No new path, but data the others lack: the gains a light is read at
	// with the front zone at 0.1% and the porch at 0% under a half-strength
	// replace (a misread of the lifted gains passed every other case).
	{n: 144, looks: []agreeLook{lookOn("replace-half", "everything"), lookOn("white-led-adds", "everything")}, zone: "porch", master: 1, lowFront: true},
	{n: 213, looks: []agreeLook{lookOn("adds", "everything"), lookOn("breath-at-zero", "everything")}, scheme: 1, master: 0, stopped: "yard"},
	{n: 1327, looks: []agreeLook{lookOn("white-led-adds", "part of the eave"), lookOn("sparkle", "everything"), lookOn("multiply", "everything")}, master: 1},
}

// limitCases run with the eave's output limited below its idle current.
var limitCases = []agreeCase{
	{n: 102, looks: []agreeLook{lookOn("zero-brightness", "everything"), lookOn("adds", "everything")}, master: 0},
	{n: 109, looks: []agreeLook{lookOn("zero-brightness", "everything"), lookOn("still-gaps-background", "porch")}, zone: "porch", master: 1},
	{n: 147, looks: []agreeLook{lookOn("white-led-adds", "everything"), lookOn("black", "everything")}, zone: "porch", master: 1, rememberLow: true},
	{n: 265, looks: []agreeLook{lookOn("show", "everything"), lookOn("still-gaps", "porch")}, master: 1, half: true},
	{n: 311, looks: []agreeLook{lookOn("zero-brightness", "everything"), lookOn("max", "porch"), lookOn("show", "porch")}, scheme: 1, zone: "porch", master: 1},
	{n: 339, looks: []agreeLook{lookOn("still-gaps", "everything but the porch"), lookOn("gradient", "part of the eave"), lookOn("sparkle", "porch")}, scheme: 1, zone: "porch", master: 1, fadeOut: true},
	{n: 375, looks: []agreeLook{lookOn("show", "porch"), lookOn("replace-half", "part of the eave"), lookOn("adds", "porch")}, scheme: 1, zone: "porch", master: 1, fadeOut: true},
	{n: 379, looks: []agreeLook{lookOn("show", "everything but the porch"), lookOn("composite", "everything but the porch"), lookOn("zero-strength", "porch")}, scheme: 1, zone: "porch", master: 1},
}

// stoppable is the test's sink: the DDP sink to the fakes, which drops the
// frames of a stopped controller and reports it not answering, as the
// health check does once one has stopped.
type stoppable struct {
	*ddp.Sink
	stopped atomic.Pointer[string]
	// lose, when above zero, is how many of the next frames handed to it
	// are lost as a write past its deadline loses one (tests of the rig).
	lose atomic.Int64

	// What became of the frames handed to each controller's sender, by
	// controller (agreeRig.frame): how many were handed over, how many the
	// sender took and how many of those went out whole, whether the last
	// one taken did, and the last frame handed over, to send again. moved
	// is closed and replaced at each frame taken.
	mu     sync.Mutex
	handed map[string]uint64
	took   map[string]uint64
	whole  map[string]uint64
	lastOK map[string]bool
	last   map[string]*output.Frame
	moved  chan struct{}
}

func newStoppable(sink *ddp.Sink) *stoppable {
	s := &stoppable{Sink: sink, handed: map[string]uint64{}, took: map[string]uint64{}, whole: map[string]uint64{},
		lastOK: map[string]bool{}, last: map[string]*output.Frame{}, moved: make(chan struct{})}
	sent := s.taken
	sink.Sent.Store(&sent)
	return s
}

// taken notes what the sender made of a frame it took.
func (s *stoppable) taken(id string, ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.took[id]++
	if ok {
		s.whole[id]++
	}
	s.lastOK[id] = ok
	close(s.moved)
	s.moved = make(chan struct{})
}

func (s *stoppable) Send(f *output.Frame) error {
	if st := s.stopped.Load(); st != nil && *st == f.ID {
		return nil
	}
	s.mu.Lock()
	s.handed[f.ID]++
	s.last[f.ID] = &output.Frame{ID: f.ID, Channels: f.Channels, Data: slices.Clone(f.Data)}
	s.mu.Unlock()
	if s.lose.Load() > 0 {
		s.lose.Add(-1)
		s.taken(f.ID, false)
		return nil
	}
	return s.Sink.Send(f)
}

// outcome waits until controller id's sender has dealt with every frame
// handed to it, and reports whether the last one went out whole, and how
// many went out whole; waited is false when stuck fired first. A frame is
// dealt with when the sender has taken it (and written it, or failed to)
// or when a newer one replaced it before it was taken. Woken by each
// frame taken; a frame replaced is counted when the one that replaced it
// is taken, so nothing else needs waking for.
func (s *stoppable) outcome(id string, stuck <-chan time.Time) (ok bool, whole uint64, waited bool) {
	for {
		s.mu.Lock()
		moved := s.moved
		handed, took, ok, whole := s.handed[id], s.took[id], s.lastOK[id], s.whole[id]
		s.mu.Unlock()
		var coalesced uint64
		for _, st := range s.Sink.Stats() {
			if st.ID == id {
				coalesced = st.Coalesced
			}
		}
		if took+coalesced >= handed {
			return ok, whole, true
		}
		select {
		case <-moved: // the sender has a frame it has not taken: it will take it
		case <-stuck:
			return ok, whole, false
		}
	}
}

// resend hands controller id's last frame to its sender again.
func (s *stoppable) resend(id string) {
	s.mu.Lock()
	f := s.last[id]
	s.mu.Unlock()
	_ = s.Send(f)
}

func (s *stoppable) Health() map[string]output.ControllerHealth {
	yes, no := true, false
	out := map[string]output.ControllerHealth{}
	for _, id := range []string{"shed", "yard"} {
		h := output.ControllerHealth{Reachable: &yes, Sending: true}
		if st := s.stopped.Load(); st != nil && *st == id {
			h.Reachable = &no
		}
		out[id] = h
	}
	return out
}

// agreeRig is the fictional site on a copy of its config, its frame loop
// driven by the test, sending to fakes on loopback.
type agreeRig struct {
	// clock is the app's: the test sets it, so every run draws the same
	// instants.
	clock *clock.Manual
	a     *app.App
	u     *ui
	fakes map[string]*fakewled.Device
	// received records every packet each fake's port was sent, from
	// anyone (account); addrs is each fake's port, by controller, and
	// senders the rig's own sender's address for each port.
	received map[string]*packets
	addrs    map[string]string
	senders  *senders
	holds    map[string]*atomic.Pointer[chan struct{}] // recordingConn.hold, by controller
	// inFrame is the frame being drawn and read (frame's seq), which each
	// packet received is recorded with; seen is, by controller, how many
	// packets its sender had written at the last read (frame).
	inFrame atomic.Uint64
	seen    map[string]uint64
	// waiting, when set (tests of the rig), is called each time shown is
	// about to wait for a fake to show a frame.
	waiting func()
	sink    *stoppable
	cmd     int // commands run (raise)
}

// senders is the rig's own sender's local address for each controller
// port it dialed: the source of every packet the rig sent there.
type senders struct {
	mu    sync.Mutex
	local map[string]string // port → the rig's sender's address
}

// dial is the rig's sink's dial (ddp.Options.Dial): net.Dial, noting the
// connection's own address before anything is written through it.
func (s *senders) dial(network, addr string) (net.Conn, error) {
	c, err := net.Dial(network, addr)
	if err == nil {
		s.mu.Lock()
		s.local[addr] = c.LocalAddr().String()
		s.mu.Unlock()
	}
	return c, err
}

func (s *senders) of(addr string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.local[addr]
}

// patience bounds the rig's waits for one frame: a deadline for a stuck
// sender or a fake that never shows, at which the test says what each
// controller was handed and shown (account); never a measure of speed.
const patience = time.Minute

// packets records every packet one fake's port received, in order;
// checked is how many of them the last read checked (received).
type packets struct {
	mu      sync.Mutex
	recs    []packetRec
	checked int
}

// packetRec is one packet received: from where, during which of the
// rig's frames, and its DDP header (bad when it was not DDP); dropped
// when it was not the rig's sender's, and so never reached the fake.
type packetRec struct {
	from    string
	frame   uint64
	h       ddp.Header
	bad     bool
	dropped bool
}

func (p packetRec) String() string {
	if p.bad {
		return fmt.Sprintf("from %s during frame %d: not DDP", p.from, p.frame)
	}
	s := fmt.Sprintf("from %s during frame %d: seq %d, offset %d, %d bytes, push %v", p.from, p.frame, p.h.Seq, p.h.Offset, p.h.Len, p.h.Push())
	if p.dropped {
		s += ", dropped"
	}
	return s
}

// recordingConn is a fake's port that records each packet it reads, with
// the rig's frame in flight, and hands the fake only the rig's own
// sender's packets (own). A loopback port is anyone's: a fixture that
// streams to a port its own fake has left (the health tests' fleet
// does, to the controllers it skips or stops) streams to whoever is
// given that port next, and a fake counting those frames as the rig's
// is read too early, showing another sender's lights (T-hang, the third
// failure). hold, when set (tests of the rig), holds each packet the
// fake is handed until it is closed.
type recordingConn struct {
	net.PacketConn
	p     *packets
	frame *atomic.Uint64
	own   func() string
	hold  *atomic.Pointer[chan struct{}]
}

func (c recordingConn) ReadFrom(b []byte) (int, net.Addr, error) {
	for {
		n, from, err := c.PacketConn.ReadFrom(b)
		if err != nil {
			return n, from, err
		}
		h, _, perr := ddp.Parse(b[:n])
		rec := packetRec{from: from.String(), frame: c.frame.Load(), h: h, bad: perr != nil, dropped: from.String() != c.own()}
		c.p.mu.Lock()
		c.p.recs = append(c.p.recs, rec)
		c.p.mu.Unlock()
		if rec.dropped {
			continue
		}
		if ch := c.hold.Load(); ch != nil {
			<-*ch
		}
		return n, from, err
	}
}

// received checks what controller id's fake port was sent since the last
// read: every packet from the rig's own sender, and as many as that
// sender wrote. A packet from anyone else, or one written that never
// arrived, makes the frame read untrustworthy, and is said ("" when
// neither happened). Called once the fake has shown the frame, whose
// push is its last packet, so every packet the sender wrote for it was
// read before the frame was shown.
func (r *agreeRig) checkReceived(id string) string {
	own := r.senders.of(r.addrs[id])
	var written uint64
	for _, st := range r.sink.Sink.Stats() {
		if st.ID == id {
			written = st.Packets
		}
	}
	delta := written - r.seen[id]
	r.seen[id] = written
	p := r.received[id]
	p.mu.Lock()
	recs := slices.Clone(p.recs[p.checked:])
	p.checked = len(p.recs)
	p.mu.Unlock()
	var mine uint64
	var other []string
	for _, rec := range recs {
		switch {
		case rec.from == own:
			mine++
		case !rec.dropped:
			other = append(other, rec.String())
		}
	}
	switch {
	case len(other) > 0:
		return fmt.Sprintf("%s's fake was handed %d packets from a sender other than the rig's (%s) since the last read: %v", id, len(other), own, other)
	case mine != delta:
		return fmt.Sprintf("%s's sender (%s) wrote %d packets since the last read; its fake's port received %d", id, own, delta, mine)
	}
	return ""
}

// account says, for each controller, what its sender was handed, took,
// replaced and wrote whole and its errors; what its fake has shown; and
// every sender that wrote to the fake's port, with its packets and
// pushes and the last pushes it sent (sequence and offset). A frame read
// wrong or never shown is told apart by it: a lost write, a packet that
// never arrived, or a frame from a sender other than the rig's.
func (r *agreeRig) account() string {
	var b strings.Builder
	stats := map[string]ddp.Stats{}
	for _, st := range r.sink.Sink.Stats() {
		stats[st.ID] = st
	}
	for _, id := range slices.Sorted(maps.Keys(r.fakes)) {
		r.sink.mu.Lock()
		fmt.Fprintf(&b, "\n%s: handed %d, taken %d, written whole %d, last written whole %v;", id,
			r.sink.handed[id], r.sink.took[id], r.sink.whole[id], r.sink.lastOK[id])
		r.sink.mu.Unlock()
		st := stats[id]
		fmt.Fprintf(&b, " sender: frames %d, coalesced %d, errors %d %q;", st.Frames, st.Coalesced, st.Errors, st.LastError)
		_, fs := r.fakes[id].Frame()
		fmt.Fprintf(&b, " fake: shown %d (1 the rig's own push), packets %d, rejected %d, last from %s; the rig's sender is %s",
			fs.Frames, fs.Packets, fs.Rejected, fs.Source, r.senders.of(r.addrs[id]))
		p := r.received[id]
		p.mu.Lock()
		type from struct {
			packets, pushes, bad, dropped int
			last                          []string
		}
		by := map[string]*from{}
		for _, rec := range p.recs {
			f := by[rec.from]
			if f == nil {
				f = &from{}
				by[rec.from] = f
			}
			f.packets++
			if rec.dropped {
				f.dropped++
			}
			switch {
			case rec.bad:
				f.bad++
			case rec.h.Push():
				f.pushes++
				f.last = append(f.last, fmt.Sprintf("frame %d seq %d at %d", rec.frame, rec.h.Seq, rec.h.Offset))
				if len(f.last) > 3 {
					f.last = f.last[1:]
				}
			}
		}
		p.mu.Unlock()
		for _, src := range slices.Sorted(maps.Keys(by)) {
			f := by[src]
			fmt.Fprintf(&b, "\n  from %s: %d packets (%d dropped, not the rig's), %d pushes, %d not DDP; last pushes %v", src, f.packets, f.dropped, f.pushes, f.bad, f.last)
		}
	}
	return b.String()
}

// configEdit changes one config file of the copy: every match of re to
// to.
type configEdit struct {
	file, re, to string
}

// noDitherNoLimit turns dithering and the power limit off: a frame rendered
// again is sent exactly as the app sends it.
var noDitherNoLimit = []configEdit{{"glowstack.yaml", `dither: true`, "dither: false"}, {"controllers.yaml", `max_ma: \d+`, "max_ma: 0"}}

func newAgreeRig(t *testing.T, dither bool) *agreeRig {
	t.Helper()
	if dither {
		return newAgreeRigWith(t)
	}
	return newAgreeRigWith(t, noDitherNoLimit...)
}

func newAgreeRigWith(t *testing.T, edits ...configEdit) *agreeRig {
	t.Helper()
	cfg := t.TempDir()
	copyTree(t, "../../examples/fictional/config", cfg)
	for _, e := range edits {
		p := filepath.Join(cfg, e.file)
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, regexp.MustCompile(e.re).ReplaceAll(b, []byte(e.to)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	r := &agreeRig{fakes: map[string]*fakewled.Device{}, received: map[string]*packets{}, addrs: map[string]string{},
		senders: &senders{local: map[string]string{}}, seen: map[string]uint64{}, holds: map[string]*atomic.Pointer[chan struct{}]{}, clock: clock.NewManual(time.Unix(1_790_000_000, 0))}
	var targets []ddp.Target
	for _, c := range []fakewled.Config{{Name: "shed", Pixels: 604, Channels: "rgbw"}, {Name: "yard", Pixels: 480, Channels: "rgb"}} {
		p := &packets{}
		hold := &atomic.Pointer[chan struct{}]{}
		d, addr := serveFakeOn(t, c, func(pc net.PacketConn) net.PacketConn {
			port := pc.LocalAddr().String()
			return recordingConn{pc, p, &r.inFrame, func() string { return r.senders.of(port) }, hold}
		})
		r.holds[c.Name] = hold
		r.received[c.Name], r.addrs[c.Name] = p, addr
		// A fake shows every packet until it has seen a push; then only on
		// a push, the frame's last packet. Push one black light first, so
		// a frame is shown only when all of it has arrived, from the first
		// frame on (a frame read early under load, WP3's check).
		typ := byte(ddp.TypeRGB)
		if c.Channels == "rgbw" {
			typ = ddp.TypeRGBW
		}
		d.HandlePacket(ddp.AppendPacket(nil, ddp.FlagVer1|ddp.FlagPush, 0, typ, 0, make([]byte, len(c.Channels))), "rig")
		r.fakes[c.Name] = d
		targets = append(targets, ddp.Target{ID: c.Name, Addr: addr})
	}
	r.sink = newStoppable(ddp.New(targets, ddp.Options{PacketGap: -1, Dial: r.senders.dial}))
	a, err := app.New(app.Options{ConfigDir: cfg, DataDir: t.TempDir(), Log: slog.New(slog.DiscardHandler), Clock: r.clock,
		NewSink: func(*app.App) (output.Sink, error) { return r.sink, nil }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	r.a, r.u = a, mountedUI(t, a)
	return r
}

// frame renders one frame through the app at at, taken as a sample when
// sample is set, and waits for the fakes that are not stopped to show it.
// It returns what each light was sent, by global id (nil for a light on a
// stopped controller).
func (r *agreeRig) frame(t *testing.T, seq uint64, at time.Time, sample bool) [][]byte {
	t.Helper()
	stopped := ""
	if s := r.sink.stopped.Load(); s != nil {
		stopped = *s
	}
	r.inFrame.Store(seq)
	if sample {
		r.u.power.Request()
	}
	if err := r.a.RenderFrame(clock.Frame{Seq: seq, Time: at, T: clock.Seconds(at), Dt: 0.025}); err != nil {
		t.Fatal(err)
	}
	// Wait until each fake has shown this very frame: as many frames as
	// its sender wrote whole, besides the push it was first given. A fake
	// shows a frame on its push packet, its last, so a frame shown is
	// whole. A frame the sender could not write (a write past its
	// deadline on a loaded machine) never reaches the fake, and nothing
	// sends it again: the sink's contract is the newest frame, not every
	// one. So it is sent again here, until it goes out (T-hang: waiting
	// for the fake to show a frame that was lost hung the package).
	// The waits share one deadline (patience); at it the test says what
	// each controller was handed and shown.
	stuck := time.After(patience)
	fail := func(what string) {
		t.Helper()
		t.Fatalf("frame %d: %v on, %s%s", seq, patience, what, r.account())
	}
	for id, d := range r.fakes {
		if id == stopped {
			continue
		}
		ok, whole, waited := r.sink.outcome(id, stuck)
		resent := 0
		for waited && !ok {
			if resent++; resent == 1 {
				t.Logf("frame %d was not written whole to %s: sent again", seq, id)
			}
			r.sink.resend(id)
			ok, whole, waited = r.sink.outcome(id, stuck)
		}
		if !waited {
			fail(fmt.Sprintf("%s's sender has not written the frame (sent again %d times)", id, resent))
		}
		if !r.shown(d, 1+whole, stuck) {
			fail(fmt.Sprintf("%s's fake has not shown the frame", id))
		}
		if msg := r.checkReceived(id); msg != "" {
			t.Fatalf("frame %d: %s%s", seq, msg, r.account())
		}
	}
	l := r.a.Current().Layout
	out := make([][]byte, len(l.Pixels))
	for _, c := range l.Controllers {
		if c.ID == stopped {
			continue
		}
		b, _ := r.fakes[c.ID].Frame()
		ch := len(r.fakes[c.ID].Config().Channels)
		for k := range c.Pixels {
			if (k+1)*ch <= len(b) {
				out[int(c.Base)+k] = b[k*ch : (k+1)*ch]
			}
		}
	}
	return out
}

// shown waits until fake d has shown n frames, woken by each frame it
// shows; false when stuck fires first.
func (r *agreeRig) shown(d *fakewled.Device, n uint64, stuck <-chan time.Time) bool {
	for {
		next := d.Shown()
		if _, st := d.Frame(); st.Frames >= n {
			return true
		}
		if r.waiting != nil {
			r.waiting()
		}
		select {
		case <-next:
		case <-stuck:
			return false
		}
	}
}

func lit8(b []byte) bool { return slices.ContainsFunc(b, func(x byte) bool { return x > 0 }) }

func TestWhatTheHouseSaysIsWhatTheLightsAreSent(t *testing.T) {
	t.Parallel()
	t.Run("no dither, no limit", func(t *testing.T) {
		checkAgreement(t, newAgreeRig(t, false), freeCases, false)
	})
	// The eave's output limited below its idle current, in a power group
	// of each output alone: the limit makes every eave light black,
	// whatever is drawn on it, and nothing else (review 4 of WP2, M1). A
	// limit the content decides is read with the frame's own scale, which
	// a frame rendered again would not keep; TestPowerIsReadFromWhatIsSent
	// covers those against the fakes.
	t.Run("an output at its limit", func(t *testing.T) {
		edits := append(slices.Clone(noDitherNoLimit), configEdit{"glowstack.yaml", `group: global`, "group: output"},
			configEdit{"controllers.yaml", `count: 484, max_ma: 0`, "count: 484, max_ma: 400"})
		checkAgreement(t, newAgreeRigWith(t, edits...), limitCases, true)
	})
}

// checkAgreement runs the cases on r. limited says the config has a power
// limit: a light it alone makes black is read without it, as the light
// path reads it, and its power step names it.
func checkAgreement(t *testing.T, r *agreeRig, cases []agreeCase, limited bool) {
	a, u := r.a, r.u
	g := u.gens.get(a)
	v := g.view
	n := len(v.Layout.Pixels)
	comp := render.NewCompositor(n)
	buf := render.NewBuffer(n)
	stageL, err := output.NewPipeline(v.Layout, v.Config)
	if err != nil {
		t.Fatal(err)
	}
	// The same stage with no limit at all: the stage reads the limits from
	// the layout's controllers, so a copy of the layout carries copies of
	// them with none.
	layU := *v.Layout
	layU.Controllers = slices.Clone(v.Layout.Controllers)
	for i := range layU.Controllers {
		cc := *layU.Controllers[i].Config
		cc.Outputs = slices.Clone(cc.Outputs)
		for k := range cc.Outputs {
			cc.Outputs[k].MaxMA = 0
		}
		if cc.Power != nil {
			pw := *cc.Power
			pw.MaxMA = 0
			cc.Power = &pw
		}
		layU.Controllers[i].Config = &cc
	}
	stageU, err := output.NewPipeline(&layU, v.Config)
	if err != nil {
		t.Fatal(err)
	}
	frames := output.Frames(v.Layout)
	// oracle renders the active looks (top first) at at, with the dimmers
	// given, through the production output stage (with its limit, or with
	// none), and returns what each light would be sent. A look replaced
	// for the oracle has an id of its own, so the engine builds it afresh.
	seqO := uint64(0)
	oracle := func(act []stack.Active, at time.Time, master float32, gain []float32, unlimited ...bool) [][]byte {
		rl := v.Engine.Resolve(act, nil)
		comp.Master, comp.Gain = master, gain
		seqO++
		f := clock.Frame{Seq: seqO, T: clock.Seconds(at), Time: at, Dt: 0.025}
		comp.Render(f, rl, buf)
		stage := stageL
		if len(unlimited) > 0 && unlimited[0] {
			stage = stageU
		}
		stage.Process(f, buf, frames)
		out := make([][]byte, n)
		for _, fr := range frames {
			c := v.Layout.Controllers[fr.Controller]
			for k := range c.Pixels {
				out[int(c.Base)+k] = slices.Clone(fr.Data[k*fr.Channels : (k+1)*fr.Channels])
			}
		}
		return out
	}
	zoneGain := func(zones map[string]float64) []float32 {
		out := make([]float32, n)
		for p := range out {
			out[p] = 1
		}
		for _, z := range v.Config.Dimmers() {
			if lv, ok := zones[z.ID]; ok {
				for _, p := range g.lights.zoneLights[z.ID] {
					out[p] *= float32(lv)
				}
			}
		}
		return out
	}
	solid := func(l stack.Layer, c string) stack.Layer {
		l.Effect, l.Preset, l.Params = "solid", "", map[string]any{"color": c, "fade_in": "0 s", "fade_out": "0 s"}
		return l
	}

	failures, fixesRun, changedRun := 0, 0, 0
	seq := uint64(0)
	for _, c := range cases {
		ci := c.n
		if failures > 40 {
			t.Fatal("too many failures")
		}
		fail := func(format string, args ...any) {
			failures++
			t.Errorf("case %d, %v: %s", ci, c, fmt.Sprintf(format, args...))
		}
		r.sink.stopped.Store(nil)
		a.Stack.Clear(journal.API)
		// Each case at its own fixed instant, and each look with its own
		// fixed seed: every run draws the same frames.
		start := time.Unix(1_790_000_000, 0).Add(time.Duration(ci) * time.Minute)
		r.clock.Set(start)
		a.Stack.Frame(start.Add(time.Hour), nil) // drops what was taken off
		zones := map[string]float64{}
		for _, z := range v.Config.Dimmers() {
			zones[z.ID] = 1
			if c.half {
				zones[z.ID] = 0.5
			}
			if z.ID == c.zone {
				zones[z.ID] = 0
			}
		}
		if c.lowFront {
			zones["front"] = 0.001
		}
		if c.rememberLow {
			setLevels(t, a, c.master, map[string]float64{"porch": 0.002})
		}
		setLevels(t, a, c.master, zones)
		for i, l := range c.looks {
			k := agreeKinds[l.kind]
			params := k.params(agreeSchemes[c.scheme][i])
			params["fade_in"], params["fade_out"] = "0 s", "0 s"
			sl := stack.Layer{Effect: k.effect, Params: params, Seed: uint64(ci*8+i) | 1}
			pl := agreePlaces[l.place]
			sl.SetPlace(pl.targets, pl.except)
			if _, err := a.Stack.Push(journal.API, sl); err != nil {
				t.Fatalf("case %d: %v", ci, err)
			}
		}
		if c.stopped != "" {
			r.sink.stopped.Store(&c.stopped)
		}
		times := []time.Time{start.Add(time.Second), start.Add(1700 * time.Millisecond)}
		if c.fadeOut {
			// The first samples see the whole stack; then the top look is
			// taken off with a ten-second fade, and the samples that count
			// are taken while it fades out.
			for _, at := range times {
				seq++
				r.frame(t, seq, at, true)
				seq++
				r.frame(t, seq, at.Add(25*time.Millisecond), false)
			}
			top := a.Stack.List()[0]
			if _, err := a.Stack.Edit(journal.API, top.ID, func(l *stack.Layer) { l.Params["fade_out"] = "10 s" }); err != nil {
				t.Fatal(err)
			}
			if err := a.Stack.Remove(journal.API, top.ID); err != nil {
				t.Fatal(err)
			}
			times = []time.Time{start.Add(3 * time.Second), start.Add(3700 * time.Millisecond)}
		}
		master32 := float32(c.master)
		gainNow := zoneGain(zones)
		gainAt := func(gain []float32, master float32, p int32) float32 { return master * gain[p] }
		// The gain a light is read at: as it is, but under a dimmer at 0%
		// as if that dimmer were up (the light path names the dimmer).
		readZones := maps.Clone(zones)
		for id, lv := range readZones {
			if lv == 0 {
				readZones[id] = 1
			}
		}
		readMaster := master32
		if readMaster == 0 {
			readMaster = 1
		}
		readGain := zoneGain(readZones)
		var sent [][][]byte // per sample, per light: what the fakes received
		var actives [][]stack.Active
		for _, at := range times {
			seq++
			sent = append(sent, r.frame(t, seq, at, true))
			actives = append(actives, slices.Clone(a.Observed().Active))
			seq++
			r.frame(t, seq, at.Add(25*time.Millisecond), false)
		}
		h, paths := u.houseDetail()
		layers := a.Stack.List()
		// run is the first dimmer fix offered, run at the end of the case.
		type fixRun struct {
			look int
			fix  *WhyFix
			rs   raise
		}
		var run *fixRun
		// The oracle, per sample: what each light would be sent with every
		// look, without each, and with each in white and in black, at the
		// gain it is read at.
		type reading struct {
			fullRead              [][]byte
			without               map[string][][]byte
			white, dark           map[string][][]byte
			whiteAlone, darkAlone map[string][][]byte
		}
		read := func(act []stack.Active, at time.Time, unlimited bool) *reading {
			o := &reading{without: map[string][][]byte{}, white: map[string][][]byte{}, dark: map[string][][]byte{},
				whiteAlone: map[string][][]byte{}, darkAlone: map[string][][]byte{}}
			o.fullRead = oracle(act, at, readMaster, readGain, unlimited)
			for i := range act {
				id := act[i].ID
				o.without[id] = oracle(slices.Delete(slices.Clone(act), i, i+1), at, readMaster, readGain, unlimited)
				w, d := slices.Clone(act), slices.Clone(act)
				w[i].Layer, d[i].Layer = solid(w[i].Layer, "#ffffff/ff"), solid(d[i].Layer, "#000000")
				w[i].ID, d[i].ID = "oracle-white-"+id, "oracle-black-"+id
				o.white[id], o.dark[id] = oracle(w, at, readMaster, readGain, unlimited), oracle(d, at, readMaster, readGain, unlimited)
				// And with the looks above it taken away: what hides a light
				// is above it, never the gain alone.
				o.whiteAlone[id] = oracle(w[i:], at, readMaster, readGain, unlimited)
				o.darkAlone[id] = oracle(d[i:], at, readMaster, readGain, unlimited)
			}
			return o
		}
		// Per sample: the reading through the stage as configured, and,
		// with a limit, through the same stage with none; a light the limit
		// alone makes black is read without it (powerDark).
		type oracleSample struct {
			l, u      *reading
			powerDark []bool
		}
		var or []oracleSample
		for s, act := range actives {
			o := oracleSample{l: read(act, times[s], false), powerDark: make([]bool, n)}
			if limited {
				o.u = read(act, times[s], true)
				for p := range o.powerDark {
					o.powerDark[p] = !lit8(o.l.fullRead[p]) && lit8(o.u.fullRead[p])
				}
			}
			// The oracle sends what the fakes received.
			asIs := oracle(act, times[s], master32, gainNow)
			for p := range asIs {
				if sent[s][p] != nil && !bytes.Equal(sent[s][p], asIs[p]) {
					fail("sample %d, light %d: the fake has %v, the oracle %v", s, p, sent[s][p], asIs[p])
					break
				}
			}
			or = append(or, o)
		}
		pick := func(o oracleSample, p int32) *reading {
			if o.powerDark[p] {
				return o.u
			}
			return o.l
		}
		// powerAll: no sample sent the light lit, and the limit made it
		// black in some.
		powerAll := func(p int32) bool {
			limitedSome := false
			for s, o := range or {
				if sent[s][p] != nil && lit8(sent[s][p]) || gainAt(gainNow, master32, p) == 0 && lit8(o.l.fullRead[p]) {
					return false
				}
				limitedSome = limitedSome || o.powerDark[p]
			}
			return limitedSome
		}
		stoppedLight := func(p int32) bool {
			si := g.lights.strip[p]
			return si >= 0 && c.stopped != "" && g.site.Controllers[g.site.Strips[si].Controller].ID == c.stopped
		}
		// lights reports whether look id lit light p in some sample: removing
		// it changes what is sent there (read at the gain the light path
		// reads it at), and what is sent there is lit.
		lights := func(id string, p int32) bool {
			for _, o := range or {
				rd := pick(o, p)
				if !bytes.Equal(rd.fullRead[p], rd.without[id][p]) && lit8(rd.fullRead[p]) {
					return true
				}
			}
			return false
		}
		for i, l := range layers {
			pix, _ := v.Engine.Pixels(&l)
			lp := paths[i]
			if lp.id != l.ID || !lp.measured() {
				fail("look %d is not measured", i)
				continue
			}
			lightsBy, unknown := 0, 0
			stripLit := map[int32]bool{}
			want := make([]uint8, len(pix))
			coveredN := 0
			for k, p := range pix {
				lit, hidden := lights(l.ID, p), true
				for _, o := range or {
					rd := pick(o, p)
					if !bytes.Equal(rd.white[l.ID][p], rd.dark[l.ID][p]) || bytes.Equal(rd.whiteAlone[l.ID][p], rd.darkAlone[l.ID][p]) {
						hidden = false
					}
				}
				switch {
				case lit:
					want[k] = atNothing
				case hidden:
					want[k] = atCovered
					coveredN++
				default:
					want[k] = atNoLight
				}
				s := g.lights.strip[p]
				switch {
				case stoppedLight(p):
					unknown++
				case lit && gainAt(gainNow, master32, p) > 0 && !powerAll(p):
					lightsBy++
					stripLit[s] = true
				default:
					if _, ok := stripLit[s]; !ok {
						stripLit[s] = false
					}
				}
			}
			for k := range want {
				if lp.rec.At(k) != want[k] {
					fail("look %d, light %d: measured %d, the oracle %d", i, pix[k], lp.rec.At(k), want[k])
					break
				}
			}
			hl := h.Looks[i]
			if want := showingOf(len(pix), coveredN); hl.Showing != want {
				fail("look %d: showing %q, the oracle %q", i, hl.Showing, want)
			}
			if (len(hl.HiddenBy) > 0) != (coveredN > 0) {
				fail("look %d: hidden by %v with %d covered", i, hl.HiddenBy, coveredN)
			}
			_, wantCovered := g.lights.cellsAt(pix, func(k int) uint8 { return want[k] }, true)
			if !slices.Equal(hl.Covered, wantCovered) {
				fail("look %d: covered %v, the oracle %v", i, hl.Covered, wantCovered)
			}
			if (hl.NotShowing == nil) != (lightsBy > 0) {
				fail("look %d: not showing %+v, and it lights %d lights", i, hl.NotShowing, lightsBy)
			}
			if hl.NotShowing != nil && unknown > 0 && hl.NotShowing.Step != stepControllers {
				fail("look %d: %d of its lights not known, and its line is %+v", i, unknown, hl.NotShowing)
			}
			w, _ := u.whyLookIn(g, h, paths, l.ID)
			if w.Lit != lightsBy || w.Unknown != unknown {
				fail("look %d: why says %d lit, %d unknown; the oracle %d lit, %d unknown", i, w.Lit, w.Unknown, lightsBy, unknown)
			}
			var dark []string
			for si, st := range g.site.Strips {
				if lit, seen := stripLit[int32(si)]; seen && !lit {
					dark = append(dark, st.ID)
				}
			}
			if !slices.Equal(w.DarkStrips, dark) && !(len(w.DarkStrips) == 0 && len(dark) == 0) {
				fail("look %d: why's dark strips %v, the oracle's %v", i, w.DarkStrips, dark)
			}
			for _, st := range w.Steps {
				checkFix(t, st)
			}
			// The dimmer fix says exactly what it sets, and the other looks
			// it names are on the dimmers it raises: where they are, never
			// that they will be lit (decision 20).
			if fix := w.Steps[1].Fix; fix != nil && fix.Command == "dimmer.raise" {
				rs := u.raiseFor(liveView{a}, lp.lights, l.ID)
				if want := raiseText(u, rs); fix.Text != want {
					fail("look %d: the fix says %q, it sets %q", i, fix.Text, want)
				}
				for _, al := range fix.AlsoLooks {
					j := slices.IndexFunc(layers, func(x stack.Layer) bool { return x.ID == al.ID })
					if j < 0 || al.ID == l.ID || !onRaised(u, rs, layers[j]) {
						fail("look %d: the fix names %s, not on a dimmer it raises", i, al.ID)
					}
				}
				if strings.Contains(fix.Text+" "+fix.Also, "Lights") || strings.Contains(fix.Also, "dark") {
					fail("look %d: the fix says what will light: %q %q", i, fix.Text, fix.Also)
				}
				if run == nil {
					run = &fixRun{look: i, fix: fix, rs: rs}
				}
			}
		}
		// checkStrips holds every strip's lit and unknown lights, dark
		// strips and first blocking step to what the fakes received in sent.
		checkStrips := func(sent [][][]byte, label string) {
			h, paths := u.houseDetail()
			for si, s := range g.site.Strips {
				lit, unknown := 0, 0
				for p := s.First; p <= s.Last; p++ {
					if stoppedLight(p) {
						unknown++
						continue
					}
					for i := range sent {
						if lit8(sent[i][p]) {
							lit++
							break
						}
					}
				}
				w, _ := u.whyStripIn(g, h, paths, si)
				if w.Lit != lit || w.Unknown != unknown {
					fail("%sstrip %s: why says %d lit, %d unknown; the fakes %d lit, %d unknown", label, s.ID, w.Lit, w.Unknown, lit, unknown)
				}
				if (len(w.DarkStrips) == 1) != (lit == 0 && unknown == 0) {
					fail("%sstrip %s: dark strips %v with %d lit, %d unknown", label, s.ID, w.DarkStrips, lit, unknown)
				}
				if (w.First < 0) != (lit == w.Lights) {
					fail("%sstrip %s: first blocking step %d with %d of %d lit", label, s.ID, w.First, lit, w.Lights)
				}
			}
		}
		checkStrips(sent, "")
		// Run the fix through the command itself, naming the version the
		// fix gives: it sets exactly what it said, and nothing else. In
		// every other case the top look is changed first: the fix is
		// refused as "changed" and raises nothing, and the fix asked for
		// again is run. After it, the house is sampled again and what it
		// says is lit is held to the fakes once more (decision 20: the
		// measured state says what is lit after a fix).
		if run != nil {
			raise := func(look, version string) *ErrorDetail {
				seq++
				_, refused := u.do(context.Background(), "dimmer.raise", commandTable["dimmer.raise"], CommandRequest{ID: fmt.Sprintf("raise-%d-%d", ci, seq)},
					&DimmerRaise{Look: look, Version: version}, fmt.Sprintf("raise-%d-%d", ci, seq), journal.API, u.clock.ms())
				return refused
			}
			lookID, fix, rs := run.fix.Look, run.fix, run.rs
			if ci%2 == 1 {
				top := a.Stack.List()[0]
				if _, err := a.Stack.Edit(journal.API, top.ID, func(l *stack.Layer) { l.Params["brightness"] = 0.5 }); err != nil {
					t.Fatalf("case %d: %v", ci, err)
				}
				before := a.Brightness()
				if refused := raise(lookID, fix.Version); refused == nil || refused.Code != "changed" {
					fail("look %d's fix, a look changed since: %+v", run.look, refused)
				}
				if after := a.Brightness(); after.Master != before.Master || !maps.Equal(after.Zones, before.Zones) {
					fail("look %d's refused fix changed the dimmers", run.look)
				}
				// Until a frame of the house as it is now, what its lights do
				// is not known and no step is blocking; then the fix is given
				// again.
				h2, paths2 := u.houseDetail()
				if w2, ok := u.whyLookIn(g, h2, paths2, lookID); ok && (w2.Lit != 0 || w2.Unknown != w2.Lights) {
					fail("look %d: before a frame of the changed house: %d lit, %d unknown of %d", run.look, w2.Lit, w2.Unknown, w2.Lights)
				}
				for _, when := range []time.Time{times[0].Add(700 * time.Millisecond), times[1].Add(700 * time.Millisecond)} {
					seq++
					r.frame(t, seq, when, true)
					seq++
					r.frame(t, seq, when.Add(25*time.Millisecond), false)
				}
				h2, paths2 = u.houseDetail()
				w2, ok := u.whyLookIn(g, h2, paths2, lookID)
				if !ok || w2.Steps[1].Fix == nil || w2.Steps[1].Fix.Command != "dimmer.raise" {
					fail("look %d: no fix after a look changed", run.look)
					continue
				}
				fix = w2.Steps[1].Fix
				i := slices.IndexFunc(paths2, func(p lookPath) bool { return p.id == lookID })
				rs = u.raiseFor(liveView{a}, paths2[i].lights, lookID)
				changedRun++
			}
			before := a.Brightness()
			if refused := raise(lookID, fix.Version); refused != nil {
				fail("look %d's fix: %+v", run.look, refused)
			}
			after := a.Brightness()
			want := map[string]float64{"": before.Master}
			for z, lv := range before.Zones {
				want[z] = lv
			}
			for _, ch := range rs.changes {
				want[ch.Zone] = ch.Level
			}
			if after.Master != want[""] {
				fail("look %d's fix set the whole house to %v, said %q", run.look, after.Master, fix.Text)
			}
			for z, lv := range after.Zones {
				if lv != want[z] {
					fail("look %d's fix set %s to %v, said %q", run.look, z, lv, fix.Text)
				}
			}
			times2 := []time.Time{times[0].Add(1500 * time.Millisecond), times[1].Add(1500 * time.Millisecond)}
			var sent2 [][][]byte
			for _, when := range times2 {
				seq++
				sent2 = append(sent2, r.frame(t, seq, when, true))
				seq++
				r.frame(t, seq, when.Add(25*time.Millisecond), false)
			}
			checkStrips(sent2, "after the fix, ")
			fixesRun++
		}
	}
	t.Logf("%d stacks, %d fixes run (%d after a look changed)", len(cases), fixesRun, changedRun)
}

// raiseText is what a fix that makes the raise rs says it sets, worked
// out here, not by the code's own formatter (review 8 of WP2, M2): the
// level in percent to four significant figures, as these tests' levels
// have.
func raiseText(u *ui, rs raise) string {
	var parts []string
	for _, ch := range rs.changes {
		parts = append(parts, u.dimmerName(ch.Zone)+" to "+fmt.Sprintf("%.4g%%", ch.Level*100))
	}
	return "Raise " + joinAnd(parts)
}

// onRaised reports whether look l has a light on a dimmer rs raises.
func onRaised(u *ui, rs raise, l stack.Layer) bool {
	pix, _ := u.app.Current().Engine.Pixels(&l)
	g := u.gens.get(u.app)
	for _, ch := range rs.changes {
		if ch.Zone == "" && len(pix) > 0 || site.Overlaps(pix, g.lights.zoneLights[ch.Zone]) {
			return true
		}
	}
	return false
}

// With the site's dithering and power limit, every lit claim is the fakes'
// bytes: a light near the last step of 8 bits is lit in the frames that
// dither it up, at a whole-house dimmer of 1% too, and a white base under
// the white LED adding (folded into RGB on this RGB controller) changes
// nothing sent.
func TestLitIsWhatTheFakesShow(t *testing.T) {
	t.Parallel()
	r := newAgreeRig(t, true)
	a, u := r.a, r.u
	g := u.gens.get(a)
	seq := uint64(0)
	si := slices.IndexFunc(g.site.Strips, func(s Strip) bool { return s.ID == "porch" })
	st := g.site.Strips[si]
	for ci, c := range []struct {
		looks  []map[string]any // bottom first
		master float64
	}{
		{[]map[string]any{{"effect": "solid", "color": "#ffffff", "brightness": 0.001}}, 1},
		{[]map[string]any{{"effect": "solid", "color": "#ffffff", "brightness": 0.01}}, 1},
		{[]map[string]any{{"effect": "solid", "color": "#ffffff"}}, 0.01},
		{[]map[string]any{{"effect": "solid", "color": "#ffffff"}, {"effect": "solid", "color": "#000000/ff", "blend": "add"}}, 1},
		{[]map[string]any{{"effect": "sparkle", "color": "#ffffff", "density": "5 /m/s"}}, 1},
	} {
		a.Stack.Clear(journal.API)
		r.clock.Advance(time.Minute)
		start := r.clock.Now()
		a.Stack.Frame(start.Add(time.Hour), nil)
		setLevels(t, a, c.master, nil)
		for _, l := range c.looks {
			l = maps.Clone(l)
			effect := l["effect"].(string)
			delete(l, "effect")
			l["fade_in"], l["fade_out"] = "0 s", "0 s"
			if _, err := a.Stack.Push(journal.API, stack.Layer{Effect: effect, Params: l, Target: "porch"}); err != nil {
				t.Fatal(err)
			}
		}
		var sent [][][]byte
		for k := range claim.WindowSize {
			at := start.Add(time.Duration(k+1) * 500 * time.Millisecond)
			seq++
			sent = append(sent, r.frame(t, seq, at, true))
			seq++
			r.frame(t, seq, at.Add(25*time.Millisecond), false)
		}
		h, paths := u.houseDetail()
		lit := 0
		for p := st.First; p <= st.Last; p++ {
			for i := range sent {
				if lit8(sent[i][p]) {
					lit++
					break
				}
			}
		}
		w, _ := u.whyStripIn(g, h, paths, si)
		if w.Lit != lit {
			t.Errorf("case %d: why says %d lit; the fakes %d", ci, w.Lit, lit)
		}
		if lit > 0 && len(c.looks) == 1 && h.Looks[0].NotShowing != nil {
			t.Errorf("case %d: the fakes show %d lit, and the look reads %+v", ci, lit, h.Looks[0].NotShowing)
		}
		if len(c.looks) == 2 {
			// The base changes nothing the RGB controller is sent: it lights
			// nothing.
			if base := paths[1]; slices.Contains(base.rec.Ats(), atNothing) {
				t.Errorf("case %d: the white base under the white LED reads as lighting", ci)
			}
		}
		t.Logf("case %d: %d of %d lit", ci, lit, st.Lights)
	}
	setLevels(t, a, 1, nil)
}

// setLevels sets the whole house to master and each zone in zones to its
// level, every other zone to 100%.
func setLevels(t *testing.T, a *app.App, master float64, zones map[string]float64) {
	t.Helper()
	if err := a.SetMaster(journal.API, master); err != nil {
		t.Fatal(err)
	}
	for _, z := range a.Current().Config.Dimmers() {
		lv, ok := zones[z.ID]
		if !ok {
			lv = 1
		}
		if err := a.SetZoneBrightness(journal.API, z.ID, lv); err != nil {
			t.Fatal(err)
		}
	}
}

// showingOf is the oracle's showing for a look of lights lights, covered
// of them hidden.
func showingOf(lights, covered int) string {
	switch {
	case lights == 0:
		return "none"
	case covered == 0:
		return "all"
	case covered >= lights:
		return "hidden"
	}
	return "part"
}

// A frame the sink takes and cannot write (a write past its deadline, as
// on a loaded machine) never reaches its fake; the rig sends it again, so
// a frame is read as shown, and its wait for the fake does not hang on a
// frame nothing will deliver (T-hang).
func TestTheRigSendsAgainAFrameTheSinkLost(t *testing.T) {
	t.Parallel()
	r := newAgreeRigWith(t, noDitherNoLimit...)
	r.put(t, "everything", "#ff0000", nil)
	r.sink.lose.Store(1) // the first frame handed over is lost
	at := r.clock.Now().Add(500 * time.Millisecond)
	sent := r.frame(t, 1, at, false)
	if n := r.sink.lose.Load(); n != 0 {
		t.Fatalf("%d frames still to lose: none was", n)
	}
	// The same frame again, with nothing lost: the fakes show the same.
	again := r.frame(t, 2, at, false)
	if !slices.ContainsFunc(sent, lit8) {
		t.Fatal("nothing lit")
	}
	for id := range sent {
		if !bytes.Equal(sent[id], again[id]) {
			t.Fatalf("light %d is shown %v after a lost frame, %v after one that was not", id, sent[id], again[id])
		}
	}
}

// A loopback port is anyone's: a fixture streaming to a port its own fake
// left reaches whichever fake is given that port next (T-hang, the third
// failure: a black frame read as lit). Here another sender's lit frame
// reaches the yard's fake first, then each packet the fake is handed is
// held until the rig waits for it, so a frame read as soon as the fake's
// count allows is read before the rig's own frame lands. The rig's fakes
// hear only the rig's sender: the read is the rig's black frame, and the
// other sender's packet is recorded, dropped.
func TestTheRigReadsOnlyItsOwnSendersFrames(t *testing.T) {
	t.Parallel()
	r := newAgreeRigWith(t, noDitherNoLimit...)
	r.put(t, "everything", "#000000", nil)
	r.frame(t, 1, r.clock.Now().Add(500*time.Millisecond), false) // the rig's sender has dialed
	other, err := net.Dial("udp", r.addrs["yard"])
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = other.Close() })
	lit := bytes.Repeat([]byte{255}, 480*3)
	if _, err := other.Write(ddp.AppendPacket(nil, ddp.FlagVer1|ddp.FlagPush, 1, ddp.TypeRGB, 0, lit)); err != nil {
		t.Fatal(err)
	}
	// Wait until the yard's port has read the other sender's packet.
	stuck := time.After(patience)
	p := r.received["yard"]
	for got := false; !got; {
		p.mu.Lock()
		got = slices.ContainsFunc(p.recs, func(rec packetRec) bool { return rec.from == other.LocalAddr().String() })
		p.mu.Unlock()
		if !got {
			select {
			case <-stuck:
				t.Fatalf("the other sender's packet never arrived%s", r.account())
			case <-time.After(time.Millisecond): // a recheck, not a deadline
			}
		}
	}
	held := make(chan struct{})
	r.holds["yard"].Store(&held)
	released := false
	release := func() {
		if !released {
			released = true
			close(held)
		}
	}
	t.Cleanup(release)
	r.waiting = release
	sent := r.frame(t, 2, r.clock.Now().Add(time.Second), false)
	l := r.a.Current().Layout
	for _, c := range l.Controllers {
		for k := range c.Pixels {
			if px := sent[int(c.Base)+k]; lit8(px) {
				t.Fatalf("%s light %d is read %v: a frame other than the rig's black one%s", c.ID, k, px, r.account())
			}
		}
	}
	if !strings.Contains(r.account(), "(1 dropped, not the rig's)") {
		t.Errorf("the other sender's packet is not recorded as dropped:%s", r.account())
	}
	if !released {
		t.Error("the rig read the frame without waiting for its fake: the schedule was not the one forced")
	}
}
