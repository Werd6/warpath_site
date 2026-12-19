import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { attachFixtureTable, buildGame } = require("../functions/domain.js");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = JSON.parse(readFileSync(path.join(root, "fixtures/m1-markers.json"), "utf8"));

/** Seed M2-style map+markers onto an emulator game for legacy table tests. */
export async function seedFixtureTable(adminDb, gameId, { hostUid, guestUid = null } = {}) {
  const base = buildGame({ hostUid, displayName: "Seed", level: 1 });
  if (guestUid) {
    base.memberUids.push(guestUid);
    base.members[guestUid] = { role: "player", seat: "1", ready: false, displayName: "Guest" };
  }
  const table = attachFixtureTable(base);
  await adminDb.collection("games").doc(gameId).update({
    map: table.map,
    markers: table.markers,
  });
  return { map: table.map, markers: table.markers, fixture: FIXTURE };
}
