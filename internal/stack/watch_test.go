// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package stack

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/journal"
)

// Every way the stack is changed reaches Watch, with the lock held, once
// per event: a writer that bypasses it fails here.
func TestEveryChangeIsWatched(t *testing.T) {
	s, c := newStack()
	var seen []journal.What
	s.Watch = func(ev Event) {
		if s.mu.TryLock() {
			s.mu.Unlock()
			t.Errorf("%s was watched without the lock held", ev.What)
		}
		seen = append(seen, ev.What)
	}
	expect := func(what string, want ...journal.What) {
		t.Helper()
		if strings.Join(asStrings(seen), ",") != strings.Join(asStrings(want), ",") {
			t.Errorf("%s: watched %v, want %v", what, seen, want)
		}
		seen = nil
	}
	a, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid"})
	expect("Push", journal.PutOn)
	_, _ = s.Edit(journal.API, a.ID, func(l *Layer) { l.Params = map[string]any{"color": "#00ff00"} })
	expect("Edit", journal.Change)
	_ = s.Remove(journal.API, a.ID)
	expect("Remove", journal.TakeOff)
	_, _ = s.PutBack(journal.API, a, Place{})
	expect("PutBack", journal.PutBack)
	tx := s.Begin()
	_, _ = tx.Push(journal.API, Layer{Target: "shed", Effect: "solid"})
	_, _, _ = tx.Edit(journal.API, a.ID, func(l *Layer) { l.Params = nil })
	notify, _ := tx.Commit(nil)
	expect("Tx", journal.PutOn, journal.Change)
	notify()
	snap := s.Snapshot()
	s.Clear(journal.API)
	expect("Clear", journal.TakeOffAll)
	s.Reinstate(journal.API, snap)
	expect("Reinstate", journal.Reinstate)
	s.Prune(journal.Reload, func(*Layer) error { return errors.New("gone") })
	expect("Prune", journal.Drop)
	timed, _ := s.Push(journal.API, Layer{Target: "fence", Effect: "solid", Lifetime: Lifetime{For: 1}})
	seen = nil
	c.Advance(time.Second)
	s.Frame(c.Now(), nil)
	expect("expiry", journal.Expire)
	_ = timed
	data, _ := s.Marshal()
	s2, _ := newStack()
	s2.Watch = func(ev Event) {
		if s2.mu.TryLock() {
			s2.mu.Unlock()
			t.Errorf("%s was watched without the lock held", ev.What)
		}
		seen = append(seen, ev.What)
	}
	_, _ = s2.Restore(data)
	expect("Restore", journal.Restore)
}

// The stack's version, which every change raises, is raised only where
// Watch is called: in changed and in Tx.Commit. A new way to change the
// stack that raises it anywhere else bypasses the watch.
func TestTheVersionIsRaisedOnlyWhereChangesAreWatched(t *testing.T) {
	// Every production file of the package (K2d review 1, N2: a new file with its own write of the version would
	// bypass the marking point unseen), and any write of it (++, +=, =), whatever the receiver is named: the version
	// is raised only in changed (stack.go) and Commit (tx.go), where Watch is called.
	bump := regexp.MustCompile(`\.version\s*(\+\+|\+=|-=|=[^=])`)
	want := map[string]int{"stack.go": 1, "tx.go": 1}
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		seen[file] = true
		if n := len(bump.FindAll(b, -1)); n != want[file] {
			t.Errorf("%s writes the version in %d places, want %d (only changed, in stack.go, and Commit, in tx.go, where Watch is called)", file, n, want[file])
		}
	}
	for file := range want {
		if !seen[file] {
			t.Errorf("%s is gone: where is the version raised now?", file)
		}
	}
}

func asStrings(ws []journal.What) []string {
	out := make([]string, len(ws))
	for i, w := range ws {
		out[i] = string(w)
	}
	return out
}
