import * as d3 from "d3";

const MISSING_COLOR = "#808080";
const SIZE_LEGEND_DIMENSIONS = { width: 190, height: 86 };

const isMissing = (value) => value === undefined || value === null || value === "";

/** Create an accessible SVG legend with optional sizing attributes. */
const makeLegendSvg = (width, height, aria, attrs = {}) => {
  const legend = d3.create("svg").attr("width", width).attr("height", height).attr("role", "img").attr("aria-label", aria);
  Object.entries(attrs).forEach(([key, value]) => legend.attr(key, value));
  return legend;
};

/** Add the shared small title treatment to an SVG legend group. */
const appendLegendTitle = (selection, text, transform) => {
  const title = selection.append("text").attr("y", 12).attr("font-size", 11).attr("font-family", "sans-serif").attr("font-weight", "bold").attr("fill", "#6b8085");
  if (transform) {
    title.attr("transform", transform);
  }
  return title.text(text);
};

/** Render metadata, node-size, and edge-measure legends from live controller accessors. */
export function createLegendRenderer({ element, collapseControl, getZoomScale, getColorScale, getColorField, getLegendTitle, getMetadata, getMaxColors, getPaletteInterpolator, getRadius, getActiveMeasure, getEdgeDisplay, getEdgeDomain, getEdgeColor, usesMutationLabels, formatMeasureValue }) {
  let sizeLegendNode = null;

  function scaleSizeLegend(scale) {
    if (!sizeLegendNode) {
      return;
    }
    // Grow only the node-size SVG. Other legends retain a stable visual size.
    element.style.transform = "";
    const circles = [...sizeLegendNode.querySelectorAll("circle")], labels = [...sizeLegendNode.querySelectorAll("[data-frequency]")], radii = circles.map((circle) => Number(circle.dataset.baseRadius) * scale);
    const preferredGap = 16, horizontalMargin = Math.max(3, Math.min(18, 8 + (1 - scale) * 10)), titleBottom = 16, circleTitleGap = 8, bottomMargin = 8, maximumRadius = Math.max(...radii);
    const radiusTotal = radii.reduce((sum, radius) => sum + radius, 0);
    const minimumWidth = 2 * horizontalMargin + 2 * radiusTotal + preferredGap * (radii.length - 1), width = Math.max(SIZE_LEGEND_DIMENSIONS.width, minimumWidth);
    const horizontalOverflow = Math.max(0, minimumWidth - SIZE_LEGEND_DIMENSIONS.width);
    // One circle has no inter-item gap; overflow increases vertical spacing instead of clipping labels.
    const horizontalGap = radii.length > 1 ? Math.max(preferredGap, (width - 2 * horizontalMargin - 2 * radiusTotal) / (radii.length - 1)) : 0, verticalGap = 18 + horizontalOverflow * 0.15;

    let x = horizontalMargin;
    const centers = radii.map((radius) => {
      const center = x + radius;
      x += radius * 2 + horizontalGap;
      return center;
    });
    const circleY = titleBottom + circleTitleGap + maximumRadius, labelY = circleY + maximumRadius + verticalGap, height = labelY + bottomMargin;
    sizeLegendNode.setAttribute("width", width);
    sizeLegendNode.setAttribute("height", height);
    sizeLegendNode.setAttribute("viewBox", `0 0 ${width} ${height}`);

    circles.forEach((circle, index) => {
      circle.setAttribute("r", radii[index]);
      circle.setAttribute("cx", centers[index]);
      circle.setAttribute("cy", circleY);
      labels[index]?.setAttribute("x", centers[index]);
      labels[index]?.setAttribute("y", labelY);
    });
  }

  function update() {
    element.replaceChildren();
    element.append(collapseControl);
    const colorScale = getColorScale();
    const colorField = getColorField();
    const legendTitle = getLegendTitle();
    const metadata = getMetadata();
    const add = (text, color) => {
      const item = document.createElement("span");
      if (color) {
        const swatch = document.createElement("i");
        swatch.style.background = color;
        item.append(swatch);
      }
      item.append(document.createTextNode(text));
      element.append(item);
      return item;
    };
    if (colorScale?.type === "categorical") {
      const item = add(legendTitle || colorField);
      item.style.fontWeight = "bold";
      item.style.fontSize = "11px";
      colorScale.categories.slice(0, getMaxColors()).forEach((category) => add(category, colorScale.get(category)));
      if (colorScale.categories.length > getMaxColors()) {
        add("Other", colorScale.get(colorScale.categories[getMaxColors()]));
      }
      if (metadata.some((row) => isMissing(row[colorField]))) {
        add("Missing", MISSING_COLOR);
      }
    } else if (colorScale?.type === "continuous") {
      const legend = makeLegendSvg(200, 52, `${legendTitle || colorField} continuous color scale`);
      const id = `msnw-gradient-${Math.random().toString(36).slice(2)}`;
      const gradient = legend.append("defs").append("linearGradient").attr("id", id).attr("x1", "0%").attr("x2", "100%");
      const paletteInterpolator = getPaletteInterpolator();
      d3.range(0, 1.001, 0.1).forEach((t) => gradient.append("stop").attr("offset", `${t * 100}%`).attr("stop-color", paletteInterpolator(t)));
      legend.append("text").attr("x", 0).attr("y", 11).attr("font-size", 11).attr("font-weight", "bold").attr("fill", "#6b8085").text(legendTitle || colorField);
      legend.append("rect").attr("x", 0).attr("y", 17).attr("width", 190).attr("height", 12).attr("fill", `url(#${id})`);
      const formatLimit = (value) => colorScale.valueType === "date" ? new Date(value).toISOString().slice(0, 10) : value;
      legend.append("text").attr("x", 0).attr("y", 43).attr("font-size", 10).text(formatLimit(colorScale.min));
      legend.append("text").attr("x", 190).attr("y", 43).attr("font-size", 10).attr("text-anchor", "end").text(formatLimit(colorScale.max));
      element.append(legend.node());
      if (metadata.some((row) => isMissing(row[colorField]))) {
        add("Missing", MISSING_COLOR);
      }
    } else {
      add("Samples", "#287b78");
    }

    const sizeLegend = makeLegendSvg(SIZE_LEGEND_DIMENSIONS.width, SIZE_LEGEND_DIMENSIONS.height, "Node size: 1, 5, and 20 samples", { viewBox: `0 0 ${SIZE_LEGEND_DIMENSIONS.width} ${SIZE_LEGEND_DIMENSIONS.height}` });
    appendLegendTitle(sizeLegend, "samples per node");
    const frequencies = [1, 5, 20];
    const gap = 20;
    let currentX = 25;
    frequencies.forEach((frequency, i) => {
      const r = getRadius({ frequency });
      if (i > 0) {
        const prevR = getRadius({ frequency: frequencies[i - 1] });
        currentX += prevR + r + gap;
      }
      sizeLegend.append("circle").attr("cx", currentX).attr("cy", 43).attr("r", r).attr("data-base-radius", r).attr("fill", "#dcece7").attr("stroke", "#287b78");
      sizeLegend.append("text").attr("data-frequency", frequency).attr("x", currentX).attr("y", 85).attr("text-anchor", "middle").attr("font-size", 10).attr("font-family", "sans-serif").attr("fill", "#6b8085").text(frequency);
    });

    const activeMeasure = getActiveMeasure();
    const edgeDisplay = getEdgeDisplay();
    const legendTitleText = activeMeasure.title || (activeMeasure.type === "similarity" ? "Similarity" : "Distance");
    const legendUnit = activeMeasure.unit ? ` (${activeMeasure.unit})` : "";
    const legendDescription = `${edgeDisplay === "similarity" ? "Edge similarity" : "Edge dissimilarity"}: ${legendTitleText}${legendUnit}`;
    const edgeLegendAria = usesMutationLabels() ? "Mutation differences shown as hash marks" : legendDescription;
    const similarityLegend = makeLegendSvg(240, 80, edgeLegendAria);
    appendLegendTitle(similarityLegend, `${legendTitleText}${legendUnit}`);
    const [minimumEdge, maximumEdge] = getEdgeDomain();
    const edgeLegendDrawing = similarityLegend.append("g").node();

    if (usesMutationLabels()) {
      [{ x: 18, count: 1 }, { x: 78, count: 5 }, { x: 138, count: 10 }].forEach(({ x, count }) => {
        const group = d3.select(edgeLegendDrawing).append("g").attr("transform", `translate(${x},43)`);
        group.append("line").attr("x1", -18).attr("x2", 18).attr("stroke", "#51646a").attr("stroke-width", 1.5);
        for (let i = 0; i < count; i++) {
          const offset = (i - (count - 1) / 2) * 4;
          group.append("line").attr("x1", offset).attr("x2", offset).attr("y1", -4).attr("y2", 4).attr("stroke", "#51646a").attr("stroke-width", 1.2).attr("stroke-linecap", "round");
        }
        group.append("text").attr("x", 0).attr("y", 27).attr("text-anchor", "middle").attr("font-size", 10).attr("fill", "#6b8085").text(count === 10 ? "10+" : count);
      });
    } else {
      const edgeColor = (position) => getEdgeColor(edgeDisplay === "similarity" ? 1 - position : position);
      [0, 0.25, 0.5, 0.75, 1].forEach((position, i) => {
        const dissimilarity = edgeDisplay === "similarity" ? position : 1 - position;
        d3.select(edgeLegendDrawing).append("line").attr("x1", i * 32).attr("x2", i * 32 + 28).attr("y1", 43).attr("y2", 43).attr("stroke", edgeColor(position)).attr("stroke-width", 1 + dissimilarity * 3);
      });
       // Legend endpoints are converted to the selected display scale, unlike stored edge weights.
       const lowValue = edgeDisplay === "similarity" ? 1 - maximumEdge : minimumEdge;
      const highValue = edgeDisplay === "similarity" ? 1 - minimumEdge : maximumEdge;
      d3.select(edgeLegendDrawing).append("text").attr("x", 0).attr("y", 70).attr("font-size", 10).attr("font-family", "sans-serif").attr("fill", "#6b8085").text(formatMeasureValue(lowValue));
      d3.select(edgeLegendDrawing).append("text").attr("x", 132).attr("y", 70).attr("font-size", 10).attr("font-family", "sans-serif").attr("fill", "#6b8085").text(formatMeasureValue(highValue));
    }
    sizeLegendNode = sizeLegend.node();
    element.append(sizeLegendNode, similarityLegend.node());
    scaleSizeLegend(getZoomScale());
  }

  return { update, scaleSizeLegend };
}
