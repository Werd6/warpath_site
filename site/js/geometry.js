/**
 * Feet geometry for the M2 table. No Konva dependency.
 * Coordinates are in game-world feet. Screen pixels come from calibration, pan, and zoom.
 */

/** Matches functions/domain.js DEPLOY_TRAY_DEPTH_FT — seat edge staging strip. */
export const DEPLOY_TRAY_DEPTH_FT = 20;

export function isCalibrated(map) {
  return Boolean(
    map &&
      typeof map.widthFt === "number" &&
      typeof map.heightFt === "number" &&
      Number.isFinite(map.widthFt) &&
      Number.isFinite(map.heightFt) &&
      map.widthFt > 0 &&
      map.heightFt > 0
  );
}

export function isOnDeploymentTray(seat, xFt, map) {
  if (!isCalibrated(map) || typeof xFt !== "number") return false;
  if (String(seat) === "0") return xFt <= DEPLOY_TRAY_DEPTH_FT;
  if (String(seat) === "1") return xFt >= map.widthFt - DEPLOY_TRAY_DEPTH_FT;
  return false;
}

export function feetPerPixel(map, stageWidthPx) {
  if (!isCalibrated(map) || !stageWidthPx || stageWidthPx <= 0) return null;
  return map.widthFt / stageWidthPx;
}

/**
 * Convert a stage-local point (after dividing out stage scale/position) to feet.
 * stageLocalX/Y are in the unscaled stage content space where the map width is mapWidthPx.
 */
export function stageToFeet(stageLocalX, stageLocalY, map, mapWidthPx) {
  if (!isCalibrated(map) || !mapWidthPx || mapWidthPx <= 0) return null;
  const scale = map.widthFt / mapWidthPx;
  return {
    xFt: stageLocalX * scale,
    yFt: stageLocalY * scale,
  };
}

export function feetToStage(xFt, yFt, map, mapWidthPx) {
  if (!isCalibrated(map) || !mapWidthPx || mapWidthPx <= 0) return null;
  const scale = mapWidthPx / map.widthFt;
  return {
    x: xFt * scale,
    y: yFt * scale,
  };
}

export function distanceFt(a, b) {
  const dx = a.xFt - b.xFt;
  const dy = a.yFt - b.yFt;
  return Math.hypot(dx, dy);
}

/** Center-to-center distance in feet. */
export function centerToCenterFt(a, b) {
  return distanceFt(a, b);
}

/**
 * Base-to-base distance: center distance minus both radii.
 * Negative means overlapping bases; callers may clamp for display.
 */
export function baseToBaseFt(a, b) {
  const radiusA = (a.baseSizeFt || 0) / 2;
  const radiusB = (b.baseSizeFt || 0) / 2;
  return distanceFt(a, b) - radiusA - radiusB;
}

/**
 * Snap along a grid axis.
 * - Square centers (default): …, 2.5, 7.5, 12.5, … for step 5
 * - Vertices (`toVertex`): …, 0, 5, 10, 15, …
 */
export function snapFt(value, step = 5, { toVertex = false } = {}) {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  if (toVertex) return Math.round(value / step) * step;
  const half = step / 2;
  return Math.round((value - half) / step) * step + half;
}

/**
 * Token center snap by footprint.
 * Odd square counts (Tiny/Small/Medium/Huge) → square centers.
 * Even square counts (Large/Gargantuan) → vertices, so a 2×2 sits on four squares.
 */
export function snapTokenCenterFt(value, baseSizeFt, step = 5) {
  const base = Number(baseSizeFt);
  const face = Number.isFinite(base) && base > 0 ? base : step;
  const squares = Math.max(1, Math.round(face / step));
  return snapFt(value, step, { toVertex: squares % 2 === 0 });
}

/** Half the token face — used to keep the whole base on the map when clamping. */
export function tokenHalfFt(baseSizeFt, step = 5) {
  const base = Number(baseSizeFt);
  if (Number.isFinite(base) && base > 0) return base / 2;
  return step / 2;
}

export function clampFt(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Pointer on the page → feet on the map, given stage transform and calibration.
 * stageX/Y and scaleX/Y are Konva stage position and scale.
 */
export function pointerToFeet(pointer, stage, map, mapWidthPx) {
  if (!pointer || !stage || !isCalibrated(map) || !mapWidthPx) return null;
  const localX = (pointer.x - stage.x) / stage.scaleX;
  const localY = (pointer.y - stage.y) / stage.scaleY;
  return stageToFeet(localX, localY, map, mapWidthPx);
}

export function measureSegmentFt(from, to, mode = "center") {
  if (mode === "base") return baseToBaseFt(from, to);
  return centerToCenterFt(from, to);
}
