import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from "firebase/auth";
import { connectFirestoreEmulator, doc, getDoc, getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp: initAdmin, getApps } = require("firebase-admin/app");
const { getFirestore: getAdminFirestore } = require("firebase-admin/firestore");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE = JSON.parse(readFileSync(path.join(root, "fixtures/pathbuilder-sample.json"), "utf8"));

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
  const app = initializeApp(firebaseConfig, `paste-${clientSeq += 1}`);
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

function email(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
}

before(() => {
  if (getApps().length === 0) initAdmin({ projectId });
  adminDb = getAdminFirestore();
});

after(() => {
  adminDb = null;
});

test("paste Pathbuilder import + create unit owned by army", async () => {
  const client = newClient();
  try {
    await createUserWithEmailAndPassword(client.auth, email("paste"), "test-pass-123");
    await client.call("updateDisplayName", { displayName: "Paste Tester" });
    const created = await client.call("createArmy", { name: "Paste Army", level: 1 });
    // Force fighter roll so sample Fighter L1 matches
    await adminDb.collection("armies").doc(created.armyId).update({
      themeId: "the-hunt",
      rolledClassId: "fighter",
      rollHistory: [{ themeId: "the-hunt", rolledClassId: "fighter", themeRoll: 2, classRoll: 6 }],
      status: "draft",
    });

    const imported = await client.call("importWarleader", {
      armyId: created.armyId,
      pathbuilderJsonId: "488802",
      importMode: "paste",
      exportJson: JSON.stringify(SAMPLE),
    });
    assert.ok(imported.warleaderId);
    assert.equal(imported.importSource, "paste");
    assert.equal(imported.normalizedStats.className, "Fighter");

    const wl = await getDoc(doc(client.db, "warleaders", imported.warleaderId));
    assert.equal(wl.exists(), true);
    assert.equal(wl.data().importSource, "paste");

    const unit = await client.call("createUnit", {
      armyId: created.armyId,
      name: "Wolf",
      level: 1,
      notes: "Pack",
      statblockUrl: "https://2e.aonprd.com/Monsters.aspx?ID=1",
    });
    assert.ok(unit.unitId);
    const unitSnap = await getDoc(doc(client.db, "units", unit.unitId));
    assert.equal(unitSnap.exists(), true);
    assert.equal(unitSnap.data().name, "Wolf");
    assert.equal(unitSnap.data().statblockUrl, "https://2e.aonprd.com/Monsters.aspx?ID=1");
  } finally {
    await closeClient(client);
  }
});
