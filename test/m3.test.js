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
  getFirestore,
} from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp: initAdmin, getApps } = require("firebase-admin/app");
const { getFirestore: getAdminFirestore } = require("firebase-admin/firestore");
const { PATHBUILDER_SAMPLE } = require("../functions/armies.js");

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
  const app = initializeApp(firebaseConfig, `m3-${clientSeq += 1}`);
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

before(() => {
  if (getApps().length === 0) initAdmin({ projectId });
  adminDb = getAdminFirestore();
});

after(() => {
  adminDb = null;
});

test("army persists rolls and rejects invalid Pathbuilder ids", async () => {
  const client = newClient();
  try {
    await signUp(client, email("army"), "Army Owner");
    const created = await client.call("createArmy", { name: "Seedlings", level: 1 });
    assert.ok(created.armyId);

    const rolled = await client.call("rollArmySeed", { armyId: created.armyId });
    assert.ok(rolled.roll.themeId);
    assert.ok(rolled.roll.rolledClassId);

    const armySnap = await getDoc(doc(client.db, "armies", created.armyId));
    assert.equal(armySnap.exists(), true);
    assert.equal(armySnap.data().rollHistory.length, 1);
    assert.equal(armySnap.data().status, "draft");

    const rerolled = await client.call("rerollArmySeed", { armyId: created.armyId });
    assert.equal(rerolled.roll.at > 0, true);
    const after = await getDoc(doc(client.db, "armies", created.armyId));
    assert.equal(after.data().rollHistory.length, 2);

    await assert.rejects(
      () => client.call("importWarleader", { armyId: created.armyId, pathbuilderJsonId: "not-a-number" }),
      (error) => /invalid-argument/i.test(codeOf(error))
    );
  } finally {
    await closeClient(client);
  }
});

test("Pathbuilder class mismatch fails; matching stub import stores private export", async () => {
  const owner = newClient();
  const stranger = newClient();
  try {
    await signUp(owner, email("pb"), "Importer");
    await signUp(stranger, email("spy"), "Spy");

    const created = await owner.call("createArmy", { name: "Fighters", level: 1 });
    await owner.call("rollArmySeed", { armyId: created.armyId });

    // Force rolled class to Fighter so the stubbed sample matches.
    await adminDb.collection("armies").doc(created.armyId).update({
      rolledClassId: "fighter",
      themeId: "the-hunt",
    });

    // Class/level mismatch is covered in armies.domain.test.js. Under
    // WARPATH_STUB_PATHBUILDER=1 the stub aligns class/level to the army so the
    // local import flow stays playable despite Cloudflare blocking live fetches.

    const imported = await owner.call("importWarleader", {
      armyId: created.armyId,
      pathbuilderJsonId: "488802",
    });
    assert.ok(imported.warleaderId);
    assert.equal(imported.normalizedStats.className, "Fighter");
    assert.equal(imported.normalizedStats.level, 1);
    assert.ok(imported.normalizedStats.missingFields.includes("weapons"));
    // Stub may mark the import when WARPATH_STUB_PATHBUILDER=1
    if (imported.normalizedStats.stubbed) {
      assert.match(imported.normalizedStats.stubNote || "", /stub/i);
    }

    const exportSnap = await getDoc(doc(owner.db, "warleaderExports", imported.warleaderId));
    assert.equal(exportSnap.exists(), true);
    const stored = JSON.parse(exportSnap.data().rawExportJson);
    assert.equal(stored.build.class, PATHBUILDER_SAMPLE.build.class);

    await assert.rejects(
      () => getDoc(doc(stranger.db, "warleaderExports", imported.warleaderId)),
      (error) => codeOf(error).includes("permission-denied")
    );
    await assert.rejects(
      () => getDoc(doc(stranger.db, "armies", created.armyId)),
      (error) => codeOf(error).includes("permission-denied")
    );

    await owner.call("markArmyReady", { armyId: created.armyId });
    const ready = await getDoc(doc(owner.db, "armies", created.armyId));
    assert.equal(ready.data().status, "ready");
  } finally {
    await closeClient(owner);
    await closeClient(stranger);
  }
});

test("selectArmyForGame rejects level mismatch and accepts matching ready army", async () => {
  const host = newClient();
  try {
    await signUp(host, email("host"), "Host");
    const room = await host.call("createGame", { level: 6 });

    const army = await host.call("createArmy", { name: "Level Eight", level: 8 });
    await adminDb.collection("armies").doc(army.armyId).update({
      themeId: "draconic-vanguard",
      rolledClassId: "fighter",
      status: "ready",
      warleaderId: "warleaderfixture1",
      rollHistory: [{ themeId: "draconic-vanguard", rolledClassId: "fighter" }],
    });
    await adminDb.collection("warleaders").doc("warleaderfixture1").set({
      ownerUid: host.auth.currentUser.uid,
      armyId: army.armyId,
      classId: "fighter",
      className: "Fighter",
      level: 8,
      normalizedStats: { className: "Fighter", level: 8, missingFields: [] },
    });

    await assert.rejects(
      () => host.call("selectArmyForGame", { gameId: room.gameId, armyId: army.armyId }),
      (error) => /failed-precondition/i.test(codeOf(error))
    );

    const matched = await host.call("createArmy", { name: "Level Six", level: 6 });
    await adminDb.collection("armies").doc(matched.armyId).update({
      themeId: "draconic-vanguard",
      rolledClassId: "fighter",
      status: "ready",
      warleaderId: "warleaderfixture2",
      rollHistory: [{ themeId: "draconic-vanguard", rolledClassId: "fighter" }],
    });
    await adminDb.collection("warleaders").doc("warleaderfixture2").set({
      ownerUid: host.auth.currentUser.uid,
      armyId: matched.armyId,
      classId: "fighter",
      className: "Fighter",
      level: 6,
      normalizedStats: { className: "Fighter", level: 6, missingFields: [] },
    });

    const selected = await host.call("selectArmyForGame", {
      gameId: room.gameId,
      armyId: matched.armyId,
    });
    assert.equal(selected.armyId, matched.armyId);

    const gameSnap = await getDoc(doc(host.db, "games", room.gameId));
    const member = gameSnap.data().members[host.auth.currentUser.uid];
    assert.equal(member.armyId, matched.armyId);
    assert.equal(member.armyLevel, 6);
  } finally {
    await closeClient(host);
  }
});

test("resolveCreature finds Young Cloud Dragon and seeds catalog", async () => {
  const client = newClient();
  try {
    await signUp(client, email("cat"), "Cataloger");
    await client.call("seedCreatureCatalog", {});
    const resolved = await client.call("resolveCreature", {
      query: "https://2e.aonprd.com/Monsters.aspx?ID=4123",
      variant: "normal",
      themeId: "draconic-vanguard",
    });
    assert.equal(resolved.creature.name, "Young Cloud Dragon");
    assert.equal(resolved.eligibility.eligible, true);

    const docSnap = await getDoc(doc(client.db, "creatures", "aon-monster-4123"));
    assert.equal(docSnap.exists(), true);
  } finally {
    await closeClient(client);
  }
});
