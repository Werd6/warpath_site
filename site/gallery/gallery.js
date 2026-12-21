const scenarios = window.WarpathData?.scenarios ?? [];
const coopScenarios = window.WarpathData?.coopScenarios ?? [];
const galleryArt = window.WarpathData?.galleryArt ?? {};
const warleaders = galleryArt.warleaders ?? [];
const warbands = galleryArt.warbands ?? [];
const scenarioById = new Map(scenarios.map((s) => [s.id, s]));
const coopMissionById = new Map(coopScenarios.map((mission) => [mission.id, mission]));
const mapEntries = [
  ...scenarios,
  ...coopScenarios.filter((mission) => mission.mapImage),
];
const mapById = new Map(mapEntries.map((entry) => [entry.id, entry]));
const artById = new Map([
  ...warleaders.map((item) => [`warleader:${item.id}`, { ...item, category: "Warleader" }]),
  ...warbands.map((item) => [`warband:${item.id}`, { ...item, category: "Warband" }]),
]);

const htmlEscape =
  window.WarpathRender?.escapeHtml ??
  ((value) =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;"));

function assetUrl(path) {
  return path ? encodeURI(path) : "";
}

// Bundled gallery art ships a .webp twin for display; downloads keep the original PNG.
function displayUrl(path) {
  return assetUrl(path).replace(/^(\/gallery\/.+)\.png$/i, "$1.webp");
}

function assetFilename(path) {
  if (!path) return "download";
  return path.split("/").pop() || "download";
}

const GALLERY_FILTERS = ["all", "maps", "warleaders", "warbands", "other-art"];
const GALLERY_CATEGORIES = ["maps", "warleaders", "warbands", "other-art"];

const els = {
  page: document.querySelector(".gallery-page"),
  maps: document.getElementById("gallery-maps"),
  warleaders: document.getElementById("gallery-warleaders"),
  warbands: document.getElementById("gallery-warbands"),
  filterChips: document.querySelectorAll("[data-gallery-filter]"),
  panels: Object.fromEntries(
    GALLERY_CATEGORIES.map((id) => [id, document.getElementById(`gallery-panel-${id}`)])
  ),
  modal: document.getElementById("gallery-map-modal"),
  title: document.getElementById("gallery-map-title"),
  type: document.getElementById("gallery-map-type"),
  body: document.getElementById("gallery-map-body"),
  actions: document.getElementById("gallery-map-actions"),
};

let activeFilter = "all";

function setGalleryFilter(filterId) {
  if (!GALLERY_FILTERS.includes(filterId)) return;

  activeFilter = filterId;

  els.filterChips.forEach((chip) => {
    const isActive = chip.dataset.galleryFilter === filterId;
    chip.classList.toggle("is-active", isActive);
    chip.setAttribute("aria-selected", String(isActive));
  });

  els.page?.classList.toggle("is-filter-all", filterId === "all");

  GALLERY_CATEGORIES.forEach((id) => {
    const panel = els.panels[id];
    if (!panel) return;
    const isVisible = filterId === "all" || filterId === id;
    panel.classList.toggle("is-active", isVisible);
    panel.hidden = !isVisible;
  });
}

function wireGalleryImage(element, imagePath, altText, { portrait = false } = {}) {
  if (!element || !imagePath) return;

  const img = element.querySelector(".gallery-map-image");
  const placeholder = element.querySelector(".gallery-map-placeholder");

  if (!img || !placeholder) return;

  if (portrait) {
    element.querySelector(".gallery-map-thumb")?.classList.add("gallery-portrait-thumb");
  }

  const reveal = () => {
    img.classList.remove("hidden");
    placeholder.classList.add("hidden");
  };

  img.addEventListener("load", reveal, { once: true });
  img.addEventListener(
    "error",
    () => {
      img.classList.add("hidden");
      placeholder.classList.remove("hidden");
    },
    { once: true }
  );
  img.alt = altText;
  img.loading = "eager";
  img.classList.remove("hidden");
  img.src = displayUrl(imagePath);

  if (img.complete && img.naturalWidth > 0) {
    reveal();
  }
}

function renderMapTile(scenario) {
  return `
    <article class="gallery-map-card">
      <button class="gallery-map-card-button" type="button" data-open-map="${htmlEscape(scenario.id)}">
        <div class="gallery-map-thumb">
          <img
            class="gallery-map-image hidden"
            alt=""
            loading="lazy"
          />
          <div class="gallery-map-placeholder">
            <span class="gallery-map-placeholder-label">Map coming soon</span>
            <span class="gallery-map-size">${htmlEscape(scenario.battlefield?.size ?? '44" × 30"')}</span>
          </div>
        </div>
        <div class="gallery-map-card-caption">
          <span class="scenario-type">${htmlEscape(scenario.type)}</span>
          <h3>${htmlEscape(scenario.name)}</h3>
        </div>
      </button>
    </article>`;
}

function renderArtTile(item, kind) {
  const openKey = `${kind}:${item.id}`;
  const caption = item.subtitle
    ? `<span class="scenario-type">${htmlEscape(item.subtitle)}</span><h3>${htmlEscape(item.name)}</h3>`
    : `<h3>${htmlEscape(item.name)}</h3>`;

  return `
    <article class="gallery-map-card">
      <button class="gallery-map-card-button" type="button" data-open-art="${htmlEscape(openKey)}">
        <div class="gallery-map-thumb">
          <img
            class="gallery-map-image hidden"
            alt=""
            loading="lazy"
          />
          <div class="gallery-map-placeholder">
            <span class="gallery-map-placeholder-label">Art coming soon</span>
          </div>
        </div>
        <div class="gallery-map-card-caption">
          ${caption}
        </div>
      </button>
    </article>`;
}

function renderMapsGrid() {
  if (!els.maps) return;

  els.maps.innerHTML = mapEntries.map(renderMapTile).join("");

  mapEntries.forEach((entry) => {
    const card = els.maps.querySelector(`[data-open-map="${entry.id}"]`);
    if (card) wireGalleryImage(card, entry.mapImage, `Battle map for ${entry.name}`);
  });
}

function renderArtGrid(container, items, kind) {
  if (!container) return;

  if (!items.length) {
    container.innerHTML = `<p class="gallery-empty">Art coming soon.</p>`;
    return;
  }

  container.innerHTML = items.map((item) => renderArtTile(item, kind)).join("");

  items.forEach((item) => {
    const card = container.querySelector(`[data-open-art="${kind}:${item.id}"]`);
    const alt = item.subtitle ? `${item.name} — ${item.subtitle}` : item.name;
    if (card) wireGalleryImage(card, item.image, alt, { portrait: kind === "warleader" });
  });
}

function renderMapModalContent(scenario) {
  return `
    <div class="gallery-map-view scenario-map">
      <img
        class="gallery-map-image gallery-map-image-large hidden"
        alt="Battle map for ${htmlEscape(scenario.name)}"
        loading="lazy"
      />
      <div class="gallery-map-placeholder gallery-map-placeholder-large">
        <p class="scenario-map-placeholder-label">Map coming soon</p>
        <p class="scenario-map-size">${htmlEscape(scenario.battlefield?.size ?? '44" × 30"')}</p>
        <p class="scenario-map-preview">${htmlEscape((scenario.battlefield?.setup ?? "").slice(0, 280))}${(scenario.battlefield?.setup?.length ?? 0) > 280 ? "…" : ""}</p>
      </div>
    </div>`;
}

function renderArtModalContent(item, { portrait = false } = {}) {
  const alt = item.subtitle ? `${item.name} — ${item.subtitle}` : item.name;
  const portraitClass = portrait ? " gallery-portrait-view" : "";

  return `
    <div class="gallery-map-view${portraitClass}">
      <img
        class="gallery-map-image gallery-map-image-large hidden"
        alt="${htmlEscape(alt)}"
        loading="lazy"
      />
      <div class="gallery-map-placeholder gallery-map-placeholder-large">
        <p class="scenario-map-placeholder-label">Art coming soon</p>
      </div>
    </div>`;
}

function renderDownloadButton(imagePath, label = "Download") {
  if (!imagePath) return "";
  return `<a class="button button-primary" href="${htmlEscape(assetUrl(imagePath))}" download="${htmlEscape(assetFilename(imagePath))}">${htmlEscape(label)}</a>`;
}

function openMapModal(entry) {
  if (!entry || !els.modal) return;

  const isCoop = coopMissionById.has(entry.id);

  els.title.textContent = entry.name;
  els.type.textContent = isCoop ? `Co-op · ${entry.type}` : entry.type;
  els.body.innerHTML = renderMapModalContent(entry);

  if (els.actions) {
    const detailLink = isCoop
      ? `<a class="button button-secondary" href="/coop/orcs/#${htmlEscape(entry.id)}">View mission in Co-op Campaign</a>`
      : `<a class="button button-secondary" href="/scenarios/#${htmlEscape(entry.id)}">View scenario in Scenarios</a>`;

    els.actions.innerHTML = `
      ${renderDownloadButton(entry.mapImage, "Download Map")}
      ${detailLink}`;
  }

  wireGalleryImage(els.body.querySelector(".gallery-map-view"), entry.mapImage, `Battle map for ${entry.name}`);

  history.replaceState(null, "", `#${entry.id}`);
  els.modal.showModal();
}

function openArtModal(item) {
  if (!item || !els.modal) return;

  const portrait = item.category === "Warleader";
  const title = item.subtitle ? `${item.name} — ${item.subtitle}` : item.name;

  els.title.textContent = title;
  els.type.textContent = item.category;
  els.body.innerHTML = renderArtModalContent(item, { portrait });

  if (els.actions) {
    els.actions.innerHTML = renderDownloadButton(item.image, "Download Image");
  }

  const view = els.body.querySelector(".gallery-map-view");
  wireGalleryImage(view, item.image, title, { portrait });

  history.replaceState(null, "", `#${item.category.toLowerCase()}-${item.id}`);
  els.modal.showModal();
}

function openFromHash() {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw) return;

  if (scenarioById.has(raw)) {
    setGalleryFilter("maps");
    openMapModal(scenarioById.get(raw));
    return;
  }

  if (coopMissionById.has(raw)) {
    setGalleryFilter("maps");
    openMapModal(coopMissionById.get(raw));
    return;
  }

  const warleaderMatch = raw.match(/^warleader-(.+)$/);
  if (warleaderMatch) {
    const item = artById.get(`warleader:${warleaderMatch[1]}`);
    if (item) {
      setGalleryFilter("warleaders");
      openArtModal(item);
    }
    return;
  }

  const warbandMatch = raw.match(/^warband-(.+)$/);
  if (warbandMatch) {
    const item = artById.get(`warband:${warbandMatch[1]}`);
    if (item) {
      setGalleryFilter("warbands");
      openArtModal(item);
    }
  }
}

function bindEvents() {
  els.filterChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      setGalleryFilter(chip.dataset.galleryFilter);
    });
  });

  els.maps?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-open-map]");
    if (!btn) return;
    const entry = mapById.get(btn.dataset.openMap);
    if (entry) openMapModal(entry);
  });

  [els.warleaders, els.warbands].forEach((container) => {
    container?.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-open-art]");
      if (!btn) return;
      const item = artById.get(btn.dataset.openArt);
      if (item) openArtModal(item);
    });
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
  if (!scenarios.length) {
    if (els.maps) els.maps.innerHTML = "<p>Scenario data failed to load.</p>";
    return;
  }

  renderMapsGrid();
  renderArtGrid(els.warleaders, warleaders, "warleader");
  renderArtGrid(els.warbands, warbands, "warband");
  bindEvents();
  setGalleryFilter("all");
  openFromHash();
});
