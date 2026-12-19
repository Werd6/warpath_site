const STORAGE_KEY = "warpath.hudPos.v1";

function loadAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveAll(map) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore quota / private mode */
  }
}

function clamp(panel, left, top) {
  const margin = 8;
  const width = panel.offsetWidth || 280;
  const height = panel.offsetHeight || 160;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const maxTop = Math.max(margin, window.innerHeight - height - margin);
  return {
    left: Math.min(maxLeft, Math.max(margin, left)),
    top: Math.min(maxTop, Math.max(margin, top)),
  };
}

function applyPos(panel, left, top) {
  const next = clamp(panel, left, top);
  panel.style.setProperty("--hud-left", `${Math.round(next.left)}px`);
  panel.style.setProperty("--hud-top", `${Math.round(next.top)}px`);
  panel.classList.add("hud-panel--placed");
  return next;
}

function clearPos(panel, id) {
  panel.classList.remove("hud-panel--placed", "is-dragging");
  panel.style.removeProperty("--hud-left");
  panel.style.removeProperty("--hud-top");
  const map = loadAll();
  delete map[id];
  saveAll(map);
}

function restorePos(panel, id) {
  if (panel.dataset.hudDragging === "1") return;
  const saved = loadAll()[id];
  if (!saved || typeof saved.left !== "number" || typeof saved.top !== "number") return;
  window.requestAnimationFrame(() => {
    if (panel.dataset.hudDragging === "1") return;
    if (panel.hidden || panel.classList.contains("is-inline")) return;
    applyPos(panel, saved.left, saved.top);
  });
}

/**
 * Make a floating HUD panel draggable by a handle inside it.
 * Positions persist in localStorage. Double-click the handle to reset.
 */
export function enableHudDrag(panel, { id, handleSelector = ".hud-drag-handle" } = {}) {
  if (!panel || panel.dataset.hudDragBound === "1") return;
  panel.dataset.hudDragBound = "1";
  const key = id || panel.id;
  if (!key) return;

  restorePos(panel, key);

  // Re-apply saved position only when the panel becomes visible again.
  // Do not watch class — clearPos/applyPos toggle classes and would re-enter.
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.attributeName !== "hidden") continue;
      if (panel.hidden) continue;
      if (panel.classList.contains("is-inline")) {
        if (panel.classList.contains("hud-panel--placed")) clearPos(panel, key);
        continue;
      }
      restorePos(panel, key);
    }
  });
  observer.observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  let dragging = false;
  let pointerId = null;
  let originX = 0;
  let originY = 0;
  let startLeft = 0;
  let startTop = 0;

  function onPointerMove(event) {
    if (!dragging || event.pointerId !== pointerId) return;
    applyPos(
      panel,
      startLeft + (event.clientX - originX),
      startTop + (event.clientY - originY)
    );
    event.preventDefault();
  }

  function onPointerUp(event) {
    if (!dragging || event.pointerId !== pointerId) return;
    dragging = false;
    panel.dataset.hudDragging = "0";
    panel.classList.remove("is-dragging");
    try {
      panel.releasePointerCapture?.(pointerId);
    } catch {
      /* already released */
    }
    pointerId = null;
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerUp, true);

    const left = parseFloat(panel.style.getPropertyValue("--hud-left"));
    const top = parseFloat(panel.style.getPropertyValue("--hud-top"));
    if (Number.isFinite(left) && Number.isFinite(top)) {
      const map = loadAll();
      map[key] = { left, top };
      saveAll(map);
    }
  }

  panel.addEventListener("pointerdown", (event) => {
    if (panel.classList.contains("is-inline") || panel.hidden) return;
    const handle = event.target.closest(handleSelector);
    if (!handle || !panel.contains(handle)) return;
    if (event.target.closest("button, a, input, textarea, select, label")) return;
    if (event.button != null && event.button !== 0) return;

    const rect = panel.getBoundingClientRect();
    // Always start from the current on-screen rect so later drags stay accurate
    // even if CSS vars / layout shifted after the first place.
    const pinned = applyPos(panel, rect.left, rect.top);

    dragging = true;
    panel.dataset.hudDragging = "1";
    pointerId = event.pointerId;
    originX = event.clientX;
    originY = event.clientY;
    startLeft = pinned.left;
    startTop = pinned.top;
    panel.classList.add("is-dragging");

    try {
      panel.setPointerCapture(pointerId);
    } catch {
      /* fallback to window listeners only */
    }
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerUp, true);
    event.preventDefault();
  });

  panel.addEventListener("dblclick", (event) => {
    const handle = event.target.closest(handleSelector);
    if (!handle || !panel.contains(handle)) return;
    if (event.target.closest("button, a, input, textarea, select, label")) return;
    clearPos(panel, key);
  });

  window.addEventListener("resize", () => {
    if (panel.dataset.hudDragging === "1") return;
    if (!panel.classList.contains("hud-panel--placed") || panel.hidden) return;
    const left = parseFloat(panel.style.getPropertyValue("--hud-left"));
    const top = parseFloat(panel.style.getPropertyValue("--hud-top"));
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    const next = applyPos(panel, left, top);
    const map = loadAll();
    map[key] = next;
    saveAll(map);
  });
}
