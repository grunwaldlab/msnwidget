import Graph from "graphology";
import { isDateValue, validateSamples } from "./utils.js";
import { combineDistanceDatasets, combineMetadataRows, normalizeMetadataRows, parseMetadata } from "./parsers.js";
export { combineDistanceDatasets, combineMetadataRows, decompressCompressed, findMetadataIdColumns, inferFormat, normalizeMetadataRows, parseDataset, parseDistanceMatrix, parseFasta, parseMetadata, parseVcf } from "./parsers.js";

const BASES = { A: 0, C: 1, G: 2, T: 3 };
const MISSING = /^[NRYWSKMBDHV?.-]$/;

function forEachEdgeAttrs(graph, fn) {
  graph.forEachEdge((key, attrs, source, target) => fn(attrs, source, target, key));
}

function assertMetric(metric) {
  if (!["bitwise", "proportion"].includes(metric)) {
    throw new Error("Unknown distance metric.");
  }
}

function pairKey(a, b) {
  if (a < b) {
    return JSON.stringify([a, b]);
  }
  return JSON.stringify([b, a]);
}

function forEachMatrixPair(n, fn) {
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      fn(i, j);
    }
  }
}

function validateDistanceMatrix(samples, matrix) {
  const n = samples.length;
  if (!matrix || matrix.length !== n * n) {
    throw new Error("Matrix size does not match samples.");
  }
  for (let i = 0; i < n; i++) {
    if (matrix[i * n + i] !== 0) {
      throw new Error("Distance matrix diagonal must be zero.");
    }
    for (let j = i + 1; j < n; j++) {
      const value = matrix[i * n + j];
      const reverse = matrix[j * n + i];
      if (!Number.isFinite(value) || value < 0 || !Number.isFinite(reverse) || reverse < 0 || Math.abs(value - reverse) > 1e-10) {
        throw new Error("Expected a symmetric finite nonnegative distance matrix.");
      }
    }
  }
}

/* the following functions implement bit packing to enable fast bitwise distance calculations for aligned DNA sequences, but are not used for variant or distance matrix datasets */

// count the number of set bits in a 32-bit integer using the Hamming weight algorithm.
function popcount32(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

// pack a DNA sequence into a Uint32Array of 2-bit values
export function packDNA(sequence) {
  if (typeof sequence !== "string" || !sequence.length) {
    throw new Error("DNA sequence must be a nonempty string.");
  }
  const packed = new Uint32Array(Math.ceil(sequence.length / 16));
  const valid = new Uint32Array(packed.length);
  for (let i = 0; i < sequence.length; i++) {
    const base = sequence[i].toUpperCase();
    if (base in BASES) {
      packed[i >> 4] |= BASES[base] << ((i % 16) * 2);
      valid[i >> 4] |= 1 << ((i % 16) * 2);
    } else if (!MISSING.test(base)) {
      throw new Error(`Invalid DNA base "${base}".`);
    }
  }
  return { packed, valid, length: sequence.length };
}

function distancePackedDetails(a, b) {
  // Keep this boundary safe because distancePacked is also exported as a core helper.
  if (a.length !== b.length) {
    throw new Error("Packed sequences must have equal lengths.");
  }
  let mismatches = 0;
  let compared = 0;
  for (let i = 0; i < a.packed.length; i++) {
    const mask = a.valid[i] & b.valid[i];
    const diff = a.packed[i] ^ b.packed[i];
    mismatches += popcount32((diff | (diff >>> 1)) & mask);
    compared += popcount32(mask);
  }
  if (!compared) {
    throw new Error("A sample pair has no jointly called sites.");
  }
  return { differences: mismatches, compared };
}

// Compute a proportion of mismatches between packed sequences, ignoring missing sites.
export function distancePacked(a, b) {
  const { differences, compared } = distancePackedDetails(a, b);
  return differences / compared;
}

export function buildDistanceMatrix(samples, metric = "bitwise", options = {}) {
  return buildDistanceDetails(samples, metric, options).matrix;
}

export function buildDistanceDetails(samples, metric = "bitwise", { mode = "proportion" } = {}) {
  validateSamples(samples);
  assertMetric(metric);
  if (!["count", "proportion"].includes(mode)) {
    throw new Error('Sequence measure mode must be "count" or "proportion".');
  }
  const n = samples.length;
  const alignment = samples[0].sequence !== undefined;
  if (alignment && samples.some((s) => /[^ACGTNRYWSKMBDHV?.-]/i.test(s.sequence))) {
    throw new Error("Expected valid DNA sequences for every sample.");
  }
  const sequences = samples.map((sample) => {
    if (alignment) {
      return sample.sequence.toUpperCase();
    }
    return sample.variants;
  });
  if (sequences.some((s) => !s?.length || s.length !== sequences[0].length)) {
    throw new Error("Samples must have equally sized nonempty profiles.");
  }
  let packed = null;
  if (alignment && metric === "bitwise") {
    packed = sequences.map(packDNA);
  }
  const matrix = new Float64Array(n * n);
  const differenceCountMatrix = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let differences;
      let compared;
      if (packed) {
        ({ differences, compared } = distancePackedDetails(packed[i], packed[j]));
      } else {
        compared = 0;
        differences = 0;
        for (let k = 0; k < sequences[i].length; k++) {
          const a = sequences[i][k], b = sequences[j][k];
          if (a == null || b == null || (alignment && (MISSING.test(a) || MISSING.test(b)))) {
            continue;
          }
          compared++;
          if (a !== b) {
            differences++;
          }
        }
        if (!compared)
          throw new Error(
            `No jointly called sites between ${samples[i].id} and ${samples[j].id}.`,
          );
      }
      const distance = mode === "count" ? differences : differences / compared;
      matrix[i * n + j] = matrix[j * n + i] = distance;
      differenceCountMatrix[i * n + j] = differenceCountMatrix[j * n + i] = differences;
    }
  }
  return {
    matrix,
    differenceCountMatrix,
    mutationMatrix: alignment ? differenceCountMatrix : null,
    canShowDifferenceCounts: true,
    canShowMutationCounts: alignment,
    measure: {
      type: "distance",
      mode,
      title: alignment
        ? mode === "count" ? "Different bases" : "Difference proportion"
        : mode === "count" ? "Different genotype calls" : "Genotype-call proportion",
      unit: mode === "count" ? alignment ? "bases" : "genotype calls" : "proportion",
    },
  };
}

export function graphFromDistanceMatrix(samples, matrix, { maxWeight = Infinity, mutationMatrix = null, connectivityMatrix = null, includeSimilarity = true } = {}) {
  validateSamples(samples);
  validateDistanceMatrix(samples, matrix);
  if (connectivityMatrix) validateConnectivityMatrix(samples, connectivityMatrix);
  const n = samples.length;
  const graph = new Graph({ type: "undirected" });
  samples.forEach(({ id, ...attrs }) => graph.addNode(id, { ...attrs, id }));
  forEachMatrixPair(n, (i, j) => {
    if (connectivityMatrix && !connectivityMatrix[i * n + j]) return;
    const weight = matrix[i * n + j];
    if (!Number.isFinite(weight) || weight > maxWeight) {
      return;
    }
    const attributes = { weight, ...(includeSimilarity ? { similarity: 1 - weight } : {}) };
    if (mutationMatrix) {
      attributes.mutationCount = mutationMatrix[i * n + j];
    }
    graph.addUndirectedEdgeWithKey(`e${i}-${j}`, samples[i].id, samples[j].id, attributes);
  });
  return graph;
}

function medianProfiles(profiles, isAlignment, limit = 64) {
  const length = profiles[0].length;
  const choices = [];
  for (let index = 0; index < length; index++) {
    const counts = new Map();
    profiles.forEach((profile) => {
      const value = profile[index];
      if (value != null && (!isAlignment || !MISSING.test(value))) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    });
    const ranked = [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
    choices.push(ranked.length ? ranked.filter(([, count]) => count === ranked[0][1]).map(([value]) => value) : [null]);
  }
  const profilesOut = [[]];
  for (const states of choices) {
    const next = [];
    for (const profile of profilesOut) {
      for (const state of states) {
        next.push([...profile, state]);
        if (next.length >= limit) {
          break;
        }
      }
      if (next.length >= limit) {
        break;
      }
    }
    profilesOut.splice(0, profilesOut.length, ...next);
  }
  return profilesOut;
}

function buildEpsilonNetwork(samples, matrix, differenceCountMatrix, mutationMatrix, epsilon, includeSimilarity = false) {
  const { mst } = computeMSNFromDistanceMatrix(samples, matrix, { mutationMatrix, differenceCountMatrix, includeSimilarity });
  const network = new Graph({ type: "undirected" });
  mst.forEachNode((id, attrs) => network.addNode(id, { ...attrs }));
  mst.forEachEdge((key, attrs, source, target) => network.addUndirectedEdgeWithKey(key, source, target, { ...attrs }));

  const adjacency = new Map(mst.nodes().map((id) => [id, []]));
  mst.forEachEdge((key, attrs, source, target) => {
    adjacency.get(source).push({ id: target, weight: attrs.weight });
    adjacency.get(target).push({ id: source, weight: attrs.weight });
  });
  const pathMaximum = (source, target) => {
    const queue = [[source, -Infinity]], visited = new Set([source]);
    while (queue.length) {
      const [current, maximum] = queue.shift();
      if (current === target) {
        return maximum;
      }
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next.id)) {
          visited.add(next.id);
          queue.push([next.id, Math.max(maximum, next.weight)]);
        }
      }
    }
    return null;
  };
  const ids = samples.map((sample) => sample.id);
  for (let i = 0; i < ids.length - 1; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const source = ids[i], target = ids[j];
      if (network.hasEdge(source, target)) {
        continue;
      }
      const weight = matrix[i * ids.length + j];
      if (!Number.isFinite(weight)) {
        continue;
      }
      const maximum = pathMaximum(source, target);
      if (maximum === null || weight > maximum + epsilon + 1e-12) {
        continue;
      }
      const attributes = { weight, ...(includeSimilarity ? { similarity: 1 - weight } : {}) };
      if (differenceCountMatrix) {
        attributes.differenceCount = differenceCountMatrix[i * ids.length + j];
      }
      if (mutationMatrix) {
        attributes.mutationCount = mutationMatrix[i * ids.length + j];
      }
      network.addUndirectedEdgeWithKey(`mjn:${pairKey(source, target)}`, source, target, attributes);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    const leaves = [];
    network.forEachNode((id, attrs) => {
      if (attrs.synthetic && network.degree(id) < 2) {
        leaves.push(id);
      }
    });
    leaves.forEach((id) => network.dropNode(id));
    changed = leaves.length > 0;
  }
  return network;
}

export function computeMedianJoiningNetwork(nodes, matrix, { mutationMatrix = null, differenceCountMatrix = mutationMatrix, epsilon = 0, metric = "bitwise", measureMode = "proportion" } = {}) {
  if (!nodes.length || !nodes.every((node) => node.profile)) {
    return null;
  }
  const isAlignment = nodes[0].sequence !== undefined;
  const observed = nodes.map((node) => ({ ...node, observed: true, synthetic: false }));
  const observedSignatures = new Set(nodes.map((node) => JSON.stringify(node.profile)));
  const candidates = new Map();
  for (let first = 0; first < nodes.length - 2; first++) {
    for (let second = first + 1; second < nodes.length - 1; second++) {
      for (let third = second + 1; third < nodes.length; third++) {
        for (const profile of medianProfiles([nodes[first].profile, nodes[second].profile, nodes[third].profile], isAlignment)) {
          const signature = JSON.stringify(profile);
          if (observedSignatures.has(signature) || candidates.has(signature)) {
            continue;
          }
          candidates.set(signature, { profile, generatedFrom: [nodes[first].id, nodes[second].id, nodes[third].id] });
        }
      }
    }
  }
  const medians = [...candidates.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([signature, candidate], index) => {
    const { profile, generatedFrom } = candidate;
    const profileSample = isAlignment ? { sequence: profile.map((value) => value ?? "N").join("") } : { variants: profile };
    return {
      ...profileSample,
      id: `median:${index + 1}`,
      sampleIds: [],
      records: [],
      frequency: 0,
      missingRate: profile.filter((value) => value == null || (isAlignment && MISSING.test(value))).length / profile.length,
      profile,
      observed: false,
      synthetic: true,
      provenance: { generatedFrom },
    };
  });
  if (!medians.length) {
    return buildEpsilonNetwork(observed, matrix, differenceCountMatrix, mutationMatrix, Math.max(0, epsilon), measureMode === "proportion");
  }
  const augmented = [...observed, ...medians];
  const details = buildDistanceDetails(augmented, isAlignment ? metric : "proportion", { mode: measureMode });
  return buildEpsilonNetwork(augmented, details.matrix, details.differenceCountMatrix, details.mutationMatrix, Math.max(0, epsilon), measureMode === "proportion");
}

function unionFind(nodes) {
  const parent = new Map(nodes.map((id) => [id, id]));
  function find(id) {
    let root = id;
    while (parent.get(root) !== root) {
      root = parent.get(root);
    }
    while (id !== root) {
      const next = parent.get(id);
      parent.set(id, root);
      id = next;
    }
    return root;
  }
  return {
    find,
    union(a, b) {
      const ra = find(a), rb = find(b);
      if (ra === rb) {
        return false;
      }
      parent.set(rb, ra);
      return true;
    }
  };
}

function createMST(nodeIds, nodeAttrs) {
  const mst = new Graph({ type: "undirected" });
  nodeIds.forEach((id) => mst.addNode(id, { ...nodeAttrs(id) }));
  return mst;
}

function primFromAccessors(nodeIds, getWeight, getEdgeAttributes, { includeTies = false } = {}) {
  const mst = createMST(nodeIds, getEdgeAttributes.node);
  if (nodeIds.length < 2) {
    return { mst };
  }
  const remaining = new Set(nodeIds);
  const sortedIds = [...nodeIds].sort();

  while (remaining.size) {
    const root = sortedIds.find((id) => remaining.has(id));
    const included = new Set([root]);
    remaining.delete(root);
    while (true) {
      let minWeight = Infinity;
      let candidates = [];
      for (const source of included)
        for (const target of remaining) {
          const weight = getWeight(source, target);
          if (!Number.isFinite(weight) || weight < 0) {
            continue;
          }
          if (weight < minWeight) {
            minWeight = weight;
            candidates = [{ source, target, weight }];
          } else if (includeTies && weight === minWeight) {
            candidates.push({ source, target, weight });
          }
        }
      if (!candidates.length) {
        break;
      }
      candidates.sort((a, b) =>
        pairKey(a.source, a.target).localeCompare(pairKey(b.source, b.target)),
      );
      let chosen = [candidates[0]];
      if (includeTies) {
        chosen = candidates;
      }
      for (const { source, target, weight } of chosen) {
        if (!remaining.has(target)) {
          continue;
        }
        const key = `e${pairKey(source, target)}`;
        mst.addUndirectedEdgeWithKey(key, source, target, { ...getEdgeAttributes.edge(source, target), weight });
        included.add(target);
        remaining.delete(target);
      }
    }
  }
  return { mst };
}

function validateConnectivityMatrix(samples, connectivityMatrix) {
  const n = samples.length;
  if (!connectivityMatrix || connectivityMatrix.length !== n * n) {
    throw new Error("Connectivity matrix size does not match samples.");
  }
  for (let i = 0; i < n; i++) {
    if (connectivityMatrix[i * n + i] !== 1) {
      throw new Error("Connectivity matrix diagonal must be connected.");
    }
    for (let j = i + 1; j < n; j++) {
      const connected = connectivityMatrix[i * n + j];
      const reverse = connectivityMatrix[j * n + i];
      if (![0, 1].includes(connected) || connected !== reverse) {
        throw new Error("Connectivity matrix must be symmetric and contain only 0 or 1.");
      }
    }
  }
}

function computeMSNFromDistanceMatrixInternal(samples, matrix, { includeTies = false, mutationMatrix = null, differenceCountMatrix = mutationMatrix, includeSimilarity = false, connectivityMatrix = null } = {}) {
  validateSamples(samples);
  validateDistanceMatrix(samples, matrix);
  if (connectivityMatrix) validateConnectivityMatrix(samples, connectivityMatrix);
  const n = samples.length;
  const ids = samples.map((sample) => sample.id);
  const indexById = new Map(ids.map((id, index) => [id, index]));
  const weightAt = (i, j) => connectivityMatrix && !connectivityMatrix[i * n + j]
    ? Infinity
    : matrix[i * n + j];
  return primFromAccessors(
    ids,
    (source, target) => weightAt(indexById.get(source), indexById.get(target)),
    {
      node: (id) => ({ ...samples[indexById.get(id)] }),
      edge: (source, target) => {
        const weight = weightAt(indexById.get(source), indexById.get(target));
        const attributes = { weight, ...(includeSimilarity ? { similarity: 1 - weight } : {}) };
        if (differenceCountMatrix) {
          attributes.differenceCount = differenceCountMatrix[indexById.get(source) * n + indexById.get(target)];
        }
        if (mutationMatrix) {
          attributes.mutationCount = mutationMatrix[indexById.get(source) * n + indexById.get(target)];
        }
        return attributes;
      },
    },
    { includeTies },
  );
}

export function computeMSNFromDistanceMatrix(samples, matrix, { includeTies = false, mutationMatrix = null, differenceCountMatrix = mutationMatrix, includeSimilarity = true, connectivityMatrix = null } = {}) {
  return computeMSNFromDistanceMatrixInternal(samples, matrix, { includeTies, mutationMatrix, differenceCountMatrix, includeSimilarity, connectivityMatrix });
}

export function clusterByDistanceCutoff(mst, distanceCutoff = 0.05) {
  if (!Number.isFinite(distanceCutoff) || distanceCutoff < 0) {
    throw new Error("Distance cutoff must be a finite nonnegative number.");
  }
  const uf = unionFind(mst.nodes());
  forEachEdgeAttrs(mst, (attrs, source, target) => {
    if (attrs.weight <= distanceCutoff + 1e-12) {
      uf.union(source, target);
    }
  });
  const roots = new Map();
  const clusters = new Map();
  for (const id of mst.nodes().sort()) {
    const root = uf.find(id);
    if (!roots.has(root)) roots.set(root, `C${roots.size + 1}`);
    clusters.set(id, roots.get(root));
  }
  return clusters;
}

export function clusterByThreshold(mst, similarity = 0.95) {
  if (similarity < 0 || similarity > 1) {
    throw new Error("Similarity threshold must be between 0 and 1.");
  }
  return clusterByDistanceCutoff(mst, 1 - similarity);
}

export function summarizeMetadata(records) {
  const keys = [...new Set(records.flatMap((row) => Object.keys(row)))].filter((key) => key !== "id");
  // for each metadata column, determine if it is numeric or categorical and compute summary statistics
  return Object.fromEntries(
    keys.map((key) => {
      const values = records
        .map((row) => row[key])
        .filter((v) => v !== undefined && v !== null && v !== "");
      const base = { count: values.length, missing: records.length - values.length };
      if (values.length && values.every(isDateValue)) {
        const times = values.map((value) => {
          if (value instanceof Date) {
            return value.getTime();
          }
          return Date.parse(value);
        });
        return [
          key,
          {
            type: "date",
            ...base,
            min: new Date(Math.min(...times)).toISOString(),
            max: new Date(Math.max(...times)).toISOString(),
          },
        ];
      }
      if (
        values.length &&
        values.every((v) => typeof v === "number" && Number.isFinite(v))
      ) {
        const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
        return [
          key,
          {
            type: "numeric",
            ...base,
            mean,
            variance:
              values.reduce((sum, v) => sum + (v - mean) ** 2, 0) /
              values.length,
          },
        ];
      }
      const counts = new Map();
      // count the occurrences of each unique value in the metadata column
      for (const value of values)
        counts.set(String(value), (counts.get(String(value)) ?? 0) + 1);
      return [
        key,
        {
          type: "categorical",
          ...base,
          proportions: Object.fromEntries(
            [...counts].map(([value, count]) => [value, count / values.length]),
          ),
        },
      ];
    }),
  );
}

export function collapseToClusterGraph(mst, clusterMap) {
  const collapsed = new Graph({ type: "undirected" });
  const groups = new Map();
  const clusterOf = (id) => {
    if (clusterMap instanceof Map) {
      return clusterMap.get(id);
    }
    return clusterMap[id];
  };
  mst.forEachNode((id, attrs) => {
    const cluster = clusterOf(id);
    if (cluster === undefined) {
      throw new Error(`Missing cluster assignment for ${id}.`);
    }
    const key = String(cluster);
    if (!groups.has(key)) {
      groups.set(key, { members: [], sampleIds: [], records: [], frequency: 0, missingSum: 0, synthetic: false, observed: false, profiles: [], provenance: [] });
    }
    const group = groups.get(key);
    const frequency = attrs.frequency ?? 1;
    group.members.push(id);
    group.sampleIds.push(...(attrs.sampleIds ?? [id]));
    group.records.push(...(attrs.records ?? []));
    group.frequency += frequency;
    group.missingSum += (attrs.missingRate ?? 0) * frequency;
    group.synthetic ||= Boolean(attrs.synthetic);
    group.observed ||= Boolean(attrs.observed);
    if (attrs.profile) {
      group.profiles.push(attrs.profile);
    }
    if (attrs.provenance) {
      group.provenance.push(attrs.provenance);
    }
  });
  for (const [id, group] of groups) {
    const { missingSum, ...attrs } = group;
    collapsed.addNode(id, {...attrs, id, profile: group.profiles.length === 1 ? group.profiles[0] : undefined, provenance: group.provenance.length === 1 ? group.provenance[0] : group.provenance, size: group.members.length, missingRate: group.frequency ? missingSum / group.frequency : 0, summary: summarizeMetadata(group.records) });
  }
  forEachEdgeAttrs(mst, (attrs, source, target) => {
    const a = String(clusterOf(source));
    const b = String(clusterOf(target));
    if (a === b) {
      return;
    }
    const existing = collapsed.edge(a, b);
    if (existing === undefined) {
      collapsed.addUndirectedEdge(a, b, { ...attrs, via: [source, target] });
    } else if (attrs.weight < collapsed.getEdgeAttribute(existing, "weight")) {
      collapsed.replaceEdgeAttributes(existing, {...attrs, via: [source, target] });
    }
  });
  return collapsed;
}

// Split genotype nodes for expanded display while preserving the MSN between
// distinct profiles. Identical samples are joined at zero dissimilarity.
export function expandToSampleGraph(mst) {
  const expanded = new Graph({ type: "undirected" });
  const representatives = new Map();
  mst.forEachNode((id, attrs) => {
    const sampleIds = attrs.sampleIds ?? [id];
    const records = attrs.records ?? [];
    if (attrs.synthetic || sampleIds.length === 0) {
      expanded.addNode(id, {
        ...attrs,
        id,
        sampleIds: [],
        members: [id],
        records: [],
        frequency: 0,
        size: 0,
        displayKind: "median",
      });
      representatives.set(id, id);
      return;
    }
    sampleIds.forEach((sampleId, index) => {
      let sampleRecords = [{ id: sampleId }];
      if (records[index]) {
        sampleRecords = [records[index]];
      }
      expanded.addNode(sampleId, {
        ...attrs,
        id: sampleId,
        sampleIds: [sampleId],
        members: [sampleId],
        records: sampleRecords,
        frequency: 1,
        size: 1,
        displayKind: "sample",
      });
    });
    representatives.set(id, sampleIds[0]);
    for (let i = 1; i < sampleIds.length; i++) {
      const source = sampleIds[i - 1], target = sampleIds[i];
      expanded.addUndirectedEdgeWithKey(`zero:${pairKey(source, target)}`, source, target, { weight: 0, similarity: 1 });
    }
  });
  forEachEdgeAttrs(mst, (attrs, source, target, key) => {
    const expandedSource = representatives.get(source), expandedTarget = representatives.get(target);
    if (expandedSource !== expandedTarget) {
      expanded.addUndirectedEdgeWithKey(`msn:${key}`, expandedSource, expandedTarget, { ...attrs });
    }
  });
  return expanded;
}

export function graphologyToD3(graph) {
  return {
    nodes: graph.nodes().map((id) => ({ ...graph.getNodeAttributes(id), id })),
    links: graph
      .edges()
      .map((key) => ({
        ...graph.getEdgeAttributes(key),
        id: key,
        source: graph.source(key),
        target: graph.target(key),
      })),
  };
}

function countComponents(graph) {
  const uf = unionFind(graph.nodes());
  graph.edges().forEach((key) => {
    const [source, target] = graph.extremities(key);
    uf.union(source, target);
  });
  return new Set(graph.nodes().map((id) => uf.find(id))).size;
}

function annotation(value, fallback, limit) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, limit) || fallback;
}

function sequenceMeasure(kind, requested = {}) {
  const mode = requested.mode ?? "proportion";
  if (!["count", "proportion"].includes(mode)) {
    throw new Error('Sequence measure mode must be "count" or "proportion".');
  }
  const alignment = kind === "alignment";
  return {
    type: "distance",
    mode,
    title: annotation(requested.title, alignment
      ? mode === "count" ? "Different bases" : "Difference proportion"
      : mode === "count" ? "Different genotype calls" : "Genotype-call proportion", 120),
    unit: annotation(requested.unit, mode === "count" ? alignment ? "bases" : "genotype calls" : "proportion", 40),
  };
}

function buildFromCombinedDatasets(dataset, { metric, metadata, sampleIds, includeTies, medianEpsilon, measure }) {
  const parts = dataset.datasets.map((part) => {
    validateSamples(part.samples);
    const kind = part.kind ?? (part.samples[0]?.sequence !== undefined ? "alignment" : part.samples[0]?.variants !== undefined ? "variants" : "matrix");
    let matrix;
    let differenceCountMatrix = part.differenceCountMatrix ?? null;
    let mutationMatrix = part.mutationMatrix ?? null;
    let partMeasure;
    if (kind === "matrix") {
      matrix = part.matrix;
      partMeasure = { ...part.measure };
    } else {
      const config = sequenceMeasure(kind, { ...measure, ...part.measure });
      const details = buildDistanceDetails(part.samples, metric, { mode: config.mode });
      matrix = details.matrix;
      differenceCountMatrix = details.differenceCountMatrix;
      mutationMatrix = details.mutationMatrix;
      partMeasure = config;
    }
    return { samples: part.samples, matrix, differenceCountMatrix, mutationMatrix, measure: partMeasure, kind };
  });
  const combined = combineDistanceDatasets(parts);
  const measures = parts.map((part) => part.measure ?? { type: "distance", title: "Distance", unit: "" });
  const measureKeys = new Set(measures.map((measure, index) => JSON.stringify({ kind: parts[index].kind, ...measure })));
  combined.measure = measureKeys.size === 1
    ? measures[0]
    : { type: "distance", title: "Mixed measures", unit: "", mixed: true };
  let metadataSources = dataset.metadata;
  if (metadataSources == null) {
    metadataSources = dataset.datasets.map((part) => part.metadata).filter((value) => value !== undefined);
    if (metadata.length) {
      metadataSources.push(metadata);
    }
  }
  const combinedMetadata = combineMetadataRows(
    dataset.datasets,
    metadataSources,
    combined.samples.map((sample) => sample.id),
    combined.sampleIdMaps,
  );
  const result = buildNetwork(combined, { metric, metadata: combinedMetadata, sampleIds, includeTies, medianEpsilon });
  return {
    ...result,
    // Infinity is an internal disconnection sentinel. Do not expose it in a
    // matrix result where JSON serialization would silently turn it into null.
    distanceMatrix: null,
    genotypeDistanceMatrix: null,
    stats: { ...result.stats, combinedKinds: [...new Set(parts.map((part) => part.kind))] },
    metadata: combinedMetadata,
  };
}

function normalizeProfiles(samples, kind) {
  const normalized = samples.map((sample) => {
    if (kind === "alignment") {
      if (typeof sample.sequence !== "string" || /[^ACGTNRYWSKMBDHV?.-]/i.test(sample.sequence)) {
        throw new Error(`Invalid DNA sequence in ${sample.id}.`);
      }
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

function prepareMetadata(metadata, allSampleIds) {
  let rows = metadata;
  if (metadata.length) {
    rows = normalizeMetadataRows(metadata, allSampleIds);
  }
  if (rows.length) {
    validateSamples(rows);
  }
  const metadataMap = new Map(rows.map((row) => [row.id, row]));
  const allSampleIdSet = new Set(allSampleIds);
  if (rows.length && !rows.some((row) => allSampleIdSet.has(row.id))) {
    throw new Error("At least one metadata ID must match a sample ID in the dataset.");
  }
  const unmatched = rows.filter((row) => !allSampleIdSet.has(row.id)).map((row) => row.id);
  return { metadata: rows, metadataMap, unmatched };
}

function groupProfiles(samples, kind, metadataMap) {
  const grouped = new Map();
  const representatives = [];
  for (const sample of samples) {
    const profile = sample.sequence ?? sample.variants;
    let signature;
    if (kind === "matrix") {
      signature = sample.id;
    } else {
      signature = JSON.stringify(profile);
    }
    if (!grouped.has(signature)) {
      let missing = 0;
      if (profile) {
        missing = [...profile].filter((value) => value == null || value === "N").length / profile.length;
      }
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

function buildGenotypeMatrix(dataset, kind, representatives, matrixIndexes, originalSamples, metric) {
  if (kind !== "matrix") {
    return buildDistanceMatrix(representatives, metric);
  }
  const sourceMatrix = dataset.matrix;
  let matrixLength = sourceMatrix.length;
  if (matrixIndexes) {
    matrixLength = matrixIndexes.length ** 2;
  }
  const matrix = new Float64Array(matrixLength);
  const indexes = matrixIndexes ?? originalSamples.map((_, index) => index);
  for (let i = 0; i < indexes.length; i++) {
    for (let j = 0; j < indexes.length; j++) {
      matrix[i * indexes.length + j] = sourceMatrix[indexes[i] * originalSamples.length + indexes[j]];
    }
  }
  return matrix;
}

function buildGenotypeConnectivityMatrix(dataset, matrixIndexes, originalSamples) {
  if (!dataset.connectivityMatrix) return null;
  const indexes = matrixIndexes ?? originalSamples.map((_, index) => index);
  const n = originalSamples.length;
  const connectivityMatrix = new Uint8Array(indexes.length ** 2);
  for (let i = 0; i < indexes.length; i++) {
    for (let j = 0; j < indexes.length; j++) {
      connectivityMatrix[i * indexes.length + j] = dataset.connectivityMatrix[indexes[i] * n + indexes[j]];
    }
  }
  return connectivityMatrix;
}

export function buildNetwork(dataset, { metric = "bitwise", metadata = [], metadataText, sampleIds, includeTies = false, medianEpsilon = 0, measure } = {}) {
  if (Array.isArray(dataset.datasets)) {
    return buildFromCombinedDatasets(dataset, { metric, metadata, sampleIds, includeTies, medianEpsilon, measure });
  }
  let { samples, kind, sourceFormat } = dataset;
  validateSamples(samples);
  if (kind === undefined || kind === null) {
    if (samples[0].sequence !== undefined) {
      kind = "alignment";
    } else {
      kind = "variants";
    }
  }
  const allSampleIds = samples.map((sample) => sample.id);
  let metadataRows = metadata;
  if (!metadataRows.length && metadataText) {
    metadataRows = parseMetadata(metadataText, { sampleIds: allSampleIds });
  }
  assertMetric(metric);
  const originalSamples = samples;
  let selectedIds = null;
  if (sampleIds) {
    selectedIds = new Set(sampleIds);
  }
  let matrixIndexes = null;
  if (selectedIds && kind === "matrix") {
    matrixIndexes = originalSamples
      .map((sample, index) => {
        if (selectedIds.has(sample.id)) {
          return index;
        }
        return -1;
      })
      .filter((index) => index >= 0);
  }
  if (selectedIds) {
    samples = originalSamples.filter((sample) => selectedIds.has(sample.id));
  } else {
    samples = originalSamples;
  }
  if (selectedIds && !samples.length) {
    throw new Error("The selected group contains no samples.");
  }
  if (kind !== "matrix") {
    samples = normalizeProfiles(samples, kind);
  }
  const effectiveMeasure = kind === "matrix"
    ? {
      type: dataset.measure?.type ?? "distance",
      title: annotation(dataset.measure?.title, dataset.measure?.type === "similarity" ? "Similarity" : "Distance", 120),
      unit: annotation(dataset.measure?.unit, "", 40),
      ...(dataset.measure?.mixed ? { mixed: true } : {}),
      ...measure,
      type: dataset.measure?.type ?? measure?.type ?? "distance",
    }
    : sequenceMeasure(kind, { ...measure, ...dataset.measure });
  if (kind === "matrix") {
    effectiveMeasure.title = annotation(effectiveMeasure.title, effectiveMeasure.type === "similarity" ? "Similarity" : "Distance", 120);
    effectiveMeasure.unit = annotation(effectiveMeasure.unit, "", 40);
  }
  const prepared = prepareMetadata(metadataRows, allSampleIds);
  // Identical called profiles are genotype nodes; missing sites are never imputed as A.
  const { nodes, representatives } = groupProfiles(samples, kind, prepared.metadataMap);
  const sequenceDetails = kind !== "matrix"
    ? buildDistanceDetails(representatives, metric, { mode: effectiveMeasure.mode })
    : null;
  const genotypeMatrix = kind === "matrix"
    ? buildGenotypeMatrix(dataset, kind, representatives, matrixIndexes, originalSamples, metric)
    : sequenceDetails.matrix;
  const connectivityMatrix = kind === "matrix"
    ? buildGenotypeConnectivityMatrix(dataset, matrixIndexes, originalSamples)
    : null;
  let mutationMatrix;
  let differenceCountMatrix;
  let canShowMutationCounts = false;
  let canShowDifferenceCounts = false;
  if (kind === "matrix") {
    if (dataset.differenceCountMatrix || dataset.mutationMatrix) {
      const indexes = matrixIndexes ?? originalSamples.map((_, index) => index);
      differenceCountMatrix = new Float64Array(indexes.length ** 2);
      for (let i = 0; i < indexes.length; i++) {
        for (let j = 0; j < indexes.length; j++) {
          const sourceCountMatrix = dataset.differenceCountMatrix ?? dataset.mutationMatrix;
          differenceCountMatrix[i * indexes.length + j] = sourceCountMatrix[indexes[i] * originalSamples.length + indexes[j]];
        }
      }
    }
    if (dataset.mutationMatrix) {
      const indexes = matrixIndexes ?? originalSamples.map((_, index) => index);
      mutationMatrix = new Float64Array(indexes.length ** 2);
      for (let i = 0; i < indexes.length; i++) {
        for (let j = 0; j < indexes.length; j++) {
          mutationMatrix[i * indexes.length + j] = dataset.mutationMatrix[indexes[i] * originalSamples.length + indexes[j]];
        }
      }
    }
    canShowMutationCounts = Boolean(dataset.canShowMutationCounts && mutationMatrix);
    canShowDifferenceCounts = Boolean(dataset.canShowDifferenceCounts && differenceCountMatrix);
  } else {
    differenceCountMatrix = sequenceDetails.differenceCountMatrix;
    mutationMatrix = sequenceDetails.mutationMatrix;
    canShowMutationCounts = sequenceDetails.canShowMutationCounts;
    canShowDifferenceCounts = sequenceDetails.canShowDifferenceCounts;
  }
  const { mst } = connectivityMatrix
    ? computeMSNFromDistanceMatrixInternal(nodes, genotypeMatrix, { includeTies, mutationMatrix, differenceCountMatrix, connectivityMatrix })
    : computeMSNFromDistanceMatrix(nodes, genotypeMatrix, {
      includeTies,
      mutationMatrix,
      differenceCountMatrix,
      includeSimilarity: kind !== "matrix" && effectiveMeasure.mode === "proportion",
    });
  const medianGraph = null;
  let variantSites;
  if (sourceFormat === "vcf") {
    variantSites = samples[0]?.variants.length;
  }
  let networkMetric = metric;
  if (kind === "matrix") {
    networkMetric = null;
  }
  return {
    graph: mst,
    distanceMatrix: genotypeMatrix,
    genotypeDistanceMatrix: genotypeMatrix,
    mutationMatrix,
    differenceCountMatrix,
    canShowMutationCounts,
    canShowDifferenceCounts,
    medianGraph,
    medianEpsilon,
    stats: {
      samples: samples.length,
      genotypes: nodes.length,
      edges: mst.size,
      components: countComponents(mst),
      unmatchedMetadata: prepared.unmatched,
      allSampleIds,
      kind,
      sourceFormat,
      measure: effectiveMeasure,
      variantSites,
      metric: networkMetric,
      algorithm: null,
      includeTies,
    },
  };
}
