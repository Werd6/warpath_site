import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { DomainError, buildGame, joinLobby } = require("../functions/domain.js");
const {
  applyExplorationAction,
  chooseScenario,
  discardScenariosFromPool,
  drawScenariosToPool,
  emptyPrivateRecruitment,
  finalizeRecruitment,
  hostAdvanceExploration,
  lockArmiesAndStartExploration,
  recruitAttempt,
  setRecruitmentReady,
  xpCostForCreature,
  BUDGET_XP,
} = require("../functions/phases.js");

const host = "hostuid01";
const guest = "guestuid1";

function twoPlayerLobby() {
  let game = buildGame({ hostUid: host, displayName: "Ada", level: 1 });
  game = joinLobby(game, { uid: guest, displayName: "Bea" }).game;
  game.members[host].armyId = "armyhost0001";
  game.members[guest].armyId = "armyguest0001";
  return game;
}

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
        classId: "fighter",
        className: "Fighter",
        level: 1,
        normalizedStats: {
          name: "Ada",
          className: "Fighter",
          level: 1,
          hp: 20,
          skills: { nature: { modifier: 40 }, society: { modifier: 5 } },
          skillProficiencies: { deception: 2, diplomacy: 2, intimidation: 2, survival: 2 },
        },
      },
      art: { kind: "color", color: "#6b4c2a" },
    },
    [guest]: {
      armyId: "armyguest0001",
      name: "Guest Army",
      level: 1,
      themeId: "draconic-vanguard",
      rolledClassId: "wizard",
      warleader: {
        warleaderId: "wlguest",
        classId: "wizard",
        className: "Wizard",
        level: 1,
        normalizedStats: {
          name: "Bea",
          className: "Wizard",
          level: 1,
          hp: 16,
          skills: {},
          skillProficiencies: { deception: 2 },
        },
      },
      art: { kind: "color", color: "#5a3d6b" },
    },
  };
}

test("illegal phase jumps are rejected", () => {
  const game = twoPlayerLobby();
  assert.throws(
    () => chooseScenario(game, { uid: guest, scenarioId: "barons-last-road" }),
    (error) => error.code === "failed-precondition"
  );
});

test("lock starts exploration with pool of 3 and attacker/defender", () => {
  const locked = lockArmiesAndStartExploration(twoPlayerLobby(), {
    snapshotsByUid: snapshots(),
    actorUid: host,
  });
  assert.equal(locked.game.phase, "exploration");
  assert.equal(locked.game.scenarioPool.length, 3);
  assert.ok(locked.game.attackerUid === host || locked.game.attackerUid === guest);
  assert.notEqual(locked.game.attackerUid, locked.game.defenderUid);
});

test("either player can freely discard and draw scenarios before choice", () => {
  let game = lockArmiesAndStartExploration(twoPlayerLobby(), {
    snapshotsByUid: snapshots(),
    actorUid: host,
  }).game;
  game.attackerUid = host;
  game.defenderUid = guest;
  const discardId = game.scenarioPool[0];
  const deckBefore = game.scenarioDeck.length;

  game = discardScenariosFromPool(game, {
    uid: guest,
    scenarioIds: [discardId],
  }).game;
  assert.equal(game.scenarioPool.includes(discardId), false);
  assert.equal(game.scenarioDiscard.includes(discardId), true);
  assert.equal(game.scenarioPool.length, 2);

  game = drawScenariosToPool(game, { uid: host, count: 1 }).game;
  assert.equal(game.scenarioPool.length, 3);
  assert.equal(game.scenarioDeck.length, deckBefore - 1);

  game = hostAdvanceExploration(game, { uid: host, to: "chooseScenario" }).game;
  game = chooseScenario(game, { uid: guest, scenarioId: game.scenarioPool[0] }).game;
  assert.throws(
    () =>
      discardScenariosFromPool(game, {
        uid: host,
        scenarioIds: [game.selectedScenarioId],
      }),
    (error) => error.code === "failed-precondition"
  );
  assert.throws(
    () => drawScenariosToPool(game, { uid: guest, count: 1 }),
    (error) => error.code === "failed-precondition"
  );
});

test("attacker deception discards from pool; overspend XP rejected", () => {
  let game = lockArmiesAndStartExploration(twoPlayerLobby(), {
    snapshotsByUid: snapshots(),
    actorUid: host,
  }).game;
  // Force host as attacker for determinism
  game.attackerUid = host;
  game.defenderUid = guest;
  game.exploration.activeUid = host;

  const discardId = game.scenarioPool[0];
  const acted = applyExplorationAction(game, {
    uid: host,
    skill: "deception",
    rank: "trained",
    discardIds: [discardId],
  });
  assert.equal(acted.game.scenarioPool.includes(discardId), false);
  assert.equal(acted.game.scenarioDiscard.includes(discardId), true);

  game = hostAdvanceExploration(acted.game, { uid: host, to: "chooseScenario" }).game;
  game = chooseScenario(game, { uid: guest, scenarioId: game.scenarioPool[0] }).game;
  assert.ok(game.map);
  assert.equal(game.map.id, game.selectedScenarioId);
  assert.match(game.map.mapImage, /^\/gallery\/scenarios\//);
  game = hostAdvanceExploration(game, { uid: host, to: "recruitment" }).game;
  assert.equal(game.phase, "recruitment");

  assert.equal(xpCostForCreature(1, 1), 40);
  assert.equal(BUDGET_XP, 120);

  let priv = emptyPrivateRecruitment(host);
  assert.throws(
    () => recruitAttempt(game, priv, { uid: host, creatureId: "aon-monster-4123" }),
    (error) => error.code === "invalid-argument"
  );
  assert.throws(
    () =>
      recruitAttempt(game, priv, {
        uid: host,
        unit: { name: "Young Cloud Dragon", level: 10 },
      }),
    (error) => error.code === "failed-precondition"
  );

  const first = recruitAttempt(game, priv, {
    uid: host,
    unit: { id: "unitwolf0001", name: "Wolf", level: 1 },
  });
  assert.equal(first.result.success, true);
  priv = first.privateDoc;
  assert.equal(priv.xpUsed, 40);

  priv = recruitAttempt(game, priv, {
    uid: host,
    unit: { id: "unitwolf0002", name: "Wolf", level: 1 },
  }).privateDoc;
  priv = recruitAttempt(game, priv, {
    uid: host,
    unit: { id: "unitwolf0003", name: "Wolf", level: 1 },
  }).privateDoc;
  assert.throws(
    () =>
      recruitAttempt(game, priv, {
        uid: host,
        unit: { id: "unitwolf0004", name: "Wolf", level: 1 },
      }),
    (error) => error.code === "failed-precondition" && /budget/i.test(error.message)
  );
});

test("roster recruit finalize under budget requires host", () => {
  let game = lockArmiesAndStartExploration(twoPlayerLobby(), {
    snapshotsByUid: snapshots(),
    actorUid: host,
  }).game;
  game.attackerUid = host;
  game.defenderUid = guest;
  game = hostAdvanceExploration(game, { uid: host, to: "chooseScenario" }).game;
  game = chooseScenario(game, { uid: guest, scenarioId: game.scenarioPool[0] }).game;
  game = hostAdvanceExploration(game, { uid: host, to: "recruitment" }).game;

  let hostPriv = emptyPrivateRecruitment(host);
  hostPriv = recruitAttempt(game, hostPriv, {
    uid: host,
    unit: {
      id: "unithostwolf1",
      name: "Wolf",
      level: 1,
      statblockUrl: "https://2e.aonprd.com/Monsters.aspx?ID=1",
    },
  }).privateDoc;
  hostPriv = setRecruitmentReady(hostPriv, { ready: true });

  let guestPriv = emptyPrivateRecruitment(guest);
  guestPriv = recruitAttempt(game, guestPriv, {
    uid: guest,
    unit: { id: "unitguestkob1", name: "Kobold Warrior", level: 1 },
  }).privateDoc;
  guestPriv = setRecruitmentReady(guestPriv, { ready: true });

  assert.throws(
    () =>
      finalizeRecruitment(game, { [host]: hostPriv, [guest]: guestPriv }, {
        uid: guest,
        allowUnderBudget: false,
      }),
    (error) => error.code === "failed-precondition"
  );

  const done = finalizeRecruitment(
    game,
    { [host]: hostPriv, [guest]: guestPriv },
    { uid: host, allowUnderBudget: true }
  );
  assert.equal(done.game.phase, "deployment");
  assert.ok(done.game.warbands["0"]);
  assert.deepEqual(done.game.markers, {});
  assert.equal(done.game.deployment.activeUid, guest);
});
