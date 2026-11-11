// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package claim

import "testing"

// The power step's words follow the measured counts, at each boundary
// (review 8 of WP2, M3): none black, one, all but one, all; and none held
// back, some, all. "No light through" is said only when the limit has all
// of the lights at 0%.
func TestPowerWordsFollowTheCounts(t *testing.T) {
	for _, c := range []struct {
		black, held, of     int
		text, title, short string
	}{
		{0, 0, 10, "The power limit isn't holding these lights back.", "", ""},
		{0, 1, 10, "The power limit is holding back 1 of these 10 lights.", "", ""},
		{0, 10, 10, "The power limit is holding these lights back.", "", ""},
		{1, 1, 10, "The power limit has 1 of these 10 lights at 0%.", "Power: the limit has 1 of 10 lights at 0%", "the power limit has 1 of 10 lights at 0%"},
		{9, 10, 10, "The power limit has 9 of these 10 lights at 0%.", "Power: the limit has 9 of 10 lights at 0%", "the power limit has 9 of 10 lights at 0%"},
		{10, 10, 10, "The power limit lets no light through to these lights.", "Power: the limit lets no light through", "the power limit lets no light through"},
	} {
		p := Power{known: true, black: c.black, held: c.held, of: c.of}
		if p.Text() != c.text || p.Title() != c.title || p.Short() != c.short {
			t.Errorf("%d black, %d held of %d: %q / %q / %q", c.black, c.held, c.of, p.Text(), p.Title(), p.Short())
		}
	}
}
