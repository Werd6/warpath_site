(function () {
  const { PRESETS, DEFAULT_SIZE, PAGE_LETTER, formatPresetOption } = window.WarpathStandeeSizes;
  const { renderStandeeUnit, packStandeeUnits, canvasToPngBlob, loadImageFromFile } =
    window.WarpathStandeeRender;

  const dropzone = document.getElementById("standee-dropzone");
  const fileInput = document.getElementById("standee-file-input");
  const statusEl = document.getElementById("standee-status");
  const queueSection = document.getElementById("standee-queue-section");
  const queueBody = document.getElementById("standee-queue-body");
  const clearButton = document.getElementById("standee-clear-button");
  const generateButton = document.getElementById("standee-generate-button");
  const outputSection = document.getElementById("standee-output-section");
  const outputSummary = document.getElementById("standee-output-summary");
  const warningsEl = document.getElementById("standee-warnings");
  const sheetGrid = document.getElementById("standee-sheet-grid");

  let queue = [];
  let nextId = 1;
  let downloadUrls = [];

  function setStatus(message, isError) {
    statusEl.textContent = message || "";
    statusEl.classList.toggle("is-error", Boolean(isError));
  }

  function revokeDownloadUrls() {
    downloadUrls.forEach((url) => URL.revokeObjectURL(url));
    downloadUrls = [];
  }

  function clearOutput() {
    revokeDownloadUrls();
    sheetGrid.innerHTML = "";
    outputSummary.textContent = "";
    warningsEl.textContent = "";
    warningsEl.classList.add("hidden");
    outputSection.classList.add("hidden");
  }

  function updateQueueVisibility() {
    const hasItems = queue.length > 0;
    queueSection.classList.toggle("hidden", !hasItems);
    generateButton.disabled = !hasItems;
  }

  function buildSizeSelect(selectedId) {
    const select = document.createElement("select");
    select.className = "standee-size-select";

    PRESETS.forEach((preset) => {
      const option = document.createElement("option");
      option.value = preset.id;
      option.textContent = formatPresetOption(preset);
      option.selected = preset.id === selectedId;
      select.appendChild(option);
    });

    return select;
  }

  function renderQueue() {
    queueBody.innerHTML = "";

    queue.forEach((item) => {
      const row = document.createElement("tr");

      const previewCell = document.createElement("td");
      const preview = document.createElement("img");
      preview.className = "standee-queue-thumb";
      preview.src = item.previewUrl;
      preview.alt = "";
      previewCell.appendChild(preview);

      const nameCell = document.createElement("td");
      nameCell.className = "standee-queue-name";
      nameCell.textContent = item.name;

      const sizeCell = document.createElement("td");
      const sizeSelect = buildSizeSelect(item.sizeId);
      sizeSelect.addEventListener("change", () => {
        item.sizeId = sizeSelect.value;
        clearOutput();
      });
      sizeCell.appendChild(sizeSelect);

      const removeCell = document.createElement("td");
      const removeButton = document.createElement("button");
      removeButton.className = "button button-ghost standee-remove-button";
      removeButton.type = "button";
      removeButton.textContent = "Remove";
      removeButton.addEventListener("click", () => {
        removeItem(item.id);
      });
      removeCell.appendChild(removeButton);

      row.append(previewCell, nameCell, sizeCell, removeCell);
      queueBody.appendChild(row);
    });

    updateQueueVisibility();
  }

  function removeItem(id) {
    const index = queue.findIndex((item) => item.id === id);
    if (index === -1) return;

    const [removed] = queue.splice(index, 1);
    URL.revokeObjectURL(removed.previewUrl);
    clearOutput();
    renderQueue();
    setStatus(queue.length ? `${queue.length} image(s) ready.` : "");
  }

  function clearQueue() {
    queue.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    queue = [];
    clearOutput();
    renderQueue();
    fileInput.value = "";
    setStatus("");
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const errors = [];
    let added = 0;

    for (const file of files) {
      try {
        const image = await loadImageFromFile(file);
        queue.push({
          id: nextId++,
          name: file.name,
          file,
          image,
          previewUrl: URL.createObjectURL(file),
          sizeId: DEFAULT_SIZE,
        });
        added += 1;
      } catch (error) {
        errors.push(error.message);
      }
    }

    if (added) {
      clearOutput();
      renderQueue();
      setStatus(`${queue.length} image(s) ready.`);
    }

    if (errors.length) {
      setStatus(errors.join(" "), true);
    }
  }

  async function generateSheets() {
    if (!queue.length) return;

    generateButton.disabled = true;
    setStatus("Generating standee sheets…");

    try {
      const units = queue.map((item) => {
        const preset = window.WarpathStandeeSizes.getPreset(item.sizeId);
        return renderStandeeUnit(item.image, preset.figureInches, PAGE_LETTER.dpi);
      });

      const packed = packStandeeUnits(units, PAGE_LETTER);
      clearOutput();

      const sheetCount = packed.sheets.length;
      outputSummary.textContent = `${queue.length} standee${queue.length === 1 ? "" : "s"} → ${sheetCount} sheet${sheetCount === 1 ? "" : "s"} (US Letter, 300 DPI).`;

      if (packed.warnings.length) {
        warningsEl.textContent = packed.warnings.join(" ");
        warningsEl.classList.remove("hidden");
      }

      for (let index = 0; index < packed.sheets.length; index += 1) {
        const canvas = packed.sheets[index];
        const blob = await canvasToPngBlob(canvas);
        const url = URL.createObjectURL(blob);
        downloadUrls.push(url);

        const card = document.createElement("article");
        card.className = "standee-sheet-card randomizer-card";

        const preview = document.createElement("img");
        preview.className = "standee-sheet-preview";
        preview.src = url;
        preview.alt = `Standee sheet ${index + 1}`;

        const actions = document.createElement("div");
        actions.className = "standee-sheet-actions";

        const downloadLink = document.createElement("a");
        downloadLink.className = "button button-primary";
        downloadLink.href = url;
        downloadLink.download = `warpath-standee-sheet-${index + 1}.png`;
        downloadLink.textContent = `Download sheet ${index + 1}`;

        actions.appendChild(downloadLink);
        card.append(preview, actions);
        sheetGrid.appendChild(card);
      }

      outputSection.classList.remove("hidden");
      setStatus("Sheets ready to download.");
    } catch (error) {
      setStatus(error.message || "Could not generate standee sheets.", true);
    } finally {
      generateButton.disabled = queue.length === 0;
    }
  }

  fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);
    fileInput.value = "";
  });

  clearButton.addEventListener("click", clearQueue);
  generateButton.addEventListener("click", generateSheets);

  ["dragenter", "dragover"].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.add("is-dragover");
    });
  });

  ["dragleave", "drop"].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.remove("is-dragover");
    });
  });

  dropzone.addEventListener("drop", (event) => {
    addFiles(event.dataTransfer.files);
  });

  updateQueueVisibility();
})();
