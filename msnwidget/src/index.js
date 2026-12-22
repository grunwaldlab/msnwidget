import * as d3 from "d3";
import Graph from "graphology";
import indexHtml from "../index.html?raw";
import { buildNetwork } from "./network.js";
import { combineMetadataRows, normalizeMetadataRows, parseDataset } from "./parsers.js";
import { addReticulationEdges } from "./reticulation.js";
import { isDateValue } from "./utils.js";
import { createExportModel, exportPlot as runExportPlot } from "./exports.js";
import { deriveDisplayGraph as deriveMixedDisplayGraph } from "./display.js";
import { createPaletteController } from "./palette.js";
import { addSourceToPayload, datasetPartToSource, sourceFromFile } from "./dataset-adapter.js";
import { detectFileFormat, SUPPORTED_EXTENSIONS } from "./file-formats.js";
import { defaultMeasureForDisplay, displayValue, edgeDisplayModes, formatMeasureValue, invertMatrixValues, measureValueLabel, normalizeEdgeDisplay, titleChoices } from "./measure-model.js";
import { createLegendRenderer } from "./legend-renderer.js";
import { createLayoutController } from "./layout-controller.js";
import { createMetadataController } from "./metadata-controller.js";
import { createInteractionController } from "./interaction-controller.js";
import "./widget.css";

const MISSING_COLOR = "#808080";
const isMissing = (value) => value === undefined || value === null || value === "";
const EDGE_COLOR = d3.interpolateRgb.gamma(2.2)("#35595c", "#c9d8d7");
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
  control("input").setAttribute("accept", SUPPORTED_EXTENSIONS.join(","));
  const datasetUpload = control("input").closest(".msnw-file-button");
  const metadataUpload = control("metadata").closest(".msnw-file-button");
  const datasetSelectLabel = datasetSelect.closest("label");
  const metadataTableLabel = metadataTableSelect.closest("label");
  const metadataIdColumnLabel = metadataIdColumnSelect.closest("label");
  const tabs = [...root.querySelectorAll("[data-tab]")];
  // Auto-fit is opt-in; keep the control unchecked unless the user enables it.
  control("auto").checked = false;
  const floatingControls = find(".msnw-floating");
  const floatingActions = find(".msnw-floating-actions");

  const legendsCollapse = document.createElement("button");
  legendsCollapse.type = "button";
  legendsCollapse.className = "msnw-legend-collapse";
  legendsCollapse.dataset.action = "toggle-legends";
  legendsCollapse.setAttribute("aria-label", "Collapse legends");
  legendsCollapse.title = "Collapse legends";
  legendsCollapse.setAttribute("aria-expanded", "true");
  legendsCollapse.innerHTML = '<span aria-hidden="true">&#9661;</span>';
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
  
  let graph = null, msnGraph = null, distanceMatrix = null, mutationMatrix = null, canShowMutationCounts = false, canShowDifferenceCounts = false, includeTies = Boolean(options.includeTies), includeReticulations = Boolean(options.includeReticulations), tau = Number(options.tau) || 0, edgeDisplay = normalizeEdgeDisplay(options.edgeDisplay), stats = null, clusters = new Map(), renderVersion = 0, destroyed = false, busy = false, dragging = false, request = 0, fileOperation = 0, width = 1000,
    height = 600, distanceCutoff = 0, view = "collapsed", activeTab = "data", settingsOpen = true, toolbarOpen = true, paletteOpen = false, clusterExpansion = new Map();
  let currentSource = null, allSampleIds = [], activeSampleIds = null, excludedSampleIds = new Set(), hidden = new Set(), selected = new Set(), lastSelected = null;
  let rendered = { nodes: [], links: [] }, boundaries = [], nodeSelection, boundarySelection, edgeDomain = [0, 1], colorScale = null, colorField = "", legendTitle = "", activeMeasure = { type: "distance", title: "Sequence differences", unit: "" };
  let interactionController;

  const positions = new Map();
  const clusterCutoffLabel = control("distance-cutoff").closest("label");
  const viewControls = find(".msnw-view");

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

  const edgeSelect = control("edge-display");
  edgeSelect.value = edgeDisplay ?? "dissimilarity";

  floatingControls.append(clusterCutoffLabel, viewControls, floatingActions);
  find('[data-panel="network"]').append(tiesControl, reticulationControl, tauControl);
  let datasetList;
  
  if (Array.isArray(datasets)) {
    datasetList = datasets.map((dataset) => structuredClone(dataset));
  } else {
    datasetList = [structuredClone(datasets)];
  }

  const metadataByDataset = new WeakMap(), metadataSelectionByDataset = new WeakMap(), measureSettingsByDataset = new WeakMap(), layoutSettingsByDataset = new WeakMap(), edgeDomainByDataset = new WeakMap(), cutoffByDataset = new WeakMap(), reportedErrors = new WeakSet();
  let legendRenderer, autoFitInProgress = false;

  // set up zooming and panning for the network canvas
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
      legendRenderer?.scaleSizeLegend(event.transform.k);
      interactionController?.updateHideButton();
    })
    .on("end", () => {
      if (control("auto").checked && !autoFitInProgress) {
        autoFitAfterInteraction();
      }
    });
  svg.call(zoom).on("dblclick.zoom", null);

  /** Suppress expected abort/stale errors while preserving one report per error object. */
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

  // create a copy of the current metadata state for export
  const metadataController = createMetadataController({ control, options, getSampleIds: () => allSampleIds, getCurrentSource: () => currentSource, getStats: () => stats, metadataByDataset,
    metadataSelectionByDataset, updateAvailability, updateColorScale: () => updateColorScale(),
    updateNodeMetadata: (rows) => {
      const map = new Map(rows.map((row) => [row.id, row]));
      [msnGraph, graph].filter(Boolean).forEach((network) => network.forEachNode((id, attrs) => {
        network.setNodeAttribute(id, "records", attrs.sampleIds.map((sample) => map.get(sample) ?? { id: sample }));
      }));
    },
    render: () => render(), load: (...args) => load(...args),
  });
  const { getMetadata, getMetadataTables, getGroupChoices, setMetadata, updateMetadataControls, updateMetadataIdColumnControl, updateGroupValues } = metadataController;

  /** Toggle the settings panel and keep tab accessibility state synchronized. */
  function setSettingsOpen(open) {
    settingsOpen = open;
    settings.hidden = !open;
    root.querySelectorAll("[data-tab]").forEach((tab) => tab.setAttribute("aria-expanded", String(open && tab.dataset.tab === activeTab)));
  }

  /** Enable controls according to whether a dataset and metadata tables are loaded. */
  function updateAvailability() {
    const datasetLoaded = graph !== null;
    const metadataLoaded = getMetadataTables().length > 0;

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

    tabs.forEach((tab) => { // enable or disable tabs based on dataset availability
      const available = datasetLoaded || tab.dataset.tab === "data";
      tab.disabled = !available;
      tab.setAttribute("aria-disabled", String(!available));
      if (available) {
        tab.removeAttribute("tabindex");
      } else {
        tab.setAttribute("tabindex", "-1");
      }
    });

    if (!datasetLoaded && activeTab !== "data") { // switch to the data tab if no dataset is loaded
      activeTab = "data";
      setPaletteOpen(false);
      root.querySelectorAll("[data-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.panel !== activeTab;
      });
      setSettingsOpen(true);
    }
  }

  /** Toggle the toolbar without changing the active settings tab. */
  function setToolbarOpen(open) { 
    toolbarOpen = open;
    collapsiblePanel.classList.toggle("msnw-panel-collapsed", !open);
    const toggle = find(".msnw-menu-toggle");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.classList.toggle("collapsed", !open);
  }

  /** Toggle the palette editor panel and its ARIA expanded state. */
  function setPaletteOpen(open) {
    paletteOpen = open;
    find("[data-palette-panel]").hidden = !open;
    find('[data-action="toggle-palette"]').setAttribute("aria-expanded", String(open));
  }

  /** Parse payload source descriptors, then return serializable network state. */
  async function buildNetworkResult(payload) {
    let dataset;
    if (payload.sources) {
      // Descriptor sources are parsed per part; a single parsed dataset is passed through unchanged below.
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
    return { graph: result.graph.export(), distanceMatrix: result.distanceMatrix, mutationMatrix: result.mutationMatrix, canShowMutationCounts: result.canShowMutationCounts, canShowDifferenceCounts: result.canShowDifferenceCounts, stats: result.stats, metadata: result.metadata };
  }

  const measureCacheKey = (measure) => measure?.mode ?? "matrix";

  /** Retrieve a WeakMap cache keyed by source object identity. */
  function cacheForDataset(cache, source) { // retrieve or create a cache for the given dataset source
    // WeakMap identity prevents settings from leaking between descriptor objects with equal contents.
    if (!source) return new Map();
    if (!cache.has(source)) cache.set(source, new Map());
    return cache.get(source);
  }

  function rememberMeasure(source, measure) { // store the current measure settings for the given dataset source
    if (!source || !measure) return;
    const settings = cacheForDataset(measureSettingsByDataset, source);
    const key = measureCacheKey(measure);
    settings.set(key, { ...measure });
    settings.activeKey = key;
  }

  function currentMeasureFor(source) { // retrieve the current measure settings for the given dataset source
    const settings = cacheForDataset(measureSettingsByDataset, source);
    return settings.get(settings.activeKey);
  }

  function displayCacheKey() {
    return `${measureCacheKey(activeMeasure)}:${edgeDisplay ?? "dissimilarity"}`;
  }

  function cutoffMaximum() {
    const domain = cacheForDataset(edgeDomainByDataset, currentSource).get(displayCacheKey());
    if (Array.isArray(domain) && Number.isFinite(domain[1])) return Math.max(0, domain[1]);
    return Math.max(0, ...(graph?.edges().map((edge) => graph.getEdgeAttribute(edge, "weight")) ?? []));
  }

  /** Largest cutoff the slider exposes for the active measure. */
  function cutoffUpperBound() {
    // Sequence proportions always expose the full 0-1 scale; counts and arbitrary matrices use their observed range.
    return activeMeasure.mode === "proportion" ? 1 : Math.max(1, cutoffMaximum());
  }

  function updateCutoffControl() {
    const input = control("distance-cutoff");
    const output = find('[data-value="distance-cutoff"]');
    const similarity = edgeDisplay === "similarity";
    const countMode = activeMeasure.mode === "count";
    const labelText = similarity ? "Similarity threshold " : `${activeMeasure.title || "Distance"} cutoff `;
    clusterCutoffLabel.firstChild.textContent = labelText;
    input.disabled = false;
    // The slider/output use display units; cutoff comparisons remain in stored distance units.
    const value = displayValue(distanceCutoff, edgeDisplay);
    output.textContent = measureValueLabel(value, activeMeasure.unit);
    const rangeDistanceMax = Math.max(cutoffUpperBound(), distanceCutoff);
    // Integer steps are only meaningful for count weights; proportions need a fine step.
    const sliderStep = countMode && !similarity && Number.isInteger(rangeDistanceMax) ? "1" : String((similarity ? 1 : rangeDistanceMax) / 1000);
    input.min = similarity ? String(1 - rangeDistanceMax) : "0";
    input.max = similarity ? "1" : String(rangeDistanceMax);
    input.step = sliderStep;
    input.value = String(value);
  }

  /** Extract a parsed matrix descriptor while accepting JSON-string source fields. */
  function matrixObjectFor(source) {
    if (!source) {
      return null;
    }
    if (source.distanceMatrix === undefined) { 
      if (source.kind === "matrix" && source.matrix) { // if it was parsed from a matrix, return the matrix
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

  function setMeasureControlsVisible(visible) {
    measureControls.forEach((control) => { control.hidden = !visible; });
  }

  /** Rebuild measure/title controls from the active data and display mode. */
  function syncMeasureControls() {
    const visible = Boolean(stats?.samples);
    setMeasureControlsVisible(visible);
    if (!visible) return;
    syncEdgeDisplayControl();
    const titleControl = control("measure-title");
    const choices = titleChoices({ activeMeasure, edgeDisplay, sequenceKind: stats?.kind });
    titleControl.replaceChildren(...choices.map((title) => new Option(title, title)));
    const isPreset = choices.includes(activeMeasure.title) && activeMeasure.title !== "Custom";
    titleControl.value = isPreset ? activeMeasure.title : "Custom";
    const customTitle = control("measure-title-custom");
    customTitle.value = isPreset ? "" : activeMeasure.title ?? "";
    customTitle.hidden = titleControl.value !== "Custom";
    customTitle.closest("label").hidden = titleControl.value !== "Custom";
    customTitle.disabled = false;
    control("measure-unit").value = activeMeasure.unit ?? "";
    titleControl.disabled = false;
    control("measure-unit").disabled = false;
  }

  /** Restrict edge display choices to annotations available for the active dataset. */
  function syncEdgeDisplayControl() {
    if (!stats?.samples) return;
    const sequence = Boolean(activeMeasure.mode);
    const choices = edgeDisplayModes({ sequence, canShowMutationCounts, canShowDifferenceCounts });
    edgeSelect.replaceChildren(...choices.map(({ value, label }) => new Option(label, value)));
    const hasChoice = (value) => choices.some((choice) => choice.value === value);
    const selected = edgeDisplay ?? (activeMeasure.mode === "count" ? "difference-sites" : activeMeasure.type === "similarity" ? "similarity" : "dissimilarity");
    // A mode kept from a previous dataset may be unavailable (for example mutation labels on VCF input).
    const fallbacks = activeMeasure.mode === "count" ? ["difference-sites", "dissimilarity", "similarity"] : activeMeasure.type === "similarity" ? ["similarity", "dissimilarity"] : ["dissimilarity", "similarity"];
    edgeSelect.value = [selected, ...fallbacks].find(hasChoice) ?? choices[0].value;
    edgeDisplay = edgeSelect.value;
  }

  function refreshMeasurePresentation() {
    if (stats) stats.measure = { ...activeMeasure };
    updateCutoffControl();
    legendRenderer.update();
    renderLinks();
  }

  /** Apply display/measure edits, reloading only when the underlying matrix changes. */
  function updateNetworkMeasure(controlName, value) {
    const matrixData = matrixObjectFor(currentSource);
    if (controlName === "edge-display") {
      const requestedMode = ["mutation", "difference-sites"].includes(value) ? "count" : "proportion";
      if (activeMeasure.mode) {
        if (requestedMode === activeMeasure.mode) {
          edgeDisplay = value;
          const nextMeasure = defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind: stats?.kind });
          if (["Base difference", "Different bases", "Genotype difference", "Different genotype calls", "Similarity", "Proportion distance", "Difference proportion", "Genotype-call proportion", "SNP difference", "Mutation count"].includes(activeMeasure.title)) {
            activeMeasure = { ...activeMeasure, title: nextMeasure.title, unit: nextMeasure.unit };
            rememberMeasure(currentSource, activeMeasure);
            syncMeasureControls();
          }
          render();
          return;
        }
        const settings = cacheForDataset(measureSettingsByDataset, currentSource);
        edgeDisplay = value;
        activeMeasure = { ...(settings.get(requestedMode) ?? defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind: stats?.kind })) };
        rememberMeasure(currentSource, activeMeasure);
        run(load(currentSource, { preserveMetadata: true, measure: activeMeasure }));
        return;
      }
      if (!matrixData || stats?.kind !== "matrix") {
        return;
      }
      const nextType = value === "similarity" ? "similarity" : "distance";
      if (nextType === activeMeasure.type) {
        edgeDisplay = value;
        render();
        return;
      }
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
      edgeDisplay = value;
      run(load(currentSource, { preserveMetadata: true, measure: activeMeasure }));
      return;
    }
    const defaults = defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind: stats?.kind });
    if (controlName === "measure-title") activeMeasure.title = value === "Custom" ? control("measure-title-custom").value.trim().slice(0, 120) || defaults.title : value;
    if (controlName === "measure-title-custom") activeMeasure.title = value.trim().slice(0, 120) || defaults.title;
    if (controlName === "measure-unit") activeMeasure.unit = value.trim().slice(0, 40) || defaults.unit;
    rememberMeasure(currentSource, activeMeasure);
    syncMeasureControls();
    refreshMeasurePresentation();
  }

  function updateDistanceCutoffRange() {
    const maximum = cutoffUpperBound();
    const cutoffs = cacheForDataset(cutoffByDataset, currentSource);
    const key = displayCacheKey();
    const configured = cutoffs.size === 0
      ? configuredDistanceCutoff ?? 0
      : 0;
    const requestedCutoff = cutoffs.has(key) ? cutoffs.get(key) : configured;
    distanceCutoff = Math.max(0, Math.min(maximum, requestedCutoff));
    cutoffs.set(key, distanceCutoff);
  }

  /** Load asynchronously; request tokens prevent stale results overwriting newer state. */
  async function load(source, settings = {}) { // async function to load a dataset source and update the widget state accordingly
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
    // Only the latest request may commit state after asynchronous parsing finishes.
    busy = true;
    root.setAttribute("aria-busy", "true");
    try {
      let tables = metadataController.tablesForSource(source, preserveMetadata);
      const activeTable = preserveMetadata ? control("metadata-table").value : (metadataSelectionByDataset.get(source) ?? "0");
      let rows;

      if (preserveMetadata) {
        rows = getMetadata();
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
      canShowMutationCounts = result.canShowMutationCounts;
      canShowDifferenceCounts = result.canShowDifferenceCounts;
      graph = addReticulationEdges(msnGraph, msnGraph.nodes().map((id) => msnGraph.getNodeAttributes(id)), distanceMatrix, { includeTies, includeReticulations, tau, mutationMatrix });
      stats = result.stats;
      activeMeasure = { ...result.stats.measure };
      const savedMeasure = currentMeasureFor(source);
      if (savedMeasure) {
        activeMeasure = { ...activeMeasure, ...savedMeasure };
      } else if (activeMeasure.mode) {
        edgeDisplay ??= activeMeasure.mode === "count" ? "difference-sites" : "dissimilarity";
        activeMeasure = { ...activeMeasure, ...defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind: stats?.kind }) };
      } else if (!edgeDisplay) {
        edgeDisplay = activeMeasure.type === "similarity" ? "similarity" : "dissimilarity";
      }
      rememberMeasure(source, activeMeasure);
      const domains = cacheForDataset(edgeDomainByDataset, source);
      const domainKey = displayCacheKey();
      if (!domains.has(domainKey)) {
        const domain = d3.extent(result.graph.edges.map((edge) => edge.attributes.weight));
        domains.set(domainKey, domain.every(Number.isFinite) ? domain : [0, 1]);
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
      if (!preserveMetadata) {
        control("group-by").value = "";
        control("group-value").value = "";
      }
      hidden.clear();
      selected.clear();
      clusterExpansion.clear();
      positions.clear();
      lastSelected = null;
      metadataController.setLoaded({ source, tables, rows, activeTable, sampleIds: allSampleIds });
      updateAvailability();
      syncMeasureControls();
      layoutController.syncLayoutControls(source);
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

  // count the number of samples in each category for the given node, based on the current color field
  /** Count category slices for a rendered node, using an explicit missing bucket. */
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

  const members = (node) => node.members ?? [node.id]; // return the member sample IDs for a node, or the node's own ID if it has no members
  const centerOf = (ids, map) => { // calculate the center position of a set of sample IDs based on their positions in the given map
    const points = ids.map((id) => map.get(id)).filter(Boolean);
    if (!points.length) {
      return null;
    }
    return { x: d3.mean(points, (point) => point.x), y: d3.mean(points, (point) => point.y) };
  };
  const radius = (node) => 8 + Math.sqrt(node.frequency ?? 1) * 7;

  const palette = createPaletteController({
    root, find, control, d3, isMissing, isDateValue, missingColor: MISSING_COLOR,
    getMetadata,
    getSampleIds: () => allSampleIds,
    setColorField: (value) => { colorField = value; },
    setColorScale: (value) => { colorScale = value; },
    onChange: () => render(),
  });
  const { paletteStops, updatePaletteStopButtons, updateColorScale, changePaletteStopCount, getPaletteInterpolator } = palette;

  legendRenderer = createLegendRenderer({ element: legends, collapseControl: legendsCollapse, getZoomScale: () => d3.zoomTransform(svg.node()).k, getColorScale: () => colorScale,
    getColorField: () => colorField, getLegendTitle: () => legendTitle, getMetadata, getMaxColors: () => Number(control("max-colors").value), getPaletteInterpolator, getRadius: radius,
    getActiveMeasure: () => activeMeasure, getEdgeDisplay: () => edgeDisplay, getEdgeDomain: () => edgeDomain, getEdgeColor: EDGE_COLOR, usesMutationLabels: () => usesMutationLabels(), formatMeasureValue
  });

  interactionController = createInteractionController({
    d3, find, control, svg, lassoPath,
    getStats: () => stats,
    getColorField: () => colorField,
    getRenderedNodes: () => rendered.nodes,
    getBoundaries: () => boundaries,
    getClusters: () => clusters,
    getView: () => view,
    getWidth: () => width,
    getHeight: () => height,
    getZoom: () => d3.zoomTransform(svg.node()),
    getNodeSelection: () => nodeSelection,
    getBoundarySelection: () => boundarySelection,
    getSelected: () => selected,
    getLastSelected: () => lastSelected,
    setLastSelected: (node) => { lastSelected = node; },
    getDragging: () => dragging,
    setDragging: (value) => { dragging = value; },
    getMembers: members,
    getClusterExpansion: () => clusterExpansion,
    isClusterExpanded: (id) => isClusterExpanded(id),
    snapshotRenderedNodes,
    render: (options) => render(options),
  });

  const layoutController = createLayoutController({
    d3, control, find, layer, zoom, layoutSettingsByDataset,
    getCurrentSource: () => currentSource,
    getDestroyed: () => destroyed,
    getWidth: () => width,
    getHeight: () => height,
    getRenderedNodes: () => rendered.nodes,
    getRenderedLinks: () => rendered.links,
    getNormalizedEdgeWeight: (link) => normalizedEdgeWeight(link.weight, link),
    getRadius: () => radius,
    getNodeSelection: () => nodeSelection,
    getBoundarySelection: () => boundarySelection,
    getSelected: () => selected,
    isSelected: interactionController.isSelected,
    setLastSelected: (node) => { lastSelected = node; },
    closePopup: interactionController.closePopup,
    updateHideButton: interactionController.updateHideButton,
    updateSelection: interactionController.updateSelection,
    setDragging: (value) => { dragging = value; },
  });

  // map edge weights to colors using a linear scale from the palette
  /** Return the cached display domain; link is reserved for future per-edge domains. */
  function edgeDomainForLink(link) {
    return edgeDomain;
  }

  /** Map a stored edge weight through the current display domain and edge palette. */
  function colorForEdge(weight, link) {
    const [minimum, maximum] = edgeDomainForLink(link);
    const normalized = maximum === minimum ? 0.5 : (weight - minimum) / (maximum - minimum);
    return EDGE_COLOR(Math.max(0, Math.min(1, normalized)));
  }

  /** Choose mutation-count versus transformed edge labels for the current mode. */
  function edgeLabel(link) {
    if (edgeDisplay === "difference-sites" && Number.isFinite(link.differenceCount)) { // show the integer site count when the data provides one
      return formatMeasureValue(link.differenceCount);
    }
    if (edgeDisplay === "mutation" && link.mutationCount > 10) { // show mutation count for edges with more than 10 mutations
      return formatMeasureValue(link.mutationCount);
    }
    // Short mutation edges are represented by hash marks; their text fallback remains the transformed weight.
    return formatMeasureValue(displayValue(link.weight, edgeDisplay)); // show the edge weight for other edges
  }

  const usesMutationLabels = () => edgeDisplay === "mutation" && canShowMutationCounts;
  // Hashes cover small mutation counts; edgeLabel supplies the readable numeric fallback otherwise.
  const showMutationHashes = (link) => usesMutationLabels() && link.mutationCount <= 10;
  const showMutationCountLabel = (link) => showMutationHashes(link) && link.mutationCount > 10;

  /** Place mutation hash marks at edge midpoints and rotate them along the edge. */
  function positionEdgeHashes(selection) {
    selection.attr("transform", (link) => {
      const { source, target } = link;
      if (![source.x, source.y, target.x, target.y].every(Number.isFinite)) {
        return null;
      }
      const angle = Math.atan2(target.y - source.y, target.x - source.x) * 180 / Math.PI;
      return `translate(${(source.x + target.x) / 2},${(source.y + target.y) / 2}) rotate(${angle})`;
    }).selectAll("line").attr("x1", (_, index, lines) => (index - (lines.length - 1) / 2) * 5).attr("x2", (_, index, lines) => (index - (lines.length - 1) / 2) * 5).attr("y1", -4).attr("y2", 4);
  }

  // determine whether a cluster is expanded based on the clusterExpansion map or the current view mode
  const isClusterExpanded = (id) => {
    if (clusterExpansion.has(id)) {
      return clusterExpansion.get(id);
    }
    return view === "full";
  };

  /** Recompute rendered graph data and the corresponding edge domain after view changes. */
  function deriveDisplayGraph() {
    const display = deriveMixedDisplayGraph({ graph, hidden, distanceCutoff, globalExpanded: view === "full", overrides: clusterExpansion });
    clusters = display.clusters;
    rendered = display.rendered;
    const domains = cacheForDataset(edgeDomainByDataset, currentSource);
    edgeDomain = domains.get(displayCacheKey()) ?? d3.extent(graph?.edges().map((key) => graph.getEdgeAttribute(key, "weight")) ?? []);
    if (Array.isArray(edgeDomain) && !Number.isFinite(edgeDomain[0])) {
      edgeDomain = [0, 1];
    }
    boundaries = display.boundaries.filter((node) => node.expanded);
  }

  function normalizedEdgeWeight(weight, link) { // normalize the edge weight to a value between 0 and 1 for display purposes
    const [minimum, maximum] = edgeDomainForLink(link);
    return maximum === minimum ? 0.5 : Math.max(0, Math.min(1, (weight - minimum) / (maximum - minimum)));
  }

  /** Restore sample or cluster-center positions from the identity-based position cache. */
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

  /** Compute member-aware animation starts when clusters expand or contract. */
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

  /** Capture only stable node/member positions for later transitions. */
  function snapshotRenderedNodes() {
    return { nodes: rendered.nodes.map((node) => ({ id: node.id, members: [...(node.members ?? [node.id])], x: node.x, y: node.y })) };
  }

  /** Hide boundary and edge overlays while node/link transitions animate. */
  function setOverlayHidden(hidden) {
    boundarySelection?.style("visibility", hidden ? "hidden" : null);
    linkLayer.selectAll(".msnw-edge-label, .msnw-edge-hashes").style("visibility", hidden ? "hidden" : null);
  }

  /** Render expanded cluster boundary circles and wire their selection contract. */
  function renderBoundaries() {
    boundarySelection = boundaryLayer.selectAll("circle").data(boundaries, (d) => d.id)
      .join("circle").attr("fill", "#287b780b")
      .attr("stroke", "#287b78").attr("stroke-dasharray", "4 5")
      .attr("tabindex", 0).attr("role", "button")
      .attr("aria-label", (d) => `Select cluster ${d.id}`);
    interactionController.wireNodeEvents(boundarySelection, { idsOf: (d) => d.members, clusterOf: () => true });
  }

  /** Render links, labels, and compressed mutation hash representations. */
  function renderLinks() {
    const mutationMode = usesMutationLabels();
    const aboveCutoff = (d) => view === "full" && d.weight > distanceCutoff + 1e-12;
    const links = linkLayer.selectAll("line").data(rendered.links, (d) => d.id).join("line")
      .attr("stroke", mutationMode ? "#51646a" : (d) => colorForEdge(d.weight, d)).attr("stroke-width", mutationMode ? 1.5 : (d) => 1 + (1 - normalizedEdgeWeight(d.weight, d)) * 3)
      .attr("stroke-dasharray", (d) => {
        if (mutationMode) {
          return null;
        }
        if (aboveCutoff(d)) {
          return "5 4";
        }
        return null;
      })
      .attr("opacity", (d) => {
        if (mutationMode) {
          return 1;
        }
        if (aboveCutoff(d)) {
          return 0.65;
        }
        return 1;
      });
    links.selectAll("title").data((d) => [d]).join("title").text((d) => `${activeMeasure.title}: ${edgeLabel(d)}${usesMutationLabels() && Number.isFinite(d.mutationCount) ? `; mutation count: ${d.mutationCount}` : ""}`);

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

  /** Render node groups, pie composition, labels, titles, and keyboard affordances. */
  function renderNodes() {
    nodeSelection = nodeLayer.selectAll(".msnw-node").data(rendered.nodes, (d) => d.id)
      .join((enter) => { // create a new node group for each new node
        const node = enter.append("g").attr("class", "msnw-node");
        node.append("circle");
        node.append("g").attr("class", "msnw-pie");
        node.append("text");
        node.append("title");
        return node;
      })
      .attr("tabindex", 0).attr("role", "button") // make each node focusable and give it a button role for accessibility
      .attr("aria-label", (d) => { // set the aria-label for each node based on its type and sample count
        const cluster = d.displayKind === "cluster";
        let type = "Sample";
        if (cluster) {
          type = "Cluster";
        }
        return `${type} ${d.id}, ${d.frequency} samples`;
      });

    interactionController.wireNodeEvents(nodeSelection, { idsOf: members, clusterOf: (d) => d.displayKind === "cluster" });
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

  /** Rebuild the force view while preserving positions and guarding transition races. */
  function render({ transitionFrom = null, refreshLayout: freshLayout = false } = {}) { // render the network visualization, optionally transitioning from a previous state and refreshing the layout if specified
    if (!graph || destroyed) {
      return;
    }
    interactionController.closePopup();
    const version = ++renderVersion;
    nodeSelection?.interrupt();
    linkLayer.selectAll("line").interrupt();
    linkLayer.selectAll(".msnw-edge-label").interrupt();
    layoutController.stop();
    dragging = false;
    deriveDisplayGraph();
    if (freshLayout) {
      positions.clear();
      layoutController.seedRefreshPositions(rendered.nodes);
    } else {
      restoreCachedPositions();
    }
    const transitionStarts = computeTransitionStarts(freshLayout ? null : transitionFrom);
    renderNodes();
    renderBoundaries();
    const { links, edgeLabels, edgeHashes } = renderLinks();
    setOverlayHidden(false);
    layoutController.createSimulation();
    const simulation = layoutController.simulation;

     /** Synchronize SVG geometry, cached member positions, and boundary envelopes per tick. */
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
      interactionController.updateHideButton();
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
      if (rendered.nodes.length) {
        setOverlayHidden(true);
      }
      const nodeTransition = nodeSelection.attr("transform", (node) => `translate(${node.x},${node.y}) scale(${node.displayKind === "cluster" ? 0.7 : 0.85})`).transition().duration(550).ease(d3.easeCubicInOut)
        .attr("transform", (node) => {
          const target = targets.get(node.id);
          return `translate(${target.x},${target.y}) scale(1)`;
        });

      links.attr("x1", (link) => link.source.x).attr("y1", (link) => link.source.y).attr("x2", (link) => link.target.x).attr("y2", (link) => link.target.y).transition().duration(550).ease(d3.easeCubicInOut)
        .attr("x1", (link) => targets.get(link.source.id)?.x ?? link.source.x).attr("y1", (link) => targets.get(link.source.id)?.y ?? link.source.y).attr("x2", (link) => targets.get(link.target.id)?.x ?? link.target.x).attr("y2", (link) => targets.get(link.target.id)?.y ?? link.target.y);
      
      let remainingTransitions = rendered.nodes.length;
      const transitionTimer = setTimeout(() => {
        if (version === renderVersion) {
          setOverlayHidden(false);
        }
      }, 600);
      nodeTransition.on("end", () => {
        if (version !== renderVersion) {
          return;
        }
        rendered.nodes.forEach((node) => Object.assign(node, targets.get(node.id)));
        remainingTransitions--;
        if (!remainingTransitions) {
          clearTimeout(transitionTimer);
          setOverlayHidden(false);
          nodeSelection.select("circle").attr("opacity", 1);
          simulation.on("tick", tick);
          simulation.alpha(0.15).restart();
        }
      });
    } else {
      simulation.on("tick", tick);
      // Settle a small number of iterations before fitting; long runs remain asynchronous.
      simulation.tick(50);
      tick();
    }
    layoutController.attachDragBehavior();
    updateAvailability();
    find('[data-action="unhide"]').disabled = !hidden.size;
    updateCutoffControl();
    interactionController.updateSelection();
    legendRenderer.update();
    find('[data-action="unhide"]').disabled = !hidden.size && !excludedSampleIds.size;
    const unhideLabel = excludedSampleIds.size ? "Restore original network" : "Unhide all";
    find('[data-action="unhide"]').setAttribute("title", unhideLabel);
    find('[data-action="unhide"] .msnw-sr-only').textContent = unhideLabel;
    find('[data-caption="unhide"]').textContent = excludedSampleIds.size ? "Restore" : "Unhide";
    find('[data-action="recalculate-hidden"]').disabled = !hidden.size || excludedSampleIds.size > 0;
  }

  /** Reset layout positions only when a live graph is available. */
  function refreshCurrentLayout() {
    if (!graph || destroyed) return;
    render({ refreshLayout: true });
  }

  /** Fit the rendered graph to the viewport using node radii and label padding. */
  function fit() {
    if (!rendered.nodes.length) {
      return;
    }
    const x0 = d3.min(rendered.nodes, (d) => d.x - radius(d) - 20); 
    const y0 = d3.min(rendered.nodes, (d) => d.y - radius(d) - 20);
    const x1 = d3.max(rendered.nodes, (d) => d.x + radius(d) + 100) 
    const y1 = d3.max(rendered.nodes, (d) => d.y + radius(d) + 20);

    // scale to fit the graph within the viewport, with some padding
    const scale = Math.min(2, Math.max(0.05, Math.min((width - 100) / Math.max(1, x1 - x0), (height - 60) / Math.max(1, y1 - y0))));
    svg.call(zoom.transform, d3.zoomIdentity.translate(width / 2 - ((x0 + x1) / 2) * scale, height / 2 - ((y0 + y1) / 2) * scale).scale(scale));
  }

  /** Apply fit-to-view only when the user has enabled automatic fitting. */
  function autoFitAfterInteraction() {
    if (autoFitInProgress) {
      return;
    }
    autoFitInProgress = true;
    try {
      fit();
    } finally {
      autoFitInProgress = false;
    }
  }

  interactionController.installLasso();

  /** Set and cache the cutoff in stored distance units, then derive the display graph. */
  function setDistanceCutoff(value) {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue) || numericValue < 0) {
      throw new Error("Distance cutoff must be a finite nonnegative number.");
    }
    const transitionFrom = snapshotRenderedNodes();
    distanceCutoff = Math.min(cutoffUpperBound(), numericValue);
    if (currentSource) { // cache the distance cutoff for the current dataset and measure
      cacheForDataset(cutoffByDataset, currentSource).set(displayCacheKey(), distanceCutoff);
    }
    render({ transitionFrom }); // re-render the network with the new distance cutoff
  }

  /** Rebuild optional tie/reticulation edges from the immutable MSN baseline. */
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

  /** Clamp reticulation tolerance and rebuild only when reticulations are enabled. */
  function setTau(value) {
    tau = Math.max(0, Math.min(2, Number(value) || 0));
    tauOutput.textContent = tau.toFixed(3);
    tauSlider.value = String(tau);
    if (includeReticulations) {
      rebuildReticulation();
    }
  }

  /** Normalize public view aliases and transition between collapsed/full modes. */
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
    render({ transitionFrom }); // re-render the network with the new view mode
  }

  /** Select a metadata group and reload with the matching sample ID subset. */
  function setGroup(field = "", value) {  // set the group-by field and value, and reload the network with the new grouping
    control("group-by").value = field;
    updateGroupValues("");
    if (field && value !== undefined && value !== null) {
      const choice = getGroupChoices().findIndex((item) => value === null ? item.missing : !item.missing && item.value === String(value)); // find the index of the matching group choice
      if (choice >= 0) {
        control("group-value").value = String(choice);
      }
    }
    return load(currentSource, { preserveMetadata: true, sampleIds: metadataController.getGroupSampleIds() });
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
         const ids = interactionController.selectedClusterIds();
        if (!ids.length) {
          break;
        }
        const target = ids.some((id) => !isClusterExpanded(id));
         interactionController.setClusterExpansion(ids, target);
        break;
      }
      case "fit":
        fit();
        break;
      case "refresh-layout":
        refreshCurrentLayout();
        break;
      case "export":
        run(runExportPlot(control("export-format").value, createExportModel({ svg: svg.node(), legends, plotWidth: width, plotHeight: height, hasGraph: Boolean(graph), outputWidth: Number(control("export-width").value), outputHeight: Number(control("export-height").value) })));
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
        button.querySelector("span").textContent = collapsed ? "▷" : "◁";
        break;
      }
      case "toggle-legends": {
        const collapsed = legends.classList.toggle("is-collapsed");
        button.setAttribute("aria-expanded", String(!collapsed));
        button.setAttribute("aria-label", collapsed ? "Expand legends" : "Collapse legends");
        button.title = collapsed ? "Expand legends" : "Collapse legends";
        button.querySelector("span").textContent = collapsed ? "△" : "▽";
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
         interactionController.closePopup();
        break;
      case "hide":
        interactionController.hideSelection(hidden);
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
  // listen for changes to input controls
  root.addEventListener("change", (event) => {
    const name = event.target.dataset.control;
    if (name === "include-ties") { // update tie checkbox
      includeTies = Boolean(event.target.checked);
      tiesInput.checked = includeTies;
      rebuildReticulation();
    }
    if (name === "include-reticulations") { // update reticulation checkbox
      includeReticulations = Boolean(event.target.checked);
      reticulationInput.checked = includeReticulations;
      tauSlider.disabled = !includeReticulations;
      rebuildReticulation();
    }
    if (name === "tau") { // update tau slider
      setTau(event.target.value);
    }
    if (name === "auto") {
      return;
    }
    if (name === "edge-display") { // update edge measure mode
      updateNetworkMeasure(name, event.target.value);
      return;
    }
    if (["measure-title", "measure-title-custom", "measure-unit"].includes(name)) { // update edge measure title/unit
      if (name === "measure-title" && event.target.value === "Custom") {
        control("measure-title-custom").hidden = false;
        control("measure-title-custom").closest("label").hidden = false;
        control("measure-title-custom").focus();
        return;
      }
      updateNetworkMeasure(name, event.target.value);
      return;
    }
    if (name === "dataset" && event.target.value !== "") { // load dataset selection
      run(load(datasetList[Number(event.target.value)]));
    }
    if (name === "group-by" || name === "group-value") { // update group-by or group-value controls
      if (name === "group-by") {
        updateGroupValues("");
      }
      if (currentSource) {
        run(load(currentSource, { preserveMetadata: true, sampleIds: metadataController.getGroupSampleIds() }));
      }
    }
    if (["label", "font", "color"].includes(name)) { // update label, font, or color controls
      if (name === "color") {
        updateColorScale();
      }
      render();
    }
    if (name === "max-colors") { // update max colors control
      const maximum = Math.max(2, Math.min(8, Number(event.target.value) || 2));
      event.target.value = maximum;
      paletteStops().slice(maximum).forEach((input) => input.parentElement.remove());
      updatePaletteStopButtons();
      updateColorScale();
      render();
    }
    if (name === "legend-title") { // update legend title
      legendTitle = event.target.value.trim();
      render();
    }
    if (name === "metadata-table") { // update metadata table selection
      const table = getMetadataTables()[Number(event.target.value)];
      updateMetadataIdColumnControl();
      if (table) {
        run(Promise.resolve(setMetadata(table.rows, { replaceTable: false })));
      } else {
        run(Promise.resolve(setMetadata([], { replaceTable: false })));
      }
    }
    if (name === "metadata-id-column") {
      const table = getMetadataTables()[Number(control("metadata-table").value)];
      if (table?.raw && table.idColumns.includes(event.target.value)) {
        try {
          table.idColumn = event.target.value;
          const rows = metadataController.createMetadataTable(table.name, table.raw, event.target.value).rows;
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
      const fileToken = ++fileOperation, datasetToken = request;
      run((async () => {
        const fileName = file.name.toLowerCase();
        // Compressed files stay binary; plain files are read as text according to their extension.
        const useBytes = Boolean(detectFileFormat(fileName)?.compressed);
        const text = name === "metadata" || !useBytes ? await file.text() : null;
        const bytes = useBytes ? new Uint8Array(await file.arrayBuffer()) : null;
        // A newer upload or dataset load invalidates this file operation before it can mutate state.
        if (destroyed || fileToken !== fileOperation || datasetToken !== request) {
          return;
        }
        if (name === "metadata") {
          const table = metadataController.createMetadataTable(file.name, text);
          const rows = table.rows;
          if (rows.length && !rows.some((row) => allSampleIds.includes(row.id))) {
            throw new Error("At least one metadata ID must match a sample ID in the dataset.");
          }
          metadataController.appendTable(table);
          updateMetadataControls();
          control("metadata-table").value = String(getMetadataTables().length - 1);
          updateMetadataIdColumnControl();
          await setMetadata(rows, { replaceTable: false });
        } else {
          const source = sourceFromFile(file.name, fileName, text, bytes);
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
    setDistanceCutoff(displayValue(value, edgeDisplay));
  });
  control("zoom").addEventListener("input", (event) => svg.call(zoom.scaleTo, Number(event.target.value)));

  // listen for changes to input controls that require immediate feedback
  root.addEventListener("input", (event) => {
    if (["repulsion-strength", "repulsion-distance"].includes(event.target.dataset.control)) {
      const name = event.target.dataset.control;
      const input = event.target;
      const minimum = Number(input.min);
      const maximum = Number(input.max);
      const step = Number(input.step) || 1;
      const value = Math.max(minimum, Math.min(maximum, minimum + Math.round((Number(input.value) - minimum) / step) * step));
      input.value = String(value);
      const layout = layoutController.layoutSettingsFor(currentSource);

      if (name === "repulsion-strength") {
        layout.strength = value;
      } else {
        layout.maxDistance = value === maximum ? null : value;
      }
      layoutController.syncLayoutControls();
      layoutController.applyLayoutSettings();
    }
    if (event.target.matches("[data-palette-stop]")) {
      updatePaletteStopButtons();
      updateColorScale();
      render();
    }
  });
  updatePaletteStopButtons();

  // update the dataset selection dropdown with the available datasets
  /** Rebuild the dataset selector while retaining source object identity in datasetList. */
  function updateDatasets() {
    const emptyLabel = datasetList.length ? "Choose a dataset" : "No dataset";
    control("dataset").replaceChildren(new Option(emptyLabel, ""));
    datasetList.forEach((dataset, i) => control("dataset").add(new Option(dataset.name ?? `Dataset ${i + 1}`, String(i))));
  }
  updateDatasets();

  // update the availability of controls based on the current state
  updateAvailability();
  const resize = new ResizeObserver((entries) => {
    const nextWidth = Math.max(1, entries[0].contentRect.width);
    const nextHeight = Math.max(1, entries[0].contentRect.height);
    const widthChanged = Math.abs(nextWidth - width) > 1;
    width = nextWidth;
    height = nextHeight;
    svg.attr("width", width).attr("height", height).attr("viewBox", `0 0 ${width} ${height}`);
    zoom.extent([[0, 0], [width, height]]);
    if (layoutController.simulation) {
      layoutController.updateCenter();
      if (widthChanged) {
        layoutController.simulation.alpha(Math.max(layoutController.simulation.alpha(), 0.1)).restart();
      }
    }
  });

  // observe the plot container for size changes and update the view accordingly
  resize.observe(find(".msnw-plot"));
  setView(view);
  updateCutoffControl();
  const ready = datasetList.length ? load(datasetList[0]) : Promise.resolve();
  if (datasetList.length) {
    control("dataset").value = "0";
  }

  // load() reports its own failures; this suppresses the unused promise rejection.
  ready.catch(() => {});
  return { ready, load, setMetadata, setDistanceCutoff, setTau, setView, setGroup, fit, exportPlot: (format) => runExportPlot(format, createExportModel({ svg: svg.node(), legends, plotWidth: width, plotHeight: height, hasGraph: Boolean(graph), outputWidth: Number(control("export-width").value), outputHeight: Number(control("export-height").value) })), getGraph: () => graph ? Graph.from(structuredClone(graph.export())) : null,
    getState: () => {
      const group = getGroupChoices()[Number(control("group-value").value)];
      return { distanceCutoff, includeTies, includeReticulations, tau, view, clusters: new Set(clusters.values()).size, groupBy: control("group-by").value, group: group ? (group.missing ? null : group.value) : undefined, hidden: [...hidden], selected: [...selected], stats: stats ? structuredClone(stats) : null};
    },
    destroy() { // clean up and remove the visualization from the DOM
      destroyed = true;
      request++;
      layoutController.stop();
      resize.disconnect();
      svg.on(".zoom", null).on(".drag", null);
      root.remove();
    },
  };
}

export { parseFasta, parseVcf, parseDistanceMatrix, parseMetadata, parseDataset, decompressCompressed } from "./parsers.js";
export { packDNA, distancePacked, buildDistanceMatrix, graphFromDistanceMatrix, computeMSNFromDistanceMatrix, addReticulationEdges, collapseToClusterGraph, expandToSampleGraph, graphologyToD3, summarizeMetadata } from "./network.js";
