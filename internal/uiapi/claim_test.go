// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// lightWords are the words a sentence uses to say what the lights do:
// that they show, are lit or dark, are held back, or will light.
var lightWords = regexp.MustCompile(`(?i)\b(shows|showing|would show|will show|will light|lights? (only|everything|again|once|nothing)|stays? dark|lit on|is lit|are lit|holding|lets no light|as they were|dark on|are dark|is dark|is sent|was sent|are sent|were sent|darkens|sends no light|cover what|covers what|hidden under)\b`)

// claimExempt are the strings outside package claim that use those words
// and are not claims about the lights, with why (review 5 of WP2).
var claimExempt = map[string]string{
	// Field names and wire values.
	`json:"showing"`: "the house topic's field name",
	`json:"shows"`:   "E3b's power topic field name",
	// Errors that name a question or a command; they claim nothing.
	"since that was sent, so it wasn't done":                   "a command, not light",
	"That was sent before the connection to Glowstack dropped": "a command, not light",
	"the undo_step this screen was showing":                    "F5a: an undo error naming the step a screen showed",
	// WP1's try-on feed (tryfeed.go): what a screen draws, not the lights.
	"is already showing try-ons on ":       "WP1: screens showing try-ons",
	"this screen shows the house as it is": "WP1: what a screen draws",
	// Glowstack's own sending (the controller's output switched off):
	// a fact of the sink, not of the lights.
	"nothing is sent to ":                   "Glowstack not sending to a controller",
	"Ask why a look is dark or why a strip": "the /why error naming its two questions",
	// E3b's line (power.go, slice E3b): every figure in it is read from the
	// sample's scales, the record; it is E3b's, kept as it is.
	". Part of it shows ": "E3b's held line, from the record",
	". The house shows ":  "E3b's held line, from the record",
	// F5a's place check (house.go): a place with none of the look's lights
	// in it; membership, not light.
	"would show nothing on":          "F5a: the place holds none of the look's lights",
	"so it would show nothing there": "F5a: the place holds none of the look's lights",
	`json:"shows,omitempty"`:         "E9b: the looks topic's shows (the noun)",
	"so shows can't be kept":         "E9b: shows, the noun",
	" out of the shows":              "E9b: shows, the noun",
	" back to the shows":             "E9b: shows, the noun",
	"the most it holds":              "decision 32: a session's drafts of shows, the noun",
	"in the shows to undo":           "decision 32: the editor's undo, shows the noun",
	"The shows changed since":        "decision 32: a save refused, shows the noun",
}

// claimExact are whole strings that use a light word and are not claims.
var claimExact = map[string]string{
	"shows": "decision 32: the shows topic's name",
}

// No string in the package says what the lights do except through package
// claim, which needs a record, a simulation or a reason to say it: every
// string literal in the package's code is read, and one with a light word
// must be listed in claimExempt with why it is not a claim. An exemption
// may match nothing on this branch: some are for the branches it is
// merged with (WP1's try-on feed).
func TestEveryLightSentenceIsAClaim(t *testing.T) {
	t.Parallel()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		f, err := parser.ParseFile(fset, name, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(f, func(n ast.Node) bool {
			lit, ok := n.(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			s, err := strconv.Unquote(lit.Value)
			if err != nil || !lightWords.MatchString(s) {
				return true
			}
			if _, ok := claimExact[s]; ok {
				return true
			}
			for k := range claimExempt {
				if strings.Contains(s, k) {
					return true
				}
			}
			t.Errorf("%s: %q says what the lights do outside package claim", fset.Position(lit.Pos()), s)
			return true
		})
	}
}
