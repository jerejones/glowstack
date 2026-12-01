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
//     HTTP API, the WLED-compatible devices and the live map. Each runs
//     in its own goroutine for the life of Run.
//   - App.OnFrame: per-frame observers (the live map).
//   - App.OnReload: told after a config reload replaced the layout.
//   - App.Preview: a second stack for "try before applying" layers that
//     only the live map renders.
//   - Options.Effects: effect registration (default effects.Register).
//   - App.SavePreset and App.DeletePreset: presets saved through the API
//     (or the WLED devices) go to presets.saved.yaml, then the config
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
	"strconv"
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
	"github.com/jerejones/glowstack/internal/preset"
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
	DataDir   string  // "" keeps state in memory only
	FPS       float64 // 0 = glowstack.yaml's fps
	Clock     clock.Source
	Sink      output.Sink  // nil = NewSink, else output.Discard
	Stage     output.Stage // nil = output.NewPipeline
	Effects   func(*render.Registry) error
	Services  []Service
	Log       *slog.Logger

	// NewSink makes the sink once the layout is known, when Sink is nil.
	NewSink func(*App) (output.Sink, error)
}

// App is a running Glowstack. Its exported fields are read-only after New,
// except that Reload replaces Config, Layout, Mappings, Palettes, Engine
// and Compositor. Code on other goroutines that may run during a reload
// should read those through Current.
type App struct {
	Config     *config.Config
	Layout     *layout.Layout
	Mappings   *layout.Mappings
	Palettes   *palette.Registry
	Effects    *render.Registry
	Stack      *stack.Stack
	Engine     *engine.Engine
	Compositor *render.Compositor
	Ticker     *clock.Ticker
	Clock      clock.Source
	Store      storage.Store
	Log        *slog.Logger
	// Restored lists warnings from restoring state.json.
	Restored []string
	// Preview holds preview-only layers: validated like Stack's, never
	// saved, and rendered only by the live map, not to the outputs.
	Preview *stack.Stack
	// Journal is who changed what: the house stack, the dimmers and the
	// library, kept in history.json. The preview stack isn't recorded.
	Journal *journal.Journal
	// SaveStep, when set (tests), is told each step of SetSavedLook as it
	// is passed: "staged" (everything is ready; nothing has changed),
	// "renamed" (the saved file is in place), "published" (the new library
	// is in use). A test stops Glowstack there by copying its data folder.
	// It runs with the library's lock held: it must not call back into
	// the app's library.
	SaveStep atomic.Pointer[func(step string)]

	opts   Options
	saver  *storage.Saver
	sink   output.Sink
	stage  output.Stage
	buf    *render.Buffer
	frames []output.Frame
	active []stack.Active
	layers []*render.Layer
	// Frame-loop only: the preview stack's frame (discarded) and what the
	// frame being observed was rendered with.
	pactive  []stack.Active
	observed Observed
	// sampleNext asks the next frame to be a sample (RequestSample).
	sampleNext atomic.Bool

	// mu guards the fields Reload replaces (see Current), gen and
	// presetWarnings.
	mu             sync.RWMutex
	gen            uint64 // increases on every reload
	presetWarnings []string
	// dataMu is the data gate (LockData, kept.go).
	dataMu     sync.Mutex
	showMu     sync.Mutex // the shows in effect: registered and written (shows.go)
	showsWatch atomic.Pointer[func(ShowsChange)]
	// presetsContended is told when a caller waits for dataMu (OnContended).
	presetsContended atomic.Pointer[func()]
	// configContended is told when a reader waits for mu (OnContended).
	configContended atomic.Pointer[func()]
	// held, when set (tests and benchmarks), is told how long each
	// Change held the house's locks (OnHeld).
	held atomic.Pointer[func(time.Duration)]

	previewID atomic.Uint64

	levels levels
	stats  stats
	// libraryBlocked, set at start, refuses library changes (migrateBases).
	libraryBlocked error
	// Frame-loop state: the reload generation and brightness version the
	// outputs and gains were last set up for.
	outGen, gainGen, gainLevels uint64

	obsMu     sync.RWMutex
	observers []func(clock.Frame, *render.Buffer)
	onReload  []func()
	onClose   []func()
	// onReloadHeld are told of a reload with the data gate held.
	onReloadHeld []func(Held)
	// libraryWatch is told of each change of presets.saved.yaml with the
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
	if a.Clock == nil {
		a.Clock = clock.Real{}
	}
	var err error
	if a.Config, err = config.Load(opts.ConfigDir, opts.DataDir); err != nil {
		return nil, err
	}
	if a.Layout, err = layout.Build(a.Config); err != nil {
		return nil, err
	}
	checkPlaces(a.Config, a.Layout, a.Log.Warn)
	if a.Mappings, err = layout.SolveMappings(a.Layout, a.Config); err != nil {
		return nil, err
	}
	a.Palettes = palette.NewRegistry(a.Config.Palettes)
	a.Effects = render.NewRegistry()
	register := opts.Effects
	if register == nil {
		register = effects.Register
	}
	if err := register(a.Effects); err != nil {
		return nil, err
	}
	if err := effects.RegisterComposites(a.Effects, a.Config.Composites); err != nil {
		return nil, err
	}
	if err := effects.RegisterShows(a.Effects, a.Config.Shows); err != nil {
		return nil, err
	}
	// The shows made or changed in the app (E9b): one that can't be played
	// is left out with a warning; the config's own still load as they are.
	a.syncShows(journal.Start, a.Config)
	a.Engine = engine.New(a.Config, a.Layout, a.Mappings, a.Effects, a.Palettes)
	a.Engine.Catalog = a.catalog
	a.Engine.OnError = func(id string, err error) { a.Log.Error("layer can't be rendered", "layer", id, "err", err) }
	a.presetWarnings = a.checkPresets(a.Current())

	s := a.Config.Settings
	fades := stack.Fades{In: time.Duration(*s.Fade.In), Out: time.Duration(*s.Fade.Out)}
	a.Stack = stack.New(a.Clock, fades)
	a.Preview = stack.New(a.Clock, fades)
	a.Stack.ListenerPanicked, a.Preview.ListenerPanicked = a.listenerPanicked, a.listenerPanicked
	// Validate through Current so a reload's new engine takes over.
	validate := func(l *stack.Layer) error { return a.Current().Engine.Check(l) }
	a.Stack.Validate, a.Preview.Validate = validate, validate
	// A layer given a saved look owns it from then on (decision 17).
	a.Stack.Fill, a.Preview.Fill = a.FillBase, a.FillBase
	// A layer that plays a show owns its copy of it (E9b).
	a.Stack.Pin, a.Preview.Pin = a.PinShow, a.PinShow
	// A change of speed keeps the pattern where it is.
	reanchor := func(was stack.Layer, l *stack.Layer, now time.Time) { a.Current().Engine.Reanchor(was, l, now) }
	a.Stack.Reanchor, a.Preview.Reanchor = reanchor, reanchor
	if opts.DataDir != "" {
		a.Store = storage.Dir(opts.DataDir)
	} else {
		a.Store = &storage.Memory{}
	}
	a.openJournal()
	if s.Boot != BootDark {
		var restored []string
		if restored, err = a.Stack.Load(a.Store); err != nil {
			return nil, err
		}
		a.Restored = append(a.Restored, restored...)
	}
	a.migrateBases()
	a.saver = storage.NewSaver(SaveInterval, func() error { return a.Stack.Save(a.Store) },
		func(err error) { a.Log.Error("saving the stack", "err", err) })
	a.Stack.OnChange(a.saver.Trigger)
	if err := a.loadLevels(); err != nil {
		return nil, err
	}
	a.recordDimmers()

	a.stage = opts.Stage
	if a.stage == nil {
		if a.stage, err = output.NewPipeline(a.Layout, a.Config); err != nil {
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
	n := len(a.Layout.Pixels)
	a.Compositor = render.NewCompositor(n)
	a.buf = render.NewBuffer(n)
	a.frames = output.Frames(a.Layout)
	a.Ticker = clock.NewTicker(cmp.Or(opts.FPS, s.FPS), a.Clock)
	return a, nil
}

// OnFrame registers fn to see every rendered frame, on the frame loop's
// goroutine. fn must be quick and must not keep buf after returning.
func (a *App) OnFrame(fn func(clock.Frame, *render.Buffer)) {
	a.obsMu.Lock()
	a.observers = append(a.observers, fn)
	a.obsMu.Unlock()
}

// RequestSample asks for the next frame to be a sample, whole: drawn with
// covered lights too (render.Compositor.DrawCovered), seen by the
// observers as Sampled, and kept by the stage when it is an
// output.Capturer. It costs that one frame the drawing of what is covered
// and the copies.
func (a *App) RequestSample() { a.sampleNext.Store(true) }

// Observed is what a frame was rendered with.
type Observed struct {
	View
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

// NextPreviewID returns the next preview layer id ("p1", "p2", …).
func (a *App) NextPreviewID() string {
	return "p" + strconv.FormatUint(a.previewID.Add(1), 10)
}

// PushPreview pushes l onto the preview stack, as by. Layers without an
// id get "p1", "p2", … so they can't be mistaken for layers on the house
// stack.
func (a *App) PushPreview(by journal.By, l stack.Layer) (stack.Layer, error) {
	if l.ID != "" {
		return a.Preview.Push(by, l)
	}
	for {
		l.ID = "p" + strconv.FormatUint(a.previewID.Add(1), 10)
		if _, taken := a.Preview.Get(l.ID); !taken {
			return a.Preview.Push(by, l)
		}
	}
}

// RenderFrame renders, observes and sends one frame. Run calls it on each
// tick; tests call it directly.
func (a *App) RenderFrame(f clock.Frame) error {
	start := time.Now()
	// Take this frame's view; a concurrent Reload swaps in a new one for
	// the next frame and never touches these.
	a.rlockConfig()
	gen, eng, comp, buf, frames, stage := a.gen, a.Engine, a.Compositor, a.buf, a.frames, a.stage
	cfg, lay, mappings, palettes := a.Config, a.Layout, a.Mappings, a.Palettes
	a.mu.RUnlock()
	if gen != a.outGen {
		a.outGen = gen
		a.rebuildOutputs(stage, cfg, lay)
	}
	dimmersVer := a.applyLevels(gen, comp, cfg, lay)

	var stackVer uint64
	a.active, stackVer = a.Stack.FrameVersion(f.Time, a.active[:0])
	ver := HouseVersion{Gen: gen, Stack: stackVer, Dimmers: dimmersVer}
	// The outputs never show preview layers, but the preview stack still
	// advances with the house clock: lifetimes end, removed layers finish
	// and free their ids. The live map renders them on its own clock.
	a.pactive = a.Preview.Frame(f.Time, a.pactive[:0])
	// A sample asked for is taken from this frame, whole: it is consumed
	// here, at the frame's start, so the compositor draws covered lights,
	// the observers see Sampled and the stage keeps its Capture, all for
	// this one frame.
	sampled := a.sampleNext.Swap(false)
	comp.DrawCovered = sampled
	a.layers = outputPath(f, eng, mappings, a.active, a.layers, comp, buf, stage, frames, func() {
		comp.DrawCovered = false
		a.observed = Observed{View: View{Config: cfg, Layout: lay, Mappings: mappings, Palettes: palettes, Engine: eng, Gen: gen},
			Compositor: comp, Active: a.active, Sampled: sampled, Seq: f.Seq, Version: ver}
		a.obsMu.RLock()
		for _, fn := range a.observers {
			fn(f, buf)
		}
		a.obsMu.RUnlock()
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

// SaveState flushes the stack's pending changes to state.json through
// the stack's saver, after any save already under way, so no save that
// began earlier can land after it; with nothing pending it writes
// nothing. Tests call it to read a settled data folder; writing the stack
// directly instead races the saver, whose older write can land last.
func (a *App) SaveState() error { return a.saver.Flush() }

// OnClose registers fn to run when Close is called (for releasing
// resources attached to the App, such as per-App calibration managers).
func (a *App) OnClose(fn func()) {
	a.obsMu.Lock()
	a.onClose = append(a.onClose, fn)
	a.obsMu.Unlock()
}

// Close saves pending stack changes and closes the sink.
func (a *App) Close() error {
	a.obsMu.Lock()
	fns := a.onClose
	a.onClose = nil
	a.obsMu.Unlock()
	for _, fn := range fns {
		fn()
	}
	return errors.Join(a.saver.Close(), a.levels.saver.Close(), a.levels.setterSaver.Close(),
		a.Journal.Close(), a.sink.Close())
}

// Summary writes a human-readable description of the installation.
func (a *App) Summary(w io.Writer) {
	v := a.Current()
	l, cfg, ms, pal := v.Layout, v.Config, v.Mappings, v.Palettes
	fmt.Fprintf(w, "config %s, data %s\n", cfg.Dir, cmp.Or(cfg.DataDir, "(none: state is not saved)"))
	fmt.Fprintf(w, "%d pixels on %d controllers, %d runs, %d areas, %.0f fps\n",
		len(l.Pixels), len(l.Controllers), len(l.Runs), len(l.Areas), a.Ticker.FPS())
	for _, c := range l.Controllers {
		fmt.Fprintf(w, "  controller %-10s %s:%d  %4d px  global %d–%d  %s\n", c.ID, c.Config.Host, c.Config.Port,
			c.Pixels, c.Base, int(c.Base)+c.Pixels-1, c.Config.Channels)
	}
	for i := range l.Runs {
		r := &l.Runs[i]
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
		len(a.Effects.All()), len(pal.All()), len(preset.New(cfg.Presets).List()), len(cfg.Zones))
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
	raw, err := a.Store.Read(stack.StateFile)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		a.libraryBlocked = fmt.Errorf("the looks on the house (%s) can't be read, so the library can't be changed until they can: %w", stack.StateFile, err)
		a.Log.Warn("reading the looks on the house at start", "err", err)
		return
	}
	needs, err := stack.NeedsBases(raw)
	if err != nil {
		a.libraryBlocked = fmt.Errorf("the looks on the house (%s) can't be understood, so the library can't be changed until they can: %w", stack.StateFile, err)
		a.Log.Warn("reading the looks on the house at start", "err", err)
		return
	}
	if !needs {
		return
	}
	st := a.Stack
	if a.Config.Settings.Boot == BootDark {
		s := a.Config.Settings
		st = stack.New(a.Clock, stack.Fades{In: time.Duration(*s.Fade.In), Out: time.Duration(*s.Fade.Out)})
		st.Validate, st.Fill = a.Stack.Validate, a.FillBase
		if _, err := st.Load(a.Store); err != nil {
			a.libraryBlocked = err
			return
		}
	}
	if err := st.Save(a.Store); err != nil {
		a.libraryBlocked = fmt.Errorf("the looks on the house couldn't be written with their own settings: %w", err)
		a.Log.Warn("writing the looks' own settings at start", "err", err)
	}
}

// LibraryBlocked is why the library can't be changed now, or nil.
func (a *App) LibraryBlocked() error { return a.libraryBlocked }

// catalog is the library as it is now (App.Config): a library command
// changes it without a new engine.
func (a *App) catalog() *config.Config { return a.Current().Config }
