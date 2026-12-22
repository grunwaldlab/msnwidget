// DOM-free public entrypoint for parsing and network construction APIs.
// The re-exports intentionally keep this surface independent of the widget DOM.
export { buildNetwork } from "./network.js";
export { combineDistanceDatasets, combineMetadataRows, decompressCompressed, normalizeMetadataRows, parseDataset, parseDistanceMatrix, parseFasta, parseMetadata, parseVcf } from "./parsers.js";
export { packDNA, distancePacked, buildDistanceMatrix, buildDistanceDetails, graphFromDistanceMatrix, computeMSNFromDistanceMatrix, clusterByDistanceCutoff } from "./distance.js";
export { addReticulationEdges } from "./reticulation.js";
export { summarizeMetadata } from "./metadata-summary.js";
export { collapseToClusterGraph, expandToSampleGraph, graphologyToD3, countComponents } from "./graph-transform.js";
