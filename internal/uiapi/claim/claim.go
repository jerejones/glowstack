// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package claim is how the UI API says anything about the lights (review
// 5 of WP2; decision E3c.4 in docs/architecture.md). Every sentence that
// says a light is lit, shows, is dark, is held back by the power limit or
// will light after a command is made here, from a claim that carries its
// evidence:
//
//   - measured: read from a sampled frame's record, what the output stage
//     sent (an output.Capture);
//   - simulated: worked out by running the output path on a copy with
//     exactly what a command would set (app.App.Sent);
//   - unknown, with the reason: a controller not answering or not sent
//     to, a strip not working, no sample yet, an effect whose next frames
//     depend on what it drew before.
//
// Evidence can be made only from those three, so a sentence that a light
// shows cannot be written without a record, nor a promise without a
// simulation. Without evidence a claim is unknown, never a negative: "the
// limit isn't holding these lights back" needs a record that it held none
// of them back.
// A test (claim_test.go in package uiapi) checks that no other string in
// the package says such things.
package claim

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/output"
)

type kind uint8

const (
	unknown kind = iota
	measured
	simulated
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
	// History: an effect on the light keeps state from frame to frame, so
	// a copy started afresh does not send what the frame loop would.
	History
)

// Text is the reason as the end of a sentence ("… is not known: " + Text).
func (r Reason) Text() string {
	switch r {
	case NotAnswering:
		return "Glowstack can't reach the controller."
	case NotSent:
		return "Glowstack isn't sending to the controller."
	case StripNotWorking:
		return "the strip isn't working (above)."
	case History:
		return "what its effect draws next depends on what it drew before."
	default:
		return "it hasn't been measured yet."
	}
}

// Evidence is where a claim about the lights comes from. The zero value is
// unknown for want of a sample.
type Evidence struct {
	kind   kind
	reason Reason
}

// Measured is the evidence of a sampled frame's record: what the stage
// sent. Without a record it is unknown.
func Measured(c *output.Capture) Evidence {
	if c == nil {
		return Unknown(NoSample)
	}
	return Evidence{kind: measured}
}

// Simulated is the evidence of the output path run on a copy (App.Sent).
// Without a result it is unknown.
func Simulated(s app.SentFrames) Evidence {
	if !s.Valid() {
		return Unknown(NoSample)
	}
	return Evidence{kind: simulated}
}

// Unknown is the evidence of nothing, for reason r.
func Unknown(r Reason) Evidence { return Evidence{reason: r} }

// Known reports whether e is a record or a simulation.
func (e Evidence) Known() bool { return e.kind != unknown }

// Reason is why e is unknown (NoSample for the zero value).
func (e Evidence) Reason() Reason {
	if e.kind != unknown {
		return 0
	}
	if e.reason == 0 {
		return NoSample
	}
	return e.reason
}

// Lit is, of some lights, how many were lit and how many are not known,
// on its evidence. Only Evidence.Lit makes one.
type Lit struct {
	ev               Evidence
	lit, unknown, of int
}

// Lit is e's claim that lit of of lights were lit and unknown of them not
// known (their own reasons). Unknown evidence makes every light unknown.
func (e Evidence) Lit(lit, unknownN, of int) Lit {
	if !e.Known() {
		return Lit{ev: e, unknown: of, of: of}
	}
	return Lit{ev: e, lit: lit, unknown: unknownN, of: of}
}

// Some reports whether the claim says some light was lit.
func (l Lit) Some() bool { return l.ev.Known() && l.lit > 0 }

// LooksOn is the look step's opening sentence: the looks (names) are on
// place, and a single look shows there only when a record has lights of
// the place lit after every step.
func LooksOn(names []string, place string, l Lit) string {
	one := len(names) == 1
	list := List(names, "looks")
	if l.Some() && l.ev.kind == measured && one {
		return list + map[bool]string{true: " shows", false: " show"}[one] + " on " + place + "."
	}
	return list + map[bool]string{true: " is", false: " are"}[one] + " on " + place + "."
}

// Power is what the record says the power limit did to some lights: how
// many it made black and how many it held back at all (a scale below 1).
type Power struct {
	ev              Evidence
	black, held, of int
}

// Power is e's claim that the limit made black of of lights black and
// held held of them back.
func (e Evidence) Power(black, held, of int) Power {
	return Power{ev: e, black: black, held: held, of: of}
}

// Black reports whether the record has the limit making some light black.
func (p Power) Black() bool { return p.ev.Known() && p.black > 0 }

// Text is the power step's sentence.
func (p Power) Text() string {
	switch {
	case !p.ev.Known():
		return "Whether the power limit is holding these lights back is not known: " + p.ev.Reason().Text()
	case p.black > 0:
		return "The power limit has these lights at 0%."
	case p.held == 0:
		return "The power limit isn't holding these lights back."
	case p.held == p.of:
		return "The power limit is holding these lights back."
	default:
		return fmt.Sprintf("The power limit is holding back %d of these %d lights.", p.held, p.of)
	}
}

// Title is the power step's title when the limit made lights black.
func (p Power) Title() string { return "Power: the limit lets no light through" }

// LimitBlack is what the amber line says when the record has the power
// limit making a look's lights black.
const LimitBlack = "the power limit lets no light through"

// House is the house step's sentence: what the lights did, the strips
// they are on (strips), and the dark ones (dark). why is the reason when
// every light that is not lit is unknown.
func House(l Lit, strips, dark int, why Reason) string {
	these := func(n int) string { return map[bool]string{true: "this", false: "these"}[n == 1] }
	switch {
	case l.of == 0:
		return "No lights."
	case !l.ev.Known():
		return "What it shows is not known: " + l.ev.Reason().Text()
	case l.lit == l.of:
		return "Lit on " + plural(strips, "strip", "strips") + "."
	case l.lit+l.unknown == l.of && l.lit == 0:
		return "What it shows is not known: " + why.Text()
	case l.lit == 0 && l.unknown == 0:
		return "Dark on " + these(dark) + " " + plural(dark, "strip", "strips") + ", outlined above."
	}
	var parts []string
	if n := l.of - l.lit - l.unknown; n > 0 {
		parts = append(parts, fmt.Sprintf("%d of %d lights are dark", n, l.of))
	}
	if l.unknown > 0 {
		parts = append(parts, fmt.Sprintf("%d of %d are not known", l.unknown, l.of))
	}
	s := capFirst(strings.Join(parts, "; "))
	if dark > 0 {
		s += fmt.Sprintf(", all of %s %s, outlined above", these(dark), plural(dark, "strip", "strips"))
	}
	return s + "."
}

// NoLight is why the record has a look sending no light: with it, what
// is sent is black (darkens), or taking it off changes nothing sent.
func NoLight(e Evidence, darkens bool) string {
	switch {
	case !e.Known():
		return "Whether it changes what is sent is not known: " + e.Reason().Text()
	case darkens:
		return "With it, what is sent to these lights is black: it darkens them."
	}
	return "Taking it off would not have changed what was sent to these lights over the last two seconds."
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
func NotSentTo(cause string) string {
	return map[string]string{"not_answering": "isn't answering", "not_sent": "isn't sent to"}[cause] + ", so whether it shows is not known"
}

// Practice is the controller step's sentence in practice mode.
const Practice = "Practice: nothing is sent to the controllers, so the screens show what the house would."

// List joins names as "A", "A and B" or "A, B and C", or counts more than
// three as things ("5 looks").
func List(names []string, things string) string {
	switch {
	case len(names) > 3:
		return strconv.Itoa(len(names)) + " " + things
	case len(names) < 2:
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

// Promise is what a command will do for some looks: for each, whether
// the output path, run on a copy with what the command sets, lights it
// (App.Sent). Only Evidence.Promise makes one.
type Promise struct {
	ev        Evidence
	lit, dark []string
	unknown   map[Reason][]string
	reasons   []Reason // in the order first met
	// ids are the looks' ids, by what was found: lit, dark or unknown.
	ids map[string][]string
}

// Promise starts e's promise. With unknown evidence, every look added is
// unknown for e's reason.
func (e Evidence) Promise() *Promise {
	return &Promise{ev: e, unknown: map[Reason][]string{}, ids: map[string][]string{}}
}

// Add records what the simulation did for the look id, named name: lit,
// or not; a look whose lights are not known for reason r (r non-zero) is
// unknown. Lit wins over a reason: some light was simulated lit.
func (p *Promise) Add(id, name string, lit bool, r Reason) {
	if !p.ev.Known() {
		r, lit = p.ev.Reason(), false
	}
	switch {
	case lit:
		p.lit = append(p.lit, name)
		p.ids["lit"] = append(p.ids["lit"], id)
	case r != 0:
		if _, ok := p.unknown[r]; !ok {
			p.reasons = append(p.reasons, r)
		}
		p.unknown[r] = append(p.unknown[r], name)
		p.ids["unknown"] = append(p.ids["unknown"], id)
	default:
		p.dark = append(p.dark, name)
		p.ids["dark"] = append(p.ids["dark"], id)
	}
}

// IDs is the ids of the looks found lit, dark or unknown (which).
func (p *Promise) IDs(which string) []string { return p.ids[which] }

// Text is the promise as the fix's "also" line. dimmers are the dimmers
// the command turns up, and first is the look asked about.
func (p *Promise) Text(dimmers []string, first string) string {
	var says []string
	switch {
	case len(p.dark) == 0 && len(p.reasons) == 0 && len(p.lit) > 1:
		says = append(says, fmt.Sprintf("Lights everything on %s: %s.", List(dimmers, "dimmers"), plural(len(p.lit), "look", "looks")))
	case len(p.dark) == 0 && len(p.reasons) == 0 && len(p.lit) == 1 && p.lit[0] == first:
		says = append(says, "Lights only "+first+".")
	case len(p.lit) > 0:
		says = append(says, "Lights "+List(p.lit, "looks")+".")
	case len(p.reasons) > 0 && len(p.dark) == 0:
		says = append(says, "What it lights is not known.")
	default:
		says = append(says, "Lights nothing.")
	}
	if len(p.dark) > 0 {
		one := len(p.dark) == 1
		says = append(says, capFirst(List(p.dark, "looks"))+map[bool]string{true: " stays", false: " stay"}[one]+
			" dark: the last frames measured, sent again with the dimmers turned up, light none of "+map[bool]string{true: "it", false: "them"}[one]+".")
	}
	for _, r := range p.reasons {
		says = append(says, "Whether "+List(p.unknown[r], "looks")+" will show is not known: "+r.Text())
	}
	return strings.Join(says, " ")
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
	return strconv.Itoa(n) + " " + many
}
