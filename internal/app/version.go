// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import "fmt"

// HouseVersion is the version of what the house shows: the config's
// generation, the stack's version (every change to a look, fades finishing
// included) and the dimmers' (every level set). Anything that can change
// what the lights are sent moves it. A promise about the lights is worked
// out at one version and holds only at it (review 6 of WP2, M1); a
// command acting on a promise names it, and refuses when the house has
// moved (decision 19).
type HouseVersion struct {
	Gen, Stack, Dimmers uint64
}

// String is the version as the wire carries it.
func (v HouseVersion) String() string { return fmt.Sprintf("%d.%d.%d", v.Gen, v.Stack, v.Dimmers) }

// HouseVersion is the house's version now. The dimmers' lock is taken
// before the stack's, as Change takes them.
func (a *App) HouseVersion() HouseVersion {
	lv := &a.levels
	lv.lock()
	defer lv.stateMu.Unlock()
	return HouseVersion{Gen: a.Current().Gen, Stack: a.Stack.Version(), Dimmers: lv.version}
}

// Version is the house's version as the change found it, before anything
// it stages.
func (h *House) Version() HouseVersion {
	return HouseVersion{Gen: h.a.Current().Gen, Stack: h.Stack.Version(), Dimmers: h.a.levels.version}
}
