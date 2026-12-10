// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package storage writes Glowstack's own files (state.json, library.yaml,
// anchors.yaml) safely: every write goes to a temporary file in the
// same folder, is synced, then renamed over the old file, so a crash or
// power cut never leaves a partial file. Saver debounces frequent changes.
package storage

import (
	"github.com/jerejones/glowstack/internal/clock"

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

// syncDir fsyncs dir so a prior rename into it is durable.
func syncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return fmt.Errorf("open directory for sync: %w", err)
	}
	defer d.Close()
	if err := d.Sync(); err != nil {
		return fmt.Errorf("sync directory: %w", err)
	}
	return nil
}

// Replacing and Renamed, when set (tests), are called by WriteFileAtomic:
// Replacing once the new file is written and synced, just before the
// rename (a test changes the file there, or holds the writer); Renamed
// just after the rename, in place of the folder's sync, whose error it
// returns.
var (
	Replacing atomic.Pointer[func(path string)]
	Renamed   atomic.Pointer[func(path string) error]
)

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
	if hook := Replacing.Load(); hook != nil {
		(*hook)(path)
	}
	if err = os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	if hook := Renamed.Load(); hook != nil {
		return (*hook)(path)
	}
	return syncDir(dir)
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
