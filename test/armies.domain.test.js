import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { DomainError, buildGame } = require("../functions/domain.js");
const {
  applyManualOverrides,
  applyRoll,
  assertWarleaderMatchesArmy,
  buildArmy,
  normalizePathbuilderBuild,
  parseAonUrlOrId,
  parsePathbuilderJsonId,
  pathbuilderFetchUrl,
  resolveCreature,
  selectArmyForGame,
  themeArtRef,
  PATHBUILDER_SAMPLE,
} = require("../functions/armies.js");

const owner = "owneruid1";

test("Pathbuilder JSON ID must be digits only", () => {
  assert.equal(parsePathbuilderJsonId("488802"), "488802");
  assert.throws(() => parsePathbuilderJsonId("https://pathbuilder2e.com/json.php?id=488802"), DomainError);
  assert.throws(() => parsePathbuilderJsonId("488802abc"), (error) => error.code === "invalid-argument");
  assert.throws(() => parsePathbuilderJsonId(""), DomainError);
  assert.match(pathbuilderFetchUrl("488802"), /^https:\/\/pathbuilder2e\.com\/json\.php\?id=488802$/);
});

test("roll history appends and clears warleader on reroll", () => {
  let army = buildArmy({ ownerUid: owner, name: "Cloud Guard", level: 10 });
  const first = applyRoll(army, { reroll: false, now: 1 });
  assert.equal(first.army.rollHistory.length, 1);
  assert.ok(first.army.themeId);
  assert.ok(first.army.rolledClassId);
  first.army.warleaderId = "wl1234567890";
  first.army.status = "ready";
  const second = applyRoll(first.army, { reroll: true, now: 2 });
  assert.equal(second.army.rollHistory.length, 2);
  assert.equal(second.army.warleaderId, null);
  assert.equal(second.army.status, "draft");
  assert.throws(() => applyRoll(army, { reroll: true }), (error) => error.code === "failed-precondition");
});

test("normalize Pathbuilder sample and reject class/level mismatch", () => {
  const normalized = normalizePathbuilderBuild(PATHBUILDER_SAMPLE);
  assert.equal(normalized.className, "Fighter");
  assert.equal(normalized.level, 1);
  assert.ok(normalized.missingFields.includes("weapons"));

  const army = {
    ...buildArmy({ ownerUid: owner, name: "Test", level: 1 }),
    themeId: "the-hunt",
    rolledClassId: "wizard",
  };
  assert.throws(
    () => assertWarleaderMatchesArmy(army, normalized),
    (error) => error.code === "failed-precondition" && /does not match rolled class/i.test(error.message)
  );

  const levelArmy = {
    ...buildArmy({ ownerUid: owner, name: "Test", level: 8 }),
    themeId: "the-hunt",
    rolledClassId: "fighter",
  };
  assert.throws(
    () => assertWarleaderMatchesArmy(levelArmy, normalized),
    (error) => error.code === "failed-precondition" && /does not match army level/i.test(error.message)
  );

  const okArmy = {
    ...buildArmy({ ownerUid: owner, name: "Test", level: 1 }),
    themeId: "the-hunt",
    rolledClassId: "fighter",
  };
  assert.doesNotThrow(() => assertWarleaderMatchesArmy(okArmy, normalized));
});

test("manual overrides never invent weapons modifiers", () => {
  const normalized = normalizePathbuilderBuild(PATHBUILDER_SAMPLE);
  const next = applyManualOverrides(normalized, { weaponsNote: "Longsword +6 1d8+3" });
  assert.equal(next.manualOverrides.weaponsNote, "Longsword +6 1d8+3");
  assert.ok(!next.missingFields.includes("weapons"));
  assert.throws(
    () => applyManualOverrides(normalized, { inventedBonus: 4 }),
    (error) => error.code === "invalid-argument"
  );
});

test("AoN URL maps to catalog id including Young Cloud Dragon 4123", () => {
  assert.deepEqual(parseAonUrlOrId("https://2e.aonprd.com/Monsters.aspx?ID=4123"), {
    kind: "id",
    id: "aon-monster-4123",
  });
  const resolved = resolveCreature({ query: "https://2e.aonprd.com/Monsters.aspx?ID=4123" });
  assert.equal(resolved.creature.id, "aon-monster-4123");
  assert.equal(resolved.creature.name, "Young Cloud Dragon");
  assert.equal(resolved.blocked, false);

  const weak = resolveCreature({
    query: "aon-monster-4123",
    variant: "weak",
  });
  assert.equal(weak.blocked, true);
  assert.match(weak.variantReason, /not finalized|unavailable/i);

  const themed = resolveCreature({
    query: "aon-monster-4123",
    themeId: "draconic-vanguard",
  });
  assert.equal(themed.eligibility.eligible, true);

  assert.throws(
    () => resolveCreature({ query: "https://2e.aonprd.com/Monsters.aspx?ID=999999" }),
    (error) => error.code === "not-found"
  );
});

test("selectArmy rejects level mismatch and non-ready armies", () => {
  const game = buildGame({ hostUid: owner, displayName: "Ada", level: 6 });
  const readyArmy = {
    id: "armyabcdefgh",
    ownerUid: owner,
    name: "Sixth",
    level: 8,
    status: "ready",
    themeId: "the-hunt",
    rolledClassId: "fighter",
  };
  assert.throws(
    () => selectArmyForGame(game, readyArmy, { uid: owner }),
    (error) => error.code === "failed-precondition" && /does not match room level/i.test(error.message)
  );

  const draft = { ...readyArmy, level: 6, status: "draft" };
  assert.throws(
    () => selectArmyForGame(game, draft, { uid: owner }),
    (error) => error.code === "failed-precondition" && /ready/i.test(error.message)
  );

  const ok = selectArmyForGame(game, { ...readyArmy, level: 6 }, { uid: owner });
  assert.equal(ok.game.members[owner].armyId, "armyabcdefgh");
  assert.equal(ok.event.type, "selectArmy");
});

test("missing theme art falls back to color circle", () => {
  const art = themeArtRef("the-hive");
  assert.equal(art.kind, "color");
  assert.ok(art.color);
});
