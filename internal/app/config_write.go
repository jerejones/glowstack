// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"errors"
	"fmt"
	"io/fs"

	"github.com/jerejones/glowstack/internal/config"
	"github.com/jerejones/glowstack/internal/journal"
)

// WriteDataConfig writes a machine-maintained config file in the data
// folder (or a library section) and reloads it, putting the old one back
// if the reload fails. The write, reload and any rollback are serialized
// with preset saves and other reloads, so no reload can publish a
// provisional file. The hand-edited config folder is never changed.
func (a *App) WriteDataConfig(name string, data []byte) (*ReloadResult, error) {
	h, unlock := a.LockData()
	defer unlock()
	old, err := h.Read(name)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if err := h.Write(name, data); err != nil {
		return nil, err
	}
	res, err := h.reload(journal.Reload, nil)
	if err == nil {
		return res, nil
	}
	if old == nil {
		old = []byte("schema: 1\n")
	}
	if werr := h.Write(name, old); werr != nil {
		h.Later(func() { a.Log.Error("restoring "+name, "err", werr) })
		return nil, fmt.Errorf("reload failed: %v; restoring %s: %w", err, name, werr)
	}
	return nil, err
}

// KeepAnchors writes anchors.yaml, calibration's file, with the data gate
// held: the config is first loaded and solved with data in its place, so
// a file that would not load is never written; last (the command's
// deadline) is asked just before the write; then the prepared config is
// published. by is who the reload's changes are recorded as.
func (h Held) KeepAnchors(by journal.By, data []byte, last func() error) (*ReloadResult, error) {
	p, err := h.a.prepareReload(map[string][]byte{config.AnchorsFileName: data})
	if err != nil {
		return nil, err
	}
	if err := h.Keep(config.AnchorsFileName, data, last, nil, nil); err != nil {
		return nil, err
	}
	return p.publish(h, by, nil), nil
}
