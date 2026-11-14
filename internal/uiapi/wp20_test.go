// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import "testing"

// WP20: a draft saved as a new show is that show as saved, its name
// included, so it reads as having no changes and "Put the show on the
// house" names the version kept. Before, the draft kept its old name while
// the library had the new one, and so read as changed at once.
func TestSavingAsNewLeavesTheDraftAsSaved(t *testing.T) {
	r := newRig(t, rigOptions{})
	sc := r.screen("")
	sc.do("show.open", "", sc.replacing(map[string]any{"show": "evening"})).must(t)
	reply := sc.do("show.save", "", map[string]any{"name": "Evening, again", "expect": sc.expect()}).must(t)
	st := sc.draftNow()
	if st.spec.Name != "Evening, again" {
		t.Fatalf("the draft is named %q after saving it as %q", st.spec.Name, "Evening, again")
	}
	if unsaved(r.a.Current().Config, st) {
		t.Fatalf("the draft saved as %s reads as changed", reply.Look)
	}
}
