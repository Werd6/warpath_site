# Warpath — Virtual Tabletop
## Product requirements document (PRD)
Version 1.0 · Development kickoff · November 2026

**Repository:** `Werd6/warpath_site`  
**Product:** Warpath, an unofficial Pathfinder 2e narrative skirmish wargame  
**Audience:** Cursor coding agent and project maintainers

## 1. Product vision

Extend the existing Warpath companion website into a dedicated multiplayer virtual tabletop (VTT). Players should prepare armies in advance, join a level-matched game, complete Warpath's exploration and recruitment phases, and arrive at a battlefield automatically populated with the correct map, units and stat blocks. Preserve the narrative identity of individual units across games.

**Principle: automate administration, not adjudication.** Automate setup, bookkeeping, recruitment and phase progression; leave combat rules interpretation and tactical decisions to players. Do not build a general-purpose Pathfinder character builder or combat simulator.

### Success criteria
- Two authenticated players can complete a battle in separate browsers and resume after a disconnect.
- Saved, eligible armies can enter a game without rebuilding characters or manually configuring miniatures.
- The pregame flow follows the existing Warpath rules, including secret recruitment and exploration effects.
- Every recruited unit has a usable stat block, appropriately scaled token, editable name and notes.
- Existing scenario artwork loads automatically. No mandatory image uploads or external encounter manager during play.
- Existing public companion pages remain functional.

## 2. Instructions to Cursor

1. Inspect the repository before writing code. Identify existing scripts, styles, randomizer, rules, scenario schemas, campaign data and deployment configuration. The paths below are leads, not a substitute for inspection.
2. Produce a short repository audit and implementation checklist in `docs/IMPLEMENTATION.md`. Record assumptions and discrepancies in `docs/DECISIONS.md`.
3. Implement milestones in order. Start with M0 and M1 only; do not implement the entire roadmap in one pass. Each milestone must be runnable and tested before moving on.
4. Reuse existing data and UI conventions. Avoid unrelated refactors, framework migrations and destructive changes. Keep the public site working.
5. Use a local emulator or explicitly configured development backend; never write test data into production. Do not commit secrets, service credentials or private exports.
6. Where rules are ambiguous, implement a documented manual host override or configuration point rather than inventing a game rule. Do not claim unimplemented features work.
7. Provide setup commands, environment variable examples, test commands, and a summary of changed files and remaining blockers at every milestone.

### Existing integration points to inspect
- `data/themes.js`: army themes and eligibility descriptions.
- `data/scenarios.js`: PvP scenarios, mapImage, battlefield dimensions, deployment and victory rules.
- `data/skill-actions.js`: exploration actions (verify actual path/schema).
- `data/coop-scenarios.js`, `data/campaigns.js`: campaign missions and consequences.
- `coop/orcs/enemies.txt`: legacy enemy export; previously returned empty, so do not assume usable content.
- `/build/`, `/play/`, `/rules/`, `/gallery/`: existing player workflows and rules.

## 3. Scope and priorities

| Priority | Deliverable | Release |
|---|---|---|
| 1 | Auth, secure rooms, persistent shared state | M1 |
| 2 | Map, token movement, measurement, combat bookkeeping, reconnect | M2 technical prototype |
| 3 | Creature data and stat blocks; saved armies, level, randomizer, Pathbuilder import | M3 |
| 4 | Exploration, scenario selection, private recruitment, XP validation | M4 |
| 5 | Automatic map and token deployment, recovery, end-to-end testing | M5 product MVP |
| 6 | Friends, direct invites, templates, artwork customization, richer scenario tools | M6 |
| 7 | Campaign encounter pools, host controls, reinforcements | M7 |
| 8 | Campaign consequences, histories, advanced tools | M8 future |

The technical prototype is intentionally not the product MVP. It proves the multiplayer tabletop before expensive rules integration.

## 4. Proposed architecture

- Preserve the existing HTML/CSS/JavaScript site; use modular JavaScript (ES modules) for new features. Introduce a bundler only if justified by repository needs.
- Konva.js for 2D battlefield rendering. Keep canonical coordinates in game-world feet, independent of screen pixels and zoom.
- Firebase Authentication for Google/email sign-in; Firebase Realtime Database (RTDB) for live sessions; Firestore for durable account/army records; Cloud Functions for trusted mutations; Cloud Storage for optional custom images. Vercel remains the proposed frontend host.
- Validate the Firebase cost, billing and deployment requirements before committing. A single database is acceptable if it simplifies the MVP without weakening permissions or synchronization. Avoid dual-writing authoritative state.
- Suggested routes: `/account/`, `/armies/`, `/armies/new/`, `/lobby/`, `/vtt/`. Follow repository conventions if different.
- Separate rendering, domain rules, persistence adapters, import adapters and UI. Never store Konva objects as canonical game data.
- Version schemas, rules and creature catalog. Pin a rules/catalog version per game to avoid mid-session changes.

### Trust and synchronization
Server-authorized commands validate membership, ownership, phase, revision, level, and permitted mutations. Use atomic transactions for phase transitions, dice outcomes and recruitment budgets. Use unique command IDs for idempotent retries; reject stale conflicting writes. Movement previews may be ephemeral and throttled; final positions are durable. Clients subscribe to authorized state only. Never send hidden recruitment or GM-only information to an opponent and merely hide it in the UI. Use separate access-controlled paths/documents. Host overrides must be explicit and logged. Store server timestamps. Test rules against unauthenticated and cross-account access. Use invite codes with sufficient entropy, expiry and rate limiting; codes do not replace authorization.

## 5. Core user journeys

### Before game day
Sign in → Create Army → choose level → roll theme and warleader class using the existing randomizer → name and save draft → build warleader externally in Pathbuilder → import and validate → mark ready. Theme/class results are stored and cannot be silently edited. Drafts persist across sessions. No built-in warleader builder. Reroll policy is unresolved; preserve existing documented behavior and flag gaps.

### Game day
Host selects game level → invite/join by code or link → each player selects a ready army of that exact level → lock army snapshots → exploration and attacker/defender determination in documented order → scenario selection/reactions → secret recruitment → automatic map and token setup → deployment → alternating combat activations → recovery → explicitly commit roster changes → finish or resume later.

### Campaign (post-MVP)
Host chooses campaign mission → loads map, objectives and enemy roster → players select armies under mission rules → host deploys enemies and spawns reinforcements → manually records outcome initially. Later, campaign flags alter future encounters.

## 6. Functional requirements

### FR-01 Accounts and lobbies (P0)
Sign in/out, profile with display name, own saved armies, saved games, private room creation and invite link/code. Host chooses level before army selection. Membership roles: player, host, later campaign controller. Allow reconnect to the same seat and current phase. A host cannot impersonate another account. MVP can use invitation links without a friend graph.

### FR-02 Battlefield (P0)
Render existing map as locked background with pan/zoom. Calibrate world dimensions explicitly; support rectangular and square maps. Free movement, optional grid snapping, token selection, drag, rotation, base-to-base and center-to-center ruler, movement preview and undo of own last valid movement (or host correction). Base dimensions derive from creature size using verified Warpath conventions; allow overrides. No collision enforcement required. Show player border, name, HP, activation state and accessible stat panel. Deployment tray supports placing units without manual artwork setup. Keep map and token coordinates stable across screen sizes. Manual round counter, alternating activation, action/reaction indicators, HP/temp HP, conditions, dice log. Combat adjudication remains manual.

### FR-03 Creature catalog and import (P0)
Use an approved, cached Pathfinder creature dataset, with stable source IDs, source URL, name, level, size, traits, family, edition, alignment where present, AC, HP, saves, speeds, skills, attacks, abilities and spells. Support searching and pasting Archives of Nethys URLs; normalize and resolve links against catalog first. If missing, use an approved server-side adapter or manual entry; do not depend on an undocumented live endpoint without validation. Allowlist source hosts, validate redirects and payloads, sanitize rendered content, cache and rate-limit requests. Preserve source attribution and licensing metadata. Verify Paizo and third-party data/software licenses before redistribution. Do not scrape artwork. Handle duplicate names, legacy/remaster entries and missing fields. Weak/elite adjustments must follow verified rules, not just a level change; retain original stat block and derived version. Stat panel must expose complete available rules text, with source link and clear missing-data indicators.

### FR-04 Army library and randomizer (P0)
Create, rename, archive and view armies; required integer game level; theme and warleader class from mandatory server-authorized randomizer; persist roll history and any permitted rerolls. Draft until valid warleader imported. Store persistent roster and eligible recruitment pool separately: owning an army does not imply all creatures in its pool are already recruited. Exact army/session level match enforced server-side. Use existing theme definitions; support trait/family/name/edition predicates plus explicit allow/deny lists and custom tags. Do not infer subjective eligibility silently. XP costs relative to game level; use documented Warpath budget (standard 120 XP, scenario overrides where applicable). Validate at recruitment completion, not draft creation. Do not assume exact-budget fallback until rules clarified.

### FR-05 Warleader import (P0)
Primary Pathbuilder JSON import; optional PDF attachment for reference, not automated PDF parsing. Inspect real exports before coding schema. Extract or derive verified name, level, class, ancestry, skill modifiers/proficiency, HP, AC, saves, speeds, initiative and reference details (feats/spells/equipment). Show preview, missing fields and editable corrections. Require class and level match rolled army. Support manual entry for missing fields and invalid export fallback. Keep original export private; publish only necessary battle stats. Never invent missing modifiers. Save reusable warleaders; snapshot on game start.

### FR-06 Phase engine and exploration (P0)
Implement explicit server-authorized state transitions: lobby, locked setup, exploration, scenario selection/reactions, recruitment, deployment, combat, recovery, completed. Actual order/substeps must be derived from repository rules. Persist active player, pending choices, action counts, effect tokens, scenario pool, attacker/defender and readiness. Implement documented skill checks and outcomes, including proficiency restrictions, rerolls, bonuses and scenario manipulation. Survival effects that reveal recruits or alter order must use scoped server-side disclosure. Use a registry of action handlers, not hardcoded UI branches. Unsupported/ambiguous effects are manually tracked with visible host override. Never expose secret choices before the rules permit.

### FR-07 Recruitment (P0)
Show eligible creatures, variants, XP cost and required Recall Knowledge skill/DC. Select creature and variant; warleader makes secret skill check using imported modifier and verified adjusted DC. Apply documented exploration effects and reroll permissions. Track attempts, successful recruits, veterans, remaining XP and completion status. Respect theme-specific skill overrides (e.g. Hive). Only reveal opponent recruits at permitted phase/effect. Failed attempts, retry limits, critical outcomes and exact budget handling remain open rules; do not hardcode assumptions. Host can resolve exceptional cases explicitly. Successful recruits receive individual unit IDs and default art automatically.

### FR-08 Scenario setup and miniature identity (P0)
Load scenario map from existing `mapImage`; store calibrated width/height in feet and optional deployment polygons/objective positions. MVP permits manual deployment and objective placement where metadata is absent. Use one default miniature asset per army theme (20 currently expected; verify catalog); if missing, use a labeled colored circle. No image search/upload required. Units have distinct IDs even for duplicate creature types, editable custom names and small plain-text notes. Persist identity, notes, creature reference, variant, veteran/injury state. Keep battle HP separate from persistent roster. Custom artwork is optional M6; save reusable assignments. Warleader may use separate portrait. Sanitize notes and bound length.

### FR-09 Recovery and persistence (P0 basic; P1 expanded)
Save every meaningful committed change. On game start snapshot army/warleader and creature version; combat mutations never directly overwrite account records. At recovery, show surviving/dead units, injuries and proposed roster changes; apply documented rules or manual outcome entry. Explicitly confirm and commit once with revision conflict protection. Do not silently overwrite an army used in another game. Preserve game result and audit log. Expanded automatic injury rolls and battle histories later.

### FR-10 Social and quality of life (P1)
Friend requests, accept/decline/remove, block, invite friends into rooms; no public email exposure. Spell templates (burst, cone, line, emanation), elevation, custom maps and token art, persistent spell areas, terrain/obstacle markers, deployment overlays, destructible objects with HP/hardness, objective counters and countdowns. Host can edit objects and correct state. No automated LOS or fog of war required.

### FR-11 Campaign encounters (P1)
Reuse creature catalog and token factory. Each mission roster entry contains AoN URL or stable creature ID, positive quantity, variant (weak/normal/elite), optional group and initial/reserve status. Load roster into host-only deployment tray; create distinct units with full stat blocks. Spawn additional creatures during combat, optionally from finite reserve pools. Support simple editor and JSON import/export; validate quantities and variants. Allow multiple allied players and host-controlled enemy/neutral units. Reuse existing mission maps and budgets. No enemy AI. Later: mission outcome flags, conditional enemies/allies, persistent campaign progression (e.g. Teraphant removed after successful sabotage). Do not infer exact enemy counts from narrative descriptions.

## 7. Logical data model

Use these as conceptual entities, not mandated physical database paths. IDs are stable opaque identifiers; timestamps and schema versions on durable records.

| Entity | Key fields |
|---|---|
| User | uid, displayName, avatar, createdAt |
| Army | id, ownerUid, name, level, themeId, rolledClassId, rollHistory, warleaderId, status, revision |
| Warleader | id, ownerUid, name, level, classId, normalizedStats, sourceVersion, privateExportRef |
| CreatureDefinition | id, sourceUrl, sourceVersion, edition, traits, family, level, size, statBlock, attribution |
| PersistentUnit | id, armyId, creatureId, variant, customName, notes, artRef, veteranStatus, injuries, rosterStatus |
| Game | id, hostUid, level, phase, phaseRevision, scenarioId, rulesVersion, catalogVersion, status, round |
| Membership | gameId, uid, role, seat, armySnapshotId, ready |
| ArmySnapshot | id, sourceArmyId, sourceRevision, level, themeId, warleaderSnapshot, rosterSnapshot |
| PrivateRecruitment | gameId, ownerUid, attempts, recruitedUnitIds, xpUsed, effects, ready |
| BattleUnit | id, gameId, ownerSeat, persistentUnitId?, creatureSnapshot, name, notesVisibility, artRef, xFt, yFt, rotation, baseSizeFt, hp, tempHp, conditions, actions, reactionUsed, activationStatus |
| Scenario | id, mapImage, widthFt, heightFt, deploymentZones, objectives, rulesText, budget, roundLimit |
| BattleObject | id, type, position, size, hp?, hardness?, counter?, owner?, visibility |
| GameEvent | id, gameId, actorUid, commandId, revision, type, payload, visibility, timestamp |
| CampaignMissionRoster | missionId, entries[{creatureId or sourceUrl, quantity, variant, group?, reserve?}] |
| CampaignRun (later) | id, members, campaignId, currentDay, missionResults, flags, gameIds |
| Friendship (later) | requesterUid, recipientUid, status, timestamps |

Separate public battle state, player-private state and host-private state physically where database access rules require it. Notes default to private unless explicitly shared; public custom names remain visible. Persistent unit IDs survive battles; battle unit IDs are unique per session. All distances in feet; use explicit map calibration rather than assuming pixels or physical inches are equivalent.

## 8. Implementation milestones and acceptance tests

### M0 — Repository audit and risk spikes
- Inspect existing rules and data; document exact phase order and existing randomizer behavior.
- Verify real Pathbuilder JSON sample and creature data source/license. Confirm full stat block availability, variant rules and map dimensions.
- Choose database layout and deployment plan. Record unresolved issues; use fixtures until external dependencies are resolved.
- Deliver: implementation checklist, decisions log, sample fixtures, local setup instructions. Do not block basic VTT on external imports.

### M1 — Foundation (planning estimate 8–12 hours)
- Auth, account shell, room creation/join, server membership checks, shared state, emulator, basic persistence.
- Acceptance: two browser sessions join same room; outsider cannot read/write; reconnect restores state; unauthorized mutation fails; duplicate command does not apply twice.

### M2 — Technical tabletop prototype (12–20 hours)
- Konva battlefield, existing map, manually created fixture tokens, synchronized drag, zoom/pan, measurement, HP/conditions, dice, activation, save/resume.
- Acceptance: two users play a manual battle; final positions converge; zoom does not change world distance; known 30-ft measurement is correct; users cannot move opponent tokens; host correction works; refresh restores state.
- Playtest this milestone before continuing. Use placeholder circles, not a blocking art task.

### M3 — Account armies and imports (12–20 hours)
- Catalog adapter, stat panel, saved army drafts, level/class/theme rolls, Pathbuilder import, variant support, theme filtering, names/notes, default art resolver.
- Acceptance: draft survives refresh; rolled results persist; mismatched class/level rejected; level-8 army cannot enter level-6 room via UI or API; duplicate creatures have distinct names/notes; malformed imports fail gracefully; missing art falls back automatically.

### M4 — Warpath pregame engine (25–40 hours)
- Phase transitions, exploration checks/effects, scenario selection, recruitment, XP accounting, automatic token generation and deployment transition.
- Acceptance: documented exploration effects work; out-of-order actions rejected; opponent cannot read private recruitment through direct database/API calls; rerolls cannot be spent twice; simultaneous requests cannot overspend XP; completed recruitment produces exactly the accepted units; scenario map loads correctly.

### M5 — Product MVP integration (8–18 hours)
- Recovery/manual outcome commit, end-to-end testing, security review, bug fixes, documentation.
- Acceptance: two accounts create valid armies in advance, join same-level session, complete pregame and combat, disconnect/rejoin, record recovery and commit roster once; original roster unchanged until confirmation; public site regression checks pass.
- Release gate: no known critical security/data-loss bugs; unresolved game rules visibly documented and manually resolvable; no required external tabletop tool.

### M6 — Quality of life (12–20 hours)
- Friends/invites first, then templates, action UX, custom artwork, deployment overlays, expanded recovery and reusable scenario objects.
- Acceptance: friend invite reaches intended user; templates scale correctly; custom art persists and access is controlled; objects can be edited and synchronized.

### M7 — Basic co-op campaigns (10–20 hours)
- Mission selector, enemy roster editor/import, host-only tray, reinforcements, multiple allied seats, saved campaign sessions.
- Acceptance: roster of N creatures with mixed variants generates N distinct correct units; reserves spawn only as authorized; hidden enemies inaccessible to ordinary players; mission resumes after reload.

### M8 — Future
- Automated campaign consequences, army leveling, narrative histories, spectator/replays, fog of war, LOS, terrain collision. Combat automation only if explicitly approved.

Estimates are rough AI-assisted planning ranges, not commitments. M1–M5 total 65–110 hours; M6–M7 add 22–40 hours. M0, asset creation, licensing work and extensive testing may add substantial time. Re-estimate after spikes and first playtest.

## 9. Nonfunctional requirements and test strategy

- Desktop-first responsive web UI; usable on common laptop screens. Touch support desirable later; do not promise mobile parity initially.
- Target smooth dragging with dozens of tokens; test at least 50 tokens and two concurrent clients. Throttle previews; avoid broadcasting every pointer event. Measure latency rather than promise a network-independent SLA.
- Accessible keyboard controls for essential actions, readable text, non-color-only ownership indicators, zoomable stat panel.
- Error states for offline, import failure, invalid map, missing asset and stale revision. Never silently discard confirmed actions. Reconnect reconciles server state.
- Unit tests: XP, eligibility, randomizer constraints, variant transformations, skill checks, phase transitions, ruler geometry, import validation.
- Integration tests: Firebase emulator permissions, transactions, idempotency, reconnect, private information, roster commits.
- Browser tests: two independent contexts through full PvP workflow; campaign tests later. Include fixtures for missing fields, duplicate names, legacy/remaster, and invalid links.
- Logs should avoid private character exports and notes. Limit uploads by type/size, use authorized storage paths, sanitize text, enforce server validation. Set budget alerts and document backup/export strategy.

## 10. Open decisions (do not invent)

| Decision | Required before |
|---|---|
| Exact recruitment failure/retry/critical outcomes; exact XP shortfall behavior; veteran eligibility | M4 |
| Randomizer reroll policy and any faction/class restrictions | M3 |
| Final theme eligibility and subjective exceptions | M3/M4 |
| Pathbuilder JSON fields and derived-stat correctness | M3 |
| Approved creature data source, license, attribution, update policy | M3 |
| Weak/elite adjustment rules and recruitment DC calculation | M3/M4 |
| Physical inch-to-foot convention, base sizes and individual map calibration | M2/M5 |
| Exact exploration ordering and effects, recovery rules | M4/M5 |
| Firebase billing, database choice, retention and hosting configuration | M1 |
| Campaign enemy quantities, variants and reserve rules | M7 |

## 11. Explicit non-goals for MVP

Full character creation, automated combat adjudication, AI opponents, full campaign branching, automatic LOS/fog, 3D graphics, physics, mandatory custom artwork, marketplace, voice chat, public matchmaking and automated PDF extraction.

## 12. Initial Cursor task

Read this PRD and inspect the current repository. Write the audit, decisions log and milestone checklist. Then implement only M1 with a local development configuration, secure authentication and private multiplayer rooms, using a small fixture game state. Provide automated permission and reconnect tests and a README with exact setup commands. Preserve existing public pages. If credentials or product decisions are missing, document them and use emulator fixtures; do not invent production credentials or game rules. Stop after M1 and report acceptance results, changed files, unresolved decisions and the proposed M2 tasks.
