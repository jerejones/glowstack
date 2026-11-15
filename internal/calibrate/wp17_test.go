// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package calibrate

import (
	"errors"
	"fmt"
	"github.com/jerejones/glowstack/internal/journal"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/config"
)

// What two screens see (WP17): each press names what its screen showed
// (Expect), and the server orders them. The second of two presses made on
// the same view is refused "changed" and does nothing, so a corner is
// never confirmed twice, a mark is never saved where the person did not
// see it, Undo never takes back a step its screen did not show, and a
// Start from a screen that showed the session idle never moves a session
// another screen has lit.
func TestASecondScreensPressOnAnOldViewDoesNothing(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	phone, desk := f.m.As(screenA), f.m.As(screenB)

	// Both show the session idle, aimed at the shed's middle corner.
	st := f.ok(phone.Aim(eaveMid, AimOptions{}))
	shown := *st.Target
	idle := Call{By: screenB.By, Expect: &Expect{Idle: true, Target: &shown}}
	st = f.ok(f.m.As(Call{By: screenA.By, Expect: &Expect{Idle: true, Target: &shown}}).Start(&shown))
	if !st.Lighting {
		t.Fatal("the phone's Start lit nothing")
	}
	// The desk pressed Start on its idle view: refused, the session as the phone left it.
	if _, err := f.m.As(idle).Start(&gate); !isCode(err, "changed") {
		t.Fatalf("the desk's Start on an idle view that is lighting now: %v, want changed", err)
	}
	if st := f.m.State(); st.Target == nil || !sameTarget(*st.Target, shown) {
		t.Fatalf("the desk's refused Start moved the ruler to %v", st.Target)
	}

	// Both show light n; the phone confirms it, the desk's confirm of the same corner arrives second.
	n := f.m.State().Cursors[0].Light
	saw := Call{By: screenB.By, Expect: &Expect{Target: &shown, Light: n}}
	f.ok(f.m.As(Call{By: screenA.By, Expect: &Expect{Target: &shown, Light: n}}).Confirm(ConfirmOptions{}))
	file := f.file()
	if _, err := f.m.As(saw).Confirm(ConfirmOptions{}); !isCode(err, "changed") {
		t.Fatalf("the desk's confirm of a corner already confirmed: %v, want changed", err)
	}
	if f.file() != file || len(f.m.State().Progress) == 0 || f.m.State().UndoStep != 1 {
		t.Fatalf("the second confirm wrote or stepped: undo step %d", f.m.State().UndoStep)
	}

	// A mark moved by another screen since: a confirm naming the old light is refused.
	st = f.m.State()
	if st.Target == nil {
		t.Fatal("the walk ended after one corner")
	}
	next, at := *st.Target, st.Cursors[st.Side].Light
	f.ok(desk.Nudge(-1, 1))
	if _, err := f.m.As(Call{By: screenA.By, Expect: &Expect{Target: &next, Light: at}}).Confirm(ConfirmOptions{}); !isCode(err, "changed") {
		t.Fatalf("a confirm of light %d after the mark moved: %v, want changed", at, err)
	}

	// Undo names the step it showed: after another step, the old name is refused.
	step := f.m.State().UndoStep
	f.ok(desk.Skip())
	if _, err := f.m.As(Call{By: screenA.By, Expect: &Expect{Step: step}}).Undo(UndoOptions{}); !isCode(err, "changed") {
		t.Fatalf("Undo of step %d after a newer one: %v, want changed", step, err)
	}
	newest := f.m.State().UndoStep
	if newest == step {
		t.Fatal("the skip made no step")
	}
	f.ok(f.m.As(Call{By: screenA.By, Expect: &Expect{Step: newest}}).Undo(UndoOptions{}))
}

// A save holds no lock the session's readers or its tick take (K1's
// review, N1; decision 25): with the write held at the disk, a screen's
// read and the tick both return, and say a save is on its way; the save
// then completes. The planted defect (change keeping the session's lock)
// fails at the read.
func TestASaveHoldsNothingTheSessionsReadersWaitFor(t *testing.T) {
	f := newFixture(t, exampleDir+"/data", nil)
	op := f.m.As(screenA)
	f.ok(op.Aim(eaveMid, AimOptions{}))
	f.ok(op.Start(nil))
	at, release := make(chan struct{}), make(chan struct{})
	hook := func() {
		close(at)
		<-release
	}
	writeHook.Store(&hook)
	t.Cleanup(func() { writeHook.Store(nil) })
	saved := make(chan error, 1)
	go func() {
		_, err := op.Confirm(ConfirmOptions{})
		saved <- err
	}()
	<-at // the save is at the disk, with the data gate held
	writeHook.Store(nil)
	read := make(chan State, 1)
	go func() {
		_ = f.m.Keep()
		read <- f.m.State()
	}()
	select {
	case st := <-read:
		if !st.Writing || !st.Lighting || st.Target == nil || !sameTarget(*st.Target, eaveMid) {
			t.Errorf("read during the save: writing %v, lighting %v, target %v; want the session as before the call, writing", st.Writing, st.Lighting, st.Target)
		}
	case <-time.After(10 * time.Second): // names a hang; nothing waits on it when the code is right
		close(release)
		t.Fatal("the session's read waited for a save held at the disk")
	}
	close(release)
	if err := <-saved; err != nil {
		t.Fatal(err)
	}
	if st := f.m.State(); st.Writing || st.UndoStep == 0 {
		t.Fatalf("after the save: writing %v, undo step %d", st.Writing, st.UndoStep)
	}
}

// A hand edit of anchors.yaml that a reload has read is kept by the next
// save (the save starts from the config the reload published); one that no
// reload has read is never written over: the save is refused and the
// file left as the hand left it (decision 16).
func TestAHandEditIsNeverWrittenOver(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	op := f.m.As(screenA)
	path := filepath.Join(f.data, config.AnchorsFileName)
	f.ok(op.Aim(eaveMid, AimOptions{}))
	f.ok(op.Start(nil))
	f.ok(op.Confirm(ConfirmOptions{}))
	if !strings.Contains(f.file(), "shed-eave-mid") {
		t.Fatalf("the corner was not saved:\n%s", f.file())
	}

	// shed-sw moved by hand, read by a reload: the next save keeps it.
	b, _ := os.ReadFile(path)
	if !strings.Contains(string(b), "offset: 186,") {
		t.Fatalf("the example's shed-sw is not at 186:\n%s", b)
	}
	if err := os.WriteFile(path, []byte(strings.Replace(string(b), "offset: 186,", "offset: 190,", 1)), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := f.app.Reload(); err != nil {
		t.Fatal(err)
	}
	f.ok(op.Undo(UndoOptions{}))
	if got := f.file(); strings.Contains(got, "shed-eave-mid") || !strings.Contains(got, "offset: 190,") {
		t.Fatalf("Undo after a hand edit read by a reload: want the corner gone and shed-sw at 190:\n%s", got)
	}

	// A hand edit no reload has read: refused, and the file is the hand's.
	f.ok(op.Aim(eaveMid, AimOptions{}))
	f.ok(op.Start(nil))
	hand := []byte("schema: 1\n# the owner's own, not read yet\n")
	if err := os.WriteFile(path, hand, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := op.Confirm(ConfirmOptions{}); !isCode(err, "file_changed") {
		t.Fatalf("a save over a hand edit no reload read: %v, want file_changed", err)
	}
	if got, _ := os.ReadFile(path); string(got) != string(hand) {
		t.Fatalf("the hand edit was written over:\n%s", got)
	}
}

// A screen names its point by its subject's key (PointOf); a press whose
// point is no longer the session's is refused "changed". A strip's end
// opened from a corner returns there on "No change" (Skip), saving nothing.
func TestAPointIsReadAndAnEndReturnsWhereItWasOpened(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	key := "anchor|shed-eave|shed-eave-mid||||walk"
	got, from, ok := PointOf(key)
	if !ok || !sameTarget(got, eaveMid) || from != "walk" {
		t.Fatalf("PointOf(%q) = %v %q %v", key, got, from, ok)
	}
	if _, _, ok := PointOf("none"); ok {
		t.Fatal("none read as a point")
	}
	op := f.m.As(screenA)
	f.ok(op.Aim(eaveMid, AimOptions{}))
	f.ok(op.Start(nil))
	file := f.file()
	end := Target{Kind: KindEnd, Run: "shed-eave", End: EndLast}
	f.ok(op.Aim(end, AimOptions{From: "corner"}))
	if _, err := f.m.As(Call{By: screenB.By, Expect: &Expect{Point: key}}).Confirm(ConfirmOptions{}); !isCode(err, "changed") {
		t.Fatalf("a confirm naming the corner while the end is shown: %v, want changed", err)
	}
	st := f.ok(f.m.As(Call{By: screenA.By, Expect: &Expect{Point: "end|shed-eave||last|||corner"}}).Skip())
	if st.Target == nil || !sameTarget(*st.Target, eaveMid) || !st.Lighting {
		t.Fatalf("No change on the end: back on %v, lighting %v; want the corner it was opened from", st.Target, st.Lighting)
	}
	if f.file() != file {
		t.Fatal("No change on the end wrote the file")
	}
}

// Ending the light never waits on a save (review 1, M3): with a confirm's
// write held at the disk, the lease running out (by the test's clock) and
// an explicit Stop each end the light at once, and the house is dark at
// 0%; the save then completes, keeps its measurement, and neither relights
// the ruler or the flash nor undoes the stop.
func TestEndingTheLightNeverWaitsOnASave(t *testing.T) {
	for _, how := range []string{"the lease", "Stop", "Stop, then the save refused at its rename"} {
		t.Run(how, func(t *testing.T) {
			f := newFixture(t, exampleDir+"/data", nil)
			f.atZero()
			op := f.m.As(screenA)
			f.ok(op.Aim(eaveMid, AimOptions{}))
			f.ok(op.Start(nil))
			f.frame()
			if f.dark() {
				t.Fatal("started, yet nothing lit")
			}
			at, release := make(chan struct{}), make(chan struct{})
			hook := func() {
				close(at)
				<-release
			}
			writeHook.Store(&hook)
			saved := make(chan error, 1)
			refuse := how != "Stop" && how != "the lease"
			asked := 0
			late := errors.New("late at the rename")
			go func() {
				// The command's deadline, asked at the rename (after the disk): missed there when this case refuses.
				_, err := f.m.As(Call{By: screenA.By, Check: func() error {
					asked++
					if refuse && asked >= 1 {
						return late
					}
					return nil
				}}).Confirm(ConfirmOptions{})
				saved <- err
			}()
			<-at
			writeHook.Store(nil)
			ended := make(chan State, 1)
			go func() {
				if how != "the lease" {
					st, _ := f.m.As(screenB).Stop()
					ended <- st
					return
				}
				f.clock.Advance(Lease + time.Second)
				_ = f.m.Keep()
				ended <- f.m.State()
			}()
			select {
			case st := <-ended:
				if st.Lighting {
					t.Fatalf("%s while a save was held: still lighting", how)
				}
			case <-time.After(10 * time.Second): // names a hang; nothing waits on it when the code is right
				close(release)
				<-saved
				t.Fatalf("%s waited for a save held at the disk", how)
			}
			f.frame()
			if !f.dark() {
				t.Fatalf("%s while a save was held: the ruler still shows", how)
			}
			close(release)
			err := <-saved
			if refuse != (err != nil) {
				t.Fatalf("the save after %s: %v", how, err)
			}
			f.frame()
			st := f.m.State()
			if st.Lighting || !f.dark() {
				t.Fatalf("the save finished after %s relit: lighting %v, dark %v", how, st.Lighting, f.dark())
			}
			if refuse {
				if strings.Contains(f.file(), "shed-eave-mid") {
					t.Fatalf("a save refused at its rename wrote:\n%s", f.file())
				}
				return
			}
			if !strings.Contains(f.file(), "shed-eave-mid") {
				t.Fatalf("the save completed after %s lost its measurement:\n%s", how, f.file())
			}
		})
	}
}

// A press names the session's revision its screen showed (review 1, M4):
// two screens on the same view, the second's press arrives after the
// first's and is refused "changed", with no write, no step and no flash.
// The target may be the same before and after (a corner opened from
// progress stays the target; a gap measured twice), or come back to it.
func TestASecondPressOnTheSameViewIsRefusedByItsRevision(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	phone := f.m.As(screenA)
	both := func() (Call, Call) {
		rev := f.m.State().Rev
		return Call{By: screenA.By, Expect: &Expect{Rev: rev}}, Call{By: screenB.By, Expect: &Expect{Rev: rev}}
	}
	// stale runs a press made on an old view: refused "changed", with the file, the Undo step and the flash (where
	// and until when it was set) exactly as they were frozen before it (review 2, N3).
	stale := func(what string, press func() error) {
		t.Helper()
		f.m.mu.Lock()
		flash := flashText(f.m.flash)
		f.m.mu.Unlock()
		file, steps := f.file(), f.m.State().UndoStep
		if err := press(); !isCode(err, "changed") {
			t.Fatalf("%s: %v, want changed", what, err)
		}
		f.m.mu.Lock()
		after := flashText(f.m.flash)
		f.m.mu.Unlock()
		if f.file() != file || f.m.State().UndoStep != steps || after != flash {
			t.Fatalf("%s wrote, stepped or flashed", what)
		}
	}
	call := func(c Call, fn func(Op) (State, error)) func() error {
		return func() error {
			_, err := fn(f.m.As(c))
			return err
		}
	}

	// The same corner opened from progress: it stays the target after the first confirm.
	f.ok(phone.Aim(eaveMid, AimOptions{From: "progress"}))
	f.ok(phone.Start(nil))
	a, b := both()
	f.ok(f.m.As(a).Confirm(ConfirmOptions{}))
	if st := f.m.State(); st.Target == nil || !sameTarget(*st.Target, eaveMid) {
		t.Fatalf("a corner from progress moved on to %v", st.Target)
	}
	stale("the desk's confirm of the same progress corner", call(b, func(o Op) (State, error) { return o.Confirm(ConfirmOptions{}) }))

	// A gap: the phone saves 1.5 m; the desk's old view of it then confirms 1.3 m.
	f.ok(phone.Aim(gate, AimOptions{From: "progress"}))
	a, b = both()
	f.ok(f.m.As(a).Confirm(ConfirmOptions{Length: "1.5 m"}))
	stale("an old view's length for a gap just measured", call(b, func(o Op) (State, error) { return o.Confirm(ConfirmOptions{Length: "1.3 m"}) }))
	if !strings.Contains(f.file(), "1.5") {
		t.Fatalf("the phone's 1.5 m is not saved:\n%s", f.file())
	}

	// Measure all again, pressed on two screens at once: the second is refused.
	a, b = both()
	f.ok(f.m.As(a).Pass("shed-eave"))
	stale("a second Measure all again", call(b, func(o Op) (State, error) { return o.Pass("shed-eave") }))
	f.ok(phone.Stop())

	// Revisited: the desk shows the corner; the phone saves it again; the desk's press on its old view is refused.
	f.ok(phone.Aim(eaveMid, AimOptions{From: "progress"}))
	f.ok(phone.Start(nil))
	a, b = both()
	f.ok(f.m.As(a).Nudge(-1, 1))
	f.ok(phone.Confirm(ConfirmOptions{}))
	stale("the desk's light out on its old view of a corner saved since", call(b, func(o Op) (State, error) { return o.Out(false) }))
	stale("the desk's skip on its old view", call(b, func(o Op) (State, error) { return o.Skip() }))
}

// A Start names the idle view it was pressed on (WP17 review 2, M1): after
// another screen's Start and the lease running out, the session is idle
// again, but at another revision, and the old Start is refused.
func TestAStartFromBeforeTheLeaseRanOutIsRefused(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	shown := f.m.State().Rev
	if shown == 0 {
		t.Fatal("the revision is 0, which a press uses for not asked")
	}
	f.ok(f.m.As(screenA).Start(&eaveMid))
	f.clock.Advance(Lease + time.Second)
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	if f.m.State().Lighting {
		t.Fatal("the lease did not end the light")
	}
	if _, err := f.m.As(Call{By: screenB.By, Expect: &Expect{Idle: true, Rev: shown}}).Start(&eaveMid); !isCode(err, "changed") {
		t.Fatalf("a Start from the idle view before: %v, want changed", err)
	}
	if f.m.State().Lighting {
		t.Fatal("the old Start lit")
	}
}

// "That light works after all" outside the walk (the Strips detail; WP17,
// N2): a light recorded as out is listed in its strip's progress, by its
// number along the strip and its controller index, and the config's figure
// again for that one light takes the record back, with the step's words.
func TestALightRecordedOutIsListedAndTakenBackOutsideTheWalk(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	op := f.m.As(screenA)
	f.ok(op.Aim(eaveMid, AimOptions{}))
	st := f.ok(op.Start(nil))
	light, idx, ctl := st.Cursors[0].Light, st.Cursors[0].Index, st.Cursors[0].Controller
	f.ok(op.Out(false))
	var out []OutLight
	for _, p := range f.m.State().Strips {
		if p.Run == eaveMid.Run {
			out = p.Out
		}
	}
	if len(out) != 1 || out[0].Light != light || out[0].Index != idx || out[0].Controller != ctl {
		t.Fatalf("the strip's lights out: %+v, want light %d (%s:%d)", out, light, ctl, idx)
	}
	f.ok(op.Stop())
	st = f.ok(f.m.As(screenB).Forget(&Target{Kind: KindDead, Controller: ctl, Indices: []int{idx}}))
	if st.Done == nil || st.Done.Text != fmt.Sprintf("Light %s on Shed eave works after all", lightText(light)) {
		t.Fatalf("the line: %v", st.Done)
	}
	for _, p := range st.Strips {
		if p.Run == eaveMid.Run && len(p.Out) != 0 {
			t.Fatalf("still listed as out: %+v", p.Out)
		}
	}
	if deadAt(f.app.Current().Layout, ctl, idx) {
		t.Fatal("the light is still recorded as out")
	}
}

// Who else is on the session (the desk's chip; N2): a screen whose press
// changed it is listed for ten minutes; a refused press lists nobody.
func TestTheScreensThatPressedAreListedForTenMinutes(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	f.ok(f.m.As(screenA).Aim(eaveMid, AimOptions{}))
	if _, err := f.m.As(Call{By: screenB.By, Expect: &Expect{Rev: 1}}).Start(&eaveMid); !isCode(err, "changed") {
		t.Fatalf("a Start naming another revision: %v", err)
	}
	if got := labels(f.m.State().Screens); !slices.Equal(got, []string{screenA.By.Label}) {
		t.Fatalf("after one press and one refused: %v", got)
	}
	f.clock.Advance(time.Second) // the order is by time: B presses after A (review 5, M1)
	f.ok(f.m.As(screenB).Start(nil))
	if got := labels(f.m.State().Screens); !slices.Equal(got, []string{screenA.By.Label, screenB.By.Label}) {
		t.Fatalf("after both pressed: %v", got)
	}
	f.clock.Advance(Lease + time.Second)
	if got := f.m.State().Screens; len(got) != 0 {
		t.Fatalf("ten minutes later: %v", got)
	}
}

// Screens that pressed at the same instant are listed by their public id,
// never in the order a map gives them (review 5, M1): six screens' presses
// on a frozen clock, listed sorted, whatever order they pressed in.
func TestScreensThatPressedAtOneInstantAreListedByID(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	ids := []string{"s3", "s6", "s1", "s5", "s2", "s4"}
	for _, id := range ids {
		by := journal.Screen(id+"@boot", "Screen "+id)
		f.ok(f.m.As(Call{By: by}).Aim(eaveMid, AimOptions{}))
		f.ok(f.m.As(Call{By: by}).Aim(gate, AimOptions{}))
	}
	want := slices.Sorted(slices.Values(ids))
	var got []string
	for _, s := range f.m.State().Screens {
		got = append(got, s.Screen)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("six presses at one instant: %v, want %v", got, want)
	}
}

// labels is the names of the screens listed.
func labels(on []ScreenOn) []string {
	var out []string
	for _, s := range on {
		out = append(out, s.Label)
	}
	return out
}

// A screen is one screen by its public id, whatever it is called (review
// 5, S2): two screens with one name are two; a screen renamed is one,
// with its newest name; a refused press adds no one; and Keep, the
// server's tick, lets go of a screen ten minutes after its last press and
// says so (its listener told), with nothing else changed.
func TestTheScreensThatPressedAreOnesByTheirPublicID(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	one, two := journal.Screen("s1@boot", "Phone"), journal.Screen("s2@boot", "Phone")
	f.ok(f.m.As(Call{By: one}).Aim(eaveMid, AimOptions{}))
	f.clock.Advance(time.Second)
	f.ok(f.m.As(Call{By: two}).Aim(gate, AimOptions{}))
	if got := f.m.State().Screens; !slices.Equal(got, []ScreenOn{{"s1", "Phone"}, {"s2", "Phone"}}) {
		t.Fatalf("two screens with one name: %v", got)
	}
	f.clock.Advance(time.Second)
	renamed := journal.Screen("s1@boot", "Porch phone")
	f.ok(f.m.As(Call{By: renamed}).Aim(eaveMid, AimOptions{}))
	if got := f.m.State().Screens; !slices.Equal(got, []ScreenOn{{"s2", "Phone"}, {"s1", "Porch phone"}}) {
		t.Fatalf("a screen renamed: %v", got)
	}
	three := journal.Screen("s3@boot", "Desk")
	if _, err := f.m.As(Call{By: three, Expect: &Expect{Rev: 1}}).Start(nil); !isCode(err, "changed") {
		t.Fatalf("a refused press: %v", err)
	}
	if got := len(f.m.State().Screens); got != 2 {
		t.Fatalf("a refused press added a screen: %d listed", got)
	}
	told := 0
	f.m.OnChange(func() { told++ })
	f.clock.Advance(Lease) // s2's last press is now ten minutes and a second old; s1's, ten minutes
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	if got := f.m.State().Screens; !slices.Equal(got, []ScreenOn{{"s1", "Porch phone"}}) || told != 1 {
		t.Fatalf("ten minutes after s2's press: %v, told %d", got, told)
	}
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	if told != 1 {
		t.Fatalf("Keep told of a change with none: %d", told)
	}
}

// A Start with no revision (the old API's, glowctl's) is fenced by the
// light's generation it read as it arrived (review 4, M1): End or Stop
// after it arrived refuses it "changed", lit or idle at the time; a Start
// that arrives after them lights.
func TestAStartWithNoRevisionIsFencedByWhenItArrived(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	for _, end := range []string{"end", "stop"} {
		since := f.m.Ended()
		if since == 0 {
			t.Fatal("the light's generation is 0, Since's not asked")
		}
		if end == "end" {
			f.m.As(api).End()
		} else {
			f.ok(f.m.As(api).Stop())
		}
		if _, err := f.m.As(Call{By: api.By, Since: since}).Start(&eaveMid); !isCode(err, "changed") {
			t.Fatalf("a Start that arrived before %s: %v, want changed", end, err)
		}
		if f.m.State().Lighting {
			t.Fatalf("a Start that arrived before %s lit", end)
		}
		st := f.ok(f.m.As(Call{By: api.By, Since: f.m.Ended()}).Start(&eaveMid))
		if !st.Lighting {
			t.Fatalf("a Start that arrived after %s did not light", end)
		}
	}
	f.m.As(api).End()
}

// A strip's lights recorded as out are listed up to twenty, the first
// along it, and how many more there are is said (review 5, N1): 25 lights
// recorded out on one strip list 20 and say 5 more; taking one listed back
// lists the next.
func TestTheLightsRecordedOutSayHowManyMoreThereAre(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	r, _ := findRun(f.app.Current().Layout, "fence-west")
	b, _ := os.ReadFile(filepath.Join(f.data, config.AnchorsFileName))
	more := fmt.Sprintf("dead:\n  - { run: fence-west, offsets: [10, 34], pixels: %d }\n", configLights(r))
	if _, err := f.app.WriteDataConfig(config.AnchorsFileName, append(b, more...)); err != nil {
		t.Fatal(err)
	}
	strip := func() StripProgress {
		for _, p := range f.m.State().Strips {
			if p.Run == "fence-west" {
				return p
			}
		}
		t.Fatal("no fence-west")
		return StripProgress{}
	}
	p := strip()
	if len(p.Out) != 20 || p.OutMore != 5 {
		t.Fatalf("25 lights out: %d listed, %d more said; want 20 and 5", len(p.Out), p.OutMore)
	}
	first := p.Out[0]
	f.ok(f.m.As(screenA).Forget(&Target{Kind: KindDead, Controller: first.Controller, Indices: []int{first.Index}}))
	if p := strip(); len(p.Out) != 20 || p.OutMore != 4 {
		t.Fatalf("one taken back: %d listed, %d more said; want 20 and 4", len(p.Out), p.OutMore)
	}
}

// The idle session says how its light last ended (FX3b, WS10): never lit,
// nothing; started, two corners confirmed and stopped, by that screen with
// two saved; an idle Stop changes nothing of it; started again, nothing
// while it lights, and none saved yet; the ten minutes run out, by
// Calibration, by itself.
func TestTheIdleSessionSaysHowItsLightLastEnded(t *testing.T) {
	t.Parallel()
	f := newFixture(t, exampleDir+"/data", nil)
	if st := f.m.State(); st.Stopped != nil {
		t.Fatalf("never lit: %+v", st.Stopped)
	}
	op := f.m.As(screenA)
	f.ok(op.Start(nil))
	f.ok(op.Confirm(ConfirmOptions{}))
	f.ok(op.Confirm(ConfirmOptions{}))
	if st := f.m.State(); st.Stopped != nil {
		t.Fatalf("while it lights: %+v", st.Stopped)
	}
	f.ok(f.m.As(screenB).Stop())
	st := f.m.State()
	if st.Stopped == nil || st.Stopped.Saved != 2 || st.Stopped.By != screenB.By.Name() || st.Stopped.Lease {
		t.Fatalf("stopped after two confirms: %+v", st.Stopped)
	}
	f.ok(op.Stop())
	if again := f.m.State().Stopped; again == nil || *again != *st.Stopped {
		t.Fatalf("an idle Stop changed how it ended: %+v", again)
	}
	f.ok(op.Start(nil))
	if st := f.m.State(); st.Stopped != nil {
		t.Fatalf("started again: %+v", st.Stopped)
	}
	f.clock.Advance(Lease + time.Second)
	if err := f.m.Keep(); err != nil {
		t.Fatal(err)
	}
	if st := f.m.State(); st.Stopped == nil || !st.Stopped.Lease || st.Stopped.Saved != 0 {
		t.Fatalf("the ten minutes: %+v", st.Stopped)
	}
}

// A corner still estimated, confirmed from progress by strip, goes on to
// its strip's next corner not measured, past one that is measured; a Skip
// on the strip's last brings the list back, on the strip. A corner measured
// again from progress is measured alone: the list is back at once (FX3b,
// WS5). The example's eave strip: corner 1 and 3 estimated, 2 measured.
func TestACornerFromProgressGoesOnAlongItsStrip(t *testing.T) {
	t.Parallel()
	f := newFixture(t, "", nil) // the config's measurements only
	var run StripProgress
	for _, p := range f.m.State().Strips {
		if p.Run == eaveMid.Run {
			run = p
		}
	}
	var left, done []CornerInfo
	for _, c := range run.Corners {
		if c.Source == "measured" {
			done = append(done, c)
		} else {
			left = append(left, c)
		}
	}
	if len(left) < 2 || len(done) < 1 || done[0].Number < left[0].Number || done[0].Number > left[1].Number {
		t.Fatalf("the example's strip is not as this test expects: %+v", run.Corners)
	}
	op := f.m.As(screenA)
	first := Target{Kind: KindAnchor, Run: run.Run, Node: left[0].Node}
	f.ok(op.StartFrom(&first, "progress"))
	f.ok(op.Confirm(ConfirmOptions{}))
	st := f.m.State()
	if st.Target == nil || st.Target.Node != left[1].Node || st.Origin != "strip" {
		t.Fatalf("after the first estimated corner: %v (%s), want %s along the strip, past the measured one", st.Target, st.Origin, left[1].Node)
	}
	f.ok(op.Skip())
	st = f.m.State()
	if st.Origin != "progress" || st.Target == nil || st.Target.Run != run.Run {
		t.Fatalf("after a Skip on the strip's last: %v (%s), want the list back, on the strip", st.Target, st.Origin)
	}
	again := Target{Kind: KindAnchor, Run: run.Run, Node: done[0].Node}
	f.ok(op.Aim(again, AimOptions{From: "progress"}))
	f.ok(op.Confirm(ConfirmOptions{}))
	if st := f.m.State(); st.Origin != "progress" || st.Target == nil || st.Target.Node != done[0].Node {
		t.Fatalf("a corner measured again: %v (%s), want it alone, the list back", st.Target, st.Origin)
	}
}

// A gap's line says its length as a person reads it, in both units, each to
// the step its buttons move in (FX3b, WS37), never the stored meters at
// full precision.
func TestAGapsLengthIsSaidInBothUnits(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		m    float64
		want string
	}{
		{1.1684, "3 ft 10 in (1.17 m)"},
		{0.3048, "1 ft (0.30 m)"},
		{0.1, "4 in (0.10 m)"},
		{2.0, "6 ft 7 in (2.00 m)"},
	} {
		if got := lengthWords(c.m); got != c.want {
			t.Errorf("%v m: %q, want %q", c.m, got, c.want)
		}
	}
}
