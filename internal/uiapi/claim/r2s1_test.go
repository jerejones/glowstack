// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import "testing"

// TestSummarySaysTheRestOnlyWhereThereIsARest holds FX2b's review 2, R2-S1:
// the light path's opening sentence gives "the rest are dark because …" only
// when some lights are measured dark, never after every light is already said
// as lit, on a strip that cannot light, or not known. The whole sentence, in
// both orders, with and without a dark remainder.
func TestSummarySaysTheRestOnlyWhereThereIsARest(t *testing.T) {
	const (
		L Reason = 250 // lit (the table's mark, not a reason)
		D Reason = 251 // measured dark
		W        = StripNotWorking
		A        = NotAnswering
	)
	lights := func(at ...Reason) Lights {
		l := Lights{known: true, n: len(at), lit: make([]bool, len(at)), why: make([]Reason, len(at))}
		for k, r := range at {
			switch r {
			case L:
				l.lit[k] = true
			case D:
			default:
				l.why[k] = r
			}
		}
		return l
	}
	const cause = "Controllers: a controller isn't answering"
	for _, c := range []struct {
		name string
		l    Lights
		want string
	}{
		{"lit, unwired, unanswered: no rest", lights(L, W, A),
			"1 of its 3 lights are lit; 1 stays dark, on strips that aren't connected yet; what 1 show is not known."},
		{"unanswered, unwired, lit: no rest", lights(A, W, L),
			"1 of its 3 lights are lit; 1 stays dark, on strips that aren't connected yet; what 1 show is not known."},
		{"lit, unwired, unanswered, dark: a rest", lights(L, W, A, D),
			"1 of its 4 lights are lit; 1 stays dark, on strips that aren't connected yet; what 1 show is not known; 1 is dark because a controller isn't answering."},
		{"dark, unanswered, unwired, lit: a rest", lights(D, A, W, L),
			"1 of its 4 lights are lit; 1 stays dark, on strips that aren't connected yet; what 1 show is not known; 1 is dark because a controller isn't answering."},
		{"lit and dark: a rest", lights(L, D),
			"1 of its 2 lights are lit; 1 is dark because a controller isn't answering."},
	} {
		if got := Summary(c.l, 1, cause, true, false); got != c.want {
			t.Errorf("%s:\n got %q\nwant %q", c.name, got, c.want)
		}
	}
}
