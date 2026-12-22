import Graph from "graphology";
import { pairKey } from "./distance.js";

/** Find the current graph distance used to decide whether a candidate is reticulate. */
function shortestWeightedPath(graph, source, target) {
  const distances = new Map(graph.nodes().map((id) => [id, Infinity]));
  const queue = [{ id: source, distance: 0 }]; distances.set(source, 0);
  while (queue.length) {
    queue.sort((a, b) => a.distance - b.distance);
    const current = queue.shift(); if (current.id === target) return current.distance;
    if (current.distance > distances.get(current.id)) continue;
    for (const edge of graph.edges(current.id)) {
      const neighbor = graph.opposite(current.id, edge), distance = current.distance + graph.getEdgeAttribute(edge, "weight");
      if (distance < distances.get(neighbor)) { distances.set(neighbor, distance); queue.push({ id: neighbor, distance }); }
    }
  }
  return null;
}

export { shortestWeightedPath };

/** Copy an MSN and optionally add exact-tie or tolerance-qualified alternate edges. */
export function addReticulationEdges(baseGraph, samples, matrix, { includeTies = false, includeReticulations = false, tau = 0, mutationMatrix = null } = {}) {
  const graph = new Graph({ type: "undirected" });
  baseGraph.forEachNode((id, attrs) => graph.addNode(id, { ...attrs }));
  baseGraph.forEachEdge((key, attrs, source, target) => graph.addUndirectedEdgeWithKey(key, source, target, { ...attrs }));
  if (!matrix || matrix.length !== samples.length ** 2) return graph;
  const ids = samples.map((sample) => sample.id), indexById = new Map(ids.map((id, index) => [id, index]));
  const maxEdge = Math.max(0, ...baseGraph.edges().map((edge) => baseGraph.getEdgeAttribute(edge, "weight"))), candidates = [];
  for (let i = 0; i < ids.length - 1; i++) for (let j = i + 1; j < ids.length; j++) {
    if (graph.hasEdge(ids[i], ids[j])) continue;
    const weight = matrix[i * ids.length + j], isExactTie = Math.abs(weight - maxEdge) < 1e-12;
    if (Number.isFinite(weight) && weight >= 0) candidates.push({ source: ids[i], target: ids[j], weight, i, j, isExactTie });
  }
  candidates.sort((a, b) => a.weight - b.weight || pairKey(a.source, a.target).localeCompare(pairKey(b.source, b.target)));
  const addCandidate = (candidate, key = "reticulation") => {
    const attributes = { weight: candidate.weight, similarity: 1 - candidate.weight };
    if (mutationMatrix) attributes.mutationCount = mutationMatrix[indexById.get(candidate.source) * ids.length + indexById.get(candidate.target)];
    graph.addUndirectedEdgeWithKey(`${key}:${pairKey(candidate.source, candidate.target)}`, candidate.source, candidate.target, attributes);
  };
  if (includeTies) candidates.filter((candidate) => candidate.isExactTie).forEach((candidate) => addCandidate(candidate, "tie"));
  if (includeReticulations) for (const candidate of candidates) {
    if (candidate.isExactTie || candidate.weight > maxEdge + tau) continue;
    const currentPath = shortestWeightedPath(graph, candidate.source, candidate.target);
    if (currentPath === null || currentPath - candidate.weight < candidate.weight - 1e-12) continue;
    addCandidate(candidate);
  }
  return graph;
}
