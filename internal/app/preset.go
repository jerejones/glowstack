// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
)

// A preset is a saved look from presets.yaml or the data folder's
// library.yaml's presets: a layer without a target, an effect and raw
// parameters, which may include common layer parameters (blend, opacity,
// mapping, …). A stack.Layer with Preset set refers to one by id, and the
// engine expands it whenever the layer is resolved.

// Preset sources.
const (
	SourceConfig = "config" // presets.yaml in the config folder: read-only
	SourceSaved  = "saved"  // library.yaml's presets in the data folder
)

// PresetList is the effective set of presets in config.Config.Presets:
// those in presets.yaml, with any from library.yaml's presets replacing ones
// with the same id in place and the rest added after.
func PresetList(presets []config.Preset) []config.Preset {
	var list []config.Preset
	byID := map[string]int{}
	for _, p := range presets {
		if i, ok := byID[p.ID]; ok {
			list[i] = p
			continue
		}
		byID[p.ID] = len(list)
		list = append(list, p)
	}
	return list
}

// checkPresetList validates every preset against the effects, palettes
// and (if mapping isn't nil) mappings, with px values at pitch. Presets
// are only checked when used otherwise, because effects are registered
// in code and composites after config loads.
func checkPresetList(presets []config.Preset, effects *render.Registry, palettes *palette.Registry, pitch float64, mapping func(render.Common) error) config.Errors {
	var errs config.Errors
	for _, p := range PresetList(presets) {
		if err := checkPreset(p, effects, palettes, pitch, mapping); err != nil {
			errs = append(errs, config.Errorf(p.Pos, "preset %s: %v", p.ID, err))
		}
	}
	return errs
}

// checkPreset validates a preset's effect and parameters (effect and
// common), and its mapping if mapping isn't nil: a known id, or an inline
// mapping that solves (engine.Engine.CheckMapping). "" means the target's
// default and is always fine.
func checkPreset(p config.Preset, effects *render.Registry, palettes *palette.Registry, pitch float64, mapping func(render.Common) error) error {
	d, ok := effects.Get(p.Effect)
	if !ok || d.Internal {
		return fmt.Errorf("no effect %q", p.Effect)
	}
	env := render.Env{Pitch: pitch, Palettes: palettes}
	common, effect := render.SplitParams(p.Params)
	c, err := render.ResolveCommon(common, env)
	if err != nil {
		return err
	}
	if _, err := render.Resolve(d.Params, effect, env); err != nil {
		return fmt.Errorf("effect %s: %w", d.ID, err)
	}
	if mapping != nil {
		if err := mapping(c); err != nil {
			return fmt.Errorf("mapping: %w", err)
		}
	}
	return nil
}
