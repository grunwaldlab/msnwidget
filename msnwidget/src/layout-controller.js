/** Create the force-layout adapter; accessors keep it synchronized with widget state. */
export function createLayoutController({ d3, control, find, layer, zoom, layoutSettingsByDataset, getCurrentSource, getDestroyed, getWidth, getHeight, getRenderedNodes, getRenderedLinks,
  getNormalizedEdgeWeight, getRadius, getNodeSelection, getBoundarySelection, getSelected, isSelected, setLastSelected, closePopup, updateHideButton, updateSelection, setDragging }) {
  
    // Layout receives state accessors and mutators so simulation events cannot retain stale widget state.
  let simulation;
  let refreshSequence = 0;

  const defaultLayoutSettings = () => ({ strength: 180, maxDistance: null });

  /** Retrieve settings by source object identity, creating the per-dataset cache entry. */
  function layoutSettingsFor(source) {
    if (!source) {
      return defaultLayoutSettings();
    }
    // Object identity keeps layout settings attached to the exact source, not a similarly named dataset.
    if (!layoutSettingsByDataset.has(source)) {
      layoutSettingsByDataset.set(source, defaultLayoutSettings());
    }
    return layoutSettingsByDataset.get(source);
  }

  function syncLayoutControls(source = getCurrentSource()) {
    const layout = layoutSettingsFor(source);
    control("repulsion-strength").value = String(layout.strength);
    find('[data-value="repulsion-strength"]').value = String(layout.strength);
    find('[data-value="repulsion-strength"]').textContent = String(layout.strength);

    const rangeInput = control("repulsion-distance");
    const unlimited = layout.maxDistance === null;

    rangeInput.value = unlimited ? rangeInput.max : String(layout.maxDistance);
    rangeInput.setAttribute("aria-valuetext", unlimited ? "Unlimited" : `${layout.maxDistance} layout units`);

    find('[data-value="repulsion-distance"]').value = unlimited ? "Unlimited" : String(layout.maxDistance);
    find('[data-value="repulsion-distance"]').textContent = unlimited ? "Unlimited" : String(layout.maxDistance);
  }

  /** Seed a refresh deterministically enough to avoid unstable visual jumps. */
  function seedRefreshPositions(nodes) {
    if (!nodes.length) {
      return;
    }
    const seed = (Math.imul(++refreshSequence, 0x9e3779b1) ^ nodes.length) >>> 0;
    let state = seed || 1;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };

    nodes.forEach((node) => {
      node.x = getWidth() * (0.2 + random() * 0.6);
      node.y = getHeight() * (0.2 + random() * 0.6);
      node.vx = 0; node.vy = 0;
      node.fx = null; node.fy = null;
    });
  }

  function applyLayoutSettings() {
    if (!getCurrentSource() || getDestroyed()) {
      return;
    }
    const layout = layoutSettingsFor(getCurrentSource());
    const charge = simulation?.force("charge");

    if (!charge) {
      return;
    }
    charge.strength(-layout.strength).distanceMax(layout.maxDistance ?? Infinity);
    simulation.alpha(Math.max(simulation.alpha(), 0.25)).restart();
  }

  /** Build the force simulation, including link, collision, center, and viewport bounds. */
  function createSimulation() {
    const layout = layoutSettingsFor(getCurrentSource());
    const charge = d3.forceManyBody().strength(-layout.strength).distanceMax(layout.maxDistance ?? Infinity);

    simulation = d3
      .forceSimulation(getRenderedNodes())
      .force("link", d3.forceLink(getRenderedLinks()).id((d) => d.id).distance((d) => 40 + getNormalizedEdgeWeight(d) * 120).strength(0.65))
      .force("charge", charge)
      .force("collision", d3.forceCollide((d) => getRadius()(d) + 14))
      .force("center", d3.forceCenter(getWidth() / 2, getHeight() / 2))
      .force("bounds", () => {
        // Insets compensate for the minimum zoom so nodes remain inside the visible canvas.
        const minimumZoom = zoom.scaleExtent()[0];
        const xInset = getWidth() * (1 - 1 / minimumZoom) / 2;
        const yInset = getHeight() * (1 - 1 / minimumZoom) / 2;
        
        getRenderedNodes().forEach((node) => {
          const padding = getRadius()(node) + 14;
          node.x = Math.max(xInset + padding, Math.min(getWidth() - xInset - padding, node.x));
          node.y = Math.max(yInset + padding, Math.min(getHeight() - yInset - padding, node.y));
        });
      });
  }

  /** Wire multi-node dragging while preserving the controller's selection contract. */
  function attachDragBehavior() {
    const drag = d3
      .drag()
      .filter((event) => !event.button && !event.shiftKey && !control("lasso").checked)
      .container(layer.node())
      .on("start", function (event, node) {
        setDragging(true);
        closePopup();
        this._node = node;
        this._moved = false;
        this._moving = [];
        this._start = [event.x, event.y];
        this._last = [event.x, event.y];
        if (!event.active) simulation.alphaTarget(0.2).restart();
        updateHideButton();
      })
      .on("drag", function (event) {
        if (!this._moved) {
          const dx = event.x - this._start[0], dy = event.y - this._start[1];
          if (!dx && !dy) return;
          const node = this._node;
          const ids = node.members ?? [node.id];
          const selected = getSelected();
          if (!ids.some((id) => selected.has(id))) {
            selected.clear();
            ids.forEach((id) => selected.add(id));
          }
          setLastSelected(node);
          this._moving = getRenderedNodes().filter((d) => isSelected(d));
          this._moving.forEach((d) => { d.fx = d.x; d.fy = d.y; });
          this._moved = true;
          this._last = [...this._start];
          updateSelection();
        }
        const dx = event.x - this._last[0], dy = event.y - this._last[1];
        if (!dx && !dy) return;
        this._moving.forEach((d) => { d.fx += dx; d.fy += dy; });
        this._last = [event.x, event.y];
      })
      .on("end", function (event) {
        setDragging(false);
        if (this._moved) this._moving.forEach((d) => { d.fx = null; d.fy = null; });
        if (!event.active) simulation.alphaTarget(0);
        updateHideButton();
      });
    getNodeSelection()?.call(drag);
    getBoundarySelection()?.call(drag);
  }

  return {
    get simulation() { return simulation; },
    layoutSettingsFor,
    syncLayoutControls,
    seedRefreshPositions,
    applyLayoutSettings,
    createSimulation,
    attachDragBehavior,
    stop: () => simulation?.stop(),
    updateCenter: () => simulation?.force("center", d3.forceCenter(getWidth() / 2, getHeight() / 2)),
  };
}
