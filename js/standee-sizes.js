(function () {
  const DPI = 300;

  const PAGE_LETTER = {
    widthInches: 8.5,
    heightInches: 11,
    marginInches: 0.25,
    gapInches: 0.08,
    dpi: DPI,
  };

  const PRESETS = [
    {
      id: "tiny",
      label: "Tiny",
      spaceNote: "Less than 5 ft space",
      figureInches: 0.5,
    },
    {
      id: "small",
      label: "Small",
      spaceNote: "5 ft space",
      figureInches: 0.75,
    },
    {
      id: "medium",
      label: "Medium",
      spaceNote: "5 ft space",
      figureInches: 1.0,
    },
    {
      id: "large",
      label: "Large",
      spaceNote: "10 ft space",
      figureInches: 2.0,
    },
    {
      id: "huge",
      label: "Huge",
      spaceNote: "15 ft space",
      figureInches: 3.0,
    },
    {
      id: "gargantuan",
      label: "Gargantuan",
      spaceNote: "20 ft or more space",
      figureInches: 4.0,
    },
  ];

  const presetById = Object.fromEntries(PRESETS.map((preset) => [preset.id, preset]));

  window.WarpathStandeeSizes = {
    DPI,
    DEFAULT_SIZE: "medium",
    PAGE_LETTER,
    PRESETS,
    getPreset(id) {
      return presetById[id] || presetById.medium;
    },
    getFigureInches(id) {
      return this.getPreset(id).figureInches;
    },
    getFigurePx(id) {
      return Math.round(this.getFigureInches(id) * DPI);
    },
    formatPresetOption(preset) {
      const inches =
        preset.figureInches % 1 === 0
          ? preset.figureInches.toFixed(1)
          : String(preset.figureInches);
      return `${preset.label} — ${preset.spaceNote} (${inches}\")`;
    },
  };
})();
