import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from "firebase/auth";
import { connectFirestoreEmulator, doc, getDoc, getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp: initAdmin, getApps } = require("firebase-admin/app");
const { getFirestore: getAdminFirestore } = require("firebase-admin/firestore");

const projectId = "demo-warpath";
const firebaseConfig = {
  apiKey: "demo-warpath-local",
  authDomain: "localhost",
  projectId,
};

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("Refusing to run without the Auth and Firestore emulators.");
}

let adminDb;
let clientSeq = 0;

function newClient() {
  const app = initializeApp(firebaseConfig, `m5-${clientSeq += 1}`);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, "us-central1");
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8088);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  const call = (name, data) => httpsCallable(functions, name)(data).then((result) => result.data);
  return { app, auth, db, call };
}

async function closeClient(client) {
  await deleteApp(client.app);
}

async function signUp(client, email, displayName) {
  await createUserWithEmailAndPassword(client.auth, email, "test-pass-123");
  await client.call("updateDisplayName", { displayName });
}

function email(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
}

function codeOf(error) {
  return String(error?.code || error?.message || error);
}

async function readyArmy(client, admin, { name, level, themeId, classId }) {
  const created = await client.call("createArmy", { name, level });
  const wlId = `wl${created.armyId}`.slice(0, 28);
  await admin.collection("armies").doc(created.armyId).update({
    themeId,
    rolledClassId: classId,
    status: "ready",
    warleaderId: wlId,
    rollHistory: [{ themeId, rolledClassId: classId }],
  });
  await admin.collection("warleaders").doc(wlId).set({
    ownerUid: client.auth.currentUser.uid,
    armyId: created.armyId,
    classId,
    className: classId,
    level,
    normalizedStats: { name, className: classId, level, hp: 20, missingFields: [] },
  });
  return created.armyId;
}

before(() => {
  if (getApps().length === 0) initAdmin({ projectId });
  adminDb = getAdminFirestore();
});

after(() => {
  adminDb = null;
});

test("map absent in lobby; present after scenario choice; calibration gated", async () => {
  const host = newClient();
  const guest = newClient();
  try {
    await signUp(host, email("m5h"), "Host");
    await signUp(guest, email("m5g"), "Guest");
    const room = await host.call("createGame", { level: 1 });
    const lobby = await getDoc(doc(host.db, "games", room.gameId));
    assert.equal(lobby.data().map, null);

    await assert.rejects(
      () =>
        host.call("applyCommand", {
          gameId: room.gameId,
          commandId: `cmd${Date.now()}abcdefghijkl`,
          type: "setMapCalibration",
          expectedRevision: lobby.data().revision,
          payload: { widthFt: 220, heightFt: 150 },
        }),
      (error) => String(error?.code || error?.message || error).includes("failed-precondition")
    );

    await guest.call("joinGame", {
      code: (await getDoc(doc(host.db, "games", room.gameId))).data().inviteCode,
    });

    const hostArmy = await readyArmy(host, adminDb, {
      name: "H",
      level: 1,
      themeId: "the-hunt",
      classId: "fighter",
    });
    const guestArmy = await readyArmy(guest, adminDb, {
      name: "G",
      level: 1,
      themeId: "draconic-vanguard",
      classId: "wizard",
    });
    await host.call("selectArmyForGame", { gameId: room.gameId, armyId: hostArmy });
    await guest.call("selectArmyForGame", { gameId: room.gameId, armyId: guestArmy });
    await host.call("lockArmiesAndStartExploration", { gameId: room.gameId });
    await host.call("hostAdvanceExploration", { gameId: room.gameId, to: "chooseScenario" });

    const mid = (await getDoc(doc(host.db, "games", room.gameId))).data();
    assert.equal(mid.map, null);
    const defender =
      mid.defenderUid === host.auth.currentUser.uid ? host : guest;
    const chosen = await defender.call("chooseScenario", {
      gameId: room.gameId,
      scenarioId: mid.scenarioPool[0],
    });
    assert.ok(chosen.map?.id);
    assert.match(chosen.map.mapImage, /^\/gallery\/scenarios\//);

    const after = await getDoc(doc(host.db, "games", room.gameId));
    assert.equal(after.data().map.id, chosen.map.id);

    const calib = await host.call("applyCommand", {
      gameId: room.gameId,
      commandId: `cmd${Date.now()}mnopqrstuvwx`,
      type: "setMapCalibration",
      expectedRevision: after.data().revision,
      payload: { widthFt: 220, heightFt: 150 },
    });
    assert.equal(calib.payload.widthFt, 220);
  } finally {
    await closeClient(host);
    await closeClient(guest);
  }
});

test("opponent still cannot read private recruitment after map loads", async () => {
  const host = newClient();
  const guest = newClient();
  try {
    await signUp(host, email("m5privh"), "Host");
    await signUp(guest, email("m5privg"), "Guest");
    const room = await host.call("createGame", { level: 1 });
    await guest.call("joinGame", {
      code: (await getDoc(doc(host.db, "games", room.gameId))).data().inviteCode,
    });
    const hostArmy = await readyArmy(host, adminDb, {
      name: "H",
      level: 1,
      themeId: "the-hunt",
      classId: "fighter",
    });
    const guestArmy = await readyArmy(guest, adminDb, {
      name: "G",
      level: 1,
      themeId: "draconic-vanguard",
      classId: "wizard",
    });
    await host.call("selectArmyForGame", { gameId: room.gameId, armyId: hostArmy });
    await guest.call("selectArmyForGame", { gameId: room.gameId, armyId: guestArmy });
    await host.call("lockArmiesAndStartExploration", { gameId: room.gameId });
    await host.call("hostAdvanceExploration", { gameId: room.gameId, to: "chooseScenario" });
    const mid = (await getDoc(doc(host.db, "games", room.gameId))).data();
    const defender =
      mid.defenderUid === host.auth.currentUser.uid ? host : guest;
    await defender.call("chooseScenario", {
      gameId: room.gameId,
      scenarioId: mid.scenarioPool[0],
    });
    await host.call("hostAdvanceExploration", { gameId: room.gameId, to: "recruitment" });

    const unit = await host.call("createUnit", {
      armyId: hostArmy,
      name: "Wolf",
      level: 1,
      statblockUrl: "https://2e.aonprd.com/Monsters.aspx?ID=1",
    });
    await host.call("recruitAttempt", {
      gameId: room.gameId,
      unitId: unit.unitId,
    });

    await assert.rejects(
      () =>
        getDoc(doc(guest.db, "games", room.gameId, "privateRecruitment", host.auth.currentUser.uid)),
      (error) => codeOf(error).includes("permission-denied")
    );
    const own = await getDoc(
      doc(host.db, "games", room.gameId, "privateRecruitment", host.auth.currentUser.uid)
    );
    assert.equal(own.exists(), true);
  } finally {
    await closeClient(host);
    await closeClient(guest);
  }
});
