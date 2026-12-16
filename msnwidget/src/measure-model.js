const EDGE_DISPLAY_MODES = [ { value: "similarity", label: "Similarity" }, { value: "dissimilarity", label: "Dissimilarity" } ];

export function normalizeEdgeDisplay(value) { // normalize user input for edge display mode.
  if (["mutations", "mutation"].includes(value)) {
    return "mutation";
  }
  if (["similarity", "dissimilarity"].includes(value)) {
    return value;
  }
  return null;
}

export function edgeDisplayModes({ sequence = false, canShowMutationCounts = false } = {}) { // return the available edge display modes based on the data and settings.
  let modes;
  if (sequence && canShowMutationCounts) {
    modes = [...EDGE_DISPLAY_MODES, { value: "mutation", label: "Mutation" }];
  } else {
    modes = EDGE_DISPLAY_MODES;
  }
  return modes;
}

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
    type: "distance",
    mode,
    title,
    unit: mode === "count" ? alignment ? "bases" : "genotype calls" : "proportion",
  };
}

export function displayType(edgeDisplay) { // return the display type based on the edge display mode.
  return edgeDisplay === "similarity" ? "similarity" : "dissimilarity";
}

export function defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind } = {}) {
  if (activeMeasure?.mode) {
    if (edgeDisplay === "mutation") return defaultSequenceMeasure("count", sequenceKind);
    return { type: "distance", mode: "proportion", title: edgeDisplay === "similarity" ? "Similarity" : "Proportion distance", unit: "proportion" };
  }
  const type = edgeDisplay === "similarity" ? "similarity" : "dissimilarity";
  return { type, title: type === "similarity" ? "Similarity" : "Distance", unit: activeMeasure?.unit ?? "" };
}

export function displayValue(value, edgeDisplay) {
  return edgeDisplay === "similarity" ? 1 - value : value;
}

export function formatMeasureValue(value) {
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : String(Number(number.toPrecision(3)));
}

export function measureValueLabel(value, unit = "") {
  const formatted = formatMeasureValue(value);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function titleChoices({ activeMeasure, edgeDisplay, sequenceKind } = {}) {
  const defaults = activeMeasure?.mode
    ? [defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind }).title, edgeDisplay === "mutation" ? "Mutation count" : edgeDisplay === "similarity" ? "Similarity" : "Difference proportion"]
    : [defaultMeasureForDisplay({ activeMeasure, edgeDisplay, sequenceKind }).title, displayType(edgeDisplay) === "similarity" ? "Distance" : "Similarity"];
  return [...new Set([...defaults, "Custom"].filter(Boolean))];
}

export function invertMatrixValues(matrix) {
  if (ArrayBuffer.isView(matrix)) {
    return matrix.constructor.from(matrix, (value) => 1 - value);
  }
  if (Array.isArray(matrix)) {
    return matrix.map((row) => Array.isArray(row) ? row.map((value) => 1 - value) : 1 - row);
  }
  return matrix;
}
