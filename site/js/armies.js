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
      setStatus(status, "Choose a PDF first.", "error");
      return;
    }
    btn.disabled = true;
    setStatus(status, "Uploading PDF…");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Sign in required.");
      await uploadWarleaderPdf(user.uid, warleaderId, file);
      setStatus(status, "PDF attached.");
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
    } finally {
      btn.disabled = false;
    }
  });
  wrap.append(form);
  return wrap;
}

function renderStatPanel(stats, { sheetHref = null, hasPdf = false, notes = "" } = {}) {
  const panel = el("div", { className: "stack" });
  if (!stats) {
    panel.append(el("p", { className: "meta", textContent: "No warleader imported yet." }));
    return panel;
  }
  panel.append(
    el("p", {
      className: "meta",
      textContent: `${stats.name || "Warleader"} · ${stats.className || "—"} L${stats.level ?? "—"}`,
    })
  );
  const missing = new Set(stats.missingFields || []);
  const lines = [
    `Ancestry: ${stats.ancestry || "—"}`,
    `AC ${stats.ac ?? "—"}${missing.has("ac") && stats.ac == null ? " (missing)" : ""} · HP ${stats.hp ?? "—"}${missing.has("hp") && stats.hp == null ? " (missing)" : ""} · Speed ${stats.speed ?? "—"}${missing.has("speed") && stats.speed == null ? " (missing)" : ""}`,
    `STR ${stats.abilities?.str ?? "—"} DEX ${stats.abilities?.dex ?? "—"} CON ${stats.abilities?.con ?? "—"} INT ${stats.abilities?.int ?? "—"} WIS ${stats.abilities?.wis ?? "—"} CHA ${stats.abilities?.cha ?? "—"}`,
  ];
  for (const line of lines) panel.append(el("p", { className: "meta", textContent: line }));
  if (missing.has("weapons") || !(stats.weapons || []).length) {
    panel.append(el("p", { className: "meta", textContent: "Weapons: missing — fill manually if needed." }));
  } else {
    panel.append(
      el("p", {
        className: "meta",
        textContent: `Weapons: ${stats.weapons.map((w) => w.name || "?").join(", ")}`,
      })
    );
  }
  if (notes) {
    panel.append(el("p", { className: "meta", textContent: `Notes: ${notes}` }));
  }
  if (stats.missingSkillModifiers) {
    panel.append(
      el("p", {
        className: "meta",
        textContent: "Skill modifiers missing — enter them below so recruitment checks can run.",
      })
    );
  }
  if (stats.stubbed) {
    panel.append(el("p", { className: "meta", textContent: stats.stubNote || "Stub import." }));
  }
  if (sheetHref) {
    panel.append(
      el("p", { className: "meta" }, [
        el("a", { href: sheetHref, target: "_blank", rel: "noopener" }, ["Open full warleader sheet"]),
        hasPdf ? document.createTextNode(" · PDF attached") : document.createTextNode(""),
      ])
    );
  }
  return panel;
}

function unitInitials(name) {
  const parts = String(name || "?").trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

function closeUnitEditor() {
  document.querySelector("#unit-edit-overlay")?.remove();
}

function tokenIconPicker(imageInput, onChange) {
  const wrap = el("details", { className: "token-picker span-2" });
  const summary = el("summary", { textContent: `Choose placeholder token icon (${TOKEN_ICONS.length})` });
  const grid = el("div", { className: "token-picker__grid" });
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
      title: `${icon.label} (${icon.group})`,
      "aria-label": icon.label,
      "aria-pressed": "false",
    });
    btn.append(el("img", { src: icon.path, alt: icon.label, loading: "lazy", width: 48, height: 48 }));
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
  wrap.append(summary, grid);
  return wrap;
}

function openUnitEditor(unit) {
  closeUnitEditor();
  const overlay = el("div", { className: "unit-edit-overlay", id: "unit-edit-overlay" });
  const panel = el("div", { className: "unit-edit-panel" });
  panel.append(el("h3", { textContent: `Edit · ${unit.name}` }));
  const form = el("form", { className: "form-grid" });
  form.append(
    field("Name", "unitName", unit.name || "", { required: "true", maxlength: "64" }),
    field("Level", "unitLevel", String(unit.level ?? 1), {
      type: "number",
      min: "-1",
      max: "20",
      step: "1",
      required: "true",
    }),
    sizeSelect("unitSize", unit.size || "Medium"),
    Object.assign(
      field("AoN statblock URL", "statblockUrl", unit.statblockUrl || "", {
        type: "text",
        placeholder: "Monsters.aspx or NPCs.aspx",
      }),
      { className: "span-2" }
    ),
    Object.assign(
      field("Image URL", "imageUrl", unit.imageUrl || "", { type: "text", placeholder: "https://…" }),
      { className: "span-2" }
    ),
    Object.assign(field("Notes", "unitNotes", unit.notes || "", { maxlength: "500" }), {
      className: "span-2",
    })
  );
  form.insertBefore(tokenIconPicker(form.elements.imageUrl), form.elements.unitNotes.closest("label"));
  const actions = el("div", { className: "row span-2" });
  actions.append(
    el("button", { type: "submit", textContent: "Save changes" }),
    el("button", {
      type: "button",
      className: "secondary",
      textContent: "Cancel",
      onclick: () => closeUnitEditor(),
    })
  );
  form.append(actions);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    setStatus(status, "Saving unit…");
    try {
      await call("updateUnit", {
        unitId: unit.id,
        name: String(data.get("unitName") || "").trim(),
        level: Number(data.get("unitLevel")),
        size: String(data.get("unitSize") || "Medium"),
        notes: String(data.get("unitNotes") || ""),
        statblockUrl: String(data.get("statblockUrl") || "").trim() || null,
        imageUrl: String(data.get("imageUrl") || "").trim() || null,
      });
      closeUnitEditor();
      setStatus(status, "Unit updated.");
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeUnitEditor();
  });
  panel.append(form);
  overlay.append(panel);
  document.body.append(overlay);
  form.elements.unitName?.focus();
}

function portraitMedia(imageUrl, name, level) {
  const media = el("div", { className: "unit-card__media" });
  if (imageUrl) {
    const img = el("img", { src: imageUrl, alt: name || "Art" });
    img.addEventListener("error", () => {
      img.remove();
      media.append(el("span", { className: "unit-card__fallback", textContent: unitInitials(name) }));
    });
    media.append(img);
  } else {
    media.append(el("span", { className: "unit-card__fallback", textContent: unitInitials(name) }));
  }
  if (level != null && level !== "") {
    media.append(el("span", { className: "unit-card__level", textContent: `L${level}` }));
  }
  return media;
}

function renderUnitCard(unit, { editable = true } = {}) {
  const deceased = unit.status === "deceased";
  const card = el("li", {
    className: `unit-card${deceased ? " unit-card--deceased" : ""}`,
  });
  card.append(portraitMedia(unit.imageUrl, unit.name, unit.level));

  const body = el("div", { className: "unit-card__body" });
  body.append(el("h4", { textContent: unit.name }));
  body.append(
    el("p", {
      className: "meta",
      textContent: [
        deceased ? "Deceased" : null,
        `${unit.size || "Medium"} · ${unit.baseSizeFt ?? 5} ft base`,
      ]
        .filter(Boolean)
        .join(" · "),
    })
  );
  if (editable || unit.notes) {
    body.append(el("p", { className: "meta", textContent: unit.notes || "No notes yet." }));
  }
  if (unit.statblockUrl) {
    body.append(
      el("p", { className: "meta" }, [
        el("a", { href: unit.statblockUrl, target: "_blank", rel: "noopener" }, ["Open statblock"]),
      ])
    );
  }
  if (editable && !deceased) {
    const actions = el("div", { className: "unit-card__actions" });
    const editBtn = el("button", { type: "button", className: "quiet", textContent: "Edit" });
    editBtn.addEventListener("click", () => openUnitEditor(unit));
    const deleteBtn = el("button", { type: "button", className: "quiet danger", textContent: "Delete" });
    deleteBtn.addEventListener("click", async () => {
      if (!window.confirm(`Delete ${unit.name}?`)) return;
      setStatus(status, "Deleting unit…");
      try {
        await call("archiveUnit", { unitId: unit.id });
        setStatus(status, "Unit deleted.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    actions.append(editBtn, deleteBtn);
    body.append(actions);
  }
  card.append(body);
  return card;
}

function renderWarleaderCard(warleader) {
  const stats = warleader?.normalizedStats || {};
  const name = stats.name || "Warleader";
  const deceased = Boolean(warleader?.deceased);
  const card = el("li", {
    className: `unit-card unit-card--warleader${deceased ? " unit-card--deceased" : ""}`,
  });
  card.append(portraitMedia(warleader?.imageUrl, name, warleader?.level ?? stats.level));
  const body = el("div", { className: "unit-card__body" });
  body.append(el("h4", { textContent: name }));
  body.append(
    el("p", {
      className: "meta",
      textContent: [
        deceased ? "Deceased" : "Warleader",
        stats.className || classLabel(warleader?.classId),
        warleader?.hasAnimalCompanion ? "animal companion" : null,
      ]
        .filter(Boolean)
        .join(" · "),
    })
  );
  if (warleader?.notes) {
    body.append(el("p", { className: "meta", textContent: warleader.notes }));
  }
  if (warleader?.id) {
    body.append(
      el("p", { className: "meta" }, [
        el(
          "a",
          {
            href: warleaderSheetHref(warleader.id),
            target: "_blank",
            rel: "noopener",
          },
          ["Open statblock"]
        ),
      ])
    );
  }
  card.append(body);
  return card;
}

function sortRosterUnits(units) {
  return units.slice().sort((a, b) => {
    const deadDiff = Number(a.status === "deceased") - Number(b.status === "deceased");
    if (deadDiff) return deadDiff;
    const levelDiff = (b.level ?? 0) - (a.level ?? 0);
    if (levelDiff) return levelDiff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function renderUnitListOnly(host) {
  host.replaceChildren();
  const active = sortRosterUnits(latestUnits.filter((u) => u.status !== "archived"));
  if (!active.length) {
    host.append(
      el("p", {
        className: "meta",
        textContent: "No units yet. Recruit fodder starts here — add a name, level, and optional art.",
      })
    );
    return;
  }
  const list = el("ul", { className: "unit-grid" });
  for (const unit of active) list.append(renderUnitCard(unit));
  host.append(list);
}

function updateImagePreview(preview, url) {
  preview.replaceChildren();
  const trimmed = String(url || "").trim();
  if (!trimmed) {
    preview.append(
      el("span", { className: "unit-card__fallback", textContent: "Preview" }),
      el("p", { className: "meta", textContent: "Paste an image URL to preview art here." })
    );
    return;
  }
  const img = el("img", { src: trimmed, alt: "Unit art preview" });
  img.addEventListener("error", () => {
    preview.replaceChildren(
      el("span", { className: "unit-card__fallback", textContent: "?" }),
      el("p", { className: "meta", textContent: "Couldn’t load that image URL." })
    );
  });
  preview.append(img);
}

function ensureAddUnitForm(army, unitsRoot) {
  let details = unitsRoot.querySelector("#add-unit-panel");
  if (details || army.status === "archived") return details;
  details = el("details", { className: "add-unit-panel", id: "add-unit-panel" });
  details.append(el("summary", { textContent: "+ Add a unit to this roster" }));

  const layout = el("div", { className: "add-unit-layout" });
  const form = el("form", { className: "add-unit-fields", id: "add-unit-form" });
  const preview = el("div", {
    className: "add-unit-preview",
    id: "add-unit-preview",
    "aria-label": "Image preview",
  });
  updateImagePreview(preview, "");

  form.append(
    field("Name", "unitName", "", { required: "true", maxlength: "64", autocomplete: "off" }),
    field("Level", "unitLevel", String(army.level || 1), {
      type: "number",
      min: "-1",
      max: "20",
      step: "1",
      required: "true",
    }),
    sizeSelect("unitSize", "Medium"),
    field("AoN statblock URL", "statblockUrl", "", {
      type: "text",
      placeholder: "Monsters.aspx or NPCs.aspx",
      autocomplete: "off",
    }),
    field("Image URL", "imageUrl", "", {
      type: "text",
      placeholder: "https://…",
      autocomplete: "off",
    }),
    field("Notes", "unitNotes", "", { maxlength: "500", autocomplete: "off" })
  );
  const manual = el("label", { className: "check" });
  const manualBox = el("input", { type: "checkbox", name: "manualEligible" });
  manual.append(manualBox, document.createTextNode(" Manual theme eligibility"));
  const save = el("button", { type: "submit", textContent: "Add to roster" });
  form.append(manual, save);

  const imageInput = form.elements.imageUrl;
  const refreshPreview = () => updateImagePreview(preview, imageInput.value);
  imageInput.addEventListener("input", refreshPreview);
  imageInput.addEventListener("change", refreshPreview);
  form.insertBefore(tokenIconPicker(imageInput, refreshPreview), form.elements.unitNotes.closest("label"));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const unitName = String(data.get("unitName") || "").trim();
    if (!unitName) {
      setStatus(status, "Enter a unit name.", "error");
      return;
    }
    save.disabled = true;
    setStatus(status, "Adding unit…");
    try {
      await call("createUnit", {
        armyId: army.id,
        name: unitName,
        level: Number(data.get("unitLevel")),
        size: String(data.get("unitSize") || "Medium"),
        notes: String(data.get("unitNotes") || ""),
        statblockUrl: String(data.get("statblockUrl") || "").trim() || null,
        imageUrl: String(data.get("imageUrl") || "").trim() || null,
        manualEligible: manualBox.checked,
      });
      form.reset();
      form.elements.unitLevel.value = String(army.level || 1);
      form.elements.unitSize.value = "Medium";
      updateImagePreview(preview, "");
      details.open = false;
      setStatus(status, "Unit added.");
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
    } finally {
      save.disabled = false;
    }
  });

  layout.append(form, preview);
  details.append(layout);
  unitsRoot.append(details);
  return details;
}

function renderUnitsPanel(army) {
  let root = detail.querySelector("#units-root");
  if (!root) {
    root = el("details", { className: "army-section", id: "units-root" });
    const stored = sessionStorage.getItem(sectionKey(army.id, "Roster"));
    root.open = stored == null ? true : stored === "1";
    root.addEventListener("toggle", () => {
      sessionStorage.setItem(sectionKey(army.id, "Roster"), root.open ? "1" : "0");
    });
    const head = el("summary", { className: "army-section__head" });
    const titles = el("div", { className: "army-section__titles" });
    titles.append(
      el("h3", { textContent: "Roster" }),
      el("span", {
        className: "meta",
        textContent: "References only — open the statblock for rules text",
      })
    );
    head.append(titles);
    const body = el("div", { className: "army-section__body" });
    body.append(el("div", { id: "units-list" }));
    root.append(head, body);
    detail.append(root);
  }
  const listHost = root.querySelector("#units-list");
  renderUnitListOnly(listHost);
  ensureAddUnitForm(army, root.querySelector(".army-section__body"));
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
  const preview = el("div", {
    className: "add-unit-preview",
    "aria-label": "Warleader image preview",
  });
  updateImagePreview(preview, imageUrl || "");
  const companion = companionCheck(hasAnimalCompanion);
  idForm.append(idField, imageField, preview, companion.wrap);
  const importBtn = el("button", { type: "submit", textContent: "Import by ID" });
  idForm.append(importBtn);

  const imageInput = idForm.elements.imageUrl;
  const refreshPreview = () => updateImagePreview(preview, imageInput.value);
  imageInput.addEventListener("input", refreshPreview);
  imageInput.addEventListener("change", refreshPreview);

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
    setStatus(status, "Fetching Pathbuilder export…");
    pasteBox.hidden = true;
    try {
      await call("importWarleader", {
        armyId: army.id,
        pathbuilderJsonId: idForm.pathbuilderJsonId.value.trim(),
        importMode: "fetch",
        ...importExtras(),
      });
      setStatus(status, "Imported.");
    } catch (error) {
      if (isPathbuilderFetchFailed(error)) {
        pasteBox.hidden = false;
        setStatus(status, "Fetch failed — paste the Export JSON below.", "error");
      } else {
        setStatus(status, friendlyError(error), "error");
      }
    }
  });

  pasteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setStatus(status, "Importing pasted export…");
    try {
      await call("importWarleader", {
        armyId: army.id,
        pathbuilderJsonId: idForm.pathbuilderJsonId.value.trim(),
        importMode: "paste",
        exportJson: pasteArea.value,
        ...importExtras(),
      });
      pasteBox.hidden = true;
      setStatus(status, "Imported from paste.");
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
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
      setStatus(status, "Name and PDF are required.", "error");
      return;
    }
    setStatus(status, "Creating PDF-only warleader…");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Sign in required.");
      const created = await call("createPdfOnlyWarleader", {
        armyId: army.id,
        name,
        ...importExtras(),
      });
      await uploadWarleaderPdf(user.uid, created.warleaderId, file);
      setStatus(status, "PDF-only warleader created.");
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
    }
  });
  pdfOnly.append(pdfForm);

  wrap.append(idForm, pasteBox, pdfOnly);
  return wrap;
}

function sectionKey(armyId, title) {
  return `warpath.armySection.${armyId}.${title}`;
}

function section(armyId, title, eyebrow, bodyChildren, { openByDefault = true } = {}) {
  const root = el("details", { className: "army-section" });
  const stored = sessionStorage.getItem(sectionKey(armyId, title));
  root.open = stored == null ? openByDefault : stored === "1";
  root.addEventListener("toggle", () => {
    sessionStorage.setItem(sectionKey(armyId, title), root.open ? "1" : "0");
  });
  const head = el("summary", { className: "army-section__head" });
  const titles = el("div", { className: "army-section__titles" });
  titles.append(el("h3", { textContent: title }));
  if (eyebrow) titles.append(el("span", { className: "meta", textContent: eyebrow }));
  head.append(titles);
  const body = el("div", { className: "army-section__body" });
  for (const child of bodyChildren) if (child) body.append(child);
  root.append(head, body);
  return root;
}

function renderHero(army) {
  const artColor = "#6b5b4a";
  const hero = el("div", { className: "army-hero" });
  const top = el("div", { className: "army-hero__top" });
  top.append(
    el("div", {
      className: "token-swatch",
      style: `width:64px;height:64px;border-radius:50%;background:${artColor};flex-shrink:0;border:1px solid rgba(255,255,255,0.12);`,
      title: "Theme color",
    })
  );
  const identity = el("div", {});
  identity.append(el("h2", { textContent: army.name || "Unnamed army" }));
  identity.append(
    el("p", {
      className: "meta",
      textContent: `Level ${army.level} · ${army.status} · ${themeLabel(army.themeId)} · ${classLabel(army.rolledClassId)}`,
    })
  );
  if (army.status !== "archived") {
    const nameForm = el("form", { className: "army-name-form" });
    nameForm.append(
      field("Army name", "armyName", army.name === "Unnamed army" ? "" : army.name || "", {
        maxlength: "48",
        required: "true",
        placeholder: "Name this army",
        autocomplete: "off",
      })
    );
    nameForm.append(el("button", { type: "submit", className: "secondary", textContent: "Save name" }));
    nameForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const nextName = String(new FormData(nameForm).get("armyName") || "").trim();
      if (!nextName) return;
      setStatus(status, "Saving name…");
      try {
        await call("renameArmy", { armyId: army.id, name: nextName });
        setStatus(status, "Name saved.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    identity.append(nameForm);
  }
  top.append(identity);
  hero.append(top);

  const seed = el("div", { className: "army-hero__seed" });
  seed.append(
    el("p", {
      className: "meta",
      textContent: army.themeId
        ? `Seed locked: ${themeLabel(army.themeId)} · ${classLabel(army.rolledClassId)}. Warleader import must match.`
        : "Roll a theme and class seed to start this army.",
    })
  );
  const seedRow = el("div", { className: "row" });
  if (!army.themeId) {
    const rollBtn = el("button", { type: "button", textContent: "Roll theme & class" });
    rollBtn.addEventListener("click", async () => {
      setStatus(status, "Rolling…");
      try {
        await call("rollArmySeed", { armyId: army.id });
        setStatus(status, "Rolled.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    seedRow.append(rollBtn);
  } else if (army.status !== "archived") {
    const rerollBtn = el("button", {
      type: "button",
      className: "secondary",
      textContent: "Roll again",
    });
    rerollBtn.addEventListener("click", async () => {
      setStatus(status, "Rolling again…");
      try {
        await call("rerollArmySeed", { armyId: army.id });
        setStatus(status, "Rerolled. Import warleader again if needed.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    seedRow.append(rerollBtn);
  }
  if ((army.rollHistory || []).length) {
    const hist = el("details");
    hist.append(el("summary", { textContent: `Roll history (${army.rollHistory.length})` }));
    const list = el("ol");
    for (const roll of army.rollHistory) {
      list.append(
        el("li", {
          textContent: `d20=${roll.themeRoll} ${roll.themeName} · d12=${roll.classRoll} ${roll.className}`,
        })
      );
    }
    hist.append(list);
    seedRow.append(hist);
  }
  if (seedRow.childNodes.length) seed.append(seedRow);
  hero.append(seed);
  return hero;
}

async function renderDetail(army) {
  detail.replaceChildren();
  closeUnitEditor();
  detail.append(renderHero(army));

  const wlBody = [];
  if (army.themeId && army.status !== "archived" && !army.warleaderId) {
    wlBody.push(renderWarleaderImport(army));
  }
  if (army.warleaderId) {
    const wlSnap = await getDoc(doc(db, "warleaders", army.warleaderId));
    if (wlSnap.exists()) {
      const wlData = wlSnap.data();
      const warleaderStats = wlData.normalizedStats;
      const warleaderImageUrl = wlData.imageUrl || "";
      const warleaderNotes = wlData.notes || "";
      const hasAnimalCompanion = Boolean(wlData.hasAnimalCompanion);
      const hasPdf = Boolean(wlData.sheetPdfPath);
      wlBody.push(
        renderStatPanel(warleaderStats, {
          sheetHref: warleaderSheetHref(army.warleaderId),
          hasPdf,
          notes: warleaderNotes,
        })
      );
      if (hasAnimalCompanion) {
        wlBody.push(
          el("p", { className: "meta", textContent: "Animal companion: yes" })
        );
      }
      if (army.status !== "archived") {
        wlBody.push(renderPdfAttach(army, army.warleaderId, { hasPdf }));
      }
      if (army.status !== "archived") {
        const optionsForm = el("form", { className: "stack" });
        const artField = field("Image URL (optional)", "imageUrl", warleaderImageUrl, {
          type: "text",
          placeholder: "https://…",
          autocomplete: "off",
        });
        const artPreview = el("div", {
          className: "add-unit-preview",
          "aria-label": "Warleader image preview",
        });
        updateImagePreview(artPreview, warleaderImageUrl);
        const artInput = artField.querySelector("input");
        const refreshArt = () => updateImagePreview(artPreview, artInput.value);
        artInput.addEventListener("input", refreshArt);
        artInput.addEventListener("change", refreshArt);
        const companion = companionCheck(hasAnimalCompanion);
        const notesLabel = el("label", { textContent: "Notes " });
        const notesArea = el("textarea", {
          name: "notes",
          rows: "3",
          maxlength: "500",
          placeholder: "Lore, personality, table reminders…",
        });
        notesArea.value = warleaderNotes;
        notesLabel.append(notesArea);
        optionsForm.append(
          artField,
          artPreview,
          companion.wrap,
          notesLabel,
          el("button", {
            type: "submit",
            className: "secondary",
            textContent: "Save warleader options",
          })
        );
        optionsForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          setStatus(status, "Saving warleader options…");
          try {
            await call("updateWarleaderManual", {
              warleaderId: army.warleaderId,
              imageUrl: String(artInput.value || "").trim() || null,
              hasAnimalCompanion: companion.box.checked,
              notes: notesArea.value,
              manualOverrides: warleaderStats.manualOverrides || {},
            });
            setStatus(status, "Warleader options saved.");
          } catch (error) {
            setStatus(status, friendlyError(error), "error");
          }
        });
        wlBody.push(optionsForm);

        const reimport = el("details");
        reimport.append(el("summary", { textContent: "Re-import warleader" }));
        reimport.append(
          renderWarleaderImport(army, {
            imageUrl: warleaderImageUrl,
            hasAnimalCompanion,
          })
        );
        wlBody.push(reimport);
        const manual = el("details");
        manual.append(el("summary", { textContent: "Tune missing fields & skill modifiers" }));
        const manualForm = el("form", { className: "form-grid" });
        manualForm.append(
          field("Weapons note", "weaponsNote", warleaderStats.manualOverrides?.weaponsNote || ""),
          field("Skills note", "skillsNote", warleaderStats.manualOverrides?.skillsNote || ""),
          field("AC override", "ac", warleaderStats.manualOverrides?.ac ?? "", {
            type: "number",
            step: "1",
          }),
          field("Nature", "nature", warleaderStats.skills?.nature?.modifier ?? "", {
            type: "number",
            step: "1",
          }),
          field("Society", "society", warleaderStats.skills?.society?.modifier ?? "", {
            type: "number",
            step: "1",
          }),
          field("Deception", "deception", warleaderStats.skills?.deception?.modifier ?? "", {
            type: "number",
            step: "1",
          }),
          field("Diplomacy", "diplomacy", warleaderStats.skills?.diplomacy?.modifier ?? "", {
            type: "number",
            step: "1",
          }),
          field("Intimidation", "intimidation", warleaderStats.skills?.intimidation?.modifier ?? "", {
            type: "number",
            step: "1",
          }),
          field("Survival", "survival", warleaderStats.skills?.survival?.modifier ?? "", {
            type: "number",
            step: "1",
          })
        );
        const saveManual = el("button", {
          type: "submit",
          className: "secondary",
          textContent: "Save warleader tweaks",
        });
        const saveWrap = el("div", { className: "row span-2" });
        saveWrap.append(saveManual);
        manualForm.append(saveWrap);
        manualForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          const data = new FormData(manualForm);
          const overrides = {
            weaponsNote: String(data.get("weaponsNote") || "").trim(),
            skillsNote: String(data.get("skillsNote") || "").trim(),
            ac: data.get("ac") === "" || data.get("ac") == null ? "" : Number(data.get("ac")),
            skillModifiers: {},
          };
          for (const skill of ["nature", "society", "deception", "diplomacy", "intimidation", "survival"]) {
            const value = data.get(skill);
            if (value !== "" && value != null) overrides.skillModifiers[skill] = Number(value);
          }
          setStatus(status, "Saving…");
          try {
            await call("updateWarleaderManual", {
              warleaderId: army.warleaderId,
              manualOverrides: overrides,
            });
            setStatus(status, "Saved.");
          } catch (error) {
            setStatus(status, friendlyError(error), "error");
          }
        });
        manual.append(manualForm);
        wlBody.push(manual);
      }
    } else {
      wlBody.push(renderStatPanel(null));
    }
  } else if (!army.themeId) {
    wlBody.push(
      el("p", {
        className: "meta",
        textContent: "Roll a seed in the header first, then import a Pathbuilder warleader.",
      })
    );
  }
  detail.append(section(army.id, "Warleader", "Pathbuilder import", wlBody));

  renderUnitsPanel(army);
  const unitsRoot = detail.querySelector("#units-root");
  if (unitsRoot) detail.append(unitsRoot);

  if (army.warleaderId && army.status === "draft") {
    const ready = section(army.id, "Ready check", "Lobby selection", [
      el("p", {
        className: "meta",
        textContent: "When the warleader looks right, mark this army ready so it can join a room.",
      }),
    ]);
    const readyBtn = el("button", { type: "button", textContent: "Mark army ready" });
    readyBtn.addEventListener("click", async () => {
      setStatus(status, "Marking ready…");
      try {
        await call("markArmyReady", { armyId: army.id });
        setStatus(status, "Army ready.");
      } catch (error) {
        setStatus(status, friendlyError(error), "error");
      }
    });
    ready.querySelector(".army-section__body").append(readyBtn);
    detail.append(ready);
  }
}

function addUnitFormDirty() {
  const form = detail.querySelector("#add-unit-form");
  if (!form) return false;
  const active = document.activeElement;
  if (active && form.contains(active)) return true;
  const data = new FormData(form);
  return Boolean(
    String(data.get("unitName") || "").trim() ||
      String(data.get("unitNotes") || "").trim() ||
      String(data.get("statblockUrl") || "").trim() ||
      String(data.get("imageUrl") || "").trim()
  );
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
        setStatus(status, friendlyError(error), "error");
      }
    },
    (error) => setStatus(status, friendlyError(error), "error")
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
    if (armyUnsub) armyUnsub();
    armyUnsub = onSnapshot(
      doc(db, "armies", armyId),
      async (snapshot) => {
        if (!snapshot.exists()) {
          detail.textContent = "Army not found.";
          return;
        }
        const army = { id: snapshot.id, ...snapshot.data() };
        if (army.ownerUid !== user.uid) {
          detail.textContent = "That army is not yours.";
          return;
        }
        latestArmy = army;
        watchUnits(armyId, user);
        try {
          if (addUnitFormDirty() && detail.querySelector("#units-root")) {
            renderUnitsPanel(army);
          } else {
            await renderDetail(army);
          }
        } catch (error) {
          setStatus(status, friendlyError(error), "error");
        }
      },
      (error) => setStatus(status, friendlyError(error), "error")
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

  const paintList = () => {
    try {
      renderArmyOverviewList();
    } catch (error) {
      setStatus(status, friendlyError(error), "error");
    }
  };

  listUnsubs.push(
    onSnapshot(
      query(collection(db, "armies"), where("ownerUid", "==", user.uid)),
      (snapshot) => {
        listArmies = snapshot.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
        paintList();
      },
      (error) => setStatus(status, friendlyError(error), "error")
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
      (error) => setStatus(status, friendlyError(error), "error")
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
      (error) => setStatus(status, friendlyError(error), "error")
    )
  );
});

function renderArmyOverviewList() {
  if (!armyList) return;
  if (!listArmies.length) {
    armyList.textContent = "No armies yet.";
    return;
  }
  armyList.replaceChildren();
  const stack = el("div", { className: "army-overview-list" });
  const armies = listArmies.slice().sort((a, b) => (b.revision || 0) - (a.revision || 0));
  for (const army of armies) {
    const card = el("article", { className: "army-overview" });
    const head = el("div", { className: "army-overview__head" });
    const title = el("a", { href: `/armies/?id=${army.id}`, className: "army-overview__title" });
    title.append(el("h3", { textContent: army.name || "Untitled army" }));
    head.append(title);
    head.append(
      el("p", {
        className: "meta",
        textContent: `L${army.level} · ${army.status} · ${themeLabel(army.themeId)} / ${classLabel(army.rolledClassId)}`,
      })
    );
    card.append(head);

    const wl = army.warleaderId ? listWarleaders.get(army.warleaderId) : null;
    const units = sortRosterUnits(listUnitsByArmy.get(army.id) || []);
    const roster = el("ul", { className: "unit-grid unit-grid--compact army-overview__roster" });
    if (wl) roster.append(renderWarleaderCard(wl));
    for (const unit of units) roster.append(renderUnitCard(unit, { editable: false }));
    if (!wl && !units.length) {
      card.append(
        el("p", {
          className: "meta",
          textContent: "No warleader or units yet.",
        })
      );
    } else {
      card.append(roster);
    }

    const open = el("p", { className: "army-overview__open" });
    open.append(el("a", { href: `/armies/?id=${army.id}`, textContent: "Open army →" }));
    card.append(open);
    stack.append(card);
  }
  armyList.append(stack);
}
