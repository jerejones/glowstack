# AGENTS.md

Glowstack is a Go renderer and TypeScript/React web UI (`ui/`) that drives addressable LED controllers over DDP and presents WLED-compatible devices to Home Assistant.

- Run `scripts/check.sh --ui` for UI-only changes and `scripts/check.sh` for Go, API, or cross-boundary changes.
- Effects do not need to support arbitrary time-scrubbing or bit-exact seek replay; stateful effects (`Def.Stateful`) are first-class. Show rehearsal playhead seeking remains supported at the show level.
- Keep upstream copyright notices on code ported from WLED (EUPL-1.2) or FastLED (MIT).
- Public repository: never include real installation data (names, addresses, coordinates, SSIDs, or floor plans).
