// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"io/fs"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/names"
)

// Places kept by the app (slice E7): the overlay in the data folder's
// places.yaml names, orders and groups places over areas.yaml. It never
// changes which lights a place is, so the stack, the outputs and the WLED
// devices' segments are as they were; only the words and the order a
// screen shows change.

// ErrPlacesFile: places.yaml does not load, so it is not rewritten.
var ErrPlacesFile = errors.New("places.yaml doesn't load")

// SetPlaces replaces the places overlay with p, as by, and reloads, so
// every screen reads the new names and order at once. text is the
// change's sentence for the history ("Phone 1 renamed Porch rail to
// Rail"). The write and the reload are one step: if the reload fails,
// the old file is put back.
func (a *App) SetPlaces(by journal.By, text string, ids []string, p config.Places) error {
	if a.opts.DataDir == "" {
		return errors.New("no data folder: keeping places needs --data")
	}
	a.presetMu.Lock()
	defer a.presetMu.Unlock()
	old, err := a.Store.Read(config.PlacesFileName)
	if errors.Is(err, fs.ErrNotExist) {
		old = nil
	} else if err != nil {
		return err
	}
	data, err := config.EncodePlacesFile(p)
	if err != nil {
		return err
	}
	if _, err := a.writeConfig(by, config.PlacesFileName, data, old); err != nil {
		return fmt.Errorf("%w: %v", ErrPlacesFile, err)
	}
	a.Journal.Record(journal.Entry{By: by, What: journal.Place, IDs: ids, Text: text})
	return nil
}

// ZoneName is a zone as a person reads it: the name given it here, else
// the one made from its id and its WLED device's name.
func (a *App) ZoneName(zone string) string {
	cfg := a.Current().Config
	for _, z := range cfg.Zones {
		if z.ID == zone {
			if n := cfg.Places.Names[z.Area]; n != "" {
				return n
			}
			return names.Zone(z.ID, z.Device.Name)
		}
	}
	return names.Humanize(zone)
}

// groupFor is the overlay group whose places are exactly ids, in any
// order, or nil. Its places are compared as ids: a group of a zone and a
// place is that zone's id and the place's.
func groupFor(p config.Places, ids []string) *config.PlaceGroup {
	if len(ids) < 2 {
		return nil
	}
	want := slices.Sorted(slices.Values(ids))
	for i := range p.Groups {
		g := &p.Groups[i]
		if slices.Equal(slices.Sorted(slices.Values(g.Places)), want) {
			return g
		}
	}
	return nil
}
