// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"path/filepath"
	"strings"
	"testing"
)

// Where the house is is optional in glowstack.yaml (slice E8): absent in
// the example, read when given, and refused out of range.
func TestLocation(t *testing.T) {
	c, err := Load(filepath.Join(exampleDir, "config"), "")
	if err != nil {
		t.Fatal(err)
	}
	if c.Settings.Location != nil {
		t.Errorf("examples/fictional has a location: %+v", c.Settings.Location)
	}
	dir := writeConfig(t, map[string]string{SettingsFileName: "schema: 1\nlocation: { latitude: 52, longitude: 5, time_zone: Europe/Amsterdam }\n"})
	c, err = Load(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if l := c.Settings.Location; l == nil || l.Latitude != 52 || l.Longitude != 5 || l.TimeZone != "Europe/Amsterdam" || l.Pos.Line != 2 {
		t.Errorf("location: %+v", l)
	}
	for body, want := range map[string]string{
		"location: { latitude: 91, longitude: 5 }":                    "latitude 91",
		"location: { latitude: 1, longitude: -181 }":                  "longitude -181",
		"location: { latitude: 1, longitude: 1, time_zone: Nowhere }": `"Nowhere" is not a time zone`,
		"location: { latitude: 1, longitude: 1, altitude: 10 }":       `unknown field "altitude"`,
	} {
		_, err := Load(writeConfig(t, map[string]string{SettingsFileName: "schema: 1\n" + body + "\n"}), "")
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v", body, err)
		}
	}
}
