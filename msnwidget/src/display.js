import Graph from "graphology";
import { clusterByDistanceCutoff } from "./distance.js";
import { collapseToClusterGraph, expandToSampleGraph, graphologyToD3 } from "./graph-transform.js";

/** Derive the mixed rendered graph after hiding, clustering, and per-cluster expansion. */
export function deriveDisplayGraph({ graph, hidden, distanceCutoff, globalExpanded, overrides }) {
  const expanded = expandToSampleGraph(graph);
  hidden.forEach((id) => {
    if (expanded.hasNode(id)) {
      expanded.dropNode(id);
    }
  });
  const clusters = clusterByDistanceCutoff(expanded, distanceCutoff);
  const collapsed = collapseToClusterGraph(expanded, clusters);
  const expansion = overrides ?? new Map();
  const isExpanded = (id) => {
    if (expansion.has(id)) {
      return expansion.get(id);
    }
    return globalExpanded;
  };
  const nodeId = (clusterId, attrs) => {
    if (attrs.members.length > 1) {
      return clusterId;
    }
    return attrs.members[0];
  };
  const mixed = new Graph({ type: "undirected" });

  collapsed.forEachNode((id, attrs) => {
    if (isExpanded(id)) {
      attrs.members.forEach((member) => {
        const memberAttrs = expanded.getNodeAttributes(member);
        mixed.addNode(member, { ...memberAttrs, id: member, clusterId: id, displayKind: "sample" });
      });
    } else {
      const displayId = nodeId(id, attrs);
      let displayKind = "sample";
      if (attrs.members.length > 1) {
        displayKind = "cluster";
      }
      mixed.addNode(displayId, { ...attrs, id: displayId, clusterId: id, displayKind });
    }
  });

  const displayId = (id) => {
    const clusterId = String(clusters.get(id));
    if (isExpanded(clusterId)) {
      return id;
    }
    return nodeId(clusterId, collapsed.getNodeAttributes(clusterId));
  };
  expanded.forEachEdge((key, attrs, source, target) => {
    const displaySource = displayId(source), displayTarget = displayId(target);
    if (displaySource === displayTarget) {
      return;
    }
    const edgeKey = `display:${JSON.stringify([displaySource, displayTarget].sort())}`;
    // Display endpoints can merge several source edges, so retain the lightest edge and its provenance.
    if (!mixed.hasEdge(edgeKey)) {
      mixed.addUndirectedEdgeWithKey(edgeKey, displaySource, displayTarget, { ...attrs, via: [source, target] });
    } else if (attrs.weight < mixed.getEdgeAttribute(edgeKey, "weight")) {
      mixed.replaceEdgeAttributes(edgeKey, { ...attrs, via: [source, target] });
    }
  });

  const boundaries = collapsed.nodes()
    .filter((id) => collapsed.getNodeAttribute(id, "members").length > 1)
    .map((id) => ({
      ...collapsed.getNodeAttributes(id),
      id,
      clusterId: id,
      expanded: isExpanded(id),
    }));

  return {
    expanded,
    collapsed,
    clusters,
    boundaries,
    rendered: graphologyToD3(mixed),
  };
}
