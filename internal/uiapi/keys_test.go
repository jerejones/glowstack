// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"math/big"

	"github.com/jerejones/glowstack/internal/stack"
)

// tKeys gives order keys by the rule (decision 18's addendum, review 11's
// R16), written again for the model and the log's oracle: a position
// above every one given, or halfway between two, and a fresh serial; keys
// compare by position, then serial.
type tKeys struct {
	top    *big.Rat
	serial uint64
}

func (g *tKeys) above() stack.Key {
	top := big.NewRat(1, 1)
	if g.top != nil {
		top.Add(top, g.top)
	}
	g.top = top
	g.serial++
	return stack.Key{Pos: top, Serial: g.serial}
}

func (g *tKeys) between(lo, hi *stack.Key) stack.Key {
	switch {
	case hi == nil:
		k := g.above()
		if lo != nil && lo.Pos.Cmp(k.Pos) >= 0 {
			k.Pos = new(big.Rat).Add(lo.Pos, big.NewRat(1, 1))
			g.top = k.Pos
		}
		return k
	case lo == nil:
		g.serial++
		return stack.Key{Pos: new(big.Rat).Sub(hi.Pos, big.NewRat(1, 1)), Serial: g.serial}
	}
	pos := new(big.Rat).Add(lo.Pos, hi.Pos)
	g.serial++
	return stack.Key{Pos: pos.Quo(pos, big.NewRat(2, 1)), Serial: g.serial}
}

func (g *tKeys) saw(k stack.Key) {
	if g.top == nil || k.Pos.Cmp(g.top) > 0 {
		g.top = k.Pos
	}
}

// rekey is the keys of a list, bottom first, put in order: the longest run
// already in order (with room between positions) stays, each other gets a
// key between its neighbors'. changed says which were given a new key.
func (g *tKeys) rekey(ks []stack.Key) (changed []bool) {
	n := len(ks)
	best, prev := make([]int, n), make([]int, n)
	end := -1
	for i := range ks {
		best[i], prev[i] = 0, -1
		if ks[i].IsZero() {
			continue
		}
		best[i] = 1
		for j := range i {
			if !ks[j].IsZero() && ks[j].Less(ks[i]) && best[j]+1 > best[i] {
				best[i], prev[i] = best[j]+1, j
			}
		}
		if end < 0 || best[i] > best[end] {
			end = i
		}
	}
	keep := make([]bool, n)
	for i := end; i >= 0; i = prev[i] {
		keep[i] = true
	}
	changed = make([]bool, n)
	for i := range ks {
		var lo *stack.Key
		if i > 0 {
			lo = &ks[i-1]
		}
		if keep[i] && (lo == nil || lo.Pos.Cmp(ks[i].Pos) < 0) {
			g.saw(ks[i])
			continue
		}
		keep[i] = false
		var hi *stack.Key
		for j := i + 1; j < n; j++ {
			if !keep[j] {
				continue
			}
			if lo == nil || lo.Pos.Cmp(ks[j].Pos) < 0 {
				hi = &ks[j]
				break
			}
			keep[j] = false
		}
		changed[i] = true
		ks[i] = g.between(lo, hi)
	}
	return changed
}
