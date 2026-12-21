import {
  baseToBaseFt,
  centerToCenterFt,
  DEPLOY_TRAY_DEPTH_FT,
  feetToStage,
  isCalibrated,
  pointerToFeet,
  snapTokenCenterFt,
  stageToFeet,
  tokenHalfFt,
} from "./geometry.js";

const TOKEN_COLORS = {
  "0": { fill: "#56b389", stroke: "#081610" },
  "1": { fill: "#c9a46c", stroke: "#1a1208" },
};

function initialsFromLabel(label) {
  const parts = String(label || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] || ""}${parts[parts.length - 1][0] || ""}`.toUpperCase();
}

export function createBattlefield(container, options = {}) {
  const Konva = window.Konva;
  if (!Konva) throw new Error("Konva failed to load.");

  const state = {
    game: null,
    member: null,
    memberUid: null,
    mapWidthPx: 900,
    snap: Boolean(options.snap),
    rulerMode: options.rulerMode || "center",
    interactionMode: options.interactionMode || "select",
    aoeKind: options.aoeKind || "burst",
    aoeSizeFt: options.aoeSizeFt || 30,
    aoeWidthFt: options.aoeWidthFt || 5,
    measuring: false,
    measureFrom: null,
    toolDrag: null,
    lastOwn: null,
    onCommitMove: options.onCommitMove || (() => {}),
    onHostCorrect: options.onHostCorrect || (() => {}),
    onSelectSeat: options.onSelectSeat || (() => {}),
    onPing: options.onPing || (() => {}),
    onPlaceAoe: options.onPlaceAoe || (() => {}),
    onPlaceToken: options.onPlaceToken || (() => {}),
    selectedMarkerId: null,
    suppressMoveAnim: false,
  };

  const aoeGroup = new Konva.Group({ listening: false });
  const pingGroup = new Konva.Group({ listening: false });
  const previewShape = new Konva.Shape({ listening: false, visible: false });

  const stage = new Konva.Stage({
    container,
    width: Math.max(container.clientWidth || 900, 320),
    height: 520,
    draggable: false,
  });
  const stageEl = stage.container();
  if (stageEl) {
    stageEl.style.touchAction = "none";
    stageEl.style.userSelect = "none";
  }

  const mapLayer = new Konva.Layer();
  const tokenLayer = new Konva.Layer();
  const overlayLayer = new Konva.Layer();
  stage.add(mapLayer, tokenLayer, overlayLayer);

  const mapImage = new Konva.Image({ x: 0, y: 0, listening: false });
  mapLayer.add(mapImage);

  const trayOverlay = new Konva.Shape({
    listening: false,
    sceneFunc(context, shape) {
      const game = state.game;
      if (game?.phase !== "deployment" || !isCalibrated(game?.map)) return;
      const widthPx = state.mapWidthPx;
      const heightPx = (game.map.heightFt / game.map.widthFt) * widthPx;
      const depthPx = (DEPLOY_TRAY_DEPTH_FT / game.map.widthFt) * widthPx;
      context.fillStyle = "rgba(86, 179, 137, 0.14)";
      context.fillRect(0, 0, depthPx, heightPx);
      context.fillStyle = "rgba(201, 164, 108, 0.14)";
      context.fillRect(widthPx - depthPx, 0, depthPx, heightPx);
      context.fillStrokeShape(shape);
    },
  });
  mapLayer.add(trayOverlay);

  const grid = new Konva.Shape({
    listening: false,
    sceneFunc(context, shape) {
      const game = state.game;
      if (!isCalibrated(game?.map)) return;
      const widthPx = state.mapWidthPx;
      const heightPx = (game.map.heightFt / game.map.widthFt) * widthPx;
      const step = feetToStage(5, 0, game.map, widthPx)?.x || 0;
      if (step < 4) return;
      context.beginPath();
      for (let x = 0; x <= widthPx + 0.1; x += step) {
        context.moveTo(x, 0);
        context.lineTo(x, heightPx);
      }
      for (let y = 0; y <= heightPx + 0.1; y += step) {
        context.moveTo(0, y);
        context.lineTo(widthPx, y);
      }
      context.strokeStyle = "rgba(255,255,255,0.12)";
      context.lineWidth = 1;
      context.stroke();
      context.fillStrokeShape(shape);
    },
  });
  mapLayer.add(grid);

  const measureLine = new Konva.Line({
    points: [],
    stroke: "#f5f5f5",
    strokeWidth: 2,
    dash: [8, 6],
    listening: false,
    visible: false,
  });
  const measureLabel = new Konva.Text({
    text: "",
    fontSize: 16,
    fontFamily: "Crimson Pro, Georgia, serif",
    fill: "#f5f5f5",
    listening: false,
    visible: false,
  });
  overlayLayer.add(aoeGroup, pingGroup, previewShape, measureLine, measureLabel);

  function syncCursor() {
    const mode = state.interactionMode;
    if (mode === "select") container.style.cursor = "default";
    else if (mode === "measure" || mode === "aoe" || mode === "pointer" || mode === "token") {
      container.style.cursor = "crosshair";
    } else container.style.cursor = "default";
  }

  function canSeeMarkerDetails(marker) {
    if (!marker?.hidden) return true;
    if (!state.member) return false;
    return (
      marker.ownerUid === state.memberUid ||
      state.member.role === "host" ||
      marker.seat === state.member.seat
    );
  }

  function feetFromPointer() {
    if (!isCalibrated(state.game?.map)) return null;
    const pointer = stage.getPointerPosition();
    if (!pointer) return null;
    return pointerToFeet(
      pointer,
      { x: stage.x(), y: stage.y(), scaleX: stage.scaleX(), scaleY: stage.scaleY() },
      state.game.map,
      state.mapWidthPx
    );
  }

  function drawAoeScene(context, aoe, map, widthPx) {
    const origin = feetToStage(aoe.xFt, aoe.yFt, map, widthPx);
    if (!origin) return;
    const pxPerFt = widthPx / map.widthFt;
    const sizePx = aoe.sizeFt * pxPerFt;
    context.save();
    context.translate(origin.x, origin.y);
    context.rotate(((aoe.rotationDeg || 0) * Math.PI) / 180);
    context.fillStyle = "rgba(86, 179, 137, 0.22)";
    context.strokeStyle = "rgba(245, 245, 245, 0.85)";
    context.lineWidth = 2;
    if (aoe.kind === "burst") {
      context.beginPath();
      context.arc(0, 0, sizePx, 0, Math.PI * 2);
      context.closePath();
      context.fill();
      context.stroke();
    } else if (aoe.kind === "cone") {
      // 90° cone along +x after rotation.
      context.beginPath();
      context.moveTo(0, 0);
      context.arc(0, 0, sizePx, -Math.PI / 4, Math.PI / 4);
      context.closePath();
      context.fill();
      context.stroke();
    } else if (aoe.kind === "line") {
      const half = ((aoe.widthFt || 5) * pxPerFt) / 2;
      context.beginPath();
      context.rect(0, -half, sizePx, half * 2);
      context.closePath();
      context.fill();
      context.stroke();
    }
    context.restore();
  }

  function redrawAoes() {
    aoeGroup.destroyChildren();
    const game = state.game;
    const map = game?.map;
    if (!game || !isCalibrated(map)) {
      overlayLayer.batchDraw();
      return;
    }
    const widthPx = state.mapWidthPx;
    for (const aoe of game.overlays?.aoes || []) {
      const shape = new Konva.Shape({
        listening: false,
        sceneFunc(context) {
          drawAoeScene(context, aoe, map, widthPx);
        },
      });
      aoeGroup.add(shape);
    }
    overlayLayer.batchDraw();
  }

  function playPing(xFt, yFt) {
    const map = state.game?.map;
    if (!isCalibrated(map)) return;
    const pos = feetToStage(xFt, yFt, map, state.mapWidthPx);
    if (!pos) return;
    const ring = new Konva.Circle({
      x: pos.x,
      y: pos.y,
      radius: 8,
      stroke: "#f5f5f5",
      strokeWidth: 3,
      opacity: 1,
      listening: false,
    });
    pingGroup.add(ring);
    const tween = new Konva.Tween({
      node: ring,
      duration: 1.2,
      radius: 48,
      opacity: 0,
      easing: Konva.Easings.EaseOut,
      onFinish() {
        ring.destroy();
        overlayLayer.batchDraw();
      },
    });
    tween.play();
    overlayLayer.batchDraw();
  }

  const tokens = new Map();
  const portraitCache = new Map();
  /** Local positions after drag/nudge until the server catches up (prevents rubber-banding). */
  const optimisticPos = new Map();
  const NUDGE_COMMIT_MS = 500;
  let nudgeTimer = 0;
  let pendingNudge = null;

  function loadPortrait(url) {
    if (!url) return Promise.resolve(null);
    if (portraitCache.has(url)) return portraitCache.get(url);
    const pending = new Promise((resolve) => {
      const image = new window.Image();
      // Avoid crossOrigin — most unit-art hosts omit CORS and would fail the load.
      // Konva only needs CORS if we export the canvas.
      image.onload = () => resolve(image);
      image.onerror = () => {
        portraitCache.delete(url);
        resolve(null);
      };
      image.src = url;
    });
    portraitCache.set(url, pending);
    return pending;
  }

  function rememberOptimistic(markerId, xFt, yFt) {
    if (markerId == null) return;
    optimisticPos.set(String(markerId), { xFt, yFt });
  }

  function reconcileOptimistic(game) {
    for (const [markerId, pos] of [...optimisticPos.entries()]) {
      const marker = game?.markers?.[markerId];
      if (!marker) {
        optimisticPos.delete(markerId);
        continue;
      }
      if (Math.abs(Number(marker.xFt) - pos.xFt) < 0.05 && Math.abs(Number(marker.yFt) - pos.yFt) < 0.05) {
        optimisticPos.delete(markerId);
      }
    }
  }

  function stopMoveTween(token) {
    if (!token?.moveTween) return;
    token.moveTween.destroy();
    token.moveTween = null;
    token.tweenTarget = null;
  }

  function animateTokenTo(token, pos, distFt) {
    stopMoveTween(token);
    if (distFt < 0.05) {
      token.group.position({ x: pos.x, y: pos.y });
      return;
    }
    // ~80 ft/s, clamped so short nudges feel snappy and long moves aren't sluggish.
    const duration = Math.min(0.55, Math.max(0.18, distFt / 80));
    token.tweenTarget = { x: pos.x, y: pos.y };
    token.moveTween = new Konva.Tween({
      node: token.group,
      duration,
      x: pos.x,
      y: pos.y,
      easing: Konva.Easings.EaseInOut,
      onFinish() {
        token.moveTween = null;
        token.tweenTarget = null;
      },
    });
    token.moveTween.play();
  }

  function viewportSize() {
    const winW = Math.floor(window.visualViewport?.width || window.innerWidth || 900);
    const winH = Math.floor(window.visualViewport?.height || window.innerHeight || 520);
    // Prefer the container, but never trust a stale/zero size from a just-unhidden shell
    // (that previously left a ~900px stage inside a ~390px phone and blew up tokens).
    const rawW = container.clientWidth || 0;
    const rawH = container.clientHeight || 0;
    const width = Math.max(rawW > 40 ? Math.min(rawW, winW) : winW, 320);
    const height = Math.max(rawH > 40 ? Math.min(rawH, winH) : winH, 320);
    return { width, height };
  }

  function resize({ refit = false } = {}) {
    if (disposed) return;
    const { width, height } = viewportSize();
    stage.width(width);
    stage.height(height);
    state.mapWidthPx = width;
    state.suppressMoveAnim = true;
    for (const token of tokens.values()) stopMoveTween(token);
    redraw();
    if (refit) fitView();
    state.suppressMoveAnim = false;
  }

  function fitView() {
    const map = state.game?.map;
    if (!isCalibrated(map)) {
      stage.scale({ x: 1, y: 1 });
      stage.position({ x: 0, y: 0 });
      return;
    }
    const widthPx = state.mapWidthPx;
    const heightPx = (map.heightFt / map.widthFt) * widthPx;
    const pad = 12;
    const availW = Math.max(stage.width() - pad * 2, 1);
    const availH = Math.max(stage.height() - pad * 2, 1);
    let scale = Math.min(availW / widthPx, availH / heightPx, 1);

    // Narrow screens: fitting map width makes Medium (5 ft) bases huge on small boards.
    // Cap on-screen feet scale so a 5 ft token is ~18–22px across; pinch can zoom in.
    if (stage.width() <= 768) {
      const maxPxPerFt = 3.6; // Medium diameter ≈ 18px
      const pxPerFtAt1 = widthPx / map.widthFt;
      if (pxPerFtAt1 > 0) {
        scale = Math.min(scale, maxPxPerFt / pxPerFtAt1);
      }
    }

    stage.scale({ x: scale, y: scale });
    stage.position({
      x: (stage.width() - widthPx * scale) / 2,
      y: (stage.height() - heightPx * scale) / 2,
    });
  }

  function loadMapImage(src) {
    return new Promise((resolve, reject) => {
      const image = new window.Image();
      image.onload = () => resolve(image);
      const webp = src.replace(/^(\/gallery\/.+)\.png$/i, "$1.webp");
      image.onerror = () => {
        if (image.src.endsWith(".webp") && webp !== src) {
          image.onerror = () => reject(new Error("Map image failed to load."));
          image.src = src;
          return;
        }
        reject(new Error("Map image failed to load."));
      };
      image.src = webp;
    });
  }

  async function ensureMap(game) {
    if (!game?.map?.mapImage) {
      mapImage.image(null);
      mapImage.setAttr("src", null);
      return;
    }
    if (mapImage.image() && mapImage.getAttr("src") === game.map.mapImage) return;
    const image = await loadMapImage(game.map.mapImage);
    mapImage.image(image);
    mapImage.setAttr("src", game.map.mapImage);
  }

  function tokenRadiusPx(marker, map) {
    if (!isCalibrated(map)) return 14;
    const baseFt = Number(marker.baseSizeFt);
    const radiusFt = (Number.isFinite(baseFt) && baseFt > 0 ? baseFt : 5) / 2;
    const stagePoint = feetToStage(radiusFt, 0, map, state.mapWidthPx);
    // Keep a small floor in stage space; fitView scale handles on-screen size on phones.
    return Math.max(6, stagePoint?.x || 14);
  }

  function ensureToken(seat) {
    if (tokens.has(seat)) return tokens.get(seat);
    const colors = TOKEN_COLORS[seat] || TOKEN_COLORS["0"];
    const group = new Konva.Group({ draggable: false, name: `seat-${seat}` });
    const circle = new Konva.Circle({
      radius: 18,
      fill: colors.fill,
      stroke: colors.stroke,
      strokeWidth: 3,
      shadowColor: "black",
      shadowBlur: 8,
      shadowOpacity: 0.35,
    });
    const portraitClip = new Konva.Group({ listening: false });
    const portrait = new Konva.Image({
      image: null,
      visible: false,
      listening: false,
    });
    portraitClip.add(portrait);
    const label = new Konva.Text({
      text: "",
      fontSize: 14,
      fontFamily: "Cinzel, serif",
      fill: "#f5f5f5",
      align: "center",
      listening: false,
      shadowColor: "#081610",
      shadowBlur: 4,
      shadowOpacity: 0.85,
    });
    const hpBarBg = new Konva.Rect({
      height: 5,
      cornerRadius: 2.5,
      fill: "rgba(8, 18, 14, 0.88)",
      stroke: "rgba(255, 255, 255, 0.25)",
      strokeWidth: 0.75,
      listening: false,
    });
    const hpBarFill = new Konva.Rect({
      height: 5,
      cornerRadius: 2.5,
      fill: "#56b389",
      listening: false,
    });
    const hpBarTemp = new Konva.Rect({
      height: 5,
      cornerRadius: 2.5,
      fill: "#6eb5ff",
      visible: false,
      listening: false,
    });
    const condBg = new Konva.Rect({
      height: 13,
      cornerRadius: 6,
      fill: "rgba(24, 16, 6, 0.92)",
      stroke: "#e8c35a",
      strokeWidth: 1,
      visible: false,
      listening: false,
    });
    const condText = new Konva.Text({
      text: "",
      fontSize: 9,
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontStyle: "bold",
      fill: "#ffe28a",
      align: "center",
      visible: false,
      listening: false,
    });
    const hp = new Konva.Text({
      text: "",
      fontSize: 10,
      fontFamily: "Crimson Pro, Georgia, serif",
      fill: "#f5f5f5",
      align: "center",
      y: 10,
      listening: false,
      shadowColor: "#081610",
      shadowBlur: 3,
      shadowOpacity: 0.9,
    });
    group.add(circle, portraitClip, label, hpBarBg, hpBarFill, hpBarTemp, hp, condBg, condText);
    group.on("click tap", () => {
      state.selectedMarkerId = seat;
      state.onSelectSeat(seat);
      redraw();
    });
    group.on("dragstart", () => {
      if (pendingNudge?.markerId === seat) {
        pendingNudge = null;
        if (nudgeTimer) {
          window.clearTimeout(nudgeTimer);
          nudgeTimer = 0;
        }
      }
      group.setAttr("draggingSeat", seat);
    });
    group.on("dragend", () => {
      group.setAttr("draggingSeat", null);
      const game = state.game;
      if (!game || !isCalibrated(game.map)) return;
      const marker = game.markers?.[seat];
      const feet = stageToFeet(group.x(), group.y(), game.map, state.mapWidthPx);
      if (!feet) return;
      let xFt = feet.xFt;
      let yFt = feet.yFt;
      const baseSizeFt = marker?.baseSizeFt;
      if (state.snap) {
        xFt = snapTokenCenterFt(xFt, baseSizeFt);
        yFt = snapTokenCenterFt(yFt, baseSizeFt);
        const half = tokenHalfFt(baseSizeFt);
        xFt = Math.min(game.map.widthFt - half, Math.max(half, xFt));
        yFt = Math.min(game.map.heightFt - half, Math.max(half, yFt));
      } else {
        xFt = Math.min(game.map.widthFt, Math.max(0, xFt));
        yFt = Math.min(game.map.heightFt, Math.max(0, yFt));
      }
      const snapped = feetToStage(xFt, yFt, game.map, state.mapWidthPx);
      if (snapped) group.position(snapped);
      rememberOptimistic(seat, xFt, yFt);
      if (state.member && marker) {
        state.onCommitMove({ xFt, yFt, markerId: seat });
      }
    });
    tokenLayer.add(group);
    tokens.set(seat, {
      group,
      circle,
      portrait,
      portraitClip,
      label,
      hp,
      hpBarBg,
      hpBarFill,
      hpBarTemp,
      condBg,
      condText,
      portraitUrl: null,
      moveTween: null,
      tweenTarget: null,
      lastFt: null,
      placed: false,
    });
    return tokens.get(seat);
  }

  function redraw() {
    const game = state.game;
    if (!game) return;
    const map = game.map;
    const widthPx = state.mapWidthPx;
    const heightPx = isCalibrated(map)
      ? (map.heightFt / map.widthFt) * widthPx
      : 520;
    mapImage.width(widthPx);
    mapImage.height(heightPx);
    trayOverlay.visible(game.phase === "deployment" && isCalibrated(map));
    grid.visible(isCalibrated(map));
    grid.getLayer()?.batchDraw();

    Object.entries(game.markers || {}).forEach(([markerId, marker]) => {
      const token = ensureToken(markerId);
      const local = optimisticPos.get(markerId);
      const xFt = local ? local.xFt : marker.xFt;
      const yFt = local ? local.yFt : marker.yFt;
      const pos = isCalibrated(map)
        ? feetToStage(xFt, yFt, map, widthPx)
        : { x: 80 + (Number(markerId) || 0) * 40, y: 80 + (marker.seat === "1" ? 60 : 0) };
      const onTray = game.phase === "deployment" && marker.deployed === false;
      const canDrag =
        state.interactionMode === "select" &&
        Boolean(state.member) &&
        isCalibrated(map);
      // Undeployed tray units: rearrange on tray anytime; drag-off deploy enforces turn server-side.
      const dragging = token.group.getAttr("draggingSeat") === markerId;
      if (dragging) {
        stopMoveTween(token);
      } else if (local) {
        // Local drag/nudge — stay glued to the pointer / keys.
        stopMoveTween(token);
        token.group.position({ x: pos.x, y: pos.y });
      } else {
        const prevFt = token.lastFt;
        const distFt = prevFt
          ? Math.hypot(Number(xFt) - Number(prevFt.xFt), Number(yFt) - Number(prevFt.yFt))
          : 0;
        const moved =
          token.placed &&
          prevFt &&
          isCalibrated(map) &&
          !state.suppressMoveAnim &&
          distFt > 0.05;
        if (moved) {
          animateTokenTo(token, pos, distFt);
        } else if (!token.moveTween) {
          token.group.position({ x: pos.x, y: pos.y });
        } else if (
          token.tweenTarget &&
          (Math.abs(token.tweenTarget.x - pos.x) > 0.5 || Math.abs(token.tweenTarget.y - pos.y) > 0.5)
        ) {
          // Another move arrived mid-flight — glide toward the new spot from here.
          const here = stageToFeet(token.group.x(), token.group.y(), map, widthPx);
          const remain = here
            ? Math.hypot(Number(xFt) - here.xFt, Number(yFt) - here.yFt)
            : distFt;
          animateTokenTo(token, pos, remain || distFt);
        }
        token.placed = true;
      }
      token.lastFt = { xFt: Number(xFt), yFt: Number(yFt) };
      token.group.draggable(canDrag);
      const radius = tokenRadiusPx(marker, map);
      token.circle.radius(radius);
      const selected = state.selectedMarkerId === markerId;
      const seatColors = TOKEN_COLORS[marker.seat] || TOKEN_COLORS["0"];
      const reveal = canSeeMarkerDetails(marker);
      const opacity = marker.activated ? 0.55 : onTray ? 0.75 : 1;

      if (!reveal) {
        // Opponent view of a hidden token: blank ghost that still occupies space.
        token.circle.fill("rgba(40, 40, 40, 0.85)");
        token.circle.opacity(0.7);
        token.circle.dash([4, 4]);
        token.circle.stroke(selected ? "#f5f5f5" : "rgba(245,245,245,0.55)");
        token.circle.strokeWidth(selected ? 3 : 2);
        token.portrait.visible(false);
        token.portraitClip.clipFunc(null);
        token.label.visible(true);
        token.label.text("?");
        token.label.fontSize(Math.max(12, Math.round(radius * 0.85)));
        token.label.offsetX(token.label.width() / 2);
        token.label.offsetY(token.label.height() / 2);
        token.hp.visible(false);
        token.hpBarBg.visible(false);
        token.hpBarFill.visible(false);
        token.hpBarTemp.visible(false);
        token.condBg.visible(false);
        token.condText.visible(false);
        token.lastFt = { xFt: Number(xFt), yFt: Number(yFt) };
        return;
      }

      const isAlly =
        !state.member ||
        marker.ownerUid === state.memberUid ||
        (state.member.seat != null && marker.seat === state.member.seat);
      const isPlaceholderIcon = typeof marker.imageUrl === "string" && marker.imageUrl.includes("/assets/tokens/");
      const teamDisc = isAlly ? "#101010" : "#2c1116";
      const teamRim = isAlly ? "#56b389" : "#e05252";

      if (isPlaceholderIcon) {
        token.circle.fill(teamDisc);
      } else if (marker.themeColor) {
        token.circle.fill(marker.themeColor);
      } else {
        token.circle.fill(seatColors.fill);
      }
      const isKo = Number(marker.hp) <= 0;
      const effectiveOpacity = isKo ? Math.min(opacity, 0.45) : opacity;
      token.circle.opacity(effectiveOpacity);
      token.circle.dash(marker.hidden ? [5, 4] : onTray ? [6, 4] : marker.activated ? [4, 3] : []);
      token.circle.stroke(selected ? "#f5f5f5" : isKo ? "#e06060" : teamRim);
      token.circle.strokeWidth(selected ? 4 : marker.activated ? 2 : onTray ? 2 : 3.5);
      token.hp.visible(true);
      token.hpBarBg.visible(true);
      token.hpBarFill.visible(true);

      const imageUrl = marker.imageUrl || null;
      const hasPortrait = Boolean(imageUrl);
      if (imageUrl && token.portraitUrl !== imageUrl) {
        token.portraitUrl = imageUrl;
        loadPortrait(imageUrl).then((image) => {
          if (token.portraitUrl !== imageUrl) return;
          if (!image) {
            token.portraitUrl = null;
            token.portrait.image(null);
            redraw();
            return;
          }
          token.portrait.image(image);
          redraw();
        });
      } else if (!imageUrl) {
        token.portraitUrl = null;
        token.portrait.image(null);
      }

      if (hasPortrait && token.portrait.image()) {
        const img = token.portrait.image();
        const size = radius * 2;
        const scale = Math.max(size / img.width, size / img.height);
        token.portrait.width(img.width * scale);
        token.portrait.height(img.height * scale);
        token.portrait.offsetX(token.portrait.width() / 2);
        token.portrait.offsetY(token.portrait.height() / 2);
        token.portrait.opacity(opacity);
        token.portrait.visible(true);
        token.portraitClip.clipFunc((ctx) => {
          ctx.arc(0, 0, radius, 0, Math.PI * 2, false);
        });
        token.label.visible(false);
      } else {
        token.portrait.visible(false);
        token.portraitClip.clipFunc(null);
        token.label.visible(true);
        token.label.text(initialsFromLabel(marker.label || markerId));
        token.label.fontSize(Math.max(12, Math.round(radius * 0.85)));
        token.label.offsetX(token.label.width() / 2);
        token.label.offsetY(token.label.height() / 2);
      }

      const warbandUnits = game.warbands?.[marker.seat]?.units || [];
      const unitRec = warbandUnits.find((u) => u.unitId === marker.unitId);
      const maxHp = Math.max(
        1,
        Number(marker.maxHp) || Number(unitRec?.hp) || Math.max(Number(marker.hp) || 0, 1)
      );
      const curHp = Math.max(0, Number(marker.hp) || 0);
      const ratio = Math.min(1, curHp / maxHp);
      const barW = Math.max(24, radius * 1.9);
      const barY = radius + 2;
      token.hpBarBg.width(barW);
      token.hpBarBg.x(-barW / 2);
      token.hpBarBg.y(barY);
      token.hpBarFill.width(barW * ratio);
      token.hpBarFill.x(-barW / 2);
      token.hpBarFill.y(barY);
      token.hpBarFill.fill(ratio > 0.5 ? "#56b389" : ratio > 0.25 ? "#e0a84b" : "#e06060");
      if (Number(marker.tempHp) > 0) {
        const tempW = Math.min(barW * 0.45, Math.max(4, (Number(marker.tempHp) / maxHp) * barW));
        token.hpBarTemp.visible(true);
        token.hpBarTemp.width(tempW);
        token.hpBarTemp.x(barW / 2 - tempW);
        token.hpBarTemp.y(barY);
      } else {
        token.hpBarTemp.visible(false);
      }

      token.hp.text(`${marker.hp}${marker.tempHp ? `+${marker.tempHp}` : ""}`);
      token.hp.offsetX(token.hp.width() / 2);
      token.hp.y(barY + 6);

      const conds = Array.isArray(marker.conditions) ? marker.conditions.filter(Boolean) : [];
      if (conds.length) {
        const first = String(conds[0]).trim();
        const short = first.length > 10 ? `${first.slice(0, 9)}…` : first;
        const badgeText = conds.length > 1 ? `${short} +${conds.length - 1}` : short;
        token.condText.text(badgeText);
        const padX = 5;
        const pillW = token.condText.width() + padX * 2;
        const pillY = -radius - 15;
        token.condBg.width(pillW);
        token.condBg.x(-pillW / 2);
        token.condBg.y(pillY);
        token.condText.x(-token.condText.width() / 2);
        token.condText.y(pillY + 2);
        token.condBg.visible(true);
        token.condText.visible(true);
      } else {
        token.condBg.visible(false);
        token.condText.visible(false);
      }
    });
    tokenLayer.batchDraw();
    mapLayer.batchDraw();
    redrawAoes();
  }

  function zoomAt(pointer, nextScale) {
    const oldScale = stage.scaleX();
    const clamped = Math.min(4, Math.max(0.4, nextScale));
    if (!pointer || clamped === oldScale) {
      stage.scale({ x: clamped, y: clamped });
      return;
    }
    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };
    stage.scale({ x: clamped, y: clamped });
    stage.position({
      x: pointer.x - mousePointTo.x * clamped,
      y: pointer.y - mousePointTo.y * clamped,
    });
  }

  stage.on("wheel", (event) => {
    event.evt.preventDefault();
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const scaleBy = 1.08;
    const direction = event.evt.deltaY > 0 ? -1 : 1;
    const newScale = direction > 0 ? stage.scaleX() * scaleBy : stage.scaleX() / scaleBy;
    zoomAt(pointer, newScale);
  });

  let panning = false;
  let panStart = null;
  let panMoved = false;
  let pinchStartDist = 0;
  let pinching = false;

  function touchPointInStage(touch) {
    const rect = stage.container().getBoundingClientRect();
    return {
      x: touch.clientX - rect.left,
      y: touch.clientY - rect.top,
    };
  }

  function pinchDistance(touches) {
    const a = touchPointInStage(touches[0]);
    const b = touchPointInStage(touches[1]);
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function pinchCenter(touches) {
    const a = touchPointInStage(touches[0]);
    const b = touchPointInStage(touches[1]);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function angleDegFromTo(from, to) {
    return (Math.atan2(to.yFt - from.yFt, to.xFt - from.xFt) * 180) / Math.PI;
  }

  stage.on("mousedown touchstart", (event) => {
    const touches = event.evt.touches;
    if (touches && touches.length >= 2) {
      event.evt.preventDefault();
      panning = false;
      panStart = null;
      pinching = true;
      pinchStartDist = pinchDistance(touches);
      return;
    }
    if (event.target !== stage && event.target !== mapImage && event.target !== grid) return;
    if (event.evt.shiftKey || event.evt.button === 1) {
      panning = true;
      panMoved = false;
      panStart = { x: stage.x(), y: stage.y(), pointer: stage.getPointerPosition() };
      return;
    }
    if (!isCalibrated(state.game?.map)) return;
    const feet = feetFromPointer();
    if (!feet) return;
    const mode = state.interactionMode;

    if (mode === "select") {
      panning = true;
      panMoved = false;
      panStart = { x: stage.x(), y: stage.y(), pointer: stage.getPointerPosition() };
      return;
    }
    if (mode === "measure") {
      state.measuring = true;
      state.measureFrom = feet;
      measureLine.visible(true);
      measureLabel.visible(true);
      return;
    }
    if (mode === "aoe") {
      state.toolDrag = { kind: "aoe", from: feet };
      previewShape.visible(true);
      return;
    }
    if (mode === "pointer") {
      state.onPing({ xFt: feet.xFt, yFt: feet.yFt });
      playPing(feet.xFt, feet.yFt);
      return;
    }
    if (mode === "token") {
      state.onPlaceToken({ xFt: feet.xFt, yFt: feet.yFt });
    }
  });

  stage.on("mousemove touchmove", (event) => {
    const touches = event.evt.touches;
    if (touches && touches.length >= 2) {
      event.evt.preventDefault();
      panning = false;
      panStart = null;
      if (!pinching || !pinchStartDist) {
        pinching = true;
        pinchStartDist = pinchDistance(touches);
        return;
      }
      const dist = pinchDistance(touches);
      if (dist > 0 && pinchStartDist > 0) {
        const center = pinchCenter(touches);
        zoomAt(center, stage.scaleX() * (dist / pinchStartDist));
        pinchStartDist = dist;
      }
      return;
    }
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    if (panning && panStart) {
      const dx = pointer.x - panStart.pointer.x;
      const dy = pointer.y - panStart.pointer.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panMoved = true;
      stage.position({
        x: panStart.x + dx,
        y: panStart.y + dy,
      });
      return;
    }
    if (state.measuring && state.measureFrom && isCalibrated(state.game?.map)) {
      const to = feetFromPointer();
      if (!to) return;
      const fromStage = feetToStage(state.measureFrom.xFt, state.measureFrom.yFt, state.game.map, state.mapWidthPx);
      const toStage = feetToStage(to.xFt, to.yFt, state.game.map, state.mapWidthPx);
      measureLine.points([fromStage.x, fromStage.y, toStage.x, toStage.y]);
      const a = { ...state.measureFrom, baseSizeFt: 5 };
      const b = { ...to, baseSizeFt: 5 };
      const dist =
        state.rulerMode === "base" ? baseToBaseFt(a, b) : centerToCenterFt(a, b);
      measureLabel.text(`${dist.toFixed(1)} ft (${state.rulerMode})`);
      measureLabel.position({
        x: (fromStage.x + toStage.x) / 2 + 8,
        y: (fromStage.y + toStage.y) / 2 - 18,
      });
      overlayLayer.batchDraw();
      return;
    }
    if (state.toolDrag?.kind === "aoe" && state.toolDrag.from) {
      const to = feetFromPointer();
      if (!to) return;
      const rotationDeg = angleDegFromTo(state.toolDrag.from, to);
      const draft = {
        kind: state.aoeKind,
        xFt: state.toolDrag.from.xFt,
        yFt: state.toolDrag.from.yFt,
        sizeFt: state.aoeSizeFt,
        rotationDeg,
        widthFt: state.aoeWidthFt,
      };
      previewShape.visible(true);
      previewShape.sceneFunc((context) => {
        drawAoeScene(context, draft, state.game.map, state.mapWidthPx);
      });
      overlayLayer.batchDraw();
    }
  });

  stage.on("mouseup touchend touchcancel", () => {
    if (state.toolDrag?.kind === "aoe" && state.toolDrag.from) {
      const to = feetFromPointer() || state.toolDrag.from;
      const rotationDeg = angleDegFromTo(state.toolDrag.from, to);
      state.onPlaceAoe({
        kind: state.aoeKind,
        xFt: state.toolDrag.from.xFt,
        yFt: state.toolDrag.from.yFt,
        sizeFt: state.aoeSizeFt,
        rotationDeg,
        widthFt: state.aoeWidthFt,
      });
    }
    state.toolDrag = null;
    previewShape.visible(false);
    panning = false;
    panStart = null;
    pinching = false;
    pinchStartDist = 0;
    state.measuring = false;
  });

  stage.on("click tap", (event) => {
    const target = event.target;
    const hitEmpty =
      target === stage ||
      target === mapImage ||
      target === grid ||
      target === trayOverlay;
    if (!hitEmpty) return;
    if (state.interactionMode !== "select") return;
    if (panMoved) {
      panMoved = false;
      return;
    }
    if (!state.selectedMarkerId) return;
    state.selectedMarkerId = null;
    state.onSelectSeat(null);
    redraw();
  });

  let disposed = false;
  const onWindowResize = () => {
    if (!disposed) resize();
  };
  window.addEventListener("resize", onWindowResize);
  // Layout may not be final on first paint (esp. after un-hiding the rodeo shell).
  resize({ refit: true });
  window.requestAnimationFrame(() => {
    if (!disposed) resize({ refit: true });
  });

  const panKeys = new Set();
  const PAN_PX = 10;
  const NUDGE_FT = 5;

  function isTypingTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    const tag = target.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      target.isContentEditable
    );
  }

  function canControlMarker(marker) {
    return Boolean(marker && state.member);
  }

  function commitPendingNudge() {
    const next = pendingNudge;
    pendingNudge = null;
    if (nudgeTimer) {
      window.clearTimeout(nudgeTimer);
      nudgeTimer = 0;
    }
    if (!next) return;
    const marker = state.game?.markers?.[next.markerId];
    if (!marker || !state.member) return;
    state.onCommitMove({
      xFt: next.xFt,
      yFt: next.yFt,
      markerId: next.markerId,
      undoFrom: next.undoFrom,
    });
  }

  function scheduleNudgeCommit(payload) {
    pendingNudge = payload;
    if (nudgeTimer) window.clearTimeout(nudgeTimer);
    nudgeTimer = window.setTimeout(() => {
      nudgeTimer = 0;
      commitPendingNudge();
    }, NUDGE_COMMIT_MS);
  }

  function nudgeSelectedUnit(key) {
    const markerId = state.selectedMarkerId;
    const game = state.game;
    if (!markerId || !game || !isCalibrated(game.map)) return;
    const marker = game.markers?.[markerId];
    if (!marker || !canControlMarker(marker)) return;

    const local = optimisticPos.get(markerId);
    let xFt = Number(local?.xFt ?? marker.xFt) || 0;
    let yFt = Number(local?.yFt ?? marker.yFt) || 0;
    const undoFrom =
      pendingNudge?.markerId === markerId
        ? pendingNudge.undoFrom
        : { xFt: Number(marker.xFt) || 0, yFt: Number(marker.yFt) || 0 };

    if (key === "ArrowUp") yFt -= NUDGE_FT;
    if (key === "ArrowDown") yFt += NUDGE_FT;
    if (key === "ArrowLeft") xFt -= NUDGE_FT;
    if (key === "ArrowRight") xFt += NUDGE_FT;
    const baseSizeFt = marker.baseSizeFt;
    if (state.snap) {
      xFt = snapTokenCenterFt(xFt, baseSizeFt, NUDGE_FT);
      yFt = snapTokenCenterFt(yFt, baseSizeFt, NUDGE_FT);
      const half = tokenHalfFt(baseSizeFt, NUDGE_FT);
      xFt = Math.min(game.map.widthFt - half, Math.max(half, xFt));
      yFt = Math.min(game.map.heightFt - half, Math.max(half, yFt));
    } else {
      xFt = Math.min(game.map.widthFt, Math.max(0, xFt));
      yFt = Math.min(game.map.heightFt, Math.max(0, yFt));
    }

    const token = tokens.get(markerId);
    const snapped = feetToStage(xFt, yFt, game.map, state.mapWidthPx);
    if (token && snapped) token.group.position(snapped);
    rememberOptimistic(markerId, xFt, yFt);
    tokenLayer.batchDraw();

    // Local only while keys keep coming; one save after half a second idle.
    scheduleNudgeCommit({ markerId, xFt, yFt, undoFrom });
  }

  function onKeyDown(event) {
    if (isTypingTarget(event.target)) return;
    const key = event.key;
    const lower = key.toLowerCase();
    if (lower === "w" || lower === "a" || lower === "s" || lower === "d") {
      panKeys.add(lower);
      event.preventDefault();
      return;
    }
    if (key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight") {
      event.preventDefault();
      nudgeSelectedUnit(key);
    }
  }

  function onKeyUp(event) {
    panKeys.delete(event.key.toLowerCase());
  }

  let panRaf = 0;
  function panLoop() {
    if (disposed) return;
    panRaf = window.requestAnimationFrame(panLoop);
    if (!panKeys.size) return;
    let dx = 0;
    let dy = 0;
    if (panKeys.has("a")) dx += PAN_PX;
    if (panKeys.has("d")) dx -= PAN_PX;
    if (panKeys.has("w")) dy += PAN_PX;
    if (panKeys.has("s")) dy -= PAN_PX;
    if (!dx && !dy) return;
    try {
      stage.position({
        x: stage.x() + dx,
        y: stage.y() + dy,
      });
    } catch {
      /* stage may already be destroyed */
    }
  }
  function clearPanKeys() {
    panKeys.clear();
  }
  panRaf = window.requestAnimationFrame(panLoop);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", clearPanKeys);

  return {
    async setGame(game, member, memberUid = null) {
      if (disposed) return;
      const prevMap = state.game?.map;
      state.game = game;
      state.member = member;
      state.memberUid = memberUid || member?.uid || null;
      reconcileOptimistic(game);
      if (member?.seat != null && game?.markers?.[member.seat]) {
        const own = game.markers[member.seat];
        const local = optimisticPos.get(member.seat);
        state.lastOwn = local
          ? { xFt: local.xFt, yFt: local.yFt }
          : { xFt: own.xFt, yFt: own.yFt };
      }
      await ensureMap(game);
      if (disposed) return;
      const mapChanged =
        prevMap?.mapImage !== game?.map?.mapImage ||
        prevMap?.widthFt !== game?.map?.widthFt ||
        prevMap?.heightFt !== game?.map?.heightFt;
      const firstPaint = !prevMap;
      if (mapChanged || firstPaint) resize({ refit: true });
      else redraw();
    },
    setSnap(value) {
      state.snap = Boolean(value);
    },
    setRulerMode(mode) {
      state.rulerMode = mode === "base" ? "base" : "center";
    },
    setInteractionMode(mode) {
      const next = ["select", "measure", "aoe", "pointer", "token", "dice"].includes(mode)
        ? mode
        : "select";
      state.interactionMode = next === "dice" ? "select" : next;
      state.measuring = false;
      state.toolDrag = null;
      measureLine.visible(false);
      measureLabel.visible(false);
      previewShape.visible(false);
      syncCursor();
      redraw();
    },
    getInteractionMode() {
      return state.interactionMode;
    },
    setAoeOptions({ kind, sizeFt, widthFt } = {}) {
      if (kind === "burst" || kind === "cone" || kind === "line") state.aoeKind = kind;
      if (Number.isInteger(sizeFt) && sizeFt >= 5 && sizeFt <= 120) state.aoeSizeFt = sizeFt;
      if (widthFt === 5 || widthFt === 10) state.aoeWidthFt = widthFt;
    },
    playPing,
    setSelectedMarkerId(markerId) {
      const next = markerId || null;
      if (pendingNudge && pendingNudge.markerId !== next) {
        commitPendingNudge();
      }
      state.selectedMarkerId = next;
      redraw();
    },
    getLastOwn() {
      return state.lastOwn ? { ...state.lastOwn } : null;
    },
    rememberOwn(xFt, yFt) {
      state.lastOwn = { xFt, yFt };
    },
    resetView() {
      fitView();
      redraw();
    },
    nudge(key) {
      nudgeSelectedUnit(key);
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      commitPendingNudge();
      for (const token of tokens.values()) stopMoveTween(token);
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", clearPanKeys);
      window.cancelAnimationFrame(panRaf);
      panKeys.clear();
      optimisticPos.clear();
      tokens.clear();
      try {
        stage.destroy();
      } catch {
        /* already torn down */
      }
      while (container.firstChild) container.removeChild(container.firstChild);
    },
  };
}
