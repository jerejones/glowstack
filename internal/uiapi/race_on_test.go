// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

//go:build race

package uiapi

// raceShorter is how much shorter the enumerated undo sequences are under
// the race detector.
const raceShorter = 1

// raceDetector is set when the tests run under the race detector (the
// full check): large matrices then run a reduced set (the brief's rule on
// a package's test time), and run in full without it.
const raceDetector = true
