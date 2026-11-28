// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/config"
	lookdesc "github.com/jerejones/glowstack/internal/describe"
	"github.com/jerejones/glowstack/internal/names"
	uidesc "github.com/jerejones/glowstack/internal/uiapi/describe"
)

const descriptionsFile = uidesc.File

// travelWord is the travel id as a sentence names it: the name given it
// here, else its id in words; "" for none.
func travelWord(cfg *config.Config, id string) string {
	if id == "" {
		return ""
	}
	return travelName(cfg, id)
}

// lookDescribe is looks.describe: save how a look or a show is described,
// in the data folder. It changes no light and nothing on the house.
func lookDescribe(x *run, a any) (CommandReply, *ErrorDetail) {
	c := a.(*LooksDescribe)
	x.noUndo = true
	cfg := x.u.app.Current().Config
	name := ""
	if p, ok := cfg.Preset(c.Look); ok {
		name = cmp.Or(p.Name, names.Humanize(p.ID))
	} else if shows := cfg.ShowsInEffect(); slices.ContainsFunc(shows, func(s config.Show) bool { return s.ID == c.Look }) {
		i := slices.IndexFunc(shows, func(s config.Show) bool { return s.ID == c.Look })
		name = cmp.Or(shows[i].Name, names.Humanize(c.Look))
	} else {
		return CommandReply{}, &ErrorDetail{Code: "not_found", Text: "There is no look " + c.Look + "."}
	}
	var to *config.Describe
	if c.Line != nil || c.Tags != nil || c.Main != nil {
		to = &config.Describe{Tags: c.Tags, Main: c.Main}
		if c.Line != nil {
			to.Line = strings.TrimSpace(*c.Line)
		}
		if len(to.Main) > lookdesc.MaxMain {
			return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: fmt.Sprintf("A look has at most %d main settings.", lookdesc.MaxMain)}
		}
		for _, t := range to.Tags {
			if strings.TrimSpace(t) == "" {
				return CommandReply{}, &ErrorDetail{Code: "bad_request", Text: "A tag can't be empty."}
			}
		}
	}
	after, err := x.u.described.Set(x.held, c.Look, to, x.guard)
	switch {
	case errors.Is(err, errTooLate):
		return CommandReply{}, &errLateAtChange
	case errors.Is(err, uidesc.ErrUnreadable):
		return CommandReply{}, &ErrorDetail{Code: "descriptions_unreadable", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed.",
			Fix: "Fix " + descriptionsFile + " in the data folder, then reload the config."}
	case errors.Is(err, app.ErrKeptChanged):
		return CommandReply{}, &ErrorDetail{Code: "descriptions_changed", Text: "That couldn't be saved (" + descriptionsFile + " changed on disk since Glowstack read it), so nothing changed.",
			Fix: "Reload the config to read it again, then try again."}
	case err != nil:
		return CommandReply{}, &ErrorDetail{Code: "not_saved", Text: "That couldn't be saved (" + err.Error() + "), so nothing changed."}
	}
	if after != nil {
		x.savedNote = strings.ReplaceAll(after.Error(), "\n", "; ")
		x.u.log.Warn(descriptionsFile+" was replaced, but not all of it was kept safe", "problem", after)
	}
	text := x.by.Name() + " described " + name
	if to == nil {
		text = x.by.Name() + " put " + name + "'s description back to what Glowstack makes of it"
	}
	return CommandReply{IDs: []string{c.Look}, Text: text}, nil
}
