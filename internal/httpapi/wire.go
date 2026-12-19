// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/schedule"
)

// Wire is one value of every type the API sends or takes as JSON, for
// internal/httpapi/tsgen to write as TypeScript. A new reply type goes
// here.
var Wire = []any{
	Site{}, Layer{}, ApplyReply{}, DimmersReply{}, UndoReply{}, app.UndoState{},
	PresetList{}, SavedPreset{}, Description{},
	LibShow{}, LibTravel{}, LibZone{}, LibController{},
	WiringStrip{}, TravelValues{}, MeasuredAnchor{}, PlaceLights{}, PowerOverlay{},
	calibrate.State{}, schedule.Entry{}, ScheduleState{},
	Why{}, Light{}, Status{}, Health{}, APIError{},
	Update{}, HouseUpdate{}, SiteGen{}, ClientMessage{},
}
