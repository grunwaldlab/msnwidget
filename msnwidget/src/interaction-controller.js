import { summarizeMetadata } from "./metadata-summary.js";

/** Owns selection, popup, and pointer/keyboard interaction for a widget. */
export function createInteractionController(context) {
  // The controller depends on accessors rather than owning widget state, preserving the host context contract.
  const {
    d3, find, control, svg, lassoPath,
    getStats, getColorField, getRenderedNodes, getBoundaries,
    getClusters, getView, getWidth, getHeight, getZoom, getNodeSelection,
    getBoundarySelection, getSelected, getLastSelected, setLastSelected,
    getDragging, setDragging, getMembers, getClusterExpansion, isClusterExpanded,
    snapshotRenderedNodes, render,
  } = context;

  /** Hide the selection popup and restore selection-action visibility. */
  function closePopup() {
    find(".msnw-popup").hidden = true;
    updateHideButton();
  }

  /** Render a node/cluster descriptor and its metadata summary into the popup. */
  function showPopup(node, cluster = false) {
    find(".msnw-selection-actions").hidden = true;
    const content = find(".msnw-popup-content");
    content.replaceChildren();
    const title = document.createElement("h3");
    const labelId = !cluster && node.members?.length === 1 ? node.members[0] : node.id;
    title.textContent = `${cluster ? "Cluster" : "Sample"} ${labelId}`;
    content.append(title);
    const details = document.createElement("p");
    details.textContent = `${node.frequency ?? node.sampleIds.length} samples / ${((node.missingRate ?? 0) * 100).toFixed(1)}% missing sites`;
    content.append(details);
    if (Number.isFinite(getStats()?.variantSites)) {
      const variants = document.createElement("p");
      variants.textContent = `Variant sites: ${getStats().variantSites}`;
      content.append(variants);
    }
    const ids = document.createElement("p");
    ids.className = "msnw-ids";
    ids.textContent = node.sampleIds.join(", ");
    content.append(ids);
    const heading = document.createElement("h4");
    heading.textContent = getColorField() ? `Composition: ${control("color").value}` : "Metadata summary";
    content.append(heading);
    const table = document.createElement("table");
    for (const [field, summary] of Object.entries(summarizeMetadata(node.records ?? []))) {
      const row = table.insertRow();
      row.insertCell().textContent = field;
      row.insertCell().textContent = summary.type === "numeric"
        ? `Mean ${summary.mean.toFixed(3)} / variance ${summary.variance.toFixed(3)} (n=${summary.count})`
        : summary.type === "date"
          ? `From ${summary.min} to ${summary.max} (n=${summary.count})`
          : Object.entries(summary.proportions).map(([value, proportion]) => `${value}: ${(proportion * 100).toFixed(1)}%`).join(", ") || "No values";
    }
    content.append(table);
    if (!cluster) {
      const recordsHeading = document.createElement("h4");
      recordsHeading.textContent = "Sample records";
      content.append(recordsHeading);
      for (const record of node.records ?? []) {
        const line = document.createElement("p");
        line.textContent = Object.entries(record).map(([key, value]) => `${key}: ${value}`).join(" / ");
        content.append(line);
      }
    }
    find(".msnw-popup").hidden = false;
  }

  /** Toggle all member sample IDs as one selection unit. */
  function select(node, ids) {
    closePopup();
    const selected = getSelected();
    const remove = ids.every((id) => selected.has(id));
    ids.forEach((id) => remove ? selected.delete(id) : selected.add(id));
    setLastSelected(node);
    updateSelection();
  }

  function isSelected(node) {
    const selected = getSelected();
    return getMembers(node).some((id) => selected.has(id));
  }

  function isBoundarySelected(node) {
    const selected = getSelected();
    return node.members.every((id) => selected.has(id));
  }

  /** Return only cluster IDs represented by more than one selected sample. */
  function selectedClusterIds() {
    const clusters = getClusters();
    const ids = new Set();
    getSelected().forEach((id) => {
      const clusterId = clusters.get(id);
      if (clusterId !== undefined) ids.add(String(clusterId));
    });
    return [...ids].filter((id) => [...clusters.values()].filter((clusterId) => String(clusterId) === id).length > 1);
  }

  function updateHideButton() {
    const actions = find(".msnw-selection-actions");
    const expand = find(".msnw-expand");
    const lastSelected = getLastSelected();
    actions.hidden = getDragging() || !getSelected().size || !lastSelected || !find(".msnw-popup").hidden;
    if (actions.hidden) return;
    const ids = selectedClusterIds();
    const expandTarget = ids.length ? ids.some((id) => !isClusterExpanded(id)) : true;
    expand.disabled = !ids.length;
    expand.setAttribute("aria-label", `${expandTarget ? "Expand" : "Contract"} selected clusters`);
    expand.title = `${expandTarget ? "Expand" : "Contract"} selected clusters`;
    expand.querySelector(".msnw-sr-only").textContent = `${expandTarget ? "Expand" : "Contract"} selected clusters`;
    const point = getZoom().apply([lastSelected.x ?? getWidth() / 2, lastSelected.y ?? getHeight() / 2]);
    actions.style.left = `${Math.max(8, Math.min(getWidth() - 180, point[0] + 15))}px`;
    actions.style.top = `${Math.max(8, Math.min(getHeight() - 40, point[1] - 30))}px`;
  }

  function updateSelection() {
    getNodeSelection()?.select("circle").attr("stroke", (d) => isSelected(d) ? "#172e35" : "#fff").attr("stroke-width", (d) => isSelected(d) ? 3 : 1.5);
    getBoundarySelection()?.attr("stroke", (d) => isBoundarySelected(d) ? "#172e35" : "#287b78").attr("stroke-width", (d) => isBoundarySelected(d) ? 2.5 : 1);
    updateHideButton();
  }

  function wireNodeEvents(selection, { idsOf, clusterOf }) {
    return selection
      .on("click", (event, d) => { event.stopPropagation(); select(d, idsOf(d)); })
      .on("dblclick", (event, d) => { event.stopPropagation(); showPopup(d, clusterOf(d)); })
      .on("keydown", (event, d) => {
        if (event.key === " " || event.key === "Spacebar") {
          event.preventDefault(); event.stopPropagation(); select(d, idsOf(d));
        } else if (event.key === "Enter") {
          event.preventDefault(); event.stopPropagation(); showPopup(d, clusterOf(d));
        }
      });
  }

  function hideSelection(hidden) {
    getSelected().forEach((id) => hidden.add(id));
    getSelected().clear();
    setLastSelected(null);
    render();
  }

  /** Install shift/control lasso selection in the SVG's zoom coordinate space. */
  function installLasso() {
    let lassoPoints = [];
    svg.call(d3.drag()
      .filter((event) => !event.button && (event.shiftKey || control("lasso").checked))
      .on("start", (event) => {
        closePopup(); setDragging(true); updateHideButton(); lassoPoints = [[event.x, event.y]];
      })
      .on("drag", (event) => {
        lassoPoints.push([event.x, event.y]);
        lassoPath.attr("d", `${d3.line()(lassoPoints)}Z`);
      })
      .on("end", () => {
        const transform = getZoom();
        if (lassoPoints.length > 2) {
          getRenderedNodes().forEach((node) => {
            if (d3.polygonContains(lassoPoints, transform.apply([node.x, node.y]))) {
              getMembers(node).forEach((id) => getSelected().add(id));
              setLastSelected(node);
            }
          });
          if (getView() === "full") getBoundaries().forEach((node) => {
            if (d3.polygonContains(lassoPoints, transform.apply([node.x, node.y]))) {
              node.members.forEach((id) => getSelected().add(id));
              setLastSelected(node);
            }
          });
        }
        setDragging(false); lassoPath.attr("d", null); updateSelection();
      }));
    svg.on("click.clear", (event) => {
      if (event.target === svg.node() && !event.defaultPrevented) {
        getSelected().clear(); setLastSelected(null); closePopup(); updateSelection();
      }
    });
  }

  return {
    closePopup, showPopup, select, isSelected, isBoundarySelected, selectedClusterIds,
    updateSelection, updateHideButton, wireNodeEvents, hideSelection, installLasso,
    setClusterExpansion: (ids, expanded) => {
      const transitionFrom = snapshotRenderedNodes();
      ids.forEach((id) => getClusterExpansion().set(String(id), expanded));
      getSelected().clear(); setLastSelected(null); render({ transitionFrom });
    },
  };
}
