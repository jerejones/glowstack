// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package health

import "time"

// Schedule gives a test Run's schedule and a word after each round of checks.
func Schedule(m *Monitor, ticks func(d time.Duration) (<-chan time.Time, func()), checked func()) {
	m.ticks, m.checked = ticks, checked
}
