// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"bytes"
	"io/fs"
	"log/slog"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/ctl"
	"github.com/jerejones/glowstack/internal/httpapi"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/scene"
	"github.com/jerejones/glowstack/internal/schedule"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi"
)

// The committed site is the generator's output, byte for byte, and
// nothing else is in its generated folders.
func TestCommittedSiteIsCurrent(t *testing.T) {
	files := generate(options{})
	for name, want := range files {
		got, err := os.ReadFile(filepath.Join("..", filepath.FromSlash(name)))
		if err != nil {
			t.Errorf("%s: %v (run go generate ./examples/fictional-large/...)", name, err)
			continue
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s is stale: run go generate ./examples/fictional-large/...", name)
		}
	}
	root, err := os.ReadDir("..")
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range root {
		if !slices.Contains([]string{"busy.sh", "config", "data", "fake", "gen"}, e.Name()) {
			t.Errorf("%s is not generated; remove it or generate it", e.Name())
		}
	}
	for _, dir := range []string{"config", "data", "fake"} {
		filepath.WalkDir(filepath.Join("..", dir), func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			rel, _ := filepath.Rel("..", p)
			if _, ok := files[filepath.ToSlash(rel)]; !ok {
				t.Errorf("%s is not generated; remove it or generate it", rel)
			}
			return nil
		})
	}
	if fi, err := os.Stat("../busy.sh"); err == nil && fi.Mode()&0o111 == 0 {
		t.Error("busy.sh is not executable")
	}
}

func TestDeterministic(t *testing.T) {
	a, b := generate(options{}), generate(options{})
	for name := range a {
		if !bytes.Equal(a[name], b[name]) {
			t.Errorf("%s differs between two runs", name)
		}
	}
}

// startSite writes the site to a temporary folder and starts an App on it, as
// glowstack --check does.
func startSite(t *testing.T, o options) (*app.App, string) {
	t.Helper()
	dir := t.TempDir()
	if err := write(dir, generate(o)); err != nil {
		t.Fatal(err)
	}
	a, err := app.New(app.Options{ConfigDir: filepath.Join(dir, "config"), DataDir: filepath.Join(dir, "data"),
		Clock: clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)), Log: slog.New(slog.DiscardHandler), Effects: httpapi.RegisterEffects})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	return a, dir
}

// Both forms load with no warnings at all: layout, travels, looks and
// output.
func TestLoadsCleanly(t *testing.T) {
	for _, o := range []options{{}, {bare: true}} {
		a, _ := startSite(t, o)
		var warnings []string
		for _, e := range a.Current().Layout.Warnings {
			warnings = append(warnings, e.Error())
		}
		for _, e := range a.Current().Mappings.Warnings {
			warnings = append(warnings, e.Error())
		}
		warnings = append(warnings, a.PresetWarnings()...)
		warnings = append(warnings, output.Check(a.Current().Layout, a.Ticker.FPS())...)
		warnings = append(warnings, a.Restored...)
		if len(warnings) > 0 {
			t.Errorf("bare=%v: warnings:\n%s", o.bare, strings.Join(warnings, "\n"))
		}
		if a.Current().Layout.Scene == nil {
			t.Errorf("bare=%v: no scene", o.bare)
		}
	}
}

// The site is the worst case the plan asks for.
func TestWorstCase(t *testing.T) {
	a, dir := startSite(t, options{})
	cfg, lay := a.Current().Config, a.Current().Layout
	sc, err := scene.ParseFile(filepath.Join(dir, "config", "site.glb"))
	if err != nil {
		t.Fatal(err)
	}

	// Counts: the worst case the interface is built for.
	if n := len(cfg.Controllers); n != 10 {
		t.Errorf("%d controllers, want 10", n)
	}
	if n := len(cfg.Dimmers()); n != 6 {
		t.Errorf("%d zones, want 6", n)
	}
	if n := len(cfg.Zones); n < 34 {
		t.Errorf("%d places, want at least 34", n)
	}
	if n := len(cfg.Layout.Strips); n < 70 {
		t.Errorf("%d strips, want at least 70", n)
	}
	if n := len(lay.Pixels); n < 27000 || n > 29000 {
		t.Errorf("%d lights, want about 28,000", n)
	}
	edges := map[string]int{}
	for _, e := range cfg.Layout.Edges {
		edges[e.Kind]++
	}
	if edges[config.EdgeGap] == 0 || edges[config.EdgeLink] == 0 {
		t.Errorf("edges %v: want gaps and links", edges)
	}
	if n := len(cfgZone(cfg, "shed").Segments); n < 10 {
		t.Errorf("the shed's device has %d segments, want at least 10", n)
	}

	// Strip conditions: most not wired, one needing repair, one to be
	// replaced, and every strip in the scene.
	conditions := map[string]int{}
	for _, r := range cfg.Layout.Strips {
		sr := sc.Runs[r.ID]
		if sr == nil {
			t.Errorf("run %s is not in the scene", r.ID)
			continue
		}
		conditions[sr.Status]++
	}
	if conditions[inop]*2 <= len(cfg.Layout.Strips) || conditions[repair] != 1 || conditions[replace] != 1 {
		t.Errorf("conditions %v: want most inop, one repair, one replace", conditions)
	}

	// A long strip: four digits of lights, fed by two outputs, with five
	// or more named points along it.
	longStrip := false
	for _, r := range cfg.Layout.Strips {
		named := 0
		for _, l := range sc.Runs[r.ID].Path.Labels {
			if l != "" {
				named++
			}
		}
		if r.Count() >= 1000 && len(r.Outputs) == 2 && named >= 5 {
			longStrip = true
		}
	}
	if !longStrip {
		t.Error("no strip of 1,000 lights or more on two outputs with five named points")
	}

	// Controllers: five light strips, one answers and is idle, three are
	// not started, one stops on request; the fake's flags say the same.
	roles := map[string]int{}
	working := map[string]int{}
	for _, r := range cfg.Layout.Strips {
		if sc.Runs[r.ID].Status != inop {
			working[r.Controller]++
		}
	}
	s := build()
	for _, c := range s.controllers {
		roles[c.role]++
		if lit := working[c.id] > 0; lit != (c.role == lights || c.role == stoppable) {
			t.Errorf("controller %s (%s) has %d strips that are wired", c.id, c.role, working[c.id])
		}
		if sc.Controllers[c.id] == nil {
			t.Errorf("controller %s is not in the scene", c.id)
		}
	}
	if roles[lights] != 5 || roles[idle] != 1 || roles[unstarted] != 3 || roles[stoppable] != 1 {
		t.Errorf("roles %v", roles)
	}
	if got := string(fakeFlags(s)); got != "--skip=shed-side,tower-top,hoops --stoppable=awning\n" {
		t.Errorf("fake flags %q", got)
	}

	// Places: a nested one, two that overlap, and one across zones.
	pix := func(id string) []int32 {
		ar, ok := lay.Area(id)
		if !ok {
			t.Fatalf("no area %s", id)
		}
		return ar.Pixels
	}
	if !within(pix("lower-rings"), pix("tower-rings")) || !within(pix("tower-rings"), pix("tower")) {
		t.Error("lower-rings is not nested in tower-rings in tower")
	}
	for _, pair := range [][2]string{{"shed-south-face", "shed-eave"}, {"tower-crown", "upper-rings"}} {
		a, b := pix(pair[0]), pix(pair[1])
		if !overlaps(a, b) || within(a, b) || within(b, a) {
			t.Errorf("%s and %s don't overlap without one holding the other", pair[0], pair[1])
		}
	}
	for _, id := range []string{"north-fence", "all-gates", "under-the-porch-roof"} {
		in := 0
		for _, z := range cfg.Dimmers() {
			if overlaps(pix(id), pix(z.Area)) {
				in++
			}
		}
		if in < 2 {
			t.Errorf("%s is in %d zones, want it to cross zones", id, in)
		}
	}
	longest := ""
	for _, ar := range cfg.Zones {
		if n := app.Humanize(ar.ID); len(n) > len(longest) {
			longest = n
		}
	}
	if len(longest) < 40 {
		t.Errorf("longest place name %q, want at least 40 characters", longest)
	}

	// Looks: one with a 40-character name, 200 saved, and the shows.
	var saved, long int
	for _, p := range cfg.Presets {
		if p.Saved {
			saved++
		}
		if len(p.Name) == 40 {
			long++
		}
	}
	if saved != 200 || long != 1 {
		t.Errorf("%d saved looks (want 200), %d with a 40-character name (want 1)", saved, long)
	}
	shows := map[string]config.Show{}
	for _, sh := range cfg.Shows {
		shows[sh.ID] = sh
	}
	if m := shows["night-market"]; len(m.Cues) != 3 || shows[m.Cues[0].Effect].ID == "" {
		t.Error("night-market isn't three acts, each a show")
	}
	acts := map[string]bool{}
	for _, c := range shows["almanac"].Cues {
		acts[c.Name[:len("act-00")]] = true
	}
	if len(acts) != 30 {
		t.Errorf("almanac's cues are named for %d acts, want 30", len(acts))
	}
	// And the acts are real (E9a): spans that follow each other.
	if a := shows["almanac"].Acts; len(a) != 30 || a[29].At != "348 s" {
		t.Errorf("almanac has %d acts, want 30 back to back", len(a))
	}
	if a := shows["night-market"].Acts; len(a) != 3 {
		t.Errorf("night-market has %d acts, want 3", len(a))
	}

	// Travels: a flow and every other kind.
	kinds := map[string]bool{}
	for _, m := range cfg.Mappings {
		kinds[m.Kind] = true
	}
	for _, k := range []string{config.KindLocal, config.KindIndex, config.KindAxis, config.KindRadial, config.KindRoute, config.KindPlan, config.KindAngular} {
		if !kinds[k] {
			t.Errorf("no %s travel", k)
		}
	}
	if len(cfg.Flows) < 2 {
		t.Errorf("%d flows", len(cfg.Flows))
	}

	// Calibration: some points measured, more still estimated.
	var measured, estimated int
	for _, r := range lay.Strips {
		for _, an := range r.Anchors {
			switch an.Source {
			case config.SourceMeasured:
				measured++
			case config.SourceEstimated:
				estimated++
			}
		}
	}
	if measured == 0 || estimated <= measured {
		t.Errorf("%d measured and %d estimated calibration points", measured, estimated)
	}
}

// serve puts the API of a on an httptest server.
func serve(t *testing.T, a *app.App) string {
	t.Helper()
	srv := httpserver.New("", httpapi.Mount, uiapi.Mount(uiapi.Options{}))
	if err := srv.Mount(a); err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return ts.URL
}

// runBusy runs the site's busy.sh with a freshly built glowctl against
// url, and returns its exit code and output.
func runBusy(t *testing.T, script, url string) (int, string) {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
	bin := filepath.Join(t.TempDir(), "glowctl")
	if out, err := exec.Command("go", "build", "-o", bin, "github.com/jerejones/glowstack/cmd/glowctl").CombinedOutput(); err != nil {
		t.Fatalf("building glowctl: %v\n%s", err, out)
	}
	cmd := exec.Command("sh", script)
	cmd.Env = append(os.Environ(), "GLOWCTL="+bin, "GLOWSTACK_URL="+url)
	out, err := cmd.CombinedOutput()
	if ee, ok := err.(*exec.ExitError); ok {
		return ee.ExitCode(), string(out)
	} else if err != nil {
		t.Fatal(err)
	}
	return 0, string(out)
}

// busy.sh puts the twelve standard looks on.
func TestBusy(t *testing.T) {
	a, dir := startSite(t, options{})
	if code, out := runBusy(t, filepath.Join(dir, "busy.sh"), serve(t, a)); code != 0 {
		t.Fatalf("busy.sh: exit %d\n%s", code, out)
	}
	layers := a.Stack.List()
	if len(layers) != 12 {
		t.Fatalf("%d layers on; want 12", len(layers))
	}
	byID := map[string]stack.Layer{}
	for _, l := range layers {
		byID[l.ID] = l
	}
	if l := byID["busy-07"]; l.Owner != stack.WLEDOwner("porch", 1) || cfgZone(a.Current().Config, "porch").Segments[1].Area != l.Target {
		t.Errorf("busy-07 is owned by %q on %s, want the porch device's segment 1", l.Owner, l.Target)
	}
	if l := byID[busyTwo.id]; !slices.Equal(l.Targets, []string{"shed", busyTwo.add}) || l.ChangedBy != journal.CLI {
		t.Errorf("%s is on %q, changed by %+v; want the shed and %s, by the command line", busyTwo.id, l.Areas(), l.ChangedBy, busyTwo.add)
	}
	for _, ar := range a.Current().Layout.Areas {
		if sameLights(ar.Pixels, mustPixels(t, a, byID[busyTwo.id])) {
			t.Errorf("%s's two places are one area, %s", busyTwo.id, ar.ID)
		}
	}
	if byID["busy-09"].Lifetime.For == 0 {
		t.Error("busy-09 is not timed")
	}
	if p := presetName(a.Current().Config, byID["busy-01"].Preset); len(p) != 40 {
		t.Errorf("busy-01's name %q isn't 40 characters", p)
	}
	covered, cover := byID["busy-02"], byID["busy-06"]
	ca, _ := a.Current().Layout.Area(covered.Target)
	cb, _ := a.Current().Layout.Area(cover.Target)
	if !within(ca.Pixels, cb.Pixels) {
		t.Errorf("busy-02 on %s isn't covered by busy-06 on %s", covered.Target, cover.Target)
	}
	if blend := presetParam(a.Current().Config, byID["busy-12"].Preset, "blend"); blend != "over" {
		t.Errorf("busy-12 has blend %v, want see-through (over)", blend)
	}
	s := build()
	for _, part := range areaOf(s, byID["busy-05"].Target).parts {
		if part[0] != '@' && s.run(part).status != inop {
			t.Errorf("busy-05 is on %s, which is wired", part)
		}
	}
}

// busy.sh changes nothing on a server that isn't running this site.
func TestBusyRefusesOtherSites(t *testing.T) {
	data := t.TempDir()
	a, err := app.New(app.Options{ConfigDir: "../../fictional/config", DataDir: data,
		Clock: clock.NewManual(time.Date(2026, 1, 1, 18, 0, 0, 0, time.UTC)), Log: slog.New(slog.DiscardHandler), Effects: httpapi.RegisterEffects})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	url := serve(t, a)
	var out, errb bytes.Buffer
	if code := ctl.Main([]string{"--server", url, "push", "porch", "solid", "color=#ff0000"}, &out, &errb); code != 0 {
		t.Fatal(errb.String())
	}
	code, msg := runBusy(t, "../busy.sh", url)
	if code == 0 || !strings.Contains(msg, "nothing changed") {
		t.Errorf("busy.sh on another site: exit %d\n%s", code, msg)
	}
	if n := len(a.Stack.List()); n != 1 {
		t.Errorf("%d layers after the refusal, want the 1 that was on", n)
	}
	if code, _ := runBusy(t, "../busy.sh", "http://127.0.0.1:1"); code == 0 {
		t.Error("busy.sh with no server succeeded")
	}
}

func areaOf(s *site, id string) area {
	for _, a := range s.areas {
		if a.id == id {
			return a
		}
	}
	panic("no area " + id)
}

func presetParam(c *config.Config, id, key string) any {
	for _, p := range c.Presets {
		if p.ID == id {
			return p.Params[key]
		}
	}
	return nil
}

func cfgZone(c *config.Config, id string) config.Zone {
	for _, z := range c.Dimmers() {
		if z.ID == id {
			return *z
		}
	}
	return config.Zone{}
}

func presetName(c *config.Config, id string) string {
	for _, p := range c.Presets {
		if p.ID == id {
			return p.Name
		}
	}
	return ""
}

// within reports whether every pixel of a is in b. Both are sorted.
func within(a, b []int32) bool {
	for _, p := range a {
		if _, ok := slices.BinarySearch(b, p); !ok {
			return false
		}
	}
	return len(a) > 0
}

func overlaps(a, b []int32) bool {
	for _, p := range a {
		if _, ok := slices.BinarySearch(b, p); ok {
			return true
		}
	}
	return false
}

func mustPixels(t *testing.T, a *app.App, l stack.Layer) []int32 {
	t.Helper()
	pix, err := a.Current().Engine.Pixels(&l)
	if err != nil {
		t.Fatal(err)
	}
	return pix
}

func sameLights(a, b []int32) bool {
	a, b = slices.Clone(a), slices.Clone(b)
	slices.Sort(a)
	slices.Sort(b)
	return slices.Equal(a, b)
}

// The schedule (slice E8) loads, and each timed look names a look and a
// place the site has; the bare form has neither it nor a location.
func TestTheSchedule(t *testing.T) {
	a, _ := startSite(t, options{})
	doc, err := schedule.Decode(scheduleJSON())
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range doc.Entries {
		if _, ok := a.Current().Config.Preset(e.Look); !ok {
			t.Errorf("%s: no look %s", e.ID, e.Look)
		}
		if _, ok := a.Current().Layout.Area(e.Place); !ok && a.Current().Config.Places.Group(e.Place) == nil {
			t.Errorf("%s: no place %s", e.ID, e.Place)
		}
	}
	if l := a.Current().Config.Settings.Location; l == nil || l.TimeZone == "" {
		t.Errorf("location: %+v", l)
	}
	files := generate(options{bare: true})
	sections, err := config.SplitLibrary(files["data/"+config.LibraryFileName])
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := sections[config.LibSchedule]; ok || strings.Contains(string(files["config/glowstack.yaml"]), "location") {
		t.Error("the bare form has a schedule or a location")
	}
}
