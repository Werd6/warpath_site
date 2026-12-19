"use strict";

const { randomBytes, randomInt } = require("crypto");
const { readFileSync } = require("fs");
const path = require("path");
const {
  DomainError,
  DEPLOY_TRAY_DEPTH_FT,
  isOnDeploymentTray,
} = require("./domain");
const { CATALOG, themeArtRef, applyStatblockVariant } = require("./armies");

const FIXTURES = path.join(__dirname, "fixtures");
const SCENARIOS = JSON.parse(readFileSync(path.join(FIXTURES, "scenarios.json"), "utf8"));
const XP_COSTS = JSON.parse(readFileSync(path.join(FIXTURES, "xp-costs.json"), "utf8"));
const SKILL_ACTIONS = JSON.parse(
  readFileSync(path.join(FIXTURES, "skill-actions.json"), "utf8")
);

const PHASES = ["lobby", "exploration", "recruitment", "deployment", "combat", "recovery", "completed"];
const PHASE_SET = new Set(PHASES);
const PROF_RANKS = ["untrained", "trained", "expert", "master", "legendary"];
const POOL_SKILLS = new Set(["deception", "intimidation", "diplomacy"]);
const REROLL_SKILLS = new Set([
  "arcana",
  "medicine",
  "nature",
  "occultism",
  "religion",
  "society",
]);
const BUDGET_XP = XP_COSTS.budgetXp || 120;
const INITIAL_DRAW = 3;

const SCENARIO_BY_ID = new Map(SCENARIOS.scenarios.map((s) => [s.id, s]));
const XP_BY_CR = new Map(XP_COSTS.relativeCr.map((row) => [row.cr, row.xp]));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertPhase(game, expected) {
  if (game.phase !== expected) {
    throw new DomainError(
      "failed-precondition",
      `This action requires phase "${expected}" (current: "${game.phase}").`
    );
  }
}

function assertMember(game, uid) {
  // domain.memberOrThrow may not be exported - inline
  const member = game.members && game.members[uid];
  if (!member || !Array.isArray(game.memberUids) || !game.memberUids.includes(uid)) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }
  return member;
}

function shuffle(ids) {
  const deck = ids.slice();
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function scenarioIds() {
  return SCENARIOS.scenarios.map((s) => s.id);
}

function xpCostForCreature(creatureLevel, gameLevel) {
  if (!Number.isInteger(creatureLevel) || !Number.isInteger(gameLevel)) {
    throw new DomainError("invalid-argument", "Creature and game levels must be integers.");
  }
  const cr = creatureLevel - gameLevel;
  if (!XP_BY_CR.has(cr)) {
    throw new DomainError(
      "failed-precondition",
      `Relative CR ${cr >= 0 ? `+${cr}` : String(cr)} is outside the Warpath XP table (−4…+3).`
    );
  }
  return XP_BY_CR.get(cr);
}

function proficiencyRank(profValue) {
  if (profValue == null || !Number.isInteger(profValue) || profValue <= 0) return "untrained";
  // Pathbuilder stores proficiency as 0/2/4/6/8 style bonuses at level 1 table.
  if (profValue >= 8) return "legendary";
  if (profValue >= 6) return "master";
  if (profValue >= 4) return "expert";
  if (profValue >= 2) return "trained";
  return "untrained";
}

function poolOpsForRank(rank) {
  if (rank === "legendary") return 5;
  if (rank === "master") return 3;
  if (rank === "expert") return 2;
  if (rank === "trained") return 1;
  return 0;
}

function rerollTokenCount(rank) {
  if (rank === "legendary") return 5;
  if (rank === "master") return 3;
  if (rank === "expert") return 2;
  if (rank === "trained") return 1;
  return 0;
}

function skillModFromSnapshot(snapshot, skill) {
  const key = String(skill || "").toLowerCase();
  const skills = snapshot?.warleader?.normalizedStats?.skills;
  if (!skills || typeof skills !== "object") return null;
  const entry = skills[key];
  if (entry == null) return null;
  if (typeof entry === "number" && Number.isInteger(entry)) return entry;
  if (typeof entry === "object" && Number.isInteger(entry.modifier)) return entry.modifier;
  return null;
}

function skillProfFromSnapshot(snapshot, skill) {
  const key = String(skill || "").toLowerCase();
  const skills = snapshot?.warleader?.normalizedStats?.skills;
  if (skills && typeof skills[key] === "object" && skills[key].proficiency != null) {
    return proficiencyRank(skills[key].proficiency);
  }
  const profs = snapshot?.warleader?.normalizedStats?.skillProficiencies;
  if (profs && Number.isInteger(profs[key])) return proficiencyRank(profs[key]);
  // Fall back to Pathbuilder top-level proficiencies map if present on snapshot
  const raw = snapshot?.warleader?.normalizedStats?.proficiencies;
  if (raw && Number.isInteger(raw[key])) return proficiencyRank(raw[key]);
  return "untrained";
}

function bothArmiesSelected(game) {
  if (!Array.isArray(game.memberUids) || game.memberUids.length < 2) return false;
  return game.memberUids.every((uid) => {
    const m = game.members[uid];
    return m && m.armyId;
  });
}

function buildArmySnapshot(army, warleader) {
  const stats = warleader?.normalizedStats || null;
  const hasSheetPdf = Boolean(warleader?.sheetPdfPath);
  const hasFullSheet = Boolean(warleader?.hasRawExport) || hasSheetPdf;
  return {
    armyId: army.id || army.armyId,
    name: army.name,
    level: army.level,
    themeId: army.themeId,
    rolledClassId: army.rolledClassId,
    catalogVersion: army.catalogVersion || CATALOG.catalogVersion,
    warleader: warleader
      ? {
          warleaderId: warleader.id || null,
          classId: warleader.classId || army.rolledClassId,
          className: warleader.className || stats?.className || null,
          level: warleader.level || stats?.level || army.level,
          imageUrl: warleader.imageUrl || null,
          notes: warleader.notes || "",
          hasAnimalCompanion: Boolean(warleader.hasAnimalCompanion),
          pathbuilderJsonId: warleader.pathbuilderJsonId || null,
          hasFullSheet,
          hasSheetPdf,
          normalizedStats: stats,
        }
      : null,
    art: themeArtRef(army.themeId),
  };
}

function drawFromDeck(deck, count) {
  const nextDeck = deck.slice();
  const drawn = [];
  for (let i = 0; i < count; i += 1) {
    if (!nextDeck.length) break;
    drawn.push(nextDeck.shift());
  }
  return { deck: nextDeck, drawn };
}

function lockArmiesAndStartExploration(game, { snapshotsByUid, actorUid }) {
  assertPhase(game, "lobby");
  assertMember(game, actorUid);
  if (game.level == null) {
    throw new DomainError("failed-precondition", "Set the room level before locking armies.");
  }
  if (!bothArmiesSelected(game)) {
    throw new DomainError(
      "failed-precondition",
      "Both players must select a ready army before exploration."
    );
  }
  for (const uid of game.memberUids) {
    if (!snapshotsByUid[uid]) {
      throw new DomainError("failed-precondition", "Missing army snapshot for a seat.");
    }
  }

  const next = clone(game);
  const uids = next.memberUids.slice();
  const attackerIndex = randomInt(0, 2);
  const attackerUid = uids[attackerIndex];
  const defenderUid = uids[1 - attackerIndex];
  const deck = shuffle(scenarioIds());
  const { deck: remaining, drawn } = drawFromDeck(deck, INITIAL_DRAW);
  if (drawn.length < INITIAL_DRAW) {
    throw new DomainError("internal", "Scenario deck is too small.");
  }

  next.phase = "exploration";
  next.attackerUid = attackerUid;
  next.defenderUid = defenderUid;
  next.scenarioDeck = remaining;
  next.scenarioPool = drawn;
  next.scenarioDiscard = [];
  next.selectedScenarioId = null;
  next.armySnapshots = {};
  for (const uid of uids) {
    next.armySnapshots[uid] = snapshotsByUid[uid];
  }
  next.exploration = {
    stage: "actions", // actions | chooseScenario | reactionDefender | reactionAttacker | done
    activeUid: attackerUid,
    actionCount: 0,
    reactionDefenderDone: false,
    reactionAttackerDone: false,
    effectTokens: [],
    disclosure: {},
  };
  next.warbands = next.warbands || {};
  next.revision += 1;

  return {
    game: next,
    event: {
      actorUid,
      type: "lockArmiesAndStartExploration",
      payload: {
        attackerUid,
        defenderUid,
        scenarioPool: drawn.slice(),
        poolSize: drawn.length,
      },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function findSkillAction(skill) {
  const key = String(skill || "").toLowerCase();
  return SKILL_ACTIONS.actions.find((row) => row.skills.includes(key)) || null;
}

function applyExplorationAction(game, { uid, skill, rank: requestedRank, discardIds }) {
  assertPhase(game, "exploration");
  const member = assertMember(game, uid);
  const expl = game.exploration;
  if (!expl || expl.stage === "done") {
    throw new DomainError("failed-precondition", "Exploration actions are closed.");
  }
  if (expl.stage === "chooseScenario") {
    throw new DomainError("failed-precondition", "Defender must choose a scenario first.");
  }
  if (expl.stage === "actions" && expl.activeUid !== uid) {
    throw new DomainError("failed-precondition", "It is not your exploration turn.");
  }
  if (expl.stage === "reactionDefender" && uid !== game.defenderUid) {
    throw new DomainError("failed-precondition", "Only the defender may take this reaction.");
  }
  if (expl.stage === "reactionAttacker" && uid !== game.attackerUid) {
    throw new DomainError("failed-precondition", "Only the attacker may take this reaction.");
  }

  const skillKey = String(skill || "").toLowerCase();
  const action = findSkillAction(skillKey);
  if (!action) {
    throw new DomainError("invalid-argument", `Unknown exploration skill "${skill}".`);
  }

  const snapshot = game.armySnapshots?.[uid];
  const derivedRank = skillProfFromSnapshot(snapshot, skillKey);
  let rank = requestedRank ? String(requestedRank).toLowerCase() : derivedRank;
  if (!PROF_RANKS.includes(rank)) {
    throw new DomainError("invalid-argument", "rank must be trained/expert/master/legendary.");
  }
  if (rank === "untrained") {
    throw new DomainError(
      "failed-precondition",
      "Exploration skill actions require at least trained proficiency (or host-set rank)."
    );
  }

  const next = clone(game);
  const nextExpl = next.exploration;
  const isAttacker = uid === next.attackerUid;
  let detail = { skill: skillKey, rank, automation: action.automation };

  if (action.automation === "scenario-pool") {
    const ops = poolOpsForRank(rank);
    if (ops < 1) {
      throw new DomainError("failed-precondition", "No pool operations at this rank.");
    }
    if (isAttacker) {
      const ids = Array.isArray(discardIds) ? discardIds : [];
      if (ids.length !== ops) {
        throw new DomainError(
          "invalid-argument",
          `Attacker must discard exactly ${ops} scenario(s) from the pool.`
        );
      }
      for (const id of ids) {
        const idx = next.scenarioPool.indexOf(id);
        if (idx === -1) {
          throw new DomainError("invalid-argument", `Scenario ${id} is not in the pool.`);
        }
        next.scenarioPool.splice(idx, 1);
        next.scenarioDiscard.push(id);
      }
      if (next.scenarioPool.length < 1) {
        throw new DomainError(
          "failed-precondition",
          "Cannot discard the last scenario from the pool."
        );
      }
      detail.discarded = ids;
    } else {
      const { deck, drawn } = drawFromDeck(next.scenarioDeck, ops);
      next.scenarioDeck = deck;
      next.scenarioPool.push(...drawn);
      detail.drawn = drawn;
    }
  } else if (action.automation === "disclosure-flag") {
    nextExpl.disclosure[uid] = { skill: "survival", rank };
    detail.disclosure = nextExpl.disclosure[uid];
  } else if (action.automation === "reroll-tokens") {
    const count = rerollTokenCount(rank);
    nextExpl.effectTokens.push({
      ownerUid: uid,
      kind: "reroll",
      skill: skillKey,
      count,
      remaining: count,
      note: action[rank] || action.trained,
    });
    detail.tokens = count;
  } else {
    nextExpl.effectTokens.push({
      ownerUid: uid,
      kind: "host-override",
      skill: skillKey,
      rank,
      note: action[rank] || action.trained,
      resolved: false,
    });
    detail.hostOverride = true;
  }

  // Advance turn / stage
  if (nextExpl.stage === "actions") {
    nextExpl.actionCount += 1;
    const other =
      nextExpl.activeUid === next.attackerUid ? next.defenderUid : next.attackerUid;
    nextExpl.activeUid = other;
  } else if (nextExpl.stage === "reactionDefender") {
    nextExpl.reactionDefenderDone = true;
    nextExpl.stage = "reactionAttacker";
    nextExpl.activeUid = next.attackerUid;
  } else if (nextExpl.stage === "reactionAttacker") {
    nextExpl.reactionAttackerDone = true;
    nextExpl.stage = "done";
    nextExpl.activeUid = null;
  }

  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "explorationAction",
      payload: {
        ...detail,
        seat: member.seat,
        stage: nextExpl.stage,
        scenarioPool: next.scenarioPool.slice(),
      },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function hostAdvanceExploration(game, { uid, to }) {
  assertPhase(game, "exploration");
  const member = assertMember(game, uid);
  if (member.role !== "host") {
    throw new DomainError("permission-denied", "Only the host can advance exploration stages.");
  }
  const allowed = new Set(["chooseScenario", "reactionDefender", "recruitment"]);
  if (!allowed.has(to)) {
    throw new DomainError(
      "invalid-argument",
      "Host may advance to chooseScenario, reactionDefender, or recruitment."
    );
  }
  const next = clone(game);
  const expl = next.exploration || {};

  if (to === "chooseScenario") {
    if (!next.scenarioPool?.length) {
      throw new DomainError("failed-precondition", "Scenario pool is empty.");
    }
    expl.stage = "chooseScenario";
    expl.activeUid = next.defenderUid;
  } else if (to === "reactionDefender") {
    if (!next.selectedScenarioId) {
      throw new DomainError("failed-precondition", "Choose a scenario before reactions.");
    }
    expl.stage = "reactionDefender";
    expl.activeUid = next.defenderUid;
    expl.reactionDefenderDone = false;
    expl.reactionAttackerDone = false;
  } else if (to === "recruitment") {
    if (!next.selectedScenarioId) {
      throw new DomainError("failed-precondition", "Choose a scenario before recruitment.");
    }
    next.phase = "recruitment";
    expl.stage = "done";
    expl.activeUid = null;
  }

  next.exploration = expl;
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "hostAdvanceExploration",
      payload: { to, phase: next.phase, stage: expl.stage },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function chooseScenario(game, { uid, scenarioId }) {
  assertPhase(game, "exploration");
  assertMember(game, uid);
  if (uid !== game.defenderUid) {
    throw new DomainError("permission-denied", "Only the defender chooses the scenario.");
  }
  const expl = game.exploration;
  if (!expl || (expl.stage !== "chooseScenario" && expl.stage !== "actions")) {
    // Allow choose when host advanced to chooseScenario, or during actions if host skipped (override path uses chooseScenario stage)
    throw new DomainError(
      "failed-precondition",
      "Scenario choice is not open yet. Host must advance to chooseScenario."
    );
  }
  if (expl.stage !== "chooseScenario") {
    throw new DomainError(
      "failed-precondition",
      "Host must advance exploration to chooseScenario before picking."
    );
  }
  if (typeof scenarioId !== "string" || !game.scenarioPool.includes(scenarioId)) {
    throw new DomainError("invalid-argument", "Pick a scenario that is still in the pool.");
  }
  if (!SCENARIO_BY_ID.has(scenarioId)) {
    throw new DomainError("invalid-argument", "Unknown scenario id.");
  }

  const scenario = SCENARIO_BY_ID.get(scenarioId);
  const next = clone(game);
  next.selectedScenarioId = scenarioId;
  // Move unchosen pool entries to discard for clarity
  for (const id of next.scenarioPool) {
    if (id !== scenarioId) next.scenarioDiscard.push(id);
  }
  next.scenarioPool = [scenarioId];
  next.map = {
    id: scenario.id,
    name: scenario.name,
    mapImage: scenario.mapImage,
    printedSize: scenario.printedSize || '44" × 30"',
    widthFt: null,
    heightFt: null,
  };
  next.exploration.stage = "reactionDefender";
  next.exploration.activeUid = next.defenderUid;
  next.exploration.reactionDefenderDone = false;
  next.exploration.reactionAttackerDone = false;
  next.revision += 1;

  return {
    game: next,
    event: {
      actorUid: uid,
      type: "chooseScenario",
      payload: {
        scenarioId,
        name: scenario.name,
        mapImage: scenario.mapImage,
        mapId: scenario.id,
      },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function emptyPrivateRecruitment(uid) {
  return {
    ownerUid: uid,
    attempts: [],
    recruits: [],
    xpUsed: 0,
    ready: false,
    pendingCheckId: null,
  };
}

function assertRecruitmentOpen(game, uid) {
  assertPhase(game, "recruitment");
  assertMember(game, uid);
}

/**
 * Recruitment is administrative picks from account roster (or quick-add) units.
 * No catalog ingest, no Recall checks, no pending host resolve — XP from unit level only.
 */
function recruitAttempt(game, privateDoc, { uid, unit = null, variant = "normal" }) {
  assertRecruitmentOpen(game, uid);
  if (privateDoc.ready) {
    throw new DomainError("failed-precondition", "Recruitment is already marked ready.");
  }
  if (!unit || typeof unit !== "object") {
    throw new DomainError(
      "invalid-argument",
      "Recruit a roster unit (or quick-add). Catalog creature checks are retired."
    );
  }
  if (variant !== "normal") {
    throw new DomainError(
      "failed-precondition",
      "Weak/elite recruitment is blocked until adjustment rules are finalized."
    );
  }
  if (!unit.name || !Number.isInteger(unit.level)) {
    throw new DomainError("invalid-argument", "Unit requires name and level.");
  }
  if (!game.armySnapshots?.[uid]) {
    throw new DomainError("failed-precondition", "Army snapshot missing.");
  }

  const accountUnitId = unit.id || unit.unitId || null;
  if (accountUnitId && (privateDoc.recruits || []).some((r) => r.accountUnitId === accountUnitId)) {
    throw new DomainError("failed-precondition", "That roster unit is already in this warband.");
  }

  const xpCost = xpCostForCreature(unit.level, game.level);
  if (privateDoc.xpUsed + xpCost > BUDGET_XP) {
    throw new DomainError(
      "failed-precondition",
      `Recruit would use ${privateDoc.xpUsed + xpCost} XP (budget ${BUDGET_XP}).`
    );
  }

  const attemptId = `att_${randomBytes(8).toString("hex")}`;
  const unitId = `unit_${randomBytes(8).toString("hex")}`;
  const nextPrivate = clone(privateDoc);
  nextPrivate.pendingCheckId = null;
  nextPrivate.attempts.push({
    attemptId,
    source: "unit",
    accountUnitId,
    creatureId: null,
    creatureName: unit.name,
    variant,
    xpCost,
    level: unit.level,
    status: "recruited",
    checkOutcome: "added",
    at: Date.now(),
  });
  nextPrivate.recruits.push({
    unitId,
    accountUnitId,
    creatureId: null,
    creatureName: unit.name,
    variant,
    xpCost,
    level: unit.level,
    size: unit.size || "Medium",
    baseSizeFt: unit.baseSizeFt || 5,
    statblockUrl: applyStatblockVariant(unit.statblockUrl || null, variant) || unit.statblockUrl || null,
    imageUrl: unit.imageUrl || null,
    notes: unit.notes || "",
    attemptId,
  });
  nextPrivate.xpUsed += xpCost;

  return {
    privateDoc: nextPrivate,
    publicEvent: {
      actorUid: uid,
      type: "recruitAttempt",
      payload: { attemptId, success: true, revealed: false },
      visibility: "members",
    },
    result: {
      attemptId,
      status: "recruited",
      success: true,
      xpCost,
      xpUsed: nextPrivate.xpUsed,
      unitId,
    },
  };
}

function resolveRecruitCheck() {
  throw new DomainError(
    "failed-precondition",
    "Recruitment checks are retired. Add roster units directly during recruitment."
  );
}

function removeRecruit(game, privateDoc, { uid, unitId }) {
  assertRecruitmentOpen(game, uid);
  if (privateDoc.ready) {
    throw new DomainError("failed-precondition", "Unready recruitment before removing units.");
  }
  if (typeof unitId !== "string" || !unitId) {
    throw new DomainError("invalid-argument", "unitId is required.");
  }
  const nextPrivate = clone(privateDoc);
  const index = (nextPrivate.recruits || []).findIndex((r) => r.unitId === unitId);
  if (index < 0) {
    throw new DomainError("not-found", "That unit is not in your warband.");
  }
  const [removed] = nextPrivate.recruits.splice(index, 1);
  nextPrivate.xpUsed = Math.max(0, (nextPrivate.xpUsed || 0) - (removed.xpCost || 0));
  nextPrivate.attempts.push({
    attemptId: `rm_${randomBytes(8).toString("hex")}`,
    source: "unit",
    accountUnitId: removed.accountUnitId || null,
    creatureName: removed.creatureName,
    unitId: removed.unitId,
    xpCost: removed.xpCost,
    status: "removed",
    checkOutcome: "removed",
    at: Date.now(),
  });
  return {
    privateDoc: nextPrivate,
    publicEvent: {
      actorUid: uid,
      type: "recruitRemoved",
      payload: { unitId: removed.unitId, revealed: false },
      visibility: "members",
    },
    result: {
      unitId: removed.unitId,
      xpUsed: nextPrivate.xpUsed,
      removed: true,
    },
  };
}

function setRecruitmentReady(privateDoc, { ready }) {
  if (typeof ready !== "boolean") {
    throw new DomainError("invalid-argument", "ready must be true or false.");
  }
  const next = clone(privateDoc);
  next.pendingCheckId = null;
  next.ready = ready;
  return next;
}

function finalizeRecruitment(game, privateByUid, { uid, allowUnderBudget = false }) {
  assertPhase(game, "recruitment");
  const member = assertMember(game, uid);
  if (member.role !== "host" && !game.memberUids.every((id) => privateByUid[id]?.ready)) {
    // Non-host can only finalize when both ready; host may force with allowUnderBudget path still requiring both ready unless we allow host override for readiness — plan says both mark ready
  }
  for (const id of game.memberUids) {
    const priv = privateByUid[id];
    if (!priv) {
      throw new DomainError("failed-precondition", "Recruitment docs missing.");
    }
    if (!priv.ready) {
      throw new DomainError("failed-precondition", "Both players must mark recruitment ready.");
    }
    if (priv.xpUsed > BUDGET_XP) {
      throw new DomainError("failed-precondition", "XP budget exceeded.");
    }
    if (priv.xpUsed < BUDGET_XP && !allowUnderBudget) {
      throw new DomainError(
        "failed-precondition",
        `XP used ${priv.xpUsed} is under budget ${BUDGET_XP}. Host may finalize with allowUnderBudget=true.`
      );
    }
    if (priv.xpUsed < BUDGET_XP && allowUnderBudget && member.role !== "host") {
      throw new DomainError(
        "permission-denied",
        "Only the host can finalize under the XP budget."
      );
    }
  }

  if (!game.map || !game.map.id) {
    throw new DomainError(
      "failed-precondition",
      "Scenario map must be chosen before finalizing recruitment."
    );
  }

  const next = clone(game);
  next.phase = "deployment";
  next.warbands = {};
  next.markers = {};

  for (const id of next.memberUids) {
    const seat = next.members[id].seat;
    const priv = privateByUid[id];
    const snapshot = next.armySnapshots[id];
    const units = priv.recruits.map((r) => ({
      ...r,
      ownerUid: id,
      seat,
      themeId: snapshot.themeId,
      deployed: false,
    }));
    if (snapshot.warleader) {
      units.unshift({
        unitId: `wl_${seat}`,
        creatureId: null,
        creatureName: snapshot.warleader.normalizedStats?.name || "Warleader",
        variant: "normal",
        xpCost: 0,
        level: snapshot.level,
        size: snapshot.warleader.normalizedStats?.sizeName || "Medium",
        baseSizeFt: 5,
        imageUrl: snapshot.warleader.imageUrl || null,
        hasAnimalCompanion: Boolean(snapshot.warleader.hasAnimalCompanion),
        // Sheet opens via /warleaders/?game=&uid= — never the live Pathbuilder ID.
        statblockUrl: null,
        ownerUid: id,
        seat,
        themeId: snapshot.themeId,
        isWarleader: true,
        deployed: false,
        hp: snapshot.warleader?.normalizedStats?.hp ?? 20,
      });
    }
    next.warbands[seat] = {
      ownerUid: id,
      armyId: snapshot.armyId,
      armyName: snapshot.name,
      themeId: snapshot.themeId,
      xpUsed: priv.xpUsed,
      units,
    };
  }

  // Defender deploys first (rules). Host may override via hostForceDeploymentTurn.
  next.deployment = {
    activeUid: next.defenderUid,
    ready: {},
    hostOverride: false,
  };
  for (const id of next.memberUids) next.deployment.ready[id] = false;

  const withTrays = ensureDeploymentTrays(next);
  withTrays.revision += 1;

  return {
    game: withTrays,
    event: {
      actorUid: uid,
      type: "finalizeRecruitment",
      payload: {
        phase: "deployment",
        underBudget: allowUnderBudget,
        seats: Object.keys(withTrays.warbands),
        activeUid: withTrays.deployment.activeUid,
      },
      revision: withTrays.revision,
      visibility: "members",
    },
  };
}

function trayAnchorX(seat, map) {
  if (String(seat) === "1") return Math.max(DEPLOY_TRAY_DEPTH_FT / 2, map.widthFt - DEPLOY_TRAY_DEPTH_FT / 2);
  return Math.min(DEPLOY_TRAY_DEPTH_FT / 2, map.widthFt / 2);
}

function buildTrayMarker(unit) {
  const art = themeArtRef(unit.themeId);
  return {
    ownerUid: unit.ownerUid,
    seat: unit.seat,
    unitId: unit.unitId,
    xFt: unit.xFt,
    yFt: unit.yFt,
    label: unit.creatureName,
    moveCount: 0,
    correctionCount: 0,
    hp: unit.hp ?? (unit.isWarleader ? 20 : CATALOG.creatures[unit.creatureId]?.hp ?? 20),
    tempHp: 0,
    conditions: [],
    activated: false,
    baseSizeFt: unit.baseSizeFt || 5,
    themeColor: art.color || "#6b5b4a",
    imageUrl: unit.imageUrl || art.imageUrl || null,
    statblockUrl: unit.statblockUrl || null,
    hidden: Boolean(unit.hidden),
    isWarleader: Boolean(unit.isWarleader),
    creatureId: unit.creatureId || null,
    deployed: false,
    onTray: true,
    adHoc: false,
  };
}

/**
 * Place undeployed warband units on left (seat 0) / right (seat 1) trays once the map is calibrated.
 */
function ensureDeploymentTrays(game) {
  if (game.phase !== "deployment") return game;
  if (!game.map || game.map.widthFt == null || game.map.heightFt == null) return game;
  const next = clone(game);
  next.markers = next.markers || {};
  const spacing = 12;
  const top = 10;

  for (const [seat, band] of Object.entries(next.warbands || {})) {
    const units = band.units || [];
    let trayIndex = 0;
    for (const unit of units) {
      if (unit.deployed) continue;
      const markerId = unit.unitId;
      const existing = next.markers[markerId];
      if (existing && existing.deployed) continue;
      const xFt = trayAnchorX(seat, next.map);
      const yFt = Math.min(next.map.heightFt - 5, top + trayIndex * spacing);
      trayIndex += 1;
      unit.xFt = xFt;
      unit.yFt = yFt;
      if (existing) {
        if (existing.onTray || existing.deployed === false) {
          existing.xFt = xFt;
          existing.yFt = yFt;
          existing.onTray = true;
          existing.deployed = false;
          if (!existing.imageUrl && (unit.imageUrl || null)) {
            existing.imageUrl = unit.imageUrl;
          }
          if (!existing.statblockUrl && (unit.statblockUrl || null)) {
            existing.statblockUrl = unit.statblockUrl;
          }
        }
      } else {
        next.markers[markerId] = buildTrayMarker({ ...unit, xFt, yFt });
      }
    }
  }
  return next;
}

function findUnit(game, unitId) {
  for (const [seat, band] of Object.entries(game.warbands || {})) {
    const unit = (band.units || []).find((u) => u.unitId === unitId);
    if (unit) return { seat, band, unit };
  }
  return null;
}

function deployUnit(game, { uid, unitId, xFt, yFt, isHost = false }) {
  assertPhase(game, "deployment");
  assertMember(game, uid);
  if (!game.map || game.map.widthFt == null || game.map.heightFt == null) {
    throw new DomainError("failed-precondition", "Calibrate the scenario map before deploying.");
  }
  const found = findUnit(game, unitId);
  if (!found) throw new DomainError("not-found", "Unit not found in warbands.");
  if (found.unit.ownerUid !== uid && !isHost) {
    throw new DomainError("permission-denied", "You can only deploy your own units.");
  }
  const deployer = found.unit.ownerUid;
  if (!isHost && game.deployment?.activeUid && game.deployment.activeUid !== uid) {
    throw new DomainError("failed-precondition", "It is not your deployment turn.");
  }
  if (found.unit.deployed) {
    throw new DomainError("failed-precondition", "That unit is already deployed.");
  }

  if (typeof xFt !== "number" || typeof yFt !== "number" || !Number.isFinite(xFt) || !Number.isFinite(yFt)) {
    throw new DomainError("invalid-argument", "xFt and yFt must be numbers.");
  }
  if (xFt < 0 || yFt < 0 || xFt > game.map.widthFt || yFt > game.map.heightFt) {
    throw new DomainError("invalid-argument", "Deployment point is outside the calibrated map.");
  }
  if (isOnDeploymentTray(found.unit.seat, xFt, game.map)) {
    throw new DomainError(
      "failed-precondition",
      "Drag the unit off your tray onto the battlefield to deploy."
    );
  }

  const next = ensureDeploymentTrays(clone(game));
  const band = next.warbands[found.seat];
  const unit = band.units.find((u) => u.unitId === unitId);
  unit.deployed = true;
  unit.xFt = xFt;
  unit.yFt = yFt;

  const markerId = unit.unitId;
  const art = themeArtRef(unit.themeId);
  const prior = next.markers[markerId];
  next.markers[markerId] = {
    ownerUid: unit.ownerUid,
    seat: unit.seat,
    unitId: unit.unitId,
    xFt,
    yFt,
    label: unit.creatureName,
    moveCount: (prior?.moveCount || 0) + 1,
    correctionCount: prior?.correctionCount || 0,
    hp: prior?.hp ?? unit.hp ?? (unit.isWarleader ? 20 : CATALOG.creatures[unit.creatureId]?.hp ?? 20),
    tempHp: prior?.tempHp ?? 0,
    conditions: prior?.conditions ? prior.conditions.slice() : [],
    activated: false,
    baseSizeFt: unit.baseSizeFt || prior?.baseSizeFt || 5,
    themeColor: prior?.themeColor || art.color || "#6b5b4a",
    imageUrl: prior?.imageUrl || unit.imageUrl || art.imageUrl || null,
    statblockUrl: prior?.statblockUrl || unit.statblockUrl || null,
    hidden: prior?.hidden ?? Boolean(unit.hidden),
    isWarleader: Boolean(unit.isWarleader),
    creatureId: unit.creatureId || null,
    deployed: true,
    onTray: false,
    adHoc: Boolean(prior?.adHoc),
  };

  // Alternate turns after a successful non-host-owned deploy when not overriding
  if (!isHost || deployer === uid) {
    const other = next.memberUids.find((id) => id !== deployer) || deployer;
    next.deployment.activeUid = other;
  }
  next.revision += 1;

  return {
    game: next,
    event: {
      actorUid: uid,
      type: "deployUnit",
      payload: {
        unitId,
        markerId,
        xFt,
        yFt,
        seat: unit.seat,
        activeUid: next.deployment.activeUid,
        hostOverride: Boolean(isHost && deployer !== uid),
      },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function setDeploymentReady(game, { uid, ready }) {
  assertPhase(game, "deployment");
  assertMember(game, uid);
  if (typeof ready !== "boolean") {
    throw new DomainError("invalid-argument", "ready must be true or false.");
  }
  const next = clone(game);
  next.deployment = next.deployment || { activeUid: next.defenderUid, ready: {} };
  next.deployment.ready[uid] = ready;
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "setDeploymentReady",
      payload: { ready, seat: next.members[uid].seat },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function beginCombat(game, { uid }) {
  assertPhase(game, "deployment");
  const member = assertMember(game, uid);
  if (member.role !== "host") {
    throw new DomainError("permission-denied", "Only the host can begin combat.");
  }
  const ready = game.deployment?.ready || {};
  const allReady = game.memberUids.every((id) => ready[id]);
  if (!allReady) {
    throw new DomainError(
      "failed-precondition",
      "Both players must mark deployment ready (or host waits until they do)."
    );
  }
  const next = clone(game);
  next.phase = "combat";
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "beginCombat",
      payload: { phase: "combat" },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function hostForceDeploymentTurn(game, { uid, activeUid }) {
  assertPhase(game, "deployment");
  const member = assertMember(game, uid);
  if (member.role !== "host") {
    throw new DomainError("permission-denied", "Only the host can override deployment turn.");
  }
  if (!game.memberUids.includes(activeUid)) {
    throw new DomainError("invalid-argument", "activeUid must be a member.");
  }
  const next = clone(game);
  next.deployment = next.deployment || { ready: {} };
  next.deployment.activeUid = activeUid;
  next.deployment.hostOverride = true;
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "hostForceDeploymentTurn",
      payload: { activeUid },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function startRecovery(game, { uid }) {
  if (game.phase !== "combat" && game.phase !== "deployment") {
    throw new DomainError(
      "failed-precondition",
      'Recovery requires phase "combat" (or deployment if combat was skipped).'
    );
  }
  const member = assertMember(game, uid);
  if (member.role !== "host") {
    throw new DomainError("permission-denied", "Only the host can start recovery.");
  }
  const next = clone(game);
  next.phase = "recovery";
  const outcomes = {};
  for (const [seat, band] of Object.entries(next.warbands || {})) {
    for (const unit of band.units || []) {
      const marker = Object.values(next.markers || {}).find((m) => m.unitId === unit.unitId);
      const hp = marker?.hp;
      outcomes[unit.unitId] = {
        unitId: unit.unitId,
        seat,
        ownerUid: unit.ownerUid,
        name: unit.creatureName,
        imageUrl: unit.imageUrl || marker?.imageUrl || null,
        isWarleader: Boolean(unit.isWarleader || marker?.isWarleader),
        level: unit.level ?? marker?.level ?? null,
        size: unit.size || marker?.size || "Medium",
        statblockUrl: unit.statblockUrl || marker?.statblockUrl || null,
        hp: hp ?? null,
        survived: hp == null ? true : hp > 0,
        injuryNote: "",
        removeFromRoster: false,
      };
    }
  }
  next.recovery = {
    outcomes,
    committed: false,
  };
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "startRecovery",
      payload: { unitCount: Object.keys(outcomes).length },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function setRecoveryOutcome(game, { uid, unitId, survived, injuryNote, removeFromRoster }) {
  assertPhase(game, "recovery");
  const member = assertMember(game, uid);
  if (!game.recovery || game.recovery.committed) {
    throw new DomainError("failed-precondition", "Recovery is not open.");
  }
  const outcome = game.recovery.outcomes?.[unitId];
  if (!outcome) throw new DomainError("not-found", "Unknown recovery unit.");
  if (outcome.ownerUid !== uid && member.role !== "host") {
    throw new DomainError("permission-denied", "You can only edit your own recovery outcomes.");
  }
  const next = clone(game);
  const row = next.recovery.outcomes[unitId];
  if (typeof survived === "boolean") row.survived = survived;
  if (typeof removeFromRoster === "boolean") row.removeFromRoster = removeFromRoster;
  if (injuryNote != null) {
    if (typeof injuryNote !== "string" || /[\u0000-\u001F\u007F]/.test(injuryNote)) {
      throw new DomainError("invalid-argument", "injuryNote must be plain text.");
    }
    const text = injuryNote.trim().replace(/\s+/g, " ");
    if (text.length > 200) {
      throw new DomainError("invalid-argument", "injuryNote is too long.");
    }
    row.injuryNote = text;
  }
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "setRecoveryOutcome",
      payload: { unitId, survived: row.survived, removeFromRoster: row.removeFromRoster },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function commitRecovery(game, { uid }) {
  assertPhase(game, "recovery");
  const member = assertMember(game, uid);
  if (member.role !== "host") {
    throw new DomainError("permission-denied", "Only the host can commit recovery.");
  }
  if (!game.recovery || game.recovery.committed) {
    throw new DomainError("failed-precondition", "Recovery already committed or missing.");
  }
  const next = clone(game);
  next.recovery.committed = true;
  next.recovery.committedAt = Date.now();
  next.phase = "completed";
  next.status = "closed";
  next.revision += 1;

  // Roster patches for account armies (applied by callable with revision checks)
  const rosterPatches = {};
  for (const outcome of Object.values(next.recovery.outcomes)) {
    const seat = outcome.seat;
    const band = next.warbands?.[seat];
    const armyId = band?.armyId;
    if (!armyId) continue;
    if (!rosterPatches[armyId]) {
      rosterPatches[armyId] = {
        armyId,
        ownerUid: band.ownerUid,
        removals: [],
        notes: [],
      };
    }
    const bandUnit = (band.units || []).find((unit) => unit.unitId === outcome.unitId);
    const accountUnitId = bandUnit?.accountUnitId || null;
    const ownerUid = band.ownerUid;
    const warleaderId = bandUnit?.isWarleader
      ? next.armySnapshots?.[ownerUid]?.warleader?.warleaderId || null
      : null;
    const entry = {
      unitId: outcome.unitId,
      accountUnitId,
      warleaderId,
      name: outcome.name,
      injuryNote: outcome.injuryNote || "",
    };
    // Only explicit remove-from-roster marks deceased; KO + injury stays on the list.
    if (outcome.removeFromRoster) {
      rosterPatches[armyId].removals.push({
        ...entry,
        reason: "removed",
      });
    } else if (outcome.injuryNote) {
      rosterPatches[armyId].notes.push(entry);
    }
  }

  return {
    game: next,
    rosterPatches,
    event: {
      actorUid: uid,
      type: "commitRecovery",
      payload: { phase: "completed", patchCount: Object.keys(rosterPatches).length },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function selectArmyBlockedAfterLock(game) {
  return game.phase && game.phase !== "lobby";
}

/** Free shared pool edit — either player, anytime before a scenario is locked in. */
function discardScenariosFromPool(game, { uid, scenarioIds }) {
  assertPhase(game, "exploration");
  assertMember(game, uid);
  if (game.selectedScenarioId) {
    throw new DomainError(
      "failed-precondition",
      "The scenario is already chosen — the pool is locked."
    );
  }
  if (!Array.isArray(scenarioIds) || !scenarioIds.length) {
    throw new DomainError("invalid-argument", "Select at least one scenario to discard.");
  }
  const next = clone(game);
  next.scenarioPool = next.scenarioPool || [];
  next.scenarioDiscard = next.scenarioDiscard || [];
  const discarded = [];
  for (const id of scenarioIds) {
    if (typeof id !== "string") {
      throw new DomainError("invalid-argument", "Scenario ids must be strings.");
    }
    const idx = next.scenarioPool.indexOf(id);
    if (idx < 0) {
      throw new DomainError("invalid-argument", `Scenario ${id} is not in the pool.`);
    }
    next.scenarioPool.splice(idx, 1);
    next.scenarioDiscard.push(id);
    discarded.push(id);
  }
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "discardScenariosFromPool",
      payload: { discarded, poolSize: next.scenarioPool.length },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function drawScenariosToPool(game, { uid, count }) {
  assertPhase(game, "exploration");
  assertMember(game, uid);
  if (game.selectedScenarioId) {
    throw new DomainError(
      "failed-precondition",
      "The scenario is already chosen — the pool is locked."
    );
  }
  const n = Number(count);
  if (![1, 2, 3].includes(n)) {
    throw new DomainError("invalid-argument", "Draw count must be 1, 2, or 3.");
  }
  const next = clone(game);
  next.scenarioDeck = next.scenarioDeck || [];
  next.scenarioPool = next.scenarioPool || [];
  const drawn = [];
  for (let i = 0; i < n; i += 1) {
    if (!next.scenarioDeck.length) break;
    drawn.push(next.scenarioDeck.shift());
  }
  if (!drawn.length) {
    throw new DomainError("failed-precondition", "The scenario deck is empty.");
  }
  next.scenarioPool.push(...drawn);
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "drawScenariosToPool",
      payload: {
        drawn,
        count: drawn.length,
        poolSize: next.scenarioPool.length,
        deckSize: next.scenarioDeck.length,
      },
      revision: next.revision,
      visibility: "members",
    },
  };
}

module.exports = {
  BUDGET_XP,
  INITIAL_DRAW,
  PHASES,
  SCENARIO_BY_ID,
  SCENARIOS,
  SKILL_ACTIONS,
  XP_COSTS,
  applyExplorationAction,
  bothArmiesSelected,
  buildArmySnapshot,
  chooseScenario,
  discardScenariosFromPool,
  drawScenariosToPool,
  emptyPrivateRecruitment,
  finalizeRecruitment,
  hostAdvanceExploration,
  lockArmiesAndStartExploration,
  proficiencyRank,
  recruitAttempt,
  removeRecruit,
  resolveRecruitCheck,
  beginCombat,
  commitRecovery,
  deployUnit,
  ensureDeploymentTrays,
  hostForceDeploymentTurn,
  selectArmyBlockedAfterLock,
  setDeploymentReady,
  setRecruitmentReady,
  setRecoveryOutcome,
  skillModFromSnapshot,
  startRecovery,
  xpCostForCreature,
};
