import * as d3 from "d3";
import Graph from "graphology";
import indexHtml from "../index.html?raw";
import { addReticulationEdges, buildNetwork, combineMetadataRows, normalizeMetadataRows, findMetadataIdColumns, parseDataset, parseMetadata, summarizeMetadata } from "./network.js";
import { isDateValue } from "./utils.js";
import { exportPlot as runExportPlot } from "./exports.js";
import { deriveDisplayGraph as deriveMixedDisplayGraph } from "./display.js";
import { createPaletteController } from "./palette.js";
import "./widget.css";

const MISSING_COLOR = "#808080";
const isMissing = (value) => value === undefined || value === null || value === "";
const EDGE_COLOR = d3.interpolateRgb.gamma(2.2)("#35595c", "#c9d8d7");
const COMPRESSED_FILE_FORMATS = [ { suffix: ".vcf.gz", format: "vcf.gz", field: "compressedVcf" }, { suffix: ".fasta.gz", format: "fasta.gz", field: "compressedFasta" }, { suffix: ".fa.gz", format: "fasta.gz", field: "compressedFasta" },
  { suffix: ".fas.gz", format: "fasta.gz", field: "compressedFasta" }, { suffix: ".fna.gz", format: "fasta.gz", field: "compressedFasta" }, { suffix: ".zip", format: "zip", field: "compressedArchive" },
];
const PLAIN_FILE_FORMATS = [ { suffix: ".vcf", field: "vcf" }, { suffix: ".json", field: "distanceMatrix" }, { pattern: /\.(fa|fas|fasta|fna)$/, field: "fasta" } ];

function detectCompressedFile(fileName) {
  return COMPRESSED_FILE_FORMATS.find(({ suffix }) => fileName.endsWith(suffix)) ?? null;
}

function sourceFromFile(name, fileName, text, bytes, compressed) {
  const source = { name };
  if (compressed) {
    source[compressed.field] = bytes;
    source.compressedFormat = compressed.format;
    return source;
  }
  const plain = PLAIN_FILE_FORMATS.find(({ suffix, pattern }) => suffix ? fileName.endsWith(suffix) : pattern.test(fileName));
  if (!plain) {
    throw new Error("Supported files are FASTA, compressed FASTA, VCF, VCF.GZ, ZIP containing one FASTA or VCF, and distance JSON.");
  }
  source[plain.field] = text;
  return source;
}

function datasetPartToSource(part) {
  if (part.compressedVcf !== undefined) {
    return { input: part.compressedVcf, format: part.compressedFormat, metadata: part.metadata };
  }
  if (part.compressedFasta !== undefined) {
    return { input: part.compressedFasta, format: part.compressedFormat, metadata: part.metadata };
  }
  if (part.compressedArchive !== undefined) {
    return { input: part.compressedArchive, format: part.compressedFormat, metadata: part.metadata };
  }
  if (part.fasta !== undefined) {
    return { input: part.fasta, format: "fasta", metadata: part.metadata };
  }
  if (part.vcf !== undefined) {
    return { input: part.vcf, format: "vcf", metadata: part.metadata };
  }
  if (part.distanceMatrix !== undefined) {
    let input = part.distanceMatrix;
    if (typeof input !== "string") {
      input = JSON.stringify(input);
    }
    return { input, format: "matrix", metadata: part.metadata };
  }
  return { input: part, metadata: part.metadata };
}

function addSourceToPayload(source, payload) {
  if (source.compressedVcf !== undefined || source.compressedFasta !== undefined || source.compressedArchive !== undefined) {
    Object.assign(payload, { bytes: source.compressedVcf ?? source.compressedFasta ?? source.compressedArchive, format: source.compressedFormat });
  } else if (source.fasta !== undefined) {
    Object.assign(payload, { text: source.fasta, format: "fasta" });
  } else if (source.vcf !== undefined) {
    Object.assign(payload, { text: source.vcf, format: "vcf" });
  } else if (source.distanceMatrix !== undefined) {
    let text = source.distanceMatrix;
    if (typeof text !== "string") {
      text = JSON.stringify(text);
    }
    Object.assign(payload, { text, format: "matrix" });
  } else if (source.samples) {
    payload.dataset = source;
  } else {
    throw new Error("Dataset requires fasta, vcf, or distanceMatrix.");
  }
}

/** Create an independent synchronous widget. */

/*
 Current options:
 - metric: 'bitwise' or 'proportion' for FASTA/VCF
 - distance cutoff: starts at 0 and extends to the largest MSN edge difference
 - includeTies: false by default; tied edge handling follows algorithm
 - colorBy: initial color variable
*/
export function msnWidget(container, datasets = [], options = {}) {
  let host = container;
  if (typeof container === "string") {
    host = document.querySelector(container);
  }
  const documentTemplate = document.createElement("template");
  documentTemplate.innerHTML = indexHtml;
  const template = documentTemplate.content.querySelector("#msnw-template");
  const root = template.content.cloneNode(true).firstElementChild;

  host.append(root);
  const find = (selector) => root.querySelector(selector);
  const control = (name) => find(`[data-control="${name}"]`), collapsiblePanel = find(".msnw-collapsible-panel"), settings = find(".msnw-settings");
  const datasetSelect = control("dataset");
  const metadataTableSelect = control("metadata-table");
  const metadataIdColumnSelect = control("metadata-id-column");
  const measureControls = [...root.querySelectorAll("[data-measure-control]")];
  const datasetUpload = control("input").closest(".msnw-file-button");
  const metadataUpload = control("metadata").closest(".msnw-file-button");
  const datasetSelectLabel = datasetSelect.closest("label");
  const metadataTableLabel = metadataTableSelect.closest("label");
  const metadataIdColumnLabel = metadataIdColumnSelect.closest("label");
  const tabs = [...root.querySelectorAll("[data-tab]")];
  const floatingControls = find(".msnw-floating");
  const floatingActions = find(".msnw-floating-actions");
  const legendsCollapse = document.createElement("button");
  legendsCollapse.type = "button";
  legendsCollapse.className = "msnw-legend-collapse";
  legendsCollapse.dataset.action = "toggle-legends";
  legendsCollapse.setAttribute("aria-label", "Collapse legends");
  legendsCollapse.title = "Collapse legends";
  legendsCollapse.setAttribute("aria-expanded", "true");
  legendsCollapse.innerHTML = '<span aria-hidden="true">⌃</span>';
  const legends = find(".msnw-legends");
  const emptyState = find(".msnw-empty");

  find('[data-action="contract-all"]').replaceChildren(document.createTextNode("Contract all"));
  find('[data-action="expand-all"]').replaceChildren(document.createTextNode("Expand all"));
  find('[data-action="hide"]').innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14m-9 0V4h4v3m-7 0 1 13h8l1-13M10 11v6m4-6v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="msnw-sr-only">Hide selection</span>';
  find('[data-action="hide"]').setAttribute("aria-label", "Hide selection");
  find('[data-action="hide"]').setAttribute("title", "Hide selection");

  const svg = d3.select(find(".msnw-canvas"));
  const layer = svg.append("g"), boundaryLayer = layer.append("g"), linkLayer = layer.append("g"), nodeLayer = layer.append("g");
  const lassoPath = svg.append("path").attr("fill", "#287b7820").attr("stroke", "#287b78").attr("stroke-width", 1.5).attr("pointer-events", "none");
  const configuredDistanceCutoff = Number.isFinite(Number(options.distanceCutoff)) ? Number(options.distanceCutoff) : null;
  const configuredThreshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : null;
  
  let graph = null, msnGraph = null, distanceMatrix = null, differenceCountMatrix = null, mutationMatrix = null, canShowMutationCounts = false, includeTies = Boolean(options.includeTies), includeReticulations = Boolean(options.includeReticulations), tau = Number(options.tau) || 0, edgeDisplay = ["mutations", "mutation"].includes(options.edgeDisplay) ? "mutation" : ["similarity", "distance"].includes(options.edgeDisplay) ? "distance" : null, stats = null, clusters = new Map(), simulation, renderVersion = 0, destroyed = false, busy = false, dragging = false, request = 0, fileOperation = 0, width = 1000,
    height = 600, maxDistanceCutoff = 0, distanceCutoff = 0, hasLoadedNetwork = false, view = "collapsed", activeTab = "data", settingsOpen = true, toolbarOpen = true, paletteOpen = false, clusterExpansion = new Map();
  let metadata = [], metadataTables = [], currentSource = null, allSampleIds = [], groupChoices = [], activeSampleIds = null, excludedSampleIds = new Set(), hidden = new Set(), selected = new Set(), lastSelected = null;
  let rendered = { nodes: [], links: [] }, boundaries = [], nodeSelection, boundarySelection, edgeDomain = [0, 1], colorScale = null, colorField = "", legendTitle = "", sizeLegendNode = null, edgeLegendDrawing = null, activeMeasure = { type: "distance", title: "Sequence differences", unit: "" };

  const positions = new Map();
  const clusterCutoffLabel = control("distance-cutoff").closest("label");
  clusterCutoffLabel.firstChild.textContent = "Cluster distance cutoff ";
  const viewControls = find(".msnw-view");
  const recalculateControl = find('[data-action="recalculate-hidden"]');
  const unhideControl = find('[data-action="unhide"]');
  const tiesControl = document.createElement("label");
  tiesControl.className = "msnw-check";
  const tiesInput = document.createElement("input");
  tiesInput.type = "checkbox";
  tiesInput.dataset.control = "include-ties";
  tiesInput.checked = includeTies;
  tiesControl.append(tiesInput, document.createTextNode(" Include ties"));
  const reticulationControl = document.createElement("label");
  reticulationControl.className = "msnw-check";
  const reticulationInput = document.createElement("input");
  reticulationInput.type = "checkbox";
  reticulationInput.dataset.control = "include-reticulations";
  reticulationInput.checked = includeReticulations;
  reticulationControl.append(reticulationInput, document.createTextNode(" Include reticulations"));
  const tauControl = document.createElement("label");
  tauControl.textContent = "Reticulation tolerance ";
  const tauOutput = document.createElement("output");
  tauOutput.dataset.value = "tau";
  tauOutput.textContent = tau.toFixed(3);

  const tauSlider = document.createElement("input");
  tauSlider.type = "range";
  tauSlider.dataset.control = "tau";
  tauSlider.min = "0";
  tauSlider.max = "2";
  tauSlider.step = "0.01";
  tauSlider.value = String(tau);
  tauSlider.disabled = !includeReticulations;
  tauControl.append(tauOutput, tauSlider);

  const edgeControl = document.createElement("label");
  edgeControl.textContent = "Edge labels: ";
  const edgeSelect = document.createElement("select");
  edgeSelect.dataset.control = "edge-display";
   edgeSelect.append(new Option("Distance", "distance"), new Option("Mutation", "mutation"));
   edgeSelect.value = edgeDisplay ?? "distance";
  edgeControl.append(edgeSelect);
  find('[data-panel="network"]').append(edgeControl);

  floatingControls.append(clusterCutoffLabel, viewControls, tiesControl, reticulationControl, tauControl, floatingActions);
  floatingActions.append(recalculateControl, unhideControl);
  let datasetList;
  if (Array.isArray(datasets)) {
    datasetList = datasets.map((dataset) => structuredClone(dataset));
  } else {
    datasetList = [structuredClone(datasets)];
  }
  const metadataByDataset = new WeakMap(), metadataSelectionByDataset = new WeakMap(), measureSettingsByDataset = new WeakMap(), layoutSettingsByDataset = new WeakMap(), edgeDomainByDataset = new WeakMap(), cutoffMaxByDataset = new WeakMap(), cutoffByDataset = new WeakMap(), publicSources = new WeakMap(), reportedErrors = new WeakSet();
  const sizeLegendDimensions = { width: 190, height: 86 };

  function scaleSizeLegend(scale) {
    if (!sizeLegendNode) {
      return;
    }
    // Grow only the node-size SVG. Other legends retain a stable visual size.
    find(".msnw-legends").style.transform = "";
    const circles = [...sizeLegendNode.querySelectorAll("circle")], labels = [...sizeLegendNode.querySelectorAll("[data-frequency]")], radii = circles.map((circle) => Number(circle.dataset.baseRadius) * scale);
    const preferredGap = 16, horizontalMargin = Math.max(3, Math.min(18, 8 + (1 - scale) * 10)), titleBottom = 16, circleTitleGap = 8, bottomMargin = 8, maximumRadius = Math.max(...radii);
    const radiusTotal = radii.reduce((sum, radius) => sum + radius, 0);
    const minimumWidth = 2 * horizontalMargin + 2 * radiusTotal + preferredGap * (radii.length - 1), width = Math.max(sizeLegendDimensions.width, minimumWidth);
    const horizontalOverflow = Math.max(0, minimumWidth - sizeLegendDimensions.width);
    const horizontalGap = radii.length > 1 ? Math.max(preferredGap, (width - 2 * horizontalMargin - 2 * radiusTotal) / (radii.length - 1)) : 0, verticalGap = 18 + horizontalOverflow * 0.15;

    let x = horizontalMargin;
    const centers = radii.map((radius) => {
      const center = x + radius;
      x += radius * 2 + horizontalGap;
      return center;
    });
    const circleY = titleBottom + circleTitleGap + maximumRadius, labelY = circleY + maximumRadius + verticalGap, height = labelY + bottomMargin;
    sizeLegendNode.setAttribute("width", width);
    sizeLegendNode.setAttribute("height", height);
    sizeLegendNode.setAttribute("viewBox", `0 0 ${width} ${height}`);
    
    circles.forEach((circle, index) => {
      circle.setAttribute("r", radii[index]);
      circle.setAttribute("cx", centers[index]);
      circle.setAttribute("cy", circleY);
      labels[index]?.setAttribute("x", centers[index]);
      labels[index]?.setAttribute("y", labelY);
    });
  }
  const zoom = d3
    .zoom()
    .scaleExtent([0.05, 1.5])
    .filter((event) => {
      if (!control("pan").checked || control("lasso").checked || event.shiftKey || event.type === "dblclick") {
        return false;
      }
      return (!event.button && (event.type === "wheel" || event.target === svg.node()));
    })
    .on("zoom", (event) => {
      layer.attr("transform", event.transform);
      control("zoom").value = event.transform.k;
      find('[data-value="zoom"]').textContent = `${event.transform.k.toFixed(2)}×`;
      scaleSizeLegend(event.transform.k);
      updateHideButton();
    });
  svg.call(zoom).on("dblclick.zoom", null);

  function reportError(error) {
    if (destroyed || error?.name === "AbortError") {
      return;
    }
    const reported = error instanceof Error ? error : new Error(String(error));
    if (reportedErrors.has(reported)) {
      return;
    }
    reportedErrors.add(reported);
    console.error("[MSN widget]", reported);
  }

  function createMetadataTable(name, data, idColumn, deferIdDetection = false) {
    if (typeof data !== "string") {
      return { name, rows: data };
    }
    if (deferIdDetection) {
      return { name, raw: data, idColumns: [], idColumn: idColumn ?? null, rows: [] };
    }
    const idColumns = findMetadataIdColumns(data, allSampleIds);
    if (!idColumns.length) {
      if (!allSampleIds.length) {
        return { name, raw: data, idColumns: [], idColumn: null, rows: [] };
      }
      throw new Error("Metadata must contain a column matching loaded sample IDs.");
    }
    const selectedIdColumn = idColumn && idColumns.includes(idColumn) ? idColumn : idColumns[0];
    return { name, raw: data, idColumns, idColumn: selectedIdColumn, rows: parseMetadata(data, { idColumn: selectedIdColumn, sampleIds: allSampleIds }) };
  }

  function setSettingsOpen(open) {
    settingsOpen = open;
    settings.hidden = !open;
    root.querySelectorAll("[data-tab]").forEach((tab) => tab.setAttribute("aria-expanded", String(open && tab.dataset.tab === activeTab)));
  }

  function updateAvailability() {
    const datasetLoaded = graph !== null;
    const metadataLoaded = metadataTables.length > 0;

    datasetSelectLabel.hidden = false;
    datasetSelect.disabled = !datasetLoaded;
    metadataTableLabel.hidden = !datasetLoaded;
    metadataUpload.hidden = !datasetLoaded;
    metadataIdColumnLabel.hidden = !metadataLoaded;
    datasetUpload.hidden = false;
    floatingControls.hidden = !datasetLoaded;
    find('[data-action="recalculate-hidden"]').hidden = false;
    tauSlider.disabled = !includeReticulations;
    legends.hidden = !datasetLoaded;
    emptyState.hidden = !datasetLoaded || rendered.nodes.length > 0;
    find('[data-action="refresh-layout"]').disabled = !datasetLoaded;

    tabs.forEach((tab) => {
      const available = datasetLoaded || tab.dataset.tab === "data";
      tab.disabled = !available;
      tab.setAttribute("aria-disabled", String(!available));
      if (available) {
        tab.removeAttribute("tabindex");
      } else {
        tab.setAttribute("tabindex", "-1");
      }
    });

    if (!datasetLoaded && activeTab !== "data") {
      activeTab = "data";
      setPaletteOpen(false);
      root.querySelectorAll("[data-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.panel !== activeTab;
      });
      setSettingsOpen(true);
    }
  }

  function setToolbarOpen(open) {
    toolbarOpen = open;
    collapsiblePanel.classList.toggle("msnw-panel-collapsed", !open);
    const toggle = find(".msnw-menu-toggle");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.classList.toggle("collapsed", !open);
  }

  function setPaletteOpen(open) {
    paletteOpen = open;
    find("[data-palette-panel]").hidden = !open;
    find('[data-action="toggle-palette"]').setAttribute("aria-expanded", String(open));
  }

  async function buildNetworkResult(payload) {
    let dataset;
    if (payload.sources) {
      dataset = {
        datasets: payload.sources.map((source) => {
          let parsed = source.input;
          if (source.format) {
            parsed = parseDataset(source.input, source.format, payload.options);
          }
          return { ...parsed, metadata: source.metadata };
        }),
        metadata: payload.metadata,
      };
    } else if (payload.text !== undefined) {
      dataset = parseDataset(payload.text, payload.format, payload.options);
    } else if (payload.bytes !== undefined) {
      dataset = parseDataset(payload.bytes, payload.format, payload.options);
    } else {
      dataset = payload.dataset;
    }
    const result = buildNetwork(dataset, payload.options);
    return { graph: result.graph.export(), distanceMatrix: result.distanceMatrix, mutationMatrix: result.mutationMatrix, canShowMutationCounts: result.canShowMutationCounts, stats: result.stats, metadata: result.metadata };
  }

  function getGroupSampleIds() {
    const choice = groupChoices[Number(control("group-value").value)];
    if (!control("group-by").value || !control("group-value").value || !choice) {
      return undefined;
    }
    const records = new Map(metadata.map((row) => [row.id, row]));
    return allSampleIds.filter((id) => {
      const value = records.get(id)?.[control("group-by").value];
      if (choice.missing) {
        return isMissing(value);
      }
      return String(value) === choice.value;
    });
  }

  const formatMeasureValue = (value) => {
    if (!Number.isFinite(Number(value))) return "—";
    const number = Number(value);
    return Number.isInteger(number) ? String(number) : String(Number(number.toPrecision(3)));
  };

  function measureValueLabel(value) {
    const formatted = formatMeasureValue(value);
    return activeMeasure.unit ? `${formatted} ${activeMeasure.unit}` : formatted;
  }

  const measureCacheKey = (measure) => measure?.mode ?? "matrix";

  function cacheForDataset(cache, source) {
    if (!source) return new Map();
    if (!cache.has(source)) cache.set(source, new Map());
    return cache.get(source);
  }

  const defaultLayoutSettings = () => ({ strength: 180, maxDistance: null });

  function layoutSettingsFor(source) {
    if (!source) return defaultLayoutSettings();
    if (!layoutSettingsByDataset.has(source)) {
      layoutSettingsByDataset.set(source, defaultLayoutSettings());
    }
    return layoutSettingsByDataset.get(source);
  }

  function syncLayoutControls(source = currentSource) {
    const layout = layoutSettingsFor(source);
    control("repulsion-strength").value = String(layout.strength);
    find('[data-value="repulsion-strength"]').value = String(layout.strength);
    find('[data-value="repulsion-strength"]').textContent = String(layout.strength);
    const rangeInput = control("repulsion-distance");
    const unlimited = layout.maxDistance === null;
    rangeInput.value = unlimited ? rangeInput.max : String(layout.maxDistance);
    rangeInput.setAttribute("aria-valuetext", unlimited ? "Unlimited" : `${layout.maxDistance} layout units`);
    find('[data-value="repulsion-distance"]').value = unlimited ? "Unlimited" : String(layout.maxDistance);
    find('[data-value="repulsion-distance"]').textContent = unlimited ? "Unlimited" : String(layout.maxDistance);
  }

  function seedRefreshPositions(nodes) {
    if (!nodes.length) return;
    const seed = (Math.imul(++layoutRefreshSequence, 0x9e3779b1) ^ nodes.length) >>> 0;
    let state = seed || 1;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    nodes.forEach((node) => {
      node.x = width * (0.2 + random() * 0.6);
      node.y = height * (0.2 + random() * 0.6);
      node.vx = 0;
      node.vy = 0;
      node.fx = null;
      node.fy = null;
    });
  }

  function applyLayoutSettings() {
    if (!currentSource || destroyed) return;
    const layout = layoutSettingsFor(currentSource);
    const charge = simulation?.force("charge");
    if (!charge) return;
    charge.strength(-layout.strength).distanceMax(layout.maxDistance ?? Infinity);
    simulation.alpha(Math.max(simulation.alpha(), 0.25)).restart();
  }

  function measureSettingsFor(source) {
    return cacheForDataset(measureSettingsByDataset, source);
  }

  function rememberMeasure(source, measure) {
    if (!source || !measure) return;
    const settings = measureSettingsFor(source);
    const key = measureCacheKey(measure);
    settings.set(key, { ...measure });
    settings.activeKey = key;
  }

  function currentMeasureFor(source) {
    const settings = measureSettingsFor(source);
    return settings.get(settings.activeKey);
  }

  function defaultSequenceMeasure(mode, kind) {
    const alignment = kind === "alignment";
    return {
      type: "distance",
      mode,
      title: alignment ? mode === "count" ? "Base difference" : "Proportion distance" : mode === "count" ? "Genotype difference" : "Proportion distance",
      unit: mode === "count" ? alignment ? "bases" : "genotype calls" : "proportion",
    };
  }

  function sequenceKindForStats() {
    return stats?.combinedKinds?.length === 1 ? stats.combinedKinds[0] : stats?.kind;
  }

  function defaultMeasureForCurrentMode() {
    if (activeMeasure.mode) return defaultSequenceMeasure(activeMeasure.mode, sequenceKindForStats());
    const type = activeMeasure.type === "similarity" ? "similarity" : "distance";
    return { type, title: type === "similarity" ? "Similarity" : "Distance", unit: "" };
  }

  function displayedCutoffValue() {
    return stats?.kind === "matrix" && !activeMeasure.mode && activeMeasure.type === "similarity" ? 1 - distanceCutoff : distanceCutoff;
  }

  function supportsSimilarityThresholdCompatibility() {
    if (activeMeasure.mixed || activeMeasure.mode === "count") return false;
    if (activeMeasure.mode === "proportion") return true;
    if (stats?.kind !== "matrix" || activeMeasure.type === "similarity") return true;
    const matrix = matrixObjectFor(currentSource);
    return Boolean(matrix?.matrix?.flat().every((value) => Number.isFinite(value) && value >= 0 && value <= 1));
  }

  function updateCutoffControl() {
    const input = control("distance-cutoff");
    const output = find('[data-value="distance-cutoff"]');
    const similarity = stats?.kind === "matrix" && !activeMeasure.mode && activeMeasure.type === "similarity";
    const labelText = activeMeasure.mixed
      ? "Cluster distance cutoff (mixed measures) "
      : similarity
        ? "Similarity threshold "
        : `${activeMeasure.title || "Distance"} cutoff `;
    clusterCutoffLabel.firstChild.textContent = labelText;
    if (activeMeasure.mixed) {
      output.textContent = "Not comparable";
      input.disabled = true;
      return;
    }
    input.disabled = false;
    const value = displayedCutoffValue();
    output.textContent = measureValueLabel(value);
    const rangeDistanceMax = maxDistanceCutoff > 0 ? maxDistanceCutoff : Math.max(1, distanceCutoff);
    const sliderStep = rangeDistanceMax > 0
      ? Number.isInteger(rangeDistanceMax) && !similarity ? "1" : String((similarity ? 1 : rangeDistanceMax) / 1000)
      : "0.001";
    input.min = similarity ? String(1 - rangeDistanceMax) : "0";
    input.max = similarity ? "1" : String(rangeDistanceMax);
    input.step = sliderStep;
    input.value = String(value);
  }

  function matrixObjectFor(source) {
    if (!source) return null;
    if (source.distanceMatrix === undefined) {
      if (source.kind === "matrix" && source.matrix) {
        return { matrix: source.matrix, type: source.measure?.type ?? "distance", title: source.measure?.title, unit: source.measure?.unit, parsed: true };
      }
      return null;
    }
    if (typeof source.distanceMatrix === "string") {
      try {
        source.distanceMatrix = JSON.parse(source.distanceMatrix);
      } catch {
        return null;
      }
    }
    return source.distanceMatrix && typeof source.distanceMatrix === "object" ? source.distanceMatrix : null;
  }

  function matrixValues(matrix) {
    if (ArrayBuffer.isView(matrix)) return Array.from(matrix);
    return Array.isArray(matrix) ? matrix.flat(Infinity) : [];
  }

  function invertMatrixValues(matrix) {
    if (ArrayBuffer.isView(matrix)) return matrix.constructor.from(matrix, (value) => 1 - value);
    if (Array.isArray(matrix)) return matrix.map((row) => Array.isArray(row) ? row.map((value) => 1 - value) : 1 - row);
    return matrix;
  }

  function setMeasureControlsVisible(visible) {
    measureControls.forEach((control) => { control.hidden = !visible; });
  }

  function syncMeasureControls() {
    const matrix = matrixObjectFor(currentSource);
    const visible = Boolean(stats?.samples);
    setMeasureControlsVisible(visible);
    if (!visible) return;
    const titleControl = control("measure-title");
    const defaults = activeMeasure.mode
      ? [defaultSequenceMeasure(activeMeasure.mode, sequenceKindForStats()).title, activeMeasure.mode === "count" ? "Mutation count" : "Difference proportion"]
      : ["Distance", "Similarity"];
    const titleChoices = [...new Set([...defaults, "Custom"].filter(Boolean))];
    titleControl.replaceChildren(...titleChoices.map((title) => new Option(title, title)));
    const isPreset = titleChoices.includes(activeMeasure.title) && activeMeasure.title !== "Custom";
    titleControl.value = isPreset ? activeMeasure.title : "Custom";
    const customTitle = control("measure-title-custom");
    customTitle.value = isPreset ? "" : activeMeasure.title ?? "";
    customTitle.hidden = titleControl.value !== "Custom";
    customTitle.closest("label").hidden = titleControl.value !== "Custom";
    customTitle.disabled = Boolean(activeMeasure.mixed);
    control("measure-unit").value = activeMeasure.unit ?? "";
    titleControl.disabled = Boolean(activeMeasure.mixed);
    control("measure-unit").disabled = Boolean(activeMeasure.mixed);
    syncEdgeDisplayControl();
  }

  function syncEdgeDisplayControl() {
    if (!stats?.samples) return;
    const sequence = Boolean(activeMeasure.mode);
    const choices = sequence
      ? [
        { value: "distance", label: "Distance" },
        ...(canShowMutationCounts ? [{ value: "mutation", label: "Mutation" }] : []),
      ]
      : [
        { value: "distance", label: "Distance values" },
        { value: "similarity", label: "Similarity values" },
      ];
    edgeSelect.replaceChildren(...choices.map(({ value, label }) => new Option(label, value)));
    const selected = sequence ? edgeDisplay ?? (activeMeasure.mode === "count" ? "mutation" : "distance") : edgeDisplay === "similarity" ? "similarity" : activeMeasure.type;
    edgeSelect.value = choices.some(({ value }) => value === selected) ? selected : choices[0].value;
    edgeDisplay = sequence ? edgeSelect.value : edgeSelect.value;
  }

  function refreshMeasurePresentation() {
    if (stats) stats.measure = { ...activeMeasure };
    updateCutoffControl();
    updateLegends();
    renderLinks();
  }

  function updateNetworkMeasure(controlName, value) {
    const matrixData = matrixObjectFor(currentSource);
    if (controlName === "edge-display") {
      const requestedMode = value === "mutation" ? "count" : value === "distance" ? "proportion" : value;
      if (activeMeasure.mode) {
        if (requestedMode === activeMeasure.mode) {
          edgeDisplay = value;
          render();
          return;
        }
        const settings = measureSettingsFor(currentSource);
        activeMeasure = { ...(settings.get(requestedMode) ?? defaultSequenceMeasure(requestedMode, sequenceKindForStats())) };
        edgeDisplay = value;
        rememberMeasure(currentSource, activeMeasure);
        run(load(currentSource, { preserveMetadata: true, measure: activeMeasure }));
        return;
      }
      if (!matrixData || stats?.kind !== "matrix") return;
      const nextType = value;
      if (nextType === activeMeasure.type) return;
      if (!["distance", "similarity"].includes(nextType)) return;
      const values = matrixValues(matrixData.matrix);
      if (!values.every((item) => Number.isFinite(item) && item >= 0 && item <= 1)) {
        syncMeasureControls();
        return;
      }
      if (matrixData.parsed && currentSource.kind === "matrix") {
        currentSource.measure = { ...currentSource.measure, type: nextType };
      } else {
        matrixData.matrix = invertMatrixValues(matrixData.matrix);
        matrixData.type = nextType;
      }
      const isDefaultTitle = activeMeasure.title === "Distance" || activeMeasure.title === "Similarity";
      activeMeasure = {
        ...activeMeasure,
        type: nextType,
        title: isDefaultTitle ? nextType === "similarity" ? "Similarity" : "Distance" : activeMeasure.title,
      };
      rememberMeasure(currentSource, activeMeasure);
      edgeDisplay = nextType === "similarity" ? "similarity" : "distance";
      run(load(currentSource, { preserveMetadata: true, measure: activeMeasure }));
      return;
    }
    const defaults = defaultMeasureForCurrentMode();
    if (controlName === "measure-title") activeMeasure.title = value === "Custom" ? control("measure-title-custom").value.trim().slice(0, 120) || defaults.title : value;
    if (controlName === "measure-title-custom") activeMeasure.title = value.trim().slice(0, 120) || defaults.title;
    if (controlName === "measure-unit") activeMeasure.unit = value.trim().slice(0, 40) || defaults.unit;
    rememberMeasure(currentSource, activeMeasure);
    syncMeasureControls();
    refreshMeasurePresentation();
  }

  function updateDistanceCutoffRange() {
    const edgeWeights = graph?.edges().map((edge) => graph.getEdgeAttribute(edge, "weight")) ?? [];
    const measureKey = measureCacheKey(activeMeasure);
    const maximums = cacheForDataset(cutoffMaxByDataset, currentSource);
    maxDistanceCutoff = maximums.get(measureKey) ?? Math.max(0, ...edgeWeights);
    maximums.set(measureKey, maxDistanceCutoff);
    const cutoffs = cacheForDataset(cutoffByDataset, currentSource);
    const configured = cutoffs.size === 0
      ? configuredDistanceCutoff ?? (configuredThreshold !== null && supportsSimilarityThresholdCompatibility() ? 1 - configuredThreshold : 0)
      : 0;
    const requestedCutoff = cutoffs.has(measureKey) ? cutoffs.get(measureKey) : configured;
    distanceCutoff = Math.max(0, Math.min(maxDistanceCutoff, requestedCutoff));
    hasLoadedNetwork = true;
    cutoffs.set(measureKey, distanceCutoff);
    updateCutoffControl();
  }

  async function load(source, settings = {}) {
    const { preserveMetadata = false, excludeSampleIds = new Set() } = settings;
    let selectedSampleIds;
    if (Object.hasOwn(settings, "sampleIds")) {
      selectedSampleIds = settings.sampleIds;
    } else if (preserveMetadata) {
      selectedSampleIds = activeSampleIds;
    }
    const baseSampleIds = selectedSampleIds ?? (excludeSampleIds.size ? allSampleIds : undefined);
    const sampleIds = baseSampleIds ? baseSampleIds.filter((id) => !excludeSampleIds.has(id)) : undefined;
    if (destroyed) {
      throw new Error("Widget has been destroyed.");
    }
    fileOperation++;
    const token = ++request;
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      let tables = preserveMetadata ? metadataTables : (metadataByDataset.get(source) ?? []);
      const activeTable = preserveMetadata ? control("metadata-table").value : (metadataSelectionByDataset.get(source) ?? "0");
      if (!preserveMetadata && !metadataByDataset.has(source) && source.metadata?.length) {
        const separateRows = Array.isArray(source.metadata) && source.metadata.length && source.metadata.every((table) => Array.isArray(table));
        if (source.metadata[0]?.data !== undefined) {
          tables = source.metadata.map((table) => createMetadataTable(table.name ?? "Metadata", table.data, table.idColumn, true));
        } else if (separateRows) {
          tables = source.metadata.map((rows, index) => ({ name: `Metadata ${index + 1}`, rows }));
        } else {
          tables = [createMetadataTable("Sample metadata", source.metadata, source.metadataIdColumn)];
        }
      }
      if (!preserveMetadata && Array.isArray(source.datasets)) {
        tables = [{ name: "Combined metadata", rows: [] }];
      }
      let rows;
      if (preserveMetadata) {
        rows = metadata;
      } else if (activeTable === "") {
        rows = [];
      } else {
        rows = tables[Number(activeTable)]?.rows ?? [];
      }
      const metadataText = tables[Number(activeTable)]?.raw;
       const payload = { options: { metric: options.metric ?? "bitwise", measure: currentMeasureFor(source) ?? options.measure, metadata: rows, metadataText, colorByFields: options.color_by_list, sampleIds } };
      if (Array.isArray(source.datasets)) {
        payload.sources = source.datasets.map(datasetPartToSource);
        payload.metadata = source.metadata;
      } else {
        addSourceToPayload(source, payload);
      }
      const result = await buildNetworkResult(payload);
      if (destroyed || token !== request) {
        return;
      }
      msnGraph = Graph.from(result.graph);
      distanceMatrix = result.distanceMatrix;
      mutationMatrix = result.mutationMatrix;
      differenceCountMatrix = result.differenceCountMatrix;
      canShowMutationCounts = result.canShowMutationCounts;
      graph = addReticulationEdges(msnGraph, msnGraph.nodes().map((id) => msnGraph.getNodeAttributes(id)), distanceMatrix, { includeTies, includeReticulations, tau, mutationMatrix });
      stats = result.stats;
      activeMeasure = { ...result.stats.measure };
      const savedMeasure = currentMeasureFor(source);
      if (savedMeasure) {
        activeMeasure = { ...activeMeasure, ...savedMeasure };
      } else if (activeMeasure.mode) {
        activeMeasure = { ...activeMeasure, ...defaultSequenceMeasure(activeMeasure.mode, sequenceKindForStats()) };
      }
      rememberMeasure(source, activeMeasure);
      const domains = cacheForDataset(edgeDomainByDataset, source);
      const domainKey = measureCacheKey(activeMeasure);
      if (!domains.has(domainKey)) {
        if (activeMeasure.mixed) {
          const nodeSource = new Map(result.graph.nodes.map((node) => [node.key, node.attributes.sourceIndex]));
          const valuesBySource = new Map();
          result.graph.edges.forEach((edge) => {
            const sourceIndex = nodeSource.get(edge.source);
            if (!valuesBySource.has(sourceIndex)) valuesBySource.set(sourceIndex, []);
            valuesBySource.get(sourceIndex).push(edge.attributes.weight);
          });
          domains.set(domainKey, new Map([...valuesBySource].map(([index, values]) => [index, d3.extent(values)])));
        } else {
          const domain = d3.extent(result.graph.edges.map((edge) => edge.attributes.weight));
          domains.set(domainKey, domain.every(Number.isFinite) ? domain : [0, 1]);
        }
      }
      currentSource = source;
      stats.msnEdges = stats.edges;
      stats.networkType = "msn";
      stats.includeTies = includeTies;
      stats.includeReticulations = includeReticulations;
      stats.tau = tau;
      stats.edges = graph.size;
      updateDistanceCutoffRange();
      allSampleIds = result.stats.allSampleIds;
      if (Array.isArray(source.datasets)) {
        tables = [{ name: "Combined metadata", rows: result.metadata ?? combineMetadataRows(source.datasets, source.metadata, allSampleIds) }];
      }
      tables = tables.map((table) => {
        if (!table.rows?.length) {
          return table;
        }
        const rows = table.rows.flatMap((row) => {
          if (Array.isArray(row)) {
            return row;
          }
          return [row];
        });
        return { ...table, rows: normalizeMetadataRows(rows, allSampleIds) };
      });
      currentSource = source;
      activeSampleIds = selectedSampleIds ? [...selectedSampleIds] : null;
      excludedSampleIds = new Set(excludeSampleIds);
      metadataTables = tables;
      metadata = rows;
      metadataByDataset.set(source, tables);
      metadataSelectionByDataset.set(source, metadata.length ? activeTable : "");
      if (!preserveMetadata) {
        control("group-by").value = "";
        control("group-value").value = "";
      }
      hidden.clear();
      selected.clear();
      clusterExpansion.clear();
      positions.clear();
      lastSelected = null;
      updateMetadataControls();
      control("metadata-table").value = activeTable;
      metadata = metadataTables[Number(activeTable)]?.rows ?? rows;
      updateFields();
      updateAvailability();
      syncMeasureControls();
      syncLayoutControls(source);
      updateCutoffControl();
      render();
    } catch (error) {
      if (!destroyed && token === request && error.name !== "AbortError") {
        reportError(error);
      }
      throw error;
    } finally {
      if (token === request) {
        busy = false;
        root.removeAttribute("aria-busy");
      }
    }
  }

  function updateMetadataControls() {
    metadataTables = metadataTables.map((table) => {
      if (!table.raw) { // already parsed
        return table;
      }
      const idColumns = findMetadataIdColumns(table.raw, allSampleIds); // find potential ID columns
      if (!idColumns.length) { // no ID columns found, so treat as records
        return { ...table, idColumns: [], idColumn: null, rows: [] };
      }
      const idColumn = idColumns.includes(table.idColumn) ? table.idColumn : idColumns[0]; // if an id column was previously selected, keep it; otherwise, pick the first one
      return {...table, idColumns, idColumn, rows: parseMetadata(table.raw, { idColumn, sampleIds: allSampleIds })}; // parse the metadata using the selected ID column
    });
    const previous = control("metadata-table").value; // remember the previously selected table index
    control("metadata-table").replaceChildren(new Option("No metadata", ""));
    metadataTables.forEach((table, i) =>
      control("metadata-table").add(new Option(table.name, String(i))),
    );
    if (metadataTables[Number(previous)]) { // if the previously selected table still exists, keep it selected
      control("metadata-table").value = previous; // otherwise, if there are any metadata tables, select the first one; if not, select the "No metadata" option
    }
    updateMetadataIdColumnControl();
    updateAvailability();
  }

  function updateMetadataIdColumnControl() {
    const select = control("metadata-id-column");
    const table = metadataTables[Number(control("metadata-table").value)];
    select.replaceChildren();
    if (!table?.idColumns?.length) {
      select.add(new Option(table ? "Provided as records" : "No metadata loaded", ""));
      select.disabled = true;
      return;
    }
    table.idColumns.forEach((column) => select.add(new Option(column, column)));
    select.value = table.idColumn;
    select.disabled = false;
  }

  function updateFields() {
    const fields = [...new Set(metadata.flatMap((row) => Object.keys(row)))].filter((key) => key !== "id");
    let explicitColorBy = null;
    if (options.color_by_list?.length) {
      explicitColorBy = new Set(options.color_by_list);
    }
    let colorBy = explicitColorBy;
    if (!colorBy && metadata.some((row) => Object.hasOwn(row, "color_by"))) {
      colorBy = new Set(metadata.flatMap((row) => String(row.color_by ?? "").split(/[;,]/).map((value) => value.trim()).filter(Boolean)));
    }
    const allowedFields = explicitColorBy ?? colorBy;
    const colorFields = fields.filter((field) => field !== "color_by" && (!allowedFields || allowedFields.has(field)));
    const oldColor = control("color").value, oldLabel = control("label").value;
    const oldGroup = control("group-by").value, oldGroupValue = control("group-value").value;

    control("color").replaceChildren(new Option("Single color", ""));
    control("label").replaceChildren(new Option("Sample / cluster ID", "id"), new Option("No labels", "none"));
    control("group-by").replaceChildren(new Option("All samples", ""));

    const selectableFields = allowedFields ? fields.filter((field) => allowedFields.has(field)) : fields;
    for (const field of fields) {
      control("label").add(new Option(field, field));
    }
    for (const field of selectableFields) {
      control("group-by").add(new Option(field, field));
    }
    colorFields.forEach((field) =>
      control("color").add(new Option(field, field)),
    );
    if (colorFields.includes(oldColor)) {
      control("color").value = oldColor;
    } else if (colorFields.includes(options.colorBy ?? "population")) {
      control("color").value = options.colorBy ?? "population";
    } else {
      control("color").value = colorFields[0] ?? "";
    }
    if (fields.includes(oldLabel) || ["id", "none"].includes(oldLabel)) {
      control("label").value = oldLabel;
    } else {
      control("label").value = "id";
    }
    control("group-by").value = selectableFields.includes(oldGroup) ? oldGroup : "";
    updateGroupValues(oldGroupValue);
    updateColorScale();
  }

  function updateGroupValues(previous = "") {
    const field = control("group-by").value;
    const select = control("group-value");
    select.replaceChildren(new Option("All groups", ""));
    groupChoices = [];
    // build a list of unique values for the selected field, including a "missing" group if applicable.
    if (field) {
      const records = new Map(metadata.map((row) => [row.id, row]));
      for (const id of allSampleIds) {
        const value = records.get(id)?.[field];
        const missing = isMissing(value);
        const key = missing ? null : String(value);
        const group = groupChoices.find((choice) => choice.missing === missing && choice.value === key);
        if (group) {
          group.count++;
        } else {
          groupChoices.push({ value: key, missing, count: 1 });
        }
      }
      groupChoices.sort((a, b) => b.count - a.count || String(a.value ?? "").localeCompare(String(b.value ?? "")));
      groupChoices.forEach((choice, index) => select.add(new Option(choice.missing ? "Missing" : choice.value, String(index))));
    }
    select.disabled = !field;
    select.value = groupChoices[Number(previous)] ? previous : "";
  }

  function setMetadata(rows, { replaceTable = true, idColumn } = {}) {
    if (!graph || busy) {
      throw new Error("Load a dataset before assigning metadata.");
    }
    const parsed = typeof rows === "string" ? parseMetadata(rows, { idColumn, sampleIds: allSampleIds }) : rows;
    if (!Array.isArray(parsed) || parsed.some((row) => !row.id) || new Set(parsed.map((row) => row.id)).size !== parsed.length) {
      throw new Error("Metadata needs unique string IDs.");
    }
    if (parsed.length && !parsed.some((row) => allSampleIds.includes(row.id))) {
      throw new Error("At least one metadata ID must match a sample ID in the dataset.");
    }
    if (replaceTable) {
      const activeIndex = Number(control("metadata-table").value);
      if (metadataTables[activeIndex]) {
        metadataTables[activeIndex] = { ...metadataTables[activeIndex], rows: parsed };
      } else {
        metadataTables = parsed.length ? [{ name: "Sample metadata", rows: parsed }] : [];
      }
      updateMetadataControls();
      control("metadata-table").value = metadataTables.length ? String(Math.min(activeIndex, metadataTables.length - 1)) : "";
    }
    metadata = parsed;
    const map = new Map(parsed.map((row) => [row.id, row]));
    [msnGraph].filter(Boolean).forEach((network) => network.forEachNode((id, attrs) => {
      network.setNodeAttribute(id, "records", attrs.sampleIds.map((sample) => map.get(sample) ?? { id: sample }));
    }));
    stats.unmatchedMetadata = parsed.filter((row) => !allSampleIds.includes(row.id)).map((row) => row.id);
    currentSource.metadata = parsed;
    metadataByDataset.set(currentSource, metadataTables);
    metadataSelectionByDataset.set(currentSource, control("metadata-table").value);
    updateFields();
    updateAvailability();
    if (control("group-by").value && control("group-value").value !== "") {
      return load(currentSource, { preserveMetadata: true });
    }
    render();
  }

  function counts(node) {
    const values = new Map();
    for (const record of node.records ?? []) {
      const raw = record[colorField];
      let category = "Samples";
      if (colorField) {
        if (isMissing(raw)) {
          category = null;
        } else {
          category = raw;
        }
      }
      values.set(category, (values.get(category) ?? 0) + 1);
    }
    return [...values].map(([category, count]) => ({ category, count }));
  }

  const members = (node) => node.members ?? [node.id];
  const isSelected = (node) => members(node).some((id) => selected.has(id));
  const centerOf = (ids, map) => {
    const points = ids.map((id) => map.get(id)).filter(Boolean);
    if (!points.length) {
      return null;
    }
    return { x: d3.mean(points, (point) => point.x), y: d3.mean(points, (point) => point.y) };
  };
  const radius = (node) => 8 + Math.sqrt(node.frequency ?? 1) * 7;
  const exportContext = {
    find, control, svg,
    get width() { return width; },
    get height() { return height; },
    get graph() { return graph; },
    get stats() { return stats; },
    options, radius
  };

  const palette = createPaletteController({
    root, find, control, d3, isMissing, isDateValue, missingColor: MISSING_COLOR,
    getMetadata: () => metadata,
    getSampleIds: () => allSampleIds,
    setColorField: (value) => { colorField = value; },
    setColorScale: (value) => { colorScale = value; },
    onChange: () => render(),
  });
  const { paletteStops, updatePaletteStopButtons, updateColorScale, changePaletteStopCount, getPaletteInterpolator } = palette;

  function closePopup() {
    find(".msnw-popup").hidden = true;
    updateHideButton();
  }

  function showPopup(node, cluster = false) {
    find(".msnw-selection-actions").hidden = true;
    const content = find(".msnw-popup-content");
    content.replaceChildren();
    const title = document.createElement("h3");
    let labelId = node.id;
    if (!cluster && node.members?.length === 1) {
      labelId = node.members[0];
    }
    const nodeType = cluster ? "Cluster" : "Sample";
    title.textContent = `${nodeType} ${labelId}`;
    content.append(title);
    const details = document.createElement("p");
    details.textContent = `${node.frequency ?? node.sampleIds.length} samples / ${((node.missingRate ?? 0) * 100).toFixed(1)}% missing sites`;
    content.append(details);
    if (Number.isFinite(stats?.variantSites)) {
      const variants = document.createElement("p");
      variants.textContent = `Variant sites: ${stats.variantSites}`;
      content.append(variants);
    }

    const ids = document.createElement("p");
    ids.className = "msnw-ids";
    ids.textContent = node.sampleIds.join(", ");
    content.append(ids);
    const heading = document.createElement("h4");
      if (control("color").value) {
        heading.textContent = `Composition: ${control("color").value}`;
      } else {
        heading.textContent = "Metadata summary";
      }
    content.append(heading);
    const table = document.createElement("table");
    for (const [field, summary] of Object.entries(summarizeMetadata(node.records ?? []))) {
      const row = table.insertRow();
      row.insertCell().textContent = field;

      // if numeric, show mean and variance; if date, show min and max; otherwise, show proportions of each category.
      row.insertCell().textContent = summary.type === "numeric" ?
        `Mean ${summary.mean.toFixed(3)} / variance ${summary.variance.toFixed(3)} (n=${summary.count})` : summary.type === "date" ?
        `From ${summary.min} to ${summary.max} (n=${summary.count})` : Object.entries(summary.proportions).map(([value, proportion]) => `${value}: ${(proportion * 100).toFixed(1)}%`).join(", ") || "No values";
    }
    content.append(table);
    if (!cluster) {
      const heading = document.createElement("h4");
      heading.textContent = "Sample records";
      content.append(heading);
      for (const record of node.records ?? []) {
        const line = document.createElement("p");
        line.textContent = Object.entries(record).map(([key, value]) => `${key}: ${value}`).join(" / ");
        content.append(line);
      }
    }
    find(".msnw-popup").hidden = false;
  }

  function select(node, ids) {
    closePopup();
    // if the node is already selected, remove it; otherwise, add it to the selection.
    const remove = ids.every((id) => selected.has(id));
    ids.forEach((id) => {
      if (remove) {
        selected.delete(id);
      } else {
        selected.add(id);
      }
    });
    lastSelected = node;
    updateSelection();
  }

  const isBoundarySelected = (d) => d.members.every((id) => selected.has(id));

  function selectedClusterIds() {
    const ids = new Set();
    selected.forEach((id) => {
      const clusterId = clusters.get(id);
      if (clusterId !== undefined) {
        ids.add(String(clusterId));
      }
    });
    return [...ids].filter((id) => [...clusters.values()].filter((clusterId) => String(clusterId) === id).length > 1);
  }

  function updateSelection() {
    nodeSelection?.select("circle").attr("stroke", (d) => {
      if (isSelected(d)) {
        return "#172e35";
      }
      return "#fff";
    }).attr("stroke-width", (d) => isSelected(d) ? 3 : 1.5);
    boundarySelection?.attr("stroke", (d) => {
      if (isBoundarySelected(d)) {
        return "#172e35";
      }
      return "#287b78";
    }).attr("stroke-width", (d) => isBoundarySelected(d) ? 2.5 : 1);
    updateHideButton();
  }

  function updateHideButton() {
    const actions = find(".msnw-selection-actions");
    const hide = find(".msnw-hide");
    const expand = find(".msnw-expand");
    // hide the button if dragging, nothing is selected, or the popup is open
    actions.hidden = dragging || !selected.size || !lastSelected || !find(".msnw-popup").hidden;
    if (actions.hidden) {
      return;
    }
    const ids = selectedClusterIds();
    const expandTarget = ids.length ? ids.some((id) => !isClusterExpanded(id)) : true;
    expand.disabled = !ids.length;
    expand.setAttribute("aria-label", `${expandTarget ? "Expand" : "Contract"} selected clusters`);
    expand.title = `${expandTarget ? "Expand" : "Contract"} selected clusters`;
    expand.querySelector(".msnw-sr-only").textContent = `${expandTarget ? "Expand" : "Contract"} selected clusters`;
    const point = d3.zoomTransform(svg.node()).apply([lastSelected.x ?? width / 2, lastSelected.y ?? height / 2]);
    actions.style.left = `${Math.max(8, Math.min(width - 180, point[0] + 15))}px`;
    actions.style.top = `${Math.max(8, Math.min(height - 40, point[1] - 30))}px`;
  }

  // set up event handlers for nodes and boundaries, with optional guards for click events
  function wireNodeEvents(selection, { idsOf, clusterOf }) {
    return selection
      .on("click", (event, d) => {
        event.stopPropagation();
        select(d, idsOf(d));
      })
      .on("dblclick", (event, d) => {
        event.stopPropagation();
        showPopup(d, clusterOf(d));
      })
      .on("keydown", (event, d) => {
        if (event.key === " " || event.key === "Spacebar") {
          event.preventDefault();
          event.stopPropagation();
          select(d, idsOf(d));
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          showPopup(d, clusterOf(d));
        }
      });
  }

  // map edge weights to colors using a linear scale from the palette
  function edgeDomainForLink(link) {
    if (!(edgeDomain instanceof Map)) return edgeDomain;
    const sourceId = typeof link.source === "object" ? link.source.id : link.source;
    const sourceIndex = graph?.getNodeAttribute(sourceId, "sourceIndex");
    return edgeDomain.get(sourceIndex) ?? [0, 1];
  }

  function colorForEdge(weight, link) {
    const [minimum, maximum] = edgeDomainForLink(link);
    const normalized = maximum === minimum ? 0.5 : (weight - minimum) / (maximum - minimum);
    return EDGE_COLOR(Math.max(0, Math.min(1, normalized)));
  }

  function displaysSimilarity() {
    return stats?.kind === "matrix" && activeMeasure.type === "similarity";
  }

  function displayedEdgeValue(weight) {
    return displaysSimilarity() ? 1 - weight : weight;
  }

  function edgeLabel(link) {
    if (activeMeasure.mixed) return "";
    if (stats?.kind === "matrix") {
      return formatMeasureValue(activeMeasure.type === "similarity" ? 1 - link.weight : link.weight);
    }
    return formatMeasureValue(displayedEdgeValue(link.weight));
  }

  const usesMutationLabels = () => edgeDisplay === "mutation" && canShowMutationCounts;
  const showMutationHashes = (link) => usesMutationLabels() && link.mutationCount <= 10;
  const showMutationCountLabel = (link) => showMutationHashes(link) && link.mutationCount > 10;

  function positionEdgeHashes(selection) {
    selection.attr("transform", (link) => {
      const { source, target } = link;
      const angle = Math.atan2(target.y - source.y, target.x - source.x) * 180 / Math.PI;
      return `translate(${(source.x + target.x) / 2},${(source.y + target.y) / 2}) rotate(${angle})`;
    }).selectAll("line").attr("x1", (_, index, lines) => (index - (lines.length - 1) / 2) * 5).attr("x2", (_, index, lines) => (index - (lines.length - 1) / 2) * 5).attr("y1", -4).attr("y2", 4);
  }

  const isClusterExpanded = (id) => {
    if (clusterExpansion.has(id)) {
      return clusterExpansion.get(id);
    }
    return view === "full";
  };

  function setClusterExpansion(ids, expanded) {
    const transitionFrom = snapshotRenderedNodes();
    ids.forEach((id) => clusterExpansion.set(String(id), expanded));
    selected.clear();
    lastSelected = null;
    render({ transitionFrom });
  }

  // Derive a mixed display graph: each post-MSN cluster may remain contracted or expand independently.
  function deriveDisplayGraph() {
    const display = deriveMixedDisplayGraph({ graph, hidden, distanceCutoff, globalExpanded: view === "full", overrides: clusterExpansion });
    clusters = display.clusters;
    rendered = display.rendered;
    const domains = cacheForDataset(edgeDomainByDataset, currentSource);
    edgeDomain = domains.get(measureCacheKey(activeMeasure)) ?? d3.extent(graph?.edges().map((key) => graph.getEdgeAttribute(key, "weight")) ?? []);
    if (Array.isArray(edgeDomain) && !Number.isFinite(edgeDomain[0])) {
      edgeDomain = [0, 1];
    }
    boundaries = display.boundaries.filter((node) => node.expanded);
  }

  function normalizedEdgeWeight(weight, link) {
    const [minimum, maximum] = edgeDomainForLink(link);
    // normalize the weight to a value between 0 and 1, clamping to the range [0, 1]
    return maximum === minimum ? 0.5 : Math.max(0, Math.min(1, (weight - minimum) / (maximum - minimum)));
  }

  function restoreCachedPositions() {
    for (const node of rendered.nodes) {
      const cached = view === "full" ? positions.get(node.id) : null;
      const cachedCenter = centerOf(node.members ?? [], positions);
      if (cached) {
        Object.assign(node, cached);
      } else if (cachedCenter) {
        Object.assign(node, cachedCenter);
      }
    }
  }

  function computeTransitionStarts(transitionFrom) {
    const starts = new Map();
    if (!transitionFrom) {
      return starts;
    }
    const previousPositions = new Map();
    for (const previous of transitionFrom.nodes) {
      for (const id of previous.members ?? [previous.id]) {
        previousPositions.set(id, { x: previous.x, y: previous.y });
      }
    }
    for (const node of rendered.nodes) {
      const start = centerOf(node.members ?? [node.id], previousPositions);
      if (start) {
        starts.set(node.id, start);
        Object.assign(node, start);
      }
    }
    return starts;
  }

  function snapshotRenderedNodes() {
    return {
      nodes: rendered.nodes.map((node) => ({
        id: node.id,
        members: [...(node.members ?? [node.id])],
        x: node.x,
        y: node.y,
      })),
    };
  }

  function renderBoundaries() {
    boundarySelection = boundaryLayer.selectAll("circle").data(boundaries, (d) => d.id)
      .join("circle").attr("fill", "#287b780b")
      .attr("stroke", "#287b78").attr("stroke-dasharray", "4 5")
      .attr("tabindex", 0).attr("role", "button")
      .attr("aria-label", (d) => `Select cluster ${d.id}`);
    wireNodeEvents(boundarySelection, { idsOf: (d) => d.members, clusterOf: () => true });
  }

  function renderLinks() {
    const mutationMode = usesMutationLabels();
    const links = linkLayer.selectAll("line").data(rendered.links, (d) => d.id).join("line")
      .attr("stroke", mutationMode ? "#51646a" : (d) => colorForEdge(d.weight, d)).attr("stroke-width", mutationMode ? 1.5 : (d) => 1 + (1 - normalizedEdgeWeight(d.weight, d)) * 3)
      .attr("stroke-dasharray", (d) => {
        if (mutationMode) {
          return null;
        }
        if (view === "full" && d.weight > distanceCutoff + 1e-12) {
          return "5 4";
        }
        return null;
      })
      .attr("opacity", (d) => {
        if (mutationMode) {
          return 1;
        }
        if (view === "full" && d.weight > distanceCutoff + 1e-12) {
          return 0.65;
        }
        return 1;
      });
    links.selectAll("title").data((d) => [d]).join("title").text((d) => stats?.kind === "matrix" && activeMeasure.mixed ? "Mixed distance measures; edge values are not directly comparable"
      : stats?.kind === "matrix"
        ? `${activeMeasure.title}: ${formatMeasureValue(activeMeasure.type === "similarity" ? 1 - d.weight : d.weight)}`
        : `${activeMeasure.title}: ${edgeLabel(d)}${usesMutationLabels() && Number.isFinite(d.mutationCount) ? `; differing bases: ${d.mutationCount}` : ""}`);

    const edgeLabels = linkLayer.selectAll(".msnw-edge-label").data(rendered.links, (d) => d.id).join("text").attr("class", "msnw-edge-label").attr("text-anchor", "middle")
      .attr("dominant-baseline", "central").attr("font-size", 8).attr("font-family", "sans-serif").attr("fill", "#51646a").attr("stroke", "#fff").attr("stroke-width", 2.5)
      .attr("stroke-linejoin", "round").attr("paint-order", "stroke").attr("aria-hidden", "true")
      .attr("pointer-events", "none").text((d) => showMutationCountLabel(d) || !showMutationHashes(d) ? edgeLabel(d) : "");
    const edgeHashes = linkLayer.selectAll(".msnw-edge-hashes").data(rendered.links, (d) => d.id).join("g").attr("class", "msnw-edge-hashes").attr("pointer-events", "none");
    edgeHashes.each(function (link) {
      const count = showMutationHashes(link) && !showMutationCountLabel(link) ? Math.min(10, Math.max(0, Math.round(link.mutationCount))) : 0;
      d3.select(this).selectAll("line").data(Array.from({ length: count }, (_, index) => index)).join("line")
        .attr("stroke", "#51646a").attr("stroke-width", 1.2).attr("stroke-linecap", "round");
    });
    positionEdgeHashes(edgeHashes);
    return { links, edgeLabels, edgeHashes };
  }

  function renderNodes() {
    nodeSelection = nodeLayer.selectAll(".msnw-node").data(rendered.nodes, (d) => d.id)
      .join((enter) => { 
        const node = enter.append("g").attr("class", "msnw-node");
        node.append("circle");
        node.append("g").attr("class", "msnw-pie");
        node.append("text");
        node.append("title");
        return node;
      })
      .attr("tabindex", 0).attr("role", "button")
      .attr("aria-label", (d) => {
        const cluster = d.displayKind === "cluster";
        let type = "Sample";
        if (cluster) {
          type = "Cluster";
        }
        return `${type} ${d.id}, ${d.frequency} samples`;
      });
    wireNodeEvents(nodeSelection, { idsOf: members, clusterOf: (d) => d.displayKind === "cluster" });
    nodeSelection.select("circle").attr("r", radius).attr("fill", "#287b78");
    nodeSelection.each(function (node) {
      const sliceData = counts(node);
      if (colorScale?.sortCategories) {
        sliceData.sort((a, b) => colorScale.sortCategories(a.category, b.category));
      }
      const slices = d3.pie().sort(null).value((d) => d.count)(sliceData);
      d3.select(this).select(".msnw-pie").selectAll("path").data(slices).join("path").attr("d", d3.arc().innerRadius(0).outerRadius(radius(node) - 1.5))
        .attr("fill", (d) => {
          if (colorScale) {
            return colorScale.get(d.data.category);
          }
          return "#287b78";
        }).attr("pointer-events", "none");
    });
    nodeSelection.select("text")
      .text((node) => {
        const field = control("label").value;
        if (field === "none") {
          return "";
        }
        if (field === "id") {
          if (node.displayKind === "cluster" && node.members?.length === 1) {
            return node.members[0];
          }
          return node.id;
        }
        return [...new Set(node.records.map((record) => record[field]).filter((v) => v !== undefined && v !== ""))].join(", ");
      }).attr("x", (d) => radius(d) + 7).attr("y", 4).attr("font-family", control("font").value).attr("font-size", 11).attr("fill", "#334b51").attr("pointer-events", "none");
    nodeSelection.select("title").text((d) => `${d.id} / ${d.frequency} samples`);
  }

  // manually verified
  function createSimulation() {
    const layout = layoutSettingsFor(currentSource);
    const charge = d3.forceManyBody()
      .strength(-layout.strength)
      .distanceMax(layout.maxDistance ?? Infinity);
    simulation = d3
      .forceSimulation(rendered.nodes).force("link", d3.forceLink(rendered.links).id((d) => d.id).distance((d) => 40 + normalizedEdgeWeight(d.weight, d) * 120).strength(0.65))
      .force("charge", d3.forceManyBody().strength(-180)).force("collision", d3.forceCollide((d) => radius(d) + 14)).force("center", d3.forceCenter(width / 2, height / 2))
      .force("bounds", () => {
        const minimumZoom = zoom.scaleExtent()[0]; // ensure that nodes stay within the visible area of the SVG, accounting for zoom level and node radius
        const xInset = width * (1 - 1 / minimumZoom) / 2;
        const yInset = height * (1 - 1 / minimumZoom) / 2;
        rendered.nodes.forEach((node) => {
          const padding = radius(node) + 14;
          node.x = Math.max(xInset + padding, Math.min(width - xInset - padding, node.x));
          node.y = Math.max(yInset + padding, Math.min(height - yInset - padding, node.y));
        });
      });
  }

  // manually verified
  function attachDragBehavior() {
    const drag = d3
      .drag()
      .filter((event) => !event.button && !event.shiftKey && !control("lasso").checked)
      .container(layer.node())
      .on("start", function (event, node) {
        dragging = true;
        closePopup();
        this._node = node;
        this._moved = false;
        this._moving = [];
        this._start = [event.x, event.y];
        this._last = [event.x, event.y];
        if (!event.active) {
          simulation.alphaTarget(0.2).restart();
        }
        updateHideButton();
      })
      // update current positions of selected nodes as the mouse moves
      .on("drag", function (event) {
        if(!this._moved) {
          const dx = event.x - this._start[0], dy = event.y - this._start[1];
          if (!dx && !dy) {
            return;
          }
          const node = this._node;
          const ids = node.members ?? [node.id];
          if (!ids.some((id) => selected.has(id))) {
            selected.clear();
            ids.forEach((id) => selected.add(id));
          }
          lastSelected = node;
          this._moving = rendered.nodes.filter((d) => isSelected(d));
          this._moving.forEach((d) => { d.fx = d.x; d.fy = d.y });
          this._moved = true;
          this._last = [...this._start];
          updateSelection();
        }
        const dx = event.x - this._last[0], dy = event.y - this._last[1];
        if (!dx && !dy) {
          return;
        }
        this._moving.forEach((d) => { d.fx += dx; d.fy += dy });
        this._last = [event.x, event.y];
      })
      // clear fixed positions of selected nodes when the drag ends
      .on("end", function (event) {
        dragging = false;
        if (this._moved) {
          this._moving.forEach((d) => { d.fx = null; d.fy = null });
        }
        if (!event.active) {
          simulation.alphaTarget(0);
        }
        updateHideButton();
      });
    nodeSelection.call(drag);
    boundarySelection.call(drag);
  }

  function render({ transitionFrom = null, refreshLayout: freshLayout = false } = {}) {
    if (!graph || destroyed) {
      return;
    }
    closePopup();
    const version = ++renderVersion;
    nodeSelection?.interrupt();
    linkLayer.selectAll("line").interrupt();
    linkLayer.selectAll(".msnw-edge-label").interrupt();
    simulation?.stop();
    dragging = false;
    deriveDisplayGraph();
    if (freshLayout) {
      positions.clear();
      seedRefreshPositions(rendered.nodes);
    } else {
      restoreCachedPositions();
    }
    const transitionStarts = computeTransitionStarts(freshLayout ? null : transitionFrom);
    renderBoundaries();
    const { links, edgeLabels, edgeHashes } = renderLinks();
    renderNodes();
    createSimulation();

    function tick() { // update positions of nodes, links, and edge labels on each simulation tick
      links.attr("x1", (d) => d.source.x).attr("y1", (d) => d.source.y).attr("x2", (d) => d.target.x).attr("y2", (d) => d.target.y);
      edgeLabels.attr("x", (d) => (d.source.x + d.target.x) / 2).attr("y", (d) => (d.source.y + d.target.y) / 2);
      positionEdgeHashes(edgeHashes);
      nodeSelection.attr("transform", (d) => `translate(${d.x},${d.y})`);
      rendered.nodes.forEach((node) => {
        const center = centerOf(node.members, positions);
        const dx = center ? node.x - center.x : 0;
        const dy = center ? node.y - center.y : 0;
        node.members.forEach((id) => {
          const previous = positions.get(id) ?? { x: node.x, y: node.y };
          positions.set(id, { x: previous.x + dx, y: previous.y + dy });
        });
      });
      const byId = new Map(rendered.nodes.map((node) => [node.id, node]));
      boundarySelection.each(function (cluster) {
        const nodes = cluster.members.map((id) => byId.get(id));
        cluster.x = d3.mean(nodes, (d) => d.x);
        cluster.y = d3.mean(nodes, (d) => d.y);
        cluster.r = d3.max(nodes, (d) => Math.hypot(d.x - cluster.x, d.y - cluster.y) + radius(d)) + 18;
        d3.select(this).attr("cx", cluster.x).attr("cy", cluster.y).attr("r", cluster.r);
      });
      updateHideButton();
    }
    if (transitionFrom && transitionStarts.size) {
      simulation.stop();
      simulation.tick(50);
      const targets = new Map(rendered.nodes.map((node) => [node.id, { x: node.x, y: node.y }]));
      rendered.nodes.forEach((node) => {
        const start = transitionStarts.get(node.id);
        if (start) {
          Object.assign(node, start);
        }
      });
      tick();
      nodeSelection.attr("opacity", 1);
      nodeSelection.select("circle").attr("opacity", 1);
      const nodeTransition = nodeSelection.attr("transform", (node) => `translate(${node.x},${node.y}) scale(${node.displayKind === "cluster" ? 0.7 : 0.85})`).transition().duration(550).ease(d3.easeCubicInOut)
        .attr("transform", (node) => {
          const target = targets.get(node.id);
          return `translate(${target.x},${target.y}) scale(1)`;
        });
      links.attr("x1", (link) => link.source.x).attr("y1", (link) => link.source.y).attr("x2", (link) => link.target.x).attr("y2", (link) => link.target.y).transition().duration(550).ease(d3.easeCubicInOut)
        .attr("x1", (link) => targets.get(link.source.id)?.x ?? link.source.x).attr("y1", (link) => targets.get(link.source.id)?.y ?? link.source.y).attr("x2", (link) => targets.get(link.target.id)?.x ?? link.target.x).attr("y2", (link) => targets.get(link.target.id)?.y ?? link.target.y);
      // edgeLabels.transition().duration(550).ease(d3.easeCubicInOut).attr("x", (link) => ((targets.get(link.source.id)?.x ?? link.source.x) + (targets.get(link.target.id)?.x ?? link.target.x)) / 2).attr("y", (link) => ((targets.get(link.source.id)?.y ?? link.source.y) + (targets.get(link.target.id)?.y ?? link.target.y)) / 2); //
      let remainingTransitions = rendered.nodes.length;
      nodeTransition.on("end", () => {
        if (version !== renderVersion) {
          return;
        }
        rendered.nodes.forEach((node) => Object.assign(node, targets.get(node.id)));
        remainingTransitions--;
        if (!remainingTransitions) {
          nodeSelection.select("circle").attr("opacity", 1);
          simulation.on("tick", tick);
          simulation.alpha(0.15).restart();
          autoFit();
        }
      });
    } else {
      simulation.on("tick", tick);
      // Settle a small number of iterations before fitting; long runs remain asynchronous.
      simulation.tick(50);
      tick();
      simulation.on("end", autoFit);
    }
    attachDragBehavior();
    updateAvailability();
    find('[data-action="unhide"]').disabled = !hidden.size;
    updateCutoffControl();
    updateSelection();
    updateLegends();
    autoFit();
    find('[data-action="unhide"]').disabled = !hidden.size && !excludedSampleIds.size;
    const unhideLabel = excludedSampleIds.size ? "Restore original network" : "Unhide all";
    find('[data-action="unhide"]').setAttribute("aria-label", unhideLabel);
    find('[data-action="unhide"]').setAttribute("title", unhideLabel);
    find('[data-action="unhide"] .msnw-sr-only').textContent = unhideLabel;
    find('[data-action="recalculate-hidden"]').disabled = !hidden.size || excludedSampleIds.size > 0;
  }

  function refreshCurrentLayout() {
    if (!graph || destroyed) return;
    render({ refreshLayout: true });
  }

  const makeLegendSvg = (width, height, aria, attrs = {}) => {
    const legend = d3.create("svg").attr("width", width).attr("height", height).attr("role", "img").attr("aria-label", aria);
    Object.entries(attrs).forEach(([key, value]) => legend.attr(key, value));
    return legend;
  };

  const appendLegendTitle = (selection, text, transform) => {
    const title = selection.append("text").attr("y", 12).attr("font-size", 11).attr("font-family", "sans-serif").attr("font-weight", "bold").attr("fill", "#6b8085");
    if (transform) {
      title.attr("transform", transform);
    }
    return title.text(text);
  };

  function updateLegends() {
    const element = find(".msnw-legends");
    element.replaceChildren();
    element.append(legendsCollapse);
    const add = (text, color) => {
      const item = document.createElement("span");
      if (color) {
        const swatch = document.createElement("i");
        swatch.style.background = color;
        item.append(swatch);
      }
      item.append(document.createTextNode(text));
      element.append(item);
      return item;
    };
    if (colorScale?.type === "categorical") {
      const item = add(legendTitle || colorField);
      item.style.fontWeight = "bold";
      item.style.fontSize = "11px";
      colorScale.categories.slice(0, Number(control("max-colors").value)).forEach((category) => add(category, colorScale.get(category)));
      if (colorScale.categories.length > Number(control("max-colors").value)) {
        add("Other", colorScale.get(colorScale.categories[Number(control("max-colors").value)]));
      }
      if (metadata.some((row) => isMissing(row[colorField]))) {
        add("Missing", MISSING_COLOR);
      }
    } else if (colorScale?.type === "continuous") {
      const legend = makeLegendSvg(200, 52, `${legendTitle || colorField} continuous color scale`);
      const id = `msnw-gradient-${Math.random().toString(36).slice(2)}`;
      const gradient = legend.append("defs").append("linearGradient").attr("id", id).attr("x1", "0%").attr("x2", "100%");
      const paletteInterpolator = getPaletteInterpolator();
      d3.range(0, 1.001, 0.1).forEach((t) => gradient.append("stop").attr("offset", `${t * 100}%`).attr("stop-color", paletteInterpolator(t)));
      legend.append("text").attr("x", 0).attr("y", 11).attr("font-size", 11).attr("font-weight", "bold").attr("fill", "#6b8085").text(legendTitle || colorField);
      legend.append("rect").attr("x", 0).attr("y", 17).attr("width", 190).attr("height", 12).attr("fill", `url(#${id})`);
      const formatLimit = (value) => colorScale.valueType === "date" ? new Date(value).toISOString().slice(0, 10) : value;
      legend.append("text").attr("x", 0).attr("y", 43).attr("font-size", 10).text(formatLimit(colorScale.min));
      legend.append("text").attr("x", 190).attr("y", 43).attr("font-size", 10).attr("text-anchor", "end").text(formatLimit(colorScale.max));
      element.append(legend.node());

      if (metadata.some((row) => isMissing(row[colorField]))) {
        add("Missing", MISSING_COLOR);
      }
    } else {
      add("Samples", "#287b78");
    }
    const sizeLegend = makeLegendSvg(sizeLegendDimensions.width, sizeLegendDimensions.height, "Node size: 1, 5, and 20 samples", { viewBox: `0 0 ${sizeLegendDimensions.width} ${sizeLegendDimensions.height}` });
    appendLegendTitle(sizeLegend, "samples per node");
    const frequencies = [1, 5, 20];
    const gap = 20;
    let currentX = 25;
    frequencies.forEach((frequency, i) => {
      const r = radius({ frequency });
      if (i > 0) {
        const prevR = radius({ frequency: frequencies[i - 1] });
        currentX += prevR + r + gap;
      }
      sizeLegend.append("circle").attr("cx", currentX).attr("cy", 43).attr("r", r).attr("data-base-radius", r).attr("fill", "#dcece7").attr("stroke", "#287b78");
      sizeLegend.append("text").attr("data-frequency", frequency).attr("x", currentX).attr("y", 85).attr("text-anchor", "middle").attr("font-size", 10).attr("font-family", "sans-serif").attr("fill", "#6b8085").text(frequency);
    });
    const matrixMeasure = stats?.kind === "matrix";
    const mixedMeasure = Boolean(activeMeasure.mixed);
    const legendTitleText = activeMeasure.title || (activeMeasure.type === "similarity" ? "Similarity" : "Distance");
    const legendUnit = activeMeasure.unit ? ` (${activeMeasure.unit})` : "";
    const legendDescription = mixedMeasure
      ? "Mixed distance measures; colors scaled independently per component"
      : `${matrixMeasure && activeMeasure.type === "similarity" ? "Edge similarity" : "Edge distance"}: ${legendTitleText}${legendUnit}`;
    const edgeLegendAria = usesMutationLabels()
      ? "Mutation differences shown as hash marks"
      : mixedMeasure
        ? legendDescription
        : matrixMeasure
          ? `${activeMeasure.type === "similarity" ? "Edge similarity" : "Edge distance"}: ${legendTitleText}${legendUnit}`
          : `${legendTitleText}${legendUnit}`;
    const similarityLegend = makeLegendSvg(240, 80, edgeLegendAria);
    appendLegendTitle(similarityLegend, mixedMeasure ? "Mixed measures" : `${legendTitleText}${legendUnit}`);
    const [minimumEdge, maximumEdge] = edgeDomain;
    const edgeColor = (position) => EDGE_COLOR(1 - position);
    edgeLegendDrawing = similarityLegend.append("g").node();

    if (usesMutationLabels()) {
      [{ x: 18, count: 1 }, { x: 78, count: 5 }, { x: 138, count: 10 }].forEach(({ x, count }) => {
        const group = d3.select(edgeLegendDrawing).append("g").attr("transform", `translate(${x},43)`);
        group.append("line").attr("x1", -18).attr("x2", 18).attr("stroke", "#51646a").attr("stroke-width", 1.5);
        for (let i = 0; i < count; i++) {
          const offset = (i - (count - 1) / 2) * 4;
          group.append("line").attr("x1", offset).attr("x2", offset).attr("y1", -4).attr("y2", 4).attr("stroke", "#51646a").attr("stroke-width", 1.2).attr("stroke-linecap", "round");
        }
        group.append("text").attr("x", 0).attr("y", 27).attr("text-anchor", "middle").attr("font-size", 10).attr("fill", "#6b8085").text(count === 10 ? "10+" : count);
      });
    } else {
      const [minimumEdge, maximumEdge] = edgeDomain;
      const edgeColor = (position) => EDGE_COLOR(1 - position);
      [0, 0.25, 0.5, 0.75, 1].forEach((position, i) => {
        const dissimilarity = activeMeasure.type === "similarity" ? position : 1 - position;
        d3.select(edgeLegendDrawing).append("line").attr("x1", i * 32).attr("x2", i * 32 + 28).attr("y1", 43).attr("y2", 43).attr("stroke", edgeColor(position)).attr("stroke-width", 1 + dissimilarity * 3);
      });
      const lowValue = activeMeasure.type === "similarity" ? 1 - maximumEdge : minimumEdge;
      const highValue = activeMeasure.type === "similarity" ? 1 - minimumEdge : maximumEdge;
      d3.select(edgeLegendDrawing).append("text").attr("x", 0).attr("y", 70).attr("font-size", 10).attr("font-family", "sans-serif").attr("fill", "#6b8085").text(formatMeasureValue(lowValue));
      d3.select(edgeLegendDrawing).append("text").attr("x", 132).attr("y", 70).attr("font-size", 10).attr("font-family", "sans-serif").attr("fill", "#6b8085").text(formatMeasureValue(highValue));
    }
    sizeLegendNode = sizeLegend.node();
    element.append(sizeLegendNode, similarityLegend.node());
    scaleSizeLegend(d3.zoomTransform(svg.node()).k);
  }

  function fit() {
    if (!rendered.nodes.length) {
      return;
    }
    const x0 = d3.min(rendered.nodes, (d) => d.x - radius(d) - 20);
    const y0 = d3.min(rendered.nodes, (d) => d.y - radius(d) - 20);
    const x1 = d3.max(rendered.nodes, (d) => d.x + radius(d) + 100);
    const y1 = d3.max(rendered.nodes, (d) => d.y + radius(d) + 20);
    // scale to fit the graph within the viewport, with some padding
    const scale = Math.min(2, Math.max(0.05, Math.min((width - 100) / Math.max(1, x1 - x0), (height - 60) / Math.max(1, y1 - y0))));
    svg.call(zoom.transform, d3.zoomIdentity.translate(width / 2 - ((x0 + x1) / 2) * scale, height / 2 - ((y0 + y1) / 2) * scale).scale(scale));
  }

  function autoFit() {
    if (control("auto").checked) {
      fit();
    }
  }

  let lassoPoints = [];
  svg.call(
    d3.drag()
      .filter((event) => !event.button && (event.shiftKey || control("lasso").checked))
      // prevent default drag behavior from interfering with lasso selection
      .on("start", (event) => {
        closePopup();
        dragging = true;
        updateHideButton();
        lassoPoints = [[event.x, event.y]];
      })
      // draw the lasso path as the user drags
      .on("drag", (event) => {
        lassoPoints.push([event.x, event.y]);
        lassoPath.attr("d", `${d3.line()(lassoPoints)}Z`);
      })
      // select nodes within the lasso when the user releases the mouse button
      .on("end", () => {
        const transform = d3.zoomTransform(svg.node());
        if (lassoPoints.length > 2) {
          // select nodes that are within the lasso polygon
          rendered.nodes.forEach((node) => {
            if (d3.polygonContains(lassoPoints, transform.apply([node.x, node.y]))) {
              members(node).forEach((id) => selected.add(id));
              lastSelected = node;
            }
          });
          // also select clusters if the view is full
          if (view === "full") {
            boundaries.forEach((node) => {
              if (d3.polygonContains(lassoPoints, transform.apply([node.x, node.y]))) {
                node.members.forEach((id) => selected.add(id));
                lastSelected = node;
              }
            });
          }
        }
        dragging = false;
        lassoPath.attr("d", null);
        updateSelection();
      }),
  );
  svg.on("click.clear", (event) => {
    if (event.target === svg.node() && !event.defaultPrevented) {
      selected.clear();
      lastSelected = null;
      closePopup();
      updateSelection();
    }
  });

  function setDistanceCutoff(value) {
    if (activeMeasure.mixed) {
      throw new Error("A shared distance cutoff is unavailable for combined datasets with mixed measures.");
    }
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue) || numericValue < 0) {
      throw new Error("Distance cutoff must be a finite nonnegative number.");
    }
    const transitionFrom = snapshotRenderedNodes();
    distanceCutoff = numericValue;
    if (currentSource) cacheForDataset(cutoffByDataset, currentSource).set(measureCacheKey(activeMeasure), distanceCutoff);
    updateCutoffControl();
    render({ transitionFrom });
  }

  function setThreshold(similarity) {
    if (!supportsSimilarityThresholdCompatibility()) {
      throw new Error("setThreshold() is only available for bounded proportion or similarity measures; use setDistanceCutoff() for count or unbounded distance measures.");
    }
    const value = Number(similarity);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error("Similarity threshold must be between 0 and 1.");
    }
    return setDistanceCutoff(1 - value);
  }

  function rebuildReticulation() {
    const transitionFrom = snapshotRenderedNodes();
    graph = addReticulationEdges(msnGraph, msnGraph.nodes().map((id) => msnGraph.getNodeAttributes(id)), distanceMatrix, { includeTies, includeReticulations, tau, mutationMatrix });
    clusterExpansion.clear();
    if (stats) {
      stats.edges = graph.size;
      stats.includeTies = includeTies;
      stats.includeReticulations = includeReticulations;
      stats.tau = tau;
    }
    render({ transitionFrom });
  }

  function setIncludeTies(value) {
    includeTies = Boolean(value);
    tiesInput.checked = includeTies;
    rebuildReticulation();
  }

  function setIncludeReticulations(value) {
    includeReticulations = Boolean(value);
    reticulationInput.checked = includeReticulations;
    tauSlider.disabled = !includeReticulations;
    rebuildReticulation();
  }

  function setTau(value) {
    tau = Math.max(0, Math.min(2, Number(value) || 0));
    tauOutput.textContent = tau.toFixed(3);
    tauSlider.value = String(tau);
    if (includeReticulations) {
      rebuildReticulation();
    }
  }

  function setView(value) {
    if (value === "clustered") {
      value = "collapsed";
    }
    if (value === "expanded") {
      value = "full";
    }
    // if the view does not change, do not animate
    const transitionFrom = view === value ? null : snapshotRenderedNodes();
    view = value;
    clusterExpansion.clear();
    find('[data-action="contract-all"]').setAttribute("aria-pressed", String(view === "collapsed"));
    find('[data-action="expand-all"]').setAttribute("aria-pressed", String(view === "full"));
    render({ transitionFrom });
  }

  function setGroup(field = "", value) {
    control("group-by").value = field;
    updateGroupValues("");
    if (field && value !== undefined && value !== null) {
      const choice = groupChoices.findIndex((item) => value === null ? item.missing : !item.missing && item.value === String(value));
      if (choice >= 0) {
        control("group-value").value = String(choice);
      }
    }
    return load(currentSource, { preserveMetadata: true, sampleIds: getGroupSampleIds() });
  }

  const run = (promise) => promise.catch(reportError);
  root.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !root.contains(button)) {
      return;
    }
    if (button.disabled) {
      return;
    }
    if (button.dataset.tab) {
      if (settingsOpen && activeTab === button.dataset.tab) {
        setSettingsOpen(false);
      } else {
        activeTab = button.dataset.tab;
        setPaletteOpen(false);
        root.querySelectorAll("[data-panel]").forEach((panel) => {
          panel.hidden = panel.dataset.panel !== activeTab;
        });
        setSettingsOpen(true);
      }
    }
    switch (button.dataset.action) {
      case "contract-all":
        setView("collapsed");
        break;
      case "expand-all":
        setView("full");
        break;
      case "toggle-cluster-expansion": {
        const ids = selectedClusterIds();
        if (!ids.length) {
          break;
        }
        const target = ids.some((id) => !isClusterExpanded(id));
        setClusterExpansion(ids, target);
        break;
      }
      case "fit":
        fit();
        break;
      case "refresh-layout":
        refreshCurrentLayout();
        break;
      case "export":
        run(runExportPlot(control("export-format").value, exportContext));
        break;
      case "toggle-toolbar": {
        setToolbarOpen(!toolbarOpen);
        break;
      }
      case "toggle-floating": {
        const collapsed = floatingControls.classList.toggle("is-collapsed");
        button.setAttribute("aria-expanded", String(!collapsed));
        button.setAttribute("aria-label", collapsed ? "Expand floating controls" : "Collapse floating controls");
        button.title = collapsed ? "Expand floating controls" : "Collapse floating controls";
        button.querySelector("span").textContent = collapsed ? "›" : "‹";
        break;
      }
      case "toggle-legends": {
        const collapsed = legends.classList.toggle("is-collapsed");
        button.setAttribute("aria-expanded", String(!collapsed));
        button.setAttribute("aria-label", collapsed ? "Expand legends" : "Collapse legends");
        button.title = collapsed ? "Expand legends" : "Collapse legends";
        button.querySelector("span").textContent = collapsed ? "⌄" : "⌃";
        break;
      }
      case "toggle-palette": {
        setPaletteOpen(!paletteOpen);
        break;
      }
      case "palette-add":
        changePaletteStopCount(1);
        break;
      case "palette-remove":
        changePaletteStopCount(-1);
        break;
      case "close":
        closePopup();
        break;
      case "hide":
        selected.forEach((id) => hidden.add(id));
        selected.clear();
        lastSelected = null;
        render();
        break;
      case "recalculate-hidden": {
        if (!hidden.size || !graph || !currentSource) {
          break;
        }
        const excludeSampleIds = new Set();
        graph.forEachNode((id, attrs) => {
          if (hidden.has(id)) {
            excludeSampleIds.add(id);
          }
          (attrs.sampleIds ?? []).forEach((sampleId) => {
            if (hidden.has(sampleId)) {
              excludeSampleIds.add(sampleId);
            }
          });
        });
        run(load(currentSource, {preserveMetadata: true, sampleIds: activeSampleIds ?? undefined, excludeSampleIds}));
        break;
      }
      case "unhide": {
        if (excludedSampleIds.size && currentSource) {
          run(load(currentSource, { preserveMetadata: true, sampleIds: activeSampleIds ?? undefined, excludeSampleIds: new Set() }));
        } else {
          hidden.clear();
          render();
        }
        break;
      }
    }
  });
  root.addEventListener("change", (event) => {
    const name = event.target.dataset.control;
    if (name === "include-ties") {
      setIncludeTies(event.target.checked);
    }
    if (name === "include-reticulations") {
      setIncludeReticulations(event.target.checked);
    }
    if (name === "tau") {
      setTau(event.target.value);
    }
    if (name === "edge-display") {
      updateNetworkMeasure(name, event.target.value);
      return;
    }
    if (["measure-title", "measure-title-custom", "measure-unit"].includes(name)) {
      if (name === "measure-title" && event.target.value === "Custom") {
        control("measure-title-custom").hidden = false;
        control("measure-title-custom").closest("label").hidden = false;
        control("measure-title-custom").focus();
        return;
      }
      updateNetworkMeasure(name, event.target.value);
      return;
    }
    if (name === "dataset" && event.target.value !== "") {
      run(load(datasetList[Number(event.target.value)]));
    }
    if (name === "group-by" || name === "group-value") {
      if (name === "group-by") {
        updateGroupValues("");
      }
      if (currentSource) {
        run(load(currentSource, { preserveMetadata: true, sampleIds: getGroupSampleIds() }));
      }
    }
    if (["label", "font", "color"].includes(name)) {
      if (name === "color") {
        updateColorScale();
      }
      render();
    }
    if (name === "max-colors") {
      const maximum = Math.max(2, Math.min(8, Number(event.target.value) || 2));
      event.target.value = maximum;
      paletteStops().slice(maximum).forEach((input) => input.parentElement.remove());
      updatePaletteStopButtons();
      updateColorScale();
      render();
    }
    if (name === "legend-title") {
      legendTitle = event.target.value.trim();
      render();
    }
    if (name === "metadata-table") {
      const table = metadataTables[Number(event.target.value)];
      updateMetadataIdColumnControl();
      if (table) {
        run(Promise.resolve(setMetadata(table.rows, { replaceTable: false })));
      } else {
        run(Promise.resolve(setMetadata([], { replaceTable: false })));
      }
    }
    if (name === "metadata-id-column") {
      const table = metadataTables[Number(control("metadata-table").value)];
      if (table?.raw && table.idColumns.includes(event.target.value)) {
        try {
          const rows = parseMetadata(table.raw, { idColumn: event.target.value, sampleIds: allSampleIds });
          if (rows.length && !rows.some((row) => allSampleIds.includes(row.id))) {
            throw new Error("At least one metadata ID must match a sample ID in the dataset.");
          }
          table.idColumn = event.target.value;
          table.rows = rows;
          run(Promise.resolve(setMetadata(rows, { replaceTable: false })));
        } catch (error) {
          event.target.value = table.idColumn;
          reportError(error);
        }
      }
    }
    if (name === "input" || name === "metadata") {
      const file = event.target.files[0];
      if (!file) {
        return;
      }
      const fileToken = ++fileOperation, datasetToken = request;
      run((async () => {
        const fileName = file.name.toLowerCase();
        const compressed = detectCompressedFile(fileName);
        const useBytes = Boolean(compressed || fileName.endsWith(".zip"));
        const text = name === "metadata" || !useBytes ? await file.text() : null;
        const bytes = useBytes ? new Uint8Array(await file.arrayBuffer()) : null;
        if (destroyed || fileToken !== fileOperation || datasetToken !== request) {
          return;
        }
        if (name === "metadata") {
          const table = createMetadataTable(file.name, text);
          const rows = table.rows;
          if (rows.length && !rows.some((row) => allSampleIds.includes(row.id))) {
            throw new Error("At least one metadata ID must match a sample ID in the dataset.");
          }
          metadataTables.push(table);
          updateMetadataControls();
          control("metadata-table").value = String(metadataTables.length - 1);
          updateMetadataIdColumnControl();
          await setMetadata(rows, { replaceTable: false });
        } else {
          const source = sourceFromFile(file.name, fileName, text, bytes, compressed);
          await load(source);
          datasetList.push(source);
          updateDatasets();
          control("dataset").value = String(datasetList.length - 1);
        }
      })(),
    );
      event.target.value = "";
    }
  });
  control("distance-cutoff").addEventListener("input", (event) => {
    const value = Number(event.target.value);
    setDistanceCutoff(stats?.kind === "matrix" && activeMeasure.type === "similarity" ? 1 - value : value);
  });
  control("zoom").addEventListener("input", (event) => svg.call(zoom.scaleTo, Number(event.target.value)));
  root.addEventListener("input", (event) => {
    if (["repulsion-strength", "repulsion-distance"].includes(event.target.dataset.control)) {
      const name = event.target.dataset.control;
      const input = event.target;
      const minimum = Number(input.min);
      const maximum = Number(input.max);
      const step = Number(input.step) || 1;
      const value = Math.max(minimum, Math.min(maximum, minimum + Math.round((Number(input.value) - minimum) / step) * step));
      input.value = String(value);
      const layout = layoutSettingsFor(currentSource);
      if (name === "repulsion-strength") {
        layout.strength = value;
      } else {
        layout.maxDistance = value === maximum ? null : value;
      }
      syncLayoutControls();
      applyLayoutSettings();
    }
    if (event.target.matches("[data-palette-stop]")) {
      updatePaletteStopButtons();
      updateColorScale();
      render();
    }
  });
  updatePaletteStopButtons();
  function updateDatasets() {
    const emptyLabel = datasetList.length ? "Choose a dataset" : "No dataset";
    control("dataset").replaceChildren(new Option(emptyLabel, ""));
    datasetList.forEach((dataset, i) => control("dataset").add(new Option(dataset.name ?? `Dataset ${i + 1}`, String(i))));
  }
  updateDatasets();
  updateAvailability();
  const resize = new ResizeObserver((entries) => {
    const nextWidth = Math.max(1, entries[0].contentRect.width);
    const nextHeight = Math.max(1, entries[0].contentRect.height);
    const widthChanged = Math.abs(nextWidth - width) > 1;
    width = nextWidth;
    height = nextHeight;
    svg.attr("width", width).attr("height", height).attr("viewBox", `0 0 ${width} ${height}`);
    zoom.extent([[0, 0], [width, height]]);
    if (simulation) {
      simulation.force("center", d3.forceCenter(width / 2, height / 2));
      if (widthChanged) {
        simulation.alpha(Math.max(simulation.alpha(), 0.1)).restart();
      }
    }
    autoFit();
  });
  resize.observe(find(".msnw-plot"));
  setView(view);
  updateCutoffControl();
  const ready = datasetList.length ? load(datasetList[0]) : Promise.resolve();
  if (datasetList.length) {
    control("dataset").value = "0";
  }
  // load() reports its own failures; this suppresses the unused promise rejection.
  ready.catch(() => {});
  return { ready, load, setMetadata, setDistanceCutoff, setTau, setIncludeTies, setIncludeReticulations, setThreshold, setView, setGroup, fit, exportPlot: (format) => runExportPlot(format, exportContext), getGraph: () => graph ? Graph.from(structuredClone(graph.export())) : null,
    getState: () => {
      const group = groupChoices[Number(control("group-value").value)];
      return { threshold: supportsSimilarityThresholdCompatibility() ? 1 - distanceCutoff : null, distanceCutoff, includeTies, includeReticulations, tau, view, clusters: new Set(clusters.values()).size, groupBy: control("group-by").value, group: group ? (group.missing ? null : group.value) : undefined, hidden: [...hidden], selected: [...selected], stats: stats ? structuredClone(stats) : null};
    },
    destroy() {
      destroyed = true;
      request++;
      simulation?.stop();
      resize.disconnect();
      svg.on(".zoom", null).on(".drag", null);
      root.remove();
    },
  };
}

export { parseFasta, parseVcf, parseDistanceMatrix, parseMetadata, parseDataset, decompressCompressed, inferFormat, findMetadataIdColumns } from "./parsers.js";
export { packDNA, distancePacked, buildDistanceMatrix, graphFromDistanceMatrix, computeMSNFromDistanceMatrix, addReticulationEdges, clusterByThreshold, collapseToClusterGraph, expandToSampleGraph, graphologyToD3, summarizeMetadata } from "./network.js";
