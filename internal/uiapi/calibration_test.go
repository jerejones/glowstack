// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
)

var eaveMid = map[string]any{"kind": "anchor", "run": "shed-eave", "node": "shed-eave-mid"}

// lit is the shed fake's light i, as RGBW.
func lit(f []byte, i int) [4]byte {
	if len(f) < i*4+4 {
		return [4]byte{}
	}
	return [4]byte(f[i*4 : i*4+4])
}

// A session is idle until started: aiming lights nothing. Started with
// every dimmer at 0%, it lights its own strip and nothing else, outside
// the dimmers; stopped, the house is dark again. The topic is sent only
// to a screen that watches it. (That no command sends a controller
// anything but frames is by construction: the one request Glowstack makes
// of a controller is the health monitor's GET, held by output/health's
// tests and TestHealthWhenAControllerStopsAnswering's.)
func TestCalibrationIsIdleUntilStartedAndLightsOnlyItsStrip(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	r := newRig(t, rigOptions{manual: true, clock: clk, live: true})
	// drawn is what the controllers are sent a moment on.
	drawn := func() map[string][]byte {
		clk.Advance(time.Second)
		return r.frame()
	}
	r.push("everything", "#ff8000")
	sc := r.screen("")
	sc.do("dimmer.set", "", map[string]any{"zone": "", "level": 0}).must(t)
	// The topic goes only to a screen that watches it.
	h := uiFor(r.a).hub
	if b := h.Message(&hub.Sent[*session]{Topics: map[string]uint64{}}, allTopics, 1, &hub.FirstInfo{Session: "x", Screen: "s", Seq: 0}); strings.Contains(string(b), `"calibration":{`) {
		t.Errorf("the calibration topic went to a screen that didn't ask for it")
	}
	session := func() (calibrate.State, bool) {
		var m struct {
			Topics struct {
				Calibration *CalibrationTopic `json:"calibration"`
			} `json:"topics"`
		}
		b := h.Message(&hub.Sent[*session]{Topics: map[string]uint64{}}, []string{topicCalibration}, 1, &hub.FirstInfo{Session: "x", Screen: "s", Seq: 0})
		if err := json.Unmarshal(b, &m); err != nil || m.Topics.Calibration == nil {
			return calibrate.State{}, false
		}
		return m.Topics.Calibration.Session, true
	}
	sc.c.until("the calibration topic", func() bool { _, ok := session(); return ok })

	reply := sc.do("cal.aim", "", map[string]any{"target": eaveMid}).must(t)
	if !strings.Contains(reply.Text, "Aimed") {
		t.Errorf("aim said %q", reply.Text)
	}
	st := r.cal().State()
	if st.Lighting || len(st.Layers) != 0 || st.Target == nil {
		t.Fatalf("aimed: lighting %v, layers %v, target %v", st.Lighting, st.Layers, st.Target)
	}
	mid := st.Cursors[0].Index
	if f := drawn()["shed"]; lit(f, mid) != ([4]byte{}) {
		t.Fatalf("aimed and idle, yet shed:%d = %v", mid, lit(f, mid))
	}

	sc.do("cal.start", "", nil).must(t)
	now := drawn()
	f := now["shed"]
	if lit(f, mid) != ([4]byte{255, 255, 255, 0}) {
		t.Fatalf("started: shed:%d = %v, want the white light at 0%%", mid, lit(f, mid))
	}
	if lit(f, mid+1) != ([4]byte{0, 255, 0, 0}) || lit(f, mid-1) != ([4]byte{255, 0, 0, 0}) {
		t.Errorf("ruler beside the mark: %v %v", lit(f, mid-1), lit(f, mid+1))
	}
	if lit(f, 550) != ([4]byte{}) {
		t.Errorf("the tower (not being measured) shows %v at 0%%", lit(f, 550))
	}
	if y := now["yard"]; len(y) > 0 && strings.Trim(string(y), "\x00") != "" {
		t.Errorf("the yard lit while the shed was calibrated")
	}
	sc.c.until("lighting in the topic", func() bool { s, _ := session(); return s.Lighting && s.StopsAt != nil })

	// Another screen joining does not move the target.
	other := r.screen("Laptop")
	other.do("cal.aim", "", map[string]any{"target": map[string]any{"kind": "anchor", "run": "shed-eave", "node": "shed-sw"}, "if_idle": true}).must(t)
	if got := r.cal().State().Target.Node; got != "shed-eave-mid" {
		t.Errorf("a joining screen moved the target to %s", got)
	}

	sc.do("cal.stop", "", nil).must(t)
	if f := drawn()["shed"]; lit(f, mid) != ([4]byte{}) {
		t.Errorf("stopped, yet shed:%d = %v", mid, lit(f, mid))
	}
	if st := r.cal().State(); st.Lighting || len(st.Layers) != 0 || st.Target == nil {
		t.Errorf("stopped: %+v", st)
	}
}

func (r *rig) cal() *calibrate.Manager { return calibrate.For(r.a) }

// A confirm through the UI is saved, recorded in the history, and taken
// back by cal.undo from another screen: the session's last step, whoever
// made it. The old API (glowctl cal) sees the same session. In practice
// mode nothing is saved.
func TestCalibrationStepsAreTheSessions(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{live: true})
	file := filepath.Join(r.a.Current().Config.DataDir, config.AnchorsFileName)
	before, _ := os.ReadFile(file)
	a, b := r.screen("Phone"), r.screen("Laptop")
	a.do("cal.aim", "", map[string]any{"target": eaveMid}).must(t)
	a.do("cal.start", "", nil).must(t)
	a.do("cal.nudge", "", map[string]any{"by": 3}).must(t)
	reply := a.do("cal.confirm", "", nil).must(t)
	if !strings.Contains(reply.Text, "measured at light") {
		t.Errorf("confirm said %q %s", reply.Text, r.cal().State().Message)
	}
	after, _ := os.ReadFile(file)
	if string(after) == string(before) || !strings.Contains(string(after), "shed-eave-mid") {
		t.Fatalf("anchors.yaml:\n%s", after)
	}
	found := false
	for _, e := range r.history() {
		found = found || e.What == "calibrate" && strings.Contains(e.Text, "Phone")
	}
	if !found {
		t.Errorf("the history has no calibration entry")
	}
	var old struct {
		Target *calibrate.Target `json:"target"`
		Undo   string            `json:"undo"`
	}
	r.do("GET", r.url+"/api/v1/calibration", nil, &old)
	if old.Undo == "" {
		t.Errorf("the old API doesn't see the session's undo")
	}
	b.do("cal.undo", "", nil).must(t)
	if got, _ := os.ReadFile(file); strings.Contains(string(got), "shed-eave-mid") || !strings.Contains(string(got), "shed-sw") {
		t.Errorf("after undo from another screen:\n%s\nwant the measurements of\n%s", got, before)
	}
	b.do("cal.undo", "", nil).refused(t, "nothing_to_undo")
	a.do("cal.stop", "", nil).must(t)

	p := newRig(t, rigOptions{})
	pfile := filepath.Join(p.a.Current().Config.DataDir, config.AnchorsFileName)
	pbefore, _ := os.ReadFile(pfile)
	ps := p.screen("")
	ps.do("cal.start", "", map[string]any{"target": eaveMid}).must(t)
	if got := ps.do("cal.confirm", "", nil).must(t); !strings.Contains(got.Text, "practice") {
		t.Errorf("practice confirm said %q", got.Text)
	}
	if got, _ := os.ReadFile(pfile); string(got) != string(pbefore) {
		t.Errorf("practice mode saved:\n%s", got)
	}
}

// A calibration command tells its listeners itself, so the hub can
// publish its change before the command returns. Its reply is still
// done, at a version that holds the change, never "couldn't confirm it":
// the version before the change is read before the command runs. Here
// cal.start publishes before it returns, every time. It is sent with no
// session, so no screen's own topic is published after it either.
func TestACalibrationPublishedBeforeItReturnsIsConfirmed(t *testing.T) {
	t.Parallel()
	r := newRig(t, rigOptions{manual: true, clock: clock.NewManual(time.Unix(1_790_000_000, 0)), live: true})
	u := r.uiOf()
	cmd := u.commandTable["cal.start"]
	start := cmd.direct
	var pub atomic.Uint64
	cmd.direct = func(x *run, args any) (CommandReply, *ErrorDetail) {
		out, said := start(x, args)
		u.hub.Mark(topicCalibration)
		pub.Store(u.hub.Update())
		return out, said
	}
	u.commandTable["cal.start"] = cmd // before any request reads the table
	before := u.hub.Version()
	reply := r.send("cal.start", CommandRequest{ID: "c1"}, map[string]any{"target": eaveMid}).must(t)
	published := pub.Load()
	if published <= before {
		t.Fatalf("the calibration was not published as it ran: version %d, %d before", published, before)
	}
	if reply.V < published {
		t.Errorf("the reply's version is %d, before the calibration was published at %d", reply.V, published)
	}
	if !r.cal().State().Lighting {
		t.Error("the calibration did not start")
	}
}
