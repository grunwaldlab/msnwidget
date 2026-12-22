const EDGE_DISPLAY_MODES = [ { value: "similarity", label: "Similarity" }, { value: "dissimilarity", label: "Dissimilarity" } ];
const DIFFERENCE_SITES_MODE = { value: "difference-sites", label: "Difference sites" };

/** Normalize aliases from public options to the internal edge display values. */
export function normalizeEdgeDisplay(value) { // normalize user input for edge display mode.
  if (["mutations", "mutation"].includes(value)) {
    return "mutation";
  }
  if (["bases", "difference", "differences", "difference-sites"].includes(value)) {
    return "difference-sites";
  }
  if (["similarity", "dissimilarity"].includes(value)) {
    return value;
  }
  return null;
}

/** Return display choices allowed by sequence kind and available count annotations. */
export function edgeDisplayModes({ sequence = false, canShowMutationCounts = false, canShowDifferenceCounts = false } = {}) { // return the available edge display modes based on the data and settings.
  let modes = [...EDGE_DISPLAY_MODES];
  if (sequence && canShowDifferenceCounts) {
    modes = [...modes, DIFFERENCE_SITES_MODE];
  }
  if (sequence && canShowMutationCounts) {
    modes = [...modes, { value: "mutation", label: "Mutation" }];
  }
  return modes;
}

/** Describe the default count/proportion measure for alignment or genotype profiles. */
export function defaultSequenceMeasure(mode, kind) { // return the default measure for sequence data based on the mode and kind.
  const alignment = kind === "alignment";
  let title;

  if (alignment) {
    if (mode === "count") {
      title = "Base difference";
    } else {
      title = "Proportion distance";
    }
  } else {
    if (mode === "count") {
      title = "Genotype difference";
    } else {
      title = "Proportion distance";
    }
  }

  return {
    type: "distance", mode, title,
    unit: mode === "count" ? alignment ? "bases" : "genotype calls" : "proportion",
  };
}

/** Map a display choice to the matrix type it presents. */
export function displayType(edgeDisplay) { // return the display type based on the edge display mode.
  return edgeDisplay === "similarity" ? "similarity" : "dissimilarity";
}

/** Select the measure descriptor implied by the current display choice. */
export function defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind } = {}) {
  if (activeMeasure?.mode) {
    if (["mutation", "difference-sites"].includes(edgeDisplay)) {
      return defaultSequenceMeasure("count", sequenceKind);
    }
    return { type: "distance", mode: "proportion", title: edgeDisplay === "similarity" ? "Similarity" : "Proportion distance", unit: "proportion" };
  }
  const type = edgeDisplay === "similarity" ? "similarity" : "dissimilarity";
  return { type, title: type === "similarity" ? "Similarity" : "Distance", unit: activeMeasure?.unit ?? "" };
}

/** Convert stored dissimilarity values for the similarity-facing controls. */
export function displayValue(value, edgeDisplay) {
  // Controls may show similarity while clustering continues to use stored dissimilarity weights.
  return edgeDisplay === "similarity" ? 1 - value : value;
}

/** Format numeric labels compactly without losing integer readability. */
export function formatMeasureValue(value) {
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : String(Number(number.toPrecision(3)));
}

/** Add an optional unit to a formatted measure value. */
export function measureValueLabel(value, unit = "") {
  const formatted = formatMeasureValue(value);
  return unit ? `${formatted} ${unit}` : formatted;
}

/** Build the de-duplicated title options for the current measure/display pair. */
export function titleChoices({ activeMeasure, edgeDisplay, sequenceKind } = {}) {
  // The nested choices preserve the sequence-mode and display-mode-specific labels.
  const secondaryTitle = edgeDisplay === "mutation" ? "Mutation count"
    : edgeDisplay === "difference-sites" ? "SNP difference"
      : edgeDisplay === "similarity" ? "Similarity" : "Difference proportion";
  const defaults = activeMeasure?.mode
    ? [defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind }).title, secondaryTitle]
    : [defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind }).title, displayType(edgeDisplay) === "similarity" ? "Distance" : "Similarity"];

  return [...new Set([...defaults, "Custom"].filter(Boolean))];
}

/** Invert similarity values while preserving typed-array or nested-array shape. */
export function invertMatrixValues(matrix) {
  if (ArrayBuffer.isView(matrix)) {
    return matrix.constructor.from(matrix, (value) => 1 - value);
  }
  if (Array.isArray(matrix)) {
    return matrix.map((row) => Array.isArray(row) ? row.map((value) => 1 - value) : 1 - row);
  }
  return matrix;
}
