export function download(blob, extension) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `minimum-spanning-network.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function appendTextLegendItems(ctx, copy, addText) {
  let x = 20, y = ctx.height + 66;
  for (const item of ctx.find(".msnw-legends").children) {
    if (item.tagName.toLowerCase() === "svg") {
      continue;
    }
    const text = item.textContent;
    const itemWidth = text.length * 7 + 30;
    if (x + itemWidth > ctx.width - 20) {
      x = 20;
      y += 20;
    }
    const swatch = item.querySelector("i");
    if (swatch) {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", x + 4);
      circle.setAttribute("cy", y - 4);
      circle.setAttribute("r", 4);
      circle.setAttribute("fill", swatch.style.background);
      copy.append(circle);
    }
    addText(text, x + 14, y);
    x += itemWidth;
  }
  return y;
}

function appendSvgLegends(ctx, copy, startY) {
  let x = 20, y = startY;
  for (const item of ctx.find(".msnw-legends").querySelectorAll("svg")) {
    const itemWidth = Number(item.getAttribute("width"));
    if (x + itemWidth > ctx.width - 20) {
      x = 20;
      y += 90;
    }
    const legend = item.cloneNode(true);
    legend.setAttribute("x", x);
    legend.setAttribute("y", y);
    copy.append(legend);
    x += itemWidth + 10;
  }
  return y;
}

export function snapshot(ctx) {
  const copy = ctx.svg.node().cloneNode(true);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("viewBox", `0 0 ${ctx.width} ${ctx.height + 100}`);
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
  const textY = appendTextLegendItems(ctx, copy, addText);
  const y = appendSvgLegends(ctx, copy, textY + 20);
  const totalHeight = Math.max(ctx.height + 100, y + 100);
  const outputWidth = Number(ctx.control("export-width").value), outputHeight = Number(ctx.control("export-height").value);
  if (outputWidth < 200 || outputWidth > 4096 || outputHeight < 200 || outputHeight > 4096) {
    throw new Error("Export dimensions must be between 200 and 4096 pixels.");
  }
  copy.setAttribute("width", outputWidth);
  copy.setAttribute("height", outputHeight);
  copy.setAttribute("preserveAspectRatio", "xMidYMid meet");
  copy.setAttribute("viewBox", `0 0 ${ctx.width} ${totalHeight}`);
  return copy;
}

export async function exportPdf(ctx, copy) {
  const [{ jsPDF }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const outputWidth = Number(copy.getAttribute("width")), outputHeight = Number(copy.getAttribute("height"));
  const pdf = new jsPDF({ orientation: outputWidth > outputHeight ? "landscape" : "portrait", unit: "pt", format: [outputWidth, outputHeight] });
  await pdf.svg(copy, { x: 0, y: 0, width: outputWidth, height: outputHeight });
  pdf.save("minimum-spanning-network.pdf");
}

export async function exportPng(ctx, blob, copy) {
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

export async function exportPlot(format, ctx) {
  if (!ctx.graph) {
    throw new Error("No network to export.");
  }
  const copy = snapshot(ctx);
  if (format === "svg") {
    download(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml;charset=utf-8" }), "svg");
    return;
  }
  if (format === "pdf") {
    await exportPdf(ctx, copy);
    return;
  }
  if (format !== "png") {
    throw new Error("Export format must be svg, png, or pdf.");
  }
  await exportPng(ctx, new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml;charset=utf-8" }), copy);
}
