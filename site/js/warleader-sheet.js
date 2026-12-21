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

function cleanText(value) {
  const s = String(value ?? "").trim();
  if (!s || /^not set$/i.test(s) || /^none selected$/i.test(s)) return "";
  return s;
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
  piloting: "dex",
  computers: "int",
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

function profBadge(rank) {
  const label = profLabel(rank);
  return `<span class="wl-prof wl-prof--${label.toLowerCase()}">${label}</span>`;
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

function chipListHtml(items) {
  if (!items?.length) return `<p class="wl-muted">None listed.</p>`;
  return `<div class="wl-stat-row">${items
    .map((item) => `<span class="wl-chip">${item}</span>`)
    .join("")}</div>`;
}

function renderAbilities(abilities = {}, keyAbility = "") {
  const keys = ["str", "dex", "con", "int", "wis", "cha"];
  const keyLower = String(keyAbility || "").toLowerCase();
  return `<div class="wl-abilities">${keys
    .map((key) => {
      const score = abilities[key];
      const mod = abilityModifier(score);
      const isKey = key === keyLower;
      return `<div class="wl-ability${isKey ? " wl-ability--key" : ""}">
        <span>${key}${isKey ? " ★" : ""}</span>
        <strong>${escapeHtml(formatSigned(mod))}</strong>
        <small>${escapeHtml(score ?? "—")}</small>
      </div>`;
    })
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
  for (const extra of ["piloting", "computers"]) {
    if (Number(profs[extra]) > 0) skills.push(extra);
  }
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
    const trained = profRankBonus(rank) > 0;
    return `<div class="wl-skill${trained ? " wl-skill--trained" : ""}">
      <span class="wl-skill__name">${escapeHtml(label)}</span>
      <span class="wl-skill__val">${escapeHtml(formatSigned(mod))} ${profBadge(rank)}</span>
    </div>`;
  });
  return `<div class="wl-skill-grid">${items.join("")}</div>`;
}

function strikingDiceCount(strRune) {
  const s = String(strRune || "").toLowerCase();
  if (s === "majorstriking" || s === "major striking") return 4;
  if (s === "greaterstriking" || s === "greater striking") return 3;
  if (s === "striking") return 2;
  return 1;
}

function formatWeaponDamage(w) {
  if (w.damage != null && String(w.damage).trim()) {
    return String(w.damage).trim();
  }
  const parts = [];
  if (w.die) {
    const rawDie = String(w.die).trim();
    const dieMatch = rawDie.match(/^(\d*)d(\d+)$/i);
    if (dieMatch) {
      const baseCount = dieMatch[1] ? Number(dieMatch[1]) : 1;
      const faces = dieMatch[2];
      const count = Math.max(baseCount, strikingDiceCount(w.str));
      parts.push(`${count}d${faces}`);
    } else {
      parts.push(rawDie);
    }
  }
  const bonus = Number(w.damageBonus);
  if (Number.isFinite(bonus) && bonus !== 0) {
    parts.push(bonus > 0 ? `+ ${bonus}` : `- ${Math.abs(bonus)}`);
  }
  if (w.damageType) {
    parts.push(String(w.damageType).trim());
  }
  let main = parts.join(" ");
  if (Array.isArray(w.extraDamage) && w.extraDamage.length) {
    const extras = w.extraDamage.map((e) => String(e || "").trim()).filter(Boolean);
    if (extras.length) {
      main = main ? `${main} + ${extras.join(" + ")}` : extras.join(" + ");
    }
  }
  return main;
}

function formatRuneLabel(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  return s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

function renderWeapons(weapons = []) {
  if (!weapons.length) return `<p class="wl-muted">No weapons in snapshot.</p>`;
  const rows = weapons.map((w) => {
    const title = cleanText(w.display) || cleanText(w.name) || "Weapon";
    const atkNum = Number(w.attack);
    const hasAtk = w.attack != null && w.attack !== "" && Number.isFinite(atkNum);
    const atkBadge = hasAtk
      ? `<span class="wl-atk-badge"><strong>ATK</strong> ${escapeHtml(formatSigned(atkNum))}</span>`
      : "";
    const dmgText = formatWeaponDamage(w);
    const dmgBadge = dmgText
      ? `<span class="wl-dmg-badge"><strong>DMG</strong> ${escapeHtml(dmgText)}</span>`
      : "";

    const tags = [];
    if (w.prof) tags.push(formatRuneLabel(w.prof));
    if (Number(w.pot) > 0) tags.push(`+${Number(w.pot)} Potency`);
    if (w.str) tags.push(formatRuneLabel(w.str));
    if (Array.isArray(w.runes)) {
      for (const r of w.runes) {
        if (cleanText(r)) tags.push(cleanText(r));
      }
    }
    if (cleanText(w.mat)) tags.push(cleanText(w.mat));
    if (w.hands != null && w.hands !== "") tags.push(`${w.hands}H`);
    if (Number(w.qty) > 1) tags.push(`×${Number(w.qty)}`);
    if (w.grade) tags.push(formatRuneLabel(w.grade));

    return `<div class="wl-item-card">
      <div class="wl-item-card__head">
        <strong class="wl-item-card__title">${escapeHtml(title)}</strong>
        <div class="wl-item-card__combat">${atkBadge}${dmgBadge}</div>
      </div>
      ${
        tags.length
          ? `<div class="wl-tag-row">${tags
              .map((t) => `<span class="wl-tag">${escapeHtml(t)}</span>`)
              .join("")}</div>`
          : ""
      }
    </div>`;
  });
  return `<div class="wl-card-stack">${rows.join("")}</div>`;
}

function renderArmor(armor = [], acTotal = {}) {
  const rows = [];
  for (const a of armor) {
    const title = cleanText(a.display) || cleanText(a.name) || "Armor";
    const tags = [];
    if (a.worn === true) tags.push("Worn");
    if (a.prof) tags.push(formatRuneLabel(a.prof));
    if (Number(a.pot) > 0) tags.push(`+${Number(a.pot)} Potency`);
    if (a.res) tags.push(formatRuneLabel(a.res));
    if (Array.isArray(a.runes)) {
      for (const r of a.runes) {
        if (cleanText(r)) tags.push(cleanText(r));
      }
    }
    if (cleanText(a.mat)) tags.push(cleanText(a.mat));
    if (Number(a.qty) > 1) tags.push(`×${Number(a.qty)}`);
    rows.push(`<div class="wl-item-card">
      <div class="wl-item-card__head">
        <strong class="wl-item-card__title">${escapeHtml(title)}</strong>
      </div>
      ${
        tags.length
          ? `<div class="wl-tag-row">${tags
              .map((t) => `<span class="wl-tag">${escapeHtml(t)}</span>`)
              .join("")}</div>`
          : ""
      }
    </div>`);
  }
  if (acTotal?.shieldBonus != null && Number(acTotal.shieldBonus) > 0) {
    rows.push(`<div class="wl-item-card">
      <div class="wl-item-card__head">
        <strong class="wl-item-card__title">Shield</strong>
        <span class="wl-atk-badge"><strong>AC</strong> +${escapeHtml(acTotal.shieldBonus)}</span>
      </div>
    </div>`);
  }
  if (!rows.length) return `<p class="wl-muted">No armor in snapshot.</p>`;
  return `<div class="wl-card-stack">${rows.join("")}</div>`;
}

function renderProficiencies(profs = {}, specific = {}) {
  const groups = [
    {
      label: "Armor",
      keys: [
        ["unarmored", "Unarmored"],
        ["light", "Light"],
        ["medium", "Medium"],
        ["heavy", "Heavy"],
      ],
    },
    {
      label: "Weapons",
      keys: [
        ["unarmed", "Unarmed"],
        ["simple", "Simple"],
        ["martial", "Martial"],
        ["advanced", "Advanced"],
      ],
    },
    {
      label: "Spellcasting",
      keys: [
        ["castingArcane", "Arcane"],
        ["castingDivine", "Divine"],
        ["castingOccult", "Occult"],
        ["castingPrimal", "Primal"],
      ],
    },
  ];

  const blocks = [];
  for (const group of groups) {
    const chips = group.keys
      .filter(([k]) => profs[k] != null && (group.label !== "Spellcasting" || Number(profs[k]) > 0))
      .map(
        ([k, label]) =>
          `<span class="wl-chip"><strong>${escapeHtml(label)}</strong> ${profBadge(profs[k])}</span>`
      );
    if (chips.length) {
      blocks.push(
        `<div class="wl-prof-group"><span class="wl-prof-group__label">${escapeHtml(group.label)}</span><div class="wl-stat-row">${chips.join("")}</div></div>`
      );
    }
  }

  if (specific && typeof specific === "object") {
    for (const rankKey of ["trained", "expert", "master", "legendary"]) {
      const list = Array.isArray(specific[rankKey]) ? specific[rankKey].filter(Boolean) : [];
      if (list.length) {
        blocks.push(
          `<div class="wl-prof-group"><span class="wl-prof-group__label">Specific (${escapeHtml(
            rankKey
          )})</span><p class="wl-muted">${escapeHtml(list.join(", "))}</p></div>`
        );
      }
    }
  }

  if (!blocks.length) return "";
  return section("Proficiencies", blocks.join(""));
}

function renderFeats(feats = []) {
  const rows = feats
    .map((feat) => {
      if (Array.isArray(feat)) {
        const name = cleanText(feat[0]);
        if (!name) return null;
        const choice = cleanText(feat[1]);
        const kind = cleanText(feat[2]);
        const lvl = feat[3] != null && feat[3] !== "" ? `L${feat[3]}` : "";
        const meta = [kind, lvl].filter(Boolean).join(" · ");
        return `<div class="wl-feat">
          <span class="wl-feat__name">${escapeHtml(name)}${
            choice ? ` <span class="wl-muted">(${escapeHtml(choice)})</span>` : ""
          }</span>
          ${meta ? `<span class="wl-tag">${escapeHtml(meta)}</span>` : ""}
        </div>`;
      }
      const name = cleanText(feat);
      if (!name) return null;
      return `<div class="wl-feat"><span class="wl-feat__name">${escapeHtml(name)}</span></div>`;
    })
    .filter(Boolean);
  if (!rows.length) return `<p class="wl-muted">None listed.</p>`;
  return `<div class="wl-feat-grid">${rows.join("")}</div>`;
}

function computeSpellStats(caster, abilities = {}, level = 1) {
  let dc = caster.dc;
  let attack = caster.attack;
  const abilKey = String(caster.ability || "").toLowerCase();
  const abilMod = abilKey ? abilityModifier(abilities?.[abilKey]) : null;
  const rankBonus = profRankBonus(caster.proficiency);
  const lvl = Number(level);
  if (abilMod != null && rankBonus > 0 && Number.isFinite(lvl)) {
    const computedAtk = abilMod + lvl + rankBonus;
    if (attack == null) attack = computedAtk;
    if (dc == null) dc = 10 + computedAtk;
  }
  return { dc, attack };
}

function renderSpellCasters(
  spellCasters = [],
  focusPoints = 0,
  focus = {},
  rituals = [],
  { abilities = {}, level = 1 } = {}
) {
  const blocks = [];

  if (Number(focusPoints) > 0) {
    blocks.push(
      `<div class="wl-stat-row"><span class="wl-chip"><strong>Focus Points</strong> ${escapeHtml(
        focusPoints
      )}</span></div>`
    );
  }

  // Focus spells (build.focus = { tradition: { ability: { focusCantrips, focusSpells, proficiency, abilityBonus, itemBonus } } })
  if (focus && typeof focus === "object") {
    for (const [tradition, byAbility] of Object.entries(focus)) {
      if (!byAbility || typeof byAbility !== "object") continue;
      for (const [abilKey, entry] of Object.entries(byAbility)) {
        if (!entry || typeof entry !== "object") continue;
        const cantrips = Array.isArray(entry.focusCantrips) ? entry.focusCantrips.filter(Boolean) : [];
        const spells = Array.isArray(entry.focusSpells) ? entry.focusSpells.filter(Boolean) : [];
        if (!cantrips.length && !spells.length) continue;
        const { dc, attack } = computeSpellStats(
          { ability: abilKey, proficiency: entry.proficiency },
          abilities,
          level
        );
        const head = [
          `Focus (${formatRuneLabel(tradition)})`,
          dc != null ? `DC ${dc}` : "",
          attack != null ? `Atk ${formatSigned(attack)}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        const lines = [];
        if (cantrips.length) lines.push(`<strong>Cantrips:</strong> ${escapeHtml(cantrips.join(", "))}`);
        if (spells.length) lines.push(`<strong>Focus Spells:</strong> ${escapeHtml(spells.join(", "))}`);
        blocks.push(
          `<div class="wl-caster"><h3 class="wl-caster__head">${escapeHtml(head)}</h3>${listHtml(lines)}</div>`
        );
      }
    }
  }

  for (const caster of spellCasters) {
    const name = cleanText(caster.name) || cleanText(caster.magicTradition) || "Spellcaster";
    const { dc, attack } = computeSpellStats(caster, abilities, level);
    const meta = [
      cleanText(caster.magicTradition) ? formatRuneLabel(caster.magicTradition) : "",
      cleanText(caster.spellcastingType) ? formatRuneLabel(caster.spellcastingType) : "",
      dc != null ? `DC ${dc}` : "",
      attack != null ? `Atk ${formatSigned(attack)}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    const lines = [];
    const perDay = Array.isArray(caster.perDay) ? caster.perDay : [];
    const spells = caster.spells || caster.spell || [];
    if (Array.isArray(spells) && spells.length) {
      for (const entry of spells) {
        const list = Array.isArray(entry?.list) ? entry.list : Array.isArray(entry) ? entry : [];
        const spellLvl = entry?.spellLevel ?? entry?.level;
        const names = list
          .map((s) => (typeof s === "string" ? s : s?.name))
          .filter(Boolean)
          .map(escapeHtml);
        if (names.length) {
          const slots =
            spellLvl != null && Number(perDay[spellLvl]) > 0
              ? ` <span class="wl-muted">(${perDay[spellLvl]}/day)</span>`
              : "";
          const rankLabel = Number(spellLvl) === 0 ? "Cantrips" : `Rank ${escapeHtml(spellLvl ?? "?")}`;
          lines.push(`<strong>${rankLabel}</strong>${slots}: ${names.join(", ")}`);
        }
      }
    }
    const prepared = Array.isArray(caster.prepared) ? caster.prepared : [];
    for (const entry of prepared) {
      const list = Array.isArray(entry?.list) ? entry.list.filter(Boolean) : [];
      if (list.length) {
        const rankLabel =
          Number(entry.spellLevel) === 0 ? "Prepared Cantrips" : `Prepared R${escapeHtml(entry.spellLevel ?? "?")}`;
        lines.push(`<strong>${rankLabel}:</strong> ${escapeHtml(list.join(", "))}`);
      }
    }

    blocks.push(
      `<div class="wl-caster"><h3 class="wl-caster__head">${escapeHtml(name)}${
        meta ? ` <span class="wl-muted">· ${escapeHtml(meta)}</span>` : ""
      }</h3>${lines.length ? listHtml(lines) : `<p class="wl-muted">No spells listed.</p>`}</div>`
    );
  }

  const cleanRituals = Array.isArray(rituals) ? rituals.map(cleanText).filter(Boolean) : [];
  if (cleanRituals.length) {
    blocks.push(
      `<div class="wl-caster"><h3 class="wl-caster__head">Rituals</h3>${listHtml(
        cleanRituals.map(escapeHtml)
      )}</div>`
    );
  }

  if (!blocks.length) return "";
  return section("Magic", blocks.join(""), { wide: true });
}

function renderEquipment(equipment = [], money = null, formulas = []) {
  const parts = [];
  if (money && typeof money === "object") {
    const coins = ["pp", "gp", "sp", "cp"]
      .filter((k) => Number(money[k]) > 0)
      .map((k) => `<span class="wl-chip"><strong>${k.toUpperCase()}</strong> ${escapeHtml(money[k])}</span>`);
    if (coins.length) {
      parts.push(`<div class="wl-stat-row">${coins.join("")}</div>`);
    }
  }

  const items = (Array.isArray(equipment) ? equipment : [])
    .map((item) => {
      if (Array.isArray(item)) {
        const name = cleanText(item[0]);
        if (!name) return null;
        const qty = Number(item[1]);
        return qty > 1 ? `${escapeHtml(name)} <span class="wl-muted">×${qty}</span>` : escapeHtml(name);
      }
      if (item && typeof item === "object") {
        const name = cleanText(item.name);
        if (!name) return null;
        const qty = Number(item.qty);
        return qty > 1 ? `${escapeHtml(name)} <span class="wl-muted">×${qty}</span>` : escapeHtml(name);
      }
      const name = cleanText(item);
      return name ? escapeHtml(name) : null;
    })
    .filter(Boolean);

  if (items.length) {
    parts.push(`<div class="wl-feat-grid">${items.map((i) => `<div class="wl-feat">${i}</div>`).join("")}</div>`);
  }

  const formulaList = [];
  for (const group of Array.isArray(formulas) ? formulas : []) {
    const known = Array.isArray(group?.known) ? group.known.filter(Boolean) : [];
    for (const f of known) formulaList.push(escapeHtml(f));
  }
  if (formulaList.length) {
    parts.push(
      `<div class="wl-prof-group"><span class="wl-prof-group__label">Formulas</span><p class="wl-muted">${formulaList.join(", ")}</p></div>`
    );
  }

  if (!parts.length) return "";
  return section("Equipment & Wealth", parts.join(""), { wide: items.length > 8 });
}

function renderCompanions(pets = [], familiars = []) {
  const cards = [];
  for (const pet of Array.isArray(pets) ? pets : []) {
    const name = cleanText(pet?.name) || cleanText(pet?.animal) || "Companion";
    const tags = [
      cleanText(pet?.type),
      cleanText(pet?.animal),
      pet?.mature ? "Mature" : "",
      pet?.incredible ? "Incredible" : "",
      cleanText(pet?.incredibleType),
    ].filter(Boolean);
    cards.push(`<div class="wl-item-card">
      <div class="wl-item-card__head"><strong class="wl-item-card__title">${escapeHtml(name)}</strong></div>
      ${
        tags.length
          ? `<div class="wl-tag-row">${tags.map((t) => `<span class="wl-tag">${escapeHtml(t)}</span>`).join("")}</div>`
          : ""
      }
    </div>`);
  }
  for (const fam of Array.isArray(familiars) ? familiars : []) {
    const name = cleanText(fam?.name) || cleanText(fam?.specific) || "Familiar";
    const abils = Array.isArray(fam?.abilities) ? fam.abilities.map(cleanText).filter(Boolean) : [];
    cards.push(`<div class="wl-item-card">
      <div class="wl-item-card__head"><strong class="wl-item-card__title">${escapeHtml(name)}</strong></div>
      ${
        abils.length
          ? `<div class="wl-tag-row">${abils.map((t) => `<span class="wl-tag">${escapeHtml(t)}</span>`).join("")}</div>`
          : ""
      }
    </div>`);
  }
  if (!cards.length) return "";
  return section("Companions & Familiars", `<div class="wl-card-stack">${cards.join("")}</div>`);
}

function renderMods(mods = {}) {
  if (!mods || typeof mods !== "object") return "";
  const lines = [];
  for (const [target, bonusMap] of Object.entries(mods)) {
    if (!bonusMap || typeof bonusMap !== "object") continue;
    const parts = Object.entries(bonusMap)
      .filter(([, v]) => v != null && Number(v) !== 0)
      .map(([kind, v]) => `${kind} ${formatSigned(v)}`);
    if (parts.length) {
      lines.push(`<strong>${escapeHtml(target)}:</strong> ${escapeHtml(parts.join(", "))}`);
    }
  }
  if (!lines.length) return "";
  return section("Active Bonuses", listHtml(lines));
}

function heroHtml(payload, build) {
  const stats = payload.normalizedStats || {};
  const name = build?.name || stats.name || payload.name || "Warleader";
  const className = build?.class || stats.className || payload.className || "—";
  const dualClass = cleanText(build?.dualClass);
  const fullClass = dualClass ? `${className} / ${dualClass}` : className;
  const level = build?.level ?? stats.level ?? payload.level ?? "—";
  const ancestry = [build?.ancestry || stats.ancestry, build?.heritage || stats.heritage]
    .filter(Boolean)
    .join(" · ");
  const background = build?.background || stats.background || "";
  const themeName = payload.themeName || "";
  const imageUrl = payload.imageUrl || "";
  const pdfUrl = payload.sheetPdfUrl || "";

  const detailChips = [];
  if (payload.deceased) detailChips.push(`<span class="wl-chip wl-chip--danger">Deceased</span>`);
  if (cleanText(build?.sizeName)) detailChips.push(`<span class="wl-chip"><strong>Size</strong> ${escapeHtml(build.sizeName)}</span>`);
  if (cleanText(build?.keyability)) detailChips.push(`<span class="wl-chip"><strong>Key</strong> ${escapeHtml(String(build.keyability).toUpperCase())}</span>`);
  if (cleanText(build?.deity)) detailChips.push(`<span class="wl-chip"><strong>Deity</strong> ${escapeHtml(build.deity)}</span>`);
  if (cleanText(build?.alignment)) detailChips.push(`<span class="wl-chip"><strong>Align</strong> ${escapeHtml(build.alignment)}</span>`);
  if (cleanText(build?.gender)) detailChips.push(`<span class="wl-chip"><strong>Gender</strong> ${escapeHtml(build.gender)}</span>`);
  if (cleanText(build?.age)) detailChips.push(`<span class="wl-chip"><strong>Age</strong> ${escapeHtml(build.age)}</span>`);
  if (Number(build?.xp) > 0) detailChips.push(`<span class="wl-chip"><strong>XP</strong> ${escapeHtml(build.xp)}</span>`);

  const languages = Array.isArray(build?.languages)
    ? build.languages.map(cleanText).filter(Boolean)
    : [];
  if (languages.length) {
    detailChips.push(
      `<span class="wl-chip"><strong>Languages</strong> ${escapeHtml(languages.join(", "))}</span>`
    );
  }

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
        <p class="wl-hero__meta">${escapeHtml(fullClass)} · Level ${escapeHtml(level)}${
          ancestry ? ` · ${escapeHtml(ancestry)}` : ""
        }${background ? ` · ${escapeHtml(background)}` : ""}</p>
        ${detailChips.length ? `<div class="wl-stat-row wl-hero__chips">${detailChips.join("")}</div>` : ""}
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
  const baseSpeed = Number(attrs.speed || 0);
  const bonusSpeed = Number(attrs.speedBonus || 0);
  const speed = stats.speed ?? (baseSpeed + bonusSpeed || null);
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

  // Class DC
  const keyAbilKey = String(build.keyability || "").toLowerCase();
  const keyMod = keyAbilKey ? abilityModifier(abilities[keyAbilKey]) : null;
  const classDcRank = profRankBonus(profs.classDC);
  const classDc =
    keyMod != null && classDcRank > 0 ? 10 + keyMod + (Number(level) || 0) + classDcRank : null;

  const acParts = [];
  if (acTotal.acProfBonus != null) acParts.push(`Prof +${acTotal.acProfBonus}`);
  if (acTotal.acAbilityBonus != null) acParts.push(`Dex ${formatSigned(acTotal.acAbilityBonus)}`);
  if (acTotal.acItemBonus != null && Number(acTotal.acItemBonus) !== 0) {
    acParts.push(`Item +${acTotal.acItemBonus}`);
  }
  if (acTotal.shieldBonus != null && Number(acTotal.shieldBonus) > 0) {
    acParts.push(`Shield +${acTotal.shieldBonus}`);
  }

  const resistances = Array.isArray(build.resistances)
    ? build.resistances.map(cleanText).filter(Boolean)
    : [];

  const defense = `
    <div class="wl-stat-row">
      <span class="wl-chip wl-chip--accent"><strong>AC</strong> ${escapeHtml(ac ?? "—")}</span>
      <span class="wl-chip wl-chip--accent"><strong>HP</strong> ${escapeHtml(hp ?? "—")}</span>
      <span class="wl-chip"><strong>Speed</strong> ${escapeHtml(speed != null ? `${speed} ft` : "—")}${
        bonusSpeed ? ` (${formatSigned(bonusSpeed)})` : ""
      }</span>
      ${
        classDc != null
          ? `<span class="wl-chip"><strong>Class DC</strong> ${escapeHtml(classDc)} ${profBadge(
              profs.classDC
            )}</span>`
          : ""
      }
    </div>
    <div class="wl-stat-row">
      <span class="wl-chip"><strong>Per</strong> ${escapeHtml(formatSigned(perMod))} ${profBadge(profs.perception)}</span>
      <span class="wl-chip"><strong>Fort</strong> ${escapeHtml(formatSigned(fortMod))} ${profBadge(profs.fortitude)}</span>
      <span class="wl-chip"><strong>Ref</strong> ${escapeHtml(formatSigned(refMod))} ${profBadge(profs.reflex)}</span>
      <span class="wl-chip"><strong>Will</strong> ${escapeHtml(formatSigned(willMod))} ${profBadge(profs.will)}</span>
    </div>
    ${acParts.length ? `<p class="wl-breakdown">AC breakdown: 10 + ${escapeHtml(acParts.join(" + "))}</p>` : ""}
    ${
      resistances.length
        ? `<p class="wl-breakdown"><strong>Resistances:</strong> ${escapeHtml(resistances.join(", "))}</p>`
        : ""
    }`;

  const specials = [
    ...(Array.isArray(build.specials) ? build.specials : []),
    ...(Array.isArray(build.inventorMods) ? build.inventorMods : []),
  ]
    .map(cleanText)
    .filter(Boolean)
    .map(escapeHtml);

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
          return `${escapeHtml(lore[0] || "Lore")} · ${escapeHtml(formatSigned(computed))} ${profBadge(lore[1])}`;
        }
        return escapeHtml(lore);
      })
    : [];

  const magic = renderSpellCasters(
    build.spellCasters || [],
    build.focusPoints,
    build.focus,
    build.rituals,
    { abilities, level }
  );
  const notes = typeof payload.notes === "string" ? payload.notes.trim() : "";

  return `
    ${heroHtml(payload, build)}
    <div class="wl-grid">
      ${
        notes
          ? section("Notes", `<p class="wl-notes-body">${escapeHtml(notes)}</p>`, { wide: true })
          : ""
      }
      ${section("Defenses & Combat", defense)}
      ${section("Abilities", renderAbilities(abilities, build.keyability))}
      ${section("Weapons & Attacks", renderWeapons(build.weapons || stats.weapons || []), { wide: true })}
      ${section("Armor & Shield", renderArmor(build.armor || stats.armor || [], acTotal))}
      ${renderProficiencies(profs, build.specificProficiencies)}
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
      ${lores.length ? section("Lore", chipListHtml(lores)) : ""}
      ${specials.length ? section("Specials & Features", chipListHtml(specials)) : ""}
      ${section("Feats", renderFeats(build.feats || stats.feats || []), { wide: true })}
      ${magic}
      ${renderEquipment(build.equipment, build.money, build.formula)}
      ${renderCompanions(build.pets, build.familiars)}
      ${renderMods(mods)}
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
