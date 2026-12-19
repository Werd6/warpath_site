import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const {
  DomainError,
  applyCommandToState,
  attachFixtureTable,
  buildGame,
  canonicalPayload,
  joinLobby,
} = require("../functions/domain.js");

const host = "hostuid01";
const guest = "guestuid1";

function room() {
  let game = buildGame({ hostUid: host, displayName: "Host" });
  const joined = joinLobby(game, { uid: guest, displayName: "Guest" });
  game = joined.game;
  game = attachFixtureTable(game);
  game.map = {
    id: "map1",
    name: "Test",
    mapImage: "/x.png",
    printedSize: '44" × 30"',
    widthFt: 100,
    heightFt: 80,
  };
  game.phase = "combat";
  game.overlays = { aoes: [] };
  game.markers = {
    u1: {
      ownerUid: host,
      seat: "0",
      unitId: "u1",
      xFt: 20,
      yFt: 20,
      label: "Host Unit",
      moveCount: 0,
      correctionCount: 0,
      hp: 20,
      tempHp: 0,
      conditions: [],
      activated: false,
      baseSizeFt: 5,
      deployed: true,
      onTray: false,
      hidden: false,
      adHoc: false,
    },
  };
  return game;
}

test("placeAoe stores public overlay and clearAoe removes it", () => {
  let game = room();
  const placed = applyCommandToState(game, {
    uid: host,
    type: "placeAoe",
    expectedRevision: game.revision,
    canonical: {
      kind: "burst",
      xFt: 40,
      yFt: 30,
      sizeFt: 30,
      rotationDeg: 0,
      widthFt: null,
      label: null,
    },
  });
  assert.equal(placed.game.overlays.aoes.length, 1);
  assert.equal(placed.game.overlays.aoes[0].kind, "burst");
  const aoeId = placed.game.overlays.aoes[0].id;
  const cleared = applyCommandToState(placed.game, {
    uid: host,
    type: "clearAoe",
    expectedRevision: placed.game.revision,
    canonical: { aoeId },
  });
  assert.equal(cleared.game.overlays.aoes.length, 0);
});

test("createTableToken and deleteTableToken", () => {
  let game = room();
  const created = applyCommandToState(game, {
    uid: guest,
    type: "createTableToken",
    expectedRevision: game.revision,
    canonical: {
      label: "Summon",
      xFt: 55,
      yFt: 40,
      size: "Medium",
      baseSizeFt: 5,
      imageUrl: null,
      statblockUrl: null,
      hidden: true,
      hp: 1,
    },
  });
  const markerId = created.result.payload.markerId;
  assert.ok(created.game.markers[markerId]);
  assert.equal(created.game.markers[markerId].adHoc, true);
  assert.equal(created.game.markers[markerId].hidden, true);
  const deleted = applyCommandToState(created.game, {
    uid: guest,
    type: "deleteTableToken",
    expectedRevision: created.game.revision,
    canonical: { markerId },
  });
  assert.equal(deleted.game.markers[markerId], undefined);
});

test("setMarkerHidden toggles visibility flag", () => {
  let game = room();
  const hidden = applyCommandToState(game, {
    uid: host,
    type: "setMarkerHidden",
    expectedRevision: game.revision,
    canonical: { markerId: "u1", hidden: true },
  });
  assert.equal(hidden.game.markers.u1.hidden, true);
});

test("pingAt records coordinates in event payload", () => {
  let game = room();
  const pinged = applyCommandToState(game, {
    uid: guest,
    type: "pingAt",
    expectedRevision: game.revision,
    canonical: { xFt: 12, yFt: 18 },
  });
  assert.equal(pinged.event.type, "pingAt");
  assert.equal(pinged.event.payload.xFt, 12);
  assert.equal(pinged.event.payload.yFt, 18);
});

test("placeAoe rejects invalid size", () => {
  assert.throws(
    () =>
      canonicalPayload("placeAoe", {
        kind: "cone",
        xFt: 10,
        yFt: 10,
        sizeFt: 7,
        rotationDeg: 90,
      }),
    DomainError
  );
});
