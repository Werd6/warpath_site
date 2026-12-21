window.WarpathScenarioDetail = window.WarpathScenarioDetail || {};

(function initScenarioDetail() {
  const htmlEscape =
    window.WarpathRender?.escapeHtml ??
    ((value) =>
      String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;"));

  const SUBHEADING_SPLIT =
    /\s+(?=(?:Defender\s*\(|Attacker\s*\(|Escorting Player|Opposing Player|Both Players?|The (?:Baron|Wagon|Spears|Courier|Devil|Seven|Pale|Outpost)|Blood Tally|The Spears Remember|Hidden Courier|Once (?:dismounted|revealed)|While (?:inside|frightened)|Panic |Escape |The Wagon |Pale Devil |The outpost |Sudden Victory|Standard Victory|Tiebreaker |Nature —|Diplomacy —|Infiltration Markers|These begin|Markers represent|Plant an|Remove an|Carrying the|Defending the|Relic Recovery|Evacuation |Villagers |The Devil Hunts|Attackers Win|Defenders win|Immediate Victory|Relic Advantage)\b)/i;

  const TRAILING_PROSE_START =
    /\s+(Avoid |These represent|These begin|Keep score|The battlefield grows|Each time |Once revealed|If both|If neither|Only the|Escaped units|Put a |Roll for)/i;

  const BODY_START =
    /^(Each |Any |When |At the |Both |Deploy |Place |A |An |If |Once |While |Keep |Hidden |Use |Win |Roll |Gain |Remove |Standard |Sudden |The |It |These |Markers |Recommended |At the beginning|At the end|Friendly |Enemy |Only |Before |After |During |Units |Players |Roll for|Win immediately|Put |Move |Nature |Diplomacy |Their |No defending|At the end)/;

  function truncate(text, max = 72) {
    if (!text) return "";
    return text.length <= max ? text : `${text.slice(0, max - 1).trim()}…`;
  }

  function extractBlockHeading(block) {
    const trimmed = block.trim();
    if (!trimmed) return { heading: null, body: "" };

    const roleMatch = trimmed.match(
      /^((?:Defender|Attacker|Escorting|Opposing)\s*\([^)]+\)|Both Players?)\s+(.*)$/s
    );
    if (roleMatch) {
      return { heading: roleMatch[1].trim(), body: roleMatch[2].trim() };
    }

    const duplicateMatch = trimmed.match(/^(.+?)\s+\1\s+(.*)$/s);
    if (duplicateMatch) {
      return {
        heading: duplicateMatch[1].trim(),
        body: `${duplicateMatch[1]} ${duplicateMatch[2]}`.trim(),
      };
    }

    const skillMatch = trimmed.match(/^((?:Nature|Diplomacy)[^—]*—[^.]+\.)\s+(.*)$/s);
    if (skillMatch) {
      return { heading: skillMatch[1].trim(), body: skillMatch[2].trim() };
    }

    const words = trimmed.split(/\s+/);
    for (let size = Math.min(6, words.length - 1); size >= 1; size -= 1) {
      const heading = words.slice(0, size).join(" ");
      const rest = words.slice(size).join(" ");
      if (BODY_START.test(rest) || rest.startsWith(heading)) {
        return {
          heading,
          body: rest.startsWith(heading) ? rest : rest.trim(),
        };
      }
    }

    return { heading: null, body: trimmed };
  }

  function formatBulletList(items) {
    if (!items.length) return "";

    let trailing = "";
    const lastItem = items[items.length - 1];
    const trailingMatch = lastItem.match(TRAILING_PROSE_START);

    if (trailingMatch && trailingMatch.index > 0) {
      trailing = lastItem.slice(trailingMatch.index).trim();
      items[items.length - 1] = lastItem.slice(0, trailingMatch.index).trim();
    }

    const listHtml = `<ul class="scenario-detail-list">${items
      .filter(Boolean)
      .map((item) => `<li>${htmlEscape(item.trim())}</li>`)
      .join("")}</ul>`;

    if (!trailing) return listHtml;
    return `${listHtml}<p>${htmlEscape(trailing)}</p>`;
  }

  function formatInlineBullets(text, { plainIntro = false } = {}) {
    if (!text.includes("●")) {
      return `<p>${htmlEscape(text.trim())}</p>`;
    }

    const parts = text.split(/\s*●\s*/).filter(Boolean);
    const intro = parts[0]?.trim() ?? "";
    const items = parts.slice(1).map((item) => item.trim()).filter(Boolean);
    const introHtml = intro
      ? plainIntro
        ? `<p>${htmlEscape(intro)}</p>`
        : formatTextBlocks(intro)
      : "";

    return `${introHtml}${formatBulletList(items)}`;
  }

  function formatTextBlocks(text) {
    const blocks = text
      .split(SUBHEADING_SPLIT)
      .map((part) => part.trim())
      .filter(Boolean);

    if (blocks.length <= 1) {
      return formatInlineBullets(text);
    }

    return blocks
      .map((block) => {
        const { heading, body } = extractBlockHeading(block);
        const content = formatInlineBullets(body);

        if (!heading) {
          return `<div class="scenario-rule-block">${content}</div>`;
        }

        return `
        <div class="scenario-rule-block">
          <h4 class="scenario-rule-heading">${htmlEscape(heading)}</h4>
          <div class="scenario-rule-body">${content}</div>
        </div>`;
      })
      .join("");
  }

  function formatNarrative(text) {
    if (!text) return "";

    const chunks = text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [text];
    if (chunks.length <= 3) {
      return `<p class="scenario-detail-lead">${htmlEscape(text.trim())}</p>`;
    }

    const paragraphs = [];
    for (let i = 0; i < chunks.length; i += 3) {
      paragraphs.push(chunks.slice(i, i + 3).join(" ").trim());
    }

    return paragraphs
      .map((paragraph, index) => {
        const className = index === 0 ? "scenario-detail-lead" : "";
        return `<p class="${className}">${htmlEscape(paragraph)}</p>`;
      })
      .join("");
  }

  function formatPlainContent(text) {
    if (!text) return "";
    return formatInlineBullets(text, { plainIntro: true });
  }

  function formatScenarioContent(text, { narrative = false, plain = false } = {}) {
    if (!text) return "";
    if (narrative) return formatNarrative(text);
    if (plain) return formatPlainContent(text);

    if (text.includes("Skill Opportunities:")) {
      const [main, skills] = text.split("Skill Opportunities:");
      return `${formatTextBlocks(main.trim())}
      <div class="scenario-skill-opportunities">
        <h4 class="scenario-rule-heading">Skill Opportunities</h4>
        ${formatTextBlocks(skills.trim())}
      </div>`;
    }

    return formatTextBlocks(text);
  }

  function formatVictoryOther(text) {
    const chunks = text
      .split(/\s+(?=Sudden Victory|Standard Victory|Tiebreaker |Relic Advantage)\b/i)
      .map((chunk) => chunk.trim())
      .filter(Boolean);

    return chunks
      .map((chunk) => {
        const colonIndex = chunk.indexOf(":");
        if (colonIndex > 0 && colonIndex < 72) {
          const heading = chunk.slice(0, colonIndex).trim();
          const body = chunk.slice(colonIndex + 1).trim();
          return `
          <div class="scenario-victory-block">
            <h4>${htmlEscape(heading)}</h4>
            <div class="scenario-victory-body"><p>${htmlEscape(body)}</p></div>
          </div>`;
        }

        return `
        <div class="scenario-victory-block">
          <div class="scenario-victory-body">${formatPlainContent(chunk)}</div>
        </div>`;
      })
      .join("");
  }

  function formatVictoryText(text) {
    if (!text) return "";

    const leadMatch = text.match(/^([^:]+):\s*(.*)$/s);
    if (leadMatch && leadMatch[1].length < 48) {
      return `
      <p class="scenario-victory-lead">${htmlEscape(leadMatch[1])}:</p>
      ${formatPlainContent(leadMatch[2].trim())}`;
    }

    return formatPlainContent(text);
  }

  function stripObjectNamePrefix(name, rules) {
    if (!name || !rules) return rules;
    const trimmedName = name.trim();
    if (rules.startsWith(trimmedName)) {
      return rules.slice(trimmedName.length).trim();
    }
    return rules;
  }

  function renderSection(title, body, options = {}) {
    if (!body) return "";

    const meta = options.meta
      ? `<p class="scenario-detail-meta">${htmlEscape(options.meta)}</p>`
      : "";
    const idAttr = options.id ? ` id="${htmlEscape(options.id)}"` : "";

    return `
    <section class="scenario-detail-section"${idAttr}>
      <h3>${htmlEscape(title)}</h3>
      ${meta}
      <div class="scenario-detail-content">${formatScenarioContent(body, options)}</div>
    </section>`;
  }

  function renderVictory(victory) {
    if (!victory || !Object.keys(victory).length) return "";

    const labels = {
      defender: "Defender Victory",
      attacker: "Attacker Victory",
      immediate: "Immediate Victory",
      escort: "Escort Victory",
      opposing: "Opposing Victory",
      end: "End of Scenario",
      other: "Victory Conditions",
      player: "Player Victory",
      partial: "Partial Success",
      clean: "Clean Player Victory",
      costly: "Costly Player Victory",
      orc: "Orc Victory",
    };

    const blocks = Object.entries(victory)
      .filter(([, value]) => value)
      .map(([key, value]) => {
        if (key === "other") {
          return formatVictoryOther(value);
        }

        return `
        <div class="scenario-victory-block">
          <h4>${htmlEscape(labels[key] ?? key)}</h4>
          <div class="scenario-victory-body">${formatVictoryText(value)}</div>
        </div>`;
      })
      .join("");

    return `
    <section class="scenario-detail-section scenario-victory-section">
      <h3>Victory Conditions</h3>
      <div class="scenario-detail-content">${blocks}</div>
    </section>`;
  }

  function renderObjects(objects, options = {}) {
    if (!objects?.length) return "";

    const items = objects
      .map((obj) => {
        const rules = stripObjectNamePrefix(obj.name, obj.rules);
        return `
        <div class="scenario-object-item">
          <h4>${htmlEscape(obj.name)}</h4>
          <div class="scenario-rule-body">${formatScenarioContent(rules, options)}</div>
        </div>`;
      })
      .join("");

    return `
    <section class="scenario-detail-section">
      <h3>Scenario Objects</h3>
      <div class="scenario-detail-content scenario-objects-grid">${items}</div>
    </section>`;
  }

  function renderMapPanel(scenario, setupPreviewLength = 220) {
    const setupPreview = truncate(scenario.battlefield?.setup ?? "", setupPreviewLength);
    const mapSrc = scenario.mapImage ?? "";

    return `
    <section class="scenario-detail-section scenario-map-section">
      <h3>Battle Map</h3>
      <div class="scenario-map" data-map-src="${htmlEscape(mapSrc)}">
        <img
          class="scenario-map-image hidden"
          alt="Battle map for ${htmlEscape(scenario.name)}"
          loading="lazy"
        />
        <div class="scenario-map-placeholder">
          <p class="scenario-map-placeholder-label">Map coming soon</p>
          <p class="scenario-map-size">${htmlEscape(scenario.battlefield?.size ?? '44" × 30"')}</p>
          <p class="scenario-map-preview">${htmlEscape(setupPreview)}</p>
        </div>
      </div>
    </section>`;
  }

  function renderScenarioDetailBody(scenario) {
    return `
    ${renderMapPanel(scenario)}
    ${renderSection("Narrative", scenario.narrative, { narrative: true })}
    ${renderSection("Battlefield Setup", scenario.battlefield?.setup, {
      meta: scenario.battlefield?.size,
      plain: true,
    })}
    ${renderObjects(scenario.objects, { plain: true })}
    ${renderSection("Deployment", scenario.deployment, { plain: true })}
    ${renderSection("Scenario Rules", scenario.rules, { plain: true })}
    ${renderVictory(scenario.victory)}
    ${renderSection("Designer Intent", scenario.designerIntent, { narrative: true })}
  `;
  }

  function renderCampaignImpact(text) {
    if (!text) return "";
    return renderSection("Campaign Impact", text, { plain: true });
  }

  function renderCoopMissionBody(mission) {
    const prompt = mission.narrativePrompt
      ? `<p class="coop-mission-prompt">${htmlEscape(mission.narrativePrompt)}</p>`
      : "";

    return `
    ${prompt}
    ${renderMapPanel(mission)}
    ${renderSection("Narrative", mission.narrative, { narrative: true })}
    ${renderSection("Battlefield Setup", mission.battlefield?.setup, {
      meta: mission.battlefield?.size,
      plain: true,
    })}
    ${renderObjects(mission.objects, { plain: true })}
    ${renderSection("Deployment", mission.deployment, { plain: true })}
    ${renderSection("Scenario Rules", mission.rules, { plain: true })}
    ${renderVictory(mission.victory)}
    ${renderSection("Designer Intent", mission.designerIntent, { narrative: true })}
    ${renderCampaignImpact(mission.campaignImpact)}
  `;
  }

  function renderCoopMissionMetaLine(mission) {
    const parts = [
      mission.missionRole
        ? mission.missionRole.charAt(0).toUpperCase() + mission.missionRole.slice(1)
        : "",
      mission.playerBudget ? `${mission.playerBudget} per player` : "",
      mission.roundLimit || "",
    ].filter(Boolean);

    return parts.join(" · ");
  }

  function renderCoopMissionCard(mission, index) {
    const meta = renderCoopMissionMetaLine(mission);
    const preview = truncate(mission.narrativePrompt || mission.narrative, 120);

    return `
    <article class="coop-mission-card scenario-library-card">
      <button
        class="scenario-library-body coop-mission-card-body"
        type="button"
        data-open-coop-mission="${htmlEscape(mission.id)}"
      >
        <span class="coop-mission-index">Mission ${index + 1}</span>
        <span class="scenario-type">${htmlEscape(mission.type)}</span>
        <h3>${htmlEscape(mission.name)}</h3>
        ${meta ? `<p class="coop-mission-card-meta">${htmlEscape(meta)}</p>` : ""}
        ${preview ? `<p class="coop-mission-card-preview">${htmlEscape(preview)}</p>` : ""}
        <span class="scenario-library-cta">View mission</span>
      </button>
    </article>`;
  }

  function renderCampaignPage(campaign, missions) {
    const hook = renderSection("Campaign Hook", campaign.hook, {
      narrative: true,
      id: "campaign-hook",
    });
    const overview = renderSection("Campaign Overview", campaign.overview, {
      id: "campaign-overview",
      plain: true,
    });

    const externalLinks = (campaign.externalLinks ?? [])
      .map(
        (link) =>
          `<li><a class="inline-link" href="${htmlEscape(link.url)}" target="_blank" rel="noopener noreferrer">${htmlEscape(link.label)}</a></li>`
      )
      .join("");

    const wikiLink = campaign.wikiLink
      ? `<li><a class="inline-link" href="${htmlEscape(campaign.wikiLink.url)}" target="_blank" rel="noopener noreferrer">${htmlEscape(campaign.wikiLink.label)}</a></li>`
      : "";

    const resources = `
    <section class="scenario-detail-section coop-resources" id="campaign-resources">
      <h3>Resources</h3>
      <div class="scenario-detail-content">
        <ul class="scenario-detail-list">
          ${wikiLink}
          ${externalLinks}
          ${
            campaign.pdf
              ? `<li><a class="inline-link" href="${htmlEscape(assetUrl(campaign.pdf))}" download>Download full campaign PDF</a></li>`
              : ""
          }
          ${
            campaign.enemyImport
              ? `<li><button type="button" class="inline-link coop-copy-import" data-copy-enemy-import="${htmlEscape(assetUrl(campaign.enemyImport))}">Copy enemy import for Pathfinder Dashboard</button></li>`
              : ""
          }
        </ul>
      </div>
    </section>`;

    const missionGrid = `
    <section class="coop-missions-section" id="campaign-missions">
      <div class="coop-missions-intro">
        <h2>Missions</h2>
        <p>Choose a mission card to read the full rules, deployment, and campaign impact.</p>
      </div>
      <div class="coop-mission-grid scenario-library-grid">
        ${missions.map((mission, index) => renderCoopMissionCard(mission, index)).join("")}
      </div>
    </section>`;

    return `
    ${hook}
    ${overview}
    ${missionGrid}
    ${resources}`;
  }

  function renderCampaignToc() {
    const items = [
      `<li><a class="coop-toc-link" href="#campaign-hook">Campaign Hook</a></li>`,
      `<li><a class="coop-toc-link" href="#campaign-overview">Campaign Overview</a></li>`,
      `<li><a class="coop-toc-link" href="#campaign-missions">Missions</a></li>`,
      `<li><a class="coop-toc-link" href="#campaign-resources">Resources</a></li>`,
    ];

    return `<nav class="coop-toc" aria-label="On this page"><h2 class="coop-toc-title">On this page</h2><ul>${items.join("")}</ul></nav>`;
  }

  function assetUrl(path) {
    return path ? encodeURI(path) : "";
  }

  function assetFilename(path) {
    if (!path) return "download";
    return path.split("/").pop() || "download";
  }

  function renderMapDownloadButton(scenario) {
    if (!scenario?.mapImage) return "";

    const filename = assetFilename(scenario.mapImage);
    return `<a class="button button-secondary" href="${htmlEscape(assetUrl(scenario.mapImage))}" download="${htmlEscape(filename)}">Download Map</a>`;
  }

  function renderModalFooter(options = {}) {
    const links = [];
    const scenario = options.scenario;

    if (options.showMapDownload !== false && scenario?.mapImage) {
      links.push(renderMapDownloadButton(scenario));
    }

    if (options.showGalleryLink && options.scenarioId) {
      links.push(
        `<a class="button button-secondary" href="/gallery/#${htmlEscape(options.scenarioId)}">View map in Gallery</a>`
      );
    }

    if (options.showPlayLink) {
      links.push(`<a class="button button-ghost" href="/online/">Play Online</a>`);
    }

    if (!links.length) return "";

    return `<div class="scenario-modal-actions">${links.join("")}</div>`;
  }

  function revealMapImage(img, placeholder) {
    if (!img) return;
    img.classList.remove("hidden");
    placeholder?.classList.add("hidden");
  }

  function attachMapImage(img, placeholder, mapImage, altText) {
    if (!img || !placeholder || !mapImage) return;

    img.addEventListener(
      "load",
      () => {
        revealMapImage(img, placeholder);
      },
      { once: true }
    );
    img.addEventListener(
      "error",
      () => {
        img.classList.add("hidden");
        placeholder.classList.remove("hidden");
      },
      { once: true }
    );

    if (altText) img.alt = altText;
    img.loading = "eager";
    img.classList.remove("hidden");
    img.src = assetUrl(mapImage).replace(/^(\/gallery\/.+)\.png$/i, "$1.webp");

    if (img.complete && img.naturalWidth > 0) {
      revealMapImage(img, placeholder);
    }
  }

  function wireMapImage(container, scenario) {
    if (!container || !scenario?.mapImage) return;

    const mapWrap = container.querySelector(".scenario-map");
    const img = mapWrap?.querySelector(".scenario-map-image");
    const placeholder = mapWrap?.querySelector(".scenario-map-placeholder");

    attachMapImage(img, placeholder, scenario.mapImage);
  }

  function wireMapImageInElement(element, mapImage, altText) {
    if (!element || !mapImage) return;

    const img = element.querySelector(".scenario-map-image, .gallery-map-image");
    const placeholder = element.querySelector(".scenario-map-placeholder, .gallery-map-placeholder");

    attachMapImage(img, placeholder, mapImage, altText);
  }

  function openScenarioDetailModal(scenario, modalEls, options = {}) {
    if (!scenario || !modalEls?.modal) return;

    if (modalEls.title) modalEls.title.textContent = scenario.name;
    if (modalEls.type) modalEls.type.textContent = scenario.type;
    if (modalEls.location) {
      modalEls.location.textContent = scenario.location || "";
      modalEls.location.classList.toggle("hidden", !scenario.location);
    }

    const footer = renderModalFooter({
      showMapDownload: options.showMapDownload,
      showGalleryLink: options.showGalleryLink,
      showPlayLink: options.showPlayLink,
      scenarioId: scenario.id,
      scenario,
    });

    if (modalEls.body) {
      modalEls.body.innerHTML = renderScenarioDetailBody(scenario);
      wireMapImage(modalEls.body, scenario);

      const existingFooter = modalEls.modal.querySelector(".scenario-modal-actions");
      existingFooter?.remove();

      if (footer) {
        modalEls.body.insertAdjacentHTML("afterend", footer);
      }
    }

    if (options.updateHash !== false && scenario.id) {
      history.replaceState(null, "", `#${scenario.id}`);
    }

    modalEls.modal.showModal();
  }

  function openCoopMissionModal(mission, modalEls, options = {}) {
    if (!mission || !modalEls?.modal) return;

    if (modalEls.title) modalEls.title.textContent = mission.name;
    if (modalEls.type) modalEls.type.textContent = mission.type;
    if (modalEls.location) {
      const meta = [renderCoopMissionMetaLine(mission), mission.battlefield?.size]
        .filter(Boolean)
        .join(" · ");
      modalEls.location.textContent = meta;
      modalEls.location.classList.toggle("hidden", !meta);
    }

    if (modalEls.body) {
      const note = mission.missionNote
        ? `<div class="coop-mission-note coop-mission-modal-note">${formatPlainContent(mission.missionNote)}</div>`
        : "";

      const footer = renderModalFooter({
        showMapDownload: options.showMapDownload,
        showGalleryLink: options.showGalleryLink !== false,
        scenarioId: mission.id,
        scenario: mission,
      });

      modalEls.body.innerHTML = `${note}${renderCoopMissionBody(mission)}`;
      wireMapImage(modalEls.body, mission);

      const existingFooter = modalEls.modal.querySelector(".scenario-modal-actions");
      existingFooter?.remove();

      if (footer) {
        modalEls.body.insertAdjacentHTML("afterend", footer);
      }
    }

    if (options.updateHash !== false && mission.id) {
      history.replaceState(null, "", `#${mission.id}`);
    }

    modalEls.modal.showModal();
  }

  window.WarpathScenarioDetail = {
    htmlEscape,
    truncate,
    formatScenarioContent,
    renderMapPanel,
    renderMapDownloadButton,
    renderScenarioDetailBody,
    renderCoopMissionCard,
    renderCoopMissionBody,
    renderCoopMissionMetaLine,
    renderCampaignPage,
    renderCampaignToc,
    openCoopMissionModal,
    wireMapImage,
    wireMapImageInElement,
    openScenarioDetailModal,
  };
})();
