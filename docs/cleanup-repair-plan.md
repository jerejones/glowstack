# Glowstack cleanup repair plan

Revised after Neon review against f9584c4c0. Scope covers five regressions in the simplification pass. Keep the unified API, responsive UI, three-file persistence and bounded undo. Use fictional fixtures and simulated output throughout.

## 1. Make layer commands match the controls

Start with failing HTTP and rendered-pixel tests. Trace the previous semantics in 88f273dbd for edits, ordering, overlaps and fades before choosing the final request shape.

- **Put on only.** Pass the placement choice and held draft version through ui/src/api/client.ts. Reject a stale local version before sending. Add a narrowly scoped POST /api/v1/layers/apply for an ordered list of additions and edits plus the placement choice. Use it for both Try On actions. On top keeps unrelated layers. Only removes all other live, saved layers, including scheduled ones. Preserve ephemeral calibration, dimmers and normal fade behavior.
- Validate the complete candidate against one consistent stack and configuration before publishing. Check missing or duplicate edit IDs, effect parameters, places and lifetimes. Reuse existing push and edit rules for identity, seed and phase. Commit the stack change under one lock and test concurrent schedule, reload and WLED writes. Keep the existing App.Undoable wrapper. Defer the separate race between undo snapshot capture and mutation. Avoid clearing then pushing or using best-effort Reinstate for validation. Publish one coherent change and return applied IDs. Drop only the submitted drafts after success. Retain drafts and history on refusal. Never automatically retry an ambiguous network failure.
- **Take off here.** Extend the existing layer PATCH with a mutually exclusive area removal operation. Resolve groups and apply Layer.TakeOffArea to the current layer server-side. Preserve previous exclusions, remove a fully excluded layer, and refuse a stale or unrelated selection without changing the stack. Check the adjacent add-area path for the same exclusion bug.
- Prefer a small Stack.Apply that stages touched entries and ID allocation privately. Specify bottom-first request and reply order, reverse the top-first UI items once, and decode the returned IDs explicitly. Return the existing changed code on a stale draft. Verify a concurrent edit while awaiting the response survives.
- For area changes, check Engine.Showing under the stack lock with an edit callback that can refuse. Use Engine.LitFirst after subtraction. Handle ErrTakenOff as successful removal with HTTP 204 and skip the normal lookup of the removed layer.
- Verify a failed second item leaves every layer, version, and ID counter intact. Check both choices preserve the intended order. Verify removing a child of Everything or an overlapping area darkens only the intended pixels of that layer. Check underlying layers remain visible.

## 2. Make schedule activation and reporting trustworthy

- In internal/httpapi/library.go, assign Armed from the app clock when saving or enabling an entry. Preserve the old timestamp on a switch-off. Ignore client timestamps. Preserve ordering and prevent a run starting before activation from firing or counting as missed. Exercise the interval between scheduler ticks and the equality boundary with deterministic times.
Use six labels in the schedule UI. Keep existing wire values where they fit.

| Label | When to show it |
| --- | --- |
| Upcoming | An enabled entry has a future eligible start. Show the next start time. |
| Running | A matching timed layer is live, including one restored at startup. |
| Finished | The scheduler recorded a start and the layer has since expired or been removed. |
| Missed | The scheduler recorded a missed start. Show the reason when available. |
| Disabled | The entry is switched off for future starts. |
| Waiting | A prerequisite such as location is missing. Say what is needed. |

- Use the same calculation for the night response and WebSocket topic. Match live layers and existing in-memory scheduler outcomes by entry ID and UTC start. Report a live run as Running even if future starts are disabled. Keep the switch state visible separately.
- Skip disabled entries when computing the next start. Search from the later of now and Armed. If today's start already passed when enabled, show the next eligible start. For a date with no eligible run, omit the run and show any scheduling explanation separately.
- Leave past outcomes blank when evidence is missing. Elapsed time alone cannot establish Finished or Missed. Skip removal attribution, historical reconstruction and new persistence.
- Regenerate wire types and replace the unconditional upcoming mapping in ui/src/api/adapt.ts. Test all six labels, a restart with and without a restored layer, an overnight run, a tick exactly at activation and a daylight-saving transition. Verify updates on fire, removal, expiry, switch and reconnect.

## 3. Synchronize rehearsal playback

- Trace the transport from ui/src/api/drafts.ts through the WebSocket preview to the show renderer. Send the rehearsal loop override explicitly. Preserve compatibility for omitted fields. Keep it local to the connection and independent of the saved show's loop and hold settings.
- Use the same effective duration, speed, playhead and end behavior for the displayed clock and rendered frames. Pass an optional boolean through to the existing preview layer loop parameter. Leave the clock monotonic between seeks. Initialize from the show default and honor explicit false in both playhead and end detection. Account for show rate when seeking, refresh duration on draft edits and re-anchor at the current lap when switching looping off. Preserve show-level seeking and stateful effect support.
- Test both directions of override, crossing the end twice, pause, seek, speed changes, reconnect and a second viewer. Include a 2× show at 0.5× rehearsal speed, a non-holding show after its end, and an open-ended cue. Assert rendered cue colors as well as the playhead. Verify the saved show and live output remain unchanged.

## 4. Verify the integrated behavior

Land focused regression tests with each fix. Add lean browser coverage for both placement choices, Take off here, enabling after the start, current and missed schedule status, and rehearsal looping. Assert observable state and pixels where practical. Use existing fixtures and avoid production test hooks.

Run scripts/check.sh and then the full GLOWSTACK_E2E=1 run with Playwright and python-wled available. Check generated types and skipped tests. Review neighboring API adapters for silently dropped arguments or fabricated state and record unrelated findings separately. Keep each of the three fixes independently reviewable, followed by the cross-feature browser coverage.

Use deterministic Go clocks for tick boundaries and seeded browser fixtures for schedule displays. Avoid wall-clock sleeps in browser tests.

## Adjacent findings for separate triage

- Try On sends a wall-clock at value that lifetimeOf currently turns into a cleared lifetime. Prioritize this because a timed look could remain on indefinitely.
- Check group expansion across push, edit and preview, and verify the previous and next act controls navigate acts rather than stepping one second.

## Review questions

1. Which behavior above conflicts with the former contract or the current implementation?
2. Can the layer transaction be smaller while preserving all-or-nothing application under concurrent writes?
3. What schedule or rehearsal edge cases would the proposed tests miss?
