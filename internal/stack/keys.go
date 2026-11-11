// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"fmt"
	"math/big"
)

// Key is a layer's place in the order, a key it keeps (the build's
// decision 18, addendum): a position, an exact fraction that can always be
// divided again, and a serial number from one counter that is never
// reused. Keys compare by position, then serial, so no two layers' keys
// are ever equal, whether the layers are on or off: a key held by a layer
// taken off (in an undo's inverse) is never given to another layer, and
// two that share a position by coincidence are still strictly ordered.
//
// A layer pushed gets a position above every position given before and a
// fresh serial; one Reinstate moves gets a position between its new
// neighbors' and a fresh serial; one put back with its key (PutBack) goes
// above every live layer with a smaller key and below every one with a
// larger. The zero Key is none.
type Key struct {
	Pos    *big.Rat // never changed once made; nil for none
	Serial uint64
}

// IsZero reports whether k is no key.
func (k Key) IsZero() bool { return k.Pos == nil }

// Less reports whether k comes before o: lower position, or the same
// position and a lower serial.
func (k Key) Less(o Key) bool {
	if c := k.Pos.Cmp(o.Pos); c != 0 {
		return c < 0
	}
	return k.Serial < o.Serial
}

func (k Key) String() string {
	if k.IsZero() {
		return "none"
	}
	return fmt.Sprintf("%s#%d", k.Pos.RatString(), k.Serial)
}

// keyGen gives keys: the highest position given, and the last serial.
type keyGen struct {
	top    *big.Rat
	serial uint64
}

// above is a key above every position given before.
func (g *keyGen) above() Key {
	top := new(big.Rat)
	if g.top != nil {
		top.Set(g.top)
	}
	top.Add(top, big.NewRat(1, 1))
	g.top = top
	g.serial++
	return Key{Pos: top, Serial: g.serial}
}

// at is a key at position n, for numbering the layers read at a start.
func (g *keyGen) at(n int64) Key {
	pos := big.NewRat(n, 1)
	g.saw(Key{Pos: pos})
	g.serial++
	return Key{Pos: pos, Serial: g.serial}
}

// between is a key between lo's position and hi's, with a fresh serial;
// a nil lo is the bottom, a nil hi the top. lo's position must be below
// hi's.
func (g *keyGen) between(lo, hi *Key) Key {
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
		return Key{Pos: new(big.Rat).Sub(hi.Pos, big.NewRat(1, 1)), Serial: g.serial}
	}
	pos := new(big.Rat).Add(lo.Pos, hi.Pos)
	pos.Quo(pos, big.NewRat(2, 1))
	g.serial++
	return Key{Pos: pos, Serial: g.serial}
}

// saw keeps the highest position up to date with a key put back.
func (g *keyGen) saw(k Key) {
	if g.top == nil || k.Pos.Cmp(g.top) > 0 {
		g.top = k.Pos
	}
}

// rekey keeps as many of the entries' keys as stay in order (the longest
// run of them), and gives each of the others a key between its
// neighbors'. Entries are the live, saved layers, bottom first; one with
// no key gets one. A kept key whose position leaves no room below it for
// the entry before is given a new key too. It reports whether a layer in
// live (on before the change) was given a new key: it was moved.
func (g *keyGen) rekey(entries []*entry, live map[string]*entry) (moved bool) {
	n := len(entries)
	best, prev := make([]int, n), make([]int, n)
	end := -1
	for i, e := range entries {
		best[i], prev[i] = 0, -1
		if e.Key.IsZero() {
			continue
		}
		best[i] = 1
		for j := range i {
			if !entries[j].Key.IsZero() && entries[j].Key.Less(e.Key) && best[j]+1 > best[i] {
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
	for i, e := range entries {
		var lo *Key
		if i > 0 {
			lo = &entries[i-1].Key
		}
		if keep[i] && (lo == nil || lo.Pos.Cmp(e.Key.Pos) < 0) {
			g.saw(e.Key)
			continue
		}
		keep[i] = false
		var hi *Key
		for j := i + 1; j < n; j++ {
			if !keep[j] {
				continue
			}
			if lo == nil || lo.Pos.Cmp(entries[j].Key.Pos) < 0 {
				hi = &entries[j].Key
				break
			}
			keep[j] = false // no room below it: it is given a new key too
		}
		if _, on := live[e.ID]; on && !e.Key.IsZero() {
			moved = true
		}
		e.Key = g.between(lo, hi)
	}
	return moved
}
