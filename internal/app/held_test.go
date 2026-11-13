// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package app

import (
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

// What a drag leaves held, read three ways, none of them a reading of
// the process's heap as a whole: its total moves with the runtime's own
// caches (an OS thread's m, a goroutine's g, sudogs, a P's timer heap),
// which grow to a high-water mark when the scheduler, the savers' real
// timers or a slow fsync call for one, and are never freed. Those moved a
// settled reading by up to 13 kB and 21 objects in a five-second span
// that held nothing more, at the level of what the old byte check
// allowed.
//
//   - reached: a structural estimate of what the App reaches through
//     its fields (reachOf);
//   - ownGoroutines: the goroutines running Glowstack's code, or started
//     by it, timers' callbacks included;
//   - ownHeap: the live objects Glowstack's code allocated, by the
//     allocation sites the memory profile records.

// reached is what a value reaches: the bytes of every pointed-to value,
// slice array (to its capacity), map entry and string, and the number of
// slice and map entries in use (lengths). Function values are not
// followed (their captured variables have no type to read them by), nor
// channels' contents: what only a closure or the runtime holds is
// ownHeap's to see.
type reached struct {
	bytes, entries int
}

// reachOf walks v, following every pointer, interface, slice (its whole
// array, beyond the length too: what is kept there is held), map (keys
// and values) and struct field, each pointer and array once. An array
// that slices of different lengths share (a frame's active looks, and
// what the frame observed) counts its longest, whichever the walk meets
// first: maps are walked in no fixed order.
//
// It is an estimate of structure, not an exact size of the heap: it skips
// closures' state and channels' contents and package variables, counts a
// string's length each time it is reached (shared storage is not
// deduplicated), counts a map by its entries rather than its buckets, and
// counts slices into one array from different starting pointers as
// different arrays. What it measures is the same from reading to
// reading, which is what a difference needs.
func reachOf(v any) reached {
	var r reached
	type arrayKey struct{ p, n uintptr }
	seen := map[arrayKey]bool{}
	lens := map[arrayKey]int{}
	var walk func(v reflect.Value)
	walk = func(v reflect.Value) {
		switch v.Kind() {
		case reflect.Pointer:
			if v.IsNil() {
				return
			}
			k := arrayKey{v.Pointer(), v.Type().Elem().Size()}
			if seen[k] {
				return
			}
			seen[k] = true
			r.bytes += int(k.n)
			walk(v.Elem())
		case reflect.Interface:
			if v.IsNil() {
				return
			}
			e := v.Elem()
			switch e.Kind() {
			case reflect.Pointer, reflect.Map, reflect.Slice, reflect.Func, reflect.Chan:
			default:
				r.bytes += int(e.Type().Size()) // boxed
			}
			walk(e)
		case reflect.Struct:
			for i := range v.NumField() {
				walk(v.Field(i))
			}
		case reflect.Array:
			for i := range v.Len() {
				walk(v.Index(i))
			}
		case reflect.Slice:
			if v.IsNil() || v.Cap() == 0 {
				return
			}
			k := arrayKey{v.Pointer(), uintptr(v.Cap())}
			lens[k] = max(lens[k], v.Len())
			if seen[k] {
				return
			}
			seen[k] = true
			r.bytes += v.Cap() * int(v.Type().Elem().Size())
			full := v.Slice3(0, v.Cap(), v.Cap())
			for i := range full.Len() {
				walk(full.Index(i))
			}
		case reflect.Map:
			if v.IsNil() {
				return
			}
			k := arrayKey{v.Pointer(), 0}
			if seen[k] {
				return
			}
			seen[k] = true
			r.bytes += v.Len() * int(v.Type().Key().Size()+v.Type().Elem().Size())
			r.entries += v.Len()
			for it := v.MapRange(); it.Next(); {
				walk(it.Key())
				walk(it.Value())
			}
		case reflect.String:
			r.bytes += v.Len()
		}
	}
	walk(reflect.ValueOf(v))
	for _, n := range lens {
		r.entries += n
	}
	return r
}

// own is Glowstack's code: a frame of it in a stack.
const own = "github.com/jerejones/glowstack/"

// saverCallback is the function of a saver's timer callback (Saver.Trigger
// starts it), and the prefix of its deferred function's.
const saverCallback = own + "internal/storage.(*Saver).Trigger.func1"

// tailWait is how long ownGoroutines waits for a settled saver's callback
// to leave its goroutine: a failure deadline, far beyond any descheduling.
const tailWait = 10 * time.Second

// ownGoroutines is how many goroutines are running Glowstack's code, or
// were started by it, however they were started: a go statement, or a
// timer's callback (created by time.goFunc). The savers' callbacks are
// counted too, so heldBy settles them first; the test's own goroutine
// and the paused parallel tests are the same in every reading.
//
// Settle is the completion of a callback's work, not its goroutine's
// exit: the callback can be descheduled just after its last unlock,
// still on its stack. So, with the savers settled and nothing triggering
// them, ownGoroutines takes snapshots of every stack until none is in a
// saver's callback, and counts from that same snapshot. A callback still
// there after tailWait fails the test, its stack named.
func ownGoroutines(t *testing.T) int {
	t.Helper()
	deadline := time.Now().Add(tailWait)
	for {
		gs := stacks()
		var tail string
		n := 0
		for _, g := range gs {
			mine := false
			for line := range strings.SplitSeq(g, "\n") {
				// A function's line; its file's is indented.
				if strings.HasPrefix(line, saverCallback) {
					tail = g
				}
				if strings.HasPrefix(line, own) || strings.HasPrefix(line, "created by "+own) {
					mine = true
				}
			}
			if mine {
				n++
			}
		}
		if tail == "" {
			return n
		}
		if time.Now().After(deadline) {
			t.Fatalf("a saver's callback is still on its goroutine %v after the savers settled:\n%s", tailWait, tail)
		}
		runtime.Gosched()
	}
}

// stacks is every goroutine's stack, one string each.
func stacks() []string {
	buf := make([]byte, 1<<20)
	for {
		n := runtime.Stack(buf, true)
		if n < len(buf) {
			return strings.Split(string(buf[:n]), "\n\n")
		}
		buf = make([]byte, 2*len(buf))
	}
}

// ownHeap is the live objects, and their bytes, that Glowstack's code
// allocated, as the memory profile has them as of the last collection:
// those whose allocation stack has a frame of Glowstack's. Left out are
// the runtime's own caches that a call from Glowstack can grow and that
// are never freed (a sudog for a wait on a lock, a P's heap of timers),
// and the testing package's (a log line's buffer).
//
// The profile is cumulative: setting runtime.MemProfileRate to 1 records
// every allocation from then on, but what was made before was sampled at
// the old rate and stays in it, a few of its allocations recorded and
// most not, and so with their frees. So a reading counts the free of
// every object made under rate 1, but of an object made before only if
// its allocation happened to be sampled: what a span replaces must be
// made again under rate 1 before the first reading, the history's
// entries included (TestLongDragHoldsItsMemory keeps a short history for
// that), or most of its frees go unseen.
func ownHeap() (objects, bytes int64) {
	var p []runtime.MemProfileRecord
	n, _ := runtime.MemProfile(nil, true)
	for {
		p = make([]runtime.MemProfileRecord, n+64)
		var ok bool
		if n, ok = runtime.MemProfile(p, true); ok {
			p = p[:n]
			break
		}
	}
	names := map[uintptr]string{}
	name := func(pc uintptr) string {
		s, ok := names[pc]
		if !ok {
			if f := runtime.FuncForPC(pc - 1); f != nil {
				s = f.Name()
			}
			names[pc] = s
		}
		return s
	}
	for _, r := range p {
		mine := false
		for _, pc := range r.Stack() {
			s := name(pc)
			if s == "runtime.acquireSudog" || s == "runtime.(*timers).addHeap" || strings.HasPrefix(s, "testing.(*common)") {
				mine = false
				break
			}
			if strings.HasPrefix(s, own) {
				mine = true
			}
		}
		if mine {
			objects += r.InUseObjects()
			bytes += r.InUseBytes()
		}
	}
	return objects, bytes
}

// dragHeld is what an App holds, read with nothing in flight.
type dragHeld struct {
	reached
	goroutines    int
	objects, heap int64
}

// heldBy reads what a holds once its saves are done: the stack's, the
// history's and the dimmers' savers run on timers of their own, and one
// caught in the middle holds its file's encoding, so they are flushed
// first, which waits for a save under way, and then settled, which waits
// for a callback that fired before the flush to finish its work (and
// ownGoroutines for its goroutine to go). Then two collections, so the
// profile is of what is live (sync.Pool's second-chance cache empty
// too).
func heldBy(t *testing.T, a *App) dragHeld {
	t.Helper()
	for _, flush := range []func() error{a.saver.Flush, a.Journal.Flush, a.levels.saver.Flush, a.levels.setterSaver.Flush} {
		if err := flush(); err != nil {
			t.Fatal(err)
		}
	}
	for _, settle := range []func(){a.saver.Settle, a.Journal.Settle, a.levels.saver.Settle, a.levels.setterSaver.Settle} {
		settle()
	}
	h := dragHeld{reached: reachOf(a), goroutines: ownGoroutines(t)}
	runtime.GC()
	runtime.GC()
	h.objects, h.heap = ownHeap()
	return h
}
