# Decisions and discrepancies

Audit date: 27 November 2026. Sources: local clone of [Werd6/warpath_site](https://github.com/Werd6/warpath_site) at `3cd9881`, and the live companion site [warpathplaytest.com](https://www.warpathplaytest.com/). The VTT work in this folder does not modify that repository or the Vercel deployment.

## Where the VTT lives

The companion site is a static site on Vercel. Its git repo has no Firebase project, no server, and an uncommitted local edit was left untouched. M1–M2 live in `warpath_vtt` so the public pages keep serving exactly what is deployed. Linking the two codebases is a later step, after a playtest of the table.

## Database

The app uses **Firestore only**, through the local emulator and the reserved project id `demo-warpath`. That id does not bill a Firebase project and needs no service account.

Realtime Database is deferred. Shared state is a small document plus an event log. Drag previews stay local; only committed positions are written. Authoritative positions stay in Firestore.

Clients cannot write games, invites, commands, events, or profiles. Cloud Functions perform those writes with the Admin SDK. A member may read the game document and its events. Command receipts and invite records are function-only.

## Auth

Email and password is the tested sign-in path. Google is available as a popup, and on the Auth emulator it uses the emulator's account picker rather than a production OAuth client. No production Firebase config is shipped. The browser client refuses to start off localhost.

Display names are required before creating or joining a room. Email addresses are not copied onto game documents.

## Rooms

An invite code is 128 bits, expires after 48 hours, and is rate-limited. Membership is capped at two seats: host on seat 0, guest on seat 1. Rejoining with the same account returns the existing seat. A host cannot supply another player's id; the function uses the signed-in uid.

The invite code is stored on the game document so the host still has it after a refresh. Both members can read that document. Outsiders cannot. Guessing a code is the only unauthenticated-to-the-room entry, and the function still requires a signed-in account with a display name.

Level is an optional integer from 1 to 20. The rules say the table agrees on a level and do not publish a different numeric cap. This bound is a technical limit for the lobby field. Change it if a playtest uses a level outside that range. Setting it does not start exploration, recruitment, or combat. The phase remains `lobby`.

Fixture coordinates are numbers in feet, clamped to -1000…10000. That clamp is not a map calibration.

## M2 map scale and fixture tokens

M2 uses only **The Baron's Last Road**. The companion data lists every PvP battlefield as `44" × 30"`. That string is shown as `printedSize` and is never converted into feet in code. The host sets `widthFt` and `heightFt` with `setMapCalibration`. Until both are set, the ruler and drag commits stay off.

Default fixture `baseSizeFt` is **5**, matching the standee tool's "5 ft space" note for Medium figures. That is a fixture default for the prototype, not a finished size table for Tiny through Gargantuan. Tokens remain labeled circles. No creature catalog.

Dice formulas (`NdX` with optional `+M`/`-M`) are rolled in Cloud Functions with `crypto.randomInt`. The client may suggest a formula; it cannot supply the total. Conditions are short plain-text strings with no rules catalog.

Phase remains `lobby`. Round, activation, HP, and dice are manual bookkeeping for a playtest table.

## Idempotency and revisions

Every shared mutation carries a client command id and the revision the client last saw. The same id and payload from the same player returns the original result and does not apply again. A different payload, or the same id from another player, is rejected. A mismatched revision is rejected and the document is left unchanged. For `rollDice`, the stored command payload is the formula; the rolled total lives on the result and event so retries do not re-roll.

## What the companion site actually does

### Phase order (rules page, not enforced by code)

Ahead of time:

1. Agree on a game level.
2. Roll theme and warleader class, build the warleader, assign permanent items.

At the table:

1. Show warleaders.
2. Exploration: roll attacker and defender, draw 3 scenarios, alternating skill actions with the attacker first, defender chooses the scenario, then a reaction in which the defender acts once more and the attacker acts once more.
3. Secret recruitment, then finalize the warband at 120 XP including veterans.
4. Deployment, alternating, defender first.
5. Begin play. Roll initiative unless the scenario says otherwise.

The order-of-play timeline does not include a recovery step. The warband rules say a dead combatant rolls an injury, Medicine mentions a recovery-phase reroll, and `data/injuries.js` is a d12 table from "Perma Death" to "Bad Bruising". Recovery ordering stays unresolved.

### Randomizer

`js/squad-seed.js` rolls `Math.random` on the client: d20 against `data/themes.js` (20 themes) and d12 against `data/classes.js`. "Roll again" replaces the result and stores no history. A `theme` and `class` query string displays a result with no roll. Class 12 is the string `Alchemist?`. Nothing is server-authorized.

**M3 VTT decision:** theme/class rolls move to Cloud Functions (`rollArmySeed` / `rerollArmySeed`). "Roll again" is unlimited and **appends** to `rollHistory` (companion site still replaces with no history). Theme and class cannot be typed over. Class roll 12 remains the string `Alchemist?` until decided otherwise. Tables are copied into `fixtures/themes.json`.

### Armies and XP

`data/warband.js` lists relative CR costs from CR −4 (10 XP) through CR +3 (120 XP). The rules text says the budget is always 120 XP and that a level-X warband matches a severe encounter of that level. Theme eligibility in `data/themes.js` is prose, including subjective lines such as "buggy in vibe" and the Hive note to recruit with Nature or "lore bugs".

**M3 VTT decision:** account armies persist under `armies/{id}` (owner read). Theme eligibility uses versioned predicates in `fixtures/themes.json`, or `eligibilityMode: "manual"` when the companion prose is subjective (Hive, etc.). Filtering never invents membership. XP spend and recruitment remain M4.

### Scenarios and maps

`data/scenarios.js` has 15 PvP scenarios. Each has a `mapImage`, and each of those files exists under `gallery/scenarios/`. Every `battlefield.size` is the string `44" × 30"`. Deployment and rules text mix inches and feet. There is no `widthFt` / `heightFt`. The standee tool's print sizes (medium figure 1.0 inch on a 5-foot space) are a paper convention, not a committed battlefield scale. M1 does not assume that 44 by 30 inches equals 220 by 150 feet.

### Exploration tool

`/play/` shuffles scenario ids in the browser and saves the pool in `localStorage`. It does not roll attacker and defender, count actions, or hide information from an opponent.

### Skill actions

`data/skill-actions.js` is the path. Each row is prose for trained / expert / master / legendary. Several expert-and-above cells only say "Gain 2". Effects are not structured enough to execute. Survival is the row that reveals the enemy warband, with stronger ranks changing when that information appears. M1 does not run these actions.

### Campaigns and the enemy file

`data/campaigns.js` describes one co-op campaign, The Orcs, with seven mission ids. `coop/orcs/enemies.txt` is about 1.6 MB of JSON in a Pathfinder Dashboard shape. It is not empty. It is not an approved creature catalog: licensing, identity stability, and completeness are unverified.

**M3 VTT decision — Pathbuilder:** the only client input is the numeric **Pathbuilder 2e JSON ID** from Pathbuilder's Export JSON dialog (e.g. `488802`). The client never accepts a JSON file, pasted JSON, or a full URL. The function builds `https://pathbuilder2e.com/json.php?id={id}`, allowlists that host, fetches server-side, rate-limits, and rejects non-numeric / oversized ids. A copy of a real export lives at `fixtures/pathbuilder-sample.json` for offline tests. Emulator tests set `WARPATH_STUB_PATHBUILDER=1` because the public endpoint is often behind Cloudflare; real imports need network to pathbuilder2e.com. Never trust a client-supplied normalized block. Raw exports go to owner-only `warleaderExports/{id}` as `rawExportJson` (a JSON string — Pathbuilder nests arrays, which Firestore rejects); warleaders publish only battle-needed stats. Imported `class` and `level` must match the army's rolled class and level (case-insensitive). Missing weapons/skills stay missing with editable manual notes — never invent modifiers.

**M3 VTT decision — creature catalog:** AoN URLs are the stable key (`Monsters.aspx?ID=4123` → `aon-monster-4123`). Resolve against a **local cached JSON catalog** first (`fixtures/catalog/`). M3 does **not** scrape AoN HTML live (fragile + licensing). Seed includes Young Cloud Dragon (4123) plus enough entries to exercise theme filters. Missing catalog id → clear error. A bulk Foundry PF2e pack import is the intended expansion path only after ORC/OGL notices are added; out of scope for this pass. Weak/elite: if a derived block is not seeded, show "variant stats unavailable" and block auto-use rather than inventing adjustment math.

### Gallery

Warband and warleader images exist for a handful of themes (The Hunt, Cave Crawlers, Whispers Beyond, Greenskin). There is not a default miniature for all 20 themes.

### Deployment of the public site

Responses from warpathplaytest.com send `server: Vercel`. The repository has no `vercel.json`, package manifest, or Firebase config. Pages are root-absolute (`/styles.css`, `/rules/`). Local preview of that site is `python3 -m http.server 8080`, which is why this app's Firestore emulator uses port 8088 and its hosting emulator uses port 5050.

## Open items carried forward

| Topic | Needed before |
|---|---|
| Recruitment UX polish (roster cards, remove-from-warband) | Done enough for playtest |
| Whether `Alchemist?` stays the class-12 label | Later playtest |
| Foundry PF2e bulk bestiary import + ORC/OGL notices | Catalog expansion |
| Full weak / elite adjustment math | Later |
| Full injury-table automation (d12 order vs Medicine reroll) | Open — M5 uses host notes only |
| Deployment zone polygons from scenario metadata | Open — manual feet placement when absent |
| Live Pathbuilder fetch (Cloudflare) vs stub | Army creation (paste fallback) / ops |
| Production Firebase project, billing, and hosting next to Vercel | Before any deploy |
| Campaign enemy quantities | M7 |
| Whether invite codes should be host-only after both players have joined | M6, if codes start to matter socially |

## M3 data rules (summary)

Clients cannot write `armies`, `warleaders`, `warleaderExports`, or `creatures`. Owners read their armies, warleaders, and private exports. Signed-in users may read the creature catalog. `selectArmyForGame` requires membership, army `ready`, and exact level match with the room.

## M4 phase rules (summary)

Phases: `lobby` → `exploration` → `recruitment` → `deployment`. Armies lock on exploration start (snapshots). Host advances exploration where alternating-action length is unspecified. Automatable exploration skills: Deception/Intimidation/Diplomacy (scenario pool), Survival (disclosure flags), Arcana/Medicine/Nature/Occultism/Religion/Society (reroll token counts). Other skills become host-override effect tokens. Recruitment is owner-only under `games/{id}/privateRecruitment/{uid}`: add roster/inline units (statblock links), XP from unit level vs table level, budget **120**. No catalog checks / pending host resolve. Under-budget finalize requires host `allowUnderBudget`. Weak/elite stay blocked. Pathbuilder live fetch is often Cloudflare-blocked; `WARPATH_STUB_PATHBUILDER=1` stubs the sample export and **aligns class/level to the army** for local play (stats remain the sample fixture).

### Playtest notes (post-M4)

- Phase path works through deployment; recruitment is roster/inline unit picks with XP budget.
- Stub Pathbuilder imports produce incomplete stat blocks by design until a live fetch path exists.

### Priority shift (post-M4 playtest)

**Before further M5 map/deployment/recovery work**, prioritize robust army creation.

### Unit model (locked) — reference, don’t ingest bestiary

Do **not** pull full AoN/Foundry monster stat blocks into the VTT as the primary path. A durable **unit** is a lightweight object:

- `name` (required)
- `notes` (plain text, bounded)
- `battleHistory` (append-only summaries / links to past games — expand later)
- `statblockUrl` (AoN or other allowlisted link to the rules text; open externally or in a panel)
- `imageUrl` or theme-default art ref (optional; colored circle fallback)
- Plus bookkeeping the table already needs: `level` (for XP), `variant`, theme eligibility tags the user asserts, unit id, owner

Recruitment/XP need a **level** on the unit (player-entered), not scraped from AoN. Opening the statblock is the source of truth for combat adjudication (automate administration, not adjudication).

**Recruitment (simplified):** during the recruitment phase, players add units from their army roster (or quick-add name/level/statblockUrl). Each add spends XP from the relative-CR table against the 120 budget. No catalog creature load, no Recall Knowledge check, no `pendingHostResolve`. Duplicate roster `unitId`s in one warband are rejected. Catalog JSON remains optional army-builder helper data only.

### Pathbuilder warleader (locked)

Keep **Pathbuilder 2e JSON ID** as the primary input. Server fetch first. If the fetch fails (Cloudflare/HTML/network): show a **one-time paste of the Export JSON** (no file picker, no URL field). Normalize and validate class/level against the army as today; store raw export privately; publish battle-needed stats. Remove reliance on the class/level-aligning stub for interactive play once paste fallback exists (`WARPATH_STUB_PATHBUILDER` may remain for CI only).

Army-creation improvements (units as references + Pathbuilder paste fallback) are implemented: durable `units/{id}` docs, ID-then-paste warleader import, recruitment from roster/inline unit refs.

## M5 map timing (locked from playtest)

The battlefield map is **scenario-dependent**. It must not be chosen, locked, calibrated, or shown as the table background during lobby, exploration, or recruitment.

- **Until** `selectedScenarioId` is set (defender chooses from the pool): no scenario map in the VTT UI; no `widthFt`/`heightFt` calibration; fixture Baron’s Last Road must not pretreat as the session map.
- **When** the scenario is chosen: load that scenario’s `mapImage` / printed size from `fixtures/scenarios.json` (served under `site/gallery/scenarios/` (shared with the companion gallery)). Calibration and deployment happen after that.
- M2’s early Baron map was a technical-table prototype only; M5 replaces that with scenario-gated map load.

## M5 recovery (MVP)

Recovery is an explicit host-driven phase after combat bookkeeping. Host starts recovery; players (or host) set survived / injury note / remove-from-roster; host calls `commitRecovery` **once**. Account army patches use expected `army.revision` so mid-other-game edits are not silently overwritten. Full injury-table automation (d12 order, Medicine recovery-phase reroll) stays unresolved — host-entered notes only.
