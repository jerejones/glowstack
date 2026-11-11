// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//go:build !race

package uiapi

// raceShorter is how much shorter the enumerated undo sequences are under
// the race detector.
const raceShorter = 0

// raceDetector is set when the tests run under the race detector.
const raceDetector = false
