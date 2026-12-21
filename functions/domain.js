"use strict";

const { randomInt } = require("crypto");
const { readFileSync } = require("fs");
const path = require("path");

const FIXTURE = JSON.parse(
  readFileSync(path.join(__dirname, "fixtures/m1-markers.json"), "utf8")
);

const LEVEL_MIN = 1;
const LEVEL_MAX = 20;
/** Creature/unit levels (PF2e includes −1 and 0); army/table level stays 1–20. */
const CREATURE_LEVEL_MIN = -1;
const CREATURE_LEVEL_MAX = 20;
/** Edge strip (feet) where undeployed units wait before being dragged onto the field. */
const DEPLOY_TRAY_DEPTH_FT = 20;
const COORD_MIN = -1000;
const COORD_MAX = 10000;
const MAP_FT_MIN = 10;
const MAP_FT_MAX = 2000;
const HP_MIN = -9999;
const HP_MAX = 99999;
const BASE_SIZE_MIN = 0.5;
const BASE_SIZE_MAX = 60;
const ROUND_MIN = 0;
const ROUND_MAX = 999;
const CONDITION_MAX = 8;
const CONDITION_LEN = 40;
const CHAT_TEXT_MAX = 500;
const INVITE_TTL_MS = 48 * 60 * 60 * 1000;
const COMMAND_TYPES = new Set([
  "setLevel",
  "setReady",
  "moveOwnMarker",
  "hostCorrectMarker",
  "setMapCalibration",
  "setVitals",
  "setActivated",
  "setRound",
  "rollDice",
  "chatMessage",
  "pingAt",
  "placeAoe",
  "clearAoe",
  "clearAoes",
  "createTableToken",
  "deleteTableToken",
  "setMarkerHidden",
]);
const AOE_KINDS = new Set(["burst", "cone", "line"]);
const AOE_SIZE_MIN = 5;
const AOE_SIZE_MAX = 120;
const LINE_WIDTHS = new Set([5, 10]);
const ADHOC_SIZES = {
  Tiny: 2.5,
  Small: 5,
  Medium: 5,
  Large: 10,
  Huge: 15,
  Gargantuan: 20,
};

class DomainError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function stable(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
}

function sanitizeDisplayName(raw) {
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "Display name is required.");
  }
  if (/[\u0000-\u001F\u007F]/.test(raw)) {
    throw new DomainError("invalid-argument", "Display name must be plain text.");
  }
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 32) {
    throw new DomainError("invalid-argument", "Display name must be 1–32 characters.");
  }
  return name;
}

function validateLevel(level) {
  if (!Number.isInteger(level) || level < LEVEL_MIN || level > LEVEL_MAX) {
    throw new DomainError(
      "invalid-argument",
      `Level must be an integer from ${LEVEL_MIN} to ${LEVEL_MAX}.`
    );
  }
  return level;
}

function validateCreatureLevel(level) {
  if (!Number.isInteger(level) || level < CREATURE_LEVEL_MIN || level > CREATURE_LEVEL_MAX) {
    throw new DomainError(
      "invalid-argument",
      `Creature level must be an integer from ${CREATURE_LEVEL_MIN} to ${CREATURE_LEVEL_MAX}.`
    );
  }
  return level;
}

function isOnDeploymentTray(seat, xFt, map) {
  if (!map || typeof map.widthFt !== "number" || typeof xFt !== "number") return false;
  if (String(seat) === "0") return xFt <= DEPLOY_TRAY_DEPTH_FT;
  if (String(seat) === "1") return xFt >= map.widthFt - DEPLOY_TRAY_DEPTH_FT;
  return false;
}

function validateCoord(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new DomainError("invalid-argument", `${label} must be a number in feet.`);
  }
  if (value < COORD_MIN || value > COORD_MAX) {
    throw new DomainError("invalid-argument", `${label} is outside the fixture bounds.`);
  }
  return value;
}

function validateMapFt(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new DomainError("invalid-argument", `${label} must be a number in feet.`);
  }
  if (value < MAP_FT_MIN || value > MAP_FT_MAX) {
    throw new DomainError(
      "invalid-argument",
      `${label} must be between ${MAP_FT_MIN} and ${MAP_FT_MAX} feet.`
    );
  }
  return value;
}

function validateHp(value, label) {
  if (!Number.isInteger(value) || value < HP_MIN || value > HP_MAX) {
    throw new DomainError("invalid-argument", `${label} must be an integer.`);
  }
  return value;
}

function sanitizeConditions(raw) {
  if (!Array.isArray(raw)) {
    throw new DomainError("invalid-argument", "conditions must be an array of short strings.");
  }
  if (raw.length > CONDITION_MAX) {
    throw new DomainError("invalid-argument", `At most ${CONDITION_MAX} conditions.`);
  }
  return raw.map((item) => {
    if (typeof item !== "string" || /[\u0000-\u001F\u007F]/.test(item)) {
      throw new DomainError("invalid-argument", "Each condition must be plain text.");
    }
    const text = item.trim().replace(/\s+/g, " ");
    if (text.length < 1 || text.length > CONDITION_LEN) {
      throw new DomainError(
        "invalid-argument",
        `Each condition must be 1–${CONDITION_LEN} characters.`
      );
    }
    return text;
  });
}

function assertSeat(seat) {
  if (seat !== "0" && seat !== "1") {
    throw new DomainError("invalid-argument", "seat must be 0 or 1.");
  }
  return seat;
}

function formatDiceModifier(modifier) {
  if (!modifier) return "";
  return modifier > 0 ? `+${modifier}` : String(modifier);
}

function parseDiceFormula(raw) {
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "Dice formula is required.");
  }
  const formula = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!formula) {
    throw new DomainError("invalid-argument", "Dice formula is required.");
  }
  // One or more NdS groups, optional flat modifier: 1d20, 2d6+3, 2d6+1d4+8, 1d8-1
  if (!/^\d{1,2}d\d{1,3}([+-]\d{1,2}d\d{1,3})*([+-]\d{1,4})?$/.test(formula)) {
    throw new DomainError(
      "invalid-argument",
      "Dice formula must look like 1d20, 2d6+3, 2d6+1d4+8, or 1d8-1."
    );
  }

  const dice = [];
  let rest = formula;
  let first = true;
  while (rest) {
    const diceMatch = first
      ? /^(\d{1,2})d(\d{1,3})/.exec(rest)
      : /^([+-])(\d{1,2})d(\d{1,3})/.exec(rest);
    if (!diceMatch) break;
    const sign = first ? 1 : diceMatch[1] === "-" ? -1 : 1;
    const count = Number(first ? diceMatch[1] : diceMatch[2]);
    const sides = Number(first ? diceMatch[2] : diceMatch[3]);
    if (count < 1 || count > 20) {
      throw new DomainError("invalid-argument", "Roll between 1 and 20 dice per group.");
    }
    if (sides < 2 || sides > 100) {
      throw new DomainError("invalid-argument", "Die size must be between 2 and 100.");
    }
    dice.push({ count, sides, sign });
    rest = rest.slice(diceMatch[0].length);
    first = false;
  }

  let modifier = 0;
  if (rest) {
    const modMatch = /^([+-]\d{1,4})$/.exec(rest);
    if (!modMatch || !dice.length) {
      throw new DomainError(
        "invalid-argument",
        "Dice formula must look like 1d20, 2d6+3, 2d6+1d4+8, or 1d8-1."
      );
    }
    modifier = Number(modMatch[1]);
    rest = "";
  }
  if (!dice.length || rest) {
    throw new DomainError(
      "invalid-argument",
      "Dice formula must look like 1d20, 2d6+3, 2d6+1d4+8, or 1d8-1."
    );
  }

  const normalized = `${dice
    .map((term, index) => {
      const body = `${term.count}d${term.sides}`;
      if (index === 0) return term.sign < 0 ? `-${body}` : body;
      return `${term.sign < 0 ? "-" : "+"}${body}`;
    })
    .join("")}${formatDiceModifier(modifier)}`;

  return {
    formula: normalized,
    dice,
    // Legacy single-group fields for older callers/tests.
    count: dice[0].count,
    sides: dice[0].sides,
    modifier,
  };
}

function rollDice(countOrDice, sides, modifier = 0) {
  // New shape: rollDice(diceTerms, flatModifier)
  if (Array.isArray(countOrDice)) {
    const dice = countOrDice;
    const flat = Number(sides) || 0;
    const rolls = [];
    let total = flat;
    for (const term of dice) {
      for (let i = 0; i < term.count; i += 1) {
        const value = randomInt(1, term.sides + 1);
        rolls.push(value);
        total += term.sign * value;
      }
    }
    return { rolls, modifier: flat, total };
  }
  const count = countOrDice;
  const rolls = [];
  for (let i = 0; i < count; i += 1) {
    rolls.push(randomInt(1, sides + 1));
  }
  const sum = rolls.reduce((total, value) => total + value, 0) + modifier;
  return { rolls, modifier, total: sum };
}

function assertCommandId(commandId) {
  if (typeof commandId !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(commandId)) {
    throw new DomainError("invalid-argument", "commandId must be 16–80 url-safe characters.");
  }
  return commandId;
}

function assertGameId(gameId) {
  if (typeof gameId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(gameId)) {
    throw new DomainError("invalid-argument", "gameId is not valid.");
  }
  return gameId;
}

function assertInviteFresh(expiresAt, now = Date.now()) {
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= now) {
    throw new DomainError("failed-precondition", "That invite code has expired.");
  }
}

function canonicalPayload(type, payload) {
  if (!COMMAND_TYPES.has(type)) {
    throw new DomainError("invalid-argument", "Unknown command.");
  }
  const source = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  if (type === "setLevel") return { level: validateLevel(source.level) };
  if (type === "setReady") {
    if (typeof source.ready !== "boolean") {
      throw new DomainError("invalid-argument", "ready must be true or false.");
    }
    return { ready: source.ready };
  }
  if (type === "moveOwnMarker") {
    const markerId =
      source.markerId == null || source.markerId === ""
        ? null
        : String(source.markerId);
    if (markerId != null && !/^[A-Za-z0-9_-]{1,40}$/.test(markerId)) {
      throw new DomainError("invalid-argument", "markerId is not valid.");
    }
    return {
      xFt: validateCoord(source.xFt, "xFt"),
      yFt: validateCoord(source.yFt, "yFt"),
      markerId,
    };
  }
  if (type === "hostCorrectMarker") {
    const markerId =
      source.markerId == null || source.markerId === ""
        ? null
        : String(source.markerId);
    if (markerId != null && !/^[A-Za-z0-9_-]{1,40}$/.test(markerId)) {
      throw new DomainError("invalid-argument", "markerId is not valid.");
    }
    return {
      seat: assertSeat(source.seat),
      markerId,
      xFt: validateCoord(source.xFt, "xFt"),
      yFt: validateCoord(source.yFt, "yFt"),
      hostCorrection: true,
    };
  }
  if (type === "setMapCalibration") {
    return {
      widthFt: validateMapFt(source.widthFt, "widthFt"),
      heightFt: validateMapFt(source.heightFt, "heightFt"),
    };
  }
  if (type === "setVitals") {
    const seat = source.seat == null ? null : assertSeat(source.seat);
    const markerId =
      source.markerId == null || source.markerId === ""
        ? null
        : String(source.markerId);
    if (markerId != null && !/^[A-Za-z0-9_-]{1,40}$/.test(markerId)) {
      throw new DomainError("invalid-argument", "markerId is not valid.");
    }
    return {
      seat,
      markerId,
      hp: validateHp(source.hp, "hp"),
      tempHp: validateHp(source.tempHp, "tempHp"),
      conditions: sanitizeConditions(source.conditions || []),
    };
  }
  if (type === "setActivated") {
    const seat = source.seat == null ? null : assertSeat(source.seat);
    const markerId =
      source.markerId == null || source.markerId === ""
        ? null
        : String(source.markerId);
    if (markerId != null && !/^[A-Za-z0-9_-]{1,40}$/.test(markerId)) {
      throw new DomainError("invalid-argument", "markerId is not valid.");
    }
    if (typeof source.activated !== "boolean") {
      throw new DomainError("invalid-argument", "activated must be true or false.");
    }
    return { seat, markerId, activated: source.activated };
  }
  if (type === "setRound") {
    if (!Number.isInteger(source.round) || source.round < ROUND_MIN || source.round > ROUND_MAX) {
      throw new DomainError("invalid-argument", "round must be a non-negative integer.");
    }
    return { round: source.round };
  }
  if (type === "rollDice") {
    const parsed = parseDiceFormula(source.formula);
    return { formula: parsed.formula };
  }
  if (type === "chatMessage") {
    const rawText = typeof source.text === "string" ? source.text : "";
    const text = rawText.replace(/\s+/g, " ").trim();
    if (text.length < 1) {
      throw new DomainError("invalid-argument", "Message can't be empty.");
    }
    if (text.length > CHAT_TEXT_MAX) {
      throw new DomainError("invalid-argument", `Message must be at most ${CHAT_TEXT_MAX} characters.`);
    }
    let whisperToUid = null;
    if (source.whisperToUid != null && source.whisperToUid !== "") {
      whisperToUid = String(source.whisperToUid);
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(whisperToUid)) {
        throw new DomainError("invalid-argument", "whisperToUid is not valid.");
      }
    }
    return { text, whisperToUid };
  }
  if (type === "pingAt") {
    return {
      xFt: validateCoord(source.xFt, "xFt"),
      yFt: validateCoord(source.yFt, "yFt"),
    };
  }
  if (type === "placeAoe") {
    const kind = String(source.kind || "");
    if (!AOE_KINDS.has(kind)) {
      throw new DomainError("invalid-argument", "AOE kind must be burst, cone, or line.");
    }
    const sizeFt = Number(source.sizeFt);
    if (!Number.isInteger(sizeFt) || sizeFt < AOE_SIZE_MIN || sizeFt > AOE_SIZE_MAX || sizeFt % 5 !== 0) {
      throw new DomainError("invalid-argument", "AOE size must be 5–120 ft in 5 ft steps.");
    }
    let rotationDeg = Number(source.rotationDeg);
    if (!Number.isFinite(rotationDeg)) rotationDeg = 0;
    rotationDeg = ((Math.round(rotationDeg) % 360) + 360) % 360;
    const widthFt = kind === "line" ? Number(source.widthFt) || 5 : null;
    if (kind === "line" && !LINE_WIDTHS.has(widthFt)) {
      throw new DomainError("invalid-argument", "Line width must be 5 or 10 ft.");
    }
    const label =
      source.label == null || source.label === ""
        ? null
        : sanitizeDisplayName(String(source.label)).slice(0, 32);
    return {
      kind,
      xFt: validateCoord(source.xFt, "xFt"),
      yFt: validateCoord(source.yFt, "yFt"),
      sizeFt,
      rotationDeg,
      widthFt,
      label,
    };
  }
  if (type === "clearAoe") {
    const aoeId = String(source.aoeId || "");
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(aoeId)) {
      throw new DomainError("invalid-argument", "aoeId is not valid.");
    }
    return { aoeId };
  }
  if (type === "clearAoes") {
    return {};
  }
  if (type === "createTableToken") {
    const label = sanitizeDisplayName(source.label || "Token");
    let sizeName = typeof source.size === "string" ? source.size : "Medium";
    if (!ADHOC_SIZES[sizeName]) sizeName = "Medium";
    const baseSizeFt = ADHOC_SIZES[sizeName];
    const imageUrl = sanitizeOptionalHttpsUrl(source.imageUrl, "imageUrl");
    const statblockUrl = sanitizeOptionalHttpsUrl(source.statblockUrl, "statblockUrl");
    return {
      label,
      xFt: validateCoord(source.xFt, "xFt"),
      yFt: validateCoord(source.yFt, "yFt"),
      size: sizeName,
      baseSizeFt,
      imageUrl,
      statblockUrl,
      hidden: Boolean(source.hidden),
      hp: source.hp == null ? 1 : validateHp(source.hp, "hp"),
    };
  }
  if (type === "deleteTableToken") {
    const markerId = String(source.markerId || "");
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(markerId)) {
      throw new DomainError("invalid-argument", "markerId is not valid.");
    }
    return { markerId };
  }
  if (type === "setMarkerHidden") {
    const markerId = String(source.markerId || "");
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(markerId)) {
      throw new DomainError("invalid-argument", "markerId is not valid.");
    }
    if (typeof source.hidden !== "boolean") {
      throw new DomainError("invalid-argument", "hidden must be true or false.");
    }
    return { markerId, hidden: source.hidden };
  }
  throw new DomainError("invalid-argument", "Unknown command.");
}

function sanitizeOptionalHttpsUrl(raw, label) {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", `${label} must be a string.`);
  }
  const text = raw.trim();
  if (!text) return null;
  if (text.length > 500) {
    throw new DomainError("invalid-argument", `${label} is too long.`);
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new DomainError("invalid-argument", `${label} must be a valid https URL.`);
  }
  if (parsed.protocol !== "https:") {
    throw new DomainError("invalid-argument", `${label} must use https.`);
  }
  return parsed.toString();
}

function shortToolId(prefix) {
  return `${prefix}${Date.now().toString(36)}${randomInt(100, 999)}`.slice(0, 28);
}

function ensureOverlays(game) {
  if (!game.overlays || typeof game.overlays !== "object") {
    game.overlays = { aoes: [] };
  }
  if (!Array.isArray(game.overlays.aoes)) game.overlays.aoes = [];
  return game.overlays;
}

function buildMarker(seat, hostUid, marker) {
  return {
    ownerUid: seat === "0" ? hostUid : null,
    xFt: marker.xFt,
    yFt: marker.yFt,
    label: marker.label,
    moveCount: 0,
    correctionCount: 0,
    hp: Number.isInteger(marker.hp) ? marker.hp : 20,
    tempHp: Number.isInteger(marker.tempHp) ? marker.tempHp : 0,
    conditions: Array.isArray(marker.conditions) ? marker.conditions.slice() : [],
    activated: Boolean(marker.activated),
    baseSizeFt:
      typeof marker.baseSizeFt === "number" &&
      marker.baseSizeFt >= BASE_SIZE_MIN &&
      marker.baseSizeFt <= BASE_SIZE_MAX
        ? marker.baseSizeFt
        : 5,
  };
}

function buildGame({ hostUid, displayName, avatarUrl = null, level = null }) {
  const name = sanitizeDisplayName(displayName);
  // M5: map is scenario-gated; markers appear after recruitment finalize / deployment.
  return {
    schemaVersion: FIXTURE.schemaVersion,
    phase: FIXTURE.phase,
    status: FIXTURE.status,
    revision: 0,
    round: FIXTURE.round || 0,
    level: level == null ? null : validateLevel(level),
    rulesVersion: null,
    catalogVersion: null,
    hostUid,
    memberUids: [hostUid],
    members: {
      [hostUid]: {
        role: "host",
        seat: "0",
        ready: false,
        displayName: name,
        avatarUrl: avatarUrl || null,
      },
    },
    map: null,
    markers: {},
    overlays: { aoes: [] },
    selectedScenarioId: null,
    warbands: {},
    deployment: null,
    recovery: null,
  };
}

/** Test/helper: attach fixture markers without a scenario map (legacy table tests). */
function attachFixtureTable(game) {
  const next = clone(game);
  next.map = {
    id: FIXTURE.map.id,
    name: FIXTURE.map.name,
    mapImage: FIXTURE.map.mapImage,
    printedSize: FIXTURE.map.printedSize,
    widthFt: null,
    heightFt: null,
  };
  next.markers = {};
  for (const [seat, marker] of Object.entries(FIXTURE.markers)) {
    next.markers[seat] = buildMarker(seat, next.hostUid, marker);
  }
  if (next.memberUids.length > 1) {
    const guest = next.memberUids.find((id) => id !== next.hostUid);
    if (guest && next.markers["1"]) next.markers["1"].ownerUid = guest;
  }
  return next;
}

function memberOrThrow(game, uid) {
  const member = game.members && game.members[uid];
  if (!member || !Array.isArray(game.memberUids) || !game.memberUids.includes(uid)) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }
  return member;
}

function resolveMarkerKey(game, actor, canonical, { anyMemberMayTarget = false } = {}) {
  if (canonical.markerId && game.markers?.[canonical.markerId]) {
    return canonical.markerId;
  }
  return resolveTargetSeat(actor, canonical.seat, { anyMemberMayTarget });
}

function resolveTargetSeat(actor, requestedSeat, { anyMemberMayTarget = false } = {}) {
  if (requestedSeat == null) return actor.seat;
  if (requestedSeat === actor.seat) return requestedSeat;
  if (anyMemberMayTarget) return requestedSeat;
  throw new DomainError("permission-denied", "You can only change your own marker.");
}

function applyCommandToState(game, { uid, type, expectedRevision, canonical }) {
  const member = memberOrThrow(game, uid);
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    throw new DomainError("invalid-argument", "expectedRevision must be a non-negative integer.");
  }
  if (game.revision !== expectedRevision) {
    throw new DomainError("aborted", "Stale revision. Reload the room and try again.");
  }

  const next = clone(game);
  const actor = next.members[uid];
  let stored = canonical;

  if (type === "setLevel") {
    if (actor.role !== "host") {
      throw new DomainError("permission-denied", "Only the host can set the level.");
    }
    if (next.phase !== "lobby") {
      throw new DomainError("failed-precondition", "Level is locked after the lobby.");
    }
    next.level = canonical.level;
  } else if (type === "setReady") {
    actor.ready = canonical.ready;
    stored = { ready: canonical.ready, seat: actor.seat };
  } else if (type === "moveOwnMarker") {
    const markerKey = canonical.markerId || actor.seat;
    const marker = next.markers[markerKey];
    if (!marker) {
      throw new DomainError("invalid-argument", "That unit has no marker.");
    }
    // Either seat may reposition any token on the shared table.
    if (next.phase === "deployment" && marker.deployed === false) {
      if (!isOnDeploymentTray(marker.seat || actor.seat, canonical.xFt, next.map)) {
        throw new DomainError(
          "failed-precondition",
          "Drag the unit off your tray to deploy it onto the battlefield."
        );
      }
    }
    marker.xFt = canonical.xFt;
    marker.yFt = canonical.yFt;
    marker.onTray = next.phase === "deployment" && marker.deployed === false;
    marker.moveCount += 1;
    stored = {
      seat: marker.seat || actor.seat,
      markerId: markerKey,
      xFt: canonical.xFt,
      yFt: canonical.yFt,
    };
  } else if (type === "hostCorrectMarker") {
    if (actor.role !== "host") {
      throw new DomainError("permission-denied", "Only the host can correct a marker.");
    }
    const markerKey = canonical.markerId || canonical.seat;
    const marker = next.markers[markerKey];
    if (!marker) throw new DomainError("invalid-argument", "That seat has no marker.");
    marker.xFt = canonical.xFt;
    marker.yFt = canonical.yFt;
    marker.correctionCount += 1;
    stored = {
      seat: marker.seat || canonical.seat,
      markerId: markerKey,
      xFt: canonical.xFt,
      yFt: canonical.yFt,
      hostCorrection: true,
    };
  } else if (type === "setMapCalibration") {
    if (actor.role !== "host") {
      throw new DomainError("permission-denied", "Only the host can calibrate the map.");
    }
    if (!next.map || !next.map.id) {
      throw new DomainError(
        "failed-precondition",
        "Choose a scenario before calibrating the map."
      );
    }
    next.map.widthFt = canonical.widthFt;
    next.map.heightFt = canonical.heightFt;
    stored = {
      widthFt: canonical.widthFt,
      heightFt: canonical.heightFt,
      printedSize: next.map.printedSize,
      mapId: next.map.id,
    };
  } else if (type === "setVitals") {
    const markerKey = resolveMarkerKey(next, actor, canonical, { anyMemberMayTarget: true });
    const marker = next.markers[markerKey];
    if (!marker) throw new DomainError("invalid-argument", "That unit has no marker.");
    marker.hp = canonical.hp;
    marker.tempHp = canonical.tempHp;
    marker.conditions = canonical.conditions.slice();
    stored = {
      seat: marker.seat || canonical.seat,
      markerId: markerKey,
      hp: canonical.hp,
      tempHp: canonical.tempHp,
      conditions: canonical.conditions.slice(),
    };
  } else if (type === "setActivated") {
    const markerKey = resolveMarkerKey(next, actor, canonical, { anyMemberMayTarget: true });
    const marker = next.markers[markerKey];
    if (!marker) throw new DomainError("invalid-argument", "That unit has no marker.");
    marker.activated = canonical.activated;
    stored = {
      seat: marker.seat || canonical.seat,
      markerId: markerKey,
      activated: canonical.activated,
    };
  } else if (type === "setRound") {
    if (actor.role !== "host") {
      throw new DomainError("permission-denied", "Only the host can change the round.");
    }
    next.round = canonical.round;
    for (const marker of Object.values(next.markers)) {
      marker.activated = false;
    }
    stored = { round: canonical.round, clearedActivation: true };
  } else if (type === "rollDice") {
    const parsed = parseDiceFormula(canonical.formula);
    const outcome = rollDice(parsed.dice, parsed.modifier);
    stored = {
      formula: parsed.formula,
      rolls: outcome.rolls,
      modifier: outcome.modifier,
      total: outcome.total,
      seat: actor.seat,
      displayName: actor.displayName,
    };
  } else if (type === "chatMessage") {
    let whisperToName = null;
    if (canonical.whisperToUid) {
      if (canonical.whisperToUid === uid) {
        throw new DomainError("invalid-argument", "You can't whisper to yourself.");
      }
      const target = next.members[canonical.whisperToUid];
      if (!target) {
        throw new DomainError("invalid-argument", "That player isn't in this room.");
      }
      whisperToName = target.displayName;
    }
    stored = {
      text: canonical.text,
      seat: actor.seat,
      displayName: actor.displayName,
      whisperToUid: canonical.whisperToUid || null,
      whisperToName,
    };
  } else if (type === "pingAt") {
    stored = {
      xFt: canonical.xFt,
      yFt: canonical.yFt,
      seat: actor.seat,
      displayName: actor.displayName,
    };
  } else if (type === "placeAoe") {
    const overlays = ensureOverlays(next);
    if (overlays.aoes.length >= 40) {
      throw new DomainError("resource-exhausted", "Too many AOE templates on the table.");
    }
    const id = shortToolId("aoe_");
    const aoe = {
      id,
      kind: canonical.kind,
      xFt: canonical.xFt,
      yFt: canonical.yFt,
      sizeFt: canonical.sizeFt,
      rotationDeg: canonical.rotationDeg,
      widthFt: canonical.widthFt,
      label: canonical.label,
      ownerUid: uid,
      seat: actor.seat,
    };
    overlays.aoes.push(aoe);
    stored = { ...aoe };
  } else if (type === "clearAoe") {
    const overlays = ensureOverlays(next);
    const index = overlays.aoes.findIndex((item) => item.id === canonical.aoeId);
    if (index < 0) throw new DomainError("not-found", "That AOE is not on the table.");
    const existing = overlays.aoes[index];
    if (existing.ownerUid !== uid && actor.role !== "host") {
      throw new DomainError("permission-denied", "You can only clear your own AOEs.");
    }
    overlays.aoes.splice(index, 1);
    stored = { aoeId: canonical.aoeId };
  } else if (type === "clearAoes") {
    const overlays = ensureOverlays(next);
    if (actor.role === "host") {
      overlays.aoes = [];
    } else {
      overlays.aoes = overlays.aoes.filter((item) => item.ownerUid !== uid);
    }
    stored = { cleared: true, remaining: overlays.aoes.length };
  } else if (type === "createTableToken") {
    if (!next.map || next.map.widthFt == null) {
      throw new DomainError("failed-precondition", "Calibrate the map before placing tokens.");
    }
    const markerId = shortToolId(`adhoc_${actor.seat}_`);
    next.markers = next.markers || {};
    next.markers[markerId] = {
      ownerUid: uid,
      seat: actor.seat,
      unitId: markerId,
      xFt: canonical.xFt,
      yFt: canonical.yFt,
      label: canonical.label,
      moveCount: 0,
      correctionCount: 0,
      hp: canonical.hp,
      tempHp: 0,
      conditions: [],
      activated: false,
      baseSizeFt: canonical.baseSizeFt,
      size: canonical.size,
      themeColor: actor.seat === "1" ? "#c9a46c" : "#56b389",
      imageUrl: canonical.imageUrl,
      statblockUrl: canonical.statblockUrl,
      hidden: canonical.hidden,
      isWarleader: false,
      creatureId: null,
      deployed: true,
      onTray: false,
      adHoc: true,
    };
    stored = {
      markerId,
      label: canonical.label,
      xFt: canonical.xFt,
      yFt: canonical.yFt,
      hidden: canonical.hidden,
      seat: actor.seat,
    };
  } else if (type === "deleteTableToken") {
    const marker = next.markers?.[canonical.markerId];
    if (!marker) throw new DomainError("not-found", "That token is not on the table.");
    if (!marker.adHoc) {
      throw new DomainError("failed-precondition", "Only ad-hoc tokens can be deleted this way.");
    }
    if (marker.ownerUid !== uid && actor.role !== "host") {
      throw new DomainError("permission-denied", "You can only delete your own tokens.");
    }
    delete next.markers[canonical.markerId];
    stored = { markerId: canonical.markerId };
  } else if (type === "setMarkerHidden") {
    const marker = next.markers?.[canonical.markerId];
    if (!marker) throw new DomainError("not-found", "That token is not on the table.");
    if (marker.ownerUid !== uid && actor.role !== "host") {
      throw new DomainError("permission-denied", "You can only hide your own tokens.");
    }
    marker.hidden = canonical.hidden;
    stored = {
      markerId: canonical.markerId,
      hidden: canonical.hidden,
      seat: marker.seat || actor.seat,
    };
  } else {
    throw new DomainError("invalid-argument", "Unknown command.");
  }

  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type,
      payload: stored,
      revision: next.revision,
      visibility: stored?.whisperToUid ? "whisper" : "members",
    },
    result: {
      duplicate: false,
      revision: next.revision,
      type,
      payload: stored,
    },
  };
}

function joinLobby(game, { uid, displayName, avatarUrl = null }) {
  const name = sanitizeDisplayName(displayName);
  if (game.memberUids.includes(uid)) {
    const member = memberOrThrow(game, uid);
    return {
      game,
      alreadyMember: true,
      seat: member.seat,
      role: member.role,
      event: null,
    };
  }
  if (game.phase !== "lobby" || game.status !== "open") {
    throw new DomainError("failed-precondition", "This room is not accepting players.");
  }
  if (game.memberUids.length >= 2) {
    throw new DomainError("failed-precondition", "This room is full.");
  }
  const next = clone(game);
  next.memberUids.push(uid);
  next.members[uid] = {
    role: "player",
    seat: "1",
    ready: false,
    displayName: name,
    avatarUrl: avatarUrl || null,
  };
  if (next.markers["1"]) next.markers["1"].ownerUid = uid;
  next.revision += 1;
  return {
    game: next,
    alreadyMember: false,
    seat: "1",
    role: "player",
    event: {
      actorUid: uid,
      type: "member-joined",
      payload: { seat: "1" },
      revision: next.revision,
      visibility: "members",
    },
  };
}

module.exports = {
  COORD_MAX,
  COORD_MIN,
  COMMAND_TYPES,
  DomainError,
  FIXTURE,
  INVITE_TTL_MS,
  LEVEL_MAX,
  CREATURE_LEVEL_MAX,
  CREATURE_LEVEL_MIN,
  DEPLOY_TRAY_DEPTH_FT,
  LEVEL_MIN,
  isOnDeploymentTray,
  applyCommandToState,
  assertCommandId,
  assertGameId,
  assertInviteFresh,
  attachFixtureTable,
  buildGame,
  buildMarker,
  canonicalPayload,
  joinLobby,
  parseDiceFormula,
  sanitizeDisplayName,
  stable,
  validateCreatureLevel,
  validateLevel,
};
