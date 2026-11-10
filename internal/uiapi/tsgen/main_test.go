// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package main

import (
	"bytes"
	"encoding/json"
	"os"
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
  ptr?: Inner;
  list: Inner[];
  nullable: (Inner | null)[];
  by_name: Record<string, Inner>;
  counts: Record<string, number[]>;
  bytes: string;
  big: string;
  "data-x": string;
  Untagged: boolean;
  tags?: Record<string, string>;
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
	type Location struct {
		X int `json:"x"`
	}
	type keyed struct {
		M map[int]string `json:"m"`
	}
	for _, root := range []any{anon{}, keyed{}, Location{}, 3, Kind("")} {
		if _, err := Generate([]any{root}); err == nil {
			t.Errorf("%T: no error", root)
		}
	}
}
