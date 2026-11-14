// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"testing"

	"github.com/jerejones/glowstack/internal/journal"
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
	h := newHub(func(tp string) any { return content[tp] }, func() uint64 { return 0 }, func(b journal.By) Source { return Source{Kind: string(b.Kind), Label: b.Name()} })
	h.scheduleWatchers.Store(1) // the screen below watches every topic, the schedule among them
	for _, c := range []struct {
		what  journal.What
		topic string
	}{
		{journal.PutOn, topicHouse}, {journal.Expire, topicHouse}, {journal.Reinstate, topicHouse},
		{journal.Dimmer, topicDimmers}, {journal.SaveLook, topicLooks}, {journal.UnpinLook, topicLooks},
		{journal.Travel, topicServer},
		{journal.Calibrate, topicCalibration}, {journal.Timed, topicSchedule}, {journal.SaveShow, topicLooks}, {journal.DeleteShow, topicLooks},
	} {
		st := sent{topics: map[string]uint64{}}
		h.message(&st, knownTopics, 1, &firstInfo{"x", "s1", 0})
		content[c.topic] += "+" // the change is made
		h.record(journal.Entry{Seq: 1, What: c.what, By: journal.API, Text: string(c.what)})
		h.update() // before the topic's own listener has marked it
		var m struct {
			Topics  map[string]json.RawMessage
			Changes []Change
		}
		if err := json.Unmarshal(h.message(&st, knownTopics, 1, nil), &m); err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(m.Topics)
		if len(m.Changes) != 1 || m.Topics[c.topic] == nil {
			t.Errorf("%s: a message with %d changes and topics %s, want the change with %s", c.what, len(m.Changes), raw, c.topic)
		}
		h.mark(c.topic) // the listener, late: nothing more to send
		h.update()
		if more := h.message(&st, knownTopics, 1, nil); more != nil {
			t.Errorf("%s: sent again: %s", c.what, more)
		}
	}
}
