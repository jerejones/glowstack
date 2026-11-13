// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package schedule

import (
	"math"
	"time"
)

// Sunset is the moment the sun sets on the evening of date d at a place:
// the sunset in d's noon-to-noon night in the site's zone loc, which far
// north in summer can be after midnight. It is the upper edge of the sun
// at the horizon, with the usual allowance for refraction (the sun's
// center 0.833° below it).
// It is false where the sun does not set that day (a polar day or night).
//
// The sun's place is NOAA's (the solar calculator's equations, after
// Meeus), good to about a minute between 72° south and 72° north, which is
// all a start "at sunset" needs: the start is the minute it falls in.
func Sunset(d Date, lat, lon float64, loc *time.Location) (time.Time, bool) {
	t, ok := sunsetUTC(d, lat, lon)
	if !ok {
		return time.Time{}, false
	}
	// The sunset of d's night: where it falls in another night (a zone
	// far from its longitude), take the neighbor's.
	for range 2 {
		switch NightOf(t, loc).Date.Compare(d) {
		case 1:
			if t, ok = sunsetUTC(d.AddDays(-1), lat, lon); !ok {
				return time.Time{}, false
			}
			continue
		case -1:
			if t, ok = sunsetUTC(d.AddDays(1), lat, lon); !ok {
				return time.Time{}, false
			}
			continue
		}
		break
	}
	return t, true
}

// sunsetUTC is the sunset nearest the evening of date d at longitude lon,
// counted from midnight UTC of d.
func sunsetUTC(d Date, lat, lon float64) (time.Time, bool) {
	midnight := time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, time.UTC)
	// First guess: 6 pm solar time; then twice more with the sun's place
	// at the last answer.
	minutes := 720 + 360 - 4*lon
	for range 3 {
		at := midnight.Add(time.Duration(minutes * float64(time.Minute)))
		decl, eqt := sunAt(at)
		ha, ok := hourAngle(lat, decl)
		if !ok {
			return time.Time{}, false
		}
		minutes = 720 - 4*(lon-ha) - eqt
	}
	return midnight.Add(time.Duration(math.Round(minutes * float64(time.Minute)))).Truncate(time.Second), true
}

// hourAngle is the sun's hour angle at sunset, in degrees, for its
// declination decl (radians); false when it does not set.
func hourAngle(lat, decl float64) (float64, bool) {
	phi := rad(lat)
	c := math.Cos(rad(90.833))/(math.Cos(phi)*math.Cos(decl)) - math.Tan(phi)*math.Tan(decl)
	if c < -1 || c > 1 {
		return 0, false
	}
	return deg(math.Acos(c)), true
}

// sunAt is the sun's declination (radians) and the equation of time
// (minutes) at t.
func sunAt(t time.Time) (decl, eqTime float64) {
	jd := float64(t.Unix())/86400 + 2440587.5
	T := (jd - 2451545) / 36525
	l0 := math.Mod(280.46646+T*(36000.76983+T*0.0003032), 360)
	m := 357.52911 + T*(35999.05029-0.0001537*T)
	e := 0.016708634 - T*(0.000042037+0.0000001267*T)
	mr := rad(m)
	c := math.Sin(mr)*(1.914602-T*(0.004817+0.000014*T)) + math.Sin(2*mr)*(0.019993-0.000101*T) + math.Sin(3*mr)*0.000289
	trueLong := l0 + c
	omega := 125.04 - 1934.136*T
	lambda := trueLong - 0.00569 - 0.00478*math.Sin(rad(omega))
	eps0 := 23 + (26+(21.448-T*(46.815+T*(0.00059-T*0.001813)))/60)/60
	eps := eps0 + 0.00256*math.Cos(rad(omega))
	decl = math.Asin(math.Sin(rad(eps)) * math.Sin(rad(lambda)))
	y := math.Pow(math.Tan(rad(eps)/2), 2)
	l0r := rad(l0)
	eqTime = 4 * deg(y*math.Sin(2*l0r)-2*e*math.Sin(mr)+4*e*y*math.Sin(mr)*math.Cos(2*l0r)-
		0.5*y*y*math.Sin(4*l0r)-1.25*e*e*math.Sin(2*mr))
	return decl, eqTime
}

func rad(d float64) float64 { return d * math.Pi / 180 }
func deg(r float64) float64 { return r * 180 / math.Pi }
