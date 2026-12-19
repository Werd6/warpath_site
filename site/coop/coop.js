(function () {
  const campaigns = window.WarpathData?.campaigns ?? [];
  const grid = document.getElementById("coop-campaign-grid");

  if (!grid) return;

  const htmlEscape =
    window.WarpathRender?.escapeHtml ??
    ((value) =>
      String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;"));

  grid.innerHTML = campaigns
    .map(
      (campaign) => `
      <article class="coop-campaign-card tool-card">
        <div class="tool-card-header">
          <span class="tool-step">${htmlEscape(String(campaign.missionCount))}</span>
          <div>
            <h2>${htmlEscape(campaign.name)}</h2>
            <p class="coop-campaign-subtitle">${htmlEscape(campaign.subtitle)}</p>
          </div>
        </div>
        <div class="tool-card-body">
          <p>${htmlEscape(campaign.summary)}</p>
          <p class="tool-card-note">${htmlEscape(campaign.playerCount)} · ${htmlEscape(String(campaign.missionCount))} missions</p>
        </div>
        <div class="tool-card-actions">
          <a class="button button-primary" href="${htmlEscape(campaign.href)}">View campaign</a>
        </div>
      </article>`
    )
    .join("");
})();
