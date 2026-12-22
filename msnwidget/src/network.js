import { validateSamples } from "./utils.js";
import { combineDistanceDatasets, combineMetadataRows, normalizeMetadataRows, parseMetadata } from "./parsers.js";
import { buildDistanceDetails, buildDistanceMatrix, computeMSNFromDistanceMatrix, graphFromDistanceMatrix, packDNA, distancePacked, clusterByDistanceCutoff } from "./distance.js";
import { countComponents } from "./graph-transform.js";

// Keep the historical network entrypoint compatible; public core exports these directly.
export { combineDistanceDatasets, combineMetadataRows, decompressCompressed, normalizeMetadataRows, parseDataset, parseDistanceMatrix, parseFasta, parseMetadata, parseVcf } from "./parsers.js";
export { packDNA, distancePacked, buildDistanceMatrix, buildDistanceDetails, graphFromDistanceMatrix, computeMSNFromDistanceMatrix, clusterByDistanceCutoff } from "./distance.js";
export { addReticulationEdges } from "./reticulation.js";
export { summarizeMetadata } from "./metadata-summary.js";
export { collapseToClusterGraph, expandToSampleGraph, graphologyToD3, countComponents } from "./graph-transform.js";

/** Trim public labels/units and apply bounded fallbacks for serialized measures. */
function annotation(value, fallback, limit) { // return a string value with a fallback and length limit.
  if (typeof value !== "string") {
    return fallback;
  }
  return value.trim().slice(0, limit) || fallback;
}

/** Validate the sequence metric accepted by network construction. */
function assertMetric(metric) {
  if (!["bitwise", "proportion"].includes(metric)) throw new Error("Unknown distance metric.");
}

/** Resolve requested sequence measure settings into a bounded display descriptor. */
function sequenceMeasure(kind, requested = {}) {
  const mode = requested.mode ?? "count";
  const alignment = kind === "alignment";

  // Keep the nested defaults aligned with the two sequence kinds without changing the public descriptor.
  return { 
    type: "distance", mode, 
    title: annotation(requested.title, alignment ? mode === "count" 
        ? "Different bases" 
        : "Difference proportion" 
      : mode === "count" 
        ? "Different genotype calls" 
        : "Genotype-call proportion", 120), 
    unit: annotation(requested.unit, mode === "count" 
      ? (alignment ? "bases" : "genotype calls") 
      : "proportion", 40) 
  };
}

/** Normalize sequence profiles, converting ambiguous alignment calls to missing N. */
function normalizeProfiles(samples, kind) {
  const normalized = samples.map((sample) => {
    if (kind === "alignment") {
      return { ...sample, sequence: sample.sequence.toUpperCase().replace(/[^ACGT]/g, "N") };
    }
    if (!Array.isArray(sample.variants) || !sample.variants.length || sample.variants.some((v) => v !== null && (typeof v !== "string" || !v))) {
      throw new Error("Variant samples require nonempty arrays of genotype strings or null calls.");
    }
    return sample;
  });

  const lengths = normalized.map((s) => (s.sequence ?? s.variants).length);
  if (lengths.some((length) => length !== lengths[0])) {
    throw new Error("Sample profiles must have equal lengths.");
  }
  return normalized;
}

/** Normalize metadata and record unmatched IDs before attaching it to graph nodes. */
function prepareMetadata(metadata, allSampleIds) {
  const rows = metadata.length ? normalizeMetadataRows(metadata, allSampleIds) : metadata;
  if (rows.length) {
    validateSamples(rows);
  }
  const metadataMap = new Map(rows.map((row) => [row.id, row])), allSampleIdSet = new Set(allSampleIds);
  if (rows.length && !rows.some((row) => allSampleIdSet.has(row.id))) {
    throw new Error("At least one metadata ID must match a sample ID in the dataset.");
  }
  return { metadata: rows, metadataMap, unmatched: rows.filter((row) => !allSampleIdSet.has(row.id)).map((row) => row.id) };
}

/** Collapse identical profiles into genotype nodes while retaining member records. */
function groupProfiles(samples, kind, metadataMap) {
  const grouped = new Map(), representatives = [];

  for (const sample of samples) {
    const profile = sample.sequence ?? sample.variants, signature = kind === "matrix" ? sample.id : JSON.stringify(profile);
    if (!grouped.has(signature)) {
      const missing = profile ? [...profile].filter((value) => value == null || value === "N").length / profile.length : 0;
      grouped.set(signature, { id: sample.id, sampleIds: [], records: [], frequency: 0, missingRate: missing, ...(sample.sourceIndex !== undefined ? { sourceIndex: sample.sourceIndex } : {}), ...(profile ? { profile: [...profile] } : {}), ...(kind === "alignment" ? { sequence: profile } : kind === "variants" ? { variants: [...profile] } : {}) });
      representatives.push(sample);
    }
    const node = grouped.get(signature); 
    node.sampleIds.push(sample.id); 
    node.records.push(metadataMap.get(sample.id) ?? { id: sample.id }); 
    node.frequency++;
  }

  return { nodes: [...grouped.values()], representatives };
}

/** Build sequence distances or extract the selected submatrix for matrix datasets. */
function buildGenotypeMatrix(dataset, kind, representatives, matrixIndexes, originalSamples, metric) {
  if (kind !== "matrix") {
    return buildDistanceMatrix(representatives, metric);
  }
  const indexes = matrixIndexes ?? originalSamples.map((_, index) => index), matrix = new Float64Array(indexes.length ** 2);
  for (let i = 0; i < indexes.length; i++) {
    for (let j = 0; j < indexes.length; j++) {
      matrix[i * indexes.length + j] = dataset.matrix[indexes[i] * originalSamples.length + indexes[j]];
    }
  }
  return matrix;
}

/** Extract the selected block of a combined dataset's connectivity mask. */
function buildGenotypeConnectivityMatrix(dataset, matrixIndexes, originalSamples) {
  if (!dataset.connectivityMatrix) {
    return null;
  }
  const indexes = matrixIndexes ?? originalSamples.map((_, index) => index), n = originalSamples.length, result = new Uint8Array(indexes.length ** 2);

  for (let i = 0; i < indexes.length; i++) {
    for (let j = 0; j < indexes.length; j++) {
      result[i * indexes.length + j] = dataset.connectivityMatrix[indexes[i] * n + indexes[j]]; // copy the connectivity values for the selected indexes into the result matrix.
    }
  }
  return result;
}

/** Recompute and merge compatible source parts before constructing one network. */
function buildFromCombinedDatasets(dataset, options) {
  // Combined parts are rebuilt into one block-diagonal, potentially disconnected network.
  const kinds = new Set(dataset.datasets.map((part) => part.kind ?? (part.samples?.[0]?.sequence !== undefined ? "alignment" : part.samples?.[0]?.variants !== undefined ? "variants" : "matrix")));
  if (kinds.size > 1) {
    throw new Error("Combined datasets must use the same data type: alignment, VCF, or matrix.");
  }

  if (kinds.has("matrix")) {
    const matrixClasses = new Set(dataset.datasets.map((part) => part.matrixClass).filter(Boolean));
    if (matrixClasses.size > 1) {
      throw new Error("Combined matrices must use the same matrix class: integer, proportion, or mixed.");
    }
  }

  const parts = dataset.datasets.map((part) => {
    validateSamples(part.samples);
    const kind = part.kind ?? (part.samples[0]?.sequence !== undefined ? "alignment" : part.samples[0]?.variants !== undefined ? "variants" : "matrix");
    let matrix = part.matrix, differenceCountMatrix = part.differenceCountMatrix ?? null, mutationMatrix = part.mutationMatrix ?? null, measure = part.measure;

    if (kind !== "matrix") { // if dataset is not provided from a matrix, infer one 
      const config = sequenceMeasure(kind, { ...options.measure, ...part.measure }), details = buildDistanceDetails(part.samples, options.metric, { mode: config.mode }); 
      matrix = details.matrix; 
      differenceCountMatrix = details.differenceCountMatrix; 
      mutationMatrix = details.mutationMatrix; 
      measure = config; 
    }

    return { samples: part.samples, matrix, differenceCountMatrix, mutationMatrix, measure, kind, matrixClass: part.matrixClass };
  });

  const combined = combineDistanceDatasets(parts), measures = parts.map((part) => part.measure ?? { type: "distance", title: "Distance", unit: "" });
  const measureKeys = new Set(measures.map((measure) => JSON.stringify(measure)));

  if (measureKeys.size > 1) {
    throw new Error("Combined datasets must use the same measure description.");
  }

  combined.measure = measures[0];
  let metadataSources = dataset.metadata;

  if (metadataSources == null) { 
    metadataSources = dataset.datasets.map((part) => part.metadata).filter((value) => value !== undefined); 
    if (options.metadata.length) {
      metadataSources.push(options.metadata); 
    }
  }

  const combinedMetadata = combineMetadataRows(dataset.datasets, metadataSources, combined.samples.map((sample) => sample.id), combined.sampleIdMaps), result = buildNetwork(combined, { ...options, metadata: combinedMetadata });
  return { ...result, distanceMatrix: null, genotypeDistanceMatrix: null, metadata: combinedMetadata };
}

/** Build the MSN result and its matrices/stats from a parsed dataset descriptor. */
export function buildNetwork(dataset, { metric = "bitwise", metadata = [], metadataText, sampleIds, measure } = {}) {
  if (Array.isArray(dataset.datasets)) { // a source descriptor with parts takes the combined-dataset path; parsed single datasets do not.
    return buildFromCombinedDatasets(dataset, { metric, metadata, sampleIds, measure });
  }

  let { samples, kind, sourceFormat } = dataset; 
  validateSamples(samples); 
  kind ??= (samples[0].sequence !== undefined) ? "alignment" : "variants"; // infer kind from sequence availability

  const allSampleIds = samples.map((sample) => sample.id); 
  let metadataRows = metadata;

  if (!metadataRows.length && metadataText) {
    metadataRows = parseMetadata(metadataText, { sampleIds: allSampleIds });
  }

  assertMetric(metric); 
  const originalSamples = samples, selectedIds = sampleIds ? new Set(sampleIds) : null;
  const matrixIndexes = selectedIds && kind === "matrix" ? originalSamples.map((sample, index) => selectedIds.has(sample.id) ? index : -1).filter((index) => index >= 0) : null;
  samples = selectedIds ? originalSamples.filter((sample) => selectedIds.has(sample.id)) : originalSamples;

  if (selectedIds && !samples.length) {
    throw new Error("The selected group contains no samples.");
  }
  
  if (kind !== "matrix") {
    samples = normalizeProfiles(samples, kind);
  }

  const effectiveMeasure = kind === "matrix" ? { type: dataset.measure?.type ?? "distance", title: annotation(dataset.measure?.title, dataset.measure?.type === "similarity" ? "Similarity" : "Distance", 120), unit: annotation(dataset.measure?.unit, "", 40), ...measure, type: dataset.measure?.type ?? measure?.type ?? "distance" } : sequenceMeasure(kind, { ...measure, ...dataset.measure });
  if (kind === "matrix") { 
    effectiveMeasure.title = annotation(effectiveMeasure.title, effectiveMeasure.type === "similarity" ? "Similarity" : "Distance", 120); 
    effectiveMeasure.unit = annotation(effectiveMeasure.unit, "", 40); 
  }

  const prepared = prepareMetadata(metadataRows, allSampleIds), { nodes, representatives } = groupProfiles(samples, kind, prepared.metadataMap) 
  const sequenceDetails = kind !== "matrix" ? buildDistanceDetails(representatives, metric, { mode: effectiveMeasure.mode }) : null;

  const genotypeMatrix = kind === "matrix" ? buildGenotypeMatrix(dataset, kind, representatives, matrixIndexes, originalSamples, metric) : sequenceDetails.matrix, connectivityMatrix = kind === "matrix" ? buildGenotypeConnectivityMatrix(dataset, matrixIndexes, originalSamples) : null;
  let mutationMatrix, differenceCountMatrix, canShowMutationCounts = false, canShowDifferenceCounts = false;
  if (kind === "matrix") {
    const indexes = matrixIndexes ?? originalSamples.map((_, index) => index), sourceCountMatrix = dataset.differenceCountMatrix ?? dataset.mutationMatrix;

    if (sourceCountMatrix) { 
      differenceCountMatrix = new Float64Array(indexes.length ** 2); 
      for (let i = 0; i < indexes.length; i++) {
        for (let j = 0; j < indexes.length; j++) {
          differenceCountMatrix[i * indexes.length + j] = sourceCountMatrix[indexes[i] * originalSamples.length + indexes[j]]; 
        }
      }
    }

    if (dataset.mutationMatrix) { 
      mutationMatrix = new Float64Array(indexes.length ** 2); 
      for (let i = 0; i < indexes.length; i++) {
        for (let j = 0; j < indexes.length; j++) {
          mutationMatrix[i * indexes.length + j] = dataset.mutationMatrix[indexes[i] * originalSamples.length + indexes[j]]; 
        }
      }
    }

    canShowMutationCounts = Boolean(dataset.canShowMutationCounts && mutationMatrix); canShowDifferenceCounts = Boolean(dataset.canShowDifferenceCounts && differenceCountMatrix);
  } else { 
    differenceCountMatrix = sequenceDetails.differenceCountMatrix; 
    mutationMatrix = sequenceDetails.mutationMatrix; 
    canShowMutationCounts = sequenceDetails.canShowMutationCounts; 
    canShowDifferenceCounts = sequenceDetails.canShowDifferenceCounts; 
  }

  const { mst } = computeMSNFromDistanceMatrix(nodes, genotypeMatrix, { mutationMatrix, differenceCountMatrix, includeSimilarity: kind !== "matrix" && effectiveMeasure.mode === "proportion", connectivityMatrix });
  const networkMetric = kind === "matrix" ? null : metric;
  return { graph: mst, distanceMatrix: genotypeMatrix, genotypeDistanceMatrix: genotypeMatrix, mutationMatrix, differenceCountMatrix, canShowMutationCounts, canShowDifferenceCounts, stats: { samples: samples.length, genotypes: nodes.length, edges: mst.size, components: countComponents(mst), unmatchedMetadata: prepared.unmatched, allSampleIds, kind, sourceFormat, measure: effectiveMeasure, variantSites: sourceFormat === "vcf" ? samples[0]?.variants.length : undefined, metric: networkMetric, algorithm: null } };
}
