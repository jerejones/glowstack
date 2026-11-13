// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"errors"
	"sync"
	"testing"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/storage"
)

// reloadWaiting starts a reload of the config on another goroutine and
// returns once that reload is waiting for the data gate (app.OnContended
// says "library" as it waits), which a command running now holds: the
// reload then comes wholly after the command (the build's decision 25).
// wait joins it.
func reloadWaiting(t *testing.T, r *rig) (wait func()) {
	waiting := make(chan struct{})
	var once sync.Once
	r.a.OnContended(func(lock string) {
		if lock == "library" {
			once.Do(func() { close(waiting) })
		}
	})
	done := make(chan error, 1)
	go func() {
		_, err := r.a.Reload()
		done <- err
	}()
	<-waiting
	r.a.OnContended(nil)
	return func() {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
}

// replaceIn is st's Replace, for a test store that wraps one.
func replaceIn(st storage.Store, name string, data, want []byte, present bool, last func() error) (after, err error) {
	r, ok := st.(storage.Replacer)
	if !ok {
		return nil, errors.New("the wrapped store can't replace a file")
	}
	return r.Replace(name, data, want, present, last)
}

// Replace is the saved file's write as a kept file is written (app.Held
// Keep): its faults where its staged write had them, "late" as it starts,
// "before" with nothing written, "after" once it is in place (reported
// with the file replaced, as a folder that can't be synced is).
func (f *faultStore) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	if name != config.SavedPresetsFileName {
		return replaceIn(f.Store, name, data, want, present, last)
	}
	late, failAfter, before := f.take()
	if late != nil {
		late()
	}
	if before {
		return nil, errInjected
	}
	after, err = replaceIn(f.Store, name, data, want, present, last)
	if err == nil && failAfter {
		after = errInjected
	}
	return after, err
}

// Replace records a kept file's write as a staged write and its commit
// ("s:<file>", then "c:<file>" just before the deadline and the
// comparison), with the same hooks.
func (s *opStore) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	s.mu.Lock()
	s.ops = append(s.ops, "s:"+name)
	fire, fail := s.onStage[name], s.failStage[name]
	delete(s.onStage, name)
	delete(s.failStage, name)
	s.mu.Unlock()
	if fire != nil {
		fire()
	}
	if fail {
		return nil, errInjected
	}
	commit := func() error {
		s.mu.Lock()
		s.ops = append(s.ops, "c:"+name)
		fire := s.onCommit[name]
		delete(s.onCommit, name)
		s.mu.Unlock()
		if fire != nil {
			fire()
		}
		if last != nil {
			return last()
		}
		return nil
	}
	return replaceIn(s.Store, name, data, want, present, commit)
}

// Replace is the wrapped store's; its comparison reads the file, so it
// counts as a read of it (arm).
func (d *delayedReads) Replace(name string, data, want []byte, present bool, last func() error) (after, err error) {
	d.mu.Lock()
	var late func()
	if d.armed && name == d.file {
		if d.n--; d.n == 0 {
			d.armed, late = false, d.late
		}
	}
	d.mu.Unlock()
	if late != nil {
		late()
	}
	return replaceIn(d.Store, name, data, want, present, last)
}
