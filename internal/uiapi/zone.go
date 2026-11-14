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
// The server's own zone, time.Local, is named by Go only as "Local", so
// its IANA name is found where the system says it: $TZ, else the target of
// /etc/localtime ("server"). With neither, the zone the server is in now is
// given as a fixed offset ("Etc/GMT+5" is five hours behind), which reads
// a clock change wrongly, and says so ("server_offset").
func zoneName(z *time.Location, now time.Time, tz string, localtime func() (string, error)) (name, from string) {
	if z != time.Local {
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
	_, offset := now.In(time.Local).Zone()
	if offset%3600 != 0 {
		return "UTC", "server_offset" // no Etc zone for part of an hour: UTC, said as such
	}
	h := -offset / 3600 // Etc/GMT's sign is the other way round
	if h == 0 {
		return "UTC", "server_offset"
	}
	return fmt.Sprintf("Etc/GMT%+d", h), "server_offset"
}

// serverZoneName is zoneName on this machine.
func serverZoneName(z *time.Location, now time.Time) (string, string) {
	return zoneName(z, now, os.Getenv("TZ"), func() (string, error) { return os.Readlink("/etc/localtime") })
}
