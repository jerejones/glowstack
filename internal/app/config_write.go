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
	"github.com/jerejones/glowstack/internal/storage"
)

// WriteDataConfig writes a machine-maintained config file in the data
// folder and reloads it. The write, reload and any rollback are serialized
// with preset saves and other reloads, so no reload can publish a
// provisional file. The hand-edited config folder is never changed.
func (a *App) WriteDataConfig(name string, data []byte) (*ReloadResult, error) {
	h, unlock := a.LockData()
	defer unlock()
	old, err := h.Read(name)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return h.writeConfig(journal.Reload, name, data, old)
}

// writeConfig writes a data folder file and reloads, with the data gate
// held. by is who the reload's changes to the stack (looks dropped or
// kept) are recorded as. An empty schema document restores the absence of
// measurements/presets when no previous file existed.
func (h Held) writeConfig(by journal.By, name string, data, old []byte, preserve ...string) (*ReloadResult, error) {
	a := h.a
	if err := a.Store.Write(name, data); err != nil {
		// A write that failed but is in place is reloaded, so nothing
		// later finds it unannounced (storage.Landed).
		if !storage.Landed(a.Store, name, data, err) {
			return nil, err
		}
		h.Later(func() { a.Log.Warn("wrote "+name+", but the write reported an error", "err", err) })
	}
	res, err := h.reload(by, preserve)
	if err == nil {
		return res, nil
	}
	if old == nil {
		old = []byte("schema: 1\n")
	}
	if werr := a.Store.Write(name, old); werr != nil {
		h.Later(func() { a.Log.Error("restoring "+name, "err", werr) })
		return nil, fmt.Errorf("reload failed: %v; restoring %s: %w", err, name, werr)
	}
	return nil, err
}

// KeepAnchors replaces anchors.yaml, calibration's file, which the config
// itself reads, as a kept file (decision 25), with the data gate held: the
// config is first loaded and solved with data in its place (prepareReload
// with it over the folder's), so a file that would not load is never
// written; then Keep replaces it, refused when the file on disk is not read
// (the bytes the published config was read from; nil: there was no file),
// so a hand edit no reload has read is never written over (decision 16),
// and last (the command's deadline) is asked just before the rename; then
// the prepared config is published (swap tells the places' watch), so the
// reload is wholly after the write and nothing else comes between. by is
// who the reload's changes to the stacks are recorded as. after is what
// could not be done once the file was in place (keeping the previous
// generation, syncing the folder).
func (h Held) KeepAnchors(by journal.By, read, data []byte, last func() error) (res *ReloadResult, after, err error) {
	p, err := h.a.prepareReload(map[string][]byte{config.AnchorsFileName: data})
	if err != nil {
		return nil, nil, err
	}
	after, err = h.Keep(config.AnchorsFileName, read, data, last, func() {}, nil)
	if err != nil {
		return nil, nil, err
	}
	return p.publish(h, by, nil), after, nil
}
