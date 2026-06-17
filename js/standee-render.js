(function () {
  const PROTOTYPE_FIGURE_PX = 900;

  const LAYOUT_RATIOS = {
    margin: 120 / PROTOTYPE_FIGURE_PX,
    foldGap: 20 / PROTOTYPE_FIGURE_PX,
    baseHeight: 260 / PROTOTYPE_FIGURE_PX,
    gapToBase: 80 / PROTOTYPE_FIGURE_PX,
    cutPad: 20 / PROTOTYPE_FIGURE_PX,
    foldExtend: 80 / PROTOTYPE_FIGURE_PX,
    baseExtraWidth: 220 / PROTOTYPE_FIGURE_PX,
    slotHeight: 18 / PROTOTYPE_FIGURE_PX,
  };

  function scaleLength(figurePx, ratio, minPx) {
    const value = ratio * figurePx;
    return Math.max(minPx || 1, Math.round(value));
  }

  function renderStandeeUnit(image, figureInches, dpi) {
    const resolvedDpi = dpi || window.WarpathStandeeSizes.DPI;
    const figurePx = Math.round(figureInches * resolvedDpi);
    const scale = figurePx / image.naturalHeight;
    const imgW = Math.max(1, Math.round(image.naturalWidth * scale));
    const imgH = figurePx;

    const margin = scaleLength(figurePx, LAYOUT_RATIOS.margin, 8);
    const foldGap = scaleLength(figurePx, LAYOUT_RATIOS.foldGap, 4);
    const baseHeight = scaleLength(figurePx, LAYOUT_RATIOS.baseHeight, 24);
    const gapToBase = scaleLength(figurePx, LAYOUT_RATIOS.gapToBase, 8);
    const cutPad = scaleLength(figurePx, LAYOUT_RATIOS.cutPad, 4);
    const foldExtend = scaleLength(figurePx, LAYOUT_RATIOS.foldExtend, 12);
    const baseExtraWidth = scaleLength(figurePx, LAYOUT_RATIOS.baseExtraWidth, 40);
    const slotHeight = scaleLength(figurePx, LAYOUT_RATIOS.slotHeight, 4);

    const baseW = imgW + baseExtraWidth;
    const unitW = Math.max(imgW + cutPad * 2, baseW);
    const unitH = margin + imgH + foldGap + imgH + gapToBase + baseHeight + margin;

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(unitW);
    canvas.height = Math.ceil(unitH);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const imgX = (unitW - imgW) / 2;
    const yTop = margin;
    const yBottom = yTop + imgH + foldGap;

    ctx.drawImage(image, imgX, yBottom, imgW, imgH);

    ctx.save();
    ctx.translate(imgX, yTop + imgH);
    ctx.scale(1, -1);
    ctx.drawImage(image, 0, 0, imgW, imgH);
    ctx.restore();

    const lineScale = figurePx / PROTOTYPE_FIGURE_PX;
    const foldLineWidth = Math.max(1, Math.round(3 * lineScale));
    const cutLineWidth = Math.max(1, Math.round(2 * lineScale));
    const baseLineWidth = Math.max(1, Math.round(4 * lineScale));
    const baseFoldWidth = Math.max(1, Math.round(3 * lineScale));
    const slotLineWidth = Math.max(1, Math.round(3 * lineScale));
    const fontSize = Math.max(10, Math.round(16 * lineScale));
    const labelFontSize = Math.max(9, Math.round(14 * lineScale));

    const foldY = yTop + imgH + foldGap / 2;

    ctx.strokeStyle = "#808080";
    ctx.lineWidth = foldLineWidth;
    ctx.beginPath();
    ctx.moveTo(imgX - foldExtend, foldY);
    ctx.lineTo(imgX + imgW + foldExtend, foldY);
    ctx.stroke();

    ctx.fillStyle = "#808080";
    ctx.font = `${labelFontSize}px sans-serif`;
    ctx.fillText("FOLD", imgX + imgW + foldExtend + Math.round(8 * lineScale), foldY + labelFontSize / 3);

    ctx.strokeStyle = "#d3d3d3";
    ctx.lineWidth = cutLineWidth;
    ctx.strokeRect(imgX - cutPad, yTop - cutPad, imgW + cutPad * 2, imgH + foldGap + imgH + cutPad * 2);

    const baseY = yBottom + imgH + gapToBase;
    const baseX = (unitW - baseW) / 2;

    ctx.strokeStyle = "#000000";
    ctx.lineWidth = baseLineWidth;
    ctx.strokeRect(baseX, baseY, baseW, baseHeight);

    ctx.strokeStyle = "#808080";
    ctx.lineWidth = baseFoldWidth;
    ctx.beginPath();
    ctx.moveTo(baseX + baseW / 3, baseY);
    ctx.lineTo(baseX + baseW / 3, baseY + baseHeight);
    ctx.moveTo(baseX + (2 * baseW) / 3, baseY);
    ctx.lineTo(baseX + (2 * baseW) / 3, baseY + baseHeight);
    ctx.stroke();

    const slotW = Math.max(12, Math.floor(imgW / 2));
    const slotX = unitW / 2 - slotW / 2;
    const slotY = baseY + baseHeight / 2 - slotHeight / 2;

    ctx.lineWidth = slotLineWidth;
    ctx.strokeStyle = "#000000";
    ctx.strokeRect(slotX, slotY, slotW, slotHeight);

    ctx.fillStyle = "#000000";
    ctx.font = `${fontSize}px sans-serif`;
    ctx.fillText("STANDEE BASE - cut, fold, insert tab", baseX + Math.round(20 * lineScale), baseY + Math.round(28 * lineScale));

    return {
      canvas,
      width: canvas.width,
      height: canvas.height,
      warnings: [],
    };
  }

  function createSheet(pageSpec) {
    const dpi = pageSpec.dpi;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(pageSpec.widthInches * dpi);
    canvas.height = Math.round(pageSpec.heightInches * dpi);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return { canvas, ctx };
  }

  function packStandeeUnits(units, pageSpec) {
    const marginPx = Math.round(pageSpec.marginInches * pageSpec.dpi);
    const gapPx = Math.round((pageSpec.gapInches || 0.08) * pageSpec.dpi);
    const usableW = Math.round(pageSpec.widthInches * pageSpec.dpi) - marginPx * 2;
    const usableH = Math.round(pageSpec.heightInches * pageSpec.dpi) - marginPx * 2;

    const sheets = [];
    let sheet = null;
    let cursorX = marginPx;
    let cursorY = marginPx;
    let rowHeight = 0;
    const warnings = [];

    function startSheet() {
      sheet = createSheet(pageSpec);
      sheets.push(sheet.canvas);
      cursorX = marginPx;
      cursorY = marginPx;
      rowHeight = 0;
    }

    function fitsHorizontally(width) {
      return width <= usableW;
    }

    function fitsVertically(height, y) {
      return y + height <= marginPx + usableH;
    }

    startSheet();

    units.forEach((unit) => {
      if (!fitsHorizontally(unit.width)) {
        warnings.push("One or more standees are wider than the printable area and may clip.");
      }

      if (cursorX !== marginPx && cursorX + unit.width > marginPx + usableW) {
        cursorX = marginPx;
        cursorY += rowHeight + gapPx;
        rowHeight = 0;
      }

      if (!fitsVertically(unit.height, cursorY)) {
        if (cursorX !== marginPx || cursorY !== marginPx) {
          startSheet();
        }
      }

      if (!fitsVertically(unit.height, cursorY)) {
        warnings.push("One or more standees are taller than a single sheet and may clip.");
      }

      sheet.ctx.drawImage(unit.canvas, cursorX, cursorY);
      cursorX += unit.width + gapPx;
      rowHeight = Math.max(rowHeight, unit.height);
    });

    return {
      sheets: sheets.map((canvas) => canvas),
      warnings: [...new Set(warnings)],
    };
  }

  function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        reject(new Error("Could not create PNG from canvas."));
      }, "image/png");
    });
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith("image/")) {
        reject(new Error(`Unsupported file type: ${file.name}`));
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      const image = new Image();

      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(image);
      };

      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`Could not load image: ${file.name}`));
      };

      image.src = objectUrl;
    });
  }

  window.WarpathStandeeRender = {
    renderStandeeUnit,
    packStandeeUnits,
    canvasToPngBlob,
    loadImageFromFile,
  };
})();
