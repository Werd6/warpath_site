import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { ref as storageRef, uploadBytes } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
import { auth, call, db, friendlyError, setStatus, storage, watchUser } from "./client.js";
import { TOKEN_ICONS } from "../data/token-icons.js?v=2";

const status = document.querySelector("#status");
const listView = document.querySelector("#list-view");
const detailView = document.querySelector("#detail-view");
const armyList = document.querySelector("#army-list");
const detail = document.querySelector("#detail");
const pageIntro = document.querySelector("#page-intro");
const pageTitle = document.querySelector("#page-title");
const params = new URLSearchParams(location.search);
const armyId = params.get("id") || "";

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

const CLASS_NAMES = {
  barbarian: "Barbarian",
  bard: "Bard",
  champion: "Champion",
  cleric: "Cleric",
  druid: "Druid",
  fighter: "Fighter",
  monk: "Monk",
  ranger: "Ranger",
  rogue: "Rogue",
  sorcerer: "Sorcerer",
  wizard: "Wizard",
  "alchemist-questionable": "Alchemist?",
};

let unitsUnsub = null;
let armyUnsub = null;
let listUnsubs = [];
let latestUnits = [];
let latestArmy = null;
let listArmies = [];
let listUnitsByArmy = new Map();
let listWarleaders = new Map();
let detailStale = false;

function themeLabel(id) {
  return THEME_NAMES[id] || id || "—";
}

function classLabel(id) {
  return CLASS_NAMES[id] || id || "—";
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === "className") node.className = value;
    else if (key === "textContent") node.textContent = value;
    else if (key === "hidden") node.hidden = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value);
  });
  for (const child of children) {
    if (child == null) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function field(labelText, name, value, attrs = {}) {
  const wrap = el("label", { textContent: `${labelText} ` });
  const { className: labelClass, ...inputAttrs } = attrs;
  if (labelClass) wrap.className = labelClass;
  const input = el("input", { name, ...inputAttrs });
  if (value != null && value !== "") input.value = value;
  wrap.append(input);
  return wrap;
}

const UNIT_SIZE_OPTIONS = [
  ["Tiny", "Tiny · 2.5 ft"],
  ["Small", "Small · 5 ft"],
  ["Medium", "Medium · 5 ft"],
  ["Large", "Large · 10 ft"],
  ["Huge", "Huge · 15 ft"],
  ["Gargantuan", "Gargantuan · 20 ft"],
];

function sizeSelect(name, selected = "Medium") {
  const wrap = el("label", { textContent: "Mini size " });
  const select = el("select", { name });
  for (const [value, text] of UNIT_SIZE_OPTIONS) {
    const opt = el("option", { value, textContent: text });
    if (value === (selected || "Medium")) opt.selected = true;
    select.append(opt);
  }
  wrap.append(select);
  return wrap;
}

function isPathbuilderFetchFailed(error) {
  const details = error?.details || error?.customData;
  if (details?.reason === "pathbuilder-fetch-failed") return true;
  const message = String(error?.message || "");
  return /Paste the Export JSON/i.test(message) || /Cloudflare/i.test(message);
}

function warleaderSheetHref(warleaderId) {
  return `/warleaders/?id=${encodeURIComponent(warleaderId)}`;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that PDF."));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

async function uploadWarleaderPdf(ownerUid, warleaderId, file) {
  if (!file || (file.type && file.type !== "application/pdf")) {
    throw new Error("Choose a PDF file.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("PDF must be 10MB or smaller.");
  }
  const path = `warleaderSheets/${ownerUid}/${warleaderId}.pdf`;
  try {
    await uploadBytes(storageRef(storage, path), file, { contentType: "application/pdf" });
    await call("attachWarleaderPdf", {
      warleaderId,
      sheetPdfPath: path,
      sheetPdfBytes: file.size,
    });
  } catch {
    // Fallback when client Storage isn’t enabled yet — Admin writes the object.
    const pdfBase64 = await readFileAsBase64(file);
    await call("attachWarleaderPdf", {
      warleaderId,
      sheetPdfPath: path,
      sheetPdfBytes: file.size,
      pdfBase64,
    });
  }
  return path;
}

function renderPdfAttach(army, warleaderId, { hasPdf = false } = {}) {
  const wrap = el("div", { className: "stack" });
  wrap.append(
    el("p", {
      className: "meta",
      textContent: hasPdf
        ? "Character PDF attached. You can replace it anytime."
        : "Optional character PDF backup (always available; required for PDF-only warleaders).",
    })
  );
  const form = el("form", { className: "row" });
  const input = el("input", { type: "file", accept: "application/pdf", name: "pdf" });
  const btn = el("button", {
    type: "submit",
    className: "secondary",
    textContent: hasPdf ? "Replace PDF" : "Upload PDF",
  });
  form.append(input, btn);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = input.files?.[0];
    if (!file) {
      notify("Choose a PDF first.", "error");
      return;
    }
    btn.disabled = true;
    notify("Uploading PDF…");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Sign in required.");
      await uploadWarleaderPdf(user.uid, warleaderId, file);
      notify("PDF attached.");
    } catch (error) {
      notify(friendlyError(error), "error");
    } finally {
      btn.disabled = false;
    }
  });
  wrap.append(form);
  return wrap;
}

let toastTimer = null;
function notify(message, kind = "") {
  setStatus(status, message, kind);
  window.clearTimeout(toastTimer);
  if (message && kind !== "error" && !/…$/.test(message)) {
    toastTimer = window.setTimeout(() => notify(""), 3500);
  }
}

function unitInitials(name) {
  const parts = String(name || "?").trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

function isTokenIcon(url) {
  return typeof url === "string" && url.includes("/assets/tokens/");
}

function statusLabel(value) {
  const map = { draft: "Draft", ready: "Ready", archived: "Archived", locked: "In a game" };
  return map[value] || (value ? value[0].toUpperCase() + value.slice(1) : "Draft");
}

function chip(text, variant = "") {
  return el("span", { className: `ab-chip${variant ? ` ab-chip--${variant}` : ""}`, textContent: text });
}

function tokenAvatar(imageUrl, name, { level = null, size = "md", deceased = false } = {}) {
  const wrap = el("span", {
    className: `ab-token ab-token--${size}${isTokenIcon(imageUrl) ? " ab-token--icon" : ""}${deceased ? " ab-token--dead" : ""}`,
  });
  const fallback = () => wrap.append(el("span", { className: "ab-token__initials", textContent: unitInitials(name) }));
  if (imageUrl) {
    const img = el("img", { src: imageUrl, alt: "", loading: "lazy" });
    img.addEventListener("error", () => {
      img.remove();
      fallback();
    });
    wrap.append(img);
  } else {
    fallback();
  }
  if (level != null && level !== "") wrap.append(el("span", { className: "ab-token__level", textContent: String(level) }));
  return wrap;
}

/* —— Modal —— */

function closeModal() {
  const open = document.querySelector("#ab-modal");
  open?.remove();
  document.body.classList.remove("ab-modal-open");
  if (open && detailStale && latestArmy) {
    detailStale = false;
    renderDetail(latestArmy).catch((error) => notify(friendlyError(error), "error"));
  }
}
function openModal(title, content, { wide = false } = {}) {
  closeModal();
  const overlay = el("div", { className: "ab-modal", id: "ab-modal", role: "dialog", "aria-modal": "true", "aria-label": title });
  const panel = el("div", { className: `ab-modal__panel${wide ? " ab-modal__panel--wide" : ""}` });
  const head = el("div", { className: "ab-modal__head" });
  head.append(
    el("h3", { textContent: title }),
    el("button", { type: "button", className: "ab-icon-btn", "aria-label": "Close", textContent: "✕", onclick: closeModal })
  );
  const body = el("div", { className: "ab-modal__body" });
  body.append(content);
  panel.append(head, body);
  overlay.append(panel);
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeModal();
  });
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });
  document.body.append(overlay);
  document.body.classList.add("ab-modal-open");
  return panel;
}

/* —— Unit add / edit —— */

function tokenIconPicker(imageInput, onChange) {
  const wrap = el("div", { className: "token-picker" });
  const grid = el("div", { className: "token-picker__grid", role: "group", "aria-label": "Placeholder token icons" });
  const buttons = [];
  const syncSelected = () => {
    const val = (imageInput.value || "").trim();
    for (const { btn, icon } of buttons) {
      const active = val === icon.url || val.endsWith(icon.path);
      btn.classList.toggle("is-selected", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  };
  for (const icon of TOKEN_ICONS) {
    const btn = el("button", {
      type: "button",
      className: "token-picker__btn",
      title: icon.label,
      "aria-label": icon.label,
      "aria-pressed": "false",
    });
    btn.append(el("img", { src: icon.path, alt: "", loading: "lazy", width: 48, height: 48 }));
    btn.addEventListener("click", () => {
      imageInput.value = icon.url;
      syncSelected();
      onChange?.();
    });
    buttons.push({ btn, icon });
    grid.append(btn);
  }
  imageInput.addEventListener("input", syncSelected);
  imageInput.addEventListener("change", syncSelected);
  syncSelected();
  wrap.append(grid);
  return wrap;
}

function openUnitModal(army, unit = null) {
  const editing = Boolean(unit);
  const form = el("form", { className: "ab-unit-form" });

  const preview = el("div", { className: "ab-unit-form__preview" });
  const nameField = field("Name", "unitName", unit?.name || "", { required: "true", maxlength: "64", autocomplete: "off" });
  const levelField = field("Level", "unitLevel", String(unit?.level ?? army.level ?? 1), {
    type: "number",
    min: "-1",
    max: "20",
    step: "1",
    required: "true",
  });
  const sizeField = sizeSelect("unitSize", unit?.size || "Medium");
  const basics = el("div", { className: "ab-unit-form__basics" });
  basics.append(nameField, levelField, sizeField);
  const top = el("div", { className: "ab-unit-form__top" });
  top.append(preview, basics);

  const imageField = field("Custom image URL", "imageUrl", unit?.imageUrl || "", {
    type: "text",
    placeholder: "https://… (or pick an icon above)",
    autocomplete: "off",
  });
  const imageInput = imageField.querySelector("input");
  const refreshPreview = () => {
    preview.replaceChildren(tokenAvatar(imageInput.value.trim() || null, form.elements.unitName.value, { size: "xl" }));
  };
  const tokenSection = el("fieldset", { className: "ab-fieldset" });
  tokenSection.append(el("legend", { textContent: "Token" }), tokenIconPicker(imageInput, refreshPreview), imageField);
  imageInput.addEventListener("input", refreshPreview);
  nameField.querySelector("input").addEventListener("input", refreshPreview);

  const statField = field("Archives of Nethys statblock URL", "statblockUrl", unit?.statblockUrl || "", {
    type: "text",
    placeholder: "https://2e.aonprd.com/Monsters.aspx?ID=…",
    autocomplete: "off",
  });
  const notesLabel = el("label", { textContent: "Notes " });
  const notesArea = el("textarea", { name: "unitNotes", rows: "2", maxlength: "500", className: "ab-textarea" });
  notesArea.value = unit?.notes || "";
  notesLabel.append(notesArea);

  form.append(top, tokenSection, statField, notesLabel);

  let manualBox = null;
  if (!editing) {
    const manual = el("label", { className: "check" });
    manualBox = el("input", { type: "checkbox", name: "manualEligible" });
    manual.append(manualBox, document.createTextNode(" Manual theme eligibility"));
    form.append(manual);
  }

  const actions = el("div", { className: "ab-modal__actions" });
  const cancel = el("button", { type: "button", className: "secondary", textContent: "Cancel", onclick: closeModal });
  const save = el("button", { type: "submit", textContent: editing ? "Save changes" : "Add to roster" });
  actions.append(cancel);
  let addAnother = null;
  if (!editing) {
    addAnother = el("button", { type: "submit", className: "secondary", textContent: "Save & add another", value: "again" });
    actions.append(addAnother);
  }
  actions.append(save);
  form.append(actions);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const again = event.submitter?.value === "again";
    const data = new FormData(form);
    const name = String(data.get("unitName") || "").trim();
    if (!name) {
      notify("Enter a unit name.", "error");
      return;
    }
    const payload = {
      name,
      level: Number(data.get("unitLevel")),
      size: String(data.get("unitSize") || "Medium"),
      notes: String(data.get("unitNotes") || ""),
      statblockUrl: String(data.get("statblockUrl") || "").trim() || null,
      imageUrl: String(data.get("imageUrl") || "").trim() || null,
    };
    for (const btn of form.querySelectorAll("button[type=submit]")) btn.disabled = true;
    notify(editing ? "Saving unit…" : "Adding unit…");
    try {
      if (editing) {
        await call("updateUnit", { unitId: unit.id, ...payload });
        notify(`${name} updated.`);
        closeModal();
      } else {
        await call("createUnit", { armyId: army.id, ...payload, manualEligible: Boolean(manualBox?.checked) });
        notify(`${name} added to the roster.`);
        if (again) {
          form.reset();
          form.elements.unitLevel.value = String(army.level || 1);
          imageInput.dispatchEvent(new Event("input"));
          form.elements.unitName.focus();
        } else {
          closeModal();
        }
      }
    } catch (error) {
      notify(friendlyError(error), "error");
    } finally {
      for (const btn of form.querySelectorAll("button[type=submit]")) btn.disabled = false;
    }
  });

  refreshPreview();
  openModal(editing ? `Edit ${unit.name}` : "Add a unit", form, { wide: true });
  form.elements.unitName.focus();
}

function openUnitEditor(unit) {
  if (latestArmy) openUnitModal(latestArmy, unit);
}

/* —— Roster —— */

function sortRosterUnits(units) {
  return units.slice().sort((a, b) => {
    const deadDiff = Number(a.status === "deceased") - Number(b.status === "deceased");
    if (deadDiff) return deadDiff;
    const levelDiff = (b.level ?? 0) - (a.level ?? 0);
    if (levelDiff) return levelDiff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function rosterUnits() {
  return sortRosterUnits(latestUnits.filter((u) => u.status !== "archived"));
}

function renderUnitRow(unit, { editable }) {
  const deceased = unit.status === "deceased";
  const row = el("li", { className: `ab-unit${deceased ? " ab-unit--dead" : ""}` });
  row.append(tokenAvatar(unit.imageUrl, unit.name, { level: unit.level, deceased }));
  const info = el("div", { className: "ab-unit__info" });
  info.append(el("span", { className: "ab-unit__name", textContent: unit.name, title: unit.name }));
  const meta = [`${unit.size || "Medium"} · ${unit.baseSizeFt ?? 5} ft`];
  if (deceased) meta.unshift("Fallen");
  info.append(el("span", { className: "ab-unit__meta", textContent: meta.join(" · ") }));
  if (unit.notes) info.append(el("span", { className: "ab-unit__notes", textContent: unit.notes }));
  row.append(info);

  const actions = el("div", { className: "ab-unit__actions" });
  if (unit.statblockUrl) {
    actions.append(
      el("a", {
        className: "ab-icon-btn",
        href: unit.statblockUrl,
        target: "_blank",
        rel: "noopener",
        title: "Open statblock",
        "aria-label": `Open ${unit.name} statblock`,
        textContent: "↗",
      })
    );
  }
  if (editable && !deceased) {
    actions.append(
      el("button", {
        type: "button",
        className: "ab-icon-btn",
        title: "Edit",
        "aria-label": `Edit ${unit.name}`,
        textContent: "✎",
        onclick: () => openUnitEditor(unit),
      }),
      el("button", {
        type: "button",
        className: "ab-icon-btn ab-icon-btn--danger",
        title: "Delete",
        "aria-label": `Delete ${unit.name}`,
        textContent: "🗑",
        onclick: async () => {
          if (!window.confirm(`Delete ${unit.name}?`)) return;
          notify("Deleting unit…");
          try {
            await call("archiveUnit", { unitId: unit.id });
            notify(`${unit.name} deleted.`);
          } catch (error) {
            notify(friendlyError(error), "error");
          }
        },
      })
    );
  }
  row.append(actions);
  return row;
}

function renderRoster(army) {
  const host = detail.querySelector("#ab-roster");
  if (!host) return;
  const editable = army.status !== "archived";
  const units = rosterUnits();
  const living = units.filter((u) => u.status !== "deceased");
  const fallen = units.filter((u) => u.status === "deceased");

  host.replaceChildren();
  const head = el("div", { className: "ab-panel__head" });
  const titles = el("div", {});
  titles.append(el("h3", { textContent: "Roster" }));
  const counts = [`${living.length} unit${living.length === 1 ? "" : "s"}`];
  if (fallen.length) counts.push(`${fallen.length} fallen`);
  titles.append(el("p", { className: "ab-panel__sub", textContent: counts.join(" · ") }));
  head.append(titles);
  if (editable) {
    head.append(el("button", { type: "button", textContent: "+ Add unit", onclick: () => openUnitModal(army) }));
  }
  host.append(head);

  if (!living.length && !fallen.length) {
    const empty = el("div", { className: "ab-empty" });
    empty.append(
      el("p", { textContent: "No units yet." }),
      el("p", { className: "meta", textContent: "Add each unit with a level, mini size, and a token icon or art. Rules text stays on the linked statblock." })
    );
    if (editable) empty.append(el("button", { type: "button", textContent: "Add your first unit", onclick: () => openUnitModal(army) }));
    host.append(empty);
  } else {
    const list = el("ul", { className: "ab-unit-list" });
    for (const unit of living) list.append(renderUnitRow(unit, { editable }));
    host.append(list);
    if (fallen.length) {
      const fallenBox = el("details", { className: "ab-fallen" });
      fallenBox.append(el("summary", { textContent: `Fallen (${fallen.length})` }));
      const fallenList = el("ul", { className: "ab-unit-list" });
      for (const unit of fallen) fallenList.append(renderUnitRow(unit, { editable }));
      fallenBox.append(fallenList);
      host.append(fallenBox);
    }
  }
  renderSteps(army);
}

function renderUnitsPanel(army) {
  renderRoster(army);
}

/* —— Header & progress —— */

function renderSteps(army) {
  const host = detail.querySelector("#ab-steps");
  if (!host) return;
  const unitCount = rosterUnits().filter((u) => u.status !== "deceased").length;
  const ready = army.status !== "draft" && army.status !== "archived";
  const steps = [
    { label: "Seed", done: Boolean(army.themeId), detail: army.themeId ? themeLabel(army.themeId) : "Roll theme & class", target: "ab-seed" },
    { label: "Warleader", done: Boolean(army.warleaderId), detail: army.warleaderId ? "Imported" : "Import from Pathbuilder", target: "ab-warleader" },
    { label: "Roster", done: unitCount > 0, detail: unitCount ? `${unitCount} unit${unitCount === 1 ? "" : "s"}` : "Add units", target: "ab-roster" },
    { label: "Ready", done: ready, detail: ready ? "Lobby-ready" : "Mark ready", target: "ab-head" },
  ];
  const current = steps.findIndex((s) => !s.done);
  host.replaceChildren();
  steps.forEach((step, index) => {
    const li = el("li", {
      className: `ab-step${step.done ? " is-done" : ""}${index === current ? " is-current" : ""}`,
    });
    const link = el("a", { href: `#${step.target}` });
    link.append(
      el("span", { className: "ab-step__num", textContent: step.done ? "✓" : String(index + 1) }),
      el("span", { className: "ab-step__text" }, [
        el("span", { className: "ab-step__label", textContent: step.label }),
        el("span", { className: "ab-step__detail", textContent: step.detail }),
      ])
    );
    li.append(link);
    host.append(li);
  });
}

function renderHead(army) {
  const head = el("header", { className: "ab-head", id: "ab-head" });
  head.append(el("a", { className: "ab-back", href: "/armies/", textContent: "← All armies" }));

  const row = el("div", { className: "ab-head__row" });
  const identity = el("div", { className: "ab-head__identity" });
  const titleRow = el("div", { className: "ab-head__title" });
  titleRow.append(el("h2", { textContent: army.name || "Unnamed army" }));
  if (army.status !== "archived") {
    const renameBtn = el("button", {
      type: "button",
      className: "ab-icon-btn",
      title: "Rename army",
      "aria-label": "Rename army",
      textContent: "✎",
    });
    renameBtn.addEventListener("click", () => {
      const form = el("form", { className: "ab-rename" });
      const input = el("input", {
        name: "armyName",
        maxlength: "48",
        required: "true",
        placeholder: "Name this army",
        autocomplete: "off",
        "aria-label": "Army name",
      });
      input.value = army.name === "Unnamed army" ? "" : army.name || "";
      form.append(
        input,
        el("button", { type: "submit", textContent: "Save" }),
        el("button", { type: "button", className: "secondary", textContent: "Cancel", onclick: () => form.replaceWith(titleRow) })
      );
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const nextName = input.value.trim();
        if (!nextName) return;
        notify("Saving name…");
        try {
          await call("renameArmy", { armyId: army.id, name: nextName });
          notify("Name saved.");
        } catch (error) {
          notify(friendlyError(error), "error");
        }
      });
      titleRow.replaceWith(form);
      input.focus();
      input.select();
    });
    titleRow.append(renameBtn);
  }
  identity.append(titleRow);

  const chips = el("div", { className: "ab-chips" });
  chips.append(chip(`Level ${army.level ?? "—"}`), chip(statusLabel(army.status), army.status === "ready" ? "ok" : army.status === "draft" ? "draft" : ""));
  if (army.themeId) chips.append(chip(themeLabel(army.themeId)), chip(classLabel(army.rolledClassId)));
  identity.append(chips);
  row.append(identity);

  const actions = el("div", { className: "ab-head__actions" });
  if (army.status === "draft" && army.warleaderId) {
    const readyBtn = el("button", { type: "button", className: "ab-cta", textContent: "Mark army ready" });
    readyBtn.addEventListener("click", async () => {
      readyBtn.disabled = true;
      notify("Marking ready…");
      try {
        await call("markArmyReady", { armyId: army.id });
        notify("Army is ready for the lobby.");
      } catch (error) {
        notify(friendlyError(error), "error");
        readyBtn.disabled = false;
      }
    });
    actions.append(readyBtn);
  } else if (army.status === "draft") {
    actions.append(el("span", { className: "ab-head__hint", textContent: "Import a warleader to mark this army ready." }));
  } else if (army.status === "ready") {
    actions.append(el("a", { className: "button ab-cta", href: "/lobby/", textContent: "Go to lobby →" }));
  }
  row.append(actions);
  head.append(row);
  return head;
}

/* —— Seed —— */

function renderSeedCard(army) {
  const card = el("section", { className: "ab-panel ab-seed", id: "ab-seed" });
  const head = el("div", { className: "ab-panel__head" });
  head.append(el("h3", { textContent: "Theme & class" }));
  card.append(head);

  if (!army.themeId) {
    card.append(
      el("p", { className: "meta", textContent: "Every army starts from a random d20 theme and d12 warleader class. Your warleader import must match the class." })
    );
    const rollBtn = el("button", { type: "button", className: "ab-cta", textContent: "Roll theme & class" });
    rollBtn.addEventListener("click", async () => {
      rollBtn.disabled = true;
      notify("Rolling…");
      try {
        await call("rollArmySeed", { armyId: army.id });
        notify("Rolled.");
      } catch (error) {
        notify(friendlyError(error), "error");
        rollBtn.disabled = false;
      }
    });
    card.append(rollBtn);
    return card;
  }

  const seed = el("dl", { className: "ab-seed__grid" });
  seed.append(
    el("dt", { textContent: "Theme" }),
    el("dd", { textContent: themeLabel(army.themeId) }),
    el("dt", { textContent: "Class" }),
    el("dd", { textContent: classLabel(army.rolledClassId) })
  );
  card.append(seed);

  const foot = el("div", { className: "ab-seed__foot" });
  if ((army.rollHistory || []).length) {
    const hist = el("details", { className: "ab-history" });
    hist.append(el("summary", { textContent: `Roll history (${army.rollHistory.length})` }));
    const list = el("ol");
    for (const roll of army.rollHistory) {
      list.append(el("li", { textContent: `d20 ${roll.themeRoll} → ${roll.themeName} · d12 ${roll.classRoll} → ${roll.className}` }));
    }
    hist.append(list);
    foot.append(hist);
  }
  if (army.status !== "archived") {
    const rerollBtn = el("button", { type: "button", className: "secondary ab-small", textContent: "Roll again" });
    rerollBtn.addEventListener("click", async () => {
      if (army.warleaderId && !window.confirm("Rolling again may change your class. You'd need to re-import a matching warleader. Continue?")) return;
      notify("Rolling again…");
      try {
        await call("rerollArmySeed", { armyId: army.id });
        notify("Rerolled. Import warleader again if needed.");
      } catch (error) {
        notify(friendlyError(error), "error");
      }
    });
    foot.append(rerollBtn);
  }
  card.append(foot);
  return card;
}

/* —— Warleader —— */

function abilityMod(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return "";
  const mod = Math.floor((n - 10) / 2);
  return mod >= 0 ? `+${mod}` : String(mod);
}

function renderWarleaderSummary(army, wlData) {
  const stats = wlData.normalizedStats || {};
  const card = el("div", { className: "ab-wl" });
  const portrait = el("div", { className: `ab-wl__portrait${isTokenIcon(wlData.imageUrl) ? " is-icon" : ""}` });
  if (wlData.imageUrl) {
    const img = el("img", { src: wlData.imageUrl, alt: stats.name || "Warleader" });
    img.addEventListener("error", () => {
      img.remove();
      portrait.append(el("span", { className: "ab-wl__initials", textContent: unitInitials(stats.name) }));
    });
    portrait.append(img);
  } else {
    portrait.append(el("span", { className: "ab-wl__initials", textContent: unitInitials(stats.name) }));
  }
  if (wlData.deceased) portrait.append(el("span", { className: "ab-wl__badge", textContent: "Fallen" }));
  card.append(portrait);

  const body = el("div", { className: "ab-wl__body" });
  body.append(el("h4", { textContent: stats.name || "Warleader" }));
  body.append(
    el("p", {
      className: "ab-wl__line",
      textContent: [stats.ancestry, stats.className || classLabel(wlData.classId), `Level ${stats.level ?? wlData.level ?? "—"}`]
        .filter(Boolean)
        .join(" · "),
    })
  );

  const missing = new Set(stats.missingFields || []);
  const vitals = el("div", { className: "ab-vitals" });
  for (const [label, key] of [["AC", "ac"], ["HP", "hp"], ["Speed", "speed"]]) {
    const value = stats[key];
    const box = el("div", { className: `ab-vital${value == null && missing.has(key) ? " is-missing" : ""}` });
    box.append(el("span", { className: "ab-vital__value", textContent: value ?? "—" }), el("span", { className: "ab-vital__label", textContent: label }));
    vitals.append(box);
  }
  body.append(vitals);

  if (stats.abilities) {
    const abil = el("div", { className: "ab-abilities" });
    for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
      const score = stats.abilities[key];
      const box = el("div", { className: "ab-ability" });
      box.append(
        el("span", { className: "ab-ability__key", textContent: key.toUpperCase() }),
        el("span", { className: "ab-ability__mod", textContent: abilityMod(score) || "—" }),
        el("span", { className: "ab-ability__score", textContent: score ?? "" })
      );
      abil.append(box);
    }
    body.append(abil);
  }

  const weapons = (stats.weapons || []).map((w) => w.name).filter(Boolean);
  body.append(
    el("p", { className: "ab-wl__line" }, [
      el("strong", { textContent: "Weapons " }),
      weapons.length ? weapons.join(", ") : "none recorded",
    ])
  );
  const tags = [];
  if (wlData.hasAnimalCompanion) tags.push("Animal companion");
  if (wlData.sheetPdfPath) tags.push("PDF attached");
  if (tags.length) {
    const tagRow = el("div", { className: "ab-chips" });
    for (const t of tags) tagRow.append(chip(t));
    body.append(tagRow);
  }
  if (wlData.notes) body.append(el("p", { className: "ab-wl__notes", textContent: wlData.notes }));

  const warnings = [];
  if (stats.missingSkillModifiers) warnings.push("Skill modifiers are missing, so recruitment checks can't run. Add them under Manage warleader → Tune stats.");
  if (missing.has("weapons") && !weapons.length) warnings.push("Weapons didn't import. Add a weapons note under Manage warleader → Tune stats.");
  if (stats.stubbed) warnings.push(stats.stubNote || "This is a stub import.");
  for (const w of warnings) body.append(el("p", { className: "ab-callout", textContent: w }));

  const actions = el("div", { className: "ab-wl__actions" });
  actions.append(el("a", { className: "button secondary ab-small", href: warleaderSheetHref(army.warleaderId), target: "_blank", rel: "noopener", textContent: "Full sheet ↗" }));
  if (army.status !== "archived") {
    actions.append(
      el("button", {
        type: "button",
        className: "secondary ab-small",
        textContent: "Manage warleader",
        onclick: () => openWarleaderManager(army, wlData),
      })
    );
  }
  body.append(actions);
  card.append(body);
  return card;
}

function manageSection(title, hint, children) {
  const box = el("section", { className: "ab-manage" });
  box.append(el("h4", { textContent: title }));
  if (hint) box.append(el("p", { className: "meta", textContent: hint }));
  for (const child of children) box.append(child);
  return box;
}

function openWarleaderManager(army, wlData) {
  const stats = wlData.normalizedStats || {};
  const wrap = el("div", { className: "ab-manage-list" });

  const optionsForm = el("form", { className: "stack" });
  const artField = field("Image URL", "imageUrl", wlData.imageUrl || "", { type: "text", placeholder: "https://…", autocomplete: "off" });
  const artInput = artField.querySelector("input");
  const artPreview = el("div", { className: "ab-manage__preview" });
  const refreshArt = () => artPreview.replaceChildren(tokenAvatar(artInput.value.trim() || null, stats.name, { size: "lg" }));
  artInput.addEventListener("input", refreshArt);
  refreshArt();
  const artRow = el("div", { className: "ab-manage__art" });
  artRow.append(artPreview, artField);
  const companion = companionCheck(Boolean(wlData.hasAnimalCompanion));
  const notesLabel = el("label", { textContent: "Notes " });
  const notesArea = el("textarea", { name: "notes", rows: "3", maxlength: "500", className: "ab-textarea", placeholder: "Lore, personality, table reminders…" });
  notesArea.value = wlData.notes || "";
  notesLabel.append(notesArea);
  optionsForm.append(artRow, companion.wrap, notesLabel, el("div", { className: "ab-modal__actions" }, [el("button", { type: "submit", textContent: "Save details" })]));
  optionsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    notify("Saving warleader…");
    try {
      await call("updateWarleaderManual", {
        warleaderId: army.warleaderId,
        imageUrl: artInput.value.trim() || null,
        hasAnimalCompanion: companion.box.checked,
        notes: notesArea.value,
        manualOverrides: stats.manualOverrides || {},
      });
      notify("Warleader saved.");
      closeModal();
    } catch (error) {
      notify(friendlyError(error), "error");
    }
  });
  wrap.append(manageSection("Details", "Image becomes the warleader's token on the table.", [optionsForm]));

  const manualForm = el("form", { className: "form-grid" });
  const overrides = stats.manualOverrides || {};
  const skillKeys = ["nature", "society", "deception", "diplomacy", "intimidation", "survival"];
  manualForm.append(
    field("Weapons note", "weaponsNote", overrides.weaponsNote || "", { className: "span-2" }),
    field("Skills note", "skillsNote", overrides.skillsNote || "", { className: "span-2" }),
    field("AC override", "ac", overrides.ac ?? "", { type: "number", step: "1" })
  );
  for (const skill of skillKeys) {
    manualForm.append(
      field(skill[0].toUpperCase() + skill.slice(1), skill, stats.skills?.[skill]?.modifier ?? "", { type: "number", step: "1" })
    );
  }
  manualForm.append(el("div", { className: "ab-modal__actions span-2" }, [el("button", { type: "submit", textContent: "Save stats" })]));
  manualForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(manualForm);
    const next = {
      weaponsNote: String(data.get("weaponsNote") || "").trim(),
      skillsNote: String(data.get("skillsNote") || "").trim(),
      ac: data.get("ac") === "" || data.get("ac") == null ? "" : Number(data.get("ac")),
      skillModifiers: {},
    };
    for (const skill of skillKeys) {
      const value = data.get(skill);
      if (value !== "" && value != null) next.skillModifiers[skill] = Number(value);
    }
    notify("Saving stats…");
    try {
      await call("updateWarleaderManual", { warleaderId: army.warleaderId, manualOverrides: next });
      notify("Stats saved.");
      closeModal();
    } catch (error) {
      notify(friendlyError(error), "error");
    }
  });
  wrap.append(manageSection("Tune stats", "Fill anything the import missed. Skill modifiers power recruitment checks.", [manualForm]));

  wrap.append(
    manageSection("Character PDF", null, [renderPdfAttach(army, army.warleaderId, { hasPdf: Boolean(wlData.sheetPdfPath) })])
  );

  const reimport = el("details", { className: "ab-manage__danger" });
  reimport.append(el("summary", { textContent: "Re-import from Pathbuilder" }));
  reimport.append(renderWarleaderImport(army, { imageUrl: wlData.imageUrl || "", hasAnimalCompanion: Boolean(wlData.hasAnimalCompanion) }));
  wrap.append(manageSection("Replace warleader", "Replaces the current snapshot with a fresh import.", [reimport]));

  openModal(`Manage ${stats.name || "warleader"}`, wrap, { wide: true });
}

async function renderWarleaderPanel(army) {
  const card = el("section", { className: "ab-panel", id: "ab-warleader" });
  const head = el("div", { className: "ab-panel__head" });
  head.append(el("h3", { textContent: "Warleader" }));
  card.append(head);

  if (army.warleaderId) {
    const wlSnap = await getDoc(doc(db, "warleaders", army.warleaderId));
    if (wlSnap.exists()) {
      card.append(renderWarleaderSummary(army, wlSnap.data()));
    } else {
      card.append(el("p", { className: "meta", textContent: "Warleader record not found." }));
    }
  } else if (!army.themeId) {
    card.append(el("div", { className: "ab-empty ab-empty--locked" }, [
      el("p", { textContent: "Locked until you roll a theme & class." }),
    ]));
  } else if (army.status !== "archived") {
    card.append(
      el("p", { className: "meta", textContent: `Import a level ${army.level} ${classLabel(army.rolledClassId)} from Pathbuilder 2e (Menu → Export JSON → copy the ID).` }),
      renderWarleaderImport(army)
    );
  }
  return card;
}

/* —— Page —— */

async function renderDetail(army) {
  const layout = el("div", { className: "ab" });
  layout.append(renderHead(army), el("ol", { className: "ab-steps", id: "ab-steps", "aria-label": "Army setup progress" }));
  const grid = el("div", { className: `ab-grid${army.themeId && army.warleaderId ? " ab-grid--roster-first" : ""}` });
  const side = el("div", { className: "ab-side" });
  const warleaderPanel = await renderWarleaderPanel(army);
  const seedCard = renderSeedCard(army);
  if (army.themeId) side.append(warleaderPanel, seedCard);
  else side.append(seedCard, warleaderPanel);
  const main = el("section", { className: "ab-panel ab-main", id: "ab-roster" });
  grid.append(side, main);
  layout.append(grid);
  detail.replaceChildren(layout);
  renderRoster(army);
}

function addUnitFormDirty() {
  return Boolean(document.querySelector("#ab-modal"));
}

function companionCheck(checked = false) {
  const wrap = el("label", { className: "check" });
  const box = el("input", { type: "checkbox", name: "hasAnimalCompanion" });
  if (checked) box.checked = true;
  wrap.append(box, document.createTextNode(" Has animal companion"));
  return { wrap, box };
}

function renderWarleaderImport(army, { imageUrl = "", hasAnimalCompanion = false } = {}) {
  const wrap = el("div", { className: "stack" });
  wrap.append(
    el("p", {
      className: "meta",
      textContent:
        "Pathbuilder 2e JSON ID imports a frozen snapshot (re-exports under the same ID won’t change it). Optional image URL becomes the token. If fetch fails, paste Export JSON or create a PDF-only warleader.",
    })
  );

  const idForm = el("form", { className: "stack" });
  const idField = field("Pathbuilder 2e JSON ID", "pathbuilderJsonId", "", {
    inputmode: "numeric",
    pattern: "[0-9]+",
    required: "true",
    autocomplete: "off",
  });
  const imageField = field("Image URL (optional)", "imageUrl", imageUrl || "", {
    type: "text",
    placeholder: "https://…",
    autocomplete: "off",
  });
  const preview = el("div", { className: "ab-manage__preview", "aria-label": "Warleader image preview" });
  const imageInput = imageField.querySelector("input");
  const refreshPreview = () => preview.replaceChildren(tokenAvatar(imageInput.value.trim() || null, "?", { size: "lg" }));
  imageInput.addEventListener("input", refreshPreview);
  imageInput.addEventListener("change", refreshPreview);
  refreshPreview();
  const artRow = el("div", { className: "ab-manage__art" });
  artRow.append(preview, imageField);
  const companion = companionCheck(hasAnimalCompanion);
  idForm.append(idField, artRow, companion.wrap);
  const importBtn = el("button", { type: "submit", textContent: "Import by ID" });
  idForm.append(importBtn);

  const pasteBox = el("div", { className: "stack", hidden: true });
  pasteBox.append(
    el("p", {
      className: "meta",
      textContent: "Fetch failed. Paste the full Export JSON from Pathbuilder (not a file, not a URL).",
    })
  );
  const pasteLabel = el("label", { textContent: "Export JSON " });
  const pasteArea = el("textarea", {
    name: "exportJson",
    rows: "8",
    required: "true",
    spellcheck: "false",
  });
  pasteLabel.append(pasteArea);
  const pasteForm = el("form", { className: "stack" });
  pasteForm.append(pasteLabel);
  const pasteBtn = el("button", { type: "submit", textContent: "Import pasted JSON" });
  pasteForm.append(pasteBtn);
  pasteBox.append(pasteForm);

  const importExtras = () => ({
    imageUrl: String(imageInput.value || "").trim() || null,
    hasAnimalCompanion: companion.box.checked,
  });

  idForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    notify("Fetching Pathbuilder export…");
    pasteBox.hidden = true;
    try {
      await call("importWarleader", {
        armyId: army.id,
        pathbuilderJsonId: idForm.pathbuilderJsonId.value.trim(),
        importMode: "fetch",
        ...importExtras(),
      });
      notify("Imported.");
    } catch (error) {
      if (isPathbuilderFetchFailed(error)) {
        pasteBox.hidden = false;
        notify("Fetch failed — paste the Export JSON below.", "error");
      } else {
        notify(friendlyError(error), "error");
      }
    }
  });

  pasteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    notify("Importing pasted export…");
    try {
      await call("importWarleader", {
        armyId: army.id,
        pathbuilderJsonId: idForm.pathbuilderJsonId.value.trim(),
        importMode: "paste",
        exportJson: pasteArea.value,
        ...importExtras(),
      });
      pasteBox.hidden = true;
      notify("Imported from paste.");
    } catch (error) {
      notify(friendlyError(error), "error");
    }
  });

  const pdfOnly = el("details");
  pdfOnly.append(el("summary", { textContent: "PDF-only warleader (if Pathbuilder won’t import)" }));
  const pdfForm = el("form", { className: "stack" });
  pdfForm.append(
    field("Warleader name", "pdfName", "", { required: "true", maxlength: "64" }),
    el("label", { textContent: "Character PDF " }, [
      el("input", { type: "file", accept: "application/pdf", name: "pdf", required: "true" }),
    ]),
    el("button", { type: "submit", className: "secondary", textContent: "Create PDF-only warleader" })
  );
  pdfForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = pdfForm.pdf.files?.[0];
    const name = String(pdfForm.pdfName.value || "").trim();
    if (!file || !name) {
      notify("Name and PDF are required.", "error");
      return;
    }
    notify("Creating PDF-only warleader…");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Sign in required.");
      const created = await call("createPdfOnlyWarleader", {
        armyId: army.id,
        name,
        ...importExtras(),
      });
      await uploadWarleaderPdf(user.uid, created.warleaderId, file);
      notify("PDF-only warleader created.");
    } catch (error) {
      notify(friendlyError(error), "error");
    }
  });
  pdfOnly.append(pdfForm);

  wrap.append(idForm, pasteBox, pdfOnly);
  return wrap;
}

function watchUnits(armyIdValue, user) {
  if (unitsUnsub) return;
  unitsUnsub = onSnapshot(
    query(collection(db, "units"), where("ownerUid", "==", user.uid), where("armyId", "==", armyIdValue)),
    (snapshot) => {
      latestUnits = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      if (!latestArmy) return;
      try {
        renderUnitsPanel(latestArmy);
      } catch (error) {
        notify(friendlyError(error), "error");
      }
    },
    (error) => notify(friendlyError(error), "error")
  );
}

watchUser((user) => {
  if (!user) {
    location.href = `/account/?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }

  if (armyId && /^[A-Za-z0-9]{10,40}$/.test(armyId)) {
    listView.hidden = true;
    detailView.hidden = false;
    pageIntro.hidden = true;
    pageTitle.hidden = true;
    if (armyUnsub) armyUnsub();
    armyUnsub = onSnapshot(
      doc(db, "armies", armyId),
      async (snapshot) => {
        if (!snapshot.exists()) {
          detail.replaceChildren(el("p", { className: "ab-empty", textContent: "Army not found." }));
          return;
        }
        const army = { id: snapshot.id, ...snapshot.data() };
        if (army.ownerUid !== user.uid) {
          detail.replaceChildren(el("p", { className: "ab-empty", textContent: "That army is not yours." }));
          return;
        }
        latestArmy = army;
        document.title = `${army.name || "Army"} — Warpath`;
        watchUnits(armyId, user);
        try {
          if (addUnitFormDirty() && detail.querySelector("#ab-roster")) {
            detailStale = true;
            renderUnitsPanel(army);
          } else {
            await renderDetail(army);
          }
        } catch (error) {
          notify(friendlyError(error), "error");
        }
      },
      (error) => notify(friendlyError(error), "error")
    );
    return;
  }

  listView.hidden = false;
  detailView.hidden = true;
  if (unitsUnsub) {
    unitsUnsub();
    unitsUnsub = null;
  }
  if (armyUnsub) {
    armyUnsub();
    armyUnsub = null;
  }
  for (const unsub of listUnsubs) unsub();
  listUnsubs = [];
  latestArmy = null;
  latestUnits = [];
  listArmies = [];
  listUnitsByArmy = new Map();
  listWarleaders = new Map();
  let armiesLoaded = false;

  const paintList = () => {
    if (!armiesLoaded) return;
    try {
      renderArmyOverviewList();
    } catch (error) {
      notify(friendlyError(error), "error");
    }
  };

  listUnsubs.push(
    onSnapshot(
      query(collection(db, "armies"), where("ownerUid", "==", user.uid)),
      (snapshot) => {
        armiesLoaded = true;
        listArmies = snapshot.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
        paintList();
      },
      (error) => notify(friendlyError(error), "error")
    )
  );

  listUnsubs.push(
    onSnapshot(
      query(collection(db, "units"), where("ownerUid", "==", user.uid)),
      (snapshot) => {
        listUnitsByArmy = new Map();
        for (const docSnap of snapshot.docs) {
          const unit = { id: docSnap.id, ...docSnap.data() };
          if (unit.status === "archived") continue;
          const key = unit.armyId || "";
          if (!listUnitsByArmy.has(key)) listUnitsByArmy.set(key, []);
          listUnitsByArmy.get(key).push(unit);
        }
        paintList();
      },
      (error) => notify(friendlyError(error), "error")
    )
  );

  listUnsubs.push(
    onSnapshot(
      query(collection(db, "warleaders"), where("ownerUid", "==", user.uid)),
      (snapshot) => {
        listWarleaders = new Map();
        for (const docSnap of snapshot.docs) {
          listWarleaders.set(docSnap.id, { id: docSnap.id, ...docSnap.data() });
        }
        paintList();
      },
      (error) => notify(friendlyError(error), "error")
    )
  );
});

function nextStepHint(army, wl, livingCount) {
  if (army.status === "archived") return "Archived";
  if (!army.themeId) return "Next: roll theme & class";
  if (!army.warleaderId) return "Next: import warleader";
  if (!livingCount) return "Next: add units";
  if (army.status === "draft") return "Next: mark ready";
  return "Ready for the lobby";
}

function renderArmyOverviewList() {
  if (!armyList) return;
  armyList.replaceChildren();
  if (!listArmies.length) {
    const empty = el("div", { className: "ab-empty" });
    empty.append(
      el("p", { textContent: "No armies yet." }),
      el("p", { className: "meta", textContent: "Start one to roll a theme, import your warleader, and recruit a warband." }),
      el("a", { className: "button ab-cta", href: "/armies/new/", textContent: "Create your first army" })
    );
    armyList.append(empty);
    return;
  }
  const grid = el("div", { className: "ab-army-grid" });
  const armies = listArmies.slice().sort((a, b) => (b.revision || 0) - (a.revision || 0));
  for (const army of armies) {
    const wl = army.warleaderId ? listWarleaders.get(army.warleaderId) : null;
    const units = sortRosterUnits(listUnitsByArmy.get(army.id) || []);
    const living = units.filter((u) => u.status !== "deceased");
    const fallen = units.length - living.length;
    const wlName = wl?.normalizedStats?.name || null;

    const card = el("a", { className: "ab-army", href: `/armies/?id=${army.id}` });
    const portrait = el("div", { className: `ab-army__portrait${isTokenIcon(wl?.imageUrl) ? " is-icon" : ""}` });
    if (wl?.imageUrl) portrait.append(el("img", { src: wl.imageUrl, alt: "", loading: "lazy" }));
    else portrait.append(el("span", { className: "ab-wl__initials", textContent: unitInitials(army.name || "Army") }));
    card.append(portrait);

    const body = el("div", { className: "ab-army__body" });
    body.append(el("h3", { textContent: army.name || "Unnamed army" }));
    const chips = el("div", { className: "ab-chips" });
    chips.append(chip(`L${army.level ?? "—"}`), chip(statusLabel(army.status), army.status === "ready" ? "ok" : army.status === "draft" ? "draft" : ""));
    if (army.themeId) chips.append(chip(themeLabel(army.themeId)), chip(classLabel(army.rolledClassId)));
    body.append(chips);

    const summary = [wlName ? `Led by ${wlName}` : "No warleader", `${living.length} unit${living.length === 1 ? "" : "s"}`];
    if (fallen) summary.push(`${fallen} fallen`);
    body.append(el("p", { className: "ab-army__summary", textContent: summary.join(" · ") }));

    if (living.length) {
      const tokens = el("div", { className: "ab-army__tokens" });
      for (const unit of living.slice(0, 8)) tokens.append(tokenAvatar(unit.imageUrl, unit.name, { size: "sm" }));
      if (living.length > 8) tokens.append(el("span", { className: "ab-army__more", textContent: `+${living.length - 8}` }));
      body.append(tokens);
    }
    body.append(el("p", { className: "ab-army__next", textContent: nextStepHint(army, wl, living.length) }));
    card.append(body, el("span", { className: "ab-army__arrow", "aria-hidden": "true", textContent: "→" }));
    grid.append(card);
  }
  armyList.append(grid);
}
