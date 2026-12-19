import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { DomainError, applyCommandToState, buildGame, joinLobby } = require("../functions/domain.js");
const {
  beginCombat,
  chooseScenario,
  commitRecovery,
  deployUnit,
  emptyPrivateRecruitment,
  finalizeRecruitment,
  hostAdvanceExploration,
  lockArmiesAndStartExploration,
  setDeploymentReady,
  setRecruitmentReady,
  setRecoveryOutcome,
  startRecovery,
} = require("../functions/phases.js");

const host = "hostuid01";
const guest = "guestuid1";

function snapshots() {
  return {
    [host]: {
      armyId: "armyhost0001",
      name: "Host Army",
      level: 1,
      themeId: "the-hunt",
      rolledClassId: "fighter",
      warleader: {
        warleaderId: "wlhost",
        normalizedStats: { name: "Ada", hp: 20, sizeName: "Medium" },
      },
    },
    [guest]: {
      armyId: "armyguest0001",
      name: "Guest Army",
      level: 1,
      themeId: "draconic-vanguard",
      rolledClassId: "wizard",
      warleader: {
        warleaderId: "wlguest",
        normalizedStats: { name: "Bea", hp: 16, sizeName: "Medium" },
      },
    },
  };
}

function toDeployment() {
  let game = buildGame({ hostUid: host, displayName: "Ada", level: 1 });
  game = joinLobby(game, { uid: guest, displayName: "Bea" }).game;
  game.members[host].armyId = "armyhost0001";
  game.members[guest].armyId = "armyguest0001";
  game = lockArmiesAndStartExploration(game, {
    snapshotsByUid: snapshots(),
    actorUid: host,
  }).game;
  game.attackerUid = host;
  game.defenderUid = guest;
  game = hostAdvanceExploration(game, { uid: host, to: "chooseScenario" }).game;
  game = chooseScenario(game, { uid: guest, scenarioId: game.scenarioPool[0] }).game;
  game = hostAdvanceExploration(game, { uid: host, to: "recruitment" }).game;
  let hostPriv = setRecruitmentReady(emptyPrivateRecruitment(host), { ready: true });
  let guestPriv = setRecruitmentReady(emptyPrivateRecruitment(guest), { ready: true });
  // warleaders still create units on finalize
  game = finalizeRecruitment(game, { [host]: hostPriv, [guest]: guestPriv }, {
    uid: host,
    allowUnderBudget: true,
  }).game;
  return game;
}

test("chooseScenario attaches scenario map; lobby has none", () => {
  const bare = buildGame({ hostUid: host, displayName: "Ada", level: 1 });
  assert.equal(bare.map, null);
  const game = toDeployment();
  assert.ok(game.map?.id);
  assert.match(game.map.mapImage, /^\/gallery\/scenarios\//);
  assert.equal(game.map.widthFt, null);
});

test("deploy requires calibration; defender deploys first; recovery commits once", () => {
  let game = toDeployment();
  const guestWl = game.warbands["1"].units.find((u) => u.isWarleader);
  assert.throws(
    () => deployUnit(game, { uid: guest, unitId: guestWl.unitId, xFt: 10, yFt: 10 }),
    (error) => error.code === "failed-precondition"
  );

  game = applyCommandToState(game, {
    uid: host,
    type: "setMapCalibration",
    expectedRevision: game.revision,
    canonical: { widthFt: 220, heightFt: 150 },
  }).game;
  const { ensureDeploymentTrays } = require("../functions/phases.js");
  game = ensureDeploymentTrays(game);
  assert.equal(game.markers[guestWl.unitId].onTray, true);
  assert.equal(game.markers[guestWl.unitId].deployed, false);

  assert.throws(
    () => deployUnit(game, { uid: host, unitId: game.warbands["0"].units[0].unitId, xFt: 40, yFt: 40 }),
    (error) => error.code === "failed-precondition"
  );
  assert.throws(
    () => deployUnit(game, { uid: guest, unitId: guestWl.unitId, xFt: 215, yFt: 40 }),
    (error) => error.code === "failed-precondition" && /tray/i.test(error.message)
  );

  const deployed = deployUnit(game, {
    uid: guest,
    unitId: guestWl.unitId,
    xFt: 80,
    yFt: 40,
  });
  game = deployed.game;
  assert.equal(game.markers[guestWl.unitId].xFt, 80);
  assert.equal(game.markers[guestWl.unitId].deployed, true);
  assert.equal(game.markers[guestWl.unitId].onTray, false);
  assert.equal(game.deployment.activeUid, host);

  game = setDeploymentReady(game, { uid: host, ready: true }).game;
  game = setDeploymentReady(game, { uid: guest, ready: true }).game;
  game = beginCombat(game, { uid: host }).game;
  assert.equal(game.phase, "combat");

  game = startRecovery(game, { uid: host }).game;
  assert.equal(game.phase, "recovery");
  game = setRecoveryOutcome(game, {
    uid: guest,
    unitId: guestWl.unitId,
    survived: false,
    injuryNote: "Downed",
    removeFromRoster: true,
  }).game;

  const committed = commitRecovery(game, { uid: host });
  assert.equal(committed.game.phase, "completed");
  assert.equal(committed.game.recovery.committed, true);
  const guestArmyId = snapshots()[guest].armyId;
  const guestPatch = committed.rosterPatches[guestArmyId];
  assert.ok(guestPatch);
  assert.equal(guestPatch.removals.length, 1);
  assert.equal(guestPatch.removals[0].unitId, guestWl.unitId);
  assert.equal(guestPatch.removals[0].reason, "removed");
  assert.equal(guestPatch.notes.length, 0);
  assert.throws(() => commitRecovery(committed.game, { uid: host }), DomainError);
});
