// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package mapview

import "github.com/jerejones/glowstack/internal/frames"

// The map's frames, their message and their pixel ranges are
// internal/frames'; these names are kept for the map's callers.
type (
	// Snapshot is one captured frame for the map.
	Snapshot = frames.Frame
	// Range is an inclusive range of global pixel ids.
	Range = frames.Range
	// OutputPower is the current drawn by one WLED output (output 0 is
	// a controller total in PowerReport.Controllers).
	OutputPower = frames.OutputPower
)

// The map's two feeds (see "House frames and preview frames" in the
// package doc).
const (
	streamHouse   = "house"
	streamPreview = "preview"
)
