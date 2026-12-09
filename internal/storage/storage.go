// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package storage writes Glowstack's own files (state.json, anchors.yaml,
// presets.saved.yaml) safely: every write goes to a temporary file in the
// same folder, is synced, then renamed over the old file, so a crash or
// power cut never leaves a partial file. Saver debounces frequent changes.
package storage

import (
	"github.com/jerejones/glowstack/internal/clock"

	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Store reads and writes named files. Implementations must make Write
// atomic: a reader sees the old content or the new, never a mix.
type Store interface {
	// Read returns the file's content, or an error wrapping fs.ErrNotExist.
	Read(name string) ([]byte, error)
	// Write replaces the file's content atomically.
	Write(name string, data []byte) error
}

// Dir is a Store backed by a folder on disk.
type Dir string

func (d Dir) localPath(name string) (string, error) {
	if name == "" || !filepath.IsLocal(name) || strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("storage: invalid file name %q", name)
	}
	return filepath.Join(string(d), name), nil
}

// Read implements Store.
func (d Dir) Read(name string) ([]byte, error) {
	path, err := d.localPath(name)
	if err != nil {
		return nil, err
	}
	return os.ReadFile(path)
}

// Write implements Store.
func (d Dir) Write(name string, data []byte) error {
	path, err := d.localPath(name)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(string(d), 0o755); err != nil {
		return err
	}
	return WriteFileAtomic(path, data, 0o644)
}

// ErrChanged is Replace's refusal: the file is not what was read.
var ErrChanged = errors.New("it changed since it was read")

// ErrNotDurable is a write that is in place but not known to be on disk.
var ErrNotDurable = errors.New("written, but the folder could not be synced")

// PrevSuffix names the generation a Replace keeps: "places.yaml.prev".
const PrevSuffix = ".prev"

// Replacer is a Store that replaces a file only if it is still what the
// caller read when it makes its final comparison (decision 16 in the
// records). The comparison is the last step before the rename, with
// nothing between them that can block; an edit another program makes in
// the instant between the two can still be lost, which is why each
// replace keeps the file it replaced as name+PrevSuffix.
type Replacer interface {
	// Replace writes data as name if the file is still want (absent when
	// present is false). Everything that can fail comes first: the
	// temporary file written and synced, the folder opened, then last
	// (nil for none; the caller's deadline), then the comparison, and at
	// once the rename, which is the commit. On an error err nothing was
	// replaced. After the rename nothing fails it: what could not be done
	// then (keeping the previous generation, syncing the folder so the
	// rename survives a power cut) is returned as after, for the caller
	// to report, with the file replaced.
	Replace(name string, data, want []byte, present bool, last func() error) (after, err error)
}

// Replacing and Renamed, when set (tests), are called by Dir.Replace:
// Replacing once the new file is written and synced, before the folder
// is opened, the deadline and the comparison (a test changes the file there, as an
// editor saving at that moment would, or lets time pass); Renamed just
// after the rename, in place of the folder's sync, whose error it returns.
var (
	Replacing atomic.Pointer[func(path string)]
	Renamed   atomic.Pointer[func(path string) error]
)

// Replace implements Replacer.
func (d Dir) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	path, err := d.localPath(name)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(string(d), 0o755); err != nil {
		return nil, err
	}
	var temps []string
	defer func() {
		if err != nil {
			for _, t := range temps {
				os.Remove(t)
			}
		}
	}()
	write := func(b []byte) (string, error) {
		tmp, err := writeTemp(string(d), name, b, 0o644)
		if tmp != "" {
			temps = append(temps, tmp)
		}
		return tmp, err
	}
	tmp, err := write(data)
	if err != nil {
		return nil, err
	}
	prev := ""
	if present {
		// The file this replaces, as it must be at the comparison, ready
		// to keep as the previous generation.
		if prev, err = write(want); err != nil {
			return nil, err
		}
	}
	if hold := Replacing.Load(); hold != nil {
		(*hold)(path)
	}
	dir, err := os.Open(string(d))
	if err != nil {
		return nil, fmt.Errorf("open directory for sync: %w", err)
	}
	defer dir.Close()
	if last != nil {
		if err = last(); err != nil {
			return nil, err
		}
	}
	// The final comparison, then at once the rename: nothing between them
	// can block.
	if err = same(path, want, present); err != nil {
		return nil, err
	}
	if err = os.Rename(tmp, path); err != nil {
		return nil, err
	}
	// Committed. What follows is reported, never a refusal.
	var problems []error
	if prev != "" {
		if perr := os.Rename(prev, path+PrevSuffix); perr != nil {
			os.Remove(prev)
			problems = append(problems, fmt.Errorf("keeping the previous %s: %w", name, perr))
		}
	}
	if hold := Renamed.Load(); hold != nil {
		if serr := (*hold)(path); serr != nil {
			problems = append(problems, serr)
		}
	} else if serr := dir.Sync(); serr != nil {
		problems = append(problems, fmt.Errorf("sync directory: %w", serr))
	}
	return errors.Join(problems...), nil
}

// same checks that the file at path is want (absent when !present).
func same(path string, want []byte, present bool) error {
	now, err := os.ReadFile(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		if present {
			return ErrChanged
		}
		return nil
	case err != nil:
		return err
	case !present || !bytes.Equal(now, want):
		return ErrChanged
	}
	return nil
}

// writeTemp writes data to a temporary file next to name in dir, sets perm,
// syncs and closes it. On error it still returns the created temp path (if
// any) so callers can clean it up or let WriteFileAtomic remove it.
func writeTemp(dir, name string, data []byte, perm fs.FileMode) (string, error) {
	f, err := os.CreateTemp(dir, "."+name+".tmp-*")
	if err != nil {
		return "", err
	}
	tmp := f.Name()
	_, err = f.Write(data)
	if err == nil {
		err = f.Chmod(perm)
	}
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return tmp, err
}

// syncDir fsyncs dir so a prior rename into it is durable, wrapping any
// failure with ErrNotDurable.
func syncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return fmt.Errorf("%w: open directory for sync: %v", ErrNotDurable, err)
	}
	defer d.Close()
	if err := d.Sync(); err != nil {
		return fmt.Errorf("%w: sync directory: %v", ErrNotDurable, err)
	}
	return nil
}

// WriteFileAtomic writes data to a temp file next to path, syncs it and
// renames it over path, then syncs the folder so the rename is durable.
func WriteFileAtomic(path string, data []byte, perm fs.FileMode) (err error) {
	dir, base := filepath.Split(path)
	if dir == "" {
		dir = "."
	}
	tmp, err := writeTemp(dir, base, data, perm)
	if err != nil {
		if tmp != "" {
			os.Remove(tmp)
		}
		return err
	}
	if err = os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	return syncDir(dir)
}

// Landed reports whether a write of data to name that returned err is in
// place: when err says so (ErrNotDurable), or when the file now reads as
// data. A store whose write failed partway may have put the file in
// place, and what is in place is what the next reader finds.
func Landed(st Store, name string, data []byte, err error) bool {
	if err == nil || errors.Is(err, ErrNotDurable) {
		return true
	}
	got, rerr := st.Read(name)
	return rerr == nil && string(got) == string(data)
}

// Memory is an in-memory Store for tests.
type Memory struct {
	mu    sync.Mutex
	files map[string][]byte
}

// Read implements Store.
func (m *Memory) Read(name string) ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.files[name]
	if !ok {
		return nil, fmt.Errorf("%s: %w", name, fs.ErrNotExist)
	}
	return append([]byte(nil), b...), nil
}

// Write implements Store.
func (m *Memory) Write(name string, data []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.files == nil {
		m.files = map[string][]byte{}
	}
	m.files[name] = append([]byte(nil), data...)
	return nil
}

// Saver runs a save function at most once per interval however often
// Trigger is called, plus once more on Flush or Close if anything changed.
type Saver struct {
	interval time.Duration
	save     func() error
	onError  func(error)

	// now and timers are its clock's (On); the system's by default.
	now    func() time.Time
	timers clock.Timers

	mu         sync.Mutex
	dirty      bool
	last       time.Time
	timer      clock.Timer
	closed     bool
	generation uint64     // identifies the currently scheduled callback
	saving     sync.Mutex // serializes save calls
	// pending counts the timers armed whose callback has neither been
	// stopped nor returned; idle is signalled when it falls to zero.
	pending int
	idle    *sync.Cond
}

// NewSaver returns a Saver calling save at most once per interval. Errors
// from background saves go to onError (which may be nil).
func NewSaver(interval time.Duration, save func() error, onError func(error)) *Saver {
	s := &Saver{interval: interval, save: save, onError: onError, now: time.Now, timers: clock.Real{}}
	s.idle = sync.NewCond(&s.mu)
	return s
}

// On has s keep time by c: its interval and its timer are c's. Call it
// before the first Trigger.
func (s *Saver) On(c clock.Source) *Saver {
	s.now, s.timers = c.Now, clock.TimersOf(c)
	return s
}

// Trigger records a change. The save happens interval after the previous
// save, or right away if that's already past.
func (s *Saver) Trigger() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	s.dirty = true
	if s.timer != nil {
		return
	}
	wait := max(0, s.interval-s.now().Sub(s.last))
	s.generation++
	generation := s.generation
	s.pending++
	s.timer = s.timers.AfterFunc(wait, func() {
		defer func() {
			s.mu.Lock()
			s.settled()
			s.mu.Unlock()
		}()
		if err := s.runPending(generation); err != nil && s.onError != nil {
			s.onError(err)
		}
	})
}

// stopTimer stops the armed timer, if any. Called with mu held.
func (s *Saver) stopTimer() {
	if s.timer == nil {
		return
	}
	if s.timer.Stop() {
		s.settled() // its callback will never run
	}
	s.timer = nil
}

// settled notes that one armed timer is done with: stopped, or its
// callback returned. Called with mu held.
func (s *Saver) settled() {
	s.pending--
	if s.pending == 0 {
		s.idle.Broadcast()
	}
}

// Settle waits until no timer of the saver's is armed and every callback
// that fired has done its work (its save and onError), so that the saver
// does nothing more until the next Trigger. Tests call it, after Flush and
// with nothing triggering a save, to read a settled state.
//
// It is the completion of the callbacks' work, not the exit of their
// goroutines: a callback signals it last, as it unlocks, and its
// goroutine can be descheduled right there, still on its stack, after
// Settle has returned.
func (s *Saver) Settle() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for s.pending > 0 {
		s.idle.Wait()
	}
}

// run saves if dirty.
func (s *Saver) run() error { return s.runPending(0) }

// runPending serializes both timer and foreground saves. Generation zero
// is a Flush; a stopped timer must never consume a newer timer's change.
func (s *Saver) runPending(generation uint64) error {
	s.saving.Lock()
	defer s.saving.Unlock()
	s.mu.Lock()
	if generation != 0 && (s.closed || s.timer == nil || generation != s.generation) {
		s.mu.Unlock()
		return nil
	}
	s.stopTimer()
	dirty := s.dirty
	s.dirty = false
	if dirty {
		s.last = s.now()
	}
	s.mu.Unlock()
	if !dirty {
		return nil
	}
	if err := s.save(); err != nil {
		s.mu.Lock()
		s.dirty = true // retry on the next trigger or flush
		s.mu.Unlock()
		return err
	}
	return nil
}

// Flush saves now if anything changed since the last save.
func (s *Saver) Flush() error {
	s.mu.Lock()
	s.stopTimer()
	s.mu.Unlock()
	return s.run()
}

// Close flushes and stops further saves.
func (s *Saver) Close() error {
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	return s.Flush()
}

// IsNotExist reports whether err means the file doesn't exist yet.
func IsNotExist(err error) bool { return errors.Is(err, fs.ErrNotExist) }

// Replace implements Replacer.
func (m *Memory) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if last != nil {
		if err := last(); err != nil {
			return nil, err
		}
	}
	now, ok := m.files[name]
	if ok != present || ok && !bytes.Equal(now, want) {
		return nil, ErrChanged
	}
	if m.files == nil {
		m.files = map[string][]byte{}
	}
	if ok {
		m.files[name+PrevSuffix] = now
	}
	m.files[name] = append([]byte(nil), data...)
	return nil, nil
}
