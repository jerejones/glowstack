// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package app wires Glowstack together: config → layout → mappings →
// palettes and effects → stack (restored from state.json) → engine →
// compositor → output stage → sinks, driven by the frame clock.
//
// Seams for work that lives elsewhere:
//
//   - Options.Sink (or Options.NewSink) and Options.Stage: the output stage
//     and DDP senders. App.Stage returns the stage in use; the default,
//     output.Pipeline, reports power estimates (output.PowerReporter).
//     A stage or sink that implements Rebuilder is rebuilt after Reload.
//   - Options.Services: long-running parts that need the App, such as the
//     HTTP API, the WLED-compatible devices and the web UI. Each runs
//     in its own goroutine for the life of Run.
//   - App.OnFrame: per-frame observers (the web UI).
//   - App.OnReload: told after a config reload replaced the layout.
//   - Options.Effects: effect registration (default effects.Register).
//   - App.SavePreset and App.DeletePreset: presets saved through the API
//     (or the WLED devices) go to library.yaml's presets, then the config
//     reloads.
//
// Brightness (App.SetMaster, App.SetZoneBrightness) and Reload are safe to
// call from any goroutine; they take effect from the next frame.
package app

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"maps"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/effects"
	"github.com/jerejones/glowstack/internal/engine"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/palette"
	"github.com/jerejones/glowstack/internal/render"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/storage"
)

// Boot modes (glowstack.yaml `boot`).
const (
	BootRestore = "restore"
	BootDark    = "dark"
)

// SaveInterval is how often stack changes are written at most.
const SaveInterval = time.Second

// Service is a long-running part started by Run, such as an HTTP server.
// It should return when ctx is done.
type Service func(ctx context.Context, a *App) error

// Options configures New.
type Options struct {
	ConfigDir string
	DataDir   string // "" keeps state in memory only
	// ReadOnly (--check) reads the data folder and writes nothing to it:
	// no migration, and every write kept in memory.
	ReadOnly bool
	FPS      float64 // 0 = glowstack.yaml's fps
	Clock    clock.Source
	Sink     output.Sink  // nil = NewSink, else output.Discard
	Stage    output.Stage // nil = output.NewPipeline
	Effects  func(*render.Registry) error
	Services []Service
	Log      *slog.Logger

	// NewSink makes the sink once the layout is known, when Sink is nil.
	NewSink func(*App) (output.Sink, error)
}

// App is a running Glowstack. Its exported fields are read-only after New.
// The config, layout, mappings, palettes and engine, which a reload or a
// library write replaces, are read through Current.
//
// It has two locks, taken in the order dataMu, then stateMu:
//   - dataMu, the data gate (LockData), serializes every read and write
//     of library.yaml and anchors.yaml, every reload and so every
//     publication of a new Snapshot;
//   - stateMu (levels.go) guards the dimmers and the rest of state.json
//     but the layers (the stack keeps its own), and is held to publish a
//     Snapshot. The frame loop takes it, briefly, never dataMu.
type App struct {
	Effects *render.Registry
	Stack   *stack.Stack
	Ticker  *clock.Ticker
	Clock   clock.Source
	Store   storage.Store
	Log     *slog.Logger
	// Restored lists warnings from restoring state.json.
	Restored []string
	// Journal is who changed what: the house stack, the dimmers and the
	// library, kept in history.json.
	Journal *journal.Journal
	// Schedule is the timed looks' runner (schedule.go), run by the
	// RunSchedule service once a screen attaches it.
	Schedule *Scheduler
	// SaveStep, when set (tests), is told each step of SetSavedLook as it
	// is passed: "staged" (everything is ready; nothing has changed),
	// "renamed" (the saved file is in place), "published" (the new library
	// is in use). A test stops Glowstack there by copying its data folder.
	// It runs with the library's lock held: it must not call back into
	// the app's library.
	SaveStep atomic.Pointer[func(step string)]

	opts   Options
	snap   atomic.Pointer[Snapshot]
	saver  *storage.Saver
	sink   output.Sink
	stage  output.Stage
	active []stack.Active
	layers []*render.Layer
	// Frame-loop only: what the frame being observed was rendered with.
	observed Observed
	// sampleNext asks the next frame to be a sample (RequestSample).
	sampleNext atomic.Bool

	// dataMu is the data gate (LockData, library.go).
	dataMu sync.Mutex
	// lib is library.yaml's sections as last read or written, under dataMu.
	lib        map[string][]byte
	showsWatch atomic.Pointer[func(ShowsChange)]
	// presetsContended is told when a caller waits for dataMu (OnContended).
	presetsContended atomic.Pointer[func()]
	// held, when set (tests and benchmarks), is told how long each
	// Change held the house's locks (OnHeld).
	held atomic.Pointer[func(time.Duration)]

	levels levels
	// undo is the house's undo and redo steps, under levels.stateMu, and
	// the lock that serializes the undoable changes (undo.go).
	undo  undoHistory
	stats stats
	// libraryBlocked, set at start, refuses library changes (migrateBases).
	libraryBlocked error
	// Frame-loop state: the reload generation and brightness version the
	// outputs and gains were last set up for.
	outGen, gainGen, gainLevels uint64

	// Listeners, each a copy-on-write list (listeners.go).
	observers listeners[func(clock.Frame, *render.Buffer)]
	onReload  listeners[func()]
	onClose   listeners[func()]
	// onReloadHeld are told of a reload with the data gate held.
	onReloadHeld listeners[func(Held)]
	// libraryWatch is told of each change of library.yaml's presets with the
	// data gate held (WatchLibrary).
	libraryWatch atomic.Pointer[func(SavedLooksChange)]
	// placesWatch is told of each change of the places overlay with the
	// data lock held (WatchPlaces).
	placesWatch atomic.Pointer[func(PlacesChange)]
}

// New loads the config and data folders, solves the layout and mappings,
// and restores the stack.
func New(opts Options) (*App, error) {
	a := &App{opts: opts, Log: cmp.Or(opts.Log, slog.Default()), Clock: opts.Clock}
	a.Schedule = newScheduler(a)
	if a.Clock == nil {
		a.Clock = clock.Real{}
	}
	if !opts.ReadOnly {
		did, err := Migrate(opts.DataDir)
		if err != nil {
			return nil, err
		}
		for _, d := range did {
			a.Log.Info("migrated the data folder", "did", d)
		}
	}
	var err error
	snap := &Snapshot{}
	a.snap.Store(snap)
	if snap.Config, err = config.Load(opts.ConfigDir, opts.DataDir); err != nil {
		return nil, err
	}
	a.lib = snap.Config.Library
	if snap.Layout, err = layout.Build(snap.Config); err != nil {
		return nil, err
	}
	checkPlaces(snap.Config, snap.Layout, a.Log.Warn)
	if snap.Mappings, err = layout.SolveMappings(snap.Layout, snap.Config); err != nil {
		return nil, err
	}
	snap.Palettes = palette.NewRegistry(snap.Config.Palettes)
	a.Effects = render.NewRegistry()
	register := opts.Effects
	if register == nil {
		register = effects.Register
	}
	if err := register(a.Effects); err != nil {
		return nil, err
	}
	if err := effects.RegisterComposites(a.Effects, snap.Config.Composites); err != nil {
		return nil, err
	}
	if err := effects.RegisterShows(a.Effects, snap.Config.Shows); err != nil {
		return nil, err
	}
	// The shows made or changed in the app (E9b): one that can't be played
	// is left out with a warning; the config's own still load as they are.
	a.syncShows(journal.Start, snap.Config)
	snap.Engine = engine.New(snap.Config, snap.Layout, snap.Mappings, a.Effects, snap.Palettes)
	snap.Engine.Catalog = a.catalog
	snap.Engine.OnError = func(id string, err error) { a.Log.Error("layer can't be rendered", "layer", id, "err", err) }
	snap.presetWarnings = a.checkPresets(*snap)

	s := snap.Config.Settings
	fades := stack.Fades{In: time.Duration(*s.Fade.In), Out: time.Duration(*s.Fade.Out)}
	a.Stack = stack.New(a.Clock, fades)
	a.Stack.ListenerPanicked = a.listenerPanicked
	// Validate through Current so a reload's new engine takes over.
	validate := func(l *stack.Layer) error { return a.Current().Engine.Check(l) }
	a.Stack.Validate = validate
	// A layer given a saved look owns it from then on (decision 17).
	a.Stack.Fill = a.FillBase
	// A layer that plays a show owns its copy of it (E9b).
	a.Stack.Pin = a.PinShow
	// A change of speed keeps the pattern where it is.
	rephase := func(was stack.Layer, l *stack.Layer, now time.Time) { a.Current().Engine.Rephase(was, l, now) }
	a.Stack.Rephase = rephase
	if opts.DataDir != "" && opts.ReadOnly {
		a.Store = &readOnly{disk: storage.Dir(opts.DataDir)}
	} else if opts.DataDir != "" {
		a.Store = storage.Dir(opts.DataDir)
	} else {
		a.Store = &storage.Memory{}
	}
	a.openJournal()
	a.saver = storage.NewSaver(SaveInterval, a.saveState,
		func(err error) { a.Log.Error("saving "+StateFile, "err", err) })
	if err := a.loadState(); err != nil {
		return nil, err
	}
	a.migrateBases()
	a.Stack.OnChange(a.saver.Trigger)
	a.recordDimmers()

	a.stage = opts.Stage
	if a.stage == nil {
		if a.stage, err = output.NewPipeline(snap.Layout, snap.Config); err != nil {
			return nil, err
		}
	}
	a.sink = opts.Sink
	if a.sink == nil && opts.NewSink != nil {
		if a.sink, err = opts.NewSink(a); err != nil {
			return nil, err
		}
	}
	if a.sink == nil {
		a.sink = output.Discard{}
	}
	n := len(snap.Layout.Pixels)
	snap.compositor = render.NewCompositor(n)
	snap.buf = render.NewBuffer(n)
	snap.frames = output.Frames(snap.Layout)
	a.Ticker = clock.NewTicker(cmp.Or(opts.FPS, s.FPS), a.Clock)
	return a, nil
}

// OnFrame registers fn to see every rendered frame, on the frame loop's
// goroutine. fn must be quick and must not keep buf after returning.
func (a *App) OnFrame(fn func(clock.Frame, *render.Buffer)) { a.observers.add(fn) }

// RequestSample asks for the next frame to be a sample, whole: drawn with
// covered lights too (render.Compositor.DrawCovered), seen by the
// observers as Sampled, and kept by the stage when it is an
// output.Capturer. It costs that one frame the drawing of what is covered
// and the copies.
func (a *App) RequestSample() { a.sampleNext.Store(true) }

// Observed is what a frame was rendered with.
type Observed struct {
	Snapshot
	// Compositor rendered the frame; its Top says which layer shows at
	// each pixel.
	Compositor *render.Compositor
	// Active is the house stack the frame was drawn from, top first,
	// looks fading out included. It is the frame loop's: read it at once.
	Active []stack.Active
	// Sampled is set for a frame taken as a sample (RequestSample): its
	// covered lights were drawn, and the stage keeps its Capture of frame
	// Seq.
	Sampled bool
	Seq     uint64
	// Version is the house version the frame was drawn at: its config,
	// stack and dimmers.
	Version HouseVersion
}

// Observed returns what the frame being observed was rendered with. Call
// it only from an OnFrame observer: after a reload, Current may already be
// newer than the buffer the observer was given.
func (a *App) Observed() Observed { return a.observed }

// RenderFrame renders, observes and sends one frame. Run calls it on each
// tick; tests call it directly.
func (a *App) RenderFrame(f clock.Frame) error {
	start := time.Now()
	// Take this frame's snapshot; a concurrent Reload publishes a new one
	// for the next frame and never touches this one.
	snap := a.snap.Load()
	gen, eng, comp, buf, frames, stage := snap.Gen, snap.Engine, snap.compositor, snap.buf, snap.frames, a.stage
	cfg, lay, mappings := snap.Config, snap.Layout, snap.Mappings
	if gen != a.outGen {
		a.outGen = gen
		a.rebuildOutputs(stage, cfg, lay)
	}
	dimmersVer := a.applyLevels(gen, comp, cfg, lay)

	var stackVer uint64
	a.active, stackVer = a.Stack.FrameVersion(f.Time, a.active[:0])
	ver := HouseVersion{Gen: gen, Stack: stackVer, Dimmers: dimmersVer}
	// A sample asked for is taken from this frame, whole: it is consumed
	// here, at the frame's start, so the compositor draws covered lights,
	// the observers see Sampled and the stage keeps its Capture, all for
	// this one frame.
	sampled := a.sampleNext.Swap(false)
	comp.DrawCovered = sampled
	a.layers = outputPath(f, eng, mappings, a.active, a.layers, comp, buf, stage, frames, func() {
		comp.DrawCovered = false
		a.observed = Observed{Snapshot: *snap, Compositor: comp, Active: a.active, Sampled: sampled, Seq: f.Seq, Version: ver}
		for _, fn := range a.observers.all() {
			fn(f, buf)
		}
		if c, ok := stage.(output.Capturer); ok && sampled {
			c.CaptureFrame()
		}
	})
	var errs []error
	for i := range frames {
		if err := a.sink.Send(&frames[i]); err != nil {
			errs = append(errs, err)
		}
	}
	a.stats.record(start, time.Now())
	return errors.Join(errs...)
}

// Run runs the frame loop and services until ctx is done, then saves the
// stack and closes the sink.
func (a *App) Run(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var wg sync.WaitGroup
	errc := make(chan error, len(a.opts.Services))
	for _, svc := range a.opts.Services {
		wg.Go(func() {
			if err := svc(ctx, a); err != nil && ctx.Err() == nil {
				errc <- err
				cancel()
			}
		})
	}
	var lastErr time.Time
	// The loop only ends when ctx is done; that's a normal stop unless a
	// service failed and canceled it.
	_ = a.Ticker.Run(ctx, func(f clock.Frame) {
		if err := a.RenderFrame(f); err != nil && f.Time.Sub(lastErr) > 10*time.Second {
			lastErr = f.Time
			a.Log.Warn("sending frame", "err", err)
		}
	})
	wg.Wait()
	close(errc)
	return errors.Join(<-errc, a.Close())
}

// SaveState flushes pending changes to state.json through the saver, after any save already under way, so no save that
// began earlier can land after it; with nothing pending it writes
// nothing. Tests call it to read a settled data folder; writing the stack
// directly instead races the saver, whose older write can land last.
func (a *App) SaveState() error { return a.saver.Flush() }

// OnClose registers fn to run when Close is called (for releasing
// resources attached to the App, such as per-App calibration managers).
func (a *App) OnClose(fn func()) { a.onClose.add(fn) }

// Close saves pending stack changes and closes the sink.
func (a *App) Close() error {
	for _, fn := range a.onClose.take() {
		fn()
	}
	return errors.Join(a.saver.Close(), a.Journal.Close(), a.sink.Close())
}

// Summary writes a human-readable description of the installation.
func (a *App) Summary(w io.Writer) {
	v := a.Current()
	l, cfg, ms, pal := v.Layout, v.Config, v.Mappings, v.Palettes
	fmt.Fprintf(w, "config %s, data %s\n", cfg.Dir, cmp.Or(cfg.DataDir, "(none: state is not saved)"))
	fmt.Fprintf(w, "%d pixels on %d controllers, %d runs, %d areas, %.0f fps\n",
		len(l.Pixels), len(l.Controllers), len(l.Strips), len(l.Areas), a.Ticker.FPS())
	for _, c := range l.Controllers {
		fmt.Fprintf(w, "  controller %-10s %s:%d  %4d px  global %d–%d  %s\n", c.ID, c.Config.Host, c.Config.Port,
			c.Pixels, c.Base, int(c.Base)+c.Pixels-1, c.Config.Channels)
	}
	for i := range l.Strips {
		r := &l.Strips[i]
		measured, estimated := 0, 0
		for _, an := range r.Anchors {
			switch an.Source {
			case layout.SourceMeasured:
				measured++
			case layout.SourceEstimated:
				estimated++
			}
		}
		fmt.Fprintf(w, "  run %-12s %-6s %4d px  anchors %d measured, %d estimated  %s\n",
			r.ID, l.Controllers[r.Controller].ID, r.Count, measured, estimated, r.LengthReport(l))
	}
	fmt.Fprintf(w, "mappings: %v (default %s)\n", ms.IDs(), ms.Default)
	fmt.Fprintf(w, "effects: %d, palettes: %d, presets: %d, zones: %d\n",
		len(a.Effects.All()), len(pal.All()), len(PresetList(cfg.Presets)), len(cfg.Dimmers()))
	boot := cmp.Or(cfg.Settings.Boot, BootRestore)
	fmt.Fprintf(w, "stack: %d layers (boot: %s)\n", len(a.Stack.List()), boot)
	var warnings []string
	for _, e := range l.Warnings {
		warnings = append(warnings, e.Error())
	}
	for _, e := range ms.Warnings {
		warnings = append(warnings, e.Error())
	}
	warnings = append(warnings, a.PresetWarnings()...)
	warnings = append(warnings, a.Restored...)
	if len(warnings) > 0 {
		fmt.Fprintf(w, "%d warnings:\n", len(warnings))
		for _, s := range warnings {
			fmt.Fprintf(w, "  %s\n", s)
		}
	}
}

// FillBase gives l the saved look it names, as the library has it now, as
// its own (stack.Layer.Base). It is the stack's Fill: a layer is given its
// base when it is put on or given a look, and never again.
func (a *App) FillBase(l *stack.Layer) error {
	p, ok := a.Current().Config.Preset(l.Preset)
	if !ok {
		return fmt.Errorf("no preset %q", l.Preset)
	}
	l.Base = baseOf(*p)
	return nil
}

// baseOf is a saved look as a layer's base.
func baseOf(p config.Preset) *stack.Base {
	return &stack.Base{Preset: p.ID, Name: p.Name, Effect: p.Effect, Params: maps.Clone(p.Params)}
}

// migrateBases writes, at start, the bases a state.json from before them
// was given as it was restored (from the library as it is at this start,
// as every start did), so what plays is on disk as its own before any
// library command can change the library. A boot that restores nothing
// gives the file its bases all the same. If it can't be written, the
// library's commands are refused (LibraryBlocked) rather than risk a
// later start finding a changed library under a layer with no base. It
// fails closed: a state file that is there but can't be read or
// understood blocks the library's commands too, with the reason, and is
// left as it is; only a state file that isn't there needs nothing.
func (a *App) migrateBases() {
	raw, err := a.Store.Read(StateFile)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		a.libraryBlocked = fmt.Errorf("the looks on the house (%s) can't be read, so the library can't be changed until they can: %w", StateFile, err)
		a.Log.Warn("reading the looks on the house at start", "err", err)
		return
	}
	needs, err := stack.NeedsBases(raw)
	if err != nil {
		a.libraryBlocked = fmt.Errorf("the looks on the house (%s) can't be understood, so the library can't be changed until they can: %w", StateFile, err)
		a.Log.Warn("reading the looks on the house at start", "err", err)
		return
	}
	if !needs {
		return
	}
	st := a.Stack
	if s := a.Current().Config.Settings; s.Boot == BootDark {
		st = stack.New(a.Clock, stack.Fades{In: time.Duration(*s.Fade.In), Out: time.Duration(*s.Fade.Out)})
		st.Validate, st.Fill = a.Stack.Validate, a.FillBase
		if _, err := st.Restore(raw); err != nil {
			a.libraryBlocked = err
			return
		}
	}
	if err := a.writeState(st); err != nil {
		a.libraryBlocked = fmt.Errorf("the looks on the house couldn't be written with their own settings: %w", err)
		a.Log.Warn("writing the looks' own settings at start", "err", err)
	}
}

// LibraryBlocked is why the library can't be changed now, or nil.
func (a *App) LibraryBlocked() error { return a.libraryBlocked }

// catalog is the library as it is now (App.Config): a library command
// changes it without a new engine.
func (a *App) catalog() *config.Config { return a.Current().Config }
