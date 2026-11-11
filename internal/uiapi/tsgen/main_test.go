// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/uiapi"
)

// TestTypesGenerated fails when ui/src/api/types.gen.ts is not what tsgen
// writes for the current types.go.
func TestTypesGenerated(t *testing.T) {
	want, err := Generate(uiapi.Wire)
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile("../../../" + Out)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("%s is stale: run `go run ./internal/uiapi/tsgen` from the repository root", Out)
	}
}

type Inner struct {
	N int `json:"n"`
}

type Base struct {
	ID string `json:"id"`
}

type Kind string

type Outer struct {
	Base
	Name     string           `json:"name"`
	Note     string           `json:"note,omitempty"`
	Kind     Kind             `json:"kind"`
	At       time.Time        `json:"at"`
	Raw      json.RawMessage  `json:"raw"`
	Any      any              `json:"any"`
	Ptr      *Inner           `json:"ptr"`
	OptPtr   *Inner           `json:"opt_ptr,omitempty"`
	Nested   Inner            `json:"nested"`
	List     []Inner          `json:"list"`
	Nullable []*Inner         `json:"nullable"`
	ByName   map[string]Inner `json:"by_name"`
	Counts   map[string][]int `json:"counts"`
	Bytes    []byte           `json:"bytes"`
	Big      uint64           `json:"big,string"`
	Dash     string           `json:"data-x"`
	Skipped  string           `json:"-"`
	Untagged bool
	hidden   int
	Tags     map[string]string `json:"tags,omitzero"`
	Grid     [][]int           `json:"grid"`
	Count    *int              `json:"count,string"`
}

func TestGenerate(t *testing.T) {
	got, err := Generate([]any{Outer{}})
	if err != nil {
		t.Fatal(err)
	}
	want := header + `export interface Outer {
  id: string;
  name: string;
  note?: string;
  kind: string;
  at: string;
  raw: unknown;
  any: unknown;
  ptr: Inner | null;
  opt_ptr?: Inner;
  nested: Inner;
  list: Inner[] | null;
  nullable: (Inner | null)[] | null;
  by_name: Record<string, Inner> | null;
  counts: Record<string, number[] | null> | null;
  bytes: string | null;
  big: string;
  "data-x": string;
  Untagged: boolean;
  tags?: Record<string, string>;
  grid: (number[] | null)[] | null;
  count: string | null;
}

export interface Inner {
  n: number;
}
`
	if string(got) != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
	_ = Outer{}.hidden
}

func TestGenerateRefuses(t *testing.T) {
	type anon struct {
		X struct{ A int } `json:"x"`
	}
	type stamped struct {
		At marshaled `json:"at"`
	}
	type Location struct {
		X int `json:"x"`
	}
	type keyed struct {
		M map[int]string `json:"m"`
	}
	for _, root := range []any{anon{}, keyed{}, Location{}, stamped{}, 3, Kind("")} {
		if _, err := Generate([]any{root}); err == nil {
			t.Errorf("%T: no error", root)
		}
	}
}

// marshaled sends itself as a string, not as its fields.
type marshaled struct{ X int }

func (marshaled) MarshalText() ([]byte, error) { return []byte("x"), nil }

// fieldRE reads one property line of a generated interface.
var fieldRE = regexp.MustCompile(`^  ("?[^"?:]+"?)(\??): (.*);$`)

// parseTS reads the generated interfaces: interface → property → (type, optional).
func parseTS(src string) map[string]map[string][2]string {
	out := map[string]map[string][2]string{}
	var cur map[string][2]string
	for _, line := range strings.Split(src, "\n") {
		if name, ok := strings.CutPrefix(line, "export interface "); ok {
			cur = map[string][2]string{}
			out[strings.TrimSuffix(name, " {")] = cur
		} else if m := fieldRE.FindStringSubmatch(line); m != nil && cur != nil {
			cur[strings.Trim(m[1], `"`)] = [2]string{m[3], m[2]}
		}
	}
	return out
}

// checkNulls walks what encoding/json sends for v and fails wherever it
// sends null for a property the TypeScript says cannot be null, or leaves
// out one it says is always there.
func checkNulls(t *testing.T, ts map[string]map[string][2]string, typ reflect.Type, sent map[string]any) {
	t.Helper()
	props, ok := ts[typ.Name()]
	if !ok {
		t.Fatalf("no interface %s", typ.Name())
	}
	for name, p := range props {
		v, present := sent[name]
		switch {
		case !present && p[1] != "?":
			t.Errorf("%s.%s: left out, but typed as always there (%s)", typ.Name(), name, p[0])
		case present && v == nil && !strings.HasSuffix(p[0], " | null") && p[0] != "unknown":
			// The property itself must be nullable: "(Inner | null)[]" is
			// an array that may hold nulls, not one that may be null.
			t.Errorf("%s.%s: sent as null, but typed %s", typ.Name(), name, p[0])
		}
	}
	for f := range typ.Fields() {
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		ft := f.Type
		if ft.Kind() == reflect.Pointer {
			ft = ft.Elem()
		}
		if obj, ok := sent[name].(map[string]any); ok && isObject(ft) {
			checkNulls(t, ts, ft, obj)
		}
		// Into the elements of an array of objects.
		if list, ok := sent[name].([]any); ok && ft.Kind() == reflect.Slice {
			et := ft.Elem()
			if et.Kind() == reflect.Pointer {
				et = et.Elem()
			}
			for _, e := range list {
				if obj, ok := e.(map[string]any); ok && isObject(et) {
					checkNulls(t, ts, et, obj)
				}
			}
		}
	}
}

// isObject reports whether t is a struct tsgen writes as an interface.
func isObject(t reflect.Type) bool {
	return t.Kind() == reflect.Struct && t != reflect.TypeFor[time.Time]()
}

// halfFilled are wire values with one zero element in each list and a
// zero value behind each pointer.
var halfFilled = []any{
	Outer{Ptr: &Inner{}, List: []Inner{{}}, Nullable: []*Inner{nil, {}}, ByName: map[string]Inner{"a": {}}},
	uiapi.Site{
		Places: []uiapi.Place{{}}, Zones: []uiapi.Zone{{Columns: []uiapi.Column{{}}}},
		Strips: []uiapi.Strip{{Ladder: []uiapi.Rung{{}}}}, Controllers: []uiapi.Controller{{At: &uiapi.Point{}}, {}},
		Travels: []uiapi.Travel{{}}, Patterns: []uiapi.Pattern{{Settings: []uiapi.Setting{{Fields: []uiapi.Setting{{}}}}, WLED: &uiapi.WLEDEffect{}}},
		CommonSettings: []uiapi.Setting{{}}, Palettes: []uiapi.Palette{{Stops: []uiapi.Stop{{}}}}, Cameras: []uiapi.Camera{{}},
		Scene: uiapi.Scene{Layers: []uiapi.SceneLayer{{}}, Plans: []uiapi.Plan{{}}},
	},
	uiapi.StateMessage{Changes: []uiapi.Change{{}}, Topics: uiapi.Topics{
		Server: &uiapi.ServerInfo{}, House: &uiapi.House{Looks: []uiapi.HouseLook{{ChangedBy: &uiapi.Source{},
			Place: uiapi.Where{Targets: []uiapi.PlaceRef{{}}, Except: []uiapi.PlaceRef{{}}}}}},
		Strips: &uiapi.Strips{Strips: []uiapi.StripState{{}}}, Dimmers: &uiapi.Dimmers{Zones: []uiapi.ZoneDimmer{{}}},
		Looks: &uiapi.Library{Looks: []uiapi.LibraryLook{{}}}, Presence: &uiapi.Presence{Screens: []uiapi.ScreenInfo{{}}, Others: []uiapi.Active{{}}},
		Mine: &uiapi.Mine{TryOn: &uiapi.TryOn{Looks: []uiapi.TryOnLook{{Lifetime: &uiapi.LifetimeSet{}}}, Dark: []uiapi.RaisedDimmer{{}},
			Also: []uiapi.LookRef{{}}, Over: []uiapi.LookRef{{}}}, Conflict: &uiapi.Conflict{}},
	}},
	uiapi.WatchMessage{Frames: &uiapi.FrameWatch{}},
}

// TestNullsMatchTheEncoder marshals the zero value of every wire type (and
// of the test's own Outer) and checks each null and each missing property
// against the generated types.
func TestNullsMatchTheEncoder(t *testing.T) {
	for _, roots := range [][]any{uiapi.Wire, {Outer{}}} {
		src, err := Generate(roots)
		if err != nil {
			t.Fatal(err)
		}
		ts := parseTS(string(src))
		// Each zero value, and some half-filled ones, so the walk goes into
		// arrays and pointers too.
		values := append(slices.Clone(roots), halfFilled...)
		for _, r := range values {
			if _, ok := ts[reflect.TypeOf(r).Name()]; !ok {
				continue // a half-filled value of the other set's types
			}
			b, err := json.Marshal(r)
			if err != nil {
				t.Fatal(err)
			}
			var sent map[string]any
			if err := json.Unmarshal(b, &sent); err != nil {
				t.Fatal(err)
			}
			checkNulls(t, ts, reflect.TypeOf(r), sent)
		}
	}
}

func TestNarrowerType(t *testing.T) {
	type narrowed struct {
		Kind  string     `json:"kind" ts:"'a' | 'b'"`
		Pairs [][2]int   `json:"pairs" ts:"[number, number][]"`
		Box   [4]float64 `json:"box" ts:"[number, number, number, number]"`
		Opt   string     `json:"opt,omitempty" ts:"'x'"`
	}
	type Narrow struct{ narrowed }
	got, err := Generate([]any{Narrow{}})
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{"  kind: 'a' | 'b';", "  pairs: [number, number][] | null;", "  box: [number, number, number, number];", "  opt?: 'x';"} {
		if !strings.Contains(string(got), line+"\n") {
			t.Errorf("no %q in\n%s", line, got)
		}
	}
}
