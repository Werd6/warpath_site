(function () {
  const campaignId = "orcs";
  const campaigns = window.WarpathData?.campaigns ?? [];
  const coopScenarios = window.WarpathData?.coopScenarios ?? [];
  const missionById = new Map(coopScenarios.map((mission) => [mission.id, mission]));

  const campaign = campaigns.find((entry) => entry.id === campaignId);
  if (!campaign) return;

  const missions = (campaign.missionIds ?? [])
    .map((id) => missionById.get(id))
    .filter(Boolean);

  const { renderCampaignPage, renderCampaignToc, openCoopMissionModal } =
    window.WarpathScenarioDetail ?? {};

  const titleEl = document.getElementById("campaign-title");
  const summaryEl = document.getElementById("campaign-summary");
  const heroActionsEl = document.getElementById("campaign-hero-actions");
  const tocEl = document.getElementById("campaign-toc");
  const contentEl = document.getElementById("campaign-content");

  const modalEls = {
    modal: document.getElementById("coop-mission-modal"),
    title: document.getElementById("coop-mission-title"),
    type: document.getElementById("coop-mission-type"),
    location: document.getElementById("coop-mission-meta"),
    body: document.getElementById("coop-mission-body"),
  };

  function openMission(mission) {
    openCoopMissionModal(mission, modalEls, { updateHash: true });
  }

  function openFromHash() {
    const id = window.location.hash.replace(/^#/, "");
    if (!id || !missionById.has(id)) return;

    if (id.startsWith("campaign-")) {
      requestAnimationFrame(() => {
        document.querySelector(window.location.hash)?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
      return;
    }

    openMission(missionById.get(id));
  }

  async function copyEnemyImport(path, button) {
    const original = button.textContent;
    try {
      button.disabled = true;
      button.textContent = "Loading…";
      const response = await fetch(path);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied!";
    } catch {
      button.textContent = "Copy failed";
    }

    window.setTimeout(() => {
      button.textContent = original;
      button.disabled = false;
    }, 2000);
  }

  function bindCopyEnemyImport(container) {
    container?.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-copy-enemy-import]");
      if (!btn) return;
      event.preventDefault();
      copyEnemyImport(btn.dataset.copyEnemyImport, btn);
    });
  }

  function bindEvents() {
    contentEl?.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-open-coop-mission]");
      if (!btn) return;

      const mission = missionById.get(btn.dataset.openCoopMission);
      if (mission) openMission(mission);
    });

    bindCopyEnemyImport(heroActionsEl);
    bindCopyEnemyImport(contentEl);

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.closest("dialog")?.close();
      });
    });

    modalEls.modal?.addEventListener("click", (event) => {
      if (event.target === modalEls.modal) modalEls.modal.close();
    });

    modalEls.modal?.addEventListener("close", () => {
      if (window.location.hash && missionById.has(window.location.hash.slice(1))) {
        history.replaceState(null, "", window.location.pathname);
      }
    });

    window.addEventListener("hashchange", openFromHash);
  }

  if (titleEl) {
    titleEl.textContent = campaign.name;
    document.title = `${campaign.name} | Co-op Campaign | Warpath`;
  }

  if (summaryEl) {
    summaryEl.textContent = campaign.subtitle
      ? `${campaign.subtitle}. ${campaign.summary}`
      : campaign.summary;
  }

  if (heroActionsEl) {
    const { htmlEscape } = window.WarpathScenarioDetail ?? {};
    const links = [];

    if (campaign.pdf) {
      links.push(
        `<a class="button button-secondary" href="${htmlEscape(campaign.pdf)}" download>Download PDF</a>`
      );
    }

    campaign.externalLinks?.forEach((link) => {
      links.push(
        `<a class="button button-ghost" href="${htmlEscape(link.url)}" target="_blank" rel="noopener noreferrer">${htmlEscape(link.label)}</a>`
      );
    });

    if (campaign.enemyImport) {
      links.push(
        `<button type="button" class="button button-primary" data-copy-enemy-import="${htmlEscape(campaign.enemyImport)}">Copy encounters for Dashboard</button>`
      );
    }

    heroActionsEl.innerHTML = links.join("");

    if (campaign.enemyImport) {
      heroActionsEl.insertAdjacentHTML(
        "afterend",
        `<p class="coop-hero-hint">Copies all campaign enemy groups from <code>coop/orcs/enemies.txt</code> for pasting into Pathfinder Dashboard.</p>`
      );
    }
  }

  if (tocEl && renderCampaignToc) {
    tocEl.innerHTML = renderCampaignToc();
  }

  if (contentEl && renderCampaignPage) {
    contentEl.innerHTML = renderCampaignPage(campaign, missions);
  }

  bindEvents();
  openFromHash();
})();
