window.WarpathRender = window.WarpathRender || {};

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatSkillName(skill) {
  if (Array.isArray(skill)) {
    return skill.map((name) => `<span class="skill-name-group">${escapeHtml(name)}</span>`).join("");
  }
  return escapeHtml(skill);
}

window.WarpathRender.escapeHtml = escapeHtml;
window.WarpathRender.formatSkillName = formatSkillName;

window.WarpathRender.renderSkillActionsTable = function renderSkillActionsTable(container, skillActions) {
  if (!container || !skillActions) return;

  const rows = skillActions
    .map(
      (row) => `
        <tr>
          <th scope="row">${formatSkillName(row.skill)}</th>
          <td>${escapeHtml(row.trained)}</td>
          <td>${escapeHtml(row.expert)}</td>
          <td>${escapeHtml(row.master)}</td>
          <td>${escapeHtml(row.legendary)}</td>
        </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="table-scroll" tabindex="0">
      <table class="skill-table">
        <caption>Exploration Mode Skill Actions</caption>
        <thead>
          <tr>
            <th scope="col">Skill</th>
            <th scope="col">Trained</th>
            <th scope="col">Expert</th>
            <th scope="col">Master</th>
            <th scope="col">Legendary</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="table-scroll-hint">Swipe horizontally on small screens to read all proficiency columns.</p>`;
};
