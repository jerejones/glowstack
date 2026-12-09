// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package storage

import (
	"github.com/jerejones/glowstack/internal/clock"

	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"testing"
	"time"
)

func TestDirAtomicWrite(t *testing.T) {
	d := Dir(filepath.Join(t.TempDir(), "data"))
	if _, err := d.Read("state.json"); !IsNotExist(err) {
		t.Fatalf("read missing: %v", err)
	}
	for _, body := range []string{"one", "two, longer"} {
		if err := d.Write("state.json", []byte(body)); err != nil {
			t.Fatal(err)
		}
		got, err := d.Read("state.json")
		if err != nil || string(got) != body {
			t.Fatalf("read = %q, %v", got, err)
		}
	}
	entries, _ := os.ReadDir(string(d))
	if len(entries) != 1 {
		t.Errorf("temp files left behind: %v", entries)
	}
}

func TestWriteFileAtomicFailureKeepsOld(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "f")
	if err := WriteFileAtomic(path, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Renaming over a directory fails; the old file must survive.
	if err := WriteFileAtomic(filepath.Join(dir, "missing", "f"), []byte("x"), 0o644); err == nil {
		t.Fatal("want error")
	}
	if b, _ := os.ReadFile(path); string(b) != "old" {
		t.Errorf("content = %q", b)
	}
}

// A saver saves at once, then at most once an interval: triggers in
// between are one save, when the interval has passed on its clock. Close
// saves what is pending, and nothing is saved after it.
//
// When a save is due is read off the clock's timers, not off the saves:
// a timer the clock has reached is gone from it when Advance returns,
// while its save runs in a goroutine of its own, so the absence of a save
// a moment later would prove nothing.
func TestSaverDebounces(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	saved := make(chan struct{}, 4)
	s := NewSaver(50*time.Millisecond, func() error { saved <- struct{}{}; return nil }, nil).On(clk)
	waiting := func(want int, what string) {
		t.Helper()
		if n := clk.Waiting(); n != want {
			t.Fatalf("%s: %d saves waiting, want %d", what, n, want)
		}
	}
	s.Trigger()
	<-saved // the first, at once
	for range 19 {
		s.Trigger()
	}
	waiting(1, "19 triggers within the interval")
	clk.Advance(49 * time.Millisecond)
	waiting(1, "a moment before the interval had passed")
	clk.Advance(time.Millisecond)
	waiting(0, "the interval passed")
	<-saved // the other 19, as one
	s.Trigger()
	waiting(1, "a trigger within the next interval")
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	waiting(0, "closed")
	<-saved // close saved the pending change
	s.Trigger()
	waiting(0, "a trigger after close")
	select {
	case <-saved:
		t.Fatal("saved after close")
	default:
	}
}

// Settle returns only once no timer of the saver's is armed and each one
// that fired has run its callback to the end: a save due at once, a timer
// Flush stopped, and one the clock reached.
func TestSaverSettles(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	var saves atomic.Int32
	s := NewSaver(time.Hour, func() error { saves.Add(1); return nil }, nil).On(clk)
	s.Settle() // nothing armed
	for _, step := range []struct {
		what string
		do   func()
	}{
		{"a save due at once", func() {}},
		{"a timer Flush stopped", func() {
			if err := s.Flush(); err != nil {
				t.Fatal(err)
			}
		}},
		{"a timer the clock reached", func() { clk.Advance(time.Hour) }},
	} {
		n := saves.Load()
		s.Trigger()
		step.do()
		s.Settle()
		if saves.Load() != n+1 || clk.Waiting() != 0 {
			t.Fatalf("%s: settled with %d saves of %d, %d timers armed", step.what, saves.Load(), n+1, clk.Waiting())
		}
	}
}

func TestSaverFlushNothingToDo(t *testing.T) {
	var saves atomic.Int32
	s := NewSaver(time.Hour, func() error { saves.Add(1); return nil }, nil)
	if err := s.Flush(); err != nil || saves.Load() != 0 {
		t.Errorf("flush clean: %v, %d", err, saves.Load())
	}
}

// A save that fails is reported, and the change is saved by the next
// flush.
func TestSaverRetriesAfterError(t *testing.T) {
	t.Parallel()
	clk := clock.NewManual(time.Unix(1_790_000_000, 0))
	var fail atomic.Bool
	fail.Store(true)
	errs := make(chan error, 1)
	s := NewSaver(0, func() error {
		if fail.Load() {
			return errors.New("disk full")
		}
		return nil
	}, func(err error) { errs <- err }).On(clk)
	s.Trigger()
	<-errs
	fail.Store(false)
	if err := s.Flush(); err != nil {
		t.Errorf("flush after error: %v", err)
	}
}

func TestMemory(t *testing.T) {
	var m Memory
	if _, err := m.Read("x"); !IsNotExist(err) {
		t.Errorf("err = %v", err)
	}
	m.Write("x", []byte("y"))
	if b, _ := m.Read("x"); string(b) != "y" {
		t.Errorf("b = %q", b)
	}
}

func TestWriteFileAtomicReportsDirectorySyncFailure(t *testing.T) {
	dir := t.TempDir()
	// Write and search permissions allow file creation and rename, but no
	// read permission means the directory cannot be opened for syncing.
	if err := os.Chmod(dir, 0o300); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(dir, 0o700)
	if f, err := os.Open(dir); err == nil {
		f.Close()
		t.Skip("directory permissions are not enforced for this user")
	}
	if err := WriteFileAtomic(filepath.Join(dir, "state.json"), []byte("new"), 0o644); err == nil {
		t.Fatal("reported a durable write despite being unable to sync its directory")
	}
}

func TestSaverCloseStopsTriggersBeforeFinalSave(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	var saves atomic.Int32
	s := NewSaver(time.Hour, func() error {
		if saves.Add(1) == 1 {
			close(started)
			<-release
		}
		return nil
	}, nil)
	// Defer the initial background save so Close performs it.
	s.last = time.Now()
	s.Trigger()
	done := make(chan error, 1)
	go func() { done <- s.Close() }()
	<-started
	s.Trigger() // Close is already doing its final save.
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	if got := saves.Load(); got != 1 {
		t.Fatalf("accepted a trigger during Close: %d saves, want 1", got)
	}
}

func TestSaverFlushCancelsChangesQueuedDuringSave(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	var saves atomic.Int32
	s := NewSaver(time.Hour, func() error {
		if saves.Add(1) == 1 {
			close(started)
			<-release
		}
		return nil
	}, nil)
	s.Trigger()
	<-started
	// Give Flush a timer to stop, then wait until it has stopped it and
	// is blocked behind the in-flight save.
	s.Trigger()
	done := make(chan error, 1)
	go func() { done <- s.Flush() }()
	deadline := time.Now().Add(time.Second)
	for {
		s.mu.Lock()
		stopped := s.timer == nil
		s.mu.Unlock()
		if stopped {
			break
		}
		if time.Now().After(deadline) {
			close(release)
			t.Fatal("Flush did not stop its pending timer")
		}
		runtime.Gosched()
	}
	// A later change arms another timer while Flush waits.
	s.Trigger()
	s.mu.Lock()
	pending := s.timer
	s.mu.Unlock()
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if pending != nil && pending.Stop() {
		t.Fatal("Flush left a timer armed for a change it already saved")
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestDirRejectsNonLocalNames(t *testing.T) {
	d := Dir(t.TempDir())
	for _, bad := range []string{"", ".", "..", "../escape.json", "/etc/passwd", "sub/file.json", `sub\file.json`} {
		if _, err := d.Read(bad); err == nil {
			t.Errorf("Read(%q): want error", bad)
		}
		if err := d.Write(bad, []byte("x")); err == nil {
			t.Errorf("Write(%q): want error", bad)
		}
		if _, err := d.Replace(bad, []byte("x"), nil, false, nil); err == nil {
			t.Errorf("Replace(%q): want error", bad)
		}
	}
}
