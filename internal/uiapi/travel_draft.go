// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"fmt"
	"slices"

	"github.com/jerejones/glowstack/internal/config"
)

// A moved path on the Travel paths page (slice W6b; decision W6b.1 in
// docs/architecture.md). Dragging a path's handle there changes that
// screen only until Save or Discard: the path is this screen's draft,
// kept on the server with the screen's other private work (its mine
// topic), the way a show's changes are (decision 32).
//
//   - The first change makes it. travel.draft {travel, def} sets the
//     screen's draft of that travel whole, through the screen's one
//     sender; if the screen has none, the change makes it, with the
//     saved version it moved (Base). Nothing opens or closes a draft
//     (decision 28): looking at a path sends nothing.
//   - Nothing ends a draft by itself. It ends by travel.discard, by a
//     save that names it (travel.save, .delete or .restore with ends),
//     by the session's end, or by a restart.
//   - Ordered by seq (decision 28's marks): a discard and an ending save
//     record their seq as the travel's mark ("pathmark/<id>"), also when
//     there is no draft, and a change pressed before the mark makes
//     nothing; a change below the travel's last accepted change
//     ("path/<id>") is skipped too, so the newest press wins.
//   - A draft changes no look, no file and no light. It is not on Undo.
//   - A travel deleted elsewhere keeps the screen's draft of it (review 1,
//     M4): the page says it was deleted and offers the draft's Save as a
//     new path and Discard, which end it as any save or discard does. A
//     screen has at most one draft per travel and at most maxPathDrafts in
//     all: a new one past it is refused, and none is dropped. Its drafts go
//     with the session (evicted 24 hours after it was last connected, or
//     when 64 sessions are kept) or a restart; a session that stays
//     connected keeps them.

// maxPathDrafts is how many moved paths one screen may hold (review 2,
// R2-N1): a new one past it is refused "too_many", with what to do; none
// is ever dropped to make room, since each is someone's unsaved work.
const maxPathDrafts = 32

// pathDrafts are a screen's moved paths: immutable, replaced whole.
type pathDrafts struct {
	order []string
	by    map[string]PathDraft
}

func (p *pathDrafts) get(id string) (PathDraft, bool) {
	if p == nil {
		return PathDraft{}, false
	}
	d, ok := p.by[id]
	return d, ok
}

// with is p with d in place of the travel's draft (appended if new), or
// the travel's draft removed when d is nil.
func (p *pathDrafts) with(id string, d *PathDraft) *pathDrafts {
	next := &pathDrafts{by: map[string]PathDraft{}}
	if p != nil {
		next.order = slices.Clone(p.order)
		for k, v := range p.by {
			next.by[k] = v
		}
	}
	if d == nil {
		delete(next.by, id)
		next.order = slices.DeleteFunc(next.order, func(x string) bool { return x == id })
		return next
	}
	if _, ok := next.by[id]; !ok {
		next.order = append(next.order, id)
	}
	next.by[id] = *d
	return next
}

// list is the drafts in the order they were first moved.
func (p *pathDrafts) list() []PathDraft {
	if p == nil || len(p.order) == 0 {
		return nil
	}
	out := make([]PathDraft, 0, len(p.order))
	for _, id := range p.order {
		out = append(out, p.by[id])
	}
	return out
}

func pathMark(id string) string  { return "pathmark/" + id }
func pathOrder(id string) string { return "path/" + id }

// atCommit stages fn to be made at the command's commit or not at all,
// for any command: a kept command's after its write, another's in its
// transaction (also).
func (x *run) atCommit(fn func()) {
	if !x.priv && x.h == nil {
		x.kept = append(x.kept, fn)
		return
	}
	x.also(fn)
}

// travelDraft is travel.draft.
func travelDraft(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TravelDraft)
	if c.Travel == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which travel was moved (travel)."}
	}
	t, bad := x.findTravel(c.Travel)
	if bad != nil {
		return CommandReply{}, bad
	}
	if !t.Path {
		return CommandReply{}, notAPath(t, "moved")
	}
	// Pressed before this screen saved or discarded the path, or before a newer move of it: it makes nothing.
	if x.below(pathMark(t.ID)) || !x.inOrder(pathOrder(t.ID)) {
		return CommandReply{Skipped: true, IDs: []string{t.ID}, Text: "A later move of " + t.Name + " was already shown, so that one wasn't."}, nil
	}
	st, bad := parseDef(t.ID, c.Def)
	if bad != nil {
		return CommandReply{}, bad
	}
	if savedKind(st) != t.Kind {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Moving a path keeps how it travels; " + t.Name + " travels as " + t.Kind + "."}
	}
	if _, err := x.u.app.SolveTravel(st); err != nil {
		return CommandReply{}, &ErrorDetail{Code: "doesnt_fit", Text: "That doesn't fit the house, so the path stays where it was: " + err.Error() + "."}
	}
	s := x.s
	cur := s.paths.Load()
	d := PathDraft{Travel: t.ID, Name: t.Name, Def: st.Fields, Base: c.Version, Seq: x.seq}
	if was, ok := cur.get(t.ID); ok {
		d.Base = was.Base // the version it moved from, kept until it is saved or thrown away
	} else if len(cur.list()) >= maxPathDrafts {
		return CommandReply{}, &ErrorDetail{Code: "too_many", Text: fmt.Sprintf("This screen already has %d paths moved and not saved, so that move wasn't kept.", maxPathDrafts),
			Fix: "Save or discard one of them (Travel paths lists them, deleted ones too), then move it again."}
	} else if c.Version != t.Version {
		// The first move names what this screen showed: made from another version, it would stamp one it never saw.
		if c.Version == "" {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A path's first move must say which version of it the screen showed (version)."}
		}
		return CommandReply{}, &ErrorDetail{Code: "changed", Text: t.Name + " was saved on another screen since this screen showed it, so that move wasn't kept.",
			Fix: "Look at it as it is now, and move it again."}
	}
	next := cur.with(t.ID, &d)
	x.atCommit(func() { s.paths.Store(next) })
	return CommandReply{IDs: []string{t.ID}, Text: x.by.Name() + " moved " + t.Name + " on this screen only"}, nil
}

// travelDiscard is travel.discard: an end. It records the travel's mark
// also when there is nothing to throw away.
func travelDiscard(x *run, a any) (CommandReply, *ErrorDetail) {
	x.noUndo = true
	c := a.(*TravelDiscard)
	if c.Travel == "" {
		return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "Say which travel's move to throw away (travel)."}
	}
	x.mark(pathMark(c.Travel))
	s := x.s
	cur := s.paths.Load()
	if _, ok := cur.get(c.Travel); !ok {
		return CommandReply{Skipped: true, IDs: []string{c.Travel}, Text: "There was no move to throw away."}, nil
	}
	next := cur.with(c.Travel, nil)
	x.atCommit(func() { s.paths.Store(next) })
	return CommandReply{IDs: []string{c.Travel}, Text: "Threw away the move of " + travelName(x.u.app.Current().Config, c.Travel)}, nil
}

// endDraft ends this screen's draft of travel id with the command that
// names it (ends), at its commit: its seq becomes the travel's mark, and
// the draft goes. Nothing for a command with no session.
func (x *run) endDraft(id string) {
	if id == "" || x.s == nil {
		return
	}
	x.mark(pathMark(id))
	s := x.s
	if _, ok := s.paths.Load().get(id); !ok {
		return
	}
	x.atCommit(func() {
		// Read again at the commit: this session's commands are one at a time (its lock), so nothing came between.
		s.paths.Store(s.paths.Load().with(id, nil))
	})
}

// pathsTopic is the mine topic's moved paths.
func pathsTopic(s *session) []PathDraft {
	return s.paths.Load().list()
}

// savedKind is how a saved travel's definition travels.
func savedKind(st config.SavedTravel) string {
	if st.Mapping != nil {
		return st.Mapping.Kind
	}
	return config.KindFlow
}
