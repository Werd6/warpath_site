window.WarpathSquadSeed = (function () {
  const { themes, classes } = window.WarpathData;
  const $ = (selector) => document.querySelector(selector);

  const rollDie = (sides) => Math.floor(Math.random() * sides) + 1;

  let showBuildLink = true;

  function displaySeed(theme, warleaderClass) {
    if (!theme || !warleaderClass) return false;

    const themeRollEl = $("#theme-roll");
    const classRollEl = $("#class-roll");

    if (themeRollEl) themeRollEl.textContent = `d20: ${theme.roll}`;
    if ($("#theme-name")) $("#theme-name").textContent = theme.name;
    if ($("#theme-details")) $("#theme-details").textContent = theme.details;
    if (classRollEl) classRollEl.textContent = `d12: ${warleaderClass.roll}`;
    if ($("#class-name")) $("#class-name").textContent = warleaderClass.name;

    const buildLink = $("#build-this-squad");
    if (buildLink) {
      const buildUrl = new URL("/build/", window.location.origin);
      buildUrl.searchParams.set("theme", theme.name);
      buildUrl.searchParams.set("class", warleaderClass.name);
      buildLink.href = buildUrl.pathname + buildUrl.search;
    }

    $("#seed-result")?.classList.remove("hidden");
    return true;
  }

  function rollSeed() {
    const themeRoll = rollDie(20);
    const classRoll = rollDie(12);
    const theme = themes.find((item) => item.roll === themeRoll);
    const warleaderClass = classes.find((item) => item.roll === classRoll);
    displaySeed(theme, warleaderClass);
  }

  function applySeedFromQuery() {
    const params = new URLSearchParams(window.location.search);
    const themeName = params.get("theme");
    const className = params.get("class");

    if (!themeName || !className) return false;

    const theme = themes.find((item) => item.name === themeName);
    const warleaderClass = classes.find((item) => item.name === className);

    return displaySeed(theme, warleaderClass);
  }

  function initSquadSeed(options = {}) {
    showBuildLink = options.showBuildLink !== false;

    const buildLink = $("#build-this-squad");
    if (buildLink) {
      buildLink.classList.toggle("hidden", !showBuildLink);
    }

    $("#roll-seed-button")?.addEventListener("click", rollSeed);
    $("#roll-again-button")?.addEventListener("click", rollSeed);
  }

  return { rollSeed, initSquadSeed, applySeedFromQuery, displaySeed };
})();
