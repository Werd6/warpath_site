import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { DomainError, buildGame, joinLobby } = require("../functions/domain.js");
const {
  assertOwnerSheetPdfPath,
  assertWarleaderMatchesArmy,
  buildArmy,
  buildPdfOnlyNormalized,
  buildUnit,
  normalizeStatblockUrl,
  parsePathbuilderExportBody,
  normalizePathbuilderBuild,
  PATHBUILDER_SAMPLE,
  patchUnit,
} = require("../functions/armies.js");
const {
  buildArmySnapshot,
  chooseScenario,
  emptyPrivateRecruitment,
  hostAdvanceExploration,
  lockArmiesAndStartExploration,
  recruitAttempt,
  removeRecruit,
  resolveRecruitCheck,
} = require("../functions/phases.js");

const owner = "owneruid01";
const host = "hostuid01";
const guest = "guestuid1";

test("normalize AoN statblock URL and reject non-AoN", () => {
  assert.equal(
    normalizeStatblockUrl("https://2e.aonprd.com/Monsters.aspx?ID=4123"),
    "https://2e.aonprd.com/Monsters.aspx?ID=4123"
  );
  assert.equal(
    normalizeStatblockUrl("https://2e.aonprd.com/NPCs.aspx?ID=3025"),
    "https://2e.aonprd.com/NPCs.aspx?ID=3025"
  );
  assert.equal(
    normalizeStatblockUrl("https://2e.aonprd.com/Monsters.aspx?ID=4388&Weak=true&NoRedirect=1"),
    "https://2e.aonprd.com/Monsters.aspx?ID=4388&Weak=true&NoRedirect=1"
  );
  assert.equal(
    normalizeStatblockUrl("https://2e.aonprd.com/Monsters.aspx?ID=4388&Elite=true&NoRedirect=1"),
    "https://2e.aonprd.com/Monsters.aspx?ID=4388&Elite=true&NoRedirect=1"
  );
  assert.equal(
    normalizeStatblockUrl("https://2e.aonprd.com/Monsters.aspx?ID=4388", "weak"),
    "https://2e.aonprd.com/Monsters.aspx?ID=4388&Weak=true&NoRedirect=1"
  );
  assert.throws(() => normalizeStatblockUrl("https://example.com/foo"), DomainError);
  assert.throws(() => normalizeStatblockUrl("https://2e.aonprd.com/Spells.aspx?ID=1"), DomainError);
  assert.equal(normalizeStatblockUrl(""), null);
});

test("buildUnit accepts creature levels −1 and 0", () => {
  const zero = buildUnit({
    ownerUid: owner,
    armyId: "armyABCDEF12",
    name: "Goblin",
    level: 0,
  });
  assert.equal(zero.level, 0);
  const neg = buildUnit({
    ownerUid: owner,
    armyId: "armyABCDEF12",
    name: "House Drake",
    level: -1,
  });
  assert.equal(neg.level, -1);
  assert.throws(
    () => buildUnit({ ownerUid: owner, armyId: "armyABCDEF12", name: "X", level: -2 }),
    DomainError
  );
});

test("buildUnit stores size footprint for the mini", () => {
  const large = buildUnit({
    ownerUid: owner,
    armyId: "armyABCDEF12",
    name: "Ogre",
    level: 3,
    size: "Large",
  });
  assert.equal(large.size, "Large");
  assert.equal(large.baseSizeFt, 10);
  const patched = patchUnit(large, { size: "Huge" });
  assert.equal(patched.size, "Huge");
  assert.equal(patched.baseSizeFt, 15);
});

test("buildUnit stores reference fields without inventing stats", () => {
  const unit = buildUnit({
    ownerUid: owner,
    armyId: "armyABCDEF12",
    name: "Wolf",
    level: 1,
    notes: "Pack hunter",
    statblockUrl: "https://2e.aonprd.com/Monsters.aspx?ID=1",
  });
  assert.equal(unit.name, "Wolf");
  assert.equal(unit.level, 1);
  assert.equal(unit.statblockUrl, "https://2e.aonprd.com/Monsters.aspx?ID=1");
  assert.equal(unit.hp, undefined);
  assert.throws(
    () => buildUnit({ ownerUid: owner, armyId: "armyABCDEF12", name: "Elite", level: 1, variant: "elite" }),
    DomainError
  );
});

test("paste Pathbuilder export validates shape and class/level", () => {
  const pasted = parsePathbuilderExportBody(JSON.stringify(PATHBUILDER_SAMPLE));
  const normalized = normalizePathbuilderBuild(pasted);
  assert.equal(normalized.className, "Fighter");
  assert.throws(() => parsePathbuilderExportBody("{not json"), DomainError);
  assert.throws(() => parsePathbuilderExportBody(JSON.stringify({ success: true })), DomainError);

  const army = {
    ...buildArmy({ ownerUid: owner, name: "Test", level: 1 }),
    themeId: "the-hunt",
    rolledClassId: "fighter",
  };
  assert.doesNotThrow(() => assertWarleaderMatchesArmy(army, normalized));
});

test("PDF-only warleader helpers and snapshot sheet flags", () => {
  const pdfNorm = buildPdfOnlyNormalized({ name: "Ada", className: "Fighter", level: 1 });
  assert.equal(pdfNorm.source, "pdf");
  assert.equal(pdfNorm.name, "Ada");
  assert.ok(pdfNorm.missingFields.includes("hp"));

  assert.equal(
    assertOwnerSheetPdfPath("owneruid01", "warleaderABCDEF", "warleaderSheets/owneruid01/warleaderABCDEF.pdf"),
    "warleaderSheets/owneruid01/warleaderABCDEF.pdf"
  );
  assert.throws(
    () => assertOwnerSheetPdfPath("owneruid01", "warleaderABCDEF", "warleaderSheets/other/warleaderABCDEF.pdf"),
    DomainError
  );

  const army = {
    id: "armyABCDEF12",
    name: "Test",
    level: 1,
    themeId: "the-hunt",
    rolledClassId: "fighter",
  };
  const snap = buildArmySnapshot(army, {
    id: "warleaderABCDEF",
    classId: "fighter",
    className: "Fighter",
    level: 1,
    hasRawExport: true,
    sheetPdfPath: "warleaderSheets/owneruid01/warleaderABCDEF.pdf",
    normalizedStats: pdfNorm,
  });
  assert.equal(snap.warleader.hasFullSheet, true);
  assert.equal(snap.warleader.hasSheetPdf, true);
  assert.equal(snap.warleader.pathbuilderJsonId, null);
});

test("recruit from unit uses entered level for XP", () => {
  let game = buildGame({ hostUid: host, displayName: "Ada", level: 1 });
  game = joinLobby(game, { uid: guest, displayName: "Bea" }).game;
  game.members[host].armyId = "armyhost0001";
  game.members[guest].armyId = "armyguest0001";
  const snapshots = {
    [host]: {
      armyId: "armyhost0001",
      name: "H",
      level: 1,
      themeId: "the-hunt",
      rolledClassId: "fighter",
      warleader: {
        warleaderId: "wlh",
        normalizedStats: { name: "Ada", skills: { nature: { modifier: 40 } } },
      },
    },
    [guest]: {
      armyId: "armyguest0001",
      name: "G",
      level: 1,
      themeId: "draconic-vanguard",
      rolledClassId: "wizard",
      warleader: { warleaderId: "wlg", normalizedStats: { name: "Bea", skills: {} } },
    },
  };
  game = lockArmiesAndStartExploration(game, { snapshotsByUid: snapshots, actorUid: host }).game;
  game.attackerUid = host;
  game.defenderUid = guest;
  game = hostAdvanceExploration(game, { uid: host, to: "chooseScenario" }).game;
  game = chooseScenario(game, { uid: guest, scenarioId: game.scenarioPool[0] }).game;
  game = hostAdvanceExploration(game, { uid: host, to: "recruitment" }).game;

  let priv = emptyPrivateRecruitment(host);
  const outcome = recruitAttempt(game, priv, {
    uid: host,
    unit: {
      id: "unitABCDEF12",
      name: "Wolf",
      level: 1,
      statblockUrl: "https://2e.aonprd.com/Monsters.aspx?ID=1",
    },
  });
  assert.equal(outcome.result.status, "recruited");
  assert.equal(outcome.result.success, true);
  priv = outcome.privateDoc;
  assert.equal(priv.xpUsed, 40);
  assert.equal(priv.recruits[0].creatureName, "Wolf");
  assert.equal(priv.recruits[0].accountUnitId, "unitABCDEF12");
  assert.equal(priv.recruits[0].statblockUrl, "https://2e.aonprd.com/Monsters.aspx?ID=1");
  assert.throws(
    () =>
      recruitAttempt(game, priv, {
        uid: host,
        unit: { id: "unitABCDEF12", name: "Wolf", level: 1 },
      }),
    (error) => error.code === "failed-precondition" && /already/i.test(error.message)
  );
  const removed = removeRecruit(game, priv, {
    uid: host,
    unitId: outcome.result.unitId,
  });
  assert.equal(removed.result.removed, true);
  assert.equal(removed.privateDoc.xpUsed, 0);
  assert.equal(removed.privateDoc.recruits.length, 0);
  assert.throws(() => resolveRecruitCheck(), (error) => error.code === "failed-precondition");
});

test("patchUnit updates notes and revision", () => {
  const unit = buildUnit({
    ownerUid: owner,
    armyId: "armyABCDEF12",
    name: "Wolf",
    level: 1,
  });
  const next = patchUnit(unit, { notes: "Updated" });
  assert.equal(next.notes, "Updated");
  assert.equal(next.revision, 1);
});
