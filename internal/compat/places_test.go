// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package compat_test

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/stack"
)

// TestPlacesAcrossVersions checks what each binary makes of a look on
// several places and of a look with part of its place taken off, which
// only this build can make:
//
//   - this build shows the first on both places and, where the part was
//     taken off, the look underneath; /api/v1 reports targets and except
//     beside target; glowctl, old and new, lists both; the old page loads;
//   - OldTag's binary, started on the data folder this build wrote, drops
//     nothing and warns of nothing, and shows each look on its first place
//     (target) alone, ignoring except: the look with part taken off is on
//     the whole of its first place again, and a look taken off what was
//     its first place is on the place it is still on (target moved there). Its /api/v1 replies are this
//     build's without targets and except;
//   - once the old binary has saved over the folder, the sets are gone (it
//     doesn't know them): this build then shows the looks as the old one
//     did, again with no warning.
func TestPlacesAcrossVersions(t *testing.T) {
	if testing.Short() && os.Getenv(RequireEnv) != "1" {
		t.Skip("-short")
	}
	root, newBin, oldBin := binaries(t)
	cfgDir := filepath.Join(root, "examples/fictional/config")
	data := copyData(t, root)

	// state.json as this build writes it: blue underneath on everything,
	// red on porch and yard (not one area), green on the shed less its
	// north face.
	s := stack.New(clock.Real{}, stack.Fades{})
	push := func(color string, targets, except []string) {
		l := stack.Layer{Effect: "solid", Params: map[string]any{"color": color, "fade_in": "0s"}}
		l.SetPlace(targets, except)
		if _, err := s.Push(journal.API, l); err != nil {
			t.Fatal(err)
		}
	}
	push("#0000ff", []string{"everything"}, nil)
	push("#ff0000", []string{"porch", "yard"}, nil)
	push("#00ff00", []string{"shed"}, []string{"shed-north"})
	// On the north face and the porch, then taken off its first place,
	// the north face: target moves to the porch, where it still is.
	push("#ffff00", []string{"shed-north", "porch"}, nil)
	if _, err := s.Edit(journal.API, "4", func(l *stack.Layer) { l.TakeOffArea("shed-north") }); err != nil {
		t.Fatal(err)
	}
	state, err := s.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(data, stack.StateFile), state, 0o644); err != nil {
		t.Fatal(err)
	}

	// A pixel in the middle of each place.
	cfg, err := config.Load(cfgDir, data)
	if err != nil {
		t.Fatal(err)
	}
	lay, err := layout.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	px := map[string]int32{}
	for _, area := range []string{"porch", "yard", "shed-north", "shed-south"} {
		a, ok := lay.Area(area)
		if !ok {
			t.Fatalf("no area %s", area)
		}
		px[area] = a.Pixels[len(a.Pixels)/2]
	}
	// showing says which look is on top at each of those pixels.
	showing := func(srv *server) map[string]string {
		t.Helper()
		out := map[string]string{}
		for area, p := range px {
			deadline := time.Now().Add(10 * time.Second)
			for {
				var reply struct {
					Showing *struct{ Layer string }
					Frame   uint32
				}
				_, body := srv.do(t, srv.api, "GET", "/api/map/pixels/"+itoa(p), "")
				_ = json.Unmarshal([]byte(body), &reply)
				if reply.Showing != nil {
					out[area] = reply.Showing.Layer
					break
				}
				if time.Now().After(deadline) {
					t.Fatalf("no frame at pixel %d: %s", p, body)
				}
				time.Sleep(20 * time.Millisecond)
			}
		}
		return out
	}
	expect := func(who string, got, want map[string]string) {
		t.Helper()
		for area, id := range want {
			if got[area] != id {
				t.Errorf("%s: %s shows look %q, want %q", who, area, got[area], id)
			}
		}
	}
	quiet := func(who string, srv *server) {
		t.Helper()
		if log := srv.logText(); strings.Contains(log, "level=WARN") || strings.Contains(log, "level=ERROR") {
			t.Errorf("%s warned:\n%s", who, log)
		}
	}
	checkOK := func(who, bin string) {
		t.Helper()
		out, err := exec.Command(bin, "--config", cfgDir, "--data", data, "--check").CombinedOutput()
		if err != nil || strings.Contains(string(out), "warning") {
			t.Errorf("%s --check: %v\n%s", who, err, out)
		}
	}

	// This build.
	checkOK("this build", newBin)
	n := start(t, newBin, cfgDir, data)
	newLayers := n.get(t, "/api/v1/layers")
	for _, want := range []string{
		`"target":"porch","targets":["porch","yard"]`,
		`"target":"shed","targets":["shed"],"except":["shed-north"]`,
		`"target":"porch","targets":["porch","shed-north"],"except":["shed-north"]`,
	} {
		if !strings.Contains(compact(newLayers), want) {
			t.Errorf("this build's layers lack %s:\n%s", want, newLayers)
		}
	}
	expect("this build", showing(n), map[string]string{"porch": "4", "yard": "2", "shed-north": "1", "shed-south": "3"})
	// glowctl, old and new, lists every look.
	for who, bin := range map[string]string{"old": oldBin, "new": newBin} {
		out, err := exec.Command(bin, "ctl", "--server", n.api, "layers").CombinedOutput()
		place := map[string]string{"old": "porch", "new": "porch+yard"}[who]
		third := map[string]string{"old": "shed", "new": "shed except shed-north"}[who]
		fourth := map[string]string{"old": "porch", "new": "porch+shed-north except shed-north"}[who]
		if err != nil || !hasRow(string(out), "1", "everything") || !hasRow(string(out), "2", place) || !hasRow(string(out), "3", third) || !hasRow(string(out), "4", fourth) {
			t.Errorf("%s glowctl layers: %v\n%s", who, err, out)
		}
	}
	// The old page loads, with what it reads first.
	for _, path := range []string{"/", "/api/map/geometry", "/api/v1/layers", "/api/v1/presets", "/api/v1/areas"} {
		if got := n.get(t, path); !strings.HasPrefix(got, "200 ") {
			t.Errorf("old page: GET %s → %.200s", path, got)
		}
	}
	devices := map[string]string{}
	for _, z := range []string{"front", "porch"} {
		devices[z] = n.device(t, z, "GET", "/json/state", "")
	}
	// A change, so this binary writes state.json itself.
	n.do(t, n.api, "PATCH", "/api/v1/layers/1", `{"params": {"color": "#0000ff"}}`)
	n.stop(t)
	quiet("this build", n)
	if b, _ := os.ReadFile(filepath.Join(data, stack.StateFile)); !strings.Contains(string(b), `"except"`) {
		t.Fatalf("this build didn't keep the set in state.json:\n%s", b)
	}

	// The old binary on the folder this build wrote.
	checkOK("the old binary", oldBin)
	o := start(t, oldBin, cfgDir, data)
	oldLayers := o.get(t, "/api/v1/layers")
	if got, want := normalize(strings.TrimPrefix(oldLayers, "200 ")), normalize(withoutSets(t, strings.TrimPrefix(newLayers, "200 "))); got != want {
		t.Errorf("the old binary's layers aren't this build's less the sets\nold: %s\nnew: %s", got, want)
	}
	expect("the old binary", showing(o), map[string]string{"porch": "4", "yard": "1", "shed-north": "3", "shed-south": "3"})
	for z, want := range devices {
		if got := o.device(t, z, "GET", "/json/state", ""); got != want {
			t.Errorf("the old binary's WLED state for %s\nold: %s\nnew: %s", z, got, want)
		}
	}
	// The old binary saves over the folder.
	o.do(t, o.api, "PATCH", "/api/v1/layers/1", `{"params": {"color": "#0000ff"}}`)
	o.stop(t)
	quiet("the old binary", o)

	// This build again, after the old one: the sets are gone, nothing else.
	checkOK("this build after the old one", newBin)
	n2 := start(t, newBin, cfgDir, data)
	if got := n2.get(t, "/api/v1/layers"); normalize(strings.TrimPrefix(got, "200 ")) != normalize(strings.TrimPrefix(oldLayers, "200 ")) {
		t.Errorf("this build after the old one\ngot:  %s\nwant: %s", got, oldLayers)
	}
	expect("this build after the old one", showing(n2), map[string]string{"porch": "4", "yard": "1", "shed-north": "3", "shed-south": "3"})
	n2.stop(t)
	quiet("this build after the old one", n2)
}

// withoutSets removes targets and except from a layers reply.
func withoutSets(t *testing.T, reply string) string {
	t.Helper()
	var v struct{ Layers []map[string]any }
	if err := json.Unmarshal([]byte(reply), &v); err != nil {
		t.Fatalf("%v: %s", err, reply)
	}
	for _, l := range v.Layers {
		delete(l, "targets")
		delete(l, "except")
	}
	b, _ := json.Marshal(v)
	return strings.Replace(string(b), `"Layers"`, `"layers"`, 1)
}

// hasRow reports whether glowctl's table has a row with this id and place.
func hasRow(table, id, place string) bool {
	for line := range strings.SplitSeq(table, "\n") {
		cols := strings.Split(line, "  ")
		if len(cols) > 1 && strings.TrimSpace(cols[0]) == id && strings.Contains(line, " "+place+"  ") {
			return true
		}
	}
	return false
}

func itoa(p int32) string {
	b, _ := json.Marshal(p)
	return string(b)
}

// compact is a reply with its JSON compacted, for reading as text.
func compact(reply string) string {
	code, body, _ := strings.Cut(reply, " ")
	buf := new(bytes.Buffer)
	if json.Compact(buf, []byte(body)) != nil {
		return reply
	}
	return code + " " + buf.String()
}
