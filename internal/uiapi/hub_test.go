// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"

	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/stack"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
	"github.com/jerejones/glowstack/internal/uiapi/power"
)

// A change is published with its effect, even when the hub updates between
// the history recording it and the other listeners hearing of it: the
// order the app's listeners run in for one stack change.
func TestChangeIsPublishedWithItsEffect(t *testing.T) {
	t.Parallel()
	content := map[string]string{}
	for _, tp := range knownTopics {
		content[tp] = "0"
	}
	h := hub.New[*session](func(tp string) any { return content[tp] }, func() uint64 { return 0 }, func(b journal.By) Source { return Source{Kind: string(b.Kind), Label: b.Name()} }, power.RereadEvery)
	h.ScheduleWatchers.Store(1) // the screen below watches every topic, the schedule among them
	for _, c := range []struct {
		what  journal.What
		topic string
	}{
		{journal.PutOn, topicHouse}, {journal.Expire, topicHouse}, {journal.Reinstate, topicHouse},
		{journal.Dimmer, topicDimmers}, {journal.SaveLook, topicLooks}, {journal.UnpinLook, topicLooks},
		{journal.Travel, topicServer},
		{journal.Calibrate, topicCalibration}, {journal.Timed, topicSchedule}, {journal.SaveShow, topicLooks}, {journal.DeleteShow, topicLooks},
	} {
		st := hub.Sent[*session]{Topics: map[string]uint64{}}
		h.Message(&st, knownTopics, 1, &hub.FirstInfo{Session: "x", Screen: "s1", Seq: 0})
		content[c.topic] += "+" // the change is made
		h.Record(journal.Entry{Seq: 1, What: c.what, By: journal.API, Text: string(c.what)})
		h.Update() // before the topic's own listener has marked it
		var m struct {
			Topics  map[string]json.RawMessage
			Changes []Change
		}
		if err := json.Unmarshal(h.Message(&st, knownTopics, 1, nil), &m); err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(m.Topics)
		if len(m.Changes) != 1 || m.Topics[c.topic] == nil {
			t.Errorf("%s: a message with %d changes and topics %s, want the change with %s", c.what, len(m.Changes), raw, c.topic)
		}
		h.Mark(c.topic) // the listener, late: nothing more to send
		h.Update()
		if more := h.Message(&st, knownTopics, 1, nil); more != nil {
			t.Errorf("%s: sent again: %s", c.what, more)
		}
	}
}

// The socket's order contract (F3b.2; decision 34), held in every order a
// real stack write and the hub can meet in (K2d review 3, M2): a change is
// listed no earlier than the message whose topics first hold its effect (in
// it or an earlier one), a write's touch no later than that message, and
// each arrives: nothing waits for one message holding both, which the
// contract does not promise. The schedules: the write's touch (taken at its
// marking point, in its commit) wakes the hub before its history entry is
// recorded, or after; the house already marked by something else, or not;
// and the write committed while a build is reading the house, before its
// read or after it.
func TestAChangeAndItsEffectInEveryOrder(t *testing.T) {
	type msg struct {
		Topics  map[string]json.RawMessage
		Touched []Touch
		Changes []Change
		Gap     bool
	}
	for _, c := range []struct {
		name        string
		entryFirst  bool   // the history entry is recorded (notify) before the hub's first update
		premarked   bool   // the house is marked by something else before that update
		duringBuild string // the write commits while the house is read: "before" its read, "after" it
	}{
		{name: "the touch wakes the hub before its entry"},
		{name: "the entry before the hub wakes", entryFirst: true},
		{name: "the house already marked, the touch before its entry", premarked: true},
		{name: "the house already marked, the entry first", premarked: true, entryFirst: true},
		{name: "the write lands as the house is built, before its read", duringBuild: "before"},
		{name: "the write lands as the house is built, after its read", duringBuild: "after"},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := stack.New(clock.NewManual(time.Unix(0, 0)), stack.Fades{})
			var during func()
			h := hub.New[*session](func(tp string) any {
				if tp != topicHouse {
					return "same"
				}
				if c.duringBuild == "before" && during != nil {
					f := during
					during = nil
					f()
				}
				v := s.List()
				if c.duringBuild == "after" && during != nil {
					f := during
					during = nil
					f()
				}
				return v
			}, func() uint64 { return 0 }, func(b journal.By) Source { return Source{Kind: string(b.Kind)} }, power.RereadEvery)
			// The app's wiring: the marking point takes the touch, with the stack's lock held; after the commit the
			// history records the change (marking its topic) before the house's own listener marks it.
			s.Watch = func(stack.Event) { h.Touch(Touch{By: Source{Kind: "api"}, Things: []string{"look:L/*"}}) }
			s.OnEvent(func(ev stack.Event) {
				h.Record(journal.Entry{Seq: 1, What: ev.What, By: ev.By})
				h.Mark(topicHouse)
			})
			st := hub.Sent[*session]{Topics: map[string]uint64{}}
			h.Message(&st, knownTopics, 1, &hub.FirstInfo{Session: "s", Screen: "s", Seq: 0})

			// What the screen holds, message by message, and the contract checked as each arrives.
			var house json.RawMessage
			var changes, touches int
			holds := func() bool { return bytes.Contains(house, []byte(`"id":"L"`)) }
			read := func() {
				t.Helper()
				raw := h.Message(&st, knownTopics, 1, nil)
				if raw == nil {
					return
				}
				var m msg
				if err := json.Unmarshal(raw, &m); err != nil {
					t.Fatal(err)
				}
				t.Logf("%s", raw)
				had := holds()
				if v, ok := m.Topics[topicHouse]; ok {
					house = v
				}
				if !had && holds() && touches == 0 && len(m.Touched) == 0 {
					t.Errorf("the house holds the write in a message that lists no touch, none before it: %s", raw)
				}
				touches += len(m.Touched)
				if len(m.Changes) > 0 && !holds() {
					t.Errorf("a change listed before its effect: %s", raw)
				}
				changes += len(m.Changes)
			}

			var notify func()
			write := func() {
				tx := s.Begin()
				if _, err := tx.Push(journal.API, stack.Layer{ID: "L", Target: "porch", Effect: "solid"}); err != nil {
					t.Fatal(err)
				}
				var err error
				if notify, err = tx.Commit(nil); err != nil {
					t.Fatal(err)
				}
			}
			if c.duringBuild != "" {
				during = write
				h.Mark(topicHouse) // a build of the house, already under way when the write commits
			} else {
				write()
			}
			if c.entryFirst {
				notify()
				notify = nil
			}
			if c.premarked {
				h.Mark(topicHouse)
			}
			h.Update()
			read()
			if notify != nil {
				notify()
			}
			h.Update()
			read()
			h.Update() // nothing is left to send; a third pass changes nothing the contract counts
			read()
			if !holds() || changes != 1 || touches == 0 {
				t.Errorf("after the write and its listeners: the house holds it %v, %d changes, %d touches; want true, 1, at least 1", holds(), changes, touches)
			}
		})
	}
}
