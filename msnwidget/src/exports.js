/** Trigger a browser download and release the temporary object URL. */
export function download(blob, extension) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `minimum-spanning-network.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Freeze the DOM/layout contract shared by SVG, PNG, and PDF export paths. */
export function createExportModel({ svg, legends, plotWidth, plotHeight, hasGraph, outputWidth, outputHeight }) {
  const model = { svg, legends, plotWidth, plotHeight, hasGraph, outputWidth, outputHeight };
  return Object.freeze(model);
}

/** Enforce the browser export size bounds before serializing a snapshot. */
function validateOutputDimensions({ outputWidth, outputHeight }) {
  if (outputWidth < 200 || outputWidth > 4096 || outputHeight < 200 || outputHeight > 4096) {
    throw new Error("Export dimensions must be between 200 and 4096 pixels.");
  }
}

/** Recreate HTML legend overlays inside the SVG coordinate system. */
function appendOverlayLegends(model, copy) {
  const box = model.legends;
  const boxRect = box.getBoundingClientRect();
  const svgRect = model.svg.getBoundingClientRect();
  const sx = model.plotWidth / svgRect.width;
  const sy = model.plotHeight / svgRect.height;
  // Convert DOM pixels into the SVG viewBox so HTML legends align in exported geometry.
  const x = (boxRect.left - svgRect.left) * sx;
  const y = (boxRect.top - svgRect.top) * sy;
  const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
  group.setAttribute("transform", `translate(${x} ${y})`);

  const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  background.setAttribute("width", boxRect.width * sx);
  background.setAttribute("height", boxRect.height * sy);
  background.setAttribute("rx", 5);
  background.setAttribute("fill", "#fffffff2");
  background.setAttribute("stroke", "#ddd");
  group.append(background);

  for (const item of box.children) {
    const rect = item.getBoundingClientRect();
    const itemX = (rect.left - boxRect.left) * sx;
    const itemY = (rect.top - boxRect.top) * sy;

    if (item.tagName.toLowerCase() === "svg") {
      const clone = item.cloneNode(true);
      clone.setAttribute("x", itemX);
      clone.setAttribute("y", itemY);
      clone.setAttribute("width", rect.width * sx);
      clone.setAttribute("height", rect.height * sy);
      group.append(clone);
      continue;
    }

    const swatch = item.querySelector("i");
    if (swatch) {
      const swatchRect = swatch.getBoundingClientRect();
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", (swatchRect.left + swatchRect.width / 2 - boxRect.left) * sx);
      circle.setAttribute("cy", (swatchRect.top + swatchRect.height / 2 - boxRect.top) * sy);
      circle.setAttribute("r", Math.min(swatchRect.width * sx, swatchRect.height * sy) / 2);
      circle.setAttribute("fill", getComputedStyle(swatch).backgroundColor);
      group.append(circle);
    }

    const textNode = [...item.childNodes].find(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
    );
    if (textNode) {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      const textRect = range.getBoundingClientRect();
      const style = getComputedStyle(item);
      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.setAttribute("x", (textRect.left - boxRect.left) * sx);
      text.setAttribute("y", (textRect.top + textRect.height * 0.8 - boxRect.top) * sy);
      text.setAttribute("font-size", parseFloat(style.fontSize) * sy);
      text.setAttribute("font-family", style.fontFamily);
      text.setAttribute("fill", style.color);
      text.textContent = textNode.textContent.trim();
      group.append(text);
    }
  }

  copy.append(group);
}

/** Clone the live plot, add background/legend content, and set export dimensions. */
export function snapshot(model) {
  const copy = model.svg.cloneNode(true);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("viewBox", `0 0 ${model.plotWidth} ${model.plotHeight + 100}`);
  copy.querySelectorAll("[tabindex]").forEach((el) => el.removeAttribute("tabindex"));
  const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  background.setAttribute("width", "100%");
  background.setAttribute("height", "100%");
  background.setAttribute("fill", "#fff");
  copy.prepend(background);
  const addText = (text, x, y) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", "text");
    element.setAttribute("x", x);
    element.setAttribute("y", y);
    element.setAttribute("font-family", "sans-serif");
    element.setAttribute("font-size", "12");
    element.setAttribute("fill", "#334b51");
    element.textContent = text;
    copy.append(element);
  };
  appendOverlayLegends(model, copy);
  validateOutputDimensions(model);
  const y = model.plotHeight + 100;
  const totalHeight = Math.max(model.plotHeight + 100, y + 100);
  copy.setAttribute("width", model.outputWidth);
  copy.setAttribute("height", model.outputHeight);
  copy.setAttribute("preserveAspectRatio", "xMidYMid meet");
  copy.setAttribute("viewBox", `0 0 ${model.plotWidth} ${totalHeight}`);
  return copy;
}

/** Convert an SVG snapshot to PDF using the dynamically loaded PDF adapters. */
export async function exportPdf(copy) {
  const [{ jsPDF }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const outputWidth = Number(copy.getAttribute("width")), outputHeight = Number(copy.getAttribute("height"));
  const pdf = new jsPDF({ orientation: outputWidth > outputHeight ? "landscape" : "portrait", unit: "pt", format: [outputWidth, outputHeight] });
  await pdf.svg(copy, { x: 0, y: 0, width: outputWidth, height: outputHeight });
  pdf.save("minimum-spanning-network.pdf");
}

/** Rasterize an SVG blob at 2x resolution and download the resulting PNG. */
export async function exportPng(blob, copy) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Number(copy.getAttribute("width")) * 2;
    canvas.height = Number(copy.getAttribute("height")) * 2;
    const context = canvas.getContext("2d");
    context.scale(2, 2);
    context.drawImage(image, 0, 0);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) {
      throw new Error("PNG encoding failed.");
    }
    download(png, "png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Dispatch export by format while rejecting empty plots and unsupported formats. */
export async function exportPlot(format, model) {
  if (!model.hasGraph) {
    throw new Error("No network to export.");
  }
  const copy = snapshot(model);
  if (format === "svg") {
    download(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml;charset=utf-8" }), "svg");
    return;
  }
  if (format === "pdf") {
    await exportPdf(copy);
    return;
  }
  if (format !== "png") {
    throw new Error("Export format must be svg, png, or pdf.");
  }
  await exportPng(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml;charset=utf-8" }), copy);
}
