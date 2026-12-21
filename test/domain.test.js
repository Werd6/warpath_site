import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const {
  DomainError,
  applyCommandToState,
  assertInviteFresh,
  attachFixtureTable,
  buildGame,
  canonicalPayload,
  joinLobby,
  parseDiceFormula,
  sanitizeDisplayName,
} = require("../functions/domain.js");

const host = "hostuid01";
const guest = "guestuid1";

function lobby() {
  return attachFixtureTable(buildGame({ hostUid: host, displayName: "Ada", level: 6 }));
}

test("display names are trimmed and reject controls", () => {
  assert.equal(sanitizeDisplayName("  Ada   Lovelace "), "Ada Lovelace");
  assert.throws(() => sanitizeDisplayName("   "), DomainError);
  assert.throws(() => sanitizeDisplayName("bad\nname"), (error) => error.code === "invalid-argument");
});

test("lobby starts without a scenario map", () => {
  const game = buildGame({ hostUid: host, displayName: "Ada", level: 6 });
  assert.equal(game.phase, "lobby");
  assert.equal(game.map, null);
  assert.deepEqual(game.markers, {});
});

test("fixture table helper restores map and vitals for command tests", () => {
  const game = lobby();
  assert.equal(game.level, 6);
  assert.equal(game.revision, 0);
  assert.equal(game.round, 0);
  assert.deepEqual(game.memberUids, [host]);
  assert.equal(game.map.id, "barons-last-road");
  assert.equal(game.map.widthFt, null);
  assert.equal(game.map.heightFt, null);
  assert.equal(game.markers["0"].ownerUid, host);
  assert.equal(game.markers["1"].ownerUid, null);
  assert.equal(game.markers["0"].label, "Fixture marker A");
  assert.notEqual(game.markers["0"].label, game.markers["1"].label);
  assert.equal(game.markers["0"].hp, 20);
  assert.equal(game.markers["0"].baseSizeFt, 5);
  assert.equal(game.markers["0"].activated, false);
});

test("calibration without a scenario map is rejected", () => {
  const game = buildGame({ hostUid: host, displayName: "Ada", level: 6 });
  assert.throws(
    () =>
      applyCommandToState(game, {
        uid: host,
        type: "setMapCalibration",
        expectedRevision: 0,
        canonical: { widthFt: 220, heightFt: 150 },
      }),
    (error) => error.code === "failed-precondition"
  );
});

test("a player move ignores a forged uid and only moves that player's marker", () => {
  const game = lobby();
  const startB = game.markers["1"].xFt;
  const canonical = canonicalPayload("moveOwnMarker", { xFt: 12, yFt: 4, uid: guest, seat: "1" });
  assert.deepEqual(canonical, { xFt: 12, yFt: 4, markerId: null });
  const applied = applyCommandToState(game, {
    uid: host,
    type: "moveOwnMarker",
    expectedRevision: 0,
    canonical,
  });
  assert.equal(applied.game.markers["0"].xFt, 12);
  assert.equal(applied.game.markers["0"].moveCount, 1);
  assert.equal(applied.game.markers["1"].xFt, startB);
  assert.equal(applied.game.markers["1"].moveCount, 0);
  assert.equal(applied.game.revision, 1);
});

test("stale revisions and opponent corrections are rejected", () => {
  const game = lobby();
  const startA = game.markers["0"].xFt;
  assert.throws(
    () =>
      applyCommandToState(game, {
        uid: host,
        type: "moveOwnMarker",
        expectedRevision: 4,
        canonical: { xFt: 1, yFt: 1 },
      }),
    (error) => error.code === "aborted"
  );
  const joined = joinLobby(game, { uid: guest, displayName: "Bea" });
  assert.throws(
    () =>
      applyCommandToState(joined.game, {
        uid: guest,
        type: "hostCorrectMarker",
        expectedRevision: joined.game.revision,
        canonical: canonicalPayload("hostCorrectMarker", { seat: "0", xFt: 9, yFt: 9 }),
      }),
    (error) => error.code === "permission-denied"
  );
  assert.throws(
    () =>
      applyCommandToState(joined.game, {
        uid: guest,
        type: "setLevel",
        expectedRevision: joined.game.revision,
        canonical: { level: 2 },
      }),
    (error) => error.code === "permission-denied"
  );
  const moved = applyCommandToState(joined.game, {
    uid: guest,
    type: "moveOwnMarker",
    expectedRevision: joined.game.revision,
    canonical: { xFt: 1, yFt: 1 },
  });
  assert.equal(moved.game.markers["0"].xFt, startA);
  assert.equal(moved.game.markers["1"].xFt, 1);

  const movedOpponent = applyCommandToState(moved.game, {
    uid: guest,
    type: "moveOwnMarker",
    expectedRevision: moved.game.revision,
    canonical: { xFt: 3, yFt: 4, markerId: "0" },
  });
  assert.equal(movedOpponent.game.markers["0"].xFt, 3);
  assert.equal(movedOpponent.game.markers["0"].yFt, 4);
});

test("a third player cannot join a full lobby and an invite expiry is rejected", () => {
  const game = joinLobby(lobby(), { uid: guest, displayName: "Bea" }).game;
  assert.throws(
    () => joinLobby(game, { uid: "thirduid1", displayName: "Cy" }),
    (error) => error.code === "failed-precondition"
  );
  assert.throws(() => assertInviteFresh(Date.now() - 1), (error) => error.code === "failed-precondition");
  assert.doesNotThrow(() => assertInviteFresh(Date.now() + 1000));
});

test("rejoining returns the same seat without a second membership", () => {
  const game = lobby();
  const again = joinLobby(game, { uid: host, displayName: "Ada" });
  assert.equal(again.alreadyMember, true);
  assert.equal(again.seat, "0");
  assert.equal(again.game.revision, 0);
  assert.equal(again.game.memberUids.length, 1);
});

test("host calibrates the map without inventing an inch-to-foot rule", () => {
  const game = lobby();
  const applied = applyCommandToState(game, {
    uid: host,
    type: "setMapCalibration",
    expectedRevision: 0,
    canonical: canonicalPayload("setMapCalibration", { widthFt: 220, heightFt: 150 }),
  });
  assert.equal(applied.game.map.widthFt, 220);
  assert.equal(applied.game.map.heightFt, 150);
  assert.equal(applied.game.map.printedSize, '44" × 30"');
  assert.equal(applied.event.payload.mapId, "barons-last-road");
  assert.equal(applied.event.payload.printedSize, '44" × 30"');

  const joined = joinLobby(applied.game, { uid: guest, displayName: "Bea" });
  assert.throws(
    () =>
      applyCommandToState(joined.game, {
        uid: guest,
        type: "setMapCalibration",
        expectedRevision: joined.game.revision,
        canonical: { widthFt: 100, heightFt: 100 },
      }),
    (error) => error.code === "permission-denied"
  );
});

test("either seat can edit vitals and activation on any unit", () => {
  const joined = joinLobby(lobby(), { uid: guest, displayName: "Bea" });
  const guestOnHost = applyCommandToState(joined.game, {
    uid: guest,
    type: "setVitals",
    expectedRevision: joined.game.revision,
    canonical: canonicalPayload("setVitals", {
      seat: "0",
      hp: 1,
      tempHp: 0,
      conditions: ["prone"],
    }),
  });
  assert.equal(guestOnHost.game.markers["0"].hp, 1);
  assert.deepEqual(guestOnHost.game.markers["0"].conditions, ["prone"]);

  const guestVitals = applyCommandToState(guestOnHost.game, {
    uid: guest,
    type: "setVitals",
    expectedRevision: guestOnHost.game.revision,
    canonical: canonicalPayload("setVitals", {
      seat: "1",
      hp: 12,
      tempHp: 3,
      conditions: ["frightened"],
    }),
  });
  assert.equal(guestVitals.game.markers["1"].hp, 12);
  assert.equal(guestVitals.game.markers["1"].tempHp, 3);
  assert.deepEqual(guestVitals.game.markers["1"].conditions, ["frightened"]);

  const activated = applyCommandToState(guestVitals.game, {
    uid: guest,
    type: "setActivated",
    expectedRevision: guestVitals.game.revision,
    canonical: canonicalPayload("setActivated", { seat: "0", activated: true }),
  });
  assert.equal(activated.game.markers["0"].activated, true);

  const hostVitals = applyCommandToState(activated.game, {
    uid: host,
    type: "setVitals",
    expectedRevision: activated.game.revision,
    canonical: canonicalPayload("setVitals", {
      seat: "1",
      hp: 8,
      tempHp: 0,
      conditions: [],
    }),
  });
  assert.equal(hostVitals.game.markers["1"].hp, 8);

  const rounded = applyCommandToState(hostVitals.game, {
    uid: host,
    type: "setRound",
    expectedRevision: hostVitals.game.revision,
    canonical: canonicalPayload("setRound", { round: 2 }),
  });
  assert.equal(rounded.game.round, 2);
  assert.equal(rounded.game.markers["0"].activated, false);
  assert.equal(rounded.game.markers["1"].activated, false);
});

test("dice formulas are parsed and rolled on the server", () => {
  assert.deepEqual(parseDiceFormula("2d6+3"), {
    formula: "2d6+3",
    dice: [{ count: 2, sides: 6, sign: 1 }],
    count: 2,
    sides: 6,
    modifier: 3,
  });
  assert.deepEqual(parseDiceFormula("2d6+1d4+8"), {
    formula: "2d6+1d4+8",
    dice: [
      { count: 2, sides: 6, sign: 1 },
      { count: 1, sides: 4, sign: 1 },
    ],
    count: 2,
    sides: 6,
    modifier: 8,
  });
  assert.throws(() => parseDiceFormula("d20"), DomainError);
  const game = lobby();
  const rolled = applyCommandToState(game, {
    uid: host,
    type: "rollDice",
    expectedRevision: 0,
    canonical: canonicalPayload("rollDice", { formula: "1d4" }),
  });
  assert.equal(rolled.result.payload.formula, "1d4");
  assert.equal(rolled.result.payload.rolls.length, 1);
  assert.ok(rolled.result.payload.rolls[0] >= 1 && rolled.result.payload.rolls[0] <= 4);
  assert.equal(rolled.result.payload.total, rolled.result.payload.rolls[0]);
  assert.equal(Object.prototype.hasOwnProperty.call(canonicalPayload("rollDice", { formula: "1d20" }), "total"), false);

  const multi = applyCommandToState(rolled.game, {
    uid: host,
    type: "rollDice",
    expectedRevision: rolled.game.revision,
    canonical: canonicalPayload("rollDice", { formula: "2d6+1d4+8" }),
  });
  assert.equal(multi.result.payload.formula, "2d6+1d4+8");
  assert.equal(multi.result.payload.rolls.length, 3);
  assert.equal(multi.result.payload.modifier, 8);
  assert.equal(
    multi.result.payload.total,
    multi.result.payload.rolls.reduce((sum, value) => sum + value, 0) + 8
  );
});

test("chat messages are trimmed, stored with the sender's name, and whispers resolve the target", () => {
  const game = joinLobby(lobby(), { uid: guest, displayName: "Bea" }).game;
  assert.deepEqual(canonicalPayload("chatMessage", { text: "  hello\n  there  " }), {
    text: "hello there",
    whisperToUid: null,
  });
  assert.throws(() => canonicalPayload("chatMessage", { text: "   " }), DomainError);
  assert.throws(() => canonicalPayload("chatMessage", { text: "x".repeat(501) }), DomainError);
  assert.throws(
    () => canonicalPayload("chatMessage", { text: "hi", whisperToUid: "nope!" }),
    DomainError
  );

  const pub = applyCommandToState(game, {
    uid: guest,
    type: "chatMessage",
    expectedRevision: game.revision,
    canonical: canonicalPayload("chatMessage", { text: "nice hit" }),
  });
  assert.equal(pub.event.payload.displayName, "Bea");
  assert.equal(pub.event.payload.whisperToUid, null);
  assert.equal(pub.event.visibility, "members");

  const whisper = applyCommandToState(pub.game, {
    uid: guest,
    type: "chatMessage",
    expectedRevision: pub.game.revision,
    canonical: canonicalPayload("chatMessage", { text: "psst", whisperToUid: host }),
  });
  assert.equal(whisper.event.payload.whisperToUid, host);
  assert.equal(whisper.event.payload.whisperToName, "Ada");
  assert.equal(whisper.event.visibility, "whisper");

  assert.throws(
    () =>
      applyCommandToState(whisper.game, {
        uid: guest,
        type: "chatMessage",
        expectedRevision: whisper.game.revision,
        canonical: canonicalPayload("chatMessage", { text: "me?", whisperToUid: guest }),
      }),
    (error) => error.code === "invalid-argument"
  );
  assert.throws(
    () =>
      applyCommandToState(whisper.game, {
        uid: guest,
        type: "chatMessage",
        expectedRevision: whisper.game.revision,
        canonical: canonicalPayload("chatMessage", { text: "anyone?", whisperToUid: "outsider1" }),
      }),
    (error) => error.code === "invalid-argument"
  );
  assert.throws(
    () =>
      applyCommandToState(whisper.game, {
        uid: "outsider1",
        type: "chatMessage",
        expectedRevision: whisper.game.revision,
        canonical: canonicalPayload("chatMessage", { text: "intruder" }),
      }),
    DomainError
  );
});
