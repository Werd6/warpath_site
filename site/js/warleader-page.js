import { doc, getDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { getDownloadURL, ref as storageRef } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
import { auth, db, friendlyError, setStatus, storage, watchUser } from "./client.js";

const status = document.querySelector("#status");
const root = document.querySelector("#sheet-root");
const page = document.querySelector("#wl-page");
const params = new URLSearchParams(location.search);
const warleaderId = params.get("id") || "";
const gameId = params.get("game") || "";
const ownerUid = params.get("uid") || "";

const THEME_NAMES = {
  "woodland-protectorate": "Woodland Protectorate",
  "the-hunt": "The Hunt",
  "under-contract": "Under Contract",
  "draconic-vanguard": "Draconic Vanguard",
  "primal-wellspring": "Primal Wellspring",
  "the-restless-dead": "The Restless Dead",
  "heavens-crusade": "Heaven's Crusade",
  "infernal-allegiance": "Infernal Allegiance",
  "primal-convergence": "Primal Convergence",
  "the-hive": "The Hive",
  "whispers-beyond": "Whispers Beyond",
  "the-veiled-court": "The Veiled Court",
  "cave-crawlers": "Cave crawlers",
  "the-old-ways": "The Old Ways",
  "the-swamp": "The Swamp",
  "dungeons-of-dragons": "Dungeons of Dragons",
  "walking-forge": "Walking Forge",
  "military-discipline": "Military Discipline",
  "cosmic-clockwork": "Cosmic Clockwork",
  "green-skinned-clans": "Green Skinned clans",
};

async function resolvePdfUrl(path) {
  if (!path || !storage) return null;
  try {
    return await getDownloadURL(storageRef(storage, path));
  } catch {
    return null;
  }
}

async function loadOwnerSheet(uid) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(warleaderId)) {
    throw new Error("This warleader link is not valid.");
  }
  const wlSnap = await getDoc(doc(db, "warleaders", warleaderId));
  if (!wlSnap.exists()) throw new Error("Warleader not found.");
  const wl = wlSnap.data();
  if (wl.ownerUid !== uid) throw new Error("You can only open your own warleader this way.");

  let rawExportJson = null;
  const exportSnap = await getDoc(doc(db, "warleaderExports", warleaderId));
  if (exportSnap.exists()) rawExportJson = exportSnap.data().rawExportJson || null;

  let themeId = null;
  let themeName = "";
  if (wl.armyId) {
    const armySnap = await getDoc(doc(db, "armies", wl.armyId));
    if (armySnap.exists()) {
      themeId = armySnap.data().themeId || null;
      themeName = THEME_NAMES[themeId] || themeId || "";
    }
  }

  const sheetPdfUrl = await resolvePdfUrl(wl.sheetPdfPath || null);
  return {
    name: wl.normalizedStats?.name || "Warleader",
    className: wl.className || wl.normalizedStats?.className,
    level: wl.level ?? wl.normalizedStats?.level,
    imageUrl: wl.imageUrl || "",
    notes: wl.notes || "",
    deceased: Boolean(wl.deceased),
    normalizedStats: wl.normalizedStats || null,
    rawExportJson,
    sheetPdfUrl,
    themeId,
    themeName,
    backHref: wl.armyId ? `/armies/?id=${wl.armyId}` : "/armies/",
    backLabel: "Back to army",
  };
}

async function loadSharedSheet(uid) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(gameId) || !ownerUid) {
    throw new Error("This shared warleader link is not valid.");
  }
  const gameSnap = await getDoc(doc(db, "games", gameId));
  if (!gameSnap.exists()) throw new Error("This room is not available.");
  const game = gameSnap.data();
  if (!game.memberUids?.includes(uid)) {
    throw new Error("You are not a member of this room.");
  }

  const sharedSnap = await getDoc(doc(db, "games", gameId, "sharedWarleaders", ownerUid));
  if (!sharedSnap.exists()) {
    throw new Error("No shared warleader sheet for this player yet. Lock armies first.");
  }
  const shared = sharedSnap.data();
  const sheetPdfUrl = await resolvePdfUrl(shared.sheetPdfPath || null);
  const themeId = shared.themeId || game.armySnapshots?.[ownerUid]?.themeId || null;
  return {
    name: shared.name || shared.normalizedStats?.name || "Warleader",
    className: shared.className || shared.normalizedStats?.className,
    level: shared.level ?? shared.normalizedStats?.level,
    imageUrl: shared.imageUrl || "",
    notes: shared.notes || "",
    deceased: Boolean(shared.deceased),
    normalizedStats: shared.normalizedStats || null,
    rawExportJson: shared.rawExportJson || null,
    sheetPdfUrl,
    themeId,
    themeName: THEME_NAMES[themeId] || themeId || "",
    backHref: `/vtt/?game=${gameId}`,
    backLabel: "Back to table",
  };
}

function paint(payload) {
  if (page) {
    if (payload.themeId) page.dataset.theme = payload.themeId;
    else delete page.dataset.theme;
  }
  const name = payload.name || "Warleader";
  document.title = `${name} — Warpath`;
  window.WarpathWarleaderSheet.render(root, payload);
  setStatus(status, "");
}

watchUser(async (user) => {
  if (!user) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    location.href = `/account/?next=${next}`;
    return;
  }
  setStatus(status, "Loading warleader…");
  try {
    const payload =
      gameId && ownerUid ? await loadSharedSheet(user.uid) : await loadOwnerSheet(user.uid);
    paint(payload);
  } catch (error) {
    root.replaceChildren();
    setStatus(status, friendlyError(error), "error");
  }
});

// silence unused import lint in some bundlers
void auth;
