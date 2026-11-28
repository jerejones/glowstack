// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package site

import "github.com/jerejones/glowstack/internal/uiapi/wire"

// What shows on each place, for a list of places to say what is true of
// the whole of one (FX1, D2): "Everything · White" only when White is
// what shows on every light of Everything, never because it is on one
// small place inside it. Worked out here, once per house message, so that
// no screen guesses it from the list of looks.
//
// Coverage is structural, from place sets, as the place sheet's core
// sample is (plan 3.2): a look shows on the lights of its place that no
// look above it covers, and a look covers what is under it unless it is
// see-through. What a light then shows is the set of looks that show on
// it. A place is whole when every one of its lights shows the same set;
// wiring is a separate fact (a strip's condition) and does not enter it.

// placeShows lists, for each place of the site that any look shows on,
// the looks that show on it (top first) and whether they show on all of
// it, in the site document's order of places. looks are top first, with
// their lights (sorted global ids) and whether they cover what is under.
func PlaceShows(st *wire.Site, lights int, looks []ShownLook) []wire.HousePlace {
	if len(looks) == 0 {
		return []wire.HousePlace{}
	}
	// sig[k] names the set of looks showing on light k: 0 is none; sets
	// are made top first, so each is its parent set and one more look.
	type set struct{ parent, look int }
	sets := []set{{-1, -1}}
	next := map[[2]int]int32{}
	sig := make([]int32, lights)
	closed := make([]bool, lights)
	for i, l := range looks {
		for _, k := range l.Lights {
			if k < 0 || int(k) >= lights || closed[k] {
				continue
			}
			key := [2]int{int(sig[k]), i}
			s, ok := next[key]
			if !ok {
				s = int32(len(sets))
				sets = append(sets, set{int(sig[k]), i})
				next[key] = s
			}
			sig[k] = s
			if l.Covers {
				closed[k] = true
			}
		}
	}
	out := []wire.HousePlace{}
	for _, p := range st.Places {
		first, whole, seen := int32(-1), true, map[int32]bool{}
		for _, r := range p.Spans {
			for k := max(r[0], 0); k <= r[1] && int(k) < lights; k++ {
				s := sig[k]
				if first < 0 {
					first = s
				} else if s != first {
					whole = false
				}
				seen[s] = true
			}
		}
		on := make([]bool, len(looks))
		for s := range seen {
			for x := int(s); x > 0; x = sets[x].parent {
				on[sets[x].look] = true
			}
		}
		hp := wire.HousePlace{ID: p.ID, Looks: []string{}, Whole: whole && first > 0}
		for i, l := range looks {
			if on[i] {
				hp.Looks = append(hp.Looks, l.ID)
			}
		}
		if len(hp.Looks) > 0 {
			out = append(out, hp)
		}
	}
	return out
}

// shownLook is a look on the house as placeShows reads it.
type ShownLook struct {
	ID     string
	Lights []int32
	Covers bool
}
