// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/preset"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
)

// View is a consistent set of the parts a reload replaces.
type View struct {
	Config   *config.Config
	Layout   *layout.Layout
	Mappings *layout.Mappings
	Palettes *palette.Registry
	Engine   *engine.Engine
	// Gen increases on every reload.
	Gen uint64
}

// Current returns the current config, layout, mappings, palettes and
// engine. It's safe to call from any goroutine, but not from an OnFrame
// observer (which already runs inside a frame).
func (a *App) Current() View {
	a.rlockConfig()
	defer a.mu.RUnlock()
	return View{Config: a.Config, Layout: a.Layout, Mappings: a.Mappings, Palettes: a.Palettes, Engine: a.Engine, Gen: a.gen}
}

// WhileConfig runs fn while cfg is the published config, with none
// published until fn returns, and reports whether it ran: when another
// was published since cfg was read (a library write, a reload), fn does
// not run. fn is given the view as Current has it, and must not call
// Current or anything that takes the config's lock. The frame path reads
// its view under the same lock, and a publication waiting behind fn holds
// later frame reads until fn returns: fn does memory work only, never a
// build, a file or a wait.
func (a *App) WhileConfig(cfg *config.Config, fn func(View)) bool {
	a.rlockConfig()
	defer a.mu.RUnlock()
	if a.Config != cfg {
		return false
	}
	fn(View{Config: a.Config, Layout: a.Layout, Mappings: a.Mappings, Palettes: a.Palettes, Engine: a.Engine, Gen: a.gen})
	return true
}

// OnReloadHeld registers fn to run after each successful reload, with the
// data gate still held (h), before the OnReload listeners: a kept file of
// another package is read there, where every read of one is made. fn must
// not take the gate again.
func (a *App) OnReloadHeld(fn func(h Held)) {
	a.obsMu.Lock()
	a.onReloadHeld = append(a.onReloadHeld, fn)
	a.obsMu.Unlock()
}

// OnReload registers fn to run after each successful Reload, on the
// goroutine that called Reload.
func (a *App) OnReload(fn func()) {
	a.obsMu.Lock()
	a.onReload = append(a.onReload, fn)
	a.obsMu.Unlock()
}

// Rebuilder is implemented by an output stage or sink that depends on the
// layout or the controllers. After a reload, Rebuild is called on the frame
// loop's goroutine before the next frame is processed.
type Rebuilder interface {
	Rebuild(cfg *config.Config, l *layout.Layout) error
}

// ReloadResult says what a reload changed.
type ReloadResult struct {
	// Config is the immutable config published by this reload. Another
	// transaction may have replaced Current by the time a caller replies.
	Config     *config.Config `json:"-"`
	Pixels     int            `json:"pixels"`      // pixels in the new layout
	PixelsWere int            `json:"pixels_were"` // pixels before the reload
	Dropped    []string       `json:"dropped"`     // layers dropped because they no longer validate
	Warnings   []string       `json:"warnings"`    // layout and mapping warnings
}

// Reload re-reads the config and data folders and swaps in a new layout,
// mappings, palettes, presets and engine while the frame loop keeps
// running. If the new config doesn't load, nothing changes and the error
// (a config.Errors naming file and line) is returned.
//
// Everything is re-solved on every reload (it takes milliseconds), so
// palettes, presets and mappings change in place, and layout, area or
// controller changes rebuild the pixel table. Layers whose target, effect,
// preset or mapping no longer exists are dropped with a warning. Every
// layer is resolved again, so stateful effects (fire, ripples) restart.
//
// The effect registry is code and doesn't change. The output stage and
// sink are told through Rebuilder (the default output.Pipeline implements
// it), on the frame loop before the next frame is processed.
func (a *App) Reload() (*ReloadResult, error) {
	// Under the data gate (kept.go): data config writes include their
	// reload and any rollback, and a competing reload must never publish a
	// file that has not committed yet.
	h, unlock := a.LockData()
	defer unlock()
	return h.reload(journal.Reload, nil)
}

// reload reloads, with the data gate held; by is who its changes to the
// stacks are recorded as: the reload's own, or whoever saved or deleted a
// preset.
func (h Held) reload(by journal.By, preserve []string) (*ReloadResult, error) {
	a := h.a
	p, err := a.prepareReload(nil)
	if err != nil {
		return nil, err
	}
	return p.publish(h, by, preserve), nil
}

// preparedReload is a reload whose new config, layout, mappings and
// engine are built and checked, and not yet in use.
type preparedReload struct {
	a   *App
	cfg *config.Config
	lay *layout.Layout
	ms  *layout.Mappings
	pal *palette.Registry
	eng *engine.Engine
	pw  []string
}

// prepareReload does everything of a reload that reads files or can fail,
// with the data folder's files in over read from there instead. The data
// gate is held, until publish; no house lock is.
func (a *App) prepareReload(over map[string][]byte) (*preparedReload, error) {
	cfg, err := config.LoadOver(a.opts.ConfigDir, a.opts.DataDir, over)
	if err != nil {
		return nil, err
	}
	lay, err := layout.Build(cfg)
	if err != nil {
		return nil, err
	}
	checkPlaces(cfg, lay, a.Log.Warn)
	ms, err := layout.SolveMappings(lay, cfg)
	if err != nil {
		return nil, err
	}
	pal := palette.NewRegistry(cfg.Palettes)
	eng := engine.New(cfg, lay, ms, a.Effects, pal)
	eng.Catalog = a.catalog
	eng.OnError = a.Engine.OnError
	pw := a.checkPresets(View{Config: cfg, Layout: lay, Mappings: ms, Palettes: pal, Engine: eng})
	return &preparedReload{a: a, cfg: cfg, lay: lay, ms: ms, pal: pal, eng: eng, pw: pw}, nil
}

// publish puts a prepared reload in use. It reads no file and cannot fail.
func (p *preparedReload) publish(h Held, by journal.By, preserve []string) *ReloadResult {
	a := p.a
	// Freeze only looks affected by a library edit, using the old engine.
	// All config validation above has succeeded; a failed reload leaves stacks alone.
	old := a.Current()
	for _, id := range preserve {
		name := id
		if p, ok := old.Config.Preset(id); ok && p.Name != "" {
			name = p.Name
		}
		a.Stack.FreezePreset(by, id, name, old.Engine.Expand)
		a.Preview.FreezePreset(by, id, name, old.Engine.Expand)
	}
	// The shows in effect, registered again (E9b): a show on the house
	// plays its own copy, so this changes nothing that is on.
	a.syncShows(by, p.cfg)
	res := p.swap(by)
	p.settle(h, by, old, res, p.follow(old.Config))
	return res
}

// followed is what a reload does to the looks on the house and in the
// previews that show a saved look as the library had it: those whose
// look the reload changed take the new version (new), and those whose
// look it removed are dropped (gone). This is the reload's own work, for
// the old entry points that reload (a hand edit and /api/v1/reload,
// saving or deleting a look through /api/v1), which keep today's
// behavior; the new UI's library commands don't reload (decision 17).
type followed struct {
	new  map[string]*stack.Base
	gone map[string]bool
	was  *config.Config
}

// follow is what this reload changes in the library, from was.
func (p *preparedReload) follow(was *config.Config) followed {
	f := followed{new: map[string]*stack.Base{}, gone: map[string]bool{}, was: was}
	for _, q := range was.Presets {
		old, _ := was.Preset(q.ID)
		now, ok := p.cfg.Preset(q.ID)
		switch {
		case !ok:
			f.gone[q.ID] = true
		case !sameLook(*baseOf(*old), *baseOf(*now)):
			f.new[q.ID] = baseOf(*now)
		}
	}
	return f
}

// attached reports whether l shows its saved look as was had it: a layer
// whose base the library had already moved away from owns what it shows,
// and a reload doesn't change it.
func (f followed) attached(l *stack.Layer) bool {
	if l.Preset == "" || l.Base == nil {
		return false
	}
	q, ok := f.was.Preset(l.Preset)
	return ok && sameLook(*baseOf(*q), *l.Base)
}

// sameLook reports whether two bases show the same: their settings are
// compared as one canonical encoding, since the library's come from YAML
// (whole numbers as ints) and a layer's from state.json (every number a
// float64), and a list or a nested map may hold either.
func sameLook(a, b stack.Base) bool {
	return a.Preset == b.Preset && a.Effect == b.Effect && canonical(a.Params) == canonical(b.Params)
}

// canonical is a look's settings in one form: JSON, which writes a number
// by its value whatever its Go type and a map's keys in order. A value
// JSON can't write (a YAML map with keys that aren't strings) is compared
// by its Go form.
func canonical(params map[string]any) string {
	if len(params) == 0 {
		return "{}"
	}
	b, err := json.Marshal(params)
	if err != nil {
		return fmt.Sprintf("%#v", params)
	}
	return string(b)
}

// swap makes the prepared config the one in use: what a reader of
// Current sees from now on.
//
// It is published holding the house stack's lock, which a change to the
// house holds from its first read to its commit (App.Change): a reload
// lands wholly before or wholly after such a change, never between what
// it read and what it commits (WP1 review 8, R12c). The order is the
// stack's lock, then a.mu, as a layer's validation inside a stack
// transaction already takes them.
func (p *preparedReload) swap(by journal.By) *ReloadResult {
	a := p.a
	n := len(p.lay.Pixels)
	var res *ReloadResult
	a.Stack.WithLock(func() {
		a.mu.Lock()
		defer a.mu.Unlock()
		res = &ReloadResult{Config: p.cfg, Pixels: n, PixelsWere: len(a.Layout.Pixels)}
		a.Config, a.Layout, a.Mappings, a.Palettes, a.Engine = p.cfg, p.lay, p.ms, p.pal, p.eng
		a.presetWarnings = p.pw
		a.Compositor = render.NewCompositor(n)
		a.buf = render.NewBuffer(n)
		a.frames = output.Frames(p.lay)
		a.gen++
		// Every reload is told to the places' watch, whatever it changed, at
		// the publication, with the house's stack and the data held: a hand
		// edit of places.yaml or of the config files is a change nobody
		// compares (decision 18; WP12 review 8). The watch takes only the
		// marks' lock.
		a.placesChanged(PlacesChange{By: by, Reload: true})
		a.libraryChanged(SavedLooksChange{By: by, Reload: true})
	})
	return res
}

// settle does what follows a swap from old: the looks' anchors, the
// looks the new config can't show, fades, the frame rate, and the
// listeners.
func (p *preparedReload) settle(h Held, by journal.By, old View, res *ReloadResult, f followed) {
	a := p.a
	cfg, lay, ms, eng, pw := p.cfg, p.lay, p.ms, p.eng, p.pw
	// A look that shows a saved look this reload changed takes the new
	// version, carrying on from where it was, as an edit of the layer
	// would; any other look whose speed the reload changed (a mapping, a
	// palette) carries on from where it was too.
	rebase := func(l *stack.Layer, now time.Time) bool {
		if b, ok := f.new[l.Preset]; ok && f.attached(l) {
			was := *l
			l.Base = b
			eng.Reanchor(was, l, now)
			return true
		}
		return eng.ReanchorFrom(old.Engine, l, now)
	}
	a.Stack.Rebase(rebase)
	a.Preview.Rebase(rebase)

	// Prune after the swap: Validate goes through Current, so layers
	// pushed from now on are checked by the new engine. A look that shows
	// a saved look this reload removed is dropped, as it always was: it is
	// checked without its base, against the library.
	check := func(l *stack.Layer) error {
		if f.gone[l.Preset] && f.attached(l) {
			bare := *l
			bare.Base = nil
			return eng.Check(&bare)
		}
		return eng.Check(l)
	}
	res.Dropped = append(a.Stack.Prune(by, check), a.Preview.Prune(by, check)...)
	s := cfg.Settings
	fades := stack.Fades{In: time.Duration(*s.Fade.In), Out: time.Duration(*s.Fade.Out)}
	a.Stack.SetFades(fades)
	a.Preview.SetFades(fades)
	a.Ticker.SetFPS(cmp.Or(a.opts.FPS, s.FPS))
	for _, e := range lay.Warnings {
		res.Warnings = append(res.Warnings, e.Error())
	}
	for _, e := range ms.Warnings {
		res.Warnings = append(res.Warnings, e.Error())
	}
	res.Warnings = append(res.Warnings, pw...)
	a.obsMu.RLock()
	held := append([]func(Held){}, a.onReloadHeld...)
	fns := append([]func(){}, a.onReload...)
	a.obsMu.RUnlock()
	for _, fn := range held {
		fn(h)
	}
	// Told once the gate is let go: the log and the listeners.
	dropped, pixels, warnings := slices.Clone(res.Dropped), len(lay.Pixels), len(res.Warnings)
	h.Later(func() {
		for _, d := range dropped {
			a.Log.Warn("reload dropped a layer", "detail", d)
		}
		a.Log.Info("config reloaded", "pixels", pixels, "dropped", len(dropped), "warnings", warnings)
		for _, fn := range fns {
			fn()
		}
	})
}

// rebuildOutputs tells a custom stage and the sink about a new layout. It
// runs on the frame loop.
func (a *App) rebuildOutputs(stage output.Stage, cfg *config.Config, l *layout.Layout) {
	for _, x := range []any{stage, a.sink} {
		if r, ok := x.(Rebuilder); ok {
			if err := r.Rebuild(cfg, l); err != nil {
				a.Log.Error("rebuilding output after reload", "err", err)
			}
		}
	}
}

// Sink returns the output sink, for services that want to ask it about
// controller health.
func (a *App) Sink() output.Sink { return a.sink }

// checkPresets checks every preset in v against the effects, palettes and
// mappings, logging and returning the problems. A preset that fails isn't
// an error: layers can't use it, and the API says why.
func (a *App) checkPresets(v View) []string {
	var out []string
	for _, err := range preset.New(v.Config.Presets).Check(a.Effects, v.Palettes, v.Layout.Pitch, v.Engine.CheckMapping) {
		a.Log.Warn("preset can't be used", "err", err)
		out = append(out, err.Error())
	}
	return out
}

// PresetWarnings lists the presets that can't be used and why (an unknown
// effect, palette or mapping, or a bad parameter), as of the last load.
func (a *App) PresetWarnings() []string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return slices.Clone(a.presetWarnings)
}

// Stage returns the output stage.
func (a *App) Stage() output.Stage {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.stage
}

// HealthReporter returns the active controller health reporter (checking
// the output sink first, then the output stage), or nil when unmonitored.
func (a *App) HealthReporter() output.HealthReporter {
	for _, x := range []any{a.Sink(), a.Stage()} {
		if h, ok := x.(output.HealthReporter); ok {
			return h
		}
	}
	return nil
}
