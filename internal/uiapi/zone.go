// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"os"
	"strings"
	"time"
)

// zoneName names the zone the schedule reads every time of day in, so a
// screen can read the server's times in the server's clock and never in
// its own (WP18 review 1, M5). The site's zone has its own name ("site").
// The server's own zone, local, is named by Go only as "Local", so its IANA
// name is found where the system says it: $TZ, else the target of
// /etc/localtime ("server"). With neither (an /etc/localtime that is a
// copied file, say), the server's own offset now is given as an offset
// zone, "+05:30" or "-04:00", fractional hours included, which Intl reads
// as that fixed clock; a clock change is not followed, and the page says so
// ("server_offset"; review 2, R2-M3). It is never UTC unless the server's
// clock is.
func zoneName(z, local *time.Location, now time.Time, tz string, localtime func() (string, error)) (name, from string) {
	if z != local {
		return z.String(), "site"
	}
	if n := strings.TrimPrefix(tz, ":"); n != "" {
		if _, err := time.LoadLocation(n); err == nil {
			return n, "server"
		}
	}
	if target, err := localtime(); err == nil {
		if _, n, ok := strings.Cut(target, "zoneinfo/"); ok {
			if _, err := time.LoadLocation(n); err == nil {
				return n, "server"
			}
		}
	}
	return offsetName(now.In(local)), "server_offset"
}

// offsetName is a moment's offset from UTC as an offset zone: "+05:30".
func offsetName(t time.Time) string {
	_, offset := t.Zone()
	sign := '+'
	if offset < 0 {
		sign, offset = '-', -offset
	}
	return fmt.Sprintf("%c%02d:%02d", sign, offset/3600, offset%3600/60)
}

// serverZoneName is zoneName on this machine.
func serverZoneName(z *time.Location, now time.Time) (string, string) {
	return zoneName(z, time.Local, now, os.Getenv("TZ"), func() (string, error) { return os.Readlink("/etc/localtime") })
}
