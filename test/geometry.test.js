import assert from "node:assert/strict";
import test from "node:test";
import {
  baseToBaseFt,
  centerToCenterFt,
  feetToStage,
  isCalibrated,
  measureSegmentFt,
  pointerToFeet,
  snapFt,
  snapTokenCenterFt,
  stageToFeet,
  tokenHalfFt,
} from "../site/js/geometry.js";

const map = { widthFt: 220, heightFt: 150 };
const mapWidthPx = 880;

test("calibration requires positive width and height in feet", () => {
  assert.equal(isCalibrated(null), false);
  assert.equal(isCalibrated({ widthFt: 220, heightFt: null }), false);
  assert.equal(isCalibrated(map), true);
});

test("a 30 ft segment stays 30 ft after a zoom change", () => {
  const from = { xFt: 10, yFt: 10, baseSizeFt: 5 };
  const to = { xFt: 40, yFt: 10, baseSizeFt: 5 };
  assert.equal(centerToCenterFt(from, to), 30);

  const stageFrom = feetToStage(from.xFt, from.yFt, map, mapWidthPx);
  const stageTo = feetToStage(to.xFt, to.yFt, map, mapWidthPx);
  const zoom = 2.5;
  const pan = { x: 40, y: -12 };
  const pointerFrom = {
    x: stageFrom.x * zoom + pan.x,
    y: stageFrom.y * zoom + pan.y,
  };
  const pointerTo = {
    x: stageTo.x * zoom + pan.x,
    y: stageTo.y * zoom + pan.y,
  };
  const a = pointerToFeet(pointerFrom, { x: pan.x, y: pan.y, scaleX: zoom, scaleY: zoom }, map, mapWidthPx);
  const b = pointerToFeet(pointerTo, { x: pan.x, y: pan.y, scaleX: zoom, scaleY: zoom }, map, mapWidthPx);
  assert.ok(a && b);
  assert.equal(Number(measureSegmentFt(a, b, "center").toFixed(6)), 30);
});

test("stage and feet convert through the calibrated map width", () => {
  const stage = feetToStage(110, 75, map, mapWidthPx);
  assert.equal(stage.x, 440);
  assert.equal(stage.y, 300);
  const feet = stageToFeet(440, 300, map, mapWidthPx);
  assert.deepEqual(feet, { xFt: 110, yFt: 75 });
});

test("base-to-base subtracts both radii", () => {
  const a = { xFt: 0, yFt: 0, baseSizeFt: 5 };
  const b = { xFt: 30, yFt: 0, baseSizeFt: 5 };
  assert.equal(baseToBaseFt(a, b), 25);
  assert.equal(measureSegmentFt(a, b, "base"), 25);
});

test("snap lands on square centers, not vertices", () => {
  assert.equal(snapFt(0, 5), 2.5);
  assert.equal(snapFt(4, 5), 2.5);
  assert.equal(snapFt(5, 5), 7.5);
  assert.equal(snapFt(13, 5), 12.5);
  assert.equal(snapFt(12, 5), 12.5);
});

test("vertex snap lands on grid intersections", () => {
  assert.equal(snapFt(0, 5, { toVertex: true }), 0);
  assert.equal(snapFt(2, 5, { toVertex: true }), 0);
  assert.equal(snapFt(3, 5, { toVertex: true }), 5);
  assert.equal(snapFt(7, 5, { toVertex: true }), 5);
  assert.equal(snapFt(12.4, 5, { toVertex: true }), 10);
});

test("token center snap uses square centers for odd faces and vertices for even", () => {
  assert.equal(snapTokenCenterFt(4, 5), 2.5); // Medium
  assert.equal(snapTokenCenterFt(4, 2.5), 2.5); // Tiny → 1 square
  assert.equal(snapTokenCenterFt(6, 10), 5); // Large → vertex
  assert.equal(snapTokenCenterFt(9, 15), 7.5); // Huge → center
  assert.equal(snapTokenCenterFt(11, 20), 10); // Gargantuan → vertex
  assert.equal(tokenHalfFt(10), 5);
  assert.equal(tokenHalfFt(5), 2.5);
});
