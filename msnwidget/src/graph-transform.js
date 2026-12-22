import Graph from "graphology";
import { pairKey, unionFind } from "./distance.js";
import { summarizeMetadata } from "./metadata-summary.js";

/** Adapt graphology's edge callback to the attribute-first form used below. */
function forEachEdgeAttrs(graph, fn) { graph.forEachEdge((key, attrs, source, target) => fn(attrs, source, target, key)); }

/** Collapse sample nodes into weighted clusters and retain the lightest boundary edge. */
export function collapseToClusterGraph(mst, clusterMap) {
  const collapsed = new Graph({ type: "undirected" }), groups = new Map();
  const clusterOf = (id) => clusterMap instanceof Map ? clusterMap.get(id) : clusterMap[id];
  mst.forEachNode((id, attrs) => {
    const cluster = clusterOf(id); if (cluster === undefined) throw new Error(`Missing cluster assignment for ${id}.`);
    const key = String(cluster); if (!groups.has(key)) groups.set(key, { members: [], sampleIds: [], records: [], frequency: 0, missingSum: 0 });
    const group = groups.get(key), frequency = attrs.frequency ?? 1;
    group.members.push(id); group.sampleIds.push(...(attrs.sampleIds ?? [id])); group.records.push(...(attrs.records ?? [])); group.frequency += frequency; group.missingSum += (attrs.missingRate ?? 0) * frequency;
  });
  for (const [id, group] of groups) { const { missingSum, ...attrs } = group; collapsed.addNode(id, { ...attrs, id, size: group.members.length, missingRate: group.frequency ? missingSum / group.frequency : 0, summary: summarizeMetadata(group.records) }); }
  forEachEdgeAttrs(mst, (attrs, source, target) => {
    const a = String(clusterOf(source)), b = String(clusterOf(target)); if (a === b) return;
    const existing = collapsed.edge(a, b);
    if (existing === undefined) collapsed.addUndirectedEdge(a, b, { ...attrs, via: [source, target] });
    else if (attrs.weight < collapsed.getEdgeAttribute(existing, "weight")) collapsed.replaceEdgeAttributes(existing, { ...attrs, via: [source, target] });
  });
  return collapsed;
}

/** Expand grouped nodes into samples, linking duplicate members with zero-weight edges. */
export function expandToSampleGraph(mst) {
  const expanded = new Graph({ type: "undirected" }), representatives = new Map();
  mst.forEachNode((id, attrs) => {
    const sampleIds = attrs.sampleIds ?? [id], records = attrs.records ?? [];
    sampleIds.forEach((sampleId, index) => expanded.addNode(sampleId, { ...attrs, id: sampleId, sampleIds: [sampleId], members: [sampleId], records: [records[index] ?? { id: sampleId }], frequency: 1, size: 1, displayKind: "sample" }));
    representatives.set(id, sampleIds[0]);
    for (let i = 1; i < sampleIds.length; i++) expanded.addUndirectedEdgeWithKey(`zero:${pairKey(sampleIds[i - 1], sampleIds[i])}`, sampleIds[i - 1], sampleIds[i], { weight: 0, similarity: 1 });
  });
  forEachEdgeAttrs(mst, (attrs, source, target, key) => { const expandedSource = representatives.get(source), expandedTarget = representatives.get(target); if (expandedSource !== expandedTarget) expanded.addUndirectedEdgeWithKey(`msn:${key}`, expandedSource, expandedTarget, { ...attrs }); });
  return expanded;
}

/** Convert graphology node/edge attributes to D3's `{nodes, links}` shape. */
export function graphologyToD3(graph) {
  return { nodes: graph.nodes().map((id) => ({ ...graph.getNodeAttributes(id), id })), links: graph.edges().map((key) => ({ ...graph.getEdgeAttributes(key), id: key, source: graph.source(key), target: graph.target(key) })) };
}

/** Count connected components without requiring graphology traversal helpers. */
export function countComponents(graph) {
  const uf = unionFind(graph.nodes()); graph.edges().forEach((key) => { const [source, target] = graph.extremities(key); uf.union(source, target); });
  return new Set(graph.nodes().map((id) => uf.find(id))).size;
}
