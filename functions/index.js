"use strict";

const { randomBytes } = require("crypto");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const {
  DomainError,
  INVITE_TTL_MS,
  applyCommandToState,
  assertCommandId,
  assertGameId,
  assertInviteFresh,
  buildGame,
  canonicalPayload,
  joinLobby,
  sanitizeDisplayName,
  stable,
} = require("./domain");
const {
  CLASS_BY_ID,
  PATHBUILDER_SAMPLE,
  applyManualOverrides,
  applyRoll,
  applyUnitInjuryNote,
  applyWarleaderRecovery,
  archiveArmyDoc,
  assertArmyId,
  assertOwnerSheetPdfPath,
  assertPathbuilderUrl,
  assertUnitId,
  assertWarleaderId,
  assertWarleaderMatchesArmy,
  archiveUnitDoc,
  buildArmy,
  buildPdfOnlyNormalized,
  buildUnit,
  catalogCreatureDocs,
  markReady,
  markUnitDeceased,
  normalizeImageUrl,
  normalizePathbuilderBuild,
  parsePathbuilderExportBody,
  parsePathbuilderJsonId,
  patchUnit,
  pathbuilderFetchUrl,
  renameArmyDoc,
  resolveCreature,
  sanitizeUnitNotes,
  selectArmyForGame,
  themeArtRef,
} = require("./armies");
const {
  applyExplorationAction,
  beginCombat,
  buildArmySnapshot,
  chooseScenario,
  commitRecovery,
  deployUnit,
  discardScenariosFromPool,
  drawScenariosToPool,
  emptyPrivateRecruitment,
  ensureDeploymentTrays,
  finalizeRecruitment,
  hostAdvanceExploration,
  hostForceDeploymentTurn,
  lockArmiesAndStartExploration,
  recruitAttempt,
  removeRecruit,
  resolveRecruitCheck,
  setDeploymentReady,
  setRecruitmentReady,
  setRecoveryOutcome,
  startRecovery,
} = require("./phases");

initializeApp();
const db = getFirestore();
const bucket = getStorage().bucket();

const RATE_WINDOW_MS = 60 * 1000;
// Short rolling window: enough for a burst of table moves, then resets quickly.
const RATE_LIMITS = {
  create: 5,
  join: 5,
  command: 180,
  profile: 20,
  army: 40,
  import: 5,
  resolve: 30,
  phase: 180,
};
const HTTPS_CODES = new Set([
  "ok",
  "invalid-argument",
  "failed-precondition",
  "permission-denied",
  "not-found",
  "already-exists",
  "resource-exhausted",
  "aborted",
  "unauthenticated",
  "internal",
]);

/** Injectable for emulator tests; production uses global fetch. */
let pathbuilderFetchImpl = null;

function setPathbuilderFetch(impl) {
  pathbuilderFetchImpl = impl;
}

function asHttps(error) {
  if (error instanceof HttpsError) return error;
  if (error instanceof DomainError && HTTPS_CODES.has(error.code)) {
    return new HttpsError(error.code, error.message, error.details || undefined);
  }
  console.error(error);
  return new HttpsError("internal", "Request failed.");
}

function callable(handler) {
  // Public Cloud Run invoker: Firebase Auth is still enforced inside the handler.
  // Without this, Gen2 deploys can leave services private and clients get "internal".
  return onCall({ region: "us-central1", invoker: "public" }, async (request) => {
    if (!request.auth || typeof request.auth.uid !== "string") {
      throw new HttpsError("unauthenticated", "Sign in required.");
    }
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(request.auth.uid)) {
      throw new HttpsError("unauthenticated", "Sign in required.");
    }
    try {
      return await handler(request.auth.uid, request.data || {});
    } catch (error) {
      throw asHttps(error);
    }
  });
}

async function consumeRate(uid, action) {
  const limit = RATE_LIMITS[action];
  const ref = db.collection("rateLimits").doc(uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const data = snap.exists ? snap.data() : {};
    let windowStart = data[`${action}WindowStart`] || 0;
    let count = data[`${action}Count`] || 0;
    if (now - windowStart >= RATE_WINDOW_MS) {
      windowStart = now;
      count = 0;
    }
    if (count >= limit) {
      throw new DomainError("resource-exhausted", "Too many attempts. Try again in a minute.");
    }
    tx.set(
      ref,
      { [`${action}WindowStart`]: windowStart, [`${action}Count`]: count + 1 },
      { merge: true }
    );
  });
}

async function loadUserProfile(uid) {
  const snap = await db.collection("users").doc(uid).get();
  const data = snap.exists ? snap.data() : {};
  const name = typeof data.displayName === "string" ? data.displayName : "";
  if (name.length < 1) {
    throw new DomainError(
      "failed-precondition",
      "Set a display name before creating or joining a room."
    );
  }
  return {
    displayName: name,
    avatarUrl: data.avatarUrl || null,
    gameIds: Array.isArray(data.gameIds) ? data.gameIds : [],
  };
}

async function requireProfile(uid) {
  const profile = await loadUserProfile(uid);
  return profile.displayName;
}

function newInviteCode() {
  return randomBytes(16).toString("base64url");
}

async function seedCreaturesIfNeeded() {
  const metaRef = db.collection("meta").doc("catalog");
  const metaSnap = await metaRef.get();
  const docs = catalogCreatureDocs();
  const version = docs[0]?.catalogVersion || "unknown";
  if (metaSnap.exists && metaSnap.data().catalogVersion === version) {
    return { seeded: false, catalogVersion: version };
  }
  const batch = db.batch();
  for (const creature of docs) {
    batch.set(db.collection("creatures").doc(creature.id), {
      ...creature,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  batch.set(metaRef, {
    catalogVersion: version,
    creatureCount: docs.length,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { seeded: true, catalogVersion: version, creatureCount: docs.length };
}

let seedPromise = null;
function ensureCatalogSeeded() {
  if (!seedPromise) {
    seedPromise = seedCreaturesIfNeeded().catch((error) => {
      seedPromise = null;
      throw error;
    });
  }
  return seedPromise;
}

function stubPathbuilderExport(jsonId, army) {
  const sample = JSON.parse(JSON.stringify(PATHBUILDER_SAMPLE));
  const rolled = army?.rolledClassId ? CLASS_BY_ID.get(army.rolledClassId) : null;
  // Local emulator stub: Cloudflare blocks pathbuilder2e.com from the Functions
  // runtime. Align class/level to the army so the import flow is playable; stats
  // still come from fixtures/pathbuilder-sample.json (not the real export).
  sample.build = {
    ...sample.build,
    class: rolled ? rolled.name : sample.build.class,
    level: army && Number.isInteger(army.level) ? army.level : sample.build.level,
    _fetchedId: parsePathbuilderJsonId(jsonId),
    _stubbed: true,
  };
  return sample;
}

async function fetchPathbuilderExport(jsonId, army = null) {
  const url = pathbuilderFetchUrl(jsonId);
  assertPathbuilderUrl(url);
  if (process.env.WARPATH_STUB_PATHBUILDER === "1") {
    return stubPathbuilderExport(jsonId, army);
  }
  const fetchFn = pathbuilderFetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new DomainError(
      "failed-precondition",
      "Pathbuilder fetch is unavailable. Real imports need network to pathbuilder2e.com; emulator tests should stub the fetch."
    );
  }
  let response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "WarpathVTT/0.1 (local emulator; Pathbuilder JSON import)",
      },
      redirect: "follow",
    });
  } catch (error) {
    console.error("pathbuilder fetch failed", error);
    throw new DomainError(
      "failed-precondition",
      "Could not reach pathbuilder2e.com. Paste the Export JSON to continue.",
      { reason: "pathbuilder-fetch-failed" }
    );
  }
  if (!response.ok) {
    throw new DomainError(
      "failed-precondition",
      `Pathbuilder returned HTTP ${response.status}. Paste the Export JSON to continue.`,
      { reason: "pathbuilder-fetch-failed", httpStatus: response.status }
    );
  }
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DomainError(
      "failed-precondition",
      "Pathbuilder response was not JSON (often a Cloudflare challenge). Paste the Export JSON to continue.",
      { reason: "pathbuilder-fetch-failed" }
    );
  }
  return json;
}

async function loadOwnedArmy(uid, armyId) {
  assertArmyId(armyId);
  const snap = await db.collection("armies").doc(armyId).get();
  if (!snap.exists) throw new DomainError("not-found", "Army not found.");
  const army = snap.data();
  if (army.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That army is not yours.");
  }
  return { ref: snap.ref, army: { ...army, id: snap.id } };
}

const updateDisplayName = callable(async (uid, data) => {
  await consumeRate(uid, "profile");
  const displayName = sanitizeDisplayName(data.displayName);
  const userRef = db.collection("users").doc(uid);
  const userSnap = await userRef.get();
  const gameIds =
    userSnap.exists && Array.isArray(userSnap.data().gameIds) ? userSnap.data().gameIds : [];
  const batch = db.batch();
  const profile = {
    displayName,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (data.avatarUrl !== undefined) {
    profile.avatarUrl = normalizeImageUrl(data.avatarUrl);
  }
  if (!userSnap.exists) {
    profile.createdAt = FieldValue.serverTimestamp();
    profile.gameIds = [];
    if (profile.avatarUrl === undefined) profile.avatarUrl = null;
  }
  batch.set(userRef, profile, { merge: true });
  const avatarUrl =
    profile.avatarUrl !== undefined
      ? profile.avatarUrl
      : userSnap.exists
        ? userSnap.data().avatarUrl || null
        : null;
  for (const gameId of gameIds) {
    if (!/^[A-Za-z0-9]{10,40}$/.test(gameId)) continue;
    const gameRef = db.collection("games").doc(gameId);
    const gameSnap = await gameRef.get();
    if (!gameSnap.exists || !gameSnap.data().memberUids?.includes(uid)) continue;
    batch.update(gameRef, {
      [`members.${uid}.displayName`]: displayName,
      [`members.${uid}.avatarUrl`]: avatarUrl,
    });
  }
  await batch.commit();
  return { displayName, avatarUrl };
});

const createGame = callable(async (uid, data) => {
  await consumeRate(uid, "create");
  const profile = await loadUserProfile(uid);
  const level = data.level == null || data.level === "" ? null : data.level;
  const game = buildGame({
    hostUid: uid,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    level,
  });
  const gameRef = db.collection("games").doc();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const inviteCode = newInviteCode();
    const inviteRef = db.collection("invites").doc(inviteCode);
    try {
      await db.runTransaction(async (tx) => {
        const existing = await tx.get(inviteRef);
        if (existing.exists) throw new DomainError("aborted", "Invite collision.");
        tx.set(inviteRef, {
          gameId: gameRef.id,
          hostUid: uid,
          expiresAt: Date.now() + INVITE_TTL_MS,
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.set(gameRef, {
          ...game,
          inviteCode,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(
          db.collection("users").doc(uid),
          { gameIds: FieldValue.arrayUnion(gameRef.id) },
          { merge: true }
        );
      });
      console.info("createGame", { gameId: gameRef.id, uid });
      return { gameId: gameRef.id, inviteCode, seat: "0", role: "host" };
    } catch (error) {
      if (error instanceof DomainError && error.message === "Invite collision.") continue;
      throw error;
    }
  }
  throw new DomainError("internal", "Could not allocate an invite code.");
});

const joinGame = callable(async (uid, data) => {
  await consumeRate(uid, "join");
  const code = typeof data.code === "string" ? data.code.trim() : "";
  if (!/^[A-Za-z0-9_-]{20,32}$/.test(code)) {
    throw new DomainError("invalid-argument", "That invite code is not valid.");
  }
  const profile = await loadUserProfile(uid);
  const inviteRef = db.collection("invites").doc(code);

  const outcome = await db.runTransaction(async (tx) => {
    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists) {
      throw new DomainError("not-found", "No room uses that invite code.");
    }
    const invite = inviteSnap.data();
    assertInviteFresh(invite.expiresAt);
    assertGameId(invite.gameId);
    const gameRef = db.collection("games").doc(invite.gameId);
    const gameSnap = await tx.get(gameRef);
    if (!gameSnap.exists) throw new DomainError("not-found", "This room no longer exists.");
    const joined = joinLobby(gameSnap.data(), {
      uid,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
    });
    if (!joined.alreadyMember) {
      tx.update(gameRef, {
        memberUids: joined.game.memberUids,
        members: joined.game.members,
        markers: joined.game.markers,
        revision: joined.game.revision,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const event = joined.event;
      tx.set(gameRef.collection("events").doc(), {
        gameId: invite.gameId,
        actorUid: event.actorUid,
        commandId: null,
        revision: event.revision,
        type: event.type,
        payload: event.payload,
        visibility: event.visibility,
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.set(
        db.collection("users").doc(uid),
        { gameIds: FieldValue.arrayUnion(invite.gameId) },
        { merge: true }
      );
    }
    return {
      gameId: invite.gameId,
      seat: joined.seat,
      role: joined.role,
      alreadyMember: joined.alreadyMember,
    };
  });
  console.info("joinGame", { gameId: outcome.gameId, uid, alreadyMember: outcome.alreadyMember });
  return outcome;
});

const applyCommand = callable(async (uid, data) => {
  await consumeRate(uid, "command");
  const gameId = assertGameId(data.gameId);
  const commandId = assertCommandId(data.commandId);
  const type = data.type;
  const canonical = canonicalPayload(type, data.payload);
  const gameRef = db.collection("games").doc(gameId);
  const commandRef = gameRef.collection("commands").doc(commandId);

  const result = await db.runTransaction(async (tx) => {
    const gameSnap = await tx.get(gameRef);
    if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
    const priorSnap = await tx.get(commandRef);
    if (priorSnap.exists) {
      const prior = priorSnap.data();
      if (prior.actorUid !== uid || prior.type !== type || stable(prior.payload) !== stable(canonical)) {
        throw new DomainError("already-exists", "That command id was already used.");
      }
      return { ...prior.result, duplicate: true };
    }
    let applied = applyCommandToState(gameSnap.data(), {
      uid,
      type,
      expectedRevision: data.expectedRevision,
      canonical,
    });
    if (type === "setMapCalibration" && applied.game.phase === "deployment") {
      const withTrays = ensureDeploymentTrays(applied.game);
      applied = {
        ...applied,
        game: withTrays,
        result: {
          ...applied.result,
          traysSpawned: true,
          markerCount: Object.keys(withTrays.markers || {}).length,
        },
      };
    }
    const gamePatch = {
      level: applied.game.level,
      round: applied.game.round,
      map: applied.game.map,
      members: applied.game.members,
      markers: applied.game.markers,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (applied.game.warbands) gamePatch.warbands = applied.game.warbands;
    if (applied.game.overlays) gamePatch.overlays = applied.game.overlays;
    tx.update(gameRef, gamePatch);
    tx.set(commandRef, {
      actorUid: uid,
      type,
      payload: canonical,
      result: applied.result,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(gameRef.collection("events").doc(), {
      gameId,
      actorUid: uid,
      commandId,
      revision: applied.event.revision,
      type: applied.event.type,
      payload: applied.event.payload,
      visibility: applied.event.visibility,
      createdAt: FieldValue.serverTimestamp(),
    });
    return applied.result;
  });
  console.info("applyCommand", { gameId, uid, type, commandId, duplicate: result.duplicate });
  return result;
});

const createArmy = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  await requireProfile(uid);
  await ensureCatalogSeeded();
  const name =
    typeof data.name === "string" && data.name.trim()
      ? data.name
      : "Unnamed army";
  let army = buildArmy({ ownerUid: uid, name, level: data.level });
  // New-army flow passes rollSeed:true so builders name the army after the seed.
  if (data.rollSeed === true) {
    army = applyRoll(army, { reroll: false }).army;
  }
  const ref = db.collection("armies").doc();
  await ref.set({
    ...army,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  console.info("createArmy", { armyId: ref.id, uid, themeId: army.themeId });
  return {
    armyId: ref.id,
    army: { ...army, id: ref.id },
    art: army.themeId ? themeArtRef(army.themeId) : null,
  };
});

const renameArmy = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const { ref, army } = await loadOwnedArmy(uid, data.armyId);
  const next = renameArmyDoc(army, data.name);
  await ref.update({
    name: next.name,
    revision: next.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { armyId: ref.id, name: next.name, revision: next.revision };
});

const archiveArmy = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const { ref, army } = await loadOwnedArmy(uid, data.armyId);
  const next = archiveArmyDoc(army);
  await ref.update({
    status: next.status,
    revision: next.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { armyId: ref.id, status: next.status, revision: next.revision };
});

const rollArmySeed = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const { ref, army } = await loadOwnedArmy(uid, data.armyId);
  const applied = applyRoll(army, { reroll: false });
  await ref.update({
    themeId: applied.army.themeId,
    rolledClassId: applied.army.rolledClassId,
    rollHistory: applied.army.rollHistory,
    warleaderId: null,
    status: "draft",
    revision: applied.army.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return {
    armyId: ref.id,
    roll: applied.roll,
    revision: applied.army.revision,
    art: themeArtRef(applied.army.themeId),
  };
});

const rerollArmySeed = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const { ref, army } = await loadOwnedArmy(uid, data.armyId);
  const applied = applyRoll(army, { reroll: true });
  await ref.update({
    themeId: applied.army.themeId,
    rolledClassId: applied.army.rolledClassId,
    rollHistory: applied.army.rollHistory,
    warleaderId: null,
    status: "draft",
    revision: applied.army.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return {
    armyId: ref.id,
    roll: applied.roll,
    revision: applied.army.revision,
    art: themeArtRef(applied.army.themeId),
  };
});

const importWarleader = callable(async (uid, data) => {
  await consumeRate(uid, "import");
  const { ref: armyRef, army } = await loadOwnedArmy(uid, data.armyId);
  const jsonId = parsePathbuilderJsonId(data.pathbuilderJsonId);
  const importMode = data.importMode === "paste" ? "paste" : "fetch";

  let raw;
  let importSource = "fetch";
  if (importMode === "paste") {
    raw = parsePathbuilderExportBody(data.exportJson);
    importSource = "paste";
  } else {
    raw = await fetchPathbuilderExport(jsonId, army);
    importSource = raw.build?._stubbed ? "stub" : "fetch";
  }

  const normalized = normalizePathbuilderBuild(raw);
  assertWarleaderMatchesArmy(army, normalized);
  if (raw.build && raw.build._stubbed) {
    normalized.stubbed = true;
    normalized.stubNote =
      "CI stub: stats are from fixtures/pathbuilder-sample.json; class/level aligned for offline tests only.";
  }
  normalized.importSource = importSource;
  const imageUrl = normalizeImageUrl(data.imageUrl);
  const hasAnimalCompanion = Boolean(data.hasAnimalCompanion);

  const warleaderRef = db.collection("warleaders").doc();
  const exportRef = db.collection("warleaderExports").doc(warleaderRef.id);
  const batch = db.batch();
  batch.set(warleaderRef, {
    ownerUid: uid,
    armyId: armyRef.id,
    pathbuilderJsonId: jsonId,
    importSource,
    classId: army.rolledClassId,
    className: normalized.className,
    level: normalized.level,
    imageUrl,
    hasAnimalCompanion,
    notes: "",
    normalizedStats: normalized,
    hasRawExport: true,
    importedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  // Firestore rejects nested arrays (Pathbuilder feats/lores). Keep the private
  // export as a JSON string so the exact payload is preserved for the owner.
  batch.set(exportRef, {
    ownerUid: uid,
    armyId: armyRef.id,
    pathbuilderJsonId: jsonId,
    importSource,
    rawExportJson: JSON.stringify(raw),
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.update(armyRef, {
    warleaderId: warleaderRef.id,
    status: "draft",
    revision: army.revision + 1,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  console.info("importWarleader", {
    armyId: armyRef.id,
    warleaderId: warleaderRef.id,
    uid,
    importSource,
  });
  return {
    armyId: armyRef.id,
    warleaderId: warleaderRef.id,
    normalizedStats: normalized,
    imageUrl,
    hasAnimalCompanion,
    importSource,
    revision: army.revision + 1,
  };
});

const attachWarleaderPdf = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const warleaderId = assertWarleaderId(data.warleaderId);
  const path = assertOwnerSheetPdfPath(
    uid,
    warleaderId,
    data.sheetPdfPath || `warleaderSheets/${uid}/${warleaderId}.pdf`
  );
  const ref = db.collection("warleaders").doc(warleaderId);
  const snap = await ref.get();
  if (!snap.exists) throw new DomainError("not-found", "Warleader not found.");
  const warleader = snap.data();
  if (warleader.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That warleader is not yours.");
  }

  let bytes = Number(data.sheetPdfBytes);
  if (typeof data.pdfBase64 === "string" && data.pdfBase64.length) {
    let buffer;
    try {
      buffer = Buffer.from(data.pdfBase64, "base64");
    } catch {
      throw new DomainError("invalid-argument", "PDF payload was not valid base64.");
    }
    if (buffer.length < 5 || buffer.slice(0, 5).toString("utf8") !== "%PDF-") {
      throw new DomainError("invalid-argument", "File must be a PDF.");
    }
    if (buffer.length > 10 * 1024 * 1024) {
      throw new DomainError("invalid-argument", "PDF must be 10MB or smaller.");
    }
    bytes = buffer.length;
    try {
      await bucket.file(path).save(buffer, {
        contentType: "application/pdf",
        resumable: false,
        metadata: { contentType: "application/pdf" },
      });
    } catch (error) {
      console.error("attachWarleaderPdf save failed", error);
      throw new DomainError(
        "failed-precondition",
        "Could not store the PDF. Enable Firebase Storage for this project, then try again."
      );
    }
  } else {
    if (!Number.isInteger(bytes) || bytes < 1 || bytes > 10 * 1024 * 1024) {
      throw new DomainError("invalid-argument", "PDF size must be between 1 byte and 10MB.");
    }
    const [exists] = await bucket.file(path).exists();
    if (!exists) {
      throw new DomainError("failed-precondition", "Upload the PDF before attaching it.");
    }
  }

  await ref.update({
    sheetPdfPath: path,
    sheetPdfBytes: bytes,
    sheetPdfUploadedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  if (warleader.armyId) {
    const armyRef = db.collection("armies").doc(warleader.armyId);
    const armySnap = await armyRef.get();
    if (armySnap.exists && armySnap.data().ownerUid === uid) {
      await armyRef.update({
        status: "draft",
        revision: (armySnap.data().revision || 0) + 1,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
  return { warleaderId, sheetPdfPath: path, sheetPdfBytes: bytes };
});

const createPdfOnlyWarleader = callable(async (uid, data) => {
  await consumeRate(uid, "import");
  const { ref: armyRef, army } = await loadOwnedArmy(uid, data.armyId);
  if (!army.themeId || !army.rolledClassId) {
    throw new DomainError("failed-precondition", "Roll theme and class before creating a warleader.");
  }
  const expectedClass = CLASS_BY_ID.get(army.rolledClassId);
  if (!expectedClass) {
    throw new DomainError("failed-precondition", "Army class roll is unknown.");
  }
  const nameRaw = typeof data.name === "string" ? data.name.trim().replace(/\s+/g, " ") : "";
  if (!nameRaw || nameRaw.length > 64 || /[\u0000-\u001F\u007F]/.test(nameRaw)) {
    throw new DomainError("invalid-argument", "Enter a warleader name (1–64 characters).");
  }
  const imageUrl = normalizeImageUrl(data.imageUrl);
  const hasAnimalCompanion = Boolean(data.hasAnimalCompanion);
  const normalized = buildPdfOnlyNormalized({
    name: nameRaw,
    className: expectedClass.name,
    level: army.level,
  });
  const warleaderRef = db.collection("warleaders").doc();
  const expectedPdfPath = `warleaderSheets/${uid}/${warleaderRef.id}.pdf`;
  const batch = db.batch();
  batch.set(warleaderRef, {
    ownerUid: uid,
    armyId: armyRef.id,
    pathbuilderJsonId: null,
    importSource: "pdf",
    classId: army.rolledClassId,
    className: expectedClass.name,
    level: army.level,
    imageUrl,
    hasAnimalCompanion,
    notes: "",
    normalizedStats: normalized,
    hasRawExport: false,
    sheetPdfPath: null,
    importedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.update(armyRef, {
    warleaderId: warleaderRef.id,
    status: "draft",
    revision: army.revision + 1,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return {
    armyId: armyRef.id,
    warleaderId: warleaderRef.id,
    normalizedStats: normalized,
    expectedPdfPath,
    importSource: "pdf",
    revision: army.revision + 1,
  };
});

const createUnit = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const { ref: armyRef, army } = await loadOwnedArmy(uid, data.armyId);
  if (army.status === "archived") {
    throw new DomainError("failed-precondition", "Archived armies cannot gain units.");
  }
  const unit = buildUnit({
    ownerUid: uid,
    armyId: armyRef.id,
    name: data.name,
    level: data.level,
    notes: data.notes,
    statblockUrl: data.statblockUrl,
    imageUrl: data.imageUrl,
    size: data.size,
    baseSizeFt: data.baseSizeFt,
    variant: data.variant || "normal",
    themeTags: data.themeTags,
    manualEligible: data.manualEligible,
  });
  const unitRef = db.collection("units").doc();
  await unitRef.set({
    ...unit,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await armyRef.update({
    revision: (army.revision || 0) + 1,
    updatedAt: FieldValue.serverTimestamp(),
  });
  console.info("createUnit", { armyId: armyRef.id, unitId: unitRef.id, uid, name: unit.name });
  return { unitId: unitRef.id, unit: { id: unitRef.id, ...unit }, revision: (army.revision || 0) + 1 };
});

const updateUnit = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const unitId = assertUnitId(data.unitId);
  const ref = db.collection("units").doc(unitId);
  const snap = await ref.get();
  if (!snap.exists) throw new DomainError("not-found", "Unit not found.");
  const unit = snap.data();
  if (unit.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That unit is not yours.");
  }
  const next = patchUnit(unit, {
    name: data.name,
    notes: data.notes,
    statblockUrl: data.statblockUrl,
    imageUrl: data.imageUrl,
    level: data.level,
    size: data.size,
    baseSizeFt: data.baseSizeFt,
    themeTags: data.themeTags,
    manualEligible: data.manualEligible,
    variant: data.variant,
  });
  await ref.update({
    ...next,
    updatedAt: FieldValue.serverTimestamp(),
  });
  if (unit.armyId) {
    await db.collection("armies").doc(unit.armyId).update({
      revision: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  return { unitId, unit: { id: unitId, ...next } };
});

const archiveUnit = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const unitId = assertUnitId(data.unitId);
  const ref = db.collection("units").doc(unitId);
  const snap = await ref.get();
  if (!snap.exists) throw new DomainError("not-found", "Unit not found.");
  const unit = snap.data();
  if (unit.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That unit is not yours.");
  }
  const next = archiveUnitDoc(unit);
  await ref.update({
    status: next.status,
    revision: next.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { unitId, status: next.status, revision: next.revision };
});

const updateWarleaderManual = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const warleaderId = assertWarleaderId(data.warleaderId);
  const ref = db.collection("warleaders").doc(warleaderId);
  const snap = await ref.get();
  if (!snap.exists) throw new DomainError("not-found", "Warleader not found.");
  const warleader = snap.data();
  if (warleader.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That warleader is not yours.");
  }
  const nextStats = applyManualOverrides(warleader.normalizedStats, data.manualOverrides || {});
  const patch = {
    normalizedStats: nextStats,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (data.imageUrl !== undefined) {
    patch.imageUrl = normalizeImageUrl(data.imageUrl);
  }
  if (data.hasAnimalCompanion !== undefined) {
    patch.hasAnimalCompanion = Boolean(data.hasAnimalCompanion);
  }
  if (data.notes !== undefined) {
    patch.notes = sanitizeUnitNotes(data.notes);
  }
  await ref.update(patch);
  if (warleader.armyId) {
    const armyRef = db.collection("armies").doc(warleader.armyId);
    const armySnap = await armyRef.get();
    if (armySnap.exists && armySnap.data().ownerUid === uid) {
      await armyRef.update({
        status: "draft",
        revision: (armySnap.data().revision || 0) + 1,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
  return {
    warleaderId,
    normalizedStats: nextStats,
    imageUrl: patch.imageUrl !== undefined ? patch.imageUrl : warleader.imageUrl || null,
    hasAnimalCompanion:
      patch.hasAnimalCompanion !== undefined
        ? patch.hasAnimalCompanion
        : Boolean(warleader.hasAnimalCompanion),
    notes: patch.notes !== undefined ? patch.notes : warleader.notes || "",
  };
});

const markArmyReady = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const { ref, army } = await loadOwnedArmy(uid, data.armyId);
  if (!army.warleaderId) {
    throw new DomainError("failed-precondition", "Import a warleader before marking ready.");
  }
  const wlSnap = await db.collection("warleaders").doc(army.warleaderId).get();
  if (!wlSnap.exists) throw new DomainError("not-found", "Warleader not found.");
  const wlReady = wlSnap.data();
  const hasSheet =
    Boolean(wlReady.hasRawExport) ||
    Boolean(wlReady.sheetPdfPath) ||
    Boolean(wlReady.pathbuilderJsonId) ||
    wlReady.normalizedStats?.source === "pathbuilder";
  if (!hasSheet) {
    throw new DomainError(
      "failed-precondition",
      "Attach a character PDF (or import Pathbuilder) before marking ready."
    );
  }
  const warleader = wlSnap.data();
  if (warleader.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That warleader is not yours.");
  }
  const next = markReady(army, warleader);
  await ref.update({
    status: next.status,
    revision: next.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { armyId: ref.id, status: next.status, revision: next.revision };
});

const resolveCreatureCallable = callable(async (uid, data) => {
  await consumeRate(uid, "resolve");
  await ensureCatalogSeeded();
  const result = resolveCreature({
    query: data.query,
    variant: data.variant || "normal",
    themeId: data.themeId || null,
  });
  return result;
});

const selectArmyForGameCallable = callable(async (uid, data) => {
  await consumeRate(uid, "army");
  const gameId = assertGameId(data.gameId);
  const { army } = await loadOwnedArmy(uid, data.armyId);
  const gameRef = db.collection("games").doc(gameId);

  const outcome = await db.runTransaction(async (tx) => {
    const gameSnap = await tx.get(gameRef);
    if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = selectArmyForGame(gameSnap.data(), army, { uid });
    tx.update(gameRef, {
      members: applied.game.members,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(gameRef.collection("events").doc(), {
      gameId,
      actorUid: uid,
      commandId: null,
      revision: applied.event.revision,
      type: applied.event.type,
      payload: applied.event.payload,
      visibility: applied.event.visibility,
      createdAt: FieldValue.serverTimestamp(),
    });
    return {
      gameId,
      revision: applied.game.revision,
      armyId: army.id,
      armyName: army.name,
    };
  });
  console.info("selectArmyForGame", { ...outcome, uid });
  return outcome;
});

const seedCreatureCatalog = callable(async (uid) => {
  await consumeRate(uid, "army");
  const result = await ensureCatalogSeeded();
  return result;
});

function writeGameEvent(tx, gameRef, gameId, event) {
  tx.set(gameRef.collection("events").doc(), {
    gameId,
    actorUid: event.actorUid,
    commandId: null,
    revision: event.revision,
    type: event.type,
    payload: event.payload,
    visibility: event.visibility,
    createdAt: FieldValue.serverTimestamp(),
  });
}

const lockArmiesAndStartExplorationCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  const gameSnap = await gameRef.get();
  if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
  const game = gameSnap.data();
  if (!game.memberUids?.includes(uid)) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }

  const snapshotsByUid = {};
  const sharedByUid = {};
  for (const memberUid of game.memberUids) {
    const member = game.members[memberUid];
    if (!member?.armyId) {
      throw new DomainError("failed-precondition", "Both players must select an army first.");
    }
    const armySnap = await db.collection("armies").doc(member.armyId).get();
    if (!armySnap.exists || armySnap.data().ownerUid !== memberUid) {
      throw new DomainError("failed-precondition", "Army snapshot source is missing.");
    }
    const army = { id: armySnap.id, ...armySnap.data() };
    let warleader = null;
    let rawExportJson = null;
    if (army.warleaderId) {
      const wlSnap = await db.collection("warleaders").doc(army.warleaderId).get();
      if (wlSnap.exists) {
        warleader = { id: wlSnap.id, ...wlSnap.data() };
        const exportSnap = await db.collection("warleaderExports").doc(army.warleaderId).get();
        if (exportSnap.exists) {
          rawExportJson = exportSnap.data().rawExportJson || null;
        }
        warleader.hasRawExport = Boolean(rawExportJson) || Boolean(warleader.hasRawExport);
      }
    }
    snapshotsByUid[memberUid] = buildArmySnapshot(army, warleader);

    let gamePdfPath = null;
    if (warleader?.sheetPdfPath) {
      gamePdfPath = `gameSheets/${gameId}/${memberUid}.pdf`;
      try {
        await bucket.file(warleader.sheetPdfPath).copy(bucket.file(gamePdfPath));
      } catch (error) {
        console.error("warleader pdf copy failed", { gameId, memberUid, error: String(error) });
        gamePdfPath = null;
      }
    }
    sharedByUid[memberUid] = {
      ownerUid: memberUid,
      warleaderId: warleader?.id || null,
      name: warleader?.normalizedStats?.name || warleader?.className || "Warleader",
      className: warleader?.className || warleader?.normalizedStats?.className || null,
      level: warleader?.level ?? warleader?.normalizedStats?.level ?? army.level,
      imageUrl: warleader?.imageUrl || null,
      notes: warleader?.notes || "",
      themeId: army.themeId || null,
      normalizedStats: warleader?.normalizedStats || null,
      rawExportJson: rawExportJson || null,
      sheetPdfPath: gamePdfPath,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
  }

  const applied = lockArmiesAndStartExploration(game, { snapshotsByUid, actorUid: uid });
  const batch = db.batch();
  batch.update(gameRef, {
    phase: applied.game.phase,
    attackerUid: applied.game.attackerUid,
    defenderUid: applied.game.defenderUid,
    scenarioDeck: applied.game.scenarioDeck,
    scenarioPool: applied.game.scenarioPool,
    scenarioDiscard: applied.game.scenarioDiscard,
    selectedScenarioId: applied.game.selectedScenarioId,
    armySnapshots: applied.game.armySnapshots,
    exploration: applied.game.exploration,
    warbands: applied.game.warbands || {},
    revision: applied.game.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(gameRef.collection("events").doc(), {
    gameId,
    actorUid: applied.event.actorUid,
    commandId: null,
    revision: applied.event.revision,
    type: applied.event.type,
    payload: applied.event.payload,
    visibility: applied.event.visibility,
    createdAt: FieldValue.serverTimestamp(),
  });
  for (const memberUid of applied.game.memberUids) {
    batch.set(
      gameRef.collection("privateRecruitment").doc(memberUid),
      {
        ...emptyPrivateRecruitment(memberUid),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    batch.set(gameRef.collection("sharedWarleaders").doc(memberUid), sharedByUid[memberUid]);
  }
  await batch.commit();
  console.info("lockArmiesAndStartExploration", { gameId, uid, revision: applied.game.revision });
  return {
    gameId,
    revision: applied.game.revision,
    attackerUid: applied.game.attackerUid,
    defenderUid: applied.game.defenderUid,
    scenarioPool: applied.game.scenarioPool,
  };
});

const explorationActionCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = applyExplorationAction(snap.data(), {
      uid,
      skill: data.skill,
      rank: data.rank,
      discardIds: data.discardIds,
    });
    tx.update(gameRef, {
      scenarioDeck: applied.game.scenarioDeck,
      scenarioPool: applied.game.scenarioPool,
      scenarioDiscard: applied.game.scenarioDiscard,
      exploration: applied.game.exploration,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return {
      revision: applied.game.revision,
      stage: applied.game.exploration.stage,
      scenarioPool: applied.game.scenarioPool,
    };
  });
  return result;
});

const chooseScenarioCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = chooseScenario(snap.data(), { uid, scenarioId: data.scenarioId });
    tx.update(gameRef, {
      selectedScenarioId: applied.game.selectedScenarioId,
      scenarioPool: applied.game.scenarioPool,
      scenarioDiscard: applied.game.scenarioDiscard,
      exploration: applied.game.exploration,
      map: applied.game.map,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return {
      revision: applied.game.revision,
      scenarioId: applied.game.selectedScenarioId,
      stage: applied.game.exploration.stage,
      map: applied.game.map,
    };
  });
});

const hostAdvanceExplorationCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = hostAdvanceExploration(snap.data(), { uid, to: data.to });
    const update = {
      exploration: applied.game.exploration,
      phase: applied.game.phase,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.update(gameRef, update);
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return { revision: applied.game.revision, phase: applied.game.phase, to: data.to };
  });
});

const discardScenariosFromPoolCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = discardScenariosFromPool(snap.data(), {
      uid,
      scenarioIds: data.scenarioIds,
    });
    tx.update(gameRef, {
      scenarioPool: applied.game.scenarioPool,
      scenarioDiscard: applied.game.scenarioDiscard,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return {
      revision: applied.game.revision,
      discarded: applied.event.payload.discarded,
      poolSize: applied.event.payload.poolSize,
    };
  });
});

const drawScenariosToPoolCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = drawScenariosToPool(snap.data(), { uid, count: data.count });
    tx.update(gameRef, {
      scenarioDeck: applied.game.scenarioDeck,
      scenarioPool: applied.game.scenarioPool,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return {
      revision: applied.game.revision,
      drawn: applied.event.payload.drawn,
      poolSize: applied.event.payload.poolSize,
      deckSize: applied.event.payload.deckSize,
    };
  });
});

const recruitAttemptCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  const privateRef = gameRef.collection("privateRecruitment").doc(uid);

  let unitPayload = null;
  if (data.unitId) {
    const unitId = assertUnitId(data.unitId);
    const unitSnap = await db.collection("units").doc(unitId).get();
    if (!unitSnap.exists) throw new DomainError("not-found", "Unit not found.");
    const unit = unitSnap.data();
    if (unit.ownerUid !== uid) {
      throw new DomainError("permission-denied", "That unit is not yours.");
    }
    if (unit.status === "archived" || unit.status === "deceased") {
      throw new DomainError(
        "failed-precondition",
        "Archived or deceased units cannot be recruited."
      );
    }
    unitPayload = { id: unitSnap.id, ...unit };
  } else if (data.inlineUnit) {
    const built = buildUnit({
      ownerUid: uid,
      armyId: null,
      requireArmyId: false,
      name: data.inlineUnit.name,
      level: data.inlineUnit.level,
      notes: data.inlineUnit.notes,
      statblockUrl: data.inlineUnit.statblockUrl,
      imageUrl: data.inlineUnit.imageUrl,
      size: data.inlineUnit.size,
      baseSizeFt: data.inlineUnit.baseSizeFt,
      variant: data.inlineUnit.variant || "normal",
      themeTags: data.inlineUnit.themeTags,
      manualEligible: data.inlineUnit.manualEligible,
    });
    unitPayload = { ...built, id: null };
  }

  return db.runTransaction(async (tx) => {
    const gameSnap = await tx.get(gameRef);
    if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
    const privateSnap = await tx.get(privateRef);
    const privateDoc = privateSnap.exists
      ? privateSnap.data()
      : emptyPrivateRecruitment(uid);
    if (!unitPayload) {
      throw new DomainError(
        "invalid-argument",
        "Provide unitId (roster) or inlineUnit. Catalog creatureId recruitment is retired."
      );
    }
    const outcome = recruitAttempt(gameSnap.data(), privateDoc, {
      uid,
      unit: unitPayload,
      variant: data.variant || unitPayload?.variant || "normal",
    });
    tx.set(
      privateRef,
      { ...outcome.privateDoc, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    const event = {
      ...outcome.publicEvent,
      revision: gameSnap.data().revision,
    };
    tx.set(gameRef.collection("events").doc(), {
      gameId,
      actorUid: event.actorUid,
      commandId: null,
      revision: event.revision,
      type: event.type,
      payload: event.payload,
      visibility: event.visibility,
      createdAt: FieldValue.serverTimestamp(),
    });
    return outcome.result;
  });
});

const resolveRecruitCheckCallable = callable(async () => {
  resolveRecruitCheck();
});

const removeRecruitCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const unitId = typeof data.unitId === "string" ? data.unitId.trim() : "";
  if (!unitId) throw new DomainError("invalid-argument", "unitId is required.");
  const gameRef = db.collection("games").doc(gameId);
  const privateRef = gameRef.collection("privateRecruitment").doc(uid);

  return db.runTransaction(async (tx) => {
    const gameSnap = await tx.get(gameRef);
    if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
    const privateSnap = await tx.get(privateRef);
    if (!privateSnap.exists) throw new DomainError("not-found", "Recruitment doc not found.");
    const outcome = removeRecruit(gameSnap.data(), privateSnap.data(), { uid, unitId });
    tx.set(
      privateRef,
      { ...outcome.privateDoc, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    const event = {
      ...outcome.publicEvent,
      revision: gameSnap.data().revision,
    };
    tx.set(gameRef.collection("events").doc(), {
      gameId,
      actorUid: event.actorUid,
      commandId: null,
      revision: event.revision,
      type: event.type,
      payload: event.payload,
      visibility: event.visibility,
      createdAt: FieldValue.serverTimestamp(),
    });
    return outcome.result;
  });
});

const setRecruitmentReadyCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const privateRef = db.collection("games").doc(gameId).collection("privateRecruitment").doc(uid);
  const gameSnap = await db.collection("games").doc(gameId).get();
  if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
  if (gameSnap.data().phase !== "recruitment") {
    throw new DomainError("failed-precondition", "Recruitment is not open.");
  }
  if (!gameSnap.data().memberUids?.includes(uid)) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }
  const privateSnap = await privateRef.get();
  const privateDoc = privateSnap.exists ? privateSnap.data() : emptyPrivateRecruitment(uid);
  const next = setRecruitmentReady(privateDoc, { ready: data.ready });
  await privateRef.set({ ...next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ready: next.ready, xpUsed: next.xpUsed };
});

const finalizeRecruitmentCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  const gameSnap = await gameRef.get();
  if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
  const game = gameSnap.data();
  if (!game.memberUids?.includes(uid)) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }

  const privateByUid = {};
  for (const memberUid of game.memberUids) {
    const snap = await gameRef.collection("privateRecruitment").doc(memberUid).get();
    if (!snap.exists) {
      throw new DomainError("failed-precondition", "Recruitment docs missing.");
    }
    privateByUid[memberUid] = snap.data();
  }

  const applied = finalizeRecruitment(game, privateByUid, {
    uid,
    allowUnderBudget: Boolean(data.allowUnderBudget),
  });

  await gameRef.update({
    phase: applied.game.phase,
    warbands: applied.game.warbands,
    markers: applied.game.markers,
    deployment: applied.game.deployment,
    revision: applied.game.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await gameRef.collection("events").doc().set({
    gameId,
    actorUid: applied.event.actorUid,
    commandId: null,
    revision: applied.event.revision,
    type: applied.event.type,
    payload: applied.event.payload,
    visibility: applied.event.visibility,
    createdAt: FieldValue.serverTimestamp(),
  });
  console.info("finalizeRecruitment", { gameId, uid, revision: applied.game.revision });
  return {
    gameId,
    revision: applied.game.revision,
    phase: applied.game.phase,
    warbands: applied.game.warbands,
  };
});

const deployUnitCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const game = snap.data();
    const member = game.members?.[uid];
    const applied = deployUnit(game, {
      uid,
      unitId: data.unitId,
      xFt: data.xFt,
      yFt: data.yFt,
      isHost: member?.role === "host",
    });
    tx.update(gameRef, {
      warbands: applied.game.warbands,
      markers: applied.game.markers,
      deployment: applied.game.deployment,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return {
      revision: applied.game.revision,
      markerId: applied.event.payload.markerId,
      activeUid: applied.game.deployment.activeUid,
    };
  });
});

const setDeploymentReadyCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = setDeploymentReady(snap.data(), { uid, ready: data.ready });
    tx.update(gameRef, {
      deployment: applied.game.deployment,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return { revision: applied.game.revision, ready: data.ready };
  });
});

const beginCombatCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = beginCombat(snap.data(), { uid });
    tx.update(gameRef, {
      phase: applied.game.phase,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return { revision: applied.game.revision, phase: applied.game.phase };
  });
});

const hostForceDeploymentTurnCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = hostForceDeploymentTurn(snap.data(), { uid, activeUid: data.activeUid });
    tx.update(gameRef, {
      deployment: applied.game.deployment,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return { revision: applied.game.revision, activeUid: data.activeUid };
  });
});

const startRecoveryCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = startRecovery(snap.data(), { uid });
    tx.update(gameRef, {
      phase: applied.game.phase,
      recovery: applied.game.recovery,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return { revision: applied.game.revision, phase: "recovery" };
  });
});

const setRecoveryOutcomeCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(gameRef);
    if (!snap.exists) throw new DomainError("not-found", "This room does not exist.");
    const applied = setRecoveryOutcome(snap.data(), {
      uid,
      unitId: data.unitId,
      survived: data.survived,
      injuryNote: data.injuryNote,
      removeFromRoster: data.removeFromRoster,
    });
    tx.update(gameRef, {
      recovery: applied.game.recovery,
      revision: applied.game.revision,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeGameEvent(tx, gameRef, gameId, applied.event);
    return { revision: applied.game.revision, unitId: data.unitId };
  });
});

const commitRecoveryCallable = callable(async (uid, data) => {
  await consumeRate(uid, "phase");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  const gameSnap = await gameRef.get();
  if (!gameSnap.exists) throw new DomainError("not-found", "This room does not exist.");
  const prior = gameSnap.data();
  const applied = commitRecovery(prior, { uid });

  // Apply roster patches: army audit + durable unit/warleader notes & deceased.
  for (const patch of Object.values(applied.rosterPatches)) {
    const armyRef = db.collection("armies").doc(patch.armyId);
    const unitIds = [
      ...new Set(
        [...(patch.removals || []), ...(patch.notes || [])]
          .map((entry) => entry.accountUnitId)
          .filter(Boolean)
      ),
    ];
    const warleaderIds = [
      ...new Set(
        [...(patch.removals || []), ...(patch.notes || [])]
          .map((entry) => entry.warleaderId)
          .filter(Boolean)
      ),
    ];

    await db.runTransaction(async (tx) => {
      const armySnap = await tx.get(armyRef);
      if (!armySnap.exists) return;
      const army = armySnap.data();
      if (army.ownerUid !== patch.ownerUid) return;
      const expected = data.armyRevisions?.[patch.armyId];
      if (expected != null && army.revision !== expected) {
        throw new DomainError(
          "aborted",
          `Army ${patch.armyId} changed (revision ${army.revision}). Reload and commit again.`
        );
      }

      const unitSnaps = new Map();
      for (const unitId of unitIds) {
        unitSnaps.set(unitId, await tx.get(db.collection("units").doc(unitId)));
      }
      const warleaderSnaps = new Map();
      for (const warleaderId of warleaderIds) {
        warleaderSnaps.set(warleaderId, await tx.get(db.collection("warleaders").doc(warleaderId)));
      }

      const unitWrites = new Map();
      const warleaderWrites = new Map();

      for (const removal of patch.removals || []) {
        if (removal.accountUnitId) {
          const snap = unitSnaps.get(removal.accountUnitId);
          if (!snap?.exists) continue;
          const unit = snap.data();
          if (unit.ownerUid !== patch.ownerUid || unit.armyId !== patch.armyId) continue;
          if (unit.status === "archived") continue;
          const next = markUnitDeceased(unit, { injuryNote: removal.injuryNote });
          unitWrites.set(removal.accountUnitId, {
            notes: next.notes,
            status: next.status,
            revision: next.revision,
          });
        } else if (removal.warleaderId) {
          const snap = warleaderSnaps.get(removal.warleaderId);
          if (!snap?.exists) continue;
          const warleader = snap.data();
          if (warleader.ownerUid !== patch.ownerUid) continue;
          const next = applyWarleaderRecovery(warleader, {
            deceased: true,
            injuryNote: removal.injuryNote,
          });
          warleaderWrites.set(removal.warleaderId, {
            notes: next.notes || "",
            deceased: true,
            revision: next.revision,
          });
        }
      }

      for (const note of patch.notes || []) {
        if (note.accountUnitId) {
          if (unitWrites.has(note.accountUnitId)) continue;
          const snap = unitSnaps.get(note.accountUnitId);
          if (!snap?.exists) continue;
          const unit = snap.data();
          if (unit.ownerUid !== patch.ownerUid || unit.armyId !== patch.armyId) continue;
          if (unit.status === "archived") continue;
          const next = applyUnitInjuryNote(unit, note.injuryNote);
          unitWrites.set(note.accountUnitId, {
            notes: next.notes,
            revision: next.revision,
          });
        } else if (note.warleaderId) {
          if (warleaderWrites.has(note.warleaderId)) continue;
          const snap = warleaderSnaps.get(note.warleaderId);
          if (!snap?.exists) continue;
          const warleader = snap.data();
          if (warleader.ownerUid !== patch.ownerUid) continue;
          const next = applyWarleaderRecovery(warleader, {
            deceased: false,
            injuryNote: note.injuryNote,
          });
          warleaderWrites.set(note.warleaderId, {
            notes: next.notes || "",
            revision: next.revision,
          });
        }
      }

      for (const [unitId, fields] of unitWrites) {
        tx.update(db.collection("units").doc(unitId), {
          ...fields,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      for (const [warleaderId, fields] of warleaderWrites) {
        tx.update(db.collection("warleaders").doc(warleaderId), {
          ...fields,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const history = Array.isArray(army.battleHistory) ? army.battleHistory.slice() : [];
      history.push({
        gameId,
        at: Date.now(),
        removals: patch.removals,
        notes: patch.notes,
      });
      tx.update(armyRef, {
        battleHistory: history,
        revision: (army.revision || 0) + 1,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  }

  await gameRef.update({
    phase: applied.game.phase,
    status: applied.game.status,
    recovery: applied.game.recovery,
    revision: applied.game.revision,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await gameRef.collection("events").doc().set({
    gameId,
    actorUid: applied.event.actorUid,
    commandId: null,
    revision: applied.event.revision,
    type: applied.event.type,
    payload: applied.event.payload,
    visibility: applied.event.visibility,
    createdAt: FieldValue.serverTimestamp(),
  });

  // Drop finished rooms from every member's account list.
  const memberUids = Array.isArray(prior.memberUids)
    ? prior.memberUids
    : Object.keys(prior.members || {});
  await Promise.all(
    memberUids.map((memberUid) =>
      db
        .collection("users")
        .doc(memberUid)
        .set({ gameIds: FieldValue.arrayRemove(gameId) }, { merge: true })
        .catch(() => null)
    )
  );

  return {
    revision: applied.game.revision,
    phase: applied.game.phase,
    rosterPatches: applied.rosterPatches,
  };
});

const leaveGameCallable = callable(async (uid, data) => {
  await consumeRate(uid, "join");
  const gameId = assertGameId(data.gameId);
  const gameRef = db.collection("games").doc(gameId);
  const snap = await gameRef.get();
  if (snap.exists) {
    const game = snap.data();
    if (!game.members?.[uid] && !(game.memberUids || []).includes(uid)) {
      // Still allow pruning a stale gameId from the profile.
    }
  }
  await db
    .collection("users")
    .doc(uid)
    .set({ gameIds: FieldValue.arrayRemove(gameId) }, { merge: true });
  return { ok: true, gameId };
});

module.exports = {
  updateDisplayName,
  createGame,
  joinGame,
  applyCommand,
  createArmy,
  renameArmy,
  archiveArmy,
  rollArmySeed,
  rerollArmySeed,
  importWarleader,
  attachWarleaderPdf,
  createPdfOnlyWarleader,
  updateWarleaderManual,
  markArmyReady,
  createUnit,
  updateUnit,
  archiveUnit,
  resolveCreature: resolveCreatureCallable,
  selectArmyForGame: selectArmyForGameCallable,
  seedCreatureCatalog,
  lockArmiesAndStartExploration: lockArmiesAndStartExplorationCallable,
  explorationAction: explorationActionCallable,
  chooseScenario: chooseScenarioCallable,
  hostAdvanceExploration: hostAdvanceExplorationCallable,
  discardScenariosFromPool: discardScenariosFromPoolCallable,
  drawScenariosToPool: drawScenariosToPoolCallable,
  recruitAttempt: recruitAttemptCallable,
  removeRecruit: removeRecruitCallable,
  resolveRecruitCheck: resolveRecruitCheckCallable,
  setRecruitmentReady: setRecruitmentReadyCallable,
  finalizeRecruitment: finalizeRecruitmentCallable,
  deployUnit: deployUnitCallable,
  setDeploymentReady: setDeploymentReadyCallable,
  beginCombat: beginCombatCallable,
  hostForceDeploymentTurn: hostForceDeploymentTurnCallable,
  startRecovery: startRecoveryCallable,
  setRecoveryOutcome: setRecoveryOutcomeCallable,
  commitRecovery: commitRecoveryCallable,
  leaveGame: leaveGameCallable,
  // test helpers
  setPathbuilderFetch,
  ensureCatalogSeeded,
};
