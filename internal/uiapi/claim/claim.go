// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package claim is what the UI API knows about the lights, and the only
// way it says anything about them (reviews 5 to 7 of WP2; decisions E3c.4
// in docs/architecture.md and 20 in the build's decisions).
//
// It holds the record: what the sampler copied of a sampled frame (Snap)
// with the output stage's capture of that very frame, measured light by
// light (Sample, Window, LookRecord, StripRecord; record.go). Only this
// package makes those, and only from a frame the output stage processed:
// a snapshot enters the record only with its frame's capture. Their fields
// are unexported, and a zero or forged one holds nothing and reads as not
// measured.
//
// A claim about light is measured or unknown, nothing else. Measured and
// MeasuredPower take the record's entry for some lights, at the house
// version the answer is for, and work the facts out from the samples drawn
// at that version; with none, the answer is not known, never a value
// carried from before. Unknown and UnknownPower take a reason. Nothing
// here predicts what a change will light: a fix says what it sets
// (decision 20).
//
// The sentences, levels and fields about light (a look "shows", the house
// step, lit and unknown counts, dark strips, the power step, what a look
// does that sends no light, what covers it, its showing) are made here
// from those values. TestAClaimNeedsItsEvidence and
// TestAClaimCannotBeForged check that a claim cannot be built without its
// evidence; TestEveryLightSentenceIsAClaim (package uiapi) is a
// supplementary lint that no other string says such things.
package claim

import (
	"fmt"

	"github.com/jerejones/glowstack/internal/app"
	"strconv"
	"strings"
)

// Reason is why something about the lights is not known.
type Reason uint8

const (
	// NoSample: nothing has been measured yet, or the look changed since.
	NoSample Reason = iota + 1
	// NotAnswering: the controller does not answer; its lights may show
	// anything.
	NotAnswering
	// NotSent: Glowstack is not sending to the controller.
	NotSent
	// StripNotWorking: the strip is recorded as not working.
	StripNotWorking
	// Changed: the house changed since it was last measured.
	Changed
	// NotLately: sampling has stopped, so the last measurement of the
	// house as it is now is not taken as now (FX3a review 2, M4).
	NotLately
)

// Text is the reason as the end of a sentence ("… is not known: " + Text).
func (r Reason) Text() string {
	switch r {
	case NotAnswering:
		return "Glowstack can't reach the controller."
	case NotSent:
		return "Glowstack isn't sending to the controller."
	case StripNotWorking:
		return "it is on strips that aren't connected yet."
	case Changed:
		return "the house has changed since it was last measured."
	case NotLately:
		return "it hasn't been measured lately."
	default:
		return "it hasn't been measured yet."
	}
}

// Entry is a record's entry for some lights: a LookRecord (the lights a
// look lit) or a StripRecord (the lights lit, whichever look). Only this
// package makes one.
type Entry interface {
	entry() (lights []int32, litBy func(k int) bool, use Window, ok, changed bool)
}

func (r LookRecord) entry() ([]int32, func(int) bool, Window, bool, bool) {
	return r.lights, func(k int) bool { return r.at[k] == AtLit || r.at[k] == atSame }, r.use, r.ok, r.stale
}

func (r StripRecord) entry() ([]int32, func(int) bool, Window, bool, bool) {
	return r.lights, func(int) bool { return true }, r.use, r.OK(), r.stale
}

// Lights is a claim of what some lights did: each lit, dark or not known.
// Only Measured and Unknown make one; the zero value knows nothing.
type Lights struct {
	known bool
	lit   []bool
	why   []Reason // per light, the reason it is not known; 0 when known
	n     int
	r     Reason // why none is known
}

// Measured reads the entry for the house at version ver: a light is lit
// where the record has it lit (for a look's entry, where the look lit it)
// and some sample of the entry drawn at ver sent it lit (its bytes are not
// all 0); it is not known where unknown gives a reason (its controller,
// its strip); dark otherwise. An entry with no sample drawn at ver makes
// every light not known: the house has changed since it was measured
// (review 6 of WP2).
func Measured(e Entry, ver app.HouseVersion, unknown func(p int32) Reason) Lights {
	if e == nil {
		return Unknown(NoSample, 0)
	}
	lights, litBy, use, ok, changed := e.entry()
	if changed {
		return Unknown(Changed, len(lights))
	}
	if !ok || len(use.valid()) == 0 {
		return Unknown(NoSample, len(lights))
	}
	if use = use.At(ver); len(use) == 0 {
		return Unknown(Changed, len(lights))
	}
	out := Lights{known: true, lit: make([]bool, len(lights)), why: make([]Reason, len(lights)), n: len(lights)}
	for k, p := range lights {
		if unknown != nil {
			if r := unknown(p); r != 0 {
				out.why[k] = r
				continue
			}
		}
		if !litBy(k) {
			continue
		}
		for _, m := range use {
			if int(p) < len(m.litPost) && p >= 0 && m.litPost[p] {
				out.lit[k] = true
				break
			}
		}
	}
	return out
}

// Unknown is the claim that none of n lights is known, for reason r.
func Unknown(r Reason, n int) Lights { return Lights{n: n, r: r} }

// Known reports whether the claim rests on a record.
func (l Lights) Known() bool { return l.known }

// Of is how many lights the claim is about.
func (l Lights) Of() int { return l.n }

// Lit is how many were lit.
func (l Lights) Lit() int {
	n := 0
	for _, x := range l.lit {
		if x {
			n++
		}
	}
	return n
}

// NotKnown is how many are not known.
func (l Lights) NotKnown() int {
	if !l.known {
		return l.n
	}
	n := 0
	for _, r := range l.why {
		if r != 0 {
			n++
		}
	}
	return n
}

// Unwired is how many of the lights not known are on strips recorded as
// not working: they cannot light, so their darkness is known (FX1c, PT5:
// said as dark, with that reason, never "not known"). The rest of those not
// known (Unmeasured) could light and are not measured.
func (l Lights) Unwired() int {
	n := 0
	for _, r := range l.why {
		if r == StripNotWorking {
			n++
		}
	}
	return n
}

// Unmeasured is how many are not known and could light: not known for a
// reason other than a strip that cannot light.
func (l Lights) Unmeasured() int { return l.NotKnown() - l.Unwired() }

// Dark is how many the record has dark.
func (l Lights) Dark() int { return l.n - l.Lit() - l.NotKnown() }

// LitAt reports whether the k-th light was lit.
func (l Lights) LitAt(k int) bool { return l.known && k < len(l.lit) && l.lit[k] }

// DarkAt reports whether the record has the k-th light dark.
func (l Lights) DarkAt(k int) bool { return l.known && k < len(l.lit) && !l.lit[k] && l.why[k] == 0 }

// Reason is why the claim knows nothing, or 0.
func (l Lights) Reason() Reason {
	if l.known {
		return 0
	}
	if l.r == 0 {
		return NoSample
	}
	return l.r
}

// Degree is how much of a selection of lights something holds.
type Degree uint8

const (
	// None of them.
	None Degree = iota
	// Part: some, not all.
	Part
	// All of them (a selection of none is not all).
	All
)

// DegreeOf is the one rule for degree words (review 9 of WP2, M1): n of
// of is None at 0, All at of (of > 0), and Part between. Every sentence
// that says "no light", "these lights", "all" or "part" of a selection
// takes its degree from it, with the measured counts.
func DegreeOf(n, of int) Degree {
	switch {
	case n <= 0 || of <= 0:
		return None
	case n >= of:
		return All
	}
	return Part
}

// Contribution is what the record says a look did over a selection of its
// lights (LookRecord.Contribution): how many it sent no light to, and of
// those how many are sent black because of it.
type Contribution struct {
	ok                 bool
	noLight, black, of int
}

// LooksOn is the look step's opening sentence: the looks (names) are on
// place; a single look shows there only when the record has lights of the
// place lit.
func LooksOn(names []string, place string, l Lights) string {
	one := len(names) == 1
	list := List(names, "looks")
	switch {
	case !one:
	case DegreeOf(l.Lit(), l.Of()) == All && l.Known():
		return list + " shows on " + place + "."
	case DegreeOf(l.Lit(), l.Of()) == Part:
		return fmt.Sprintf("%s shows on %s of %s's %s lights.", list, Count(l.Lit()), place, Count(l.Of()))
	}
	return list + map[bool]string{true: " is", false: " are"}[one] + " on " + place + "."
}

// House is the house step's sentence: what the lights did, the strips
// they are on (strips) and the dark ones (dark). why is the reason given
// for the lights not known that could light, when the claim has none of
// its own; the lights on strips that cannot light are told from the claim
// itself, never from why, which speaks for the whole path (FX2b, review 1,
// M6: a path with strips not working and a controller not answering).
// unconnected is the one phrase for lights on strips that cannot light (FX1, D11; FX1c, PT5): they stay dark, and why.
// "1,200 stay dark, on strips that aren't connected yet", or with of, "1,200 of 3,400 stay dark, ...".
func unconnected(n, of int) string {
	stay := map[bool]string{true: "stays", false: "stay"}[n == 1]
	if of > 0 {
		return fmt.Sprintf("%s of %s %s dark, on strips that aren't connected yet", Count(n), Count(of), stay)
	}
	return fmt.Sprintf("%s %s dark, on strips that aren't connected yet", Count(n), stay)
}

func House(l Lights, strips, dark int, why Reason) string { return HouseUnder(l, strips, dark, 0, why) }

// HouseUnder is House for a look with covered of its dark lights under the
// looks above it (WP21, F2): the house shows those looks there, so those
// lights are said as that, never as dark.
func HouseUnder(l Lights, strips, dark, covered int, why Reason) string {
	these := func(n int) string { return map[bool]string{true: "this", false: "these"}[n == 1] }
	lit, unknown, unwired, unmeasured := l.Lit(), l.NotKnown(), l.Unwired(), l.Unmeasured()
	if r := l.Why(); r != 0 && r != StripNotWorking {
		why = r
	} else if why == StripNotWorking || why == 0 {
		why = NoSample
	}
	switch {
	case l.n == 0:
		return "No lights."
	case !l.known:
		return "What it shows is not known: " + l.Reason().Text()
	case lit == l.n:
		return "Lit on " + plural(strips, "strip", "strips") + "."
	case covered == l.n:
		return "The looks above it show on " + these(strips) + " " + plural(strips, "strip", "strips") + "."
	case unwired == l.n:
		return Checking(StripNotWorking) // it stays dark (FX2b, SB18)
	case lit+unknown == l.n && lit == 0 && unwired == 0:
		return "What it shows is not known: " + why.Text()
	case lit == 0 && unknown == 0 && covered == 0:
		return "Dark on " + these(dark) + " " + plural(dark, "strip", "strips") + ", outlined above."
	}
	var parts []string
	if covered > 0 {
		parts = append(parts, fmt.Sprintf("%s of %s lights show the looks above it", Count(covered), Count(l.n)))
	}
	if n := l.Dark() - covered; n > 0 {
		d := fmt.Sprintf("%s of %s lights %s dark", Count(n), Count(l.n), map[bool]string{true: "is", false: "are"}[n == 1])
		if dark > 0 {
			// The strips outlined are the dark lights' (FX2b, SB17): said with them, so the count is never read as the
			// strips step's count of strips not wired or not answering.
			d += fmt.Sprintf(", on %s %s, outlined above", these(dark), plural(dark, "strip", "strips"))
		}
		parts = append(parts, d)
	}
	// Each group once (FX1c, PT5 and PT6): the lights on strips that cannot light are dark, with that reason; the
	// lights that could light and are not measured are not known.
	if unwired > 0 {
		// One phrase for one state (FX1, D11): on strips that cannot light, never "not known".
		parts = append(parts, unconnected(unwired, l.n))
	}
	if unmeasured > 0 {
		parts = append(parts, fmt.Sprintf("%s of %s %s not known", Count(unmeasured), Count(l.n), map[bool]string{true: "is", false: "are"}[unmeasured == 1]))
	}
	return capFirst(strings.Join(parts, "; ")) + "."
}

// Showing is the house topic's showing for a look: "unknown" while it is
// not measured, else how much of it looks above hide.
func Showing(r LookRecord) string {
	switch {
	case !r.ok:
		return "unknown"
	case len(r.at) == 0:
		return "none"
	}
	switch DegreeOf(r.Covered(), len(r.at)) {
	case None:
		return "all"
	case All:
		return "hidden"
	}
	return "part"
}

// Covers is the look step's sentence on the looks above that hide it
// (over, their names joined): empty when the record has none.
func Covers(r LookRecord, over string, n int) string {
	if r.Covered() == 0 {
		return ""
	}
	return over + " " + map[bool]string{true: "is", false: "are"}[n == 1] + " over it and cover" +
		map[bool]string{true: "s", false: ""}[n == 1] + " what is underneath."
}

// CoveredShort is, for a title or the amber line, what the record says
// covers the look (over, the names of the looks above that hide it):
// "hidden under …" where they hide all of it, "part of it is under …"
// where some; "is not measured yet" without a record.
func CoveredShort(r LookRecord, over string) string {
	switch Showing(r) {
	case "hidden":
		return "hidden under " + over
	case "part":
		return "part of it is under " + over
	case "unknown":
		return "is not measured yet"
	}
	return "nothing is over it"
}

// CoveredWhereItCanLight is the amber line for a look hidden by the looks above (over) on every light of it whose
// strip can light (WP21, F2); cannot of its lights are on strips that cannot light, notWired of them not wired yet.
func CoveredWhereItCanLight(over string, cannot, notWired int) string {
	switch {
	case cannot == 0:
		return "hidden under " + over
	case notWired == cannot:
		return "hidden under " + over + " wherever it could show; the rest is on strips not wired yet"
	}
	return "hidden under " + over + " wherever it could show; the rest is on strips that can't light"
}

// CoveredSays is the light path's summary for a look hidden by the looks above wherever it could show (WP21, F2),
// from its amber line (CoveredWhereItCanLight, CoveredShort): "It's on the house, but it's hidden under …".
func CoveredSays(line string) string {
	return "It's on the house, but it's " + line + "."
}

// NoLight is why the record has a look sending no light over a
// selection (c): with it, what is sent is black (it darkens them), or
// taking it off changes nothing sent. "These lights" only when it is so
// for all of the selection (DegreeOf); for part, how many.
func NoLight(c Contribution) string {
	switch {
	case !c.ok:
		return "Whether it changes what is sent is not known: " + NoSample.Text()
	case DegreeOf(c.black, c.of) == All:
		return "With it, what is sent to these lights is black: it darkens them."
	case DegreeOf(c.black, c.of) == Part:
		return fmt.Sprintf("With it, %s of these %s lights are sent black: it darkens them.", Count(c.black), Count(c.of))
	case DegreeOf(c.noLight, c.of) == All:
		return "Taking it off would not have changed what was sent to these lights over the last two seconds."
	case DegreeOf(c.noLight, c.of) == Part:
		return fmt.Sprintf("Taking it off would not have changed what was sent to %s of these %s lights over the last two seconds.", Count(c.noLight), Count(c.of))
	}
	return ""
}

// NoLightShort is the same, short, for a title or the amber line, after
// the look's name: its settings when they say why (brightness or strength
// at 0, which hold for every light), else what the record shows over the
// selection, by DegreeOf.
func NoLightShort(c Contribution, brightness, strength float64) string {
	switch {
	case brightness <= 0:
		return "is at 0%"
	case strength <= 0:
		return "is applied at 0%"
	case !c.ok:
		return "has not been measured yet"
	case DegreeOf(c.black, c.of) == All:
		return "darkens these lights"
	case DegreeOf(c.black, c.of) == Part:
		return fmt.Sprintf("darkens %s of these %s lights", Count(c.black), Count(c.of))
	case DegreeOf(c.noLight, c.of) == All:
		return "sends no light here"
	}
	return fmt.Sprintf("sends no light to %s of these %s lights", Count(c.noLight), Count(c.of))
}

// Unreached is the controller step's sentence for controllers (list) that
// do not answer: what their lights show is not known.
func Unreached(list string, one bool) string {
	if one {
		return list + " isn't answering, so what its lights show is not known: they may stay as they were."
	}
	return list + " aren't answering, so what their lights show is not known: they may stay as they were."
}

// NotSentTo is the look line's clause for a controller not answering or
// not sent to.
func NotSentTo(r Reason) string {
	if r == NotSent {
		return "isn't sent to, so whether it shows is not known"
	}
	return "isn't answering, so whether it shows is not known"
}

// Practice is the controller step's sentence in practice mode.
const Practice = "Practice: nothing is sent to the controllers, so the screens show what the house would."

// List joins names as "A", "A and B" or "A, B and C", or counts more than
// three as things ("5 looks").
func List(names []string, things string) string {
	switch {
	case len(names) > 3:
		return Count(len(names)) + " " + things
	case len(names) < 2:
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

func capFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return Count(n) + " " + many
}

// Why is why the claim's lights are not known: its reason when it knows
// nothing, else the reason of the earliest of its lights not known that
// could light; StripNotWorking only when every light not known is on a
// strip that cannot light; 0 when every light is known. A sentence that
// says darkness of StripNotWorking says it of every light not known, so a
// mixture must never be given that reason by which light comes first
// (FX2b, review 1, M6).
func (l Lights) Why() Reason {
	if !l.known {
		return l.Reason()
	}
	first := Reason(0)
	for _, r := range l.why {
		if r != 0 && r != StripNotWorking {
			return r
		}
		if r != 0 && first == 0 {
			first = r
		}
	}
	return first
}

// Kind is what a claim says of a selection, as a screen draws it: "all"
// of it lit, "part", "none", or "unknown" while nothing of it is known
// to be lit and some of it is not known (decision 20: unknown is never
// drawn as lit or dark).
func Kind(l Lights) string {
	lit, unknown := l.Lit(), l.NotKnown()
	switch {
	case l.n == 0:
		return "none"
	case !l.known || (lit == 0 && unknown > 0):
		return "unknown"
	}
	switch DegreeOf(lit, l.n) {
	case All:
		return "all"
	case Part:
		return "part"
	}
	return "none"
}

// Checking is what a screen says while what some lights do is not known
// (decision 20), with why: "Checking…" while a measurement is on its way
// (nothing measured yet, or the house changed since), else that it is not
// known and why (a controller not answering, a strip not working).
func Checking(r Reason) string {
	if r == 0 {
		r = NoSample
	}
	if r == NoSample || r == Changed {
		return "Checking… What it shows is not known: " + r.Text()
	}
	if r == StripNotWorking {
		// Its cause is known (FX2b, SB18): lights on strips that cannot light stay dark; one phrase for one state (FX1, D11).
		return "It stays dark: " + r.Text()
	}
	return "What it shows is not known: " + r.Text()
}

// checkingOf is Checking for a claim with nothing lit and some lights not
// known: "It stays dark" only when every light not known is on a strip that
// cannot light (Why is then StripNotWorking). With some that could light and
// are not measured, what it shows is not known, for their reason, and the
// lights on strips that cannot light are said after it as their own group
// (FX2b, review 1, M6; FX1c, PT5).
func checkingOf(l Lights) string {
	s := Checking(l.Why())
	if n := l.Unwired(); l.known && n > 0 && l.Unmeasured() > 0 {
		s += " " + capFirst(unconnected(n, l.n)) + "."
	}
	return s
}

// LookHere is the sentence for one look over the lights of a selection it
// is on (l, its claim over exactly those lights; covered, how many of its
// dark ones the record has under looks above): where it shows, part, none,
// or not known, by DegreeOf, with the counts.
func LookHere(l Lights, covered int) string { return LookHereSame(l, covered, 0) }

// LookHereSame is LookHere with same, how many of its lit lights it shows
// the same as the look under it (atSame; WP21, R2-M3): where every light it
// shows is so, it says it, as the light path's look step does (SameAsUnder).
func LookHereSame(l Lights, covered, same int) string {
	lit, unwired, unmeasured := l.Lit(), l.Unwired(), l.Unmeasured()
	isAre := func(n int) string { return map[bool]string{true: "is", false: "are"}[n == 1] }
	// Each group of the lights not known said once, with its own reason (FX2b, review 1, M6; FX1c, PT5): those on
	// strips that cannot light are said so, never "not known"; those that could light are not known.
	tail := ""
	if l.known && unwired > 0 {
		// One phrase for one state (FX1, D11): lights on strips that cannot light are said so, never "not known".
		tail += " " + capFirst(unconnected(unwired, 0)) + "."
	}
	if l.known && unmeasured > 0 {
		tail += fmt.Sprintf(" %s of them %s not known: %s", Count(unmeasured), isAre(unmeasured), l.Why().Text())
	}
	if l.known && lit == 0 && unmeasured == 0 && covered > 0 && covered == l.Dark() {
		// Hidden under the looks above wherever its strips can light, the rest on strips that cannot (WP21, F2): said
		// as both, never as only the strips that cannot light.
		return "Hidden here under the looks above." + tail
	}
	switch Kind(l) {
	case "unknown":
		return checkingOf(l)
	case "all":
		if same > 0 && same == lit {
			return "Shows here, the same as the look under it."
		}
		return "Shows here."
	case "part":
		if same > 0 && same == lit {
			return fmt.Sprintf("Shows on %s of its %s lights here, the same as the look under it.", Count(lit), Count(l.n)) + tail
		}
		return fmt.Sprintf("Shows on %s of its %s lights here.", Count(lit), Count(l.n)) + tail
	}
	if l.n == 0 {
		return "No lights here."
	}
	if DegreeOf(covered, l.n) == All {
		return "Hidden here under the looks above." + tail
	}
	return "Dark here." + tail
}

// SameAsUnder is the light path's look step's sentence for a look that shows
// lights (lit, of them) the same as the look under it (same): taking it off
// would not change what is sent there, which is not darkness (WP21, R2-M3).
func SameAsUnder(same, lit int) string {
	if same <= 0 {
		return ""
	}
	if same >= lit {
		return "It shows the same as the look under it: taking it off would not change what is sent."
	}
	return fmt.Sprintf("On %s of its lights it shows the same as the look under it: taking it off would not change what is sent there.", Count(same))
}

// Summary is the light path's opening line: what the lights asked about
// did (l), at how many steps the light stops (blocking), and the first
// of them (first, its title). A look on the house (look) says so first.
//
// confirmed says the first step is a cause known to stop the light (the
// look, a dimmer, the power limit): it then leads what is not known (FX1,
// D11). A controller or strip that is itself why the light is not known
// follows it, as it always did.
func Summary(l Lights, blocking int, first string, look, confirmed bool) string {
	return SummaryUnder(l, 0, blocking, first, look, confirmed)
}

// SummaryUnder is Summary for a look with shown of its dark lights under the
// looks above it, which the house shows lit there (WP21, F2): said as that,
// never counted dark.
func SummaryUnder(l Lights, shown, blocking int, first string, look, confirmed bool) string {
	// One plain sentence that says what is dark and why, in a household's words (FX1b, P11): the first step's
	// own words without its step's name, never a count of steps; the path below is the detail.
	why := plainCause(first)
	lit := l.Lit()
	join := func(a, b string) string {
		if b == "" {
			return a
		}
		return a + " " + b
	}
	because := ""
	if why != "" {
		because = " because " + why
	}
	switch Kind(l) {
	case "unknown":
		// A confirmed cause leads; what is not known follows (FX1, D11; FX1b, P3).
		if why != "" && confirmed {
			return join("It's dark"+because+".", checkingOf(l))
		}
		if why != "" {
			return join(checkingOf(l), capFirst(why)+".")
		}
		return checkingOf(l)
	case "all":
		return "It isn't dark: all of its lights are lit."
	case "part":
		// Each group of lights once, with its count and its reason; a group of none is not said, and one cause is never
		// given twice (FX1c, PT6: "the rest are dark because ..." was said of a rest that was nothing).
		s := fmt.Sprintf("%s of its %s lights %s lit", Count(lit), Count(l.n), map[bool]string{true: "is", false: "are"}[lit == 1]) // each counted clause agrees with its count (review 1, S1)
		// Each group once with its own reason (FX2b, review 1, M6; FX1c, PT5's phrase): never the reason of the light that
		// comes earliest, said for them all.
		unwired := l.Unwired()
		if unwired > 0 {
			s += "; " + unconnected(unwired, 0)
		}
		if n := l.Unmeasured(); n > 0 {
			s += fmt.Sprintf("; what %s %s is not known", Count(n), map[bool]string{true: "shows", false: "show"}[n == 1])
		}
		if shown > 0 {
			s += fmt.Sprintf("; %s %s the looks above it", Count(shown), map[bool]string{true: "shows", false: "show"}[shown == 1])
		}
		// The rest are dark only where some are (FX2b, review 2, R2-S1), with their own cause, unless it is the strips
		// that cannot light, already said of the group above (FX1c, PT6).
		if d := l.Dark() - shown; d > 0 {
			isAre := map[bool]string{true: "is", false: "are"}[d == 1]
			if why != "" && !(unwired > 0 && strings.HasPrefix(first, "Strips: ")) {
				s += fmt.Sprintf("; %s %s dark%s", Count(d), isAre, because)
			} else {
				s += fmt.Sprintf("; %s %s dark", Count(d), isAre)
			}
		}
		return s + "."
	}
	if l.n == 0 {
		return "It has no lights."
	}
	if look {
		return "It's on the house, but it's dark" + because + "."
	}
	return "It's dark" + because + "."
}

// plainCause is a step's title as the end of "because …": its step's name
// taken off ("Dimmers: Porch is at 0%" is "Porch is at 0%"), and the look
// step's own phrases said of the look ("No look covers this" is "no look
// is on it").
func plainCause(title string) string {
	if title == "" {
		return ""
	}
	if title == "No look covers this" {
		return "no look is on it"
	}
	for _, p := range []string{"The look: ", "Dimmers: ", "Power: ", "Controllers: ", "Strips: "} {
		if rest, ok := strings.CutPrefix(title, p); ok {
			return lowerFirst(rest)
		}
	}
	return lowerFirst(title)
}

// lowerFirst starts words with a lower-case letter, unless they start with a name (two capitals or a word kept).
func lowerFirst(s string) string {
	if s == "" || strings.HasPrefix(s, "Glowstack") {
		return s
	}
	if len(s) > 1 && s[1] >= 'A' && s[1] <= 'Z' {
		return s
	}
	// A cause that begins with a name ("Porch is at 0%", "Awning isn't answering") keeps its capital: only the
	// sentence's own words are lowered.
	for _, w := range []string{"The ", "None ", "It ", "Its "} {
		if strings.HasPrefix(s, w) {
			return strings.ToLower(s[:1]) + s[1:]
		}
	}
	return s
}

// Count writes a count of things the one way every screen does (FX1, D13):
// with thousands separators, "18,640".
func Count(n int) string {
	s := strconv.Itoa(n)
	neg := strings.HasPrefix(s, "-")
	s = strings.TrimPrefix(s, "-")
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	if neg {
		return "-" + s
	}
	return s
}

// noneLit says that nothing of n lights is lit, of one light as of many
// (FX1, D11).
func noneLit(n int) string {
	if n == 1 {
		return "its light isn't lit."
	}
	return "none of its lights is lit."
}
