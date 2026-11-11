// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package storage

import (
	"os"
	"path/filepath"
	"testing"
)

// A staged write changes nothing until Commit, and nothing at all if
// discarded; it leaves no temporary file either way.
func TestStagedWrite(t *testing.T) {
	dir := t.TempDir()
	d := Dir(dir)
	if err := d.Write("f", []byte("old")); err != nil {
		t.Fatal(err)
	}
	s, err := d.Stage("f", []byte("new"))
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := d.Read("f"); string(b) != "old" {
		t.Fatalf("staged: %q", b)
	}
	s.Discard()
	if b, _ := d.Read("f"); string(b) != "old" {
		t.Fatalf("discarded: %q", b)
	}
	s, _ = d.Stage("f", []byte("new"))
	if err := s.Commit(nil); err != nil {
		t.Fatal(err)
	}
	s.Discard()
	if b, _ := d.Read("f"); string(b) != "new" {
		t.Fatalf("committed: %q", b)
	}
	s, _ = d.Stage("f", []byte("refused"))
	if err := s.Commit(func() error { return os.ErrDeadlineExceeded }); err != os.ErrDeadlineExceeded {
		t.Fatalf("a refused commit: %v", err)
	}
	s.Discard()
	if b, _ := d.Read("f"); string(b) != "new" {
		t.Fatalf("refused: %q", b)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, ".f.tmp-*")); len(left) != 0 {
		t.Fatalf("left behind: %v", left)
	}
	if _, err := os.Stat(filepath.Join(dir, "f")); err != nil {
		t.Fatal(err)
	}
}
