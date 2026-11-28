// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import "encoding/json"

// WLEDSavedFile is the devices' file in the data folder: the WLED preset id
// of every Glowstack preset seen, so they don't move, and each device's
// last brightness, so it turns on where it was after a restart.
const WLEDSavedFile = "wled.json"

type wledSavedLevels struct {
	Schema int `json:"schema"`
	Zones  map[string]struct {
		Bri int `json:"bri"`
	} `json:"zones"`
}

// WLEDOnLevels returns the level each WLED zone device remembers turning on
// at, 0 to 1, from the devices' file, read under the data gate. A zone that
// has none isn't listed.
func (a *App) WLEDOnLevels() map[string]float64 {
	levels := map[string]float64{}
	h, unlock := a.LockData()
	data, err := h.Read(WLEDSavedFile)
	unlock()
	if err != nil {
		return levels
	}
	var f wledSavedLevels
	if json.Unmarshal(data, &f) != nil || f.Schema != 1 {
		return levels
	}
	for z, b := range f.Zones {
		if b.Bri >= 1 && b.Bri <= 255 {
			levels[z] = float64(b.Bri) / 255
		}
	}
	return levels
}
