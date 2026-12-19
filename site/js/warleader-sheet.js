/**
 * Renders a Pathbuilder build snapshot (or PDF-only fallback) into a container.
 */
window.WarpathWarleaderSheet = window.WarpathWarleaderSheet || {};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function profLabel(rank) {
  const n = Number(rank);
  if (!Number.isFinite(n) || n <= 0) return "U";
  if (n <= 2) return "T";
  if (n <= 4) return "E";
  if (n <= 6) return "M";
  return "L";
}

/** Pathbuilder stores proficiency as 0/2/4/6/8 (U/T/E/M/L). */
function profRankBonus(rank) {
  const n = Number(rank);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n <= 2) return 2;
  if (n <= 4) return 4;
  if (n <= 6) return 6;
  return 8;
}

function abilityModifier(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return null;
  return Math.floor((n - 10) / 2);
}

/** Pathbuilder HP = ancestry + flat + level × (class HP + Con mod + per-level bonus). */
function computePathbuilderHp(build, abilities = {}) {
  const attrs = build?.attributes && typeof build.attributes === "object" ? build.attributes : {};
  const level = Number(build?.level);
  if (!Number.isFinite(level) || level < 1) return null;
  const ancestryHp = Number(attrs.ancestryhp || 0);
  const classHp = Number(attrs.classhp || 0);
  const bonusHp = Number(attrs.bonushp || 0);
  const bonusHpPerLevel = Number(attrs.bonushpPerLevel || 0);
  const conMod = abilityModifier(abilities.con ?? build?.abilities?.con) ?? 0;
  const total = ancestryHp + bonusHp + level * (classHp + conMod + bonusHpPerLevel);
  return total > 0 ? total : null;
}

function formatSigned(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  return n >= 0 ? `+${n}` : String(n);
}

const SKILL_ABILITY = {
  perception: "wis",
  fortitude: "con",
  reflex: "dex",
  will: "wis",
  acrobatics: "dex",
  arcana: "int",
  athletics: "str",
  crafting: "int",
  deception: "cha",
  diplomacy: "cha",
  intimidation: "cha",
  medicine: "wis",
  nature: "wis",
  occultism: "int",
  performance: "cha",
  religion: "wis",
  society: "int",
  stealth: "dex",
  survival: "wis",
  thievery: "dex",
};

function itemBonusFromMods(mods, key) {
  if (!mods || typeof mods !== "object") return 0;
  const titled = key[0].toUpperCase() + key.slice(1);
  const entry = mods[titled] || mods[key] || mods[key.toLowerCase()];
  if (!entry || typeof entry !== "object") return 0;
  const bonus = Number(entry["Item Bonus"] ?? entry.itemBonus ?? entry.bonus);
  return Number.isFinite(bonus) ? bonus : 0;
}

/**
 * PF2e modifier from Pathbuilder snapshot:
 * untrained = ability only; trained+ = ability + level + rank(+2/4/6/8) + item.
 * Manual overrides in normalizedStats.skills win when present.
 */
function computeCheckModifier({
  key,
  rank,
  abilities,
  level,
  mods,
  manualSkills,
}) {
  const manual = manualSkills?.[key]?.modifier;
  if (manual != null && manual !== "" && Number.isFinite(Number(manual))) {
    return Number(manual);
  }
  const abilityKey = SKILL_ABILITY[key];
  const abil = abilityKey ? abilityModifier(abilities?.[abilityKey]) : null;
  if (abil == null) return null;
  const rankBonus = profRankBonus(rank);
  const trained = rankBonus > 0;
  const lvl = Number(level);
  const levelPart = trained && Number.isFinite(lvl) ? lvl : 0;
  return abil + levelPart + rankBonus + itemBonusFromMods(mods, key);
}

function checkLabel(name, rank, modifier) {
  return `${escapeHtml(name)} · ${formatSigned(modifier)} (${profLabel(rank)})`;
}

function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

function parseRawExport(rawExportJson) {
  if (!rawExportJson) return null;
  if (typeof rawExportJson === "object") return rawExportJson;
  try {
    return JSON.parse(rawExportJson);
  } catch {
    return null;
  }
}

function buildFromPayload(payload) {
  const raw = parseRawExport(payload.rawExportJson);
  if (raw?.build && typeof raw.build === "object") return raw.build;
  return null;
}

function section(title, bodyHtml, { wide = false } = {}) {
  return `<section class="wl-panel${wide ? " wl-panel--wide" : ""}"><h2>${escapeHtml(title)}</h2>${bodyHtml}</section>`;
}

function listHtml(items) {
  if (!items?.length) return `<p class="wl-muted">None listed.</p>`;
  return `<ul class="wl-list">${items
    .map((item) => `<li>${typeof item === "string" ? item : escapeHtml(item)}</li>`)
    .join("")}</ul>`;
}

function renderAbilities(abilities = {}) {
  const keys = ["str", "dex", "con", "int", "wis", "cha"];
  return `<div class="wl-abilities">${keys
    .map(
      (key) =>
        `<div class="wl-ability"><span>${key}</span><strong>${escapeHtml(abilities[key] ?? "—")}</strong></div>`
    )
    .join("")}</div>`;
}

function renderSkills(profs = {}, { abilities = {}, level = 1, mods = {}, skillMods = {} } = {}) {
  const skills = [
    "acrobatics",
    "arcana",
    "athletics",
    "crafting",
    "deception",
    "diplomacy",
    "intimidation",
    "medicine",
    "nature",
    "occultism",
    "performance",
    "religion",
    "society",
    "stealth",
    "survival",
    "thievery",
  ];
  const items = skills.map((skill) => {
    const rank = profs[skill];
    const mod = computeCheckModifier({
      key: skill,
      rank,
      abilities,
      level,
      mods,
      manualSkills: skillMods,
    });
    const label = skill[0].toUpperCase() + skill.slice(1);
    return checkLabel(label, rank, mod);
  });
  return listHtml(items);
}

function renderWeapons(weapons = []) {
  if (!weapons.length) return `<p class="wl-muted">No weapons in snapshot.</p>`;
  return listHtml(
    weapons.map((w) => {
      const name = escapeHtml(w.name || "Weapon");
      const atk = w.attack != null ? ` · atk ${escapeHtml(w.attack)}` : "";
      const dmg = w.damage != null ? ` · ${escapeHtml(w.damage)}` : "";
      const hands = w.hands != null ? ` · ${escapeHtml(w.hands)}H` : "";
      return `${name}${atk}${dmg}${hands}`;
    })
  );
}

function renderFeats(feats = []) {
  const names = feats
    .map((feat) => (Array.isArray(feat) ? feat[0] : feat))
    .filter(Boolean)
    .map((name) => escapeHtml(name));
  return listHtml(names);
}

function renderSpellCasters(spellCasters = [], focusPoints = 0, focus = {}) {
  const blocks = [];
  if (focusPoints || (focus && Object.keys(focus).length)) {
    blocks.push(`Focus points: ${escapeHtml(focusPoints || 0)}`);
  }
  for (const caster of spellCasters) {
    const name = escapeHtml(caster.name || caster.magicTradition || "Caster");
    const trad = caster.magicTradition ? ` · ${escapeHtml(caster.magicTradition)}` : "";
    const dc = caster.dc != null ? ` · DC ${escapeHtml(caster.dc)}` : "";
    const attack = caster.attack != null ? ` · spell atk ${escapeHtml(caster.attack)}` : "";
    blocks.push(`${name}${trad}${dc}${attack}`);
    const spells = caster.spells || caster.spell || [];
    if (Array.isArray(spells) && spells.length) {
      for (const entry of spells) {
        const list = Array.isArray(entry?.list) ? entry.list : Array.isArray(entry) ? entry : [];
        const level = entry?.spellLevel ?? entry?.level;
        const names = list
          .map((s) => (typeof s === "string" ? s : s?.name))
          .filter(Boolean)
          .map(escapeHtml);
        if (names.length) {
          blocks.push(
            `L${escapeHtml(level ?? "?")}: ${names.join(", ")}`
          );
        }
      }
    }
  }
  if (!blocks.length) return "";
  return section("Magic", listHtml(blocks), { wide: true });
}

function heroHtml(payload, build) {
  const stats = payload.normalizedStats || {};
  const name = build?.name || stats.name || payload.name || "Warleader";
  const className = build?.class || stats.className || payload.className || "—";
  const level = build?.level ?? stats.level ?? payload.level ?? "—";
  const ancestry = [build?.ancestry || stats.ancestry, build?.heritage || stats.heritage]
    .filter(Boolean)
    .join(" · ");
  const background = build?.background || stats.background || "";
  const themeName = payload.themeName || "";
  const imageUrl = payload.imageUrl || "";
  const pdfUrl = payload.sheetPdfUrl || "";

  const actions = [];
  if (pdfUrl) {
    actions.push(
      `<a href="${escapeHtml(pdfUrl)}" target="_blank" rel="noopener">Open PDF sheet</a>`
    );
  }
  if (payload.backHref) {
    actions.push(`<a href="${escapeHtml(payload.backHref)}">${escapeHtml(payload.backLabel || "Back")}</a>`);
  }

  const notes = typeof payload.notes === "string" ? payload.notes.trim() : "";
  return `
    <header class="wl-hero">
      <div class="wl-hero__copy">
        <p class="eyebrow">${escapeHtml(themeName || "Warleader")}</p>
        <h1>${escapeHtml(name)}</h1>
        <p class="wl-hero__meta">${escapeHtml(className)} · Level ${escapeHtml(level)}${
          ancestry ? ` · ${escapeHtml(ancestry)}` : ""
        }${background ? ` · ${escapeHtml(background)}` : ""}</p>
        ${notes ? `<p class="wl-hero__notes">${escapeHtml(notes)}</p>` : ""}
        ${actions.length ? `<div class="wl-hero__actions">${actions.join("")}</div>` : ""}
      </div>
      <div class="wl-portrait" aria-hidden="${imageUrl ? "false" : "true"}">
        ${
          imageUrl
            ? `<img src="${escapeHtml(imageUrl)}" alt="" />`
            : `<span class="wl-portrait__fallback">${escapeHtml(initials(name))}</span>`
        }
      </div>
    </header>`;
}

function renderFromBuild(payload, build) {
  const stats = payload.normalizedStats || {};
  const abilities = build.abilities || stats.abilities || {};
  const attrs = build.attributes || {};
  const acTotal = build.acTotal || {};
  const profs = build.proficiencies || stats.skillProficiencies || {};
  // Prefer live Pathbuilder math over stale normalizedStats.hp from older imports.
  const hp = computePathbuilderHp(build, abilities) ?? stats.hp ?? null;
  const speed = stats.speed ?? (Number(attrs.speed || 0) + Number(attrs.speedBonus || 0) || null);
  const ac = stats.ac ?? acTotal.acTotal ?? null;

  const level = build.level ?? stats.level ?? 1;
  const mods = build.mods && typeof build.mods === "object" ? build.mods : {};
  const checkOpts = {
    abilities,
    level,
    mods,
    manualSkills: stats.skills || {},
  };
  const perMod = computeCheckModifier({ key: "perception", rank: profs.perception, ...checkOpts });
  const fortMod = computeCheckModifier({ key: "fortitude", rank: profs.fortitude, ...checkOpts });
  const refMod = computeCheckModifier({ key: "reflex", rank: profs.reflex, ...checkOpts });
  const willMod = computeCheckModifier({ key: "will", rank: profs.will, ...checkOpts });

  const defense = `
    <div class="wl-stat-row">
      <span class="wl-chip"><strong>AC</strong> ${escapeHtml(ac ?? "—")}</span>
      <span class="wl-chip"><strong>HP</strong> ${escapeHtml(hp ?? "—")}</span>
      <span class="wl-chip"><strong>Speed</strong> ${escapeHtml(speed ?? "—")}</span>
      <span class="wl-chip"><strong>Per</strong> ${escapeHtml(formatSigned(perMod))} (${profLabel(profs.perception)})</span>
      <span class="wl-chip"><strong>Fort</strong> ${escapeHtml(formatSigned(fortMod))} (${profLabel(profs.fortitude)})</span>
      <span class="wl-chip"><strong>Ref</strong> ${escapeHtml(formatSigned(refMod))} (${profLabel(profs.reflex)})</span>
      <span class="wl-chip"><strong>Will</strong> ${escapeHtml(formatSigned(willMod))} (${profLabel(profs.will)})</span>
    </div>`;

  const specials = Array.isArray(build.specials)
    ? build.specials.filter(Boolean).map((s) => escapeHtml(s))
    : [];
  const lores = Array.isArray(build.lores)
    ? build.lores.map((lore) => {
        if (Array.isArray(lore)) {
          // Lore skills use Intelligence.
          const intMod = abilityModifier(abilities.int);
          const rankBonus = profRankBonus(lore[1]);
          const trained = rankBonus > 0;
          const computed =
            intMod == null
              ? null
              : intMod + (trained ? Number(level) || 0 : 0) + rankBonus;
          return checkLabel(lore[0] || "Lore", lore[1], computed);
        }
        return escapeHtml(lore);
      })
    : [];
  const armor = Array.isArray(build.armor)
    ? build.armor.map((a) => escapeHtml(a.name || "Armor"))
    : (stats.armor || []).map((a) => escapeHtml(a.name || "Armor"));

  const magic = renderSpellCasters(build.spellCasters || [], build.focusPoints, build.focus);
  const notes = typeof payload.notes === "string" ? payload.notes.trim() : "";

  return `
    ${heroHtml(payload, build)}
    <div class="wl-grid">
      ${
        notes
          ? section("Notes", `<p class="wl-notes-body">${escapeHtml(notes)}</p>`, { wide: true })
          : ""
      }
      ${section("Defenses", defense)}
      ${section("Abilities", renderAbilities(abilities))}
      ${section("Weapons", renderWeapons(build.weapons || stats.weapons || []))}
      ${section("Armor", listHtml(armor))}
      ${section(
        "Skills",
        renderSkills(profs, {
          abilities,
          level,
          mods,
          skillMods: stats.skills || {},
        }),
        { wide: true }
      )}
      ${section("Feats", renderFeats(build.feats || stats.feats || []), { wide: true })}
      ${specials.length ? section("Specials", listHtml(specials)) : ""}
      ${lores.length ? section("Lore", listHtml(lores)) : ""}
      ${magic}
      ${
        payload.sheetPdfUrl
          ? section(
              "PDF backup",
              `<div class="wl-pdf"><iframe title="Character PDF" src="${escapeHtml(payload.sheetPdfUrl)}"></iframe></div>`,
              { wide: true }
            )
          : ""
      }
    </div>`;
}

function renderPdfOnly(payload) {
  const stats = payload.normalizedStats || {};
  const notes = typeof payload.notes === "string" ? payload.notes.trim() : "";
  return `
    ${heroHtml(payload, null)}
    <div class="wl-grid">
      ${
        notes
          ? section("Notes", `<p class="wl-notes-body">${escapeHtml(notes)}</p>`, { wide: true })
          : ""
      }
      ${section(
        "Snapshot",
        `<p class="wl-muted">No Pathbuilder JSON snapshot. Use the PDF character sheet${
          stats.missingFields?.length ? " and fill missing combat fields on the army." : "."
        }</p>`
      )}
      ${
        payload.sheetPdfUrl
          ? section(
              "Character PDF",
              `<div class="wl-pdf"><iframe title="Character PDF" src="${escapeHtml(payload.sheetPdfUrl)}"></iframe>
               <p><a href="${escapeHtml(payload.sheetPdfUrl)}" target="_blank" rel="noopener">Open PDF in new tab</a></p></div>`,
              { wide: true }
            )
          : section("Character PDF", `<p class="wl-muted">No PDF attached.</p>`, { wide: true })
      }
    </div>`;
}

window.WarpathWarleaderSheet.render = function renderWarleaderSheet(container, payload = {}) {
  if (!container) return;
  const build = buildFromPayload(payload);
  container.innerHTML = build ? renderFromBuild(payload, build) : renderPdfOnly(payload);
};

window.WarpathWarleaderSheet.parseRawExport = parseRawExport;
window.WarpathWarleaderSheet.escapeHtml = escapeHtml;
