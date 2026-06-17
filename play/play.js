const STORAGE_KEY = "warpath-play-session";
const INITIAL_DRAW = 3;

const scenarios = window.WarpathData?.scenarios ?? [];
const scenarioById = new Map(scenarios.map((s) => [s.id, s]));
const allScenarioIds = scenarios.map((s) => s.id);

const { htmlEscape, truncate, openScenarioDetailModal } = window.WarpathScenarioDetail;

let session = createEmptySession();

const els = {
  startBtn: document.getElementById("start-exploration"),
  resetBtn: document.getElementById("reset-session"),
  skillBtn: document.getElementById("open-skill-actions"),
  statusEmpty: document.getElementById("play-status-empty"),
  statusActive: document.getElementById("play-status-active"),
  poolCount: document.getElementById("pool-count"),
  deckCount: document.getElementById("deck-count"),
  discardedCount: document.getElementById("discarded-count"),
  playEmpty: document.getElementById("play-empty"),
  playSession: document.getElementById("play-session"),
  pool: document.getElementById("scenario-pool"),
  discardBtn: document.getElementById("discard-selected"),
  draw1: document.getElementById("draw-1"),
  draw2: document.getElementById("draw-2"),
  draw3: document.getElementById("draw-3"),
  deckEmptyMsg: document.getElementById("deck-empty-message"),
  skillModal: document.getElementById("skill-actions-modal"),
  skillModalBody: document.getElementById("skill-actions-modal-body"),
  detailModal: document.getElementById("scenario-detail-modal"),
  detailTitle: document.getElementById("scenario-detail-title"),
  detailType: document.getElementById("scenario-detail-type"),
  detailLocation: document.getElementById("scenario-detail-location"),
  detailBody: document.getElementById("scenario-detail-body"),
};

function createEmptySession() {
  return {
    started: false,
    deck: [],
    pool: [],
    discarded: [],
  };
}

function shuffle(array) {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    session = {
      started: Boolean(parsed.started),
      deck: Array.isArray(parsed.deck) ? parsed.deck.filter((id) => scenarioById.has(id)) : [],
      pool: Array.isArray(parsed.pool) ? parsed.pool.filter((id) => scenarioById.has(id)) : [],
      discarded: Array.isArray(parsed.discarded)
        ? parsed.discarded.filter((id) => scenarioById.has(id))
        : [],
    };
  } catch {
    session = createEmptySession();
  }
}

function saveSession() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

function drawFromDeck(count) {
  const drawn = [];
  while (drawn.length < count && session.deck.length > 0) {
    drawn.push(session.deck.shift());
  }
  session.pool.push(...drawn);
  return drawn.length;
}

function startExploration(force = false) {
  if (session.started && !force) {
    const ok = window.confirm(
      "Start a new exploration phase? This will shuffle the deck and replace your current pool."
    );
    if (!ok) return;
  }

  session = {
    started: true,
    deck: shuffle(allScenarioIds),
    pool: [],
    discarded: [],
  };
  drawFromDeck(INITIAL_DRAW);
  saveSession();
  render();
}

function resetSession() {
  const ok = window.confirm("Reset the exploration session? Your current pool will be cleared.");
  if (!ok) return;
  session = createEmptySession();
  localStorage.removeItem(STORAGE_KEY);
  render();
}

function getSelectedPoolIds() {
  return [...els.pool.querySelectorAll('input[type="checkbox"][data-scenario-id]:checked')].map(
    (input) => input.dataset.scenarioId
  );
}

function discardSelected() {
  const selected = getSelectedPoolIds();
  if (!selected.length) return;

  session.pool = session.pool.filter((id) => !selected.includes(id));
  session.discarded.push(...selected);

  saveSession();
  render();
}

function drawToPool(count) {
  if (!session.deck.length) return;
  drawFromDeck(Math.min(count, session.deck.length));
  saveSession();
  render();
}

function renderPool() {
  if (!session.started) {
    els.pool.innerHTML = "";
    return;
  }

  els.pool.innerHTML = session.pool
    .map((id, index) => {
      const scenario = scenarioById.get(id);
      if (!scenario) return "";

      const locationLine = scenario.location
        ? `<p class="scenario-card-location">${htmlEscape(truncate(scenario.location, 90))}</p>`
        : "";

      return `
        <article class="scenario-card">
          <div class="scenario-card-top">
            <label class="scenario-card-select">
              <input type="checkbox" data-scenario-id="${htmlEscape(id)}" aria-label="Select ${htmlEscape(scenario.name)} for discard" />
              <span class="scenario-card-index">${index + 1}</span>
            </label>
            <span class="scenario-type">${htmlEscape(scenario.type)}</span>
          </div>
          <button class="scenario-card-body" type="button" data-open-scenario="${htmlEscape(id)}">
            <h3>${htmlEscape(scenario.name)}</h3>
            ${locationLine}
          </button>
        </article>`;
    })
    .join("");
}

function renderControls() {
  const started = session.started;
  const deckLeft = session.deck.length;
  const selectedCount = started ? getSelectedPoolIds().length : 0;

  els.playEmpty.classList.toggle("hidden", started);
  els.playSession.classList.toggle("hidden", !started);
  els.statusEmpty.classList.toggle("hidden", started);
  els.statusActive.classList.toggle("hidden", !started);
  els.resetBtn.classList.toggle("hidden", !started);

  if (started) {
    els.poolCount.textContent = String(session.pool.length);
    els.deckCount.textContent = String(deckLeft);
    els.discardedCount.textContent = String(session.discarded.length);
  }

  els.discardBtn.disabled = !started || selectedCount === 0;
  els.draw1.disabled = !started || deckLeft === 0;
  els.draw2.disabled = !started || deckLeft === 0;
  els.draw3.disabled = !started || deckLeft === 0;
  els.deckEmptyMsg.classList.toggle("hidden", !started || deckLeft > 0);
}

function openScenarioDetail(id) {
  const scenario = scenarioById.get(id);
  openScenarioDetailModal(
    scenario,
    {
      modal: els.detailModal,
      title: els.detailTitle,
      type: els.detailType,
      location: els.detailLocation,
      body: els.detailBody,
    },
    { updateHash: false }
  );
}

function openSkillActionsModal() {
  if (!els.skillModal) return;
  window.WarpathRender.renderSkillActionsTable(
    els.skillModalBody,
    window.WarpathData?.skillActions ?? []
  );
  els.skillModal.showModal();
}

function render() {
  renderPool();
  renderControls();
}

function bindEvents() {
  els.startBtn?.addEventListener("click", () => startExploration());
  els.resetBtn?.addEventListener("click", resetSession);
  els.skillBtn?.addEventListener("click", openSkillActionsModal);
  els.discardBtn?.addEventListener("click", discardSelected);
  els.draw1?.addEventListener("click", () => drawToPool(1));
  els.draw2?.addEventListener("click", () => drawToPool(2));
  els.draw3?.addEventListener("click", () => drawToPool(3));

  els.pool?.addEventListener("change", (event) => {
    if (event.target.matches('input[type="checkbox"][data-scenario-id]')) {
      renderControls();
    }
  });

  els.pool?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-open-scenario]");
    if (!btn) return;
    openScenarioDetail(btn.dataset.openScenario);
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      btn.closest("dialog")?.close();
    });
  });

  [els.skillModal, els.detailModal].forEach((dialog) => {
    dialog?.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  if (!scenarios.length || !window.WarpathScenarioDetail) {
    els.startBtn.disabled = true;
    els.statusEmpty.textContent = "Scenario data failed to load.";
    return;
  }

  loadSession();
  bindEvents();
  render();
});
