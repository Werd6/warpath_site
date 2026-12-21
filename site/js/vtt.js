import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { createBattlefield } from "./battlefield.js?v=tokens1";
import { auth, call, db, friendlyError, setStatus, watchUser } from "./client.js";
import { isCalibrated, isOnDeploymentTray } from "./geometry.js";
import { enableHudDrag } from "./hud-drag.js?v=3";

const status = document.querySelector("#status");
const rodeoStatus = document.querySelector("#rodeo-status");
const summary = document.querySelector("#summary");
const phasePanel = document.querySelector("#phase-panel");
const phaseShell = document.querySelector("#phase-shell");
const rodeoShell = document.querySelector("#rodeo-shell");
const rodeoMeta = document.querySelector("#rodeo-meta");
const rodeoPhase = document.querySelector("#rodeo-phase");
const rodeoNav = document.querySelector("#rodeo-nav");
const rodeoTools = document.querySelector("#rodeo-tools");
const unitDock = document.querySelector("#unit-dock");
const toolRail = document.querySelector("#tool-rail");
const toolFlyout = document.querySelector("#tool-flyout");
const activationDock = document.querySelector("#activation-dock");
const diceTray = document.querySelector("#dice-tray");
const chatPanel = document.querySelector("#chat-panel");
const chatFeed = document.querySelector("#chat-feed");
const chatForm = document.querySelector("#chat-form");
const chatText = document.querySelector("#chat-text");
const chatWhisper = document.querySelector("#chat-whisper");
const chatCloseBtn = document.querySelector("#chat-close");
const chatFab = document.querySelector("#chat-fab");
const chatFabBadge = document.querySelector("#chat-fab-badge");
const notesSheet = document.querySelector("#notes-sheet");
const notesText = document.querySelector("#notes-sheet-text");
const notesStatus = document.querySelector("#notes-sheet-status");
const notesCloseBtn = document.querySelector("#notes-sheet-close");
const movePad = document.querySelector("#move-pad");
const eventsEl = document.querySelector("#events");
const params = new URLSearchParams(location.search);
const gameId = params.get("game") || "";
const NOTES_MAX = 8000;

/** Full-bleed map only — recovery/completed use the phase shell. */
const MAP_PHASES = new Set(["deployment", "combat"]);

function isMapPhase(phase) {
  return MAP_PHASES.has(phase);
}

function setAppStatus(message, kind = "") {
  setStatus(status, message, kind);
  if (rodeoStatus) setStatus(rodeoStatus, message, kind);
}

if (!/^[A-Za-z0-9]{10,40}$/.test(gameId)) {
  if (summary) summary.textContent = "This room link is not valid.";
}

let latest = null;
let user = null;
let pending = null;
/** Coalesce move commits while a prior applyCommand is in flight. */
let queuedMove = null;
let selectedSeat = null;
let selectedMarkerId = null;
let undoPos = null;
const undoStack = [];
const UNDO_STACK_MAX = 20;
let battlefield = null;
let battlefieldCreating = false;
let paintSeq = 0;
let hudSignature = "";
let phaseShellSignature = "";
let dockSignature = "";
let activationSignature = "";
let privateRecruitment = null;
const collapsedRecoveryUnits = new Set();
let privateUnsub = null;
let gameUnsub = null;
let eventsUnsub = null;
let toolMode = "select";
let toolSnap = true;
let toolRulerMode = "center";
let toolAoeKind = "burst";
let toolAoeSizeFt = 30;
let toolAoeWidthFt = 5;
let diceTrayOpen = false;
let chatOpen = false;
let chatPrimed = false;
let lastReadChatRevision = 0;
let whisperOptionsSignature = "";
let explorationDicePrimed = false;
let activationOpen = false;
let notesOpen = false;
let unitDockExpanded = false;

function isMobileUi() {
  return window.matchMedia("(max-width: 768px)").matches;
}
let notesSaveTimer = null;
let notesSaving = false;
let notesDirty = false;
let notesLoadedText = "";
let notesUnsub = null;
let lastSeenPingRevision = 0;
let pendingTokenPlace = null;
let latestEvents = [];

let rosterUnits = [];
let rosterArmyId = null;
let rosterLoading = false;

const WARBAND_BUDGET_XP = 120;
const XP_BY_RELATIVE_CR = new Map([
  [-4, 10],
  [-3, 15],
  [-2, 20],
  [-1, 30],
  [0, 40],
  [1, 60],
  [2, 80],
  [3, 120],
]);

function xpCostPreview(unitLevel, gameLevel) {
  if (!Number.isInteger(unitLevel) || !Number.isInteger(gameLevel)) return null;
  return XP_BY_RELATIVE_CR.get(unitLevel - gameLevel) ?? null;
}

function field(labelText, name, value, attrs = {}) {
  const wrap = document.createElement("label");
  wrap.textContent = labelText;
  const input = document.createElement("input");
  input.name = name;
  Object.entries(attrs).forEach(([key, val]) => input.setAttribute(key, val));
  if (value != null) input.value = value;
  wrap.append(input);
  return wrap;
}

function sizeField(name, selected = "Medium") {
  const wrap = document.createElement("label");
  wrap.textContent = "Mini size";
  const select = document.createElement("select");
  select.name = name;
  for (const [value, text] of [
    ["Tiny", "Tiny · 2.5 ft"],
    ["Small", "Small · 5 ft"],
    ["Medium", "Medium · 5 ft"],
    ["Large", "Large · 10 ft"],
    ["Huge", "Huge · 15 ft"],
    ["Gargantuan", "Gargantuan · 20 ft"],
  ]) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = text;
    if (value === selected) opt.selected = true;
    select.append(opt);
  }
  wrap.append(select);
  return wrap;
}

function isMoveCommand(type) {
  return type === "moveOwnMarker" || type === "hostCorrectMarker";
}

async function flushQueuedMove() {
  const next = queuedMove;
  queuedMove = null;
  if (!next || !latest) return null;
  return send(next.type, next.payload);
}

async function send(type, payload) {
  if (!latest) return null;
  if (pending) {
    if (isMoveCommand(type)) {
      queuedMove = { type, payload };
      return null;
    }
    return null;
  }
  const commandId = crypto.randomUUID();
  pending = { commandId, type, payload, expectedRevision: latest.revision };
  setAppStatus("Saving…");
  try {
    const result = await call("applyCommand", { gameId, ...pending });
    setAppStatus(result.duplicate ? "Already saved." : "Saved.");
    pending = null;
    await flushQueuedMove();
    return result;
  } catch (error) {
    const code = String(error?.code || "");
    if (code.includes("aborted")) {
      // Stale revision — retry the latest queued/current move against fresh state.
      pending = null;
      if (isMoveCommand(type) && !queuedMove) queuedMove = { type, payload };
      setAppStatus("Syncing…");
      await flushQueuedMove();
      return null;
    }
    setAppStatus(friendlyError(error), "error");
    pending = null;
    if (!isMoveCommand(type)) queuedMove = null;
    else await flushQueuedMove();
    return null;
  }
}

function eventLine(event) {
  const payload = event.payload || {};
  if (event.type === "moveOwnMarker" || event.type === "hostCorrectMarker") {
    return `#${event.revision} ${event.type} seat ${payload.seat} → ${payload.xFt}, ${payload.yFt} ft`;
  }
  if (event.type === "setMapCalibration") {
    return `#${event.revision} map ${payload.widthFt} × ${payload.heightFt} ft (printed ${payload.printedSize})`;
  }
  if (event.type === "setVitals") {
    return `#${event.revision} vitals seat ${payload.seat}: HP ${payload.hp}` +
      (payload.tempHp ? ` +${payload.tempHp} temp` : "") +
      (payload.conditions?.length ? ` [${payload.conditions.join(", ")}]` : "");
  }
  if (event.type === "setActivated") {
    return `#${event.revision} seat ${payload.seat} ${payload.activated ? "activated" : "ready again"}`;
  }
  if (event.type === "setRound") {
    return `#${event.revision} round ${payload.round}`;
  }
  if (event.type === "chatMessage") {
    const whisperHidden =
      payload.whisperToUid && event.actorUid !== user?.uid && payload.whisperToUid !== user?.uid;
    if (whisperHidden) return `#${event.revision} whisper (hidden)`;
    const to = payload.whisperToUid ? ` → ${payload.whisperToName || "player"} (whisper)` : "";
    return `#${event.revision} ${payload.displayName || "player"}${to}: ${payload.text || ""}`;
  }
  if (event.type === "rollDice") {
    return `#${event.revision} ${payload.displayName || "player"} rolled ${payload.formula}: [${(payload.rolls || []).join(", ")}]${payload.modifier ? (payload.modifier > 0 ? `+${payload.modifier}` : payload.modifier) : ""} = ${payload.total}`;
  }
  if (event.type === "pingAt") {
    return `#${event.revision} ${payload.displayName || "player"} pinged ${payload.xFt}, ${payload.yFt} ft`;
  }
  if (event.type === "placeAoe") {
    return `#${event.revision} AOE ${payload.kind} ${payload.sizeFt} ft`;
  }
  if (event.type === "createTableToken") {
    return `#${event.revision} placed token ${payload.label || payload.markerId}`;
  }
  if (event.type === "setLevel") return `#${event.revision} level ${payload.level}`;
  if (event.type === "setReady") return `#${event.revision} seat ${payload.seat} ready=${payload.ready}`;
  if (event.type === "member-joined") return `#${event.revision} seat ${payload.seat} joined`;
  if (event.type === "selectArmy") {
    return `#${event.revision} army ${payload.armyName} (L${payload.armyLevel}) selected`;
  }
  if (event.type === "lockArmiesAndStartExploration") {
    return `#${event.revision} exploration started · pool ${payload.poolSize}`;
  }
  if (event.type === "explorationAction") {
    return `#${event.revision} exploration ${payload.skill} (${payload.rank}) → ${payload.stage}`;
  }
  if (event.type === "discardScenariosFromPool") {
    return `#${event.revision} discarded ${payload.discarded?.length || 0} · pool ${payload.poolSize}`;
  }
  if (event.type === "drawScenariosToPool") {
    return `#${event.revision} drew ${payload.count || 0} · pool ${payload.poolSize} · deck ${payload.deckSize}`;
  }
  if (event.type === "chooseScenario") {
    return `#${event.revision} scenario ${payload.name || payload.scenarioId}`;
  }
  if (event.type === "hostAdvanceExploration") {
    return `#${event.revision} host advanced → ${payload.to}`;
  }
  if (event.type === "finalizeRecruitment") {
    return `#${event.revision} recruitment finalized → deployment`;
  }
  if (event.type === "deployUnit") {
    return `#${event.revision} deployed ${payload.unitId} @ ${payload.xFt}, ${payload.yFt} ft`;
  }
  if (event.type === "beginCombat") return `#${event.revision} combat began`;
  if (event.type === "startRecovery") return `#${event.revision} recovery started`;
  if (event.type === "commitRecovery") return `#${event.revision} recovery committed → completed`;
  if (event.type === "recruitAttempt" || event.type === "recruitAttemptPending") {
    return `#${event.revision} recruitment attempt (private)`;
  }
  return `#${event.revision} ${event.type}`;
}

function recoveryUnitLookup(game, row) {
  const band = game.warbands?.[row.seat];
  const unit = (band?.units || []).find((item) => item.unitId === row.unitId) || null;
  const marker =
    Object.values(game.markers || {}).find((item) => item.unitId === row.unitId) || null;
  return { unit, marker };
}

function recoveryPortrait(imageUrl, name, level) {
  const media = document.createElement("div");
  media.className = "unit-card__media";
  if (imageUrl) {
    const img = document.createElement("img");
    img.src = imageUrl;
    img.alt = name || "Unit art";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => {
      img.remove();
      const fallback = document.createElement("span");
      fallback.className = "unit-card__fallback";
      fallback.textContent = String(name || "?")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() || "")
        .join("") || "?";
      media.append(fallback);
    });
    media.append(img);
  } else {
    const fallback = document.createElement("span");
    fallback.className = "unit-card__fallback";
    fallback.textContent = String(name || "?")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "?";
    media.append(fallback);
  }
  if (level != null && level !== "") {
    const badge = document.createElement("span");
    badge.className = "unit-card__level";
    badge.textContent = `L${level}`;
    media.append(badge);
  }
  return media;
}

function warpathInjuryTable() {
  const table = window.WarpathData?.injuries || window.WarpathInjuries;
  return Array.isArray(table) ? table : [];
}

function buildInjuryRulesPanel() {
  const details = document.createElement("details");
  details.className = "recovery-rules";
  details.open = true;
  const summary = document.createElement("summary");
  summary.textContent = "Death & injury rules";
  details.append(summary);

  const body = document.createElement("div");
  body.className = "recovery-rules__body stack";
  body.append(
    Object.assign(document.createElement("p"), {
      className: "meta",
      textContent:
        "When a model is taken out of action, roll a d12 on the Injury Table. Medicine exploration checks can grant recovery-phase rerolls (including rerolls of rerolls).",
    })
  );

  const table = document.createElement("table");
  table.className = "recovery-injury-table";
  const thead = document.createElement("thead");
  thead.innerHTML = "<tr><th>d12</th><th>Injury</th><th>Effect</th></tr>";
  table.append(thead);
  const tbody = document.createElement("tbody");
  const injuries = warpathInjuryTable();
  for (const row of injuries) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${row.roll}</td><td>${row.name}</td><td>${row.effect}</td>`;
    tbody.append(tr);
  }
  if (!injuries.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = "<td colspan='3'>Injury table failed to load.</td>";
    tbody.append(tr);
  }
  table.append(tbody);
  body.append(table);

  const tip = document.createElement("p");
  tip.className = "meta";
  tip.textContent =
    "Tip: use Roll d12 on a fallen model’s card to fill the injury note, then edit if needed before saving.";
  body.append(tip);
  details.append(body);
  return details;
}

function recoverySummaryText({ survived, removeFromRoster, injuryNote }) {
  const bits = [survived !== false ? "Survived" : "Out of action"];
  if (removeFromRoster) bits.push("Deceased");
  if (injuryNote) bits.push(injuryNote);
  return bits.join(" · ");
}

function buildRecoveryCard(game, member, row) {
  const { unit, marker } = recoveryUnitLookup(game, row);
  const name = row.name || unit?.creatureName || "Unit";
  const imageUrl = row.imageUrl || unit?.imageUrl || marker?.imageUrl || null;
  const isWarleader = Boolean(row.isWarleader || unit?.isWarleader || marker?.isWarleader);
  const level = row.level ?? unit?.level ?? marker?.level ?? null;
  const size = row.size || unit?.size || marker?.size || "Medium";
  const statblockUrl = row.statblockUrl || unit?.statblockUrl || marker?.statblockUrl || null;
  const hp = row.hp ?? marker?.hp;
  const canEdit = row.ownerUid === user?.uid || member.role === "host";
  const survived = row.survived !== false;
  const minimized = collapsedRecoveryUnits.has(row.unitId);

  const card = document.createElement("li");
  card.className = `unit-card recovery-card${isWarleader ? " unit-card--warleader" : ""}${
    survived ? "" : " recovery-card--fallen"
  }${minimized ? " recovery-card--minimized" : ""}`;
  card.append(recoveryPortrait(imageUrl, name, level));

  const body = document.createElement("div");
  body.className = "unit-card__body";
  body.append(Object.assign(document.createElement("h4"), { textContent: name }));

  const metaBits = [
    isWarleader ? "Warleader" : "Unit",
    size,
    hp != null ? `HP ${hp}` : null,
    survived ? "Survived" : "Out of action",
  ].filter(Boolean);
  body.append(
    Object.assign(document.createElement("p"), {
      className: "meta recovery-card__identity",
      textContent: metaBits.join(" · "),
    })
  );

  if (statblockUrl) {
    const linkRow = document.createElement("p");
    linkRow.className = "meta recovery-card__identity";
    const link = document.createElement("a");
    link.href = statblockUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = isWarleader ? "Open warleader sheet" : "Open statblock";
    linkRow.append(link);
    body.append(linkRow);
  }

  const summary = document.createElement("p");
  summary.className = "meta recovery-card__summary";
  summary.textContent = recoverySummaryText({
    survived,
    removeFromRoster: row.removeFromRoster,
    injuryNote: row.injuryNote,
  });
  body.append(summary);

  if (!canEdit) {
    if (row.injuryNote || row.removeFromRoster) {
      summary.hidden = false;
      card.classList.add("recovery-card--minimized");
    } else {
      summary.remove();
    }
    card.append(body);
    return card;
  }

  const expand = document.createElement("button");
  expand.type = "button";
  expand.className = "quiet recovery-card__expand";
  expand.textContent = "Edit";
  expand.addEventListener("click", () => {
    collapsedRecoveryUnits.delete(row.unitId);
    card.classList.remove("recovery-card--minimized");
  });
  body.append(expand);

  const form = document.createElement("form");
  form.className = "recovery-card__form stack";

  const statusRow = document.createElement("div");
  statusRow.className = "recovery-card__toggles";
  const survivedLabel = document.createElement("label");
  survivedLabel.className = "check";
  const survivedInput = document.createElement("input");
  survivedInput.type = "checkbox";
  survivedInput.checked = survived;
  survivedLabel.append(survivedInput, document.createTextNode(" Survived"));
  const removeLabel = document.createElement("label");
  removeLabel.className = "check";
  const removeInput = document.createElement("input");
  removeInput.type = "checkbox";
  removeInput.checked = Boolean(row.removeFromRoster);
  removeLabel.append(removeInput, document.createTextNode(" Mark deceased"));
  statusRow.append(survivedLabel, removeLabel);
  form.append(statusRow);

  const injuryField = field("Injury note", "injuryNote", row.injuryNote || "", {
    type: "text",
    maxlength: "200",
    placeholder: "e.g. Broken Leg — -10 speed next fight",
  });
  form.append(injuryField);

  const actions = document.createElement("div");
  actions.className = "unit-card__actions recovery-card__actions";
  const rollBtn = document.createElement("button");
  rollBtn.type = "button";
  rollBtn.className = "quiet";
  rollBtn.textContent = "Roll d12";
  rollBtn.title = "Roll the injury table into the note";
  rollBtn.addEventListener("click", () => {
    const injuries = warpathInjuryTable();
    if (!injuries.length) return;
    const roll = 1 + Math.floor(Math.random() * 12);
    const hit = injuries.find((item) => item.roll === roll) || injuries[roll - 1];
    const note = hit ? `${hit.name} (d12: ${roll}) — ${hit.effect}` : `Injury roll ${roll}`;
    form.injuryNote.value = note.slice(0, 200);
    survivedInput.checked = false;
    if (hit?.name === "Perma Death") removeInput.checked = true;
    card.classList.add("recovery-card--fallen");
  });
  const save = document.createElement("button");
  save.type = "submit";
  save.className = "secondary";
  save.textContent = "Save";
  actions.append(rollBtn, save);
  form.append(actions);

  survivedInput.addEventListener("change", () => {
    card.classList.toggle("recovery-card--fallen", !survivedInput.checked);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const nextSurvived = survivedInput.checked;
      const nextRemove = removeInput.checked;
      const nextNote = form.injuryNote.value;
      await call("setRecoveryOutcome", {
        gameId,
        unitId: row.unitId,
        survived: nextSurvived,
        removeFromRoster: nextRemove,
        injuryNote: nextNote,
      });
      collapsedRecoveryUnits.add(row.unitId);
      summary.textContent = recoverySummaryText({
        survived: nextSurvived,
        removeFromRoster: nextRemove,
        injuryNote: nextNote,
      });
      card.classList.toggle("recovery-card--fallen", !nextSurvived);
      card.classList.add("recovery-card--minimized");
      setStatus(status, `Saved ${name}.`);
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
    } finally {
      save.disabled = false;
    }
  });

  body.append(form);
  card.append(body);
  return card;
}

function appendPhaseControls(game, member) {
  const box = document.createElement("div");
  box.className = "stack";
  const heading = document.createElement("h3");
  heading.textContent = `Phase · ${game.phase || "lobby"}`;
  box.append(heading);

  const meta = document.createElement("p");
  meta.className = "meta";
  if (game.phase === "exploration") {
    const role =
      user?.uid === game.attackerUid ? "attacker" : user?.uid === game.defenderUid ? "defender" : "—";
    const selected = findScenarioById(game.selectedScenarioId);
    meta.textContent = selected
      ? `You are ${role}. Scenario locked: ${selected.name}.`
      : `You are ${role}. Use the pool below, roll checks with the dice tray, and reference the skill table.`;
  } else if (game.phase === "recruitment") {
    meta.textContent = `Secret recruitment. Opponent cannot see your picks. Scenario: ${game.selectedScenarioId || "—"}.`;
  } else if (game.phase === "deployment") {
    const turn =
      game.deployment?.activeUid === user?.uid
        ? "Your deployment turn — drag a unit off your tray onto the map."
        : "Waiting for the other player to deploy.";
    meta.textContent = `Units spawn on your edge tray. Defender deploys first. ${turn}`;
  } else if (game.phase === "combat") {
    meta.textContent = "Combat bookkeeping. Host ends the game from the map bar when the fight is over.";
  } else if (game.phase === "recovery") {
    meta.textContent = "Record survivors and injuries, then host commits roster changes once.";
    const leave = document.createElement("p");
    leave.className = "meta";
    leave.innerHTML = '<a href="/account/">Back to account</a> — this room stays listed until recovery is committed.';
    box.append(leave);
  } else if (game.phase === "completed") {
    meta.textContent = "Game complete. Recovery already committed.";
    const leave = document.createElement("p");
    leave.className = "meta";
    leave.innerHTML = '<a href="/account/">Back to account</a>';
    box.append(leave);
  } else {
    meta.textContent = "Select ready armies, then lock into exploration.";
  }
  box.append(meta);

  if (game.phase === "lobby") {
    const both =
      game.memberUids?.length >= 2 &&
      game.memberUids.every((id) => game.members?.[id]?.armyId);
    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    lockBtn.textContent = "Lock armies · start exploration";
    lockBtn.disabled = !both;
    lockBtn.addEventListener("click", async () => {
      setStatus(status, "Locking armies…");
      try {
        await call("lockArmiesAndStartExploration", { gameId });
        setStatus(status, "Exploration started.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    box.append(lockBtn);
  }

  if (game.phase === "exploration") {
    if (!explorationDicePrimed) {
      explorationDicePrimed = true;
      diceTrayOpen = true;
      renderDiceTray(latestEvents);
    }
    box.append(buildExplorationBoard(game, member));
  } else {
    explorationDicePrimed = false;
  }

  if (game.phase === "recruitment") {
    const xp = privateRecruitment?.xpUsed ?? 0;
    const gameLevel = Number.isInteger(game.level) ? game.level : null;
    const recruitedIds = new Set(
      (privateRecruitment?.recruits || [])
        .map((r) => r.accountUnitId)
        .filter(Boolean)
    );

    const recruitFeedback = document.createElement("p");
    recruitFeedback.className = "status";
    recruitFeedback.hidden = true;
    const showRecruitFeedback = (message, kind = "") => {
      recruitFeedback.hidden = !message;
      recruitFeedback.textContent = message || "";
      if (kind) recruitFeedback.dataset.kind = kind;
      else delete recruitFeedback.dataset.kind;
    };

    const help = document.createElement("p");
    help.className = "meta";
    help.textContent =
      "Add units from your army roster (statblock links stay as links — nothing is scraped). XP comes from unit level vs table level.";
    box.append(help);

    const readyLine = document.createElement("p");
    readyLine.className = "meta";
    readyLine.textContent = `Ready: ${privateRecruitment?.ready ? "yes" : "no"}`;
    box.append(readyLine);

    const available = rosterUnits.filter((u) => !recruitedIds.has(u.id));
    if (rosterLoading) {
      box.append(
        Object.assign(document.createElement("p"), {
          className: "meta",
          textContent: "Loading roster…",
        })
      );
    } else if (!rosterUnits.length) {
      const empty = document.createElement("p");
      empty.className = "meta";
      empty.innerHTML =
        'No active roster units. Add them on <a href="/armies/">Armies</a>, then return here.';
      box.append(empty);
    } else if (!available.length) {
      box.append(
        Object.assign(document.createElement("p"), {
          className: "meta",
          textContent: "Every active roster unit is already in this warband.",
        })
      );
    } else {
      const list = document.createElement("div");
      list.className = "stack";
      for (const unit of available) {
        const cost = xpCostPreview(unit.level, gameLevel);
        const wouldExceed = cost != null && xp + cost > WARBAND_BUDGET_XP;
        const row = document.createElement("div");
        row.className = "row";
        const label = document.createElement("span");
        label.className = "meta";
        const link = unit.statblockUrl
          ? ` · <a href="${unit.statblockUrl}" target="_blank" rel="noopener">statblock</a>`
          : "";
        const costLabel = cost != null ? ` · ${cost} XP` : "";
        label.innerHTML = `${unit.name} · L${unit.level}${costLabel}${link}`;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = wouldExceed ? "Over budget" : "Add";
        btn.disabled = wouldExceed;
        btn.addEventListener("click", async () => {
          showRecruitFeedback("");
          try {
            const result = await call("recruitAttempt", { gameId, unitId: unit.id });
            showRecruitFeedback(`Added ${unit.name} (${result.xpUsed} / ${WARBAND_BUDGET_XP} XP).`);
          } catch (error) {
            showRecruitFeedback(friendlyError(error), "error");
          }
        });
        row.append(label, btn);
        list.append(row);
      }
      box.append(list);
    }

    const quick = document.createElement("details");
    quick.className = "stack";
    const summaryEl = document.createElement("summary");
    summaryEl.textContent = "Recruit";
    const form = document.createElement("form");
    form.className = "stack";
    form.append(
      field("Name", "inlineName", "", { required: "true" }),
      field("Level", "inlineLevel", String(game.level || 1), {
        type: "number",
        min: "-1",
        max: "20",
        step: "1",
        required: "true",
      }),
      sizeField("inlineSize", "Medium"),
      field("AoN / statblock URL", "inlineUrl", "", { type: "url" })
    );
    const go = document.createElement("button");
    go.type = "submit";
    go.textContent = "Recruit";
    form.append(go);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      showRecruitFeedback("");
      const level = Number(form.inlineLevel.value);
      const cost = xpCostPreview(level, gameLevel);
      if (cost != null && xp + cost > WARBAND_BUDGET_XP) {
        showRecruitFeedback(
          `Can't add — would use ${xp + cost} XP (budget ${WARBAND_BUDGET_XP}).`,
          "error"
        );
        return;
      }
      try {
        const result = await call("recruitAttempt", {
          gameId,
          inlineUnit: {
            name: form.inlineName.value.trim(),
            level,
            size: form.inlineSize.value || "Medium",
            statblockUrl: form.inlineUrl.value.trim() || null,
          },
        });
        showRecruitFeedback(`Added (${result.xpUsed} / ${WARBAND_BUDGET_XP} XP).`);
        form.reset();
      } catch (error) {
        showRecruitFeedback(friendlyError(error), "error");
      }
    });
    quick.append(summaryEl, form);
    box.append(quick);

    const warband = document.createElement("div");
    warband.className = "stack";
    const heading = document.createElement("h3");
    heading.textContent = "Your warband";
    warband.append(heading);

    const list = document.createElement("div");
    list.className = "stack";
    const recruits = privateRecruitment?.recruits || [];
    if (!recruits.length) {
      list.append(
        Object.assign(document.createElement("p"), {
          className: "meta",
          textContent: "No units yet.",
        })
      );
    } else {
      for (const unit of recruits) {
        const row = document.createElement("div");
        row.className = "row";
        const label = document.createElement("span");
        label.className = "meta";
        const link = unit.statblockUrl
          ? ` · <a href="${unit.statblockUrl}" target="_blank" rel="noopener">statblock</a>`
          : "";
        label.innerHTML = `${unit.creatureName} · L${unit.level} · ${unit.xpCost} XP${link}`;
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "secondary";
        removeBtn.textContent = "Remove";
        removeBtn.disabled = Boolean(privateRecruitment?.ready);
        removeBtn.title = privateRecruitment?.ready
          ? "Unready recruitment before removing units"
          : "Remove from warband";
        removeBtn.addEventListener("click", async () => {
          showRecruitFeedback("");
          try {
            const result = await call("removeRecruit", { gameId, unitId: unit.unitId });
            showRecruitFeedback(
              `Removed ${unit.creatureName} (${result.xpUsed} / ${WARBAND_BUDGET_XP} XP).`
            );
          } catch (error) {
            showRecruitFeedback(friendlyError(error), "error");
          }
        });
        row.append(label, removeBtn);
        list.append(row);
      }
    }
    warband.append(list);

    const xpTotal = document.createElement("p");
    xpTotal.className = "meta";
    xpTotal.textContent = `Total XP: ${xp} / ${WARBAND_BUDGET_XP}`;
    warband.append(xpTotal);
    warband.append(recruitFeedback);

    if (xp >= WARBAND_BUDGET_XP) {
      showRecruitFeedback(
        `Budget full — can't add more without exceeding ${WARBAND_BUDGET_XP} XP.`,
        "error"
      );
    }

    box.append(warband);

    const readyBtn = document.createElement("button");
    readyBtn.type = "button";
    readyBtn.className = "secondary";
    readyBtn.textContent = privateRecruitment?.ready ? "Unready recruitment" : "Mark recruitment ready";
    readyBtn.addEventListener("click", async () => {
      try {
        await call("setRecruitmentReady", { gameId, ready: !privateRecruitment?.ready });
        setStatus(status, "Recruitment ready updated.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    box.append(readyBtn);

    if (member.role === "host") {
      const fin = document.createElement("button");
      fin.type = "button";
      fin.textContent = "Finalize recruitment";
      fin.addEventListener("click", async () => {
        try {
          await call("finalizeRecruitment", { gameId, allowUnderBudget: true });
          setStatus(status, "Finalized.");
        } catch (error) {
          setStatus(status, friendlyError(error), "error");
        }
      });
      box.append(fin);
    }
  }

  if (game.phase === "deployment" && game.warbands) {
    const list = document.createElement("div");
    list.className = "stack";
    for (const [seat, band] of Object.entries(game.warbands)) {
      const p = document.createElement("p");
      p.className = "meta";
      const placed = (band.units || []).filter((u) => u.deployed).length;
      const total = (band.units || []).length;
      p.textContent = `Seat ${seat} · ${band.armyName} · ${band.xpUsed} XP · ${placed}/${total} deployed · ${(band.units || []).map((u) => u.creatureName).join(", ")}`;
      list.append(p);
    }
    box.append(list);

    if (!isCalibrated(game.map)) {
      const note = document.createElement("p");
      note.className = "meta";
      note.textContent = "Host must calibrate the scenario map — your warband then appears on the edge tray.";
      box.append(note);
    } else {
      const myBand = Object.values(game.warbands).find((b) => b.ownerUid === user?.uid);
      const undeployed = (myBand?.units || []).filter((u) => !u.deployed);
      const hint = document.createElement("p");
      hint.className = "meta";
      if (undeployed.length) {
        const myTurn =
          game.deployment?.activeUid === user?.uid || member.role === "host";
        hint.textContent = myTurn
          ? `Drag ${undeployed.length} unit(s) from your tray (map edge) onto the field. One deploy per turn.`
          : `${undeployed.length} unit(s) waiting on your tray — wait for your deployment turn.`;
      } else {
        hint.textContent = "All of your units are on the field.";
      }
      box.append(hint);

      const readyBtn = document.createElement("button");
      readyBtn.type = "button";
      readyBtn.className = "secondary";
      const myReady = Boolean(game.deployment?.ready?.[user?.uid]);
      readyBtn.textContent = myReady ? "Deployment not ready" : "Mark deployment ready";
      readyBtn.addEventListener("click", async () => {
        try {
          await call("setDeploymentReady", { gameId, ready: !myReady });
        } catch (error) {
          setStatus(status, friendlyError(error), "error");
        }
      });
      box.append(readyBtn);

      if (member.role === "host") {
        const force = document.createElement("button");
        force.type = "button";
        force.className = "secondary";
        force.textContent = "Force my deployment turn";
        force.addEventListener("click", async () => {
          try {
            await call("hostForceDeploymentTurn", { gameId, activeUid: user.uid });
          } catch (error) {
            setStatus(status, friendlyError(error), "error");
          }
        });
        box.append(force);

        const combat = document.createElement("button");
        combat.type = "button";
        combat.textContent = "Begin combat";
        combat.addEventListener("click", async () => {
          try {
            await call("beginCombat", { gameId });
            setStatus(status, "Combat started.");
          } catch (error) {
            setStatus(status, friendlyError(error), "error");
          }
        });
        box.append(combat);
      }
    }
  }

  if (game.phase === "recovery" && game.recovery?.outcomes) {
    const section = document.createElement("section");
    section.className = "recovery-board stack";

    section.append(
      Object.assign(document.createElement("p"), {
        className: "meta recovery-board__intro",
        textContent:
          "Mark who made it, roll injuries for the fallen, then the host commits roster changes once.",
      })
    );
    section.append(buildInjuryRulesPanel());

    const outcomes = Object.values(game.recovery.outcomes);
    const visible = outcomes.filter(
      (row) => row.ownerUid === user?.uid || member.role === "host"
    );
    const bySeat = new Map();
    for (const row of visible) {
      const seat = String(row.seat ?? "?");
      if (!bySeat.has(seat)) bySeat.set(seat, []);
      bySeat.get(seat).push(row);
    }
    const seatOrder = [...bySeat.keys()].sort((a, b) => {
      const mine = String(member.seat ?? "");
      if (a === mine && b !== mine) return -1;
      if (b === mine && a !== mine) return 1;
      return a.localeCompare(b);
    });

    for (const seat of seatOrder) {
      const rows = bySeat.get(seat);
      const block = document.createElement("div");
      block.className = "recovery-seat stack";
      const title = document.createElement("h4");
      title.className = "recovery-seat__title";
      title.textContent =
        seat === String(member.seat) ? "Your warband" : `Seat ${seat} warband`;
      block.append(title);
      const grid = document.createElement("ul");
      grid.className = "unit-grid recovery-grid";
      for (const row of rows) {
        grid.append(buildRecoveryCard(game, member, row));
      }
      block.append(grid);
      section.append(block);
    }

    if (!visible.length) {
      section.append(
        Object.assign(document.createElement("p"), {
          className: "meta",
          textContent: "No recovery outcomes to show for your seat.",
        })
      );
    }

    const actions = document.createElement("div");
    actions.className = "recovery-board__actions row";
    if (member.role === "host" && !game.recovery.committed) {
      const commit = document.createElement("button");
      commit.type = "button";
      commit.textContent = "Commit recovery & finish";
      commit.addEventListener("click", async () => {
        commit.disabled = true;
        setStatus(status, "Committing recovery…");
        try {
          // Only own armies are readable client-side; opponent revisions are
          // checked server-side when the host owns that seat, otherwise skipped.
          const armyRevisions = {};
          const ownArmyIds = [
            ...new Set(
              Object.values(game.warbands || {})
                .filter((band) => band?.armyId && band.ownerUid === user?.uid)
                .map((band) => band.armyId)
            ),
          ];
          for (const armyId of ownArmyIds) {
            try {
              const armySnap = await getDoc(doc(db, "armies", armyId));
              if (armySnap.exists()) armyRevisions[armyId] = armySnap.data().revision || 0;
            } catch {
              /* ignore unreadable army docs */
            }
          }
          await call("commitRecovery", { gameId, armyRevisions });
          setStatus(status, "Recovery committed. Returning to account…");
          location.href = "/account/";
        } catch (error) {
          commit.disabled = false;
          setStatus(status, friendlyError(error), "error");
        }
      });
      actions.append(commit);
    }
    const leaveRecovery = document.createElement("button");
    leaveRecovery.type = "button";
    leaveRecovery.className = "secondary";
    leaveRecovery.textContent = "Leave room";
    leaveRecovery.addEventListener("click", () => {
      leaveRecovery.disabled = true;
      leaveCurrentGame().catch(() => {
        leaveRecovery.disabled = false;
      });
    });
    actions.append(leaveRecovery);
    section.append(actions);
    box.append(section);
  }

  return box;
}

function appendCalibrationForm(parent, game, member) {
  if (member.role !== "host" || !game.map?.id || isCalibrated(game.map)) return;
  const calib = document.createElement("form");
  calib.className = "stack";
  const heading = document.createElement("h3");
  heading.textContent = "Map calibration";
  const note = document.createElement("p");
  note.className = "meta";
  note.textContent = `${game.map.name || "Scenario"} · printed ${game.map.printedSize || "unknown"}. Enter feet to spawn trays.`;
  calib.append(heading, note);
  calib.append(
    field("Width (ft)", "widthFt", game.map?.widthFt ?? "", {
      type: "number",
      min: "10",
      max: "2000",
      step: "1",
      required: "true",
    }),
    field("Height (ft)", "heightFt", game.map?.heightFt ?? "", {
      type: "number",
      min: "10",
      max: "2000",
      step: "1",
      required: "true",
    })
  );
  const button = document.createElement("button");
  button.type = "submit";
  button.textContent = "Save calibration";
  calib.append(button);
  calib.addEventListener("submit", async (event) => {
    event.preventDefault();
    await send("setMapCalibration", {
      widthFt: Number(calib.widthFt.value),
      heightFt: Number(calib.heightFt.value),
    });
  });
  parent.append(calib);
}

function applyStatblockVariant(url, variant) {
  if (!url || !variant || variant === "normal") return url || null;
  if (variant !== "weak" && variant !== "elite") return url;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    if (host !== "2e.aonprd.com") return url;
    parsed.searchParams.delete("Weak");
    parsed.searchParams.delete("Elite");
    parsed.searchParams.delete("NoRedirect");
    if (variant === "elite") parsed.searchParams.set("Elite", "true");
    if (variant === "weak") parsed.searchParams.set("Weak", "true");
    parsed.searchParams.set("NoRedirect", "1");
    return parsed.toString();
  } catch {
    return url;
  }
}

function resolveWarleaderSheetUrl(game, marker) {
  if (!marker?.isWarleader || !marker.ownerUid || !gameId) return null;
  const snap = game?.armySnapshots?.[marker.ownerUid]?.warleader;
  if (snap?.hasFullSheet || snap?.hasSheetPdf || snap?.warleaderId || snap?.normalizedStats) {
    return `/warleaders/?game=${encodeURIComponent(gameId)}&uid=${encodeURIComponent(marker.ownerUid)}`;
  }
  return null;
}

function resolveMarkerStatblockUrl(game, markerId, marker) {
  let url = marker?.statblockUrl || null;
  let variant = marker?.variant || null;
  for (const band of Object.values(game?.warbands || {})) {
    const unit = (band.units || []).find(
      (entry) => entry.unitId === markerId || entry.unitId === marker?.unitId
    );
    if (!unit) continue;
    if (!url && unit.statblockUrl) url = unit.statblockUrl;
    if (!variant && unit.variant) variant = unit.variant;
    if (unit.statblockUrl || unit.variant) break;
  }
  if (url) return applyStatblockVariant(url, variant) || url;
  return resolveWarleaderSheetUrl(game, marker);
}

function markerDockSignature(markerId, marker, game = null) {
  if (!markerId || !marker) return "none";
  // Do not include undoPos — every move would remount the dock and kill focus.
  return [
    markerId,
    marker.label,
    marker.hp,
    marker.tempHp,
    (marker.conditions || []).join(","),
    marker.activated,
    marker.deployed,
    marker.hidden ? 1 : 0,
    marker.adHoc ? 1 : 0,
    marker.imageUrl || "",
    resolveMarkerStatblockUrl(game, markerId, marker) || "",
  ].join("|");
}

function pushUndoMove(entry) {
  if (!entry || entry.markerId == null) return;
  undoStack.push(entry);
  if (undoStack.length > UNDO_STACK_MAX) undoStack.shift();
  undoPos = undoStack[undoStack.length - 1] || null;
  syncUnitDockUndo(entry.markerId);
  renderToolRail();
}

async function undoLastMove() {
  const entry = undoStack.pop();
  if (!entry) return;
  undoPos = undoStack[undoStack.length - 1] || null;
  syncUnitDockUndo(selectedMarkerId);
  renderToolRail();
  await send("moveOwnMarker", { ...entry });
}

function syncUnitDockUndo(markerId) {
  if (!unitDock || unitDock.hidden || unitDock.dataset.markerId !== markerId) return;
  const undoBtn = unitDock.querySelector("[data-undo-move]");
  if (!undoBtn) return;
  undoBtn.disabled = !undoPos || undoPos.markerId !== markerId;
}

function renderUnitDock(game, member, { force = false } = {}) {
  if (!unitDock) return;
  const markerId = selectedMarkerId && game.markers?.[selectedMarkerId] ? selectedMarkerId : null;
  if (!markerId) {
    dockSignature = "none";
    unitDockExpanded = false;
    unitDock.hidden = true;
    unitDock.classList.remove("is-compact");
    unitDock.replaceChildren();
    unitDock.dataset.markerId = "";
    document.body.classList.remove("rodeo-unit-open");
    battlefield?.setSelectedMarkerId(null);
    syncMovePad(game, member);
    return;
  }
  syncMovePad(game, member);
  const marker = game.markers[markerId];
  const statblockUrl = resolveMarkerStatblockUrl(game, markerId, marker);
  const compact = isMobileUi() && !unitDockExpanded;
  const nextSig = `${markerDockSignature(markerId, marker, game)}|${compact ? "c" : "e"}`;
  const editing =
    !force &&
    unitDock.dataset.markerId === markerId &&
    Boolean(document.activeElement?.closest?.("#unit-dock"));
  if (!force && dockSignature === nextSig) {
    battlefield?.setSelectedMarkerId(markerId);
    syncUnitDockUndo(markerId);
    return;
  }
  if (editing) {
    // Keep the open form stable while typing; selection/highlight still sync.
    battlefield?.setSelectedMarkerId(markerId);
    syncUnitDockUndo(markerId);
    return;
  }

  dockSignature = nextSig;
  unitDock.hidden = false;
  unitDock.classList.toggle("is-compact", compact);
  document.body.classList.add("rodeo-unit-open");
  unitDock.replaceChildren();
  unitDock.dataset.markerId = markerId;
  battlefield?.setSelectedMarkerId(markerId);

  const header = document.createElement("div");
  header.className = "unit-dock-header hud-drag-handle";
  header.title = "Drag to move · double-click to reset";
  const titleBlock = document.createElement("div");
  titleBlock.className = "unit-dock-title";
  const heading = document.createElement("h3");
  heading.textContent = marker.label || "Unit";
  const meta = document.createElement("p");
  meta.className = "meta";
  const hpBits = [`HP ${marker.hp ?? 0}${marker.tempHp ? `+${marker.tempHp}` : ""}`];
  if (marker.activated) hpBits.push("activated");
  if (compact) {
    meta.textContent = hpBits.join(" · ");
  } else if (statblockUrl) {
    const link = document.createElement("a");
    link.href = statblockUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = marker.isWarleader ? "Warleader sheet" : "Statblock";
    meta.append(link);
  } else {
    meta.textContent = marker.isWarleader ? "Warleader" : "Unit";
  }
  titleBlock.append(heading, meta);
  header.append(titleBlock);
  if (marker.imageUrl) {
    const art = document.createElement("div");
    art.className = "unit-dock-art";
    const img = document.createElement("img");
    img.src = marker.imageUrl;
    img.alt = marker.label || "Unit art";
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => {
      art.hidden = true;
    });
    art.append(img);
    header.append(art);
  }
  unitDock.append(header);

  const toolbar = document.createElement("div");
  toolbar.className = "unit-dock-toolbar row";
  if (isMobileUi()) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "secondary";
    toggle.textContent = compact ? "Details" : "Hide details";
    toggle.addEventListener("click", () => {
      unitDockExpanded = !unitDockExpanded;
      dockSignature = "";
      renderUnitDock(game, member, { force: true });
    });
    toolbar.append(toggle);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "secondary";
  close.textContent = "Close";
  close.addEventListener("click", () => {
    selectedMarkerId = null;
    unitDockExpanded = false;
    dockSignature = "";
    renderUnitDock(game, member, { force: true });
  });
  toolbar.append(close);
  unitDock.append(toolbar);

  if (compact) return;

  if (!member) {
    unitDock.append(
      Object.assign(document.createElement("p"), {
        className: "meta",
        textContent: "Join the room to edit vitals.",
      })
    );
    return;
  }

  const details = document.createElement("div");
  details.className = "unit-dock-details stack";

  if (statblockUrl) {
    const sheet = document.createElement("p");
    sheet.className = "meta";
    const link = document.createElement("a");
    link.href = statblockUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = marker.isWarleader ? "Open warleader sheet" : "Open statblock";
    sheet.append(link);
    details.append(sheet);
  }

  const unitRec = (game.warbands?.[marker.seat]?.units || []).find(
    (u) => u.unitId === marker.unitId
  );
  const maxHp = Number(marker.maxHp) || Number(unitRec?.hp) || null;

  const quickHp = document.createElement("div");
  quickHp.className = "unit-dock-quick-hp";
  const applyHpDelta = (delta) => {
    let nextHp = Number(marker.hp) || 0;
    let nextTemp = Number(marker.tempHp) || 0;
    if (delta < 0) {
      let dmg = -delta;
      const absorbed = Math.min(nextTemp, dmg);
      nextTemp -= absorbed;
      dmg -= absorbed;
      nextHp -= dmg;
    } else {
      nextHp += delta;
    }
    return send("setVitals", {
      markerId,
      seat: marker.seat || member.seat,
      hp: nextHp,
      tempHp: nextTemp,
      conditions: marker.conditions || [],
    });
  };
  for (const [label, delta, cls] of [
    ["−10", -10, "is-dmg"],
    ["−5", -5, "is-dmg"],
    ["−1", -1, "is-dmg"],
    ["+1", 1, "is-heal"],
    ["+5", 5, "is-heal"],
  ]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `secondary unit-dock-hp-btn ${cls}`;
    btn.textContent = label;
    btn.addEventListener("click", () => applyHpDelta(delta));
    quickHp.append(btn);
  }
  if (maxHp && maxHp > 0) {
    const fullBtn = document.createElement("button");
    fullBtn.type = "button";
    fullBtn.className = "secondary unit-dock-hp-btn is-heal";
    fullBtn.textContent = "Full";
    fullBtn.title = `Restore to ${maxHp} HP`;
    fullBtn.addEventListener("click", () =>
      send("setVitals", {
        markerId,
        seat: marker.seat || member.seat,
        hp: maxHp,
        tempHp: Number(marker.tempHp) || 0,
        conditions: marker.conditions || [],
      })
    );
    quickHp.append(fullBtn);
  }
  details.append(quickHp);

  const COMMON_CONDITIONS = [
    "Prone",
    "Off-Guard",
    "Frightened 1",
    "Sickened 1",
    "Slowed 1",
    "Stunned 1",
    "Dying 1",
    "Grabbed",
  ];
  const condPicker = document.createElement("div");
  condPicker.className = "unit-dock-conds";
  const currentConds = Array.isArray(marker.conditions) ? marker.conditions : [];
  for (const cond of COMMON_CONDITIONS) {
    const active = currentConds.some((c) => c.toLowerCase() === cond.toLowerCase());
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `unit-dock-cond-chip${active ? " is-active" : ""}`;
    chip.textContent = cond;
    chip.addEventListener("click", () => {
      const nextConds = active
        ? currentConds.filter((c) => c.toLowerCase() !== cond.toLowerCase())
        : [...currentConds, cond].slice(0, 8);
      send("setVitals", {
        markerId,
        seat: marker.seat || member.seat,
        hp: Number(marker.hp) || 0,
        tempHp: Number(marker.tempHp) || 0,
        conditions: nextConds,
      });
    });
    condPicker.append(chip);
  }
  details.append(condPicker);

  const vitals = document.createElement("form");
  vitals.className = "stack";
  vitals.append(
    field("HP", "hp", marker.hp, { type: "number", step: "1", required: "true" }),
    field("Temp HP", "tempHp", marker.tempHp ?? 0, { type: "number", step: "1", required: "true" }),
    field("Conditions (comma-separated)", "conditions", (marker.conditions || []).join(", "), {
      type: "text",
    })
  );
  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Save vitals";
  vitals.append(save);
  vitals.addEventListener("submit", async (event) => {
    event.preventDefault();
    const conditions = String(vitals.conditions.value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    await send("setVitals", {
      markerId,
      seat: marker.seat || member.seat,
      hp: Number(vitals.hp.value),
      tempHp: Number(vitals.tempHp.value),
      conditions,
    });
  });
  details.append(vitals);

  const activated = document.createElement("button");
  activated.type = "button";
  activated.className = "secondary";
  activated.textContent = marker.activated ? "Clear activation" : "Mark activated";
  activated.addEventListener("click", () =>
    send("setActivated", {
      activated: !marker.activated,
      markerId,
      seat: marker.seat || member.seat,
    })
  );
  details.append(activated);

  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "secondary";
  undo.dataset.undoMove = "1";
  undo.textContent = "Undo last move";
  undo.disabled = !undoPos || undoPos.markerId !== markerId;
  undo.addEventListener("click", async () => {
    await undoLastMove();
  });
  details.append(undo);

  const hideBtn = document.createElement("button");
  hideBtn.type = "button";
  hideBtn.className = "secondary";
  hideBtn.textContent = marker.hidden ? "Reveal token" : "Hide token";
  hideBtn.addEventListener("click", () =>
    send("setMarkerHidden", { markerId, hidden: !marker.hidden })
  );
  details.append(hideBtn);

  if (marker.adHoc) {
    const del = document.createElement("button");
    del.type = "button";
    del.className = "secondary";
    del.textContent = "Delete token";
    del.addEventListener("click", async () => {
      await send("deleteTableToken", { markerId });
      selectedMarkerId = null;
      unitDockExpanded = false;
      dockSignature = "";
      renderUnitDock(game, member, { force: true });
    });
    details.append(del);
  }

  unitDock.append(details);
}

function renderPhaseShell(game, member) {
  if (!phasePanel) return;
  parkNotesSheet();
  phasePanel.replaceChildren();
  if (!member) {
    phasePanel.append(
      Object.assign(document.createElement("p"), {
        textContent: "You are not a member of this room.",
        className: "meta",
      })
    );
    return;
  }

  phasePanel.append(appendPhaseControls(game, member));

  if (member.role === "host") {
    const levelForm = document.createElement("form");
    levelForm.className = "row";
    levelForm.append(
      field("Level", "level", game.level ?? 1, {
        type: "number",
        min: "1",
        max: "20",
        step: "1",
        required: "true",
      })
    );
    const levelButton = document.createElement("button");
    levelButton.type = "submit";
    levelButton.className = "secondary";
    levelButton.textContent = "Set level";
    levelForm.append(levelButton);
    levelForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      await send("setLevel", { level: Number(levelForm.level.value) });
    });
    phasePanel.append(levelForm);
  }

  const armyBox = document.createElement("div");
  armyBox.className = "stack";
  const armyHeading = document.createElement("h3");
  armyHeading.textContent = "Army for this room";
  armyBox.append(armyHeading);
  const armyMeta = document.createElement("p");
  armyMeta.className = "meta";
  if (member.armyId) {
    armyMeta.textContent = `Selected: ${member.armyName || member.armyId} (L${member.armyLevel})`;
  } else if (game.level == null) {
    armyMeta.textContent = "Set the room level, then choose a ready army of that level.";
  } else {
    armyMeta.textContent = `Choose a ready army at level ${game.level}.`;
  }
  armyBox.append(armyMeta);
  const armyForm = document.createElement("form");
  armyForm.className = "row";
  const armyLabel = document.createElement("label");
  armyLabel.textContent = "Ready army";
  const armySelect = document.createElement("select");
  armySelect.name = "armyId";
  armySelect.required = true;
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Loading…";
  armySelect.append(placeholder);
  armyLabel.append(armySelect);
  const armyButton = document.createElement("button");
  armyButton.type = "submit";
  armyButton.className = "secondary";
  armyButton.textContent = "Select army";
  armyForm.append(armyLabel, armyButton);
  armyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!armySelect.value) return;
    setAppStatus("Selecting army…");
    try {
      await call("selectArmyForGame", { gameId, armyId: armySelect.value });
      setAppStatus("Army selected.");
    } catch (error) {
      setAppStatus(friendlyError(error), "error");
    }
  });
  armyBox.append(armyForm);
  phasePanel.append(armyBox);
  if (user) {
    getDocs(query(collection(db, "armies"), where("ownerUid", "==", user.uid)))
      .then((snapshot) => {
        armySelect.replaceChildren();
        const readyArmies = snapshot.docs
          .map((item) => ({ id: item.id, ...item.data() }))
          .filter(
            (army) => army.status === "ready" && (game.level == null || army.level === game.level)
          );
        if (!readyArmies.length) {
          const empty = document.createElement("option");
          empty.value = "";
          empty.textContent =
            game.level == null ? "No ready armies" : `No ready L${game.level} armies`;
          armySelect.append(empty);
          armyButton.disabled = true;
          return;
        }
        for (const army of readyArmies) {
          const option = document.createElement("option");
          option.value = army.id;
          option.textContent = `${army.name} · L${army.level}`;
          if (army.id === member.armyId) option.selected = true;
          armySelect.append(option);
        }
      })
      .catch((error) => setAppStatus(friendlyError(error), "error"));
  }

  const ready = document.createElement("button");
  ready.type = "button";
  ready.className = "secondary";
  ready.textContent = member.ready ? "Mark not ready" : "Mark ready";
  ready.addEventListener("click", () => send("setReady", { ready: !member.ready }));
  phasePanel.append(ready);

  if (member.role === "host" && game.inviteCode) {
    const invite = document.createElement("p");
    invite.className = "mono";
    invite.textContent = `Invite code: ${game.inviteCode}`;
    phasePanel.append(invite);
  }

  if (game.phase !== "exploration") {
    const notesSlot = document.createElement("div");
    notesSlot.id = "notes-sheet-slot";
    notesSlot.className = "exploration-panel exploration-notes-slot";
    phasePanel.append(notesSlot);
  }

  syncNotesSheet(game);
}

function renderRodeoNav(game, member) {
  if (!rodeoNav) return;
  rodeoNav.replaceChildren();
  rodeoNav.classList.remove("is-open");

  const menuBtn = document.createElement("button");
  menuBtn.type = "button";
  menuBtn.className = "rodeo-nav__menu";
  menuBtn.setAttribute("aria-label", "More");
  menuBtn.setAttribute("aria-expanded", "false");
  menuBtn.textContent = "⋯";
  menuBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = !rodeoNav.classList.contains("is-open");
    rodeoNav.classList.toggle("is-open", open);
    menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });

  const links = document.createElement("div");
  links.className = "rodeo-nav__links";
  const armies = document.createElement("a");
  armies.href = "/armies/";
  armies.textContent = "Armies";
  const lobby = document.createElement("a");
  lobby.href = "/lobby/";
  lobby.textContent = "Lobby";
  links.append(armies, lobby);

  if (member?.role === "host" && (game.phase === "combat" || game.phase === "deployment")) {
    const endGame = document.createElement("button");
    endGame.type = "button";
    endGame.className = "rodeo-end-game";
    endGame.textContent = "End Game";
    endGame.title = "Leave the map and open recovery";
    endGame.addEventListener("click", async () => {
      rodeoNav.classList.remove("is-open");
      menuBtn.setAttribute("aria-expanded", "false");
      endGame.disabled = true;
      try {
        // Cancel any in-flight map paint before tearing the stage down.
        paintSeq += 1;
        if (battlefield) {
          battlefield.destroy();
          battlefield = null;
        }
        document.body.classList.remove("rodeo-active", "rodeo-sheet-open", "rodeo-unit-open");
        if (rodeoShell) rodeoShell.hidden = true;
        if (phaseShell) phaseShell.hidden = false;
        await call("startRecovery", { gameId });
        setAppStatus("Recovery started.");
        // Leave the table view so the map can't keep thrashing the tab.
        location.href = `/vtt/?game=${encodeURIComponent(gameId)}&recovery=1`;
      } catch (error) {
        endGame.disabled = false;
        setAppStatus(friendlyError(error), "error");
      }
    });
    links.append(endGame);
  }

  // Desktop keeps links inline via CSS; menu button is mobile-only.
  rodeoNav.append(menuBtn, links);
}

function canNudgeMarker(game, member, markerId) {
  const marker = markerId ? game?.markers?.[markerId] : null;
  return Boolean(marker && member && user);
}

function syncMovePad(game, member) {
  if (!movePad) return;
  const show = canNudgeMarker(game, member, selectedMarkerId);
  movePad.hidden = !show;
}

function appendDeploymentPanel(parent, game, member) {
  const box = document.createElement("div");
  box.className = "stack";
  const heading = document.createElement("h3");
  heading.textContent = "Deployment";
  box.append(heading);

  const turn =
    game.deployment?.activeUid === user?.uid
      ? "Your turn — drag a unit off your tray onto the map."
      : "Waiting for the other player to deploy.";
  const meta = document.createElement("p");
  meta.className = "meta";
  meta.textContent = turn;
  box.append(meta);

  const myReady = Boolean(game.deployment?.ready?.[user?.uid]);
  const readyBtn = document.createElement("button");
  readyBtn.type = "button";
  readyBtn.className = "secondary";
  readyBtn.textContent = myReady ? "Deployment not ready" : "Mark deployment ready";
  readyBtn.addEventListener("click", async () => {
    try {
      await call("setDeploymentReady", { gameId, ready: !myReady });
    } catch (error) {
      setAppStatus(friendlyError(error), "error");
    }
  });
  box.append(readyBtn);

  if (member.role === "host") {
    const force = document.createElement("button");
    force.type = "button";
    force.className = "secondary";
    force.textContent = "Force my deployment turn";
    force.addEventListener("click", async () => {
      try {
        await call("hostForceDeploymentTurn", { gameId, activeUid: user.uid });
      } catch (error) {
        setAppStatus(friendlyError(error), "error");
      }
    });
    box.append(force);

    const combat = document.createElement("button");
    combat.type = "button";
    combat.textContent = "Begin combat";
    combat.addEventListener("click", async () => {
      try {
        await call("beginCombat", { gameId });
        setAppStatus("Combat started.");
      } catch (error) {
        setAppStatus(friendlyError(error), "error");
      }
    });
    box.append(combat);
  }

  parent.append(box);
}

function renderRodeoMapPanel(game, member) {
  if (!rodeoPhase) return;
  rodeoPhase.replaceChildren();
  if (!member) {
    rodeoPhase.hidden = true;
    return;
  }

  const needsCalib = Boolean(game.map?.id) && !isCalibrated(game.map);
  if (needsCalib) {
    rodeoPhase.hidden = false;
    if (member.role === "host") {
      appendCalibrationForm(rodeoPhase, game, member);
    } else {
      const note = document.createElement("p");
      note.className = "meta";
      note.textContent =
        "Waiting for the host to calibrate the map (width and height in feet). Trays spawn after that.";
      rodeoPhase.append(note);
    }
    return;
  }

  if (game.phase === "deployment") {
    rodeoPhase.hidden = false;
    appendDeploymentPanel(rodeoPhase, game, member);
    return;
  }

  rodeoPhase.hidden = true;
}

const TOOL_ICONS = {
  select:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l7 16 2-7 7-2z"/></svg>',
  measure:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20L20 4"/><path d="M7 20h3M11 16h3M15 12h3"/></svg>',
  aoe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/></svg>',
  pointer:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/></svg>',
  token:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 8v8M8 12h8"/></svg>',
  dice: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.2" fill="currentColor" stroke="none"/></svg>',
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>',
  notes:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l5 5v13H6z"/><path d="M14 3v6h6"/><path d="M9 13h6M9 17h6"/></svg>',
  activations:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  rules:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16H6z"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>',
  snap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/></svg>',
  clearAoe:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M8 8l8 8M16 8l-8 8"/></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  reset:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5"/><path d="M20 4v6h-6"/><path d="M20 12a8 8 0 0 1-14 5"/><path d="M4 20v-6h6"/></svg>',
};

function findScenarioById(scenarioId) {
  const list = window.WarpathData?.scenarios || [];
  return list.find((item) => item.id === scenarioId) || null;
}

function setNotesStatus(message) {
  if (notesStatus) notesStatus.textContent = message || "";
}

function parkNotesSheet() {
  if (!notesSheet) return;
  notesSheet.classList.remove("is-inline");
  if (notesSheet.parentElement !== document.body) {
    document.body.append(notesSheet);
  }
}

function scheduleNotesSave() {
  if (!user?.uid || !gameId) return;
  notesDirty = true;
  setNotesStatus("Saving…");
  clearTimeout(notesSaveTimer);
  notesSaveTimer = setTimeout(() => {
    savePlayerNotes().catch((error) => {
      setNotesStatus(friendlyError(error));
    });
  }, 450);
}

async function savePlayerNotes() {
  if (!user?.uid || !gameId || !notesText) return;
  const text = String(notesText.value || "").slice(0, NOTES_MAX);
  notesSaving = true;
  notesDirty = false;
  try {
    await setDoc(
      doc(db, "games", gameId, "privateNotes", user.uid),
      { text, updatedAt: serverTimestamp() },
      { merge: true }
    );
    notesLoadedText = text;
    if (!notesDirty) setNotesStatus("Saved");
  } catch (error) {
    notesDirty = true;
    throw error;
  } finally {
    notesSaving = false;
  }
}

function applyNotesFromServer(text) {
  if (!notesText) return;
  const next = typeof text === "string" ? text : "";
  notesLoadedText = next;
  if (document.activeElement === notesText) return;
  if (notesText.value !== next) notesText.value = next;
}

function syncNotesSheet(game) {
  if (!notesSheet) return;
  const phase = game?.phase || "";
  const mapPhase = isMapPhase(phase);
  const inlinePhase = !mapPhase && Boolean(phase);

  if (inlinePhase) {
    notesOpen = true;
    const slot = document.querySelector("#notes-sheet-slot");
    notesSheet.classList.add("is-inline");
    if (slot && notesSheet.parentElement !== slot) slot.append(notesSheet);
    notesSheet.hidden = !slot;
    if (notesCloseBtn) notesCloseBtn.hidden = true;
    return;
  }

  parkNotesSheet();
  if (notesCloseBtn) notesCloseBtn.hidden = false;
  notesSheet.hidden = !notesOpen;
}

function buildExplorationBoard(game, member) {
  const layout = document.createElement("div");
  layout.className = "exploration-layout";
  const top = document.createElement("div");
  top.className = "exploration-layout__top";

  // Scenario pool (companion /play style)
  const poolPanel = document.createElement("section");
  poolPanel.className = "exploration-panel";
  const poolTitle = document.createElement("h3");
  poolTitle.textContent = "Scenario pool";
  poolPanel.append(poolTitle);

  const pool = game.scenarioPool || [];
  const deck = game.scenarioDeck || [];
  const discarded = game.scenarioDiscard || [];
  const locked = Boolean(game.selectedScenarioId);
  const statusLine = document.createElement("p");
  statusLine.className = "exploration-status";
  statusLine.textContent = locked
    ? `Scenario chosen · ${discarded.length} discarded · ${deck.length} left unused`
    : `${pool.length} in pool · ${deck.length} left in deck · ${discarded.length} discarded`;
  poolPanel.append(statusLine);

  const poolGrid = document.createElement("div");
  poolGrid.className = "scenario-pool";
  const poolIds = locked && game.selectedScenarioId ? [game.selectedScenarioId] : pool;
  poolIds.forEach((id, index) => {
    const scenario = findScenarioById(id) || { id, name: id, type: "Scenario", location: "" };
    const card = document.createElement("article");
    card.className = "scenario-card";
    const topRow = document.createElement("div");
    topRow.className = "scenario-card-top";
    if (!locked) {
      const label = document.createElement("label");
      label.className = "scenario-card-select";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.dataset.scenarioId = id;
      const idx = document.createElement("span");
      idx.className = "scenario-card-index";
      idx.textContent = String(index + 1);
      label.append(check, idx);
      topRow.append(label);
    } else {
      const idx = document.createElement("span");
      idx.className = "scenario-card-index";
      idx.textContent = "Chosen";
      topRow.append(idx);
    }
    const type = document.createElement("span");
    type.className = "scenario-type";
    type.textContent = scenario.type || "Scenario";
    topRow.append(type);
    const body = document.createElement("button");
    body.type = "button";
    body.className = "scenario-card-body";
    body.append(
      Object.assign(document.createElement("h3"), { textContent: scenario.name || id }),
      Object.assign(document.createElement("p"), {
        className: "scenario-card-location",
        textContent: scenario.location || "Open full rules",
      })
    );
    body.addEventListener("click", () => {
      const modal = document.querySelector("#scenario-rules-modal");
      const api = window.WarpathScenarioDetail;
      if (!modal || !api?.openScenarioDetailModal) return;
      api.openScenarioDetailModal(
        scenario,
        {
          modal,
          title: document.querySelector("#scenario-rules-title"),
          type: document.querySelector("#scenario-rules-type"),
          location: document.querySelector("#scenario-rules-location"),
          body: document.querySelector("#scenario-rules-body"),
        },
        { updateHash: false, showMapDownload: false, showGalleryLink: false, showPlayLink: false }
      );
    });
    card.append(topRow, body);
    poolGrid.append(card);
  });
  if (!poolIds.length) {
    poolGrid.append(
      Object.assign(document.createElement("p"), {
        className: "meta",
        textContent: "Pool is empty — draw scenarios from the deck.",
      })
    );
  }
  poolPanel.append(poolGrid);

  if (!locked) {
    const actions = document.createElement("div");
    actions.className = "play-pool-actions";
    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.textContent = "Discard selected";
    discardBtn.addEventListener("click", async () => {
      const ids = [...poolGrid.querySelectorAll("input[data-scenario-id]:checked")].map(
        (input) => input.dataset.scenarioId
      );
      if (!ids.length) {
        setAppStatus("Select at least one scenario to discard.", "error");
        return;
      }
      try {
        await call("discardScenariosFromPool", { gameId, scenarioIds: ids });
        setAppStatus(`Discarded ${ids.length}.`);
      } catch (error) {
        setAppStatus(friendlyError(error), "error");
      }
    });
    const drawGroup = document.createElement("div");
    drawGroup.className = "play-draw-group";
    drawGroup.append(
      Object.assign(document.createElement("span"), {
        className: "play-draw-label",
        textContent: "Draw to pool:",
      })
    );
    for (const count of [1, 2, 3]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = `+${count}`;
      btn.disabled = deck.length === 0;
      btn.addEventListener("click", async () => {
        try {
          await call("drawScenariosToPool", { gameId, count });
          setAppStatus(`Drew ${count}.`);
        } catch (error) {
          setAppStatus(friendlyError(error), "error");
        }
      });
      drawGroup.append(btn);
    }
    actions.append(discardBtn, drawGroup);
    poolPanel.append(actions);
    if (!deck.length) {
      poolPanel.append(
        Object.assign(document.createElement("p"), {
          className: "play-deck-empty",
          textContent: "Scenario deck is empty.",
        })
      );
    }
  }

  // Choose scenario + host advance
  const controls = document.createElement("div");
  controls.className = "exploration-host-row";
  if (!locked && member?.role === "host") {
    const openChoose = document.createElement("button");
    openChoose.type = "button";
    openChoose.className = "secondary";
    openChoose.textContent = "Open scenario choice";
    openChoose.addEventListener("click", async () => {
      try {
        await call("hostAdvanceExploration", { gameId, to: "chooseScenario" });
        setAppStatus("Defender can choose a scenario.");
      } catch (error) {
        setAppStatus(friendlyError(error), "error");
      }
    });
    controls.append(openChoose);
  }
  if (
    !locked &&
    game.exploration?.stage === "chooseScenario" &&
    user?.uid === game.defenderUid &&
    pool.length
  ) {
    const form = document.createElement("form");
    form.className = "row";
    const select = document.createElement("select");
    select.name = "scenarioId";
    for (const id of pool) {
      const scenario = findScenarioById(id);
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = scenario?.name || id;
      select.append(opt);
    }
    const btn = document.createElement("button");
    btn.type = "submit";
    btn.textContent = "Choose this scenario";
    form.append(select, btn);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await call("chooseScenario", { gameId, scenarioId: select.value });
        setAppStatus("Scenario chosen.");
      } catch (error) {
        setAppStatus(friendlyError(error), "error");
      }
    });
    controls.append(form);
  }
  if (locked && member?.role === "host") {
    for (const to of ["reactionDefender", "recruitment"]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = to === "recruitment" ? "Begin recruitment" : "Start reactions";
      btn.addEventListener("click", async () => {
        try {
          await call("hostAdvanceExploration", { gameId, to });
          setAppStatus(`Advanced to ${to}.`);
        } catch (error) {
          setAppStatus(friendlyError(error), "error");
        }
      });
      controls.append(btn);
    }
  }
  if (controls.childNodes.length) poolPanel.append(controls);

  const diceToggle = document.createElement("button");
  diceToggle.type = "button";
  diceToggle.className = "secondary";
  diceToggle.textContent = diceTrayOpen ? "Hide dice tray" : "Show dice tray";
  diceToggle.addEventListener("click", () => {
    diceTrayOpen = !diceTrayOpen;
    renderDiceTray(latestEvents);
    diceToggle.textContent = diceTrayOpen ? "Hide dice tray" : "Show dice tray";
  });
  poolPanel.append(diceToggle);

  top.append(poolPanel);

  // Skills table as main view
  const skillsPanel = document.createElement("section");
  skillsPanel.className = "exploration-panel exploration-panel--skills";
  skillsPanel.append(
    Object.assign(document.createElement("h3"), { textContent: "Exploration skill actions" })
  );
  skillsPanel.append(
    Object.assign(document.createElement("p"), {
      className: "exploration-status",
      textContent:
        "Use the shared dice tray while resolving skill checks. Discard/draw from the pool above anytime before a scenario is chosen.",
    })
  );
  const tableHost = document.createElement("div");
  skillsPanel.append(tableHost);
  const skillActions = window.WarpathData?.skillActions;
  if (window.WarpathRender?.renderSkillActionsTable && skillActions) {
    window.WarpathRender.renderSkillActionsTable(tableHost, skillActions);
  } else {
    tableHost.append(
      Object.assign(document.createElement("p"), {
        className: "meta",
        textContent: "Skill actions table failed to load.",
      })
    );
  }

  const notesSlot = document.createElement("div");
  notesSlot.id = "notes-sheet-slot";
  notesSlot.className = "exploration-panel exploration-notes-slot";
  layout.append(top, skillsPanel, notesSlot);
  return layout;
}

function openCurrentScenarioRules() {
  const scenarioId = latest?.selectedScenarioId || latest?.map?.id || null;
  const scenario = scenarioId ? findScenarioById(scenarioId) : null;
  const modal = document.querySelector("#scenario-rules-modal");
  if (!modal) return;
  if (!scenario) {
    setAppStatus(
      scenarioId
        ? `Scenario rules for “${scenarioId}” are not in the local library.`
        : "No scenario selected yet.",
      "error"
    );
    return;
  }
  const api = window.WarpathScenarioDetail;
  if (!api?.openScenarioDetailModal) {
    setAppStatus("Scenario rules viewer failed to load.", "error");
    return;
  }
  api.openScenarioDetailModal(
    scenario,
    {
      modal,
      title: document.querySelector("#scenario-rules-title"),
      type: document.querySelector("#scenario-rules-type"),
      location: document.querySelector("#scenario-rules-location"),
      body: document.querySelector("#scenario-rules-body"),
    },
    {
      updateHash: false,
      showMapDownload: false,
      showGalleryLink: false,
      showPlayLink: false,
    }
  );
}

function syncRodeoSheetClass() {
  document.body.classList.toggle(
    "rodeo-sheet-open",
    Boolean(diceTrayOpen || activationOpen || notesOpen || chatOpen)
  );
}

function setToolMode(mode) {
  if (mode === "dice") {
    diceTrayOpen = !diceTrayOpen;
    if (diceTrayOpen) {
      activationOpen = false;
      notesOpen = false;
      chatOpen = false;
    }
    toolMode = "select";
  } else if (mode === "activations") {
    activationOpen = !activationOpen;
    if (activationOpen) {
      diceTrayOpen = false;
      notesOpen = false;
      chatOpen = false;
    }
    toolMode = "select";
  } else if (mode === "notes") {
    notesOpen = !notesOpen;
    if (notesOpen) {
      diceTrayOpen = false;
      activationOpen = false;
      chatOpen = false;
    }
    toolMode = "select";
  } else if (mode === "chat") {
    chatOpen = !chatOpen;
    if (chatOpen) {
      diceTrayOpen = false;
      activationOpen = false;
      notesOpen = false;
    }
    toolMode = "select";
  } else if (mode === "rules") {
    openCurrentScenarioRules();
    toolMode = "select";
  } else {
    toolMode = mode;
  }
  battlefield?.setInteractionMode(toolMode);
  battlefield?.setAoeOptions({
    kind: toolAoeKind,
    sizeFt: toolAoeSizeFt,
    widthFt: toolAoeWidthFt,
  });
  syncRodeoSheetClass();
  renderToolRail();
  renderToolFlyout();
  if (diceTray) diceTray.hidden = !diceTrayOpen;
  if (chatPanel) chatPanel.hidden = !chatOpen;
  syncChatFab();
  if (chatOpen) {
    renderChat(latestEvents);
    chatText?.focus();
  }
  syncNotesSheet(latest);
  if (latest && user) {
    renderDiceTray(latestEvents);
    renderActivationDock(latest, latest.members?.[user.uid] || null, { force: true });
  } else if (activationDock) {
    activationDock.hidden = !activationOpen;
  }
}

function renderToolRail() {
  if (!toolRail) return;
  toolRail.replaceChildren();
  const modes = [
    ["select", "Select"],
    ["measure", "Measure"],
    ["aoe", "AOE"],
    ["pointer", "Pointer"],
    ["token", "Token"],
    ["activations", "Activations"],
    ["chat", "Chat"],
    ["rules", "Scenario rules"],
    ["notes", "Notes"],
    ["dice", "Dice"],
  ];
  for (const [id, label] of modes) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tool-rail__btn";
    btn.dataset.mode = id;
    const active =
      id === "dice"
        ? diceTrayOpen
        : id === "activations"
          ? activationOpen
          : id === "notes"
            ? notesOpen
            : id === "chat"
              ? chatOpen
              : toolMode === id;
    if (active) btn.classList.add("is-active");
    btn.dataset.tooltip = label;
    btn.setAttribute("aria-label", label);
    btn.innerHTML = TOOL_ICONS[id];
    if (id === "chat") {
      const badge = document.createElement("span");
      badge.className = "tool-rail__badge";
      const unread = chatUnreadCount();
      badge.textContent = unread > 99 ? "99+" : String(unread);
      badge.hidden = unread === 0;
      btn.append(badge);
    }
    btn.addEventListener("click", () => setToolMode(id));
    toolRail.append(btn);
  }
  const divider = document.createElement("div");
  divider.className = "tool-rail__divider";
  toolRail.append(divider);

  const snapBtn = document.createElement("button");
  snapBtn.type = "button";
  snapBtn.className = `tool-rail__btn${toolSnap ? " is-on" : ""}`;
  snapBtn.dataset.tooltip = toolSnap ? "Snap on" : "Snap off";
  snapBtn.setAttribute("aria-label", "Toggle snap");
  snapBtn.innerHTML = TOOL_ICONS.snap;
  snapBtn.addEventListener("click", () => {
    toolSnap = !toolSnap;
    battlefield?.setSnap(toolSnap);
    renderToolRail();
  });
  toolRail.append(snapBtn);

  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "tool-rail__btn";
  undoBtn.dataset.tooltip = undoStack.length ? `Undo move (${undoStack.length})` : "Undo move";
  undoBtn.setAttribute("aria-label", "Undo last move");
  undoBtn.disabled = undoStack.length === 0;
  undoBtn.innerHTML = TOOL_ICONS.undo;
  undoBtn.addEventListener("click", () => {
    undoLastMove();
  });
  toolRail.append(undoBtn);

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "tool-rail__btn";
  clearBtn.dataset.tooltip = "Clear AOEs";
  clearBtn.setAttribute("aria-label", "Clear AOEs");
  clearBtn.innerHTML = TOOL_ICONS.clearAoe;
  clearBtn.addEventListener("click", () => send("clearAoes", {}));
  toolRail.append(clearBtn);

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "tool-rail__btn";
  resetBtn.dataset.tooltip = "Reset view";
  resetBtn.setAttribute("aria-label", "Reset view");
  resetBtn.innerHTML = TOOL_ICONS.reset;
  resetBtn.addEventListener("click", () => battlefield?.resetView());
  toolRail.append(resetBtn);
}

function renderToolFlyout() {
  if (!toolFlyout) return;
  if (toolMode !== "measure" && toolMode !== "aoe") {
    toolFlyout.hidden = true;
    toolFlyout.replaceChildren();
    return;
  }
  toolFlyout.hidden = false;
  toolFlyout.replaceChildren();
  const title = document.createElement("h4");
  title.textContent = toolMode === "measure" ? "Measure" : "AOE";
  const stack = document.createElement("div");
  stack.className = "stack";
  if (toolMode === "measure") {
    const ruler = document.createElement("select");
    ruler.innerHTML =
      '<option value="center">Center to center</option><option value="base">Base to base</option>';
    ruler.value = toolRulerMode;
    ruler.addEventListener("change", () => {
      toolRulerMode = ruler.value;
      battlefield?.setRulerMode(toolRulerMode);
    });
    stack.append(ruler);
    stack.append(
      Object.assign(document.createElement("p"), {
        className: "meta",
        textContent: "Drag on the map to measure.",
      })
    );
  } else {
    const kind = document.createElement("select");
    kind.innerHTML =
      '<option value="burst">Burst</option><option value="cone">Cone</option><option value="line">Line</option>';
    kind.value = toolAoeKind;
    const size = document.createElement("select");
    for (let ft = 5; ft <= 120; ft += 5) {
      const opt = document.createElement("option");
      opt.value = String(ft);
      opt.textContent = `${ft} ft`;
      size.append(opt);
    }
    size.value = String(toolAoeSizeFt);
    const width = document.createElement("select");
    width.innerHTML = '<option value="5">Line 5 ft</option><option value="10">Line 10 ft</option>';
    width.value = String(toolAoeWidthFt);
    width.hidden = toolAoeKind !== "line";
    const apply = () => {
      toolAoeKind = kind.value;
      toolAoeSizeFt = Number(size.value);
      toolAoeWidthFt = Number(width.value);
      width.hidden = toolAoeKind !== "line";
      battlefield?.setAoeOptions({
        kind: toolAoeKind,
        sizeFt: toolAoeSizeFt,
        widthFt: toolAoeWidthFt,
      });
    };
    kind.addEventListener("change", apply);
    size.addEventListener("change", apply);
    width.addEventListener("change", apply);
    stack.append(kind, size, width);
    stack.append(
      Object.assign(document.createElement("p"), {
        className: "meta",
        textContent:
          toolAoeKind === "burst" ? "Click-drag to place." : "Drag from origin along the facing.",
      })
    );
  }
  toolFlyout.append(title, stack);
}

function renderActivationDock(game, member, { force = false } = {}) {
  if (!activationDock) return;
  if (!isMapPhase(game?.phase) || !member || !activationOpen) {
    activationDock.hidden = true;
    if (!activationOpen) activationSignature = "";
    return;
  }
  const entries = Object.entries(game.markers || {}).sort((a, b) => {
    const seat = String(a[1].seat).localeCompare(String(b[1].seat));
    if (seat) return seat;
    return String(a[1].label || a[0]).localeCompare(String(b[1].label || b[0]));
  });
  const nextSig = entries
    .map(([id, m]) => `${id}:${m.activated ? 1 : 0}:${m.label || ""}`)
    .join("|");
  if (!force && nextSig === activationSignature && !activationDock.hidden) return;
  activationSignature = nextSig;
  activationDock.hidden = false;
  activationDock.replaceChildren();

  const readyCount = entries.filter(([, marker]) => !marker.activated).length;
  const doneCount = entries.length - readyCount;
  const head = document.createElement("div");
  head.className = "activation-dock__head hud-drag-handle";
  head.title = "Drag to move · double-click to reset";
  head.append(
    Object.assign(document.createElement("h3"), { textContent: "Activations" }),
    Object.assign(document.createElement("p"), {
      className: "activation-dock__summary",
      textContent: entries.length
        ? `${readyCount} ready · ${doneCount} done`
        : "No units on the table",
    })
  );
  activationDock.append(head);

  const body = document.createElement("div");
  body.className = "activation-dock__body";

  const bySeat = new Map();
  for (const [id, marker] of entries) {
    const seat = String(marker.seat ?? "?");
    if (!bySeat.has(seat)) bySeat.set(seat, []);
    bySeat.get(seat).push([id, marker]);
  }
  // Own seat first, then the rest — clearer for the player looking at the list.
  const seatOrder = [...bySeat.keys()].sort((a, b) => {
    const mine = String(member.seat ?? "");
    if (a === mine && b !== mine) return -1;
    if (b === mine && a !== mine) return 1;
    return a.localeCompare(b);
  });

  for (const seat of seatOrder) {
    const list = bySeat.get(seat);
    const remaining = list.filter(([, marker]) => !marker.activated).length;
    const block = document.createElement("section");
    block.className = "activation-seat-block";
    const seatLabel = document.createElement("p");
    seatLabel.className = "activation-seat";
    const title = document.createElement("strong");
    title.textContent = seat === String(member.seat) ? "Your warband" : "Enemy warband";
    const count = document.createElement("span");
    count.textContent = `${remaining} left`;
    seatLabel.append(title, count);
    block.append(seatLabel);

    const ul = document.createElement("ul");
    ul.className = "activation-list";
    // Ready units first, then activated — checklist order that matches play.
    const ordered = list.slice().sort((a, b) => {
      const aDone = a[1].activated ? 1 : 0;
      const bDone = b[1].activated ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return String(a[1].label || a[0]).localeCompare(String(b[1].label || b[0]));
    });
    for (const [markerId, marker] of ordered) {
      const li = document.createElement("li");
      if (marker.activated) li.classList.add("is-done");
      if (selectedMarkerId === markerId) li.classList.add("is-selected");
      const canToggle = Boolean(member);
      const nameBtn = document.createElement("button");
      nameBtn.type = "button";
      nameBtn.className = "activation-name";
      nameBtn.textContent = marker.label || markerId;
      nameBtn.title = "Select on map";
      nameBtn.addEventListener("click", () => {
        selectedMarkerId = markerId;
        dockSignature = "";
        selectedSeat = marker.seat;
        battlefield?.setSelectedMarkerId(markerId);
        renderUnitDock(game, member, { force: true });
        renderActivationDock(game, member, { force: true });
      });
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = `activation-toggle${marker.activated ? " is-done" : ""}`;
      toggle.textContent = marker.activated ? "Done" : "Ready";
      toggle.title = marker.activated ? "Mark ready again" : "Mark activated";
      toggle.disabled = !canToggle;
      toggle.addEventListener("click", (event) => {
        event.stopPropagation();
        send("setActivated", {
          markerId,
          seat: marker.seat || member.seat,
          activated: !marker.activated,
        });
      });
      li.append(nameBtn, toggle);
      ul.append(li);
    }
    block.append(ul);
    body.append(block);
  }
  activationDock.append(body);
}

function renderDiceTray(events) {
  if (!diceTray) return;
  diceTray.hidden = !diceTrayOpen;
  if (!diceTrayOpen) {
    syncRodeoSheetClass();
    return;
  }
  syncRodeoSheetClass();
  diceTray.replaceChildren();

  const head = document.createElement("header");
  head.className = "dice-tray__head hud-drag-handle";
  head.title = "Drag to move · double-click to reset";
  const heading = document.createElement("h3");
  heading.textContent = "Dice";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "secondary dice-tray__close";
  close.textContent = "Hide";
  close.addEventListener("click", () => {
    diceTrayOpen = false;
    renderDiceTray(events);
    renderToolRail();
  });
  head.append(heading, close);
  diceTray.append(head);

  const quick = document.createElement("div");
  quick.className = "dice-tray__quick";
  for (const formula of ["1d20", "1d4", "1d6", "1d8", "1d10", "1d12", "2d20"]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "secondary";
    btn.textContent = formula;
    btn.addEventListener("click", () => send("rollDice", { formula }));
    quick.append(btn);
  }
  diceTray.append(quick);

  const form = document.createElement("form");
  form.className = "dice-tray__custom row";
  form.append(
    field("Custom", "formula", "1d20", {
      type: "text",
      required: "true",
      inputmode: "text",
      autocomplete: "off",
      autocapitalize: "off",
      spellcheck: "false",
      pattern:
        "\\s*\\d{1,2}\\s*[dD]\\s*\\d{1,3}\\s*([+-]\\s*\\d{1,2}\\s*[dD]\\s*\\d{1,3}\\s*)*([+-]\\s*\\d{1,4})?\\s*",
      title: "Examples: 1d20+5, 2d6+1d4+8, 1d8-1",
    })
  );
  const roll = document.createElement("button");
  roll.type = "submit";
  roll.textContent = "Roll";
  form.append(roll);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    await send("rollDice", { formula: form.formula.value });
  });
  diceTray.append(form);

  const rolls = (events || [])
    .filter((event) => event.type === "rollDice")
    .slice(-8)
    .reverse();
  const list = document.createElement("ul");
  list.className = "dice-tray__rolls";
  if (!rolls.length) {
    list.append(
      Object.assign(document.createElement("li"), { textContent: "No rolls yet." })
    );
  } else {
    for (const event of rolls) {
      const p = event.payload || {};
      const li = document.createElement("li");
      const mod = p.modifier
        ? p.modifier > 0
          ? `+${p.modifier}`
          : String(p.modifier)
        : "";
      li.textContent = `${p.displayName || "Player"} · ${p.formula}: [${(p.rolls || []).join(", ")}]${mod} = ${p.total}`;
      list.append(li);
    }
  }
  diceTray.append(list);
}

function chatEventVisible(event) {
  const payload = event.payload || {};
  if (!payload.whisperToUid) return true;
  return event.actorUid === user?.uid || payload.whisperToUid === user?.uid;
}

function chatFeedEvents(events) {
  return (events || []).filter(
    (event) =>
      (event.type === "chatMessage" || event.type === "rollDice") && chatEventVisible(event)
  );
}

function chatUnreadCount(events = latestEvents) {
  if (chatOpen) return 0;
  return chatFeedEvents(events).filter(
    (event) => (event.revision || 0) > lastReadChatRevision && event.actorUid !== user?.uid
  ).length;
}

function syncChatFab() {
  if (chatFabBadge) {
    const unread = chatUnreadCount();
    chatFabBadge.hidden = unread === 0;
    chatFabBadge.textContent = unread > 99 ? "99+" : String(unread);
  }
  const railBadge = toolRail?.querySelector('[data-mode="chat"] .tool-rail__badge');
  if (railBadge) {
    const unread = chatUnreadCount();
    railBadge.hidden = unread === 0;
    railBadge.textContent = unread > 99 ? "99+" : String(unread);
  }
  if (chatFab) {
    chatFab.hidden = chatOpen || !latest || isMapPhase(latest?.phase);
  }
}

function syncWhisperOptions() {
  if (!chatWhisper || !latest?.members) return;
  const entries = Object.entries(latest.members).filter(([uid]) => uid !== user?.uid);
  const signature = entries.map(([uid, member]) => `${uid}:${member.displayName || ""}`).join("|");
  if (signature === whisperOptionsSignature) return;
  whisperOptionsSignature = signature;
  const current = chatWhisper.value;
  chatWhisper.replaceChildren(new Option("Everyone", ""));
  for (const [uid, member] of entries) {
    chatWhisper.append(new Option(member.displayName || uid, uid));
  }
  if (current && entries.some(([uid]) => uid === current)) chatWhisper.value = current;
}

function renderChat(events) {
  syncWhisperOptions();
  const list = chatFeedEvents(events);
  const maxRevision = list.reduce((max, event) => Math.max(max, event.revision || 0), 0);
  if (!chatPrimed) {
    chatPrimed = true;
    lastReadChatRevision = maxRevision;
  }
  if (chatOpen) lastReadChatRevision = Math.max(lastReadChatRevision, maxRevision);

  if (chatFeed) {
    chatFeed.replaceChildren();
    const shown = list.slice(-100);
    if (!shown.length) {
      chatFeed.append(
        Object.assign(document.createElement("p"), {
          className: "chat-empty",
          textContent: "No messages yet. Say hello.",
        })
      );
    }
    for (const event of shown) {
      const payload = event.payload || {};
      const line = document.createElement("div");
      if (event.type === "rollDice") {
        line.className = "chat-line chat-line--roll";
        const mod = payload.modifier
          ? payload.modifier > 0
            ? `+${payload.modifier}`
            : String(payload.modifier)
          : "";
        line.textContent = `🎲 ${payload.displayName || "Player"} rolled ${payload.formula}: [${(payload.rolls || []).join(", ")}]${mod} = ${payload.total}`;
      } else {
        line.className =
          "chat-line" +
          (event.actorUid === user?.uid ? " chat-line--own" : "") +
          (payload.whisperToUid ? " chat-line--whisper" : "");
        const who = document.createElement("span");
        who.className = "chat-line__who";
        who.textContent = payload.displayName || "Player";
        line.append(who);
        if (payload.whisperToUid) {
          const meta = document.createElement("span");
          meta.className = "chat-line__meta";
          meta.textContent = ` → ${payload.whisperToName || "player"} (whisper)`;
          line.append(meta);
        }
        line.append(document.createTextNode(`: ${payload.text || ""}`));
      }
      chatFeed.append(line);
    }
    chatFeed.scrollTop = chatFeed.scrollHeight;
  }
  syncChatFab();
}

function consumeNewPings(events) {
  const list = events || [];
  if (!list.length) return;
  if (lastSeenPingRevision === 0) {
    lastSeenPingRevision = Math.max(0, ...list.map((event) => event.revision || 0));
    return;
  }
  for (const event of list) {
    if (event.type !== "pingAt") continue;
    if ((event.revision || 0) <= lastSeenPingRevision) continue;
    lastSeenPingRevision = event.revision;
    if (event.actorUid === user?.uid) continue;
    const payload = event.payload || {};
    if (payload.xFt == null || payload.yFt == null) continue;
    battlefield?.playPing(payload.xFt, payload.yFt);
  }
}

function openTokenPlaceForm({ xFt, yFt }) {
  pendingTokenPlace = { xFt, yFt };
  let existing = document.querySelector("#token-place-form");
  if (existing) existing.remove();
  const form = document.createElement("form");
  form.id = "token-place-form";
  form.className = "token-place-form stack";
  form.append(
    Object.assign(document.createElement("h3"), { textContent: "Place token" }),
    field("Name", "label", "Token", { type: "text", required: "true", maxlength: "32" }),
    sizeField("size", "Medium"),
    field("Image URL", "imageUrl", "", { type: "url", placeholder: "https://…" }),
    field("Statblock URL", "statblockUrl", "", { type: "url", placeholder: "https://…" })
  );
  const hidden = document.createElement("label");
  hidden.className = "check";
  const hiddenInput = document.createElement("input");
  hiddenInput.type = "checkbox";
  hiddenInput.name = "hidden";
  hidden.append(hiddenInput, document.createTextNode(" Start hidden"));
  form.append(hidden);
  const row = document.createElement("div");
  row.className = "row";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "secondary";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => form.remove());
  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "Place";
  row.append(cancel, save);
  form.append(row);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    await send("createTableToken", {
      label: String(data.get("label") || "Token"),
      size: String(data.get("size") || "Medium"),
      imageUrl: String(data.get("imageUrl") || "").trim() || null,
      statblockUrl: String(data.get("statblockUrl") || "").trim() || null,
      hidden: Boolean(data.get("hidden")),
      xFt,
      yFt,
    });
    form.remove();
    setToolMode("select");
  });
  rodeoShell.append(form);
}

function renderRodeoHud(game, member) {
  if (rodeoMeta) {
    const map = game.map;
    const calib = isCalibrated(map)
      ? `${map.widthFt}×${map.heightFt} ft`
      : "calibrate map";
    rodeoMeta.textContent = `${map?.name || "Scenario"} · ${game.phase} · L${game.level ?? "?"} · round ${game.round ?? 0} · ${calib}`;
  }

  renderRodeoNav(game, member);
  renderRodeoMapPanel(game, member);
  renderToolRail();
  renderToolFlyout();
  renderActivationDock(game, member);
  renderDiceTray(latestEvents);
  syncNotesSheet(game);

  syncMovePad(game, member);

  if (rodeoTools) {
    rodeoTools.replaceChildren();
    const keysHint = document.createElement("span");
    keysHint.className = "meta";
    keysHint.textContent = "WASD pan · arrows nudge · tools on the left";
    rodeoTools.append(keysHint);

    if (member?.role === "host") {
      const roundForm = document.createElement("form");
      roundForm.className = "row";
      roundForm.append(
        field("Round", "round", game.round ?? 0, {
          type: "number",
          min: "0",
          max: "999",
          step: "1",
          required: "true",
        })
      );
      const roundButton = document.createElement("button");
      roundButton.type = "submit";
      roundButton.className = "secondary";
      roundButton.textContent = "Set";
      roundForm.append(roundButton);
      roundForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        await send("setRound", { round: Number(roundForm.round.value) });
      });
      rodeoTools.append(roundForm);
    }
  }

  renderUnitDock(game, member);
}

function mapHudSignature(game, member, showRodeo) {
  return [
    showRodeo ? "rodeo" : "phase",
    game.phase,
    game.map?.id || "",
    game.map?.widthFt ?? "",
    game.map?.heightFt ?? "",
    game.round ?? 0,
    game.deployment?.activeUid || "",
    JSON.stringify(game.deployment?.ready || {}),
    (game.overlays?.aoes || []).length,
    member?.role || "",
    member?.seat || "",
  ].join("|");
}

function phaseShellSig(game, member) {
  return [
    game.phase,
    game.revision ?? 0,
    game.level ?? "",
    member?.armyId || "",
    member?.ready ? "1" : "0",
    member?.role || "",
    game.inviteCode || "",
    game.selectedScenarioId || "",
    JSON.stringify(game.recovery?.outcomes || null),
    game.recovery?.committed ? "1" : "0",
    privateRecruitment?.ready ? "1" : "0",
    (privateRecruitment?.recruits || []).length,
    privateRecruitment?.xpUsed ?? "",
    rosterArmyId || "",
    rosterUnits.length,
    rosterLoading ? "1" : "0",
  ].join("|");
}

function renderControls(game, member, { forceHud = false } = {}) {
  if (isMapPhase(game.phase)) {
    phaseShellSignature = "";
    const showRodeo = true;
    const nextHud = mapHudSignature(game, member, showRodeo);
    if (forceHud || nextHud !== hudSignature) {
      hudSignature = nextHud;
      renderRodeoHud(game, member);
    } else {
      renderUnitDock(game, member);
    }
  } else {
    hudSignature = "";
    const next = phaseShellSig(game, member);
    if (forceHud || next !== phaseShellSignature) {
      phaseShellSignature = next;
      renderPhaseShell(game, member);
    }
  }
}

function renderSummary(game, fromCache) {
  if (!summary) return;
  const level = game.level == null ? "unset" : String(game.level);
  const scenario = game.selectedScenarioId || game.map?.name || "not chosen yet";
  summary.replaceChildren();
  const line = document.createElement("p");
  const pool =
    game.phase === "exploration" ? ` · pool ${(game.scenarioPool || []).length}` : "";
  line.textContent = `phase ${game.phase} · level ${level} · scenario ${scenario} · revision ${game.revision}${pool}. ${fromCache ? "Offline — waiting for the server." : "Connected."} Map opens at deployment.`;
  summary.append(line);
}

function syncShellMode(game) {
  const showRodeo = isMapPhase(game?.phase) && Boolean(game?.map?.mapImage);
  document.body.classList.toggle("rodeo-active", showRodeo);
  if (!showRodeo) {
    document.body.classList.remove("rodeo-sheet-open");
    document.body.classList.remove("rodeo-unit-open");
    if (movePad) movePad.hidden = true;
  }
  if (phaseShell) phaseShell.hidden = showRodeo;
  if (rodeoShell) rodeoShell.hidden = !showRodeo;
  if (!showRodeo && battlefield) {
    battlefield.destroy();
    battlefield = null;
  }
  syncChatFab();
  return showRodeo;
}

function renderEvents(events) {
  eventsEl.replaceChildren();
  events
    .slice()
    .reverse()
    .slice(0, 40)
    .forEach((event) => {
      const item = document.createElement("li");
      item.textContent = eventLine(event);
      eventsEl.append(item);
    });
}

async function ensureRosterUnits(member) {
  const armyIdValue = member?.armyId || null;
  if (!armyIdValue) {
    rosterUnits = [];
    rosterArmyId = null;
    return;
  }
  if (rosterArmyId === armyIdValue) return;
  const requested = armyIdValue;
  rosterLoading = true;
  try {
    const snapshot = await getDocs(
      query(
        collection(db, "units"),
        where("ownerUid", "==", user.uid),
        where("armyId", "==", requested)
      )
    );
    if ((member?.armyId || null) !== requested) return;
    rosterArmyId = requested;
    rosterUnits = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((unit) => unit.status === "active");
  } catch {
    if ((member?.armyId || null) === requested) {
      rosterArmyId = requested;
      rosterUnits = [];
    }
  } finally {
    rosterLoading = false;
  }
}

async function leaveCurrentGame({ redirect = true } = {}) {
  try {
    await call("leaveGame", { gameId });
  } catch (error) {
    setAppStatus(friendlyError(error), "error");
    throw error;
  }
  if (redirect) location.href = "/account/";
}

async function paint(game, events, fromCache, member) {
  const seq = ++paintSeq;
  latest = game;
  // Closed games shouldn't keep a live table session open.
  if (game.phase === "completed" || game.status === "closed") {
    syncShellMode(game);
    hudSignature = "";
    if (summary) {
      summary.replaceChildren(
        Object.assign(document.createElement("p"), {
          textContent: "This game is finished.",
        })
      );
    }
    if (phasePanel) {
      phasePanel.replaceChildren();
      const done = document.createElement("div");
      done.className = "stack";
      done.append(
        Object.assign(document.createElement("h2"), { textContent: "Game over" }),
        Object.assign(document.createElement("p"), {
          className: "meta",
          textContent: "Recovery is committed. You can leave this room from your account list.",
        })
      );
      const leave = document.createElement("button");
      leave.type = "button";
      leave.textContent = "Back to account";
      leave.addEventListener("click", () => {
        leaveCurrentGame().catch(() => {
          location.href = "/account/";
        });
      });
      done.append(leave);
      phasePanel.append(done);
    }
    if (eventsEl) renderEvents(events);
    renderChat(events);
    return;
  }
  await ensureRosterUnits(member);
  if (seq !== paintSeq) return;
  const showRodeo = syncShellMode(game);
  if (!showRodeo) {
    hudSignature = "";
    renderSummary(game, fromCache);
    renderEvents(events);
    renderChat(events);
    renderControls(game, member);
    if (game.phase === "exploration") {
      if (!explorationDicePrimed) {
        explorationDicePrimed = true;
        diceTrayOpen = true;
      }
      renderDiceTray(events);
    } else {
      explorationDicePrimed = false;
      if (diceTrayOpen) renderDiceTray(events);
      else if (diceTray) diceTray.hidden = true;
    }
    syncNotesSheet(game);
    return;
  }

  // Map HUD only rebuilds on phase/calib/deployment/round changes — not every move.
  renderControls(game, member);
  renderActivationDock(game, member);
  syncNotesSheet(game);

  if (!battlefield && !battlefieldCreating) {
    battlefieldCreating = true;
    try {
      // Another paint may have created/destroyed while we awaited roster.
      if (seq !== paintSeq) return;
      if (!battlefield) {
        battlefield = createBattlefield(document.querySelector("#battlefield"), {
          snap: toolSnap,
          rulerMode: toolRulerMode,
          interactionMode: toolMode,
          aoeKind: toolAoeKind,
          aoeSizeFt: toolAoeSizeFt,
          aoeWidthFt: toolAoeWidthFt,
          onCommitMove: async ({ xFt, yFt, markerId, undoFrom = null }) => {
            const key = markerId || latest?.members?.[user?.uid]?.seat;
            const own = key != null ? latest?.markers?.[key] : null;
            if (own || undoFrom) {
              pushUndoMove({
                xFt: undoFrom?.xFt ?? own.xFt,
                yFt: undoFrom?.yFt ?? own.yFt,
                markerId: key,
              });
            }
            if (
              latest?.phase === "deployment" &&
              own &&
              own.deployed === false &&
              !isOnDeploymentTray(own.seat, xFt, latest.map)
            ) {
              try {
                await call("deployUnit", { gameId, unitId: key, xFt, yFt });
                setAppStatus(`Deployed ${own.label || key}.`);
              } catch (error) {
                setAppStatus(friendlyError(error), "error");
                if (latest && user) {
                  await battlefield?.setGame(latest, latest.members?.[user.uid], user.uid);
                }
              }
              return;
            }
            await send("moveOwnMarker", { xFt, yFt, markerId: key });
          },
          onHostCorrect: async ({ seat, markerId, xFt, yFt }) => {
            await send("hostCorrectMarker", { seat, markerId, xFt, yFt });
          },
          onSelectSeat: (markerId) => {
            if (markerId !== selectedMarkerId) unitDockExpanded = false;
            selectedMarkerId = markerId || null;
            dockSignature = "";
            if (markerId && latest?.markers?.[markerId]?.seat != null) {
              selectedSeat = latest.markers[markerId].seat;
            }
            if (latest && user) {
              renderUnitDock(latest, latest.members?.[user.uid] || null, { force: true });
            }
          },
          onPing: async ({ xFt, yFt }) => {
            await send("pingAt", { xFt, yFt });
          },
          onPlaceAoe: async (payload) => {
            await send("placeAoe", payload);
          },
          onPlaceToken: ({ xFt, yFt }) => {
            openTokenPlaceForm({ xFt, yFt });
          },
        });
        battlefield.setInteractionMode(toolMode);
        battlefield.setSnap(toolSnap);
        battlefield.setRulerMode(toolRulerMode);
      }
    } finally {
      battlefieldCreating = false;
    }
  }
  if (seq !== paintSeq) return;
  // Never feed map updates once we've left a map phase (stale paint race).
  if (!isMapPhase(latest?.phase)) {
    if (battlefield) {
      battlefield.destroy();
      battlefield = null;
    }
    return;
  }
  if (battlefield) await battlefield.setGame(game, member, user?.uid);
  if (seq !== paintSeq && battlefield) {
    battlefield.destroy();
    battlefield = null;
  }
}

if (/^[A-Za-z0-9]{10,40}$/.test(gameId)) {
  watchUser((nextUser) => {
    user = nextUser;
    if (!user) {
      location.href = `/account/?next=${encodeURIComponent(`/vtt/?game=${gameId}`)}`;
      return;
    }
    const gameRef = doc(db, "games", gameId);
    const eventsQuery = query(collection(db, "games", gameId, "events"), orderBy("revision"));
    let events = [];
    let game = null;
    let fromCache = false;
    let refreshQueued = false;
    const refresh = () => {
      if (!game || refreshQueued) return;
      refreshQueued = true;
      queueMicrotask(() => {
        refreshQueued = false;
        if (!game || !user) return;
        const member = game.members?.[user.uid] || null;
        paint(game, events, fromCache, member).catch((error) =>
          setStatus(status, friendlyError(error), "error")
        );
      });
    };
    if (privateUnsub) {
      privateUnsub();
      privateUnsub = null;
    }
    if (notesUnsub) {
      notesUnsub();
      notesUnsub = null;
    }
    if (gameUnsub) {
      gameUnsub();
      gameUnsub = null;
    }
    if (eventsUnsub) {
      eventsUnsub();
      eventsUnsub = null;
    }
    privateUnsub = onSnapshot(
      doc(db, "games", gameId, "privateRecruitment", user.uid),
      (snapshot) => {
        privateRecruitment = snapshot.exists() ? snapshot.data() : null;
        refresh();
      },
      () => {
        privateRecruitment = null;
      }
    );
    notesUnsub = onSnapshot(
      doc(db, "games", gameId, "privateNotes", user.uid),
      (snapshot) => {
        applyNotesFromServer(snapshot.exists() ? snapshot.data()?.text || "" : "");
        if (!notesDirty && !notesSaving) setNotesStatus(snapshot.exists() ? "Saved" : "");
      },
      (error) => {
        setNotesStatus(friendlyError(error));
      }
    );
    gameUnsub = onSnapshot(
      gameRef,
      (snapshot) => {
        fromCache = snapshot.metadata.fromCache;
        if (!snapshot.exists()) {
          summary.textContent = "This room is not available to your account.";
          return;
        }
        game = snapshot.data();
        refresh();
      },
      (error) => {
        summary.textContent = "This room is not available to your account.";
        setStatus(status, friendlyError(error), "error");
      }
    );
    eventsUnsub = onSnapshot(eventsQuery, (snapshot) => {
      events = snapshot.docs.map((item) => item.data());
      latestEvents = events;
      // Map phases hide the events list; re-painting on every move was thrashing combat UI.
      if (game && isMapPhase(game.phase)) {
        renderDiceTray(events);
        renderChat(events);
        consumeNewPings(events);
        return;
      }
      refresh();
    });
  });
}

enableHudDrag(diceTray, { id: "dice-tray" });
enableHudDrag(notesSheet, { id: "notes-sheet" });
enableHudDrag(activationDock, { id: "activation-dock" });
enableHudDrag(unitDock, { id: "unit-dock" });
enableHudDrag(chatPanel, { id: "chat-panel" });

chatCloseBtn?.addEventListener("click", () => setToolMode("chat"));
chatFab?.addEventListener("click", () => setToolMode("chat"));
chatForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = chatText?.value.trim() || "";
  if (!text) return;
  const whisperToUid = chatWhisper?.value || null;
  const sent = await send("chatMessage", { text, whisperToUid });
  if (sent && chatText) {
    chatText.value = "";
    chatText.focus();
  }
});
document.addEventListener("keydown", (event) => {
  if (event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
  if (!latest || !user) return;
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "z") {
    if (isMapPhase(latest.phase) && undoStack.length) {
      event.preventDefault();
      undoLastMove();
    }
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key.toLowerCase() !== "c") return;
  setToolMode("chat");
});

notesText?.addEventListener("input", () => {
  if (notesText.value.length > NOTES_MAX) {
    notesText.value = notesText.value.slice(0, NOTES_MAX);
  }
  scheduleNotesSave();
});
notesText?.addEventListener("blur", () => {
  if (!notesDirty) return;
  clearTimeout(notesSaveTimer);
  savePlayerNotes().catch((error) => setNotesStatus(friendlyError(error)));
});
movePad?.querySelectorAll("[data-key]").forEach((btn) => {
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    const key = btn.getAttribute("data-key");
    if (!key) return;
    battlefield?.nudge(key);
  });
});

document.addEventListener("click", (event) => {
  if (!rodeoNav?.classList.contains("is-open")) return;
  if (rodeoNav.contains(event.target)) return;
  rodeoNav.classList.remove("is-open");
  const menuBtn = rodeoNav.querySelector(".rodeo-nav__menu");
  menuBtn?.setAttribute("aria-expanded", "false");
});

notesCloseBtn?.addEventListener("click", () => {
  notesOpen = false;
  syncRodeoSheetClass();
  syncNotesSheet(latest);
  renderToolRail();
  if (latest && user) {
    renderUnitDock(latest, latest.members?.[user.uid] || null, { force: true });
  }
});

const scenarioRulesModal = document.querySelector("#scenario-rules-modal");
scenarioRulesModal?.querySelector("[data-close-scenario-modal]")?.addEventListener("click", () => {
  scenarioRulesModal.close();
});
scenarioRulesModal?.addEventListener("click", (event) => {
  if (event.target === scenarioRulesModal) scenarioRulesModal.close();
});
