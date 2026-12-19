import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { deleteApp, initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { getFirestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp: initAdmin, getApps } = require("firebase-admin/app");
const { getFirestore: getAdminFirestore } = require("firebase-admin/firestore");
import { seedFixtureTable } from "./helpers.js";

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
  const app = initializeApp(firebaseConfig, `m1-${clientSeq += 1}`);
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
  const credential = await createUserWithEmailAndPassword(client.auth, email, "test-pass-123");
  await client.call("updateDisplayName", { displayName });
  return credential.user;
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

test("two players share a room and an outsider cannot read or write it", async () => {
  const host = newClient();
  const guest = newClient();
  const outsider = newClient();
  const stranger = newClient();
  try {
    await signUp(host, email("ada"), "Ada");
    await signUp(guest, email("bea"), "Bea");
    await signUp(outsider, email("cy"), "Cy");

    const created = await host.call("createGame", { level: 6 });
    const joined = await guest.call("joinGame", { code: created.inviteCode });
    assert.equal(joined.gameId, created.gameId);
    assert.equal(joined.seat, "1");

    const again = await guest.call("joinGame", { code: created.inviteCode });
    assert.equal(again.alreadyMember, true);
    assert.equal(again.seat, "1");

    await assert.rejects(() => outsider.call("joinGame", { code: created.inviteCode }), (error) =>
      codeOf(error).includes("failed-precondition")
    );

    const gameRef = doc(host.db, "games", created.gameId);
    const visible = await getDoc(gameRef);
    assert.equal(visible.data().level, 6);
    assert.equal(visible.data().map, null);
    assert.deepEqual(visible.data().markers, {});

    await assert.rejects(() => getDoc(doc(outsider.db, "games", created.gameId)), (error) =>
      codeOf(error).includes("permission-denied")
    );
    await assert.rejects(
      () => updateDoc(doc(outsider.db, "games", created.gameId), { level: 1 }),
      (error) => codeOf(error).includes("permission-denied")
    );
    await assert.rejects(
      () => setDoc(doc(guest.db, "games", created.gameId), { level: 9 }),
      (error) => codeOf(error).includes("permission-denied")
    );
    await assert.rejects(() => getDocs(collection(guest.db, "games")), (error) =>
      codeOf(error).includes("permission-denied")
    );
    await assert.rejects(() => getDoc(doc(stranger.db, "games", created.gameId)), (error) =>
      codeOf(error).includes("permission-denied")
    );
    await assert.rejects(
      () => outsider.call("applyCommand", {
        gameId: created.gameId,
        commandId: commandId(),
        type: "moveOwnMarker",
        expectedRevision: 1,
        payload: { xFt: 3, yFt: 3 },
      }),
      (error) => codeOf(error).includes("permission-denied")
    );
  } finally {
    await Promise.all([host, guest, outsider, stranger].map(closeClient));
  }
});

test("shared marker state converges and unauthorized moves fail", async () => {
  const host = newClient();
  const guest = newClient();
  try {
    const hostUser = await signUp(host, email("host"), "Host");
    const guestUser = await signUp(guest, email("guest"), "Guest");
    const created = await host.call("createGame", {});
    await guest.call("joinGame", { code: created.inviteCode });
    await seedFixtureTable(adminDb, created.gameId, {
      hostUid: hostUser.uid,
      guestUid: guestUser.uid,
    });
    const guestRef = doc(guest.db, "games", created.gameId);
    const seen = waitFor(guestRef, (game) => game.markers["0"].xFt === 15 && game.level === 8);

    const moved = await host.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "setLevel",
      expectedRevision: 1,
      payload: { level: 8 },
    });
    assert.equal(moved.revision, 2);
    const placed = await host.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "moveOwnMarker",
      expectedRevision: 2,
      payload: { xFt: 15, yFt: 5, uid: guestUser.uid, seat: "1" },
    });
    assert.equal(placed.payload.seat, "0");

    const shared = await seen;
    assert.equal(shared.markers["0"].xFt, 15);
    assert.equal(shared.markers["0"].yFt, 5);
    assert.equal(shared.markers["0"].moveCount, 1);
    assert.equal(shared.markers["1"].ownerUid, guestUser.uid);
    assert.equal(shared.markers["1"].moveCount, 0);
    assert.equal(shared.members[hostUser.uid].role, "host");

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

    const corrected = await host.call("applyCommand", {
      gameId: created.gameId,
      commandId: commandId(),
      type: "hostCorrectMarker",
      expectedRevision: shared.revision,
      payload: { seat: "1", xFt: 40, yFt: 2 },
    });
    const after = await getDoc(doc(host.db, "games", created.gameId));
    assert.equal(after.data().markers["1"].xFt, 40);
    assert.equal(after.data().markers["1"].correctionCount, 1);
    assert.equal(after.data().markers["1"].moveCount, 0);
    assert.equal(after.data().revision, corrected.revision);

    await assert.rejects(
      () =>
        host.call("applyCommand", {
          gameId: created.gameId,
          commandId: commandId(),
          type: "moveOwnMarker",
          expectedRevision: 0,
          payload: { xFt: 99, yFt: 99 },
        }),
      (error) => codeOf(error).includes("aborted")
    );
    const unchanged = await getDoc(doc(host.db, "games", created.gameId));
    assert.equal(unchanged.data().markers["0"].xFt, 15);
  } finally {
    await Promise.all([host, guest].map(closeClient));
  }
});

test("a repeated command id does not apply twice", async () => {
  const host = newClient();
  const other = newClient();
  try {
    const hostUser = await signUp(host, email("idem"), "Idem");
    await signUp(other, email("other"), "Other");
    const created = await host.call("createGame", { level: 3 });
    await seedFixtureTable(adminDb, created.gameId, { hostUid: hostUser.uid });
    const command = {
      gameId: created.gameId,
      commandId: commandId(),
      type: "moveOwnMarker",
      expectedRevision: 0,
      payload: { xFt: 7, yFt: 8 },
    };
    const [first, second] = await Promise.all([
      host.call("applyCommand", command),
      host.call("applyCommand", command),
    ]);
    assert.equal(first.duplicate || second.duplicate, true);
    assert.equal(first.revision, 1);
    assert.equal(second.revision, 1);
    const game = await getDoc(doc(host.db, "games", created.gameId));
    assert.equal(game.data().markers["0"].moveCount, 1);
    assert.equal(game.data().markers["0"].xFt, 7);
    assert.equal(game.data().revision, 1);

    await assert.rejects(
      () =>
        host.call("applyCommand", {
          ...command,
          payload: { xFt: 1, yFt: 1 },
        }),
      (error) => codeOf(error).includes("already-exists")
    );
    await assert.rejects(
      () => other.call("applyCommand", command),
      (error) => codeOf(error).includes("already-exists") || codeOf(error).includes("permission-denied")
    );
    const still = await getDoc(doc(host.db, "games", created.gameId));
    assert.equal(still.data().markers["0"].moveCount, 1);
  } finally {
    await Promise.all([host, other].map(closeClient));
  }
});

test("reconnecting with the same account restores the committed room", async () => {
  const first = newClient();
  const emailAddress = email("resume");
  let gameId = "";
  try {
    const user = await signUp(first, emailAddress, "Resume");
    const created = await first.call("createGame", { level: 4 });
    gameId = created.gameId;
    await seedFixtureTable(adminDb, gameId, { hostUid: user.uid });
    await first.call("applyCommand", {
      gameId,
      commandId: commandId(),
      type: "moveOwnMarker",
      expectedRevision: 0,
      payload: { xFt: 22, yFt: 11 },
    });
    await signOut(first.auth);
  } finally {
    await closeClient(first);
  }

  const second = newClient();
  try {
    await signInWithEmailAndPassword(second.auth, emailAddress, "test-pass-123");
    const restored = await getDoc(doc(second.db, "games", gameId));
    assert.equal(restored.exists(), true);
    assert.equal(restored.data().level, 4);
    assert.equal(restored.data().markers["0"].xFt, 22);
    assert.equal(restored.data().markers["0"].yFt, 11);
    assert.equal(restored.data().revision, 1);
    assert.equal(restored.data().phase, "lobby");
  } finally {
    await closeClient(second);
  }
});

test("an expired invite cannot be used to join", async () => {
  const host = newClient();
  const guest = newClient();
  try {
    await signUp(host, email("expire-host"), "Host");
    await signUp(guest, email("expire-guest"), "Guest");
    const created = await host.call("createGame", {});
    await adminDb.collection("invites").doc(created.inviteCode).update({ expiresAt: Date.now() - 1000 });
    await assert.rejects(() => guest.call("joinGame", { code: created.inviteCode }), (error) =>
      codeOf(error).includes("failed-precondition")
    );
    const game = await getDoc(doc(host.db, "games", created.gameId));
    assert.equal(game.data().memberUids.length, 1);
  } finally {
    await Promise.all([host, guest].map(closeClient));
  }
});
