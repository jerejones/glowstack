// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import (
	"strings"
	"testing"
)

// TestDarknessIsSaidOnlyOfTheLightsKnownDark holds FX2b's review 1, M6,
// and the rule FX1c's PT5 confirms: lights on strips that cannot light are
// said as dark, with that reason; "not known" is kept for lights that could
// light and are not measured. A mixture is never given the earliest one's
// reason for all of them, in either order, through each sentence a screen
// shows (LookHere, Summary, House with the path's aggregate reason).
func TestDarknessIsSaidOnlyOfTheLightsKnownDark(t *testing.T) {
	const (
		L Reason = 250 // lit (not a reason: the table's mark)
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
	type want struct{ has, not []string }
	for _, c := range []struct {
		name                 string
		l                    Lights
		agg                  Reason // what path.go gives House for the whole path
		here, summary, house want
	}{
		{"unwired then unanswered", lights(W, A), A,
			want{[]string{"What it shows is not known: Glowstack can't reach the controller.", "1 of 2 stays dark, on strips that aren't connected yet."}, []string{"It stays dark"}},
			want{[]string{"What it shows is not known", "1 of 2 stays dark, on strips that aren't connected yet."}, []string{"It stays dark"}},
			want{[]string{"1 of 2 stays dark, on strips that aren't connected yet", "1 of 2 are not known"}, []string{"It stays dark"}}},
		{"unanswered then unwired", lights(A, W), A,
			want{[]string{"What it shows is not known: Glowstack can't reach the controller.", "1 of 2 stays dark, on strips that aren't connected yet."}, []string{"It stays dark"}},
			want{[]string{"What it shows is not known", "1 of 2 stays dark, on strips that aren't connected yet."}, []string{"It stays dark"}},
			want{[]string{"1 of 2 stays dark, on strips that aren't connected yet", "1 of 2 are not known"}, []string{"It stays dark"}}},
		// The aggregate says strips (the path's strips step stopped them) while a light is not answering: House
		// takes the lights' own reasons, never the aggregate's darkness.
		{"unwired and unanswered, the aggregate says strips", lights(W, W, A), W,
			want{[]string{"What it shows is not known", "2 of 3 stay dark, on strips"}, []string{"It stays dark"}},
			want{[]string{"What it shows is not known"}, []string{"It stays dark"}},
			want{[]string{"2 of 3 stay dark, on strips that aren't connected yet", "1 of 3 are not known"}, []string{"It stays dark"}}},
		{"all unwired", lights(W, W, W), W,
			want{[]string{"It stays dark: it is on strips that aren't connected yet."}, []string{"not known"}},
			want{[]string{"It stays dark"}, []string{"not known"}},
			want{[]string{"It stays dark"}, []string{"not known"}}},
		{"all unanswered", lights(A, A), A,
			want{[]string{"What it shows is not known: Glowstack can't reach the controller."}, []string{"dark", "connected"}},
			want{[]string{"What it shows is not known"}, []string{"stays dark", "connected"}},
			want{[]string{"What it shows is not known: Glowstack can't reach the controller."}, []string{"dark", "connected"}}},
		{"lit, unwired, unanswered", lights(L, W, A), A,
			want{[]string{"Shows on 1 of its 3 lights here.", "1 stays dark, on strips that aren't connected yet.", "1 of them is not known"}, []string{"It stays dark"}},
			want{[]string{"1 of its 3 lights are lit; 1 stays dark, on strips that aren't connected yet; what 1 show is not known"}, []string{"It stays dark"}},
			want{[]string{"1 of 3 stays dark, on strips that aren't connected yet", "1 of 3 are not known"}, []string{"It stays dark"}}},
		{"unanswered, lit, unwired", lights(A, L, W), A,
			want{[]string{"1 stays dark, on strips that aren't connected yet.", "1 of them is not known"}, []string{"It stays dark"}},
			want{[]string{"1 stays dark, on strips that aren't connected yet; what 1 show is not known"}, []string{"It stays dark"}},
			want{[]string{"1 of 3 stays dark, on strips that aren't connected yet", "1 of 3 are not known"}, []string{"It stays dark"}}},
		{"lit and unwired", lights(L, W, W), W,
			want{[]string{"2 stay dark, on strips that aren't connected yet."}, []string{"not known"}},
			want{[]string{"2 stay dark, on strips that aren't connected yet"}, []string{"not known"}},
			want{[]string{"2 of 3 stay dark, on strips that aren't connected yet"}, []string{"not known"}}},
		{"dark, unwired, unanswered", lights(D, W, A), A,
			want{[]string{"What it shows is not known", "1 of 3 stays dark, on strips"}, []string{"It stays dark"}},
			want{[]string{"What it shows is not known"}, []string{"It stays dark"}},
			want{[]string{"1 of 3 lights are dark", "1 of 3 stays dark, on strips that aren't connected yet", "1 of 3 are not known"}, []string{"It stays dark"}}},
		{"dark and unwired", lights(W, D), W,
			want{[]string{"It stays dark"}, []string{"not known"}},
			want{[]string{"It stays dark"}, []string{"not known"}},
			want{[]string{"1 of 2 lights are dark", "1 of 2 stays dark, on strips that aren't connected yet"}, []string{"not known"}}},
	} {
		for _, s := range []struct {
			what string
			got  string
			w    want
		}{
			{"LookHere", LookHere(c.l, 0), c.here},
			{"Summary", Summary(c.l, 1, "Controllers: a controller isn't answering", false, false), c.summary},
			{"House", House(c.l, 2, 1, c.agg), c.house},
		} {
			for _, h := range s.w.has {
				if !strings.Contains(s.got, h) {
					t.Errorf("%s, %s: %q lacks %q", c.name, s.what, s.got, h)
				}
			}
			for _, n := range s.w.not {
				if strings.Contains(s.got, n) {
					t.Errorf("%s, %s: %q says %q", c.name, s.what, s.got, n)
				}
			}
		}
	}
}
