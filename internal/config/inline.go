// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package config

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"strings"

	"gopkg.in/yaml.v3"
)

// InlinePrefix starts the id of an inline mapping.
const InlinePrefix = "inline:"

// InlineMapping is a mapping written into a layer's `mapping` parameter
// instead of named in mappings.yaml, for experiments. It takes the same
// fields as a mappings.yaml entry: a flow's (with `kind: flow`, or just an
// `origin`) or a mapping's (`kind: axis`, …). An `id` is allowed and
// ignored.
//
// ID is InlinePrefix plus a hash of the content, so equal mappings share
// an id (and a solve) wherever they're written.
type InlineMapping struct {
	ID      string
	Flow    *Flow    // a flow, or
	Mapping *Mapping // any other kind
}

// ParseInlineMapping decodes and checks an inline mapping from its raw
// value (decoded JSON or YAML). It checks the fields, not the layout:
// whether its nodes exist is found when it's solved.
func ParseInlineMapping(raw map[string]any) (*InlineMapping, error) {
	fields := maps.Clone(raw)
	delete(fields, "id")
	canon, err := canonicalFields(fields)
	if err != nil {
		return nil, fmt.Errorf("inline mapping: %v", err)
	}
	sum := sha256.Sum256(canon)
	m := &InlineMapping{ID: InlinePrefix + hex.EncodeToString(sum[:6])}
	m.Flow, m.Mapping, err = parseFields(fields, m.ID)
	if err := InlineError(err); err != nil {
		return nil, err
	}
	return m, nil
}

// canonicalFields is a mapping's fields in one form: a flow's without its
// kind, so equal content encodes equally wherever it is written.
func canonicalFields(fields map[string]any) ([]byte, error) {
	if k, _ := fields["kind"].(string); k == KindFlow {
		fields = maps.Clone(fields)
		delete(fields, "kind")
	}
	return json.Marshal(fields) // map keys are sorted
}

// parseFields decodes and checks a mappings.yaml entry's fields (no id)
// as the mapping id: a flow (kind flow, or an origin and no kind) or any
// other kind. It checks the fields, not the layout.
func parseFields(raw map[string]any, id string) (*Flow, *Mapping, error) {
	fields := maps.Clone(raw)
	delete(fields, "id")
	kind, _ := fields["kind"].(string)
	if _, ok := fields["kind"]; ok && kind == "" {
		return nil, nil, errors.New("kind: want a string")
	}
	if kind == "" {
		if _, ok := fields["origin"]; !ok {
			return nil, nil, fmt.Errorf("give a kind (%s, %s, %s, %s, %s, %s, %s or %s), or an origin for a flow",
				KindFlow, KindLocal, KindIndex, KindAxis, KindRadial, KindRoute, KindPlan, KindAngular)
		}
		kind = KindFlow
	}
	if kind == KindFlow {
		delete(fields, "kind")
	}
	data, err := yaml.Marshal(fields)
	if err != nil {
		return nil, nil, err
	}
	var root yaml.Node
	if err := yaml.Unmarshal(data, &root); err != nil {
		return nil, nil, err
	}
	d := &decoder{file: "mapping"}
	v := &validator{}
	var f *Flow
	var m *Mapping
	if kind == KindFlow {
		f = &Flow{}
		d.decode(&root, reflectValue(f))
		f.ID = id
		if len(d.errs) == 0 {
			v.flow(f)
		}
	} else {
		m = &Mapping{}
		d.decode(&root, reflectValue(m))
		m.ID = id
		if len(d.errs) == 0 {
			v.mapping(m)
		}
	}
	if err := append(d.errs, v.errs...).Err(); err != nil {
		return nil, nil, err
	}
	return f, m, nil
}

// InlineError rewrites errors about an inline mapping (from parsing or
// solving it) without file positions, which mean nothing for a value
// that came from an API request: "inline mapping: unknown field "x"".
func InlineError(err error) error {
	if err == nil {
		return nil
	}
	var msgs []string
	var es Errors
	var e *Error
	switch {
	case errors.As(err, &es):
		for _, x := range es {
			msgs = append(msgs, x.Msg)
		}
	case errors.As(err, &e):
		msgs = append(msgs, e.Msg)
	default:
		msgs = append(msgs, err.Error())
	}
	return errors.New("inline mapping: " + strings.Join(msgs, "; "))
}
