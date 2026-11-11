// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package storage

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// A write in two steps, for a change that must be made at a moment it
// chooses (the new UI's commands, which are refused once their deadline
// has passed): Stage does all the slow work and everything that can fail
// before the file changes (a temporary file written, synced and closed),
// and Commit then puts it in place with one rename. Until Commit the file
// is as it was; Discard throws the staged content away.

// Staged is a write staged and not yet made.
type Staged interface {
	// Commit puts the staged content in place. An error that wraps
	// ErrNotDurable means it is in place, but may not survive a power cut
	// (the folder could not be synced); any other error means the file is
	// as it was.
	Commit() error
	// Discard drops the staged content; the file is as it was. It is safe
	// after Commit, and then does nothing.
	Discard()
}

// ErrNotDurable is a commit that is in place but not known to be on disk.
var ErrNotDurable = errors.New("written, but the folder could not be synced")

// Stager is a Store that can stage a write.
type Stager interface {
	Stage(name string, data []byte) (Staged, error)
}

// Stage stages a write of name in st: in two steps when st can, otherwise
// as one Write at Commit.
func Stage(st Store, name string, data []byte) (Staged, error) {
	if s, ok := st.(Stager); ok {
		return s.Stage(name, data)
	}
	return &deferred{st: st, name: name, data: append([]byte(nil), data...)}, nil
}

// deferred is a Store's write made whole at Commit.
type deferred struct {
	st   Store
	name string
	data []byte
	done bool
}

func (d *deferred) Commit() error {
	if d.done {
		return nil
	}
	d.done = true
	return d.st.Write(d.name, d.data)
}

func (d *deferred) Discard() { d.done = true }

// Stage implements Stager: a temporary file beside the file, written,
// synced and closed.
func (d Dir) Stage(name string, data []byte) (Staged, error) {
	if err := os.MkdirAll(string(d), 0o755); err != nil {
		return nil, err
	}
	path := filepath.Join(string(d), name)
	dir, base := filepath.Split(path)
	f, err := os.CreateTemp(dir, "."+base+".tmp-*")
	if err != nil {
		return nil, err
	}
	tmp := f.Name()
	fail := func(err error) (Staged, error) {
		f.Close()
		os.Remove(tmp)
		return nil, err
	}
	if _, err := f.Write(data); err != nil {
		return fail(err)
	}
	if err := f.Chmod(0o644); err != nil {
		return fail(err)
	}
	if err := f.Sync(); err != nil {
		return fail(err)
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return nil, err
	}
	return &dirStaged{tmp: tmp, path: path, dir: dir}, nil
}

type dirStaged struct {
	tmp, path, dir string
	done           bool
}

func (s *dirStaged) Commit() error {
	if s.done {
		return nil
	}
	s.done = true
	if err := os.Rename(s.tmp, s.path); err != nil {
		os.Remove(s.tmp)
		return err
	}
	d, err := os.Open(s.dir)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrNotDurable, err)
	}
	defer d.Close()
	if err := d.Sync(); err != nil {
		return fmt.Errorf("%w: %v", ErrNotDurable, err)
	}
	return nil
}

func (s *dirStaged) Discard() {
	if !s.done {
		s.done = true
		os.Remove(s.tmp)
	}
}

// Stage implements Stager.
func (m *Memory) Stage(name string, data []byte) (Staged, error) {
	return &deferred{st: m, name: name, data: append([]byte(nil), data...)}, nil
}

