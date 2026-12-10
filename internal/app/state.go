// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"encoding/json"
	"fmt"
	"maps"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// StateFile is the data folder's state: the looks on the house, the
// dimmers (with who set them and their last lit levels) and the WLED
// devices' state, written by one saver (a.saver) at most every
// SaveInterval.
const StateFile = config.StateFileName

// stateDoc is state.json. Its schema and layers are package stack's
// (stack.State); the rest is the app's.
type stateDoc struct {
	stack.State
	Dimmers *dimmersDoc `json:"dimmers"`
	// LastLit is each dimmer's level before it was last set to 0 (LastLit),
	// by zone id; "" is the whole house.
	LastLit map[string]float64 `json:"last_lit,omitempty"`
	// WLED is the WLED devices' own state (package wled): their preset ids
	// and the level each turns on at.
	WLED json.RawMessage `json:"wled,omitempty"`
}

type dimmersDoc struct {
	Master float64            `json:"master"`
	Zones  map[string]float64 `json:"zones,omitempty"`
	// SetBy is who set each dimmer and when, by zone id; "" is the whole
	// house.
	SetBy map[string]Setter `json:"set_by,omitempty"`
}

// loadState restores state.json: the layers unless the boot is dark, and
// always the dimmers, their last lit levels and the WLED state. A missing
// file is a fresh start.
func (a *App) loadState() error {
	lv := &a.levels
	// Version 1 makes the first frame compute the gains.
	lv.master, lv.zones, lv.version = 1, map[string]float64{}, 1
	lv.setters, lv.lit = map[string]Setter{}, map[string]float64{}
	data, err := a.Store.Read(StateFile)
	if storage.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var doc stateDoc
	if err := json.Unmarshal(data, &doc); err != nil {
		return fmt.Errorf("%s: %w", StateFile, err)
	}
	if a.Current().Config.Settings.Boot != BootDark {
		restored, err := a.Stack.Restore(data)
		if err != nil {
			return fmt.Errorf("%s: %w", StateFile, err)
		}
		a.Restored = append(a.Restored, restored...)
	}
	if d := doc.Dimmers; d != nil {
		if validLevel(d.Master) == nil {
			lv.master = d.Master
		}
		for z, v := range d.Zones {
			if validLevel(v) == nil && hasZone(a.Current().Config, z) {
				lv.zones[z] = v
			}
		}
		// Who set a dimmer is kept only while it is still at what they set.
		for z, s := range d.SetBy {
			level, ok := lv.zones[z]
			if z == "" {
				level, ok = lv.master, true
			} else if !ok {
				level = 1
			}
			if (z == "" || hasZone(a.Current().Config, z)) && s.Level == level {
				lv.setters[z] = s
			}
		}
	}
	for z, v := range doc.LastLit {
		if validLevel(v) == nil && v > 0 && (z == "" || hasZone(a.Current().Config, z)) {
			lv.lit[z] = v
		}
	}
	lv.wled = doc.WLED
	return nil
}

// saveState is the saver's write of state.json, with st's layers.
func (a *App) saveState() error { return a.writeState(a.Stack) }

func (a *App) writeState(st *stack.Stack) error {
	// One snapshot of the dimmers and the layers, in lock order (stateMu,
	// then the stack's), so a house change never lands between them; the
	// encoding and the write are done after.
	lv := &a.levels
	lv.lock()
	layers := st.Snapshot()
	doc := stateDoc{
		Dimmers: &dimmersDoc{Master: lv.master, Zones: maps.Clone(lv.zones), SetBy: maps.Clone(lv.setters)},
		LastLit: maps.Clone(lv.lit),
		WLED:    lv.wled,
	}
	lv.stateMu.Unlock()
	doc.State = stack.StateOf(layers)
	data, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	return a.Store.Write(StateFile, data)
}

// WLEDState is the WLED devices' state as state.json last had it (nil for
// none): package wled's to read.
func (a *App) WLEDState() json.RawMessage {
	a.levels.lock()
	defer a.levels.stateMu.Unlock()
	return a.levels.wled
}

// SetWLEDState replaces the WLED devices' state, to be saved with the
// rest of state.json.
func (a *App) SetWLEDState(data json.RawMessage) {
	a.levels.lock()
	a.levels.wled = data
	a.levels.stateMu.Unlock()
	a.saver.Trigger()
}

// WLEDOnLevels returns the level each WLED zone device remembers turning
// on at, 0 to 1. A zone that has none isn't listed.
func (a *App) WLEDOnLevels() map[string]float64 {
	levels := map[string]float64{}
	var f struct {
		Zones map[string]struct {
			Bri int `json:"bri"`
		} `json:"zones"`
	}
	if json.Unmarshal(a.WLEDState(), &f) != nil {
		return levels
	}
	for z, b := range f.Zones {
		if b.Bri >= 1 && b.Bri <= 255 {
			levels[z] = float64(b.Bri) / 255
		}
	}
	return levels
}
