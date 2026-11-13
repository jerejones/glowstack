// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package journal

// ring holds the history, oldest first, in a circular buffer: a full
// history records a change by writing over its oldest entry, not by moving
// every other one along. Entry i (0 the oldest) is at buf[(head+i) %
// len(buf)]. The buffer grows by doubling up to the bound, then wraps.
type ring struct {
	buf  []Entry
	head int // where the oldest entry is
	n    int // how many entries there are
}

// len is how many entries there are.
func (r *ring) len() int { return r.n }

// at is entry i, 0 the oldest.
func (r *ring) at(i int) *Entry { return &r.buf[(r.head+i)%len(r.buf)] }

// push adds e as the newest, writing over the oldest when there are
// already bound entries.
func (r *ring) push(e Entry, bound int) {
	if r.n >= bound {
		r.dropFront(r.n - bound + 1)
	}
	if r.n == len(r.buf) {
		r.grow(min(max(2*len(r.buf), 16), bound))
	}
	r.buf[(r.head+r.n)%len(r.buf)] = e
	r.n++
}

// grow makes room for size entries, the oldest first.
func (r *ring) grow(size int) {
	buf := make([]Entry, size)
	r.copyTo(buf)
	r.buf, r.head = buf, 0
}

// dropFront drops the k oldest entries.
func (r *ring) dropFront(k int) {
	for i := range k {
		*r.at(i) = Entry{} // let go of what it holds
	}
	if r.n -= k; r.n == 0 {
		r.head = 0
		return
	}
	r.head = (r.head + k) % len(r.buf)
}

// remove drops entry i, moving the newer ones back by one.
func (r *ring) remove(i int) {
	for j := i; j < r.n-1; j++ {
		*r.at(j) = *r.at(j + 1)
	}
	*r.at(r.n - 1) = Entry{}
	r.n--
}

// copyTo copies the entries, oldest first, into dst, which has room.
func (r *ring) copyTo(dst []Entry) {
	if r.n == 0 {
		return
	}
	first := min(r.n, len(r.buf)-r.head)
	copy(dst, r.buf[r.head:r.head+first])
	copy(dst[first:], r.buf[:r.n-first])
}

// from is a copy of the entries from i on, oldest first.
func (r *ring) from(i int) []Entry {
	out := make([]Entry, r.n-i)
	for j := range out {
		out[j] = *r.at(i + j)
	}
	return out
}

// set replaces the entries with es, oldest first.
func (r *ring) set(es []Entry) {
	r.buf = append([]Entry(nil), es...)
	r.head, r.n = 0, len(es)
}
