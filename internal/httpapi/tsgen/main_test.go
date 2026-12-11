// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"encoding/json"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/httpapi"
)

type Inner struct {
	N int `json:"n"`
}

type Base struct {
	ID string `json:"id"`
}

type Kind string

// texted sends itself as a string, not as its fields.
type texted struct{ X int }

func (texted) MarshalText() ([]byte, error) { return []byte("x"), nil }

// jsoned sends itself however it likes.
type jsoned []float32

func (jsoned) MarshalJSON() ([]byte, error) { return []byte("[]"), nil }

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
	Bytes    []byte           `json:"bytes"`
	Big      uint64           `json:"big,string"`
	Dash     string           `json:"data-x"`
	Skipped  string           `json:"-"`
	Untagged bool
	hidden   int
	Text     texted `json:"text"`
	Values   jsoned `json:"values" ts:"number[]"`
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
  bytes: string | null;
  big: string;
  "data-x": string;
  Untagged: boolean;
  text: string;
  values: number[] | null;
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
	type untyped struct {
		V jsoned `json:"v"`
	}
	type Location struct {
		X int `json:"x"`
	}
	type keyed struct {
		M map[int]string `json:"m"`
	}
	type twice struct {
		Base
		Again string `json:"id"`
	}
	for _, root := range []any{anon{}, untyped{}, Location{}, keyed{}, twice{}, 3, Kind("")} {
		if _, err := Generate([]any{root}); err == nil {
			t.Errorf("%T: no error", root)
		}
	}
}

// TestWire generates the API's types and checks the replies a client
// starts from are there.
func TestWire(t *testing.T) {
	src, err := Generate(httpapi.Wire)
	if err != nil {
		t.Fatal(err)
	}
	ts := parseTS(string(src))
	for _, name := range []string{"Site", "Layer", "DimmersReply", "UndoReply", "PresetList", "Why", "Light",
		"Status", "Update", "HouseUpdate", "ClientMessage", "APIError", "State", "PowerOverlay"} {
		if _, ok := ts[name]; !ok {
			t.Errorf("no interface %s", name)
		}
	}
	if n := len(ts); n < 40 || n > 120 {
		t.Errorf("%d interfaces; the API's types should come to about 80", n)
	}
	if got := ts["Layer"]["occlusion"]; got[0] != "string" || got[1] != "" {
		t.Errorf("Layer.occlusion = %v, want a required string", got)
	}
	if got := ts["PowerOverlay"]["lights"]; got[0] != "(number | null)[]" || got[1] != "?" {
		t.Errorf("PowerOverlay.lights = %v", got)
	}
}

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

// TestNullsMatchTheEncoder marshals the zero value of every wire type and
// checks each null and each missing property against the generated types.
func TestNullsMatchTheEncoder(t *testing.T) {
	src, err := Generate(httpapi.Wire)
	if err != nil {
		t.Fatal(err)
	}
	ts := parseTS(string(src))
	for _, r := range append(httpapi.Wire, Outer{}) {
		typ := reflect.TypeOf(r)
		if typ == reflect.TypeFor[Outer]() {
			src, err := Generate([]any{r})
			if err != nil {
				t.Fatal(err)
			}
			ts = parseTS(string(src))
		}
		b, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}
		var sent map[string]any
		if err := json.Unmarshal(b, &sent); err != nil {
			t.Fatal(err)
		}
		props := ts[typ.Name()]
		if props == nil {
			t.Fatalf("no interface %s", typ.Name())
		}
		for name, p := range props {
			v, present := sent[name]
			switch {
			case !present && p[1] != "?":
				t.Errorf("%s.%s: left out, but typed as always there (%s)", typ.Name(), name, p[0])
			case present && v == nil && !strings.HasSuffix(p[0], " | null") && p[0] != "unknown":
				t.Errorf("%s.%s: sent as null, but typed %s", typ.Name(), name, p[0])
			}
		}
		for name := range sent {
			if _, ok := props[name]; !ok {
				t.Errorf("%s.%s: sent, but not in the TypeScript", typ.Name(), name)
			}
		}
	}
}
