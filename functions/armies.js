"use strict";

const { randomInt } = require("crypto");
const { readFileSync } = require("fs");
const path = require("path");
const { DomainError, validateCreatureLevel, validateLevel } = require("./domain");

const FIXTURES = path.join(__dirname, "fixtures");
const THEMES = JSON.parse(readFileSync(path.join(FIXTURES, "themes.json"), "utf8"));
const CATALOG_DIR = path.join(FIXTURES, "catalog");
const CATALOG_INDEX = JSON.parse(readFileSync(path.join(CATALOG_DIR, "index.json"), "utf8"));
const PATHBUILDER_SAMPLE = JSON.parse(
  readFileSync(path.join(FIXTURES, "pathbuilder-sample.json"), "utf8")
);

const PATHBUILDER_HOST = "pathbuilder2e.com";
const PATHBUILDER_ID_MAX = 999999999;
const PATHBUILDER_PASTE_MAX = 400000;
const ARMY_NAME_MAX = 48;
const UNIT_NAME_MAX = 64;
const UNIT_NOTES_MAX = 500;
const IMAGE_URL_MAX = 300;
const ARMY_STATUSES = new Set(["draft", "ready", "archived"]);
const VARIANTS = new Set(["normal", "weak", "elite"]);
const UNIT_STATUSES = new Set(["active", "archived", "deceased"]);

const THEME_BY_ROLL = new Map(THEMES.themes.map((theme) => [theme.roll, theme]));
const THEME_BY_ID = new Map(THEMES.themes.map((theme) => [theme.id, theme]));
const CLASS_BY_ROLL = new Map(THEMES.classes.map((klass) => [klass.roll, klass]));
const CLASS_BY_ID = new Map(THEMES.classes.map((klass) => [klass.id, klass]));
const CLASS_BY_NAME = new Map(
  THEMES.classes.map((klass) => [klass.name.toLowerCase(), klass])
);

function loadCatalog() {
  const creatures = {};
  for (const file of CATALOG_INDEX.creatures) {
    const entry = JSON.parse(readFileSync(path.join(CATALOG_DIR, file), "utf8"));
    creatures[entry.id] = entry;
  }
  return {
    schemaVersion: CATALOG_INDEX.schemaVersion,
    catalogVersion: CATALOG_INDEX.catalogVersion,
    creatures,
  };
}

const CATALOG = loadCatalog();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sanitizeArmyName(raw) {
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "Army name is required.");
  }
  if (/[\u0000-\u001F\u007F]/.test(raw)) {
    throw new DomainError("invalid-argument", "Army name must be plain text.");
  }
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > ARMY_NAME_MAX) {
    throw new DomainError(
      "invalid-argument",
      `Army name must be 1–${ARMY_NAME_MAX} characters.`
    );
  }
  return name;
}

function assertArmyId(armyId) {
  if (typeof armyId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(armyId)) {
    throw new DomainError("invalid-argument", "armyId is not valid.");
  }
  return armyId;
}

function assertWarleaderId(warleaderId) {
  if (typeof warleaderId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(warleaderId)) {
    throw new DomainError("invalid-argument", "warleaderId is not valid.");
  }
  return warleaderId;
}

/** Owner-scoped PDF object path written by the client after upload. */
function assertOwnerSheetPdfPath(ownerUid, warleaderId, path) {
  if (typeof path !== "string" || !path) {
    throw new DomainError("invalid-argument", "PDF path is required.");
  }
  const expected = `warleaderSheets/${ownerUid}/${warleaderId}.pdf`;
  if (path !== expected) {
    throw new DomainError("invalid-argument", "PDF path does not match this warleader.");
  }
  return path;
}

function buildPdfOnlyNormalized({ name, className, level }) {
  return {
    source: "pdf",
    name,
    className,
    level,
    ancestry: null,
    heritage: null,
    background: null,
    sizeName: null,
    abilities: { str: null, dex: null, con: null, int: null, wis: null, cha: null },
    ac: null,
    hp: null,
    speed: null,
    perceptionProf: null,
    fortitudeProf: null,
    reflexProf: null,
    willProf: null,
    skillProficiencies: {},
    skills: {},
    missingSkillModifiers: true,
    weapons: [],
    armor: [],
    feats: [],
    missingFields: ["weapons", "ac", "speed", "hp"],
    manualOverrides: {},
    importSource: "pdf",
  };
}

function assertUnitId(unitId) {
  if (typeof unitId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(unitId)) {
    throw new DomainError("invalid-argument", "unitId is not valid.");
  }
  return unitId;
}

function sanitizeUnitName(raw) {
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "Unit name is required.");
  }
  if (/[\u0000-\u001F\u007F]/.test(raw)) {
    throw new DomainError("invalid-argument", "Unit name must be plain text.");
  }
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > UNIT_NAME_MAX) {
    throw new DomainError(
      "invalid-argument",
      `Unit name must be 1–${UNIT_NAME_MAX} characters.`
    );
  }
  return name;
}

function sanitizeUnitNotes(raw) {
  if (raw == null || raw === "") return "";
  if (typeof raw !== "string" || /[\u0000-\u001F\u007F]/.test(raw)) {
    throw new DomainError("invalid-argument", "Notes must be plain text.");
  }
  const notes = raw.trim().replace(/\s+/g, " ");
  if (notes.length > UNIT_NOTES_MAX) {
    throw new DomainError("invalid-argument", `Notes must be ≤${UNIT_NOTES_MAX} characters.`);
  }
  return notes;
}

/** AoN pages allowed as unit statblock links (references only — not scraped). */
const STATBLOCK_PAGES = new Set(["monsters.aspx", "npcs.aspx"]);

function isAoNFlag(value) {
  return /^(1|true|yes)$/i.test(String(value || "").trim());
}

/** Keep Weak/Elite (+ NoRedirect) so AoN opens the adjusted block. */
function normalizeStatblockUrl(raw, variant = null) {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "statblockUrl must be a string.");
  }
  const text = raw.trim();
  if (!text) return null;
  // Allow bare numeric AoN monster ids.
  if (/^\d{1,7}$/.test(text)) {
    return applyStatblockVariant(`https://2e.aonprd.com/Monsters.aspx?ID=${text}`, variant);
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new DomainError(
      "invalid-argument",
      "Statblock must be an AoN Monsters or NPCs URL (or leave blank)."
    );
  }
  const host = parsed.hostname.replace(/^www\./, "");
  if (host !== "2e.aonprd.com") {
    throw new DomainError("invalid-argument", "Only 2e.aonprd.com statblock URLs are accepted.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new DomainError("invalid-argument", "Statblock URL must be http(s).");
  }
  const page = parsed.pathname.split("/").pop()?.toLowerCase() || "";
  if (!STATBLOCK_PAGES.has(page)) {
    throw new DomainError(
      "invalid-argument",
      "Statblock must be an AoN Monsters.aspx or NPCs.aspx?ID=… link (or leave blank)."
    );
  }
  const idParam = parsed.searchParams.get("ID");
  if (!idParam || !/^\d+$/.test(idParam)) {
    throw new DomainError("invalid-argument", "AoN URL must include a numeric ID.");
  }
  const canonicalPage = page === "npcs.aspx" ? "NPCs.aspx" : "Monsters.aspx";
  const fromUrl = isAoNFlag(parsed.searchParams.get("Elite"))
    ? "elite"
    : isAoNFlag(parsed.searchParams.get("Weak"))
      ? "weak"
      : "normal";
  const effective =
    variant === "weak" || variant === "elite" ? variant : fromUrl;
  const params = new URLSearchParams();
  params.set("ID", idParam);
  if (effective === "elite") {
    params.set("Elite", "true");
    params.set("NoRedirect", "1");
  } else if (effective === "weak") {
    params.set("Weak", "true");
    params.set("NoRedirect", "1");
  }
  return `https://2e.aonprd.com/${canonicalPage}?${params.toString()}`;
}

function applyStatblockVariant(url, variant) {
  if (!url) return null;
  if (!variant || variant === "normal") return url;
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

function normalizeImageUrl(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "imageUrl must be a string.");
  }
  const text = raw.trim();
  if (text.length > IMAGE_URL_MAX) {
    throw new DomainError("invalid-argument", "imageUrl is too long.");
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new DomainError("invalid-argument", "imageUrl must be a valid https URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new DomainError("invalid-argument", "imageUrl must use https.");
  }
  return parsed.toString();
}

function sanitizeThemeTags(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new DomainError("invalid-argument", "themeTags must be an array of strings.");
  }
  if (raw.length > 12) {
    throw new DomainError("invalid-argument", "Too many theme tags.");
  }
  return raw.map((tag) => {
    if (typeof tag !== "string" || /[\u0000-\u001F\u007F]/.test(tag)) {
      throw new DomainError("invalid-argument", "themeTags must be plain text.");
    }
    const text = tag.trim().toLowerCase().replace(/\s+/g, "-");
    if (!text || text.length > 40) {
      throw new DomainError("invalid-argument", "Each theme tag must be 1–40 characters.");
    }
    return text;
  });
}

/** PF2e size category → token face in feet (mini footprint on the table). */
const UNIT_SIZE_FT = {
  Tiny: 2.5,
  Small: 5,
  Medium: 5,
  Large: 10,
  Huge: 15,
  Gargantuan: 20,
};

function resolveUnitSize(size, baseSizeFt) {
  if (typeof size === "string" && UNIT_SIZE_FT[size] != null) {
    return { size, baseSizeFt: UNIT_SIZE_FT[size] };
  }
  if (typeof baseSizeFt === "number" && Number.isFinite(baseSizeFt)) {
    const match = Object.entries(UNIT_SIZE_FT).find(([, ft]) => ft === baseSizeFt);
    if (match) return { size: match[0], baseSizeFt };
  }
  return { size: "Medium", baseSizeFt: 5 };
}

function buildUnit({
  ownerUid,
  armyId = null,
  name,
  level,
  notes,
  statblockUrl,
  imageUrl,
  size,
  baseSizeFt,
  variant,
  themeTags,
  manualEligible,
  requireArmyId = true,
}) {
  if (requireArmyId || armyId != null) assertArmyId(armyId);
  const unitVariant = variant || "normal";
  if (!VARIANTS.has(unitVariant)) {
    throw new DomainError("invalid-argument", "variant must be normal, weak, or elite.");
  }
  if (unitVariant !== "normal") {
    throw new DomainError(
      "failed-precondition",
      "Weak/elite units are blocked until adjustment rules are finalized."
    );
  }
  if (size != null && typeof size === "string" && UNIT_SIZE_FT[size] == null) {
    throw new DomainError(
      "invalid-argument",
      "size must be Tiny, Small, Medium, Large, Huge, or Gargantuan."
    );
  }
  const footprint = resolveUnitSize(size, baseSizeFt);
  return {
    ownerUid,
    armyId: armyId || null,
    name: sanitizeUnitName(name),
    notes: sanitizeUnitNotes(notes),
    statblockUrl: normalizeStatblockUrl(
      statblockUrl,
      unitVariant === "normal" ? null : unitVariant
    ),
    imageUrl: normalizeImageUrl(imageUrl),
    level: validateCreatureLevel(level),
    size: footprint.size,
    baseSizeFt: footprint.baseSizeFt,
    variant: unitVariant,
    themeTags: sanitizeThemeTags(themeTags),
    manualEligible: Boolean(manualEligible),
    battleHistory: [],
    status: "active",
    revision: 0,
  };
}

function appendInjuryToUnitNotes(existing, injuryNote) {
  const add = String(injuryNote || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!add) return typeof existing === "string" ? existing : "";
  const base = String(existing || "")
    .trim()
    .replace(/\s+/g, " ");
  const merged = base ? `${base} · ${add}` : add;
  return merged.length > UNIT_NOTES_MAX ? merged.slice(0, UNIT_NOTES_MAX) : merged;
}

function markUnitDeceased(unit, { injuryNote } = {}) {
  if (unit.status === "archived") {
    throw new DomainError("failed-precondition", "Archived units cannot be marked deceased.");
  }
  const next = clone(unit);
  if (injuryNote) next.notes = appendInjuryToUnitNotes(next.notes, injuryNote);
  next.status = "deceased";
  next.revision = (next.revision || 0) + 1;
  return next;
}

function applyUnitInjuryNote(unit, injuryNote) {
  if (unit.status === "archived") {
    throw new DomainError("failed-precondition", "Archived units cannot be edited.");
  }
  const next = clone(unit);
  next.notes = appendInjuryToUnitNotes(next.notes, injuryNote);
  next.revision = (next.revision || 0) + 1;
  return next;
}

function patchUnit(unit, patch) {
  if (unit.status === "archived") {
    throw new DomainError("failed-precondition", "Archived units cannot be edited.");
  }
  if (unit.status === "deceased") {
    throw new DomainError("failed-precondition", "Deceased units cannot be edited.");
  }
  const next = clone(unit);
  if (patch.name != null) next.name = sanitizeUnitName(patch.name);
  if (patch.notes != null) next.notes = sanitizeUnitNotes(patch.notes);
  if (patch.statblockUrl !== undefined) {
    next.statblockUrl = normalizeStatblockUrl(
      patch.statblockUrl,
      patch.variant && patch.variant !== "normal" ? patch.variant : null
    );
  }
  if (patch.imageUrl !== undefined) next.imageUrl = normalizeImageUrl(patch.imageUrl);
  if (patch.level != null) next.level = validateCreatureLevel(patch.level);
  if (patch.size != null || patch.baseSizeFt != null) {
    if (patch.size != null && typeof patch.size === "string" && UNIT_SIZE_FT[patch.size] == null) {
      throw new DomainError(
        "invalid-argument",
        "size must be Tiny, Small, Medium, Large, Huge, or Gargantuan."
      );
    }
    const footprint = resolveUnitSize(
      patch.size != null ? patch.size : next.size,
      patch.baseSizeFt != null ? patch.baseSizeFt : next.baseSizeFt
    );
    next.size = footprint.size;
    next.baseSizeFt = footprint.baseSizeFt;
  }
  if (patch.themeTags != null) next.themeTags = sanitizeThemeTags(patch.themeTags);
  if (patch.manualEligible != null) next.manualEligible = Boolean(patch.manualEligible);
  if (patch.variant != null) {
    if (!VARIANTS.has(patch.variant)) {
      throw new DomainError("invalid-argument", "variant must be normal, weak, or elite.");
    }
    if (patch.variant !== "normal") {
      throw new DomainError(
        "failed-precondition",
        "Weak/elite units are blocked until adjustment rules are finalized."
      );
    }
    next.variant = patch.variant;
  }
  next.revision = (next.revision || 0) + 1;
  return next;
}

function archiveUnitDoc(unit) {
  if (unit.status === "archived") {
    throw new DomainError("failed-precondition", "Unit is already archived.");
  }
  const next = clone(unit);
  next.status = "archived";
  next.revision = (next.revision || 0) + 1;
  return next;
}

function applyWarleaderRecovery(warleader, { deceased = false, injuryNote = "" } = {}) {
  const next = clone(warleader);
  if (injuryNote) next.notes = appendInjuryToUnitNotes(next.notes, injuryNote);
  if (deceased) next.deceased = true;
  next.revision = (next.revision || 0) + 1;
  return next;
}

/**
 * Parse a pasted Pathbuilder Export JSON body (string or object).
 * Never trust client-normalized stats — only the raw export shape.
 */
function parsePathbuilderExportBody(raw) {
  let text = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    text = JSON.stringify(raw);
  }
  if (typeof text !== "string") {
    throw new DomainError("invalid-argument", "Paste the Pathbuilder Export JSON text.");
  }
  if (text.length > PATHBUILDER_PASTE_MAX) {
    throw new DomainError("invalid-argument", "Pasted export is too large.");
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DomainError("invalid-argument", "Pasted export is not valid JSON.");
  }
  if (!json || typeof json !== "object" || Array.isArray(json) || !json.build || typeof json.build !== "object") {
    throw new DomainError(
      "invalid-argument",
      'Pathbuilder export must include a top-level "build" object.'
    );
  }
  return json;
}

function parsePathbuilderJsonId(raw) {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    raw = String(raw);
  }
  if (typeof raw !== "string") {
    throw new DomainError("invalid-argument", "Pathbuilder 2e JSON ID is required.");
  }
  const id = raw.trim();
  if (!/^\d{1,9}$/.test(id)) {
    throw new DomainError(
      "invalid-argument",
      "Pathbuilder 2e JSON ID must be a positive number (digits only)."
    );
  }
  const numeric = Number(id);
  if (numeric < 1 || numeric > PATHBUILDER_ID_MAX) {
    throw new DomainError("invalid-argument", "Pathbuilder 2e JSON ID is out of range.");
  }
  return id;
}

function pathbuilderFetchUrl(jsonId) {
  const id = parsePathbuilderJsonId(jsonId);
  return `https://${PATHBUILDER_HOST}/json.php?id=${id}`;
}

function assertPathbuilderUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new DomainError("invalid-argument", "Pathbuilder URL is not valid.");
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== PATHBUILDER_HOST) {
    throw new DomainError("failed-precondition", "Pathbuilder host is not allowlisted.");
  }
  if (parsed.pathname !== "/json.php") {
    throw new DomainError("failed-precondition", "Pathbuilder path is not allowlisted.");
  }
  return parsed;
}

function normalizeClassName(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\?+$/, "?");
}

function findClassByName(name) {
  const key = normalizeClassName(name);
  if (CLASS_BY_NAME.has(key)) return CLASS_BY_NAME.get(key);
  // Allow "Alchemist" to match "Alchemist?" until decided otherwise.
  if (key === "alchemist" && CLASS_BY_NAME.has("alchemist?")) {
    return CLASS_BY_NAME.get("alchemist?");
  }
  return null;
}

function rollSeed(now = Date.now()) {
  const themeRoll = randomInt(1, 21);
  const classRoll = randomInt(1, 13);
  const theme = THEME_BY_ROLL.get(themeRoll);
  const klass = CLASS_BY_ROLL.get(classRoll);
  if (!theme || !klass) {
    throw new DomainError("internal", "Theme/class tables are incomplete.");
  }
  return {
    themeId: theme.id,
    themeName: theme.name,
    themeRoll,
    rolledClassId: klass.id,
    className: klass.name,
    classRoll,
    at: now,
  };
}

function buildArmy({ ownerUid, name, level }) {
  const armyName = sanitizeArmyName(name);
  const armyLevel = validateLevel(level);
  return {
    ownerUid,
    name: armyName,
    level: armyLevel,
    themeId: null,
    rolledClassId: null,
    rollHistory: [],
    warleaderId: null,
    status: "draft",
    revision: 0,
    catalogVersion: CATALOG.catalogVersion,
  };
}

function applyRoll(army, { reroll = false, now = Date.now() } = {}) {
  if (army.status === "archived") {
    throw new DomainError("failed-precondition", "Archived armies cannot be rolled.");
  }
  if (!reroll && army.themeId) {
    throw new DomainError(
      "failed-precondition",
      "This army already has a seed. Use Roll again to append history."
    );
  }
  if (reroll && !army.themeId) {
    throw new DomainError("failed-precondition", "Roll a seed before rolling again.");
  }
  const next = clone(army);
  const entry = rollSeed(now);
  next.themeId = entry.themeId;
  next.rolledClassId = entry.rolledClassId;
  next.rollHistory = [...(next.rollHistory || []), entry];
  next.status = "draft";
  next.warleaderId = null;
  next.revision += 1;
  return { army: next, roll: entry };
}

function renameArmyDoc(army, name) {
  if (army.status === "archived") {
    throw new DomainError("failed-precondition", "Archived armies cannot be renamed.");
  }
  const next = clone(army);
  next.name = sanitizeArmyName(name);
  next.revision += 1;
  return next;
}

function archiveArmyDoc(army) {
  if (army.status === "archived") return army;
  const next = clone(army);
  next.status = "archived";
  next.revision += 1;
  return next;
}

function normalizePathbuilderBuild(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DomainError("invalid-argument", "Pathbuilder response was empty.");
  }
  if (raw.success !== true || !raw.build || typeof raw.build !== "object") {
    throw new DomainError("invalid-argument", "Pathbuilder export was not successful.");
  }
  const build = raw.build;
  const className = typeof build.class === "string" ? build.class.trim() : "";
  if (!className) {
    throw new DomainError("invalid-argument", "Pathbuilder export is missing class.");
  }
  const level = build.level;
  if (!Number.isInteger(level)) {
    throw new DomainError("invalid-argument", "Pathbuilder export is missing level.");
  }
  validateLevel(level);

  const abilities = build.abilities && typeof build.abilities === "object" ? build.abilities : {};
  const attributes =
    build.attributes && typeof build.attributes === "object" ? build.attributes : {};
  const acTotal = build.acTotal && typeof build.acTotal === "object" ? build.acTotal : {};
  const proficiencies =
    build.proficiencies && typeof build.proficiencies === "object" ? build.proficiencies : {};

  const weapons = Array.isArray(build.weapons) ? build.weapons : [];
  const missingFields = [];
  if (!weapons.length) missingFields.push("weapons");
  if (acTotal.acTotal == null) missingFields.push("ac");
  if (attributes.speed == null && attributes.speedBonus == null) missingFields.push("speed");

  const ancestryHp = Number.isInteger(attributes.ancestryhp) ? attributes.ancestryhp : 0;
  const classHp = Number.isInteger(attributes.classhp) ? attributes.classhp : 0;
  const bonusHp = Number.isInteger(attributes.bonushp) ? attributes.bonushp : 0;
  const bonusHpPerLevel = Number.isInteger(attributes.bonushpPerLevel)
    ? attributes.bonushpPerLevel
    : 0;
  // Pathbuilder: HP = ancestry + flat bonus + level × (class HP + Con mod + per-level bonus).
  const conScore = Number.isInteger(abilities.con) ? abilities.con : null;
  const conMod = conScore == null ? 0 : Math.floor((conScore - 10) / 2);
  const computedHp =
    ancestryHp + bonusHp + level * (classHp + conMod + bonusHpPerLevel) || null;
  if (computedHp == null || computedHp <= 0) missingFields.push("hp");

  return {
    source: "pathbuilder",
    name: typeof build.name === "string" ? build.name : "Warleader",
    className,
    level,
    ancestry: typeof build.ancestry === "string" ? build.ancestry : null,
    heritage: typeof build.heritage === "string" ? build.heritage : null,
    background: typeof build.background === "string" ? build.background : null,
    sizeName: typeof build.sizeName === "string" ? build.sizeName : null,
    abilities: {
      str: abilities.str ?? null,
      dex: abilities.dex ?? null,
      con: abilities.con ?? null,
      int: abilities.int ?? null,
      wis: abilities.wis ?? null,
      cha: abilities.cha ?? null,
    },
    ac: acTotal.acTotal ?? null,
    hp: computedHp,
    speed: (attributes.speed || 0) + (attributes.speedBonus || 0) || null,
    perceptionProf: proficiencies.perception ?? null,
    fortitudeProf: proficiencies.fortitude ?? null,
    reflexProf: proficiencies.reflex ?? null,
    willProf: proficiencies.will ?? null,
    skillProficiencies: {
      acrobatics: proficiencies.acrobatics ?? null,
      arcana: proficiencies.arcana ?? null,
      athletics: proficiencies.athletics ?? null,
      crafting: proficiencies.crafting ?? null,
      deception: proficiencies.deception ?? null,
      diplomacy: proficiencies.diplomacy ?? null,
      intimidation: proficiencies.intimidation ?? null,
      medicine: proficiencies.medicine ?? null,
      nature: proficiencies.nature ?? null,
      occultism: proficiencies.occultism ?? null,
      performance: proficiencies.performance ?? null,
      religion: proficiencies.religion ?? null,
      society: proficiencies.society ?? null,
      stealth: proficiencies.stealth ?? null,
      survival: proficiencies.survival ?? null,
      thievery: proficiencies.thievery ?? null,
    },
    // Pathbuilder exports proficiency ranks, not full modifiers. Never invent modifiers.
    skills: {},
    missingSkillModifiers: true,
    weapons: weapons.map((weapon) => ({
      name: weapon.name ?? null,
      attack: weapon.attack ?? null,
      damage: weapon.damage ?? null,
      hands: weapon.hands ?? null,
    })),
    armor: Array.isArray(build.armor)
      ? build.armor.map((item) => ({ name: item.name ?? null, qty: item.qty ?? null }))
      : [],
    feats: Array.isArray(build.feats) ? build.feats.map((feat) => feat[0] || null).filter(Boolean) : [],
    missingFields,
    manualOverrides: {},
  };
}

function assertWarleaderMatchesArmy(army, normalized) {
  if (!army.themeId || !army.rolledClassId) {
    throw new DomainError("failed-precondition", "Roll theme and class before importing a warleader.");
  }
  const expectedClass = CLASS_BY_ID.get(army.rolledClassId);
  if (!expectedClass) {
    throw new DomainError("failed-precondition", "Army class roll is unknown.");
  }
  const importedClass = findClassByName(normalized.className);
  if (!importedClass || importedClass.id !== expectedClass.id) {
    throw new DomainError(
      "failed-precondition",
      `Imported class "${normalized.className}" does not match rolled class "${expectedClass.name}".`
    );
  }
  if (normalized.level !== army.level) {
    throw new DomainError(
      "failed-precondition",
      `Imported level ${normalized.level} does not match army level ${army.level}.`
    );
  }
}

function applyManualOverrides(normalized, overrides) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new DomainError("invalid-argument", "manualOverrides must be an object.");
  }
  const next = clone(normalized);
  const allowed = new Set([
    "ac",
    "hp",
    "speed",
    "perceptionProf",
    "fortitudeProf",
    "reflexProf",
    "willProf",
    "weaponsNote",
    "skillsNote",
    "skillModifiers",
  ]);
  const applied = { ...(next.manualOverrides || {}) };
  for (const [key, value] of Object.entries(overrides)) {
    if (!allowed.has(key)) {
      throw new DomainError("invalid-argument", `Manual field "${key}" is not editable.`);
    }
    if (value == null || value === "") {
      delete applied[key];
      continue;
    }
    if (key === "skillModifiers") {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new DomainError("invalid-argument", "skillModifiers must be an object of skill → integer.");
      }
      const skills = { ...(next.skills || {}) };
      for (const [skill, mod] of Object.entries(value)) {
        const skillKey = String(skill).toLowerCase();
        if (mod === "" || mod == null) {
          delete skills[skillKey];
          continue;
        }
        if (!Number.isInteger(mod)) {
          throw new DomainError("invalid-argument", `Skill modifier for ${skillKey} must be an integer.`);
        }
        skills[skillKey] = { modifier: mod };
      }
      next.skills = skills;
      applied.skillModifiers = skills;
      next.missingSkillModifiers = Object.keys(skills).length === 0;
      continue;
    }
    if (["ac", "hp", "speed", "perceptionProf", "fortitudeProf", "reflexProf", "willProf"].includes(key)) {
      if (!Number.isInteger(value)) {
        throw new DomainError("invalid-argument", `${key} must be an integer.`);
      }
      applied[key] = value;
      next[key] = value;
    } else {
      if (typeof value !== "string" || /[\u0000-\u001F\u007F]/.test(value)) {
        throw new DomainError("invalid-argument", `${key} must be plain text.`);
      }
      const text = value.trim().replace(/\s+/g, " ");
      if (text.length > 200) {
        throw new DomainError("invalid-argument", `${key} is too long.`);
      }
      applied[key] = text;
      next[key] = text;
    }
  }
  next.manualOverrides = applied;
  next.missingFields = (next.missingFields || []).filter((field) => {
    if (field === "weapons" && applied.weaponsNote) return false;
    if (field === "ac" && next.ac != null) return false;
    if (field === "hp" && next.hp != null) return false;
    if (field === "speed" && next.speed != null) return false;
    return true;
  });
  return next;
}

function markReady(army, warleader) {
  if (army.status === "archived") {
    throw new DomainError("failed-precondition", "Archived armies cannot be marked ready.");
  }
  if (!army.themeId || !army.rolledClassId) {
    throw new DomainError("failed-precondition", "Roll theme and class before marking ready.");
  }
  if (!army.warleaderId || !warleader) {
    throw new DomainError("failed-precondition", "Import a warleader before marking ready.");
  }
  if (warleader.level !== army.level) {
    throw new DomainError("failed-precondition", "Warleader level does not match the army.");
  }
  const next = clone(army);
  next.status = "ready";
  next.revision += 1;
  return next;
}

function parseAonUrlOrId(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new DomainError("invalid-argument", "Provide an Archives of Nethys URL or catalog id.");
  }
  const text = raw.trim();
  if (/^aon-monster-\d+$/i.test(text) || /^aon-monster-seed-[\w-]+$/i.test(text)) {
    return { kind: "id", id: text.toLowerCase() };
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { kind: "search", query: text.toLowerCase() };
  }
  const host = parsed.hostname.replace(/^www\./, "");
  if (host !== "2e.aonprd.com") {
    throw new DomainError(
      "invalid-argument",
      "Only 2e.aonprd.com monster URLs are accepted as catalog keys."
    );
  }
  const match = /\/Monsters\.aspx$/i.exec(parsed.pathname);
  if (!match) {
    throw new DomainError("invalid-argument", "Use a Monsters.aspx?ID=… Archives of Nethys URL.");
  }
  const idParam = parsed.searchParams.get("ID");
  if (!idParam || !/^\d+$/.test(idParam)) {
    throw new DomainError("invalid-argument", "AoN URL must include a numeric ID.");
  }
  return { kind: "id", id: `aon-monster-${idParam}` };
}

function creatureEligibleForTheme(creature, themeId) {
  const theme = THEME_BY_ID.get(themeId);
  if (!theme) return { eligible: false, reason: "Unknown theme." };
  if (theme.eligibilityMode === "manual") {
    return {
      eligible: null,
      reason: "Theme eligibility is manual for this theme; confirm membership yourself.",
      mode: "manual",
    };
  }
  const traits = (creature.traits || []).map((t) => String(t).toLowerCase());
  const family = String(creature.family || "").toLowerCase();
  const name = String(creature.name || "").toLowerCase();
  const allowTraits = (theme.allowTraits || []).map((t) => t.toLowerCase());
  const allowFamilies = (theme.allowFamilies || []).map((t) => t.toLowerCase());
  const denyTraits = (theme.denyTraits || []).map((t) => t.toLowerCase());
  if (denyTraits.some((t) => traits.includes(t))) {
    return { eligible: false, reason: "Creature has a denied trait for this theme.", mode: "predicates" };
  }
  const traitHit = allowTraits.some((t) => traits.includes(t));
  const familyHit =
    allowFamilies.includes(family) || allowFamilies.some((f) => name.includes(f));
  if (traitHit || familyHit) {
    return { eligible: true, reason: null, mode: "predicates" };
  }
  return { eligible: false, reason: "Creature does not match theme allow-lists.", mode: "predicates" };
}

function resolveCreature({ query, variant = "normal", themeId = null }) {
  if (!VARIANTS.has(variant)) {
    throw new DomainError("invalid-argument", "variant must be normal, weak, or elite.");
  }
  const parsed = parseAonUrlOrId(query);
  let creature = null;
  if (parsed.kind === "id") {
    creature = CATALOG.creatures[parsed.id] || null;
    if (!creature) {
      throw new DomainError(
        "not-found",
        `Catalog has no entry for ${parsed.id}. Add a seed fixture or enter stats manually later.`
      );
    }
  } else {
    const hits = Object.values(CATALOG.creatures).filter((entry) =>
      entry.name.toLowerCase().includes(parsed.query)
    );
    if (hits.length === 0) {
      throw new DomainError(
        "not-found",
        `No catalog creature matches "${query}". Missing catalog id — use an AoN Monsters.aspx?ID= URL or a known seed id.`
      );
    }
    if (hits.length > 1) {
      return {
        matches: hits.map((entry) => ({
          id: entry.id,
          name: entry.name,
          level: entry.level,
          sourceUrl: entry.sourceUrl,
        })),
        creature: null,
        variant,
        variantAvailable: null,
        eligibility: null,
        catalogVersion: CATALOG.catalogVersion,
      };
    }
    creature = hits[0];
  }

  const variantMeta = creature.variants && creature.variants[variant];
  const variantAvailable = Boolean(variantMeta && variantMeta.available);
  if (variant !== "normal" && !variantAvailable) {
    return {
      matches: null,
      creature: clone(creature),
      variant,
      variantAvailable: false,
      variantReason: (variantMeta && variantMeta.reason) || "variant stats unavailable",
      eligibility: themeId ? creatureEligibleForTheme(creature, themeId) : null,
      catalogVersion: CATALOG.catalogVersion,
      blocked: true,
    };
  }

  return {
    matches: null,
    creature: clone(creature),
    variant,
    variantAvailable: true,
    eligibility: themeId ? creatureEligibleForTheme(creature, themeId) : null,
    catalogVersion: CATALOG.catalogVersion,
    blocked: false,
  };
}

function selectArmyForGame(game, army, { uid }) {
  if (!game || typeof game !== "object") {
    throw new DomainError("not-found", "This room does not exist.");
  }
  if (!Array.isArray(game.memberUids) || !game.memberUids.includes(uid)) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }
  if (game.phase && game.phase !== "lobby") {
    throw new DomainError("failed-precondition", "Armies are locked after the lobby.");
  }
  if (!army || army.ownerUid !== uid) {
    throw new DomainError("permission-denied", "That army is not yours.");
  }
  if (army.status !== "ready") {
    throw new DomainError("failed-precondition", "Only ready armies can be selected for a room.");
  }
  if (game.level == null) {
    throw new DomainError("failed-precondition", "Set the room level before selecting an army.");
  }
  if (army.level !== game.level) {
    throw new DomainError(
      "failed-precondition",
      `Army level ${army.level} does not match room level ${game.level}.`
    );
  }
  const next = clone(game);
  if (!next.members[uid]) {
    throw new DomainError("permission-denied", "You are not a member of this room.");
  }
  next.members[uid] = {
    ...next.members[uid],
    armyId: army.id || army.armyId || null,
    armyName: army.name,
    armyLevel: army.level,
    armyThemeId: army.themeId,
    armyClassId: army.rolledClassId,
  };
  next.revision += 1;
  return {
    game: next,
    event: {
      actorUid: uid,
      type: "selectArmy",
      payload: {
        armyId: army.id || army.armyId,
        armyName: army.name,
        armyLevel: army.level,
        themeId: army.themeId,
        classId: army.rolledClassId,
      },
      revision: next.revision,
      visibility: "members",
    },
  };
}

function themeArtRef(themeId) {
  const theme = THEME_BY_ID.get(themeId);
  if (!theme) {
    return { kind: "color", color: "#6b5b4a", label: "Unknown theme" };
  }
  // Optional companion gallery refs by theme id — no scrape; missing falls back.
  const known = {
    "draconic-vanguard": {
      kind: "gallery",
      href: "https://www.warpathplaytest.com/",
      note: "Companion gallery warband art may exist for this theme; use as optional token art ref only.",
    },
  };
  if (known[themeId]) {
    return { ...known[themeId], themeId, themeName: theme.name, color: themeColor(theme.roll) };
  }
  return { kind: "color", color: themeColor(theme.roll), themeId, themeName: theme.name };
}

function themeColor(roll) {
  const palette = [
    "#3d5a45",
    "#6b4c2a",
    "#2f3e4e",
    "#5a3d6b",
    "#2f5a4e",
    "#4a4a4a",
    "#6b5a2a",
    "#6b2a2a",
    "#2a4a6b",
    "#3d6b3d",
    "#4e2f5a",
    "#5a6b8a",
    "#3a3a2a",
    "#4a6b4a",
    "#2a5a3d",
    "#6b5a3d",
    "#5a5a6b",
    "#4a4a3d",
    "#3d4a5a",
    "#4a6b3d",
  ];
  return palette[(roll - 1) % palette.length];
}

function catalogCreatureDocs() {
  return Object.values(CATALOG.creatures).map((creature) => ({
    ...clone(creature),
    catalogVersion: CATALOG.catalogVersion,
  }));
}

module.exports = {
  CATALOG,
  CLASS_BY_ID,
  PATHBUILDER_HOST,
  PATHBUILDER_SAMPLE,
  THEME_BY_ID,
  THEMES,
  applyManualOverrides,
  applyRoll,
  archiveArmyDoc,
  appendInjuryToUnitNotes,
  applyUnitInjuryNote,
  applyWarleaderRecovery,
  archiveUnitDoc,
  assertArmyId,
  assertPathbuilderUrl,
  assertUnitId,
  assertOwnerSheetPdfPath,
  assertWarleaderId,
  assertWarleaderMatchesArmy,
  buildArmy,
  buildPdfOnlyNormalized,
  buildUnit,
  UNIT_SIZE_FT,
  catalogCreatureDocs,
  creatureEligibleForTheme,
  findClassByName,
  markReady,
  markUnitDeceased,
  normalizeImageUrl,
  normalizePathbuilderBuild,
  normalizeStatblockUrl,
  applyStatblockVariant,
  parseAonUrlOrId,
  parsePathbuilderExportBody,
  parsePathbuilderJsonId,
  patchUnit,
  pathbuilderFetchUrl,
  renameArmyDoc,
  resolveCreature,
  rollSeed,
  sanitizeUnitNotes,
  selectArmyForGame,
  themeArtRef,
};
