(function initHomeArt() {
  const homeArt = window.WarpathData?.homeArt;
  if (!homeArt) return;

  function assetUrl(path) {
    return path ? encodeURI(path) : "";
  }

  function wireImage(img, path, alt) {
    if (!img || !path) return;

    img.addEventListener(
      "load",
      () => {
        img.closest(".art-card, .gallery-card")?.classList.add("has-art");
      },
      { once: true }
    );
    img.alt = alt;
    img.src = assetUrl(path).replace(/^(\/gallery\/.+)\.png$/i, "$1.webp");
  }

  const heroLabels = {
    "hero-map": "Scenario battle map",
    "hero-warleader": "Warleader portrait",
    "hero-warband": "Warband art",
  };

  Object.entries(heroLabels).forEach(([key, alt]) => {
    const img = document.querySelector(`[data-home-art="${key}"]`);
    const path = homeArt.hero?.[key.replace("hero-", "")];
    wireImage(img, path, alt);
  });

  const promoLabels = {
    "promo-map": "Custom scenario map",
    "promo-warleader": "Warleader portrait",
    "promo-scenario": "Scenario battle map",
    "promo-warband": "Warband concept art",
  };

  Object.entries(promoLabels).forEach(([key, alt]) => {
    const img = document.querySelector(`[data-home-art="${key}"]`);
    const path = homeArt.promo?.[key.replace("promo-", "")];
    wireImage(img, path, alt);
  });
})();
