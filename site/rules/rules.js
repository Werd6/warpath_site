const { themes, classes, injuries, crCosts, skillActions } = window.WarpathData;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderThemesTable(container) {
  if (!container) return;
  const rows = themes
    .map(
      (theme) => `
        <tr>
          <td>${theme.roll}</td>
          <td>${escapeHtml(theme.name)}</td>
          <td>${escapeHtml(theme.details)}</td>
        </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>Themes Table</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Name</th>
            <th scope="col">Trait(s)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="table-scroll-hint">Swipe horizontally on small screens if needed.</p>`;
}

function renderClassesTable(container) {
  if (!container) return;
  const rows = classes
    .map(
      (item) => `
        <tr>
          <td>${item.roll}</td>
          <td>${escapeHtml(item.name)}</td>
        </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>Classes Table</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Class</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderInjuryTable(container) {
  if (!container) return;
  const rows = injuries
    .map(
      (item) => `
        <tr>
          <td>${item.roll}</td>
          <td>${escapeHtml(item.name)}</td>
          <td>${escapeHtml(item.effect)}</td>
        </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>Injury Table</caption>
        <thead>
          <tr>
            <th scope="col">d12</th>
            <th scope="col">Injury</th>
            <th scope="col">Campaign Effect</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderCrCostTable(container) {
  if (!container) return;
  const rows = crCosts
    .map(
      (item) => `
        <tr>
          <td>CR ${escapeHtml(item.cr)}</td>
          <td>${item.xp}</td>
        </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="table-scroll" tabindex="0">
      <table class="data-table">
        <caption>Warband CR XP Costs</caption>
        <thead>
          <tr>
            <th scope="col">CR</th>
            <th scope="col">XP Cost</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="table-scroll-hint">
      Warband budget is always 120 XP. These CR costs auto-scale with your game level.
    </p>`;
}

function renderSkillActionsTable(container) {
  window.WarpathRender.renderSkillActionsTable(container, skillActions);
}

function initScrollSpy() {
  const tocLinks = document.querySelectorAll(".rules-toc a");
  const sections = Array.from(document.querySelectorAll(".rules-section"));

  if (!tocLinks.length || !sections.length) return;

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const id = entry.target.id;
        tocLinks.forEach((link) => {
          link.classList.toggle("is-active", link.getAttribute("href") === `#${id}`);
        });
      });
    },
    { rootMargin: "-20% 0px -65% 0px", threshold: 0 }
  );

  sections.forEach((section) => observer.observe(section));
}

document.addEventListener("DOMContentLoaded", () => {
  renderThemesTable(document.getElementById("themes-table-mount"));
  renderClassesTable(document.getElementById("classes-table-mount"));
  renderInjuryTable(document.getElementById("injury-table-mount"));
  renderCrCostTable(document.getElementById("cr-cost-table"));
  renderSkillActionsTable(document.getElementById("skill-actions-table"));
  initScrollSpy();
});
