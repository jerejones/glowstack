// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"slices"
	"testing"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
)

// FX1c, review 1, M1: a zone's claim is the light path's counting of the
// looks' lights in that zone (house.zones), never where a look is. On the
// large fictional site, one app a case: a look only on a strip that needs
// repair, in a zone whose other strips work (the reviewer's mixed column);
// on a working strip; the whole house at 0%; the look at 0; Dark (black
// sent); its controller not answering; not measured yet.
func TestAZoneSaysWhatItsLightsShow(t *testing.T) {
	t.Parallel()
	type want struct{ on, showing, notKnown int }
	pick := func(site *Site, cond string, mixed bool) (Strip, string) {
		for _, s := range site.Strips {
			if s.Condition != cond || s.Zone == "" {
				continue
			}
			others := slices.ContainsFunc(site.Strips, func(o Strip) bool { return o.Zone == s.Zone && o.ID != s.ID && o.Condition == ConditionWorking })
			if !mixed || others {
				return s, s.Zone
			}
		}
		t.Fatalf("the large site has no %s strip (mixed %v)", cond, mixed)
		return Strip{}, ""
	}
	zoneOf := func(h House, zone string) HouseZone {
		for _, z := range h.Zones {
			if z.Zone == zone {
				return z
			}
		}
		t.Fatalf("no claim for zone %s: %+v", zone, h.Zones)
		return HouseZone{}
	}
	for _, c := range []struct {
		name  string
		cond  string
		mixed bool
		set   func(t *testing.T, u *ui, a *app.App, look stack.Layer, zone string) House
		want  want
	}{
		{name: "on a strip that needs repair, its zone's others working", cond: "repair", mixed: true, want: want{1, 0, 0}},
		{name: "on a working strip", cond: ConditionWorking, want: want{1, 1, 0}},
		{name: "the whole house at 0%", cond: ConditionWorking, want: want{1, 0, 0}, set: func(t *testing.T, u *ui, a *app.App, _ stack.Layer, _ string) House {
			if err := a.SetMaster(journal.API, 0); err != nil {
				t.Fatal(err)
			}
			measureNow(t, a, u)
			return u.house()
		}},
		{name: "the look at 0", cond: ConditionWorking, want: want{1, 0, 0}, set: func(t *testing.T, u *ui, a *app.App, l stack.Layer, _ string) House {
			if _, err := a.Stack.Push(journal.API, stack.Layer{Target: l.Target, Effect: "solid", Params: map[string]any{"color": "#ffffff", "brightness": 0.0}}); err != nil {
				t.Fatal(err)
			}
			if err := a.Stack.Remove(journal.API, l.ID); err != nil {
				t.Fatal(err)
			}
			measureNow(t, a, u)
			return u.house()
		}},
		{name: "Dark: black sent", cond: ConditionWorking, want: want{1, 0, 0}, set: func(t *testing.T, u *ui, a *app.App, l stack.Layer, _ string) House {
			if _, err := a.Stack.Push(journal.API, stack.Layer{Target: l.Target, Effect: "solid", Params: map[string]any{"color": "#000000"}}); err != nil {
				t.Fatal(err)
			}
			if err := a.Stack.Remove(journal.API, l.ID); err != nil {
				t.Fatal(err)
			}
			measureNow(t, a, u)
			return u.house()
		}},
		{name: "not measured yet", cond: ConditionWorking, want: want{1, 0, 1}, set: func(t *testing.T, u *ui, a *app.App, l stack.Layer, _ string) House {
			if _, err := a.Stack.Push(journal.API, stack.Layer{Target: l.Target, Effect: "solid", Params: map[string]any{"color": "#00ff00"}}); err != nil {
				t.Fatal(err)
			}
			if err := a.Stack.Remove(journal.API, l.ID); err != nil {
				t.Fatal(err)
			}
			return u.house() // before any sample of the house as it is now
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			a := newSiteApp(t, "fictional-large")
			u := mountedUI(t, a)
			site := siteOf(t, a)
			s, zone := pick(site, c.cond, c.mixed)
			l, err := a.Stack.Push(journal.API, stack.Layer{Target: s.Place, Effect: "solid", Params: map[string]any{"color": "#ff0000"}})
			if err != nil {
				t.Fatal(err)
			}
			measureNow(t, a, u)
			h := u.house()
			if c.set != nil {
				h = c.set(t, u, a, l, zone)
			}
			if got := zoneOf(h, zone); got.On != c.want.on || got.Showing != c.want.showing || got.NotKnown != c.want.notKnown {
				t.Errorf("zone %s: on %d, showing %d, not known %d; want %+v", zone, got.On, got.Showing, got.NotKnown, c.want)
			}
		})
	}
	// Its controller not answering: the lights of the zone that could light are not measured, so not known.
	t.Run("its controller not answering", func(t *testing.T) {
		t.Parallel()
		a := newSiteApp(t, "fictional-large")
		u := mountedUI(t, a)
		site := siteOf(t, a)
		s, zone := pick(site, ConditionWorking, false)
		if _, err := a.Stack.Push(journal.API, stack.Layer{Target: s.Place, Effect: "solid", Params: map[string]any{"color": "#ff0000"}}); err != nil {
			t.Fatal(err)
		}
		measureNow(t, a, u)
		_, paths := u.houseDetail()
		g := u.gens.get(a)
		h := u.pathNow(g)
		h.strips = slices.Clone(h.strips)
		no := false
		for i := range h.strips {
			if g.site.Strips[i].Controller == s.Controller {
				h.strips[i].Answers = &no
			}
		}
		for _, z := range h.zoneClaims(g.site, paths) {
			if z.Zone == zone && (z.On != 1 || z.Showing != 0 || z.NotKnown != 1) {
				t.Errorf("zone %s, its controller not answering: %+v", zone, z)
			}
		}
	})
}
