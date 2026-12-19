const scenarios = window.WarpathData?.scenarios ?? [];
const scenarioById = new Map(scenarios.map((s) => [s.id, s]));
const { htmlEscape, truncate, wireMapImageInElement, openScenarioDetailModal } =
  window.WarpathScenarioDetail ?? {};

let activeFilter = "all";

const els = {
  filter: document.getElementById("scenarios-filter"),
  library: document.getElementById("scenario-library"),
  count: document.getElementById("scenarios-count"),
  modal: document.getElementById("scenarios-detail-modal"),
  title: document.getElementById("scenarios-detail-title"),
  type: document.getElementById("scenarios-detail-type"),
  location: document.getElementById("scenarios-detail-location"),
  body: document.getElementById("scenarios-detail-body"),
};

function getTypeFilters() {
  const types = [...new Set(scenarios.map((s) => s.type).filter(Boolean))].sort();
  return types;
}

function getFilteredScenarios() {
  if (activeFilter === "all") return scenarios;
  return scenarios.filter((s) => s.type === activeFilter);
}

function renderFilters() {
  if (!els.filter) return;

  const types = getTypeFilters();
  const buttons = [
    `<button class="scenarios-filter-chip is-active" type="button" data-filter="all">All</button>`,
    ...types.map(
      (type) =>
        `<button class="scenarios-filter-chip" type="button" data-filter="${htmlEscape(type)}">${htmlEscape(type)}</button>`
    ),
  ];

  els.filter.innerHTML = buttons.join("");
}

function renderThumbnail(scenario) {
  return `
    <div class="scenario-library-thumb">
      <img
        class="gallery-map-image hidden"
        alt=""
        loading="lazy"
      />
      <div class="gallery-map-placeholder">
        <span class="gallery-map-placeholder-label">Map coming soon</span>
      </div>
    </div>`;
}

function renderLibrary() {
  if (!els.library) return;

  const filtered = getFilteredScenarios();

  if (els.count) {
    els.count.textContent = `${filtered.length} scenario${filtered.length === 1 ? "" : "s"}`;
  }

  els.library.innerHTML = filtered
    .map((scenario) => {
      const locationLine = scenario.location
        ? `<p class="scenario-library-location">${htmlEscape(truncate(scenario.location, 90))}</p>`
        : "";

      return `
        <article class="scenario-library-card">
          ${renderThumbnail(scenario)}
          <button class="scenario-library-body" type="button" data-open-scenario="${htmlEscape(scenario.id)}">
            <span class="scenario-type">${htmlEscape(scenario.type)}</span>
            <h3>${htmlEscape(scenario.name)}</h3>
            ${locationLine}
            <span class="scenario-library-cta">View scenario</span>
          </button>
        </article>`;
    })
    .join("");

  filtered.forEach((scenario) => {
    const card = els.library.querySelector(`[data-open-scenario="${scenario.id}"]`)?.closest(
      ".scenario-library-card"
    );
    if (card && scenario.mapImage) {
      wireMapImageInElement(card, scenario.mapImage, `Battle map for ${scenario.name}`);
    }
  });
}

function openFromHash() {
  const id = window.location.hash.replace(/^#/, "");
  if (!id || !scenarioById.has(id)) return;
  openScenarioDetail(scenarioById.get(id));
}

function openScenarioDetail(scenario) {
  openScenarioDetailModal(
    scenario,
    {
      modal: els.modal,
      title: els.title,
      type: els.type,
      location: els.location,
      body: els.body,
    },
    {
      showGalleryLink: true,
      showPlayLink: true,
      updateHash: true,
    }
  );
}

function bindEvents() {
  els.filter?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-filter]");
    if (!chip) return;

    activeFilter = chip.dataset.filter;
    els.filter.querySelectorAll(".scenarios-filter-chip").forEach((btn) => {
      btn.classList.toggle("is-active", btn === chip);
    });
    renderLibrary();
  });

  els.library?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-open-scenario]");
    if (!btn) return;
    const scenario = scenarioById.get(btn.dataset.openScenario);
    if (scenario) openScenarioDetail(scenario);
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      btn.closest("dialog")?.close();
    });
  });

  els.modal?.addEventListener("click", (event) => {
    if (event.target === els.modal) els.modal.close();
  });

  els.modal?.addEventListener("close", () => {
    if (window.location.hash) {
      history.replaceState(null, "", window.location.pathname);
    }
  });

  window.addEventListener("hashchange", openFromHash);
}

document.addEventListener("DOMContentLoaded", () => {
  if (!scenarios.length || !window.WarpathScenarioDetail) {
    if (els.library) {
      els.library.innerHTML = "<p>Scenario data failed to load.</p>";
    }
    return;
  }

  renderFilters();
  renderLibrary();
  bindEvents();
  openFromHash();
});
