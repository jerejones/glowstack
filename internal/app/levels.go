// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"fmt"
	"math"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/layout"
	"github.com/jerejones/glowstack/internal/render"
)

// Brightness is the global master and per-zone brightness, each 0–1. They
// multiply: a pixel's gain is master × the brightness of every zone whose
// area contains it.
type Brightness struct {
	Master float64            `json:"master"`
	Zones  map[string]float64 `json:"zones"`
}

// levels is the App's brightness state, safe for concurrent use.
// lock locks the dimmers, telling contended first when it must wait.
func (lv *levels) lock() {
	if lv.stateMu.TryLock() {
		return
	}
	if f := lv.contended.Load(); f != nil {
		(*f)()
	}
	lv.stateMu.Lock()
}

// OnContended has fn told (tests) each time a caller finds one of the
// app's locks held and waits for it: "dimmers" (stateMu, which a
// change of the house takes first) or "library" (the data gate, which a
// reload and every kept file's writer take). nil stops it.
//
// fn runs on the waiting caller's goroutine, before it waits, and that
// caller may already hold other locks (a change of the house holds the
// dimmers' when it waits for the stack's). So fn must only take note:
// never block, call back into the app, or panic.
func (a *App) OnContended(fn func(lock string)) {
	if fn == nil {
		a.levels.contended.Store(nil)
		a.presetsContended.Store(nil)
		return
	}
	dimmers, library := func() { fn("dimmers") }, func() { fn("library") }
	a.levels.contended.Store(&dimmers)
	a.presetsContended.Store(&library)
}

// lockData locks the data gate (dataMu), telling the contention hook
// first when it must wait.
func (a *App) lockData() {
	if a.dataMu.TryLock() {
		return
	}
	if f := a.presetsContended.Load(); f != nil {
		(*f)()
	}
	a.dataMu.Lock()
}

type levels struct {
	// contended, when set (tests), is told each time a caller finds the
	// dimmers locked and waits for them (App.OnContended).
	contended atomic.Pointer[func()]
	// stateMu is the app's state lock: the dimmers, the last-lit levels
	// and the WLED state, all of state.json but the layers; it is also
	// held to publish a Snapshot (App).
	stateMu sync.Mutex
	master  float64
	zones   map[string]float64 // only zones not at 1
	version uint64
	// who set each dimmer and when, by zone id ("" is the whole house).
	setters map[string]Setter
	// lit is each dimmer's level before it was last set to 0, by zone id
	// ("" is the whole house).
	lit map[string]float64
	// wled is the WLED devices' state (App.WLEDState).
	wled     []byte
	onChange []func(BrightnessEvent)
	// watch is told of each change with mu held (WatchDimmers).
	watch func(BrightnessEvent)
}

// Setter is who last set a dimmer, and when.
type Setter struct {
	By journal.By `json:"by"`
	At time.Time  `json:"at"`
	// Level is the level they set. If the dimmer is no longer at it, who
	// set it is no longer known and the setter is dropped on load.
	Level float64 `json:"level"`
}

// BrightnessEvent is a change of the whole-house or a zone's brightness.
type BrightnessEvent struct {
	By   journal.By
	At   time.Time
	Zone string // "" for the whole house (master)
	From float64
	To   float64
}

// Dimmer is one dimmer's level and who set it last (zero if nobody has
// since the data folder was made).
type Dimmer struct {
	Level float64    `json:"level"`
	By    journal.By `json:"by,omitzero"`
	At    time.Time  `json:"at,omitzero"`
}

// Dimmers is the whole-house dimmer and every configured zone's.
type Dimmers struct {
	Master Dimmer            `json:"master"`
	Zones  map[string]Dimmer `json:"zones"`
}

// WatchDimmers sets fn to be told of every change of a dimmer with the
// dimmers' lock held, at the one point every change passes, before any
// listener and before anyone else can change a dimmer: the dimmers'
// equivalent of stack.Stack.Watch. fn must be quick and must not use the
// dimmers.
func (a *App) WatchDimmers(fn func(BrightnessEvent)) {
	a.levels.lock()
	a.levels.watch = fn
	a.levels.stateMu.Unlock()
}

// OnBrightness registers fn to run after the whole-house or a zone's
// brightness changes, on the goroutine that changed it. Setting a dimmer
// to the level it already has is not a change.
func (a *App) OnBrightness(fn func(BrightnessEvent)) {
	a.levels.lock()
	a.levels.onChange = append(a.levels.onChange, fn)
	a.levels.stateMu.Unlock()
}

// setLevelLocked sets one dimmer's level with lv.stateMu held, and returns the
// level it had and the change to tell, nil when it already had that level.
func (a *App) setLevelLocked(by journal.By, zone string, to float64) (float64, *BrightnessEvent) {
	lv := &a.levels
	from := lv.master
	if zone != "" {
		var ok bool
		if from, ok = lv.zones[zone]; !ok {
			from = 1
		}
	}
	switch {
	case zone == "":
		lv.master = to
	case to == 1:
		delete(lv.zones, zone)
	default:
		lv.zones[zone] = to
	}
	lv.version++
	if from == to {
		return from, nil
	}
	if to == 0 && from > 0 {
		lv.lit[zone] = from
	}
	ev := &BrightnessEvent{By: by, At: a.Clock.Now(), Zone: zone, From: from, To: to}
	lv.setters[zone] = Setter{By: by, At: ev.At, Level: to}
	if lv.watch != nil {
		lv.watch(*ev)
	}
	return from, ev
}

// levelsSet unlocks lv.stateMu after changes made with it held, saves, and
// tells the listeners of each change.
func (a *App) levelsSet(evs ...*BrightnessEvent) { a.levelsDone(evs...)() }

// levelsDone unlocks lv.stateMu after changes made with it held, and returns
// what tells of them: the saves, and each listener, each contained so one
// that panics neither undoes the change nor stops the others.
func (a *App) levelsDone(evs ...*BrightnessEvent) func() {
	lv := &a.levels
	fns := slices.Clone(lv.onChange)
	lv.stateMu.Unlock()
	return func() {
		a.saver.Trigger()
		for _, ev := range evs {
			if ev == nil {
				continue
			}
			for _, fn := range fns {
				a.tell(func() { fn(*ev) })
			}
		}
	}
}

// tell runs one listener, contained.
func (a *App) tell(fn func()) {
	defer func() {
		if p := recover(); p != nil {
			a.listenerPanicked(p)
		}
	}()
	fn()
}

// Dimmers returns each dimmer's level and who set it last.
func (a *App) Dimmers() Dimmers {
	cfg := a.Current().Config
	a.levels.lock()
	defer a.levels.stateMu.Unlock()
	m := a.levels.setters[""]
	d := Dimmers{Master: Dimmer{Level: a.levels.master, By: m.By, At: m.At}, Zones: map[string]Dimmer{}}
	for _, z := range cfg.Dimmers() {
		v, ok := a.levels.zones[z.ID]
		if !ok {
			v = 1
		}
		s := a.levels.setters[z.ID]
		d.Zones[z.ID] = Dimmer{Level: v, By: s.By, At: s.At}
	}
	return d
}

func validLevel(v float64) error {
	if math.IsNaN(v) || v < 0 || v > 1 {
		return fmt.Errorf("brightness %v is outside 0–1", v)
	}
	return nil
}

func hasZone(cfg *config.Config, id string) bool {
	for _, z := range cfg.Dimmers() {
		if z.ID == id {
			return true
		}
	}
	return false
}

// Brightness returns the master brightness and every configured zone's
// brightness.
func (a *App) Brightness() Brightness {
	cfg := a.Current().Config
	a.levels.lock()
	defer a.levels.stateMu.Unlock()
	b := Brightness{Master: a.levels.master, Zones: map[string]float64{}}
	for _, z := range cfg.Dimmers() {
		b.Zones[z.ID] = 1
		if v, ok := a.levels.zones[z.ID]; ok {
			b.Zones[z.ID] = v
		}
	}
	return b
}

// SetMaster sets the global master brightness (the whole-house dimmer),
// 0–1, as by.
func (a *App) SetMaster(by journal.By, v float64) error {
	_, err := a.SetDimmers(by, []DimmerChange{{Level: v}}, nil)
	return err
}

// SetZoneBrightness sets a zone's brightness (its WLED device's `bri`),
// 0–1, as by.
func (a *App) SetZoneBrightness(by journal.By, zone string, v float64) error {
	if zone == "" {
		return fmt.Errorf("no zone %q", zone)
	}
	_, err := a.SetDimmers(by, []DimmerChange{{Zone: zone, Level: v}}, nil)
	return err
}

// DimmerChange is one dimmer to set: a zone, or the whole house ("").
type DimmerChange struct {
	Zone  string
	Level float64
}

// SetDimmers sets several dimmers at once, as by: all of them or, if any
// is not valid or guard refuses, none. guard (nil for none) is checked
// with the dimmers' lock held, at the moment the levels change, so a
// command whose deadline passed while it waited for the lock changes
// nothing (decision F3b.10). Each dimmer that changed is told to the
// listeners as its own change. It returns the level each had before.
func (a *App) SetDimmers(by journal.By, changes []DimmerChange, guard func() error) (from []float64, err error) {
	cfg := a.Current().Config
	for _, c := range changes {
		if err := validLevel(c.Level); err != nil {
			return nil, err
		}
		if c.Zone != "" && !hasZone(cfg, c.Zone) {
			return nil, fmt.Errorf("no zone %q", c.Zone)
		}
	}
	a.levels.lock()
	if guard != nil {
		if err := guard(); err != nil {
			a.levels.stateMu.Unlock()
			return nil, err
		}
	}
	from = make([]float64, len(changes))
	evs := make([]*BrightnessEvent, len(changes))
	for i, c := range changes {
		from[i], evs[i] = a.setLevelLocked(by, c.Zone, c.Level)
	}
	a.levelsSet(evs...)
	return from, nil
}

// LastLit is the level a dimmer (a zone, or "" for the whole house) had
// before it was last set to 0, and false if it has not been at 0 since that
// was recorded. Raising a dimmer that hides a look goes back to it.
func (a *App) LastLit(zone string) (float64, bool) {
	a.levels.lock()
	defer a.levels.stateMu.Unlock()
	v, ok := a.levels.lit[zone]
	return v, ok
}

// applyLevels sets comp's master and per-pixel gain from the brightness
// levels. It runs on the frame loop and recomputes the gains only when
// the levels or the layout changed.
func (a *App) applyLevels(gen uint64, comp *render.Compositor, cfg *config.Config, l *layout.Layout) uint64 {
	lv := &a.levels
	lv.lock()
	defer lv.stateMu.Unlock()
	comp.Master = float32(lv.master)
	if gen == a.gainGen && lv.version == a.gainLevels {
		return lv.version
	}
	a.gainGen, a.gainLevels = gen, lv.version
	comp.Gain = zoneGains(cfg, l, lv.zones, comp.Gain)
	return lv.version
}

// zoneGains returns the per-pixel product of zone brightnesses, or nil if
// every zone is at 1.
func zoneGains(cfg *config.Config, l *layout.Layout, zones map[string]float64, dst []float32) []float32 {
	if len(zones) == 0 {
		return nil
	}
	if len(dst) != len(l.Pixels) {
		dst = make([]float32, len(l.Pixels))
	}
	for i := range dst {
		dst[i] = 1
	}
	for _, z := range cfg.Dimmers() {
		v, ok := zones[z.ID]
		if !ok {
			continue
		}
		if area, ok := l.Area(z.Area); ok {
			for _, p := range area.Pixels {
				dst[p] *= float32(v)
			}
		}
	}
	return dst
}

// GainsFor is what the frame loop would set the compositor's gains to
// with the whole-house level master and the zone levels zones (each zone
// not in zones at its level now): Master, and the per-light Gain
// (nil for 1), by the same calculation applyLevels makes. It changes
// nothing: a caller works out what a change of dimmers would do to the
// lights before making it.
func (a *App) GainsFor(master float64, zones map[string]float64) (float32, []float32) {
	v := a.Current()
	b := a.Brightness()
	all := make(map[string]float64, len(b.Zones))
	for id, lv := range b.Zones {
		all[id] = lv
	}
	for id, lv := range zones {
		all[id] = lv
	}
	return float32(master), zoneGains(v.Config, v.Layout, all, nil)
}

// Gains is GainsFor the dimmers as they are now, worked out against v's
// config and layout, so its per-light gains index v's lights even if a
// reload has published another layout since.
func (a *App) Gains(v Snapshot) (float32, []float32) {
	b := a.Brightness()
	return float32(b.Master), zoneGains(v.Config, v.Layout, b.Zones, nil)
}

// LevelsVersion is the dimmers' version: it goes up with every level set,
// at the one place a level is set.
func (a *App) LevelsVersion() uint64 {
	a.levels.lock()
	defer a.levels.stateMu.Unlock()
	return a.levels.version
}
