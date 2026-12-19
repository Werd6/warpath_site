import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { deleteApp, initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
} from "firebase/auth";
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  onSnapshot,
} from "firebase/firestore";
import { getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp: initAdmin, getApps } = require("firebase-admin/app");
const { getFirestore: getAdminFirestore } = require("firebase-admin/firestore");
import { seedFixtureTable } from "./helpers.js";

const projectId = "demo-warpath";
let adminDb;
const firebaseConfig = {
  apiKey: "demo-warpath-local",
  authDomain: "localhost",
  projectId,
};

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("Refusing to run without the Auth and Firestore emulators.");
}

let clientSeq = 0;

function newClient() {
  const app = initializeApp(firebaseConfig, `m2-${clientSeq += 1}`);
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

function commandId() {
  return `cmd${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`.slice(0, 40);
}

function codeOf(error) {
  return String(error?.code || error?.message || error);
}

function waitFor(ref, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error("Timed out waiting for shared state."));
    }, 8000);
    const unsubscribe = onSnapshot(
      ref,
      (snapshot) => {
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        if (predicate(data)) {
          clearTimeout(timer);
          unsubscribe();
          resolve(data);
        }
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

before(() => {
  if (getApps().length === 0) initAdmin({ projectId });
  adminDb = getAdminFirestore();
});

after(() => {
  adminDb = null;
});

test("host calibration reaches the guest and guest cannot move the host marker", async () => {
  const host = newClient();
  const guest = newClient();
  try {
    const hostUser = await createUserWithEmailAndPassword(host.auth, email("calib-host"), "test-pass-123");
    await host.call("updateDisplayName", { displayName: "Host" });
    const guestUser = await createUserWithEmailAndPassword(guest.auth, email("calib-guest"), "test-pass-123");
    await guest.call("updateDisplayName", { displayName: "Guest" });
    const created = await host.call("createGame", { level: 5 });
    await guest.call("joinGame", { code: created.inviteCode });
    await seedFixtureTable(adminDb, created.gameId, {
      hostUid: hostUser.user.uid,
      guestUid: guestUser.user.uid,
    });
    const guestRef = doc(guest.db, "games", created.gameId);
    const seen = waitFor(
      guestRef,
      (game) => game.map?.widthFt === 220 && game.map?.heightFt === 150 && game.revision >= 2
    );

    const afterJoin = await getDoc(doc(host.db, "games", created.gameId));
    const revision = afterJoin.data().revision;
    await host.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "setMapCalibration",
      expectedRevision: revision,
      payload: { widthFt: 220, heightFt: 150 },
    });

    const shared = await seen;
    assert.equal(shared.map.id, "barons-last-road");
    assert.equal(shared.map.printedSize, '44" × 30"');
    assert.equal(shared.map.widthFt, 220);
    assert.equal(shared.map.heightFt, 150);
    assert.equal(shared.markers["0"].hp, 20);
    assert.equal(shared.markers["0"].baseSizeFt, 5);

    await assert.rejects(
      () =>
        guest.call("applyCommand", {
          gameId: created.gameId,
          commandId: commandId(),
          type: "hostCorrectMarker",
          expectedRevision: shared.revision,
          payload: { seat: "0", xFt: 1, yFt: 1 },
        }),
      (error) => codeOf(error).includes("permission-denied")
    );
    await assert.rejects(
      () =>
        guest.call("applyCommand", {
          gameId: created.gameId,
          commandId: commandId(),
          type: "setMapCalibration",
          expectedRevision: shared.revision,
          payload: { widthFt: 100, heightFt: 100 },
        }),
      (error) => codeOf(error).includes("permission-denied")
    );

    const hostPos = shared.markers["0"].xFt;
    const still = await getDoc(doc(host.db, "games", created.gameId));
    assert.equal(still.data().markers["0"].xFt, hostPos);
  } finally {
    await Promise.all([host, guest].map(closeClient));
  }
});

test("dice rolls are server-authored and vitals sync", async () => {
  const host = newClient();
  const guest = newClient();
  try {
    const hostUser = await createUserWithEmailAndPassword(host.auth, email("dice-host"), "test-pass-123");
    await host.call("updateDisplayName", { displayName: "Host" });
    const guestUser = await createUserWithEmailAndPassword(guest.auth, email("dice-guest"), "test-pass-123");
    await guest.call("updateDisplayName", { displayName: "Guest" });
    const created = await host.call("createGame", {});
    await guest.call("joinGame", { code: created.inviteCode });
    await seedFixtureTable(adminDb, created.gameId, {
      hostUid: hostUser.user.uid,
      guestUid: guestUser.user.uid,
    });
    const afterJoin = await getDoc(doc(host.db, "games", created.gameId));
    let revision = afterJoin.data().revision;

    const rolled = await host.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "rollDice",
      expectedRevision: revision,
      payload: { formula: "2d6+1", total: 999 },
    });
    assert.equal(rolled.payload.formula, "2d6+1");
    assert.equal(rolled.payload.rolls.length, 2);
    assert.equal(
      rolled.payload.total,
      rolled.payload.rolls[0] + rolled.payload.rolls[1] + 1
    );
    assert.notEqual(rolled.payload.total, 999);
    revision = rolled.revision;

    const guestRef = doc(guest.db, "games", created.gameId);
    const seen = waitFor(guestRef, (game) => game.markers["1"].hp === 11 && game.round === 3);
    await guest.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "setVitals",
      expectedRevision: revision,
      payload: { seat: "1", hp: 11, tempHp: 2, conditions: ["prone"] },
    });
    const afterVitals = await getDoc(doc(host.db, "games", created.gameId));
    revision = afterVitals.data().revision;
    await guest.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "setActivated",
      expectedRevision: revision,
      payload: { activated: true },
    });
    const afterAct = await getDoc(doc(host.db, "games", created.gameId));
    revision = afterAct.data().revision;
    await host.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "setRound",
      expectedRevision: revision,
      payload: { round: 3 },
    });

    const shared = await seen;
    assert.equal(shared.markers["1"].hp, 11);
    assert.equal(shared.markers["1"].tempHp, 2);
    assert.deepEqual(shared.markers["1"].conditions, ["prone"]);
    assert.equal(shared.markers["1"].activated, false);
    assert.equal(shared.round, 3);
  } finally {
    await Promise.all([host, guest].map(closeClient));
  }
});
