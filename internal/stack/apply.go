// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"errors"
	"fmt"

	"github.com/jerejones/glowstack/internal/journal"
)

// ApplyItem builds a new layer, or changes a copy of the live layer Edit.
// Build runs under the stack lock.
type ApplyItem struct {
	Edit  string
	Build func(*Layer) error
}

// Apply edits in place and pushes additions bottom first, returning IDs in
// request order. Only takes all other saved layers off with their usual fades.
func (s *Stack) Apply(by journal.By, items []ApplyItem, only bool) ([]string, error) {
	if len(items) == 0 {
		return nil, errors.New("no layers to apply")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now, nextID := s.clock.Now(), s.nextID
	edits := make(map[int]*entry)
	var adds []*entry
	ids := make([]string, len(items))
	ev := s.event(by, journal.PutOn, now)
	for i, item := range items {
		var l Layer
		j := -1
		if item.Edit != "" {
			j = s.find(item.Edit)
			if j < 0 || s.entries[j].Ephemeral {
				return nil, fmt.Errorf("%w: %q", ErrNotFound, item.Edit)
			}
			if edits[j] != nil {
				return nil, fmt.Errorf("duplicate edit of layer %q", item.Edit)
			}
			l = s.entries[j].editCopy()
		}
		if err := item.Build(&l); err != nil {
			return nil, err
		}
		if j >= 0 {
			e, err := s.prepareEdit(by, s.entries[j], now, l)
			if err != nil {
				return nil, err
			}
			edits[j], ids[i] = e, e.ID
			continue
		}
		if l.ID != "" || l.Ephemeral {
			return nil, errors.New("apply needs a new saved layer without an id")
		}
		e, err := s.preparePush(by, l, now, &nextID)
		if err != nil {
			return nil, err
		}
		adds = append(adds, e)
		ids[i] = e.ID
	}

	// Nothing below can fail. Keep fading entries in place and calibration on top.
	var ephemeral []*entry
	kept := s.entries[:0]
	for i, e := range s.entries {
		switch {
		case !e.removedAt.IsZero():
		case e.Ephemeral:
			ephemeral = append(ephemeral, e)
			continue
		case edits[i] != nil:
			ev.Was = append(ev.Was, e.Layer)
			e = edits[i]
			ev.Layers = append(ev.Layers, e.Layer)
		case only:
			ev.Off = append(ev.Off, e.Layer)
			s.remove(e, now)
		}
		kept = append(kept, e)
	}
	for _, e := range adds {
		ev.Layers = append(ev.Layers, e.Layer)
		if len(ev.Was) > 0 {
			ev.Was = append(ev.Was, Layer{})
		}
	}
	s.entries = append(append(kept, adds...), ephemeral...)
	s.nextID = nextID
	s.changed(ev)
	return ids, nil
}
