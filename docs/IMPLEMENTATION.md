# Implementation checklist

## M0 — Audit

- [x] Inspect `Werd6/warpath_site` (`3cd9881`) and [warpathplaytest.com](https://www.warpathplaytest.com/).
- [x] Record phase order, randomizer behavior, scenario schema, and data gaps in `docs/DECISIONS.md`.
- [x] Choose a local backend: Firestore emulator, Auth emulator, Functions emulator, project id `demo-warpath`.
- [x] Add a fixture marker state at `fixtures/m1-markers.json`. No creature import.
- [x] Pathbuilder sample fixture (`fixtures/pathbuilder-sample.json`) and local creature catalog seed (includes AoN 4123).

## M1 — Foundation

- [x] Email/password sign-in and sign-out, plus Google against the Auth emulator only.
- [x] Display name stored on the account. Email is not copied into a room.
- [x] Create a private room, join by code, reconnect to the same seat.
- [x] Membership enforced in Cloud Functions and Firestore rules.
- [x] Shared fixture state: level, ready flags, two markers, revision, event log.
- [x] Idempotent command ids and stale-revision rejection.
- [x] Host-only level change and host marker correction. A player cannot move the other marker.
- [x] Automated domain tests and emulator tests for permissions, sync, idempotency, expiry, and reconnect.
- [x] Local setup in `README.md`.
- [ ] Production Firebase project. Setup path added (`npm run setup:firebase`); create/login still a one-time console + CLI step.

## M2 — Technical tabletop prototype

- [x] Baron's Last Road map copied to `site/gallery/scenarios/` with fixture metadata in `fixtures/m2-map.json`.
- [x] Host `setMapCalibration` stores `widthFt` / `heightFt`. Printed `44" × 30"` stays a label.
- [x] Konva battlefield: locked map, labeled circles, local pan/zoom, drag-commit, optional 5 ft snap, undo of last own move.
- [x] Geometry module with 30 ft / zoom-independence and base-to-base tests.
- [x] Shared HP, temp HP, conditions, activation, round (clears activation), server-rolled dice.
- [x] Emulator tests for calibration sync, guest denial, dice authorship, and vitals/round.
- [x] Browser check: calibrate Baron's Last Road, move, vitals, dice, reload restores feet/HP/events.
- [x] Two-player human playtest before M3 (UI polish deferred).

## M3 — Account armies and imports

- [x] Account armies (`armies/`) with server `rollArmySeed` / `rerollArmySeed` and append-only `rollHistory`.
- [x] Theme/class tables versioned in `fixtures/themes.json` (class 12 remains `Alchemist?`).
- [x] Pathbuilder import by numeric **Pathbuilder 2e JSON ID** only; server fetches `json.php?id=`; class/level must match army.
- [x] Private `warleaderExports/{id}`; published `warleaders/{id}` holds battle-needed normalized stats.
- [x] Local creature catalog seed under `fixtures/catalog/` including Young Cloud Dragon (`aon-monster-4123`).
- [x] `resolveCreature` against local cache (AoN URL or search); weak/elite blocked unless seeded.
- [x] `selectArmyForGame` enforces membership, `ready` status, and exact room level match.
- [x] Crude `/armies/` UI + room army picker; M2 table tokens remain fixture circles.
- [x] Pathbuilder paste fallback when fetch fails; CI may still stub with `WARPATH_STUB_PATHBUILDER=1`.
- [x] Lightweight roster `units` (name, level, AoN link, notes); recruitment from roster/inline/catalog.
- [x] Domain and emulator tests for rolls, ID validation, mismatch rejection, paste, units.
- [ ] Live AoN scraping, Foundry bulk import, weak/elite math — out of scope.

## M4 — Phase engine, exploration, secret recruitment

- [x] Fixtures: `scenarios.json`, `xp-costs.json`, `skill-actions.json`.
- [x] Phase FSM: `lobby` → `exploration` → `recruitment` → `deployment` with army snapshots.
- [x] Exploration: attacker/defender roll, scenario deck draw 3, pool skills, host advance, defender choose, reactions.
- [x] Owner-only `privateRecruitment/{uid}`; XP budget 120; secret/host-resolved checks; finalize under-budget is host-only.
- [x] Crude warband tokens after finalize; M2 table commands kept (optional `markerId`).
- [x] Domain + emulator tests for phases, XP overspend, private recruitment secrecy.

## M5 — Scenario map, deployment, recovery

- [x] `buildGame` starts with `map: null`; `chooseScenario` attaches scenario `mapImage` / printed size.
- [x] VTT hides Konva table until a scenario map exists; calibration rejected without a map.
- [x] Fifteen scenario images under `site/gallery/scenarios/` (shared with the companion gallery).
- [x] Deployment: defender-first turn, ownership checks, host force-turn, place units after calibration.
- [x] Recovery phase: outcomes + host `commitRecovery` once with army revision protection.
- [x] Domain + emulator tests for map gating, deployment/recovery, private recruitment after map load.

## Not in this pass

- [ ] M6 — Friends, templates, custom art.
- [ ] M7 — Co-op rosters and reinforcements.
- [ ] Foundry bulk catalog, weak/elite math, live Pathbuilder without stub/paste.

## Acceptance recorded for M4

`npm test` covers M1–M3 plus:

- Illegal phase jumps rejected; exploration starts with a 3-scenario pool.
- Attacker pool discard / XP overspend rejected.
- Opponent cannot read `privateRecruitment` of another member.
- Host may finalize under the 120 XP budget; both players must be recruitment-ready.

## Acceptance recorded for M5

- Lobby/exploration have no map; chooseScenario attaches the correct scenario image.
- Calibration without a scenario map is rejected; after choice it succeeds.
- Deployment ownership and defender-first turn; recovery commits once.
- Opponent still cannot read private recruitment after the map loads.
