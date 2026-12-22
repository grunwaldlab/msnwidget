import Graph from "graphology";
import { validateSamples } from "./utils.js";

const BASES = { A: 0, C: 1, G: 2, T: 3 };
const MISSING = /^[NRYWSKMBDHV?.-]$/;

/** Produce a stable undirected edge key independent of endpoint order. */
function pairKey(a, b) {
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

/** Visit each upper-triangle matrix pair exactly once. */
function forEachMatrixPair(n, fn) {
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) fn(i, j);
}

/** Validate a flattened symmetric finite distance matrix against its samples. */
export function validateDistanceMatrix(samples, matrix) {
  const n = samples.length;
  if (!matrix || matrix.length !== n * n) throw new Error("Matrix size does not match samples.");
  for (let i = 0; i < n; i++) {
    if (matrix[i * n + i] !== 0) throw new Error("Distance matrix diagonal must be zero.");
    for (let j = i + 1; j < n; j++) {
      const value = matrix[i * n + j], reverse = matrix[j * n + i];
      if (!Number.isFinite(value) || value < 0 || !Number.isFinite(reverse) || reverse < 0 || Math.abs(value - reverse) > 1e-10) {
        throw new Error("Expected a symmetric finite nonnegative distance matrix.");
      }
    }
  }
}

/** Reject sequence distance metrics that the packed/profile code does not support. */
function assertMetric(metric) {
  if (!["bitwise", "proportion"].includes(metric)) throw new Error("Unknown distance metric.");
}

/** Count set bits in a 32-bit packed base mask. */
function popcount32(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Encode called DNA bases into two-bit words plus a jointly-called mask. */
export function packDNA(sequence) {
  if (typeof sequence !== "string" || !sequence.length) throw new Error("DNA sequence must be a nonempty string.");
  const packed = new Uint32Array(Math.ceil(sequence.length / 16));
  const valid = new Uint32Array(packed.length);
  for (let i = 0; i < sequence.length; i++) {
    const base = sequence[i].toUpperCase();
    if (base in BASES) {
      packed[i >> 4] |= BASES[base] << ((i % 16) * 2);
      valid[i >> 4] |= 1 << ((i % 16) * 2);
    } else if (!MISSING.test(base)) throw new Error(`Invalid DNA base "${base}".`);
  }
  return { packed, valid, length: sequence.length };
}

/** Compare packed sequences while excluding sites missing in either sample. */
function distancePackedDetails(a, b) {
  if (a.length !== b.length) throw new Error("Packed sequences must have equal lengths.");
  let mismatches = 0, compared = 0;
  for (let i = 0; i < a.packed.length; i++) {
    const mask = a.valid[i] & b.valid[i], diff = a.packed[i] ^ b.packed[i];
    mismatches += popcount32((diff | (diff >>> 1)) & mask);
    compared += popcount32(mask);
  }
  if (!compared) throw new Error("A sample pair has no jointly called sites.");
  return { differences: mismatches, compared };
}

/** Return the proportion of jointly called packed sites that differ. */
export function distancePacked(a, b) {
  const { differences, compared } = distancePackedDetails(a, b);
  return differences / compared;
}

/** Build only the distance matrix portion of sequence distance details. */
export function buildDistanceMatrix(samples, metric = "bitwise", options = {}) {
  return buildDistanceDetails(samples, metric, options).matrix;
}

/** Build distances plus count matrices and the measure descriptor for sequence data. */
export function buildDistanceDetails(samples, metric = "bitwise", { mode = "proportion" } = {}) {
  validateSamples(samples); assertMetric(metric);
  if (!["count", "proportion"].includes(mode)) throw new Error('Sequence measure mode must be "count" or "proportion".');
  const n = samples.length, alignment = samples[0].sequence !== undefined;
  if (alignment && samples.some((s) => /[^ACGTNRYWSKMBDHV?.-]/i.test(s.sequence))) throw new Error("Expected valid DNA sequences for every sample.");
  const sequences = samples.map((sample) => alignment ? sample.sequence.toUpperCase() : sample.variants);
  if (sequences.some((s) => !s?.length || s.length !== sequences[0].length)) throw new Error("Samples must have equally sized nonempty profiles.");
  const packed = alignment && metric === "bitwise" ? sequences.map(packDNA) : null;
  const matrix = new Float64Array(n * n), differenceCountMatrix = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    let differences, compared;
    if (packed) ({ differences, compared } = distancePackedDetails(packed[i], packed[j]));
    else {
      compared = 0; differences = 0;
      for (let k = 0; k < sequences[i].length; k++) {
        const a = sequences[i][k], b = sequences[j][k];
        if (a == null || b == null || (alignment && (MISSING.test(a) || MISSING.test(b)))) continue;
        compared++; if (a !== b) differences++;
      }
      if (!compared) throw new Error(`No jointly called sites between ${samples[i].id} and ${samples[j].id}.`);
    }
    const distance = mode === "count" ? differences : differences / compared;
    matrix[i * n + j] = matrix[j * n + i] = distance;
    differenceCountMatrix[i * n + j] = differenceCountMatrix[j * n + i] = differences;
  }
  return { matrix, differenceCountMatrix, mutationMatrix: differenceCountMatrix, canShowDifferenceCounts: true, canShowMutationCounts: true,
    measure: { type: "distance", mode, title: alignment ? mode === "count" ? "Different bases" : "Difference proportion" : mode === "count" ? "Different genotype calls" : "Genotype-call proportion", unit: mode === "count" ? alignment ? "bases" : "genotype calls" : "proportion" } };
}

/** Materialize every allowed matrix pair as a graph edge, retaining optional counts. */
export function graphFromDistanceMatrix(samples, matrix, { maxWeight = Infinity, mutationMatrix = null, connectivityMatrix = null, includeSimilarity = true } = {}) {
  validateSamples(samples); validateDistanceMatrix(samples, matrix);
  if (connectivityMatrix) validateConnectivityMatrix(samples, connectivityMatrix);
  const n = samples.length, graph = new Graph({ type: "undirected" });
  samples.forEach(({ id, ...attrs }) => graph.addNode(id, { ...attrs, id }));
  forEachMatrixPair(n, (i, j) => {
    if (connectivityMatrix && !connectivityMatrix[i * n + j]) return;
    const weight = matrix[i * n + j]; if (!Number.isFinite(weight) || weight > maxWeight) return;
    const attributes = { weight, ...(includeSimilarity ? { similarity: 1 - weight } : {}) };
    if (mutationMatrix) attributes.mutationCount = mutationMatrix[i * n + j];
    graph.addUndirectedEdgeWithKey(`e${i}-${j}`, samples[i].id, samples[j].id, attributes);
  });
  return graph;
}

/** Create a minimal disjoint-set structure for component and cutoff operations. */
function unionFind(nodes) {
  const parent = new Map(nodes.map((id) => [id, id]));
  function find(id) { let root = id; while (parent.get(root) !== root) root = parent.get(root); while (id !== root) { const next = parent.get(id); parent.set(id, root); id = next; } return root; }
  return { find, union(a, b) { const ra = find(a), rb = find(b); if (ra === rb) return false; parent.set(rb, ra); return true; } };
}

/** Run deterministic Prim within each reachable component using lazy accessors. */
function primFromAccessors(nodeIds, getWeight, getEdgeAttributes) {
  const mst = new Graph({ type: "undirected" }); nodeIds.forEach((id) => mst.addNode(id, { ...getEdgeAttributes.node(id) }));
  if (nodeIds.length < 2) return { mst };
  const remaining = new Set(nodeIds), sortedIds = [...nodeIds].sort();
  while (remaining.size) {
    const root = sortedIds.find((id) => remaining.has(id)), included = new Set([root]); remaining.delete(root);
    while (true) {
      let minWeight = Infinity, candidates = [];
      for (const source of included) for (const target of remaining) { const weight = getWeight(source, target); if (weight < minWeight) { minWeight = weight; candidates = [{ source, target, weight }]; } }
      if (!candidates.length) break;
      candidates.sort((a, b) => pairKey(a.source, a.target).localeCompare(pairKey(b.source, b.target)));
      const { source, target, weight } = candidates[0];
      if (!remaining.has(target)) continue;
      mst.addUndirectedEdgeWithKey(`e${pairKey(source, target)}`, source, target, { ...getEdgeAttributes.edge(source, target), weight }); included.add(target); remaining.delete(target);
    }
  }
  return { mst };
}

/** Validate the binary symmetric mask that marks permitted matrix pairs. */
function validateConnectivityMatrix(samples, matrix) {
  const n = samples.length;
  if (!matrix || matrix.length !== n * n) throw new Error("Connectivity matrix size does not match samples.");
  for (let i = 0; i < n; i++) {
    if (matrix[i * n + i] !== 1) throw new Error("Connectivity matrix diagonal must be connected.");
    for (let j = i + 1; j < n; j++) if (![0, 1].includes(matrix[i * n + j]) || matrix[i * n + j] !== matrix[j * n + i]) throw new Error("Connectivity matrix must be symmetric and contain only 0 or 1.");
  }
}

/** Compute a deterministic minimum spanning forest while preserving edge annotations. */
export function computeMSNFromDistanceMatrix(samples, matrix, { includeTies = false, mutationMatrix = null, differenceCountMatrix = mutationMatrix, includeSimilarity = true, connectivityMatrix = null } = {}) {
  validateSamples(samples); validateDistanceMatrix(samples, matrix); if (connectivityMatrix) validateConnectivityMatrix(samples, connectivityMatrix);
  const n = samples.length, ids = samples.map((sample) => sample.id), indexById = new Map(ids.map((id, index) => [id, index]));
  const weightAt = (i, j) => connectivityMatrix && !connectivityMatrix[i * n + j] ? Infinity : matrix[i * n + j];
  return primFromAccessors(ids, (source, target) => weightAt(indexById.get(source), indexById.get(target)), {
    node: (id) => ({ ...samples[indexById.get(id)] }),
    edge: (source, target) => { const weight = weightAt(indexById.get(source), indexById.get(target)); const attributes = { weight, ...(includeSimilarity ? { similarity: 1 - weight } : {}) }; if (differenceCountMatrix) attributes.differenceCount = differenceCountMatrix[indexById.get(source) * n + indexById.get(target)]; if (mutationMatrix) attributes.mutationCount = mutationMatrix[indexById.get(source) * n + indexById.get(target)]; return attributes; },
  });
}

/** Union MSN edges at or below the cutoff and assign stable cluster IDs. */
export function clusterByDistanceCutoff(mst, distanceCutoff = 0.05) {
  if (!Number.isFinite(distanceCutoff) || distanceCutoff < 0) {
    throw new Error("Distance cutoff must be a finite nonnegative number.");
  }
  const uf = unionFind(mst.nodes()); mst.forEachEdge((key, attrs, source, target) => { if (attrs.weight <= distanceCutoff + 1e-12) uf.union(source, target); });
  const roots = new Map(), clusters = new Map();
  
  for (const id of mst.nodes().sort()) { const root = uf.find(id); if (!roots.has(root)) roots.set(root, `C${roots.size + 1}`); clusters.set(id, roots.get(root)); }
  return clusters;
}


export { pairKey, unionFind };
