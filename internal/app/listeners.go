// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"slices"
	"sync/atomic"
)

// listeners is a copy-on-write list of callbacks: adding one replaces the
// list, and the frame loop reads it without a lock.
type listeners[T any] struct{ p atomic.Pointer[[]T] }

func (l *listeners[T]) add(fn T) {
	for {
		old := l.p.Load()
		var next []T
		if old != nil {
			next = slices.Clip(*old)
		}
		next = append(next, fn)
		if l.p.CompareAndSwap(old, &next) {
			return
		}
	}
}

// all is the list as it is now; the caller must not change it.
func (l *listeners[T]) all() []T {
	if p := l.p.Load(); p != nil {
		return *p
	}
	return nil
}

// take empties the list and returns what it held.
func (l *listeners[T]) take() []T {
	if p := l.p.Swap(nil); p != nil {
		return *p
	}
	return nil
}
