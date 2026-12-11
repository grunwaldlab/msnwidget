# Genomic Minimum Spanning Network Widget

An interactive browser widget for exploring genomic minimum spanning networks (MSNs) from aligned FASTA, VCF, and pairwise distance/similarity data. It supports metadata, grouping, interactive clustering, and SVG/PNG/PDF export.

> **Not yet published on npm.** To use it now, build the browser distribution from this repository.

## Quick start from source

```sh
git clone https://github.com/grunwaldlab/msnwidget.git
cd msnwidget/msnwidget
npm ci
npm run build:lib
```

Copy `dist-lib/msnwidget.iife.min.js` and `dist-lib/msnwidget.css` to a location served by your page, then include both:

```html
<link rel="stylesheet" href="./vendor/msnwidget.css">
<div id="network" style="width:100%;height:70vh"></div>
<script src="./vendor/msnwidget.iife.min.js"></script>
<script>
  const widget = window.msnwidget.msnWidget("#network", {
    name: "Aligned samples",
    fasta: ">sample_a\nACGT\n>sample_b\nACGA\n>sample_c\nACGA",
    metadata: [
      { id: "sample_a", population: "North" },
      { id: "sample_b", population: "South" },
      { id: "sample_c", population: "North" }
    ]
  });
  widget.ready.catch((error) => console.error("Could not load network:", error));
</script>
```

Give the host a definite height. The generated browser bundle includes JavaScript runtime dependencies, but the stylesheet remains a separate file. `msnwidget/msnwidget/offline-demo.html` is a ready-to-open `file://` demo after building.

## Documentation

The documentation site source is in [`msnwidget/msnwidget/docs/`](msnwidget/msnwidget/docs/). Its intended Pages URL is [grunwaldlab.github.io/msnwidget](https://grunwaldlab.github.io/msnwidget/); the site is not live until these changes reach `main` and the Pages workflow deploys successfully.

The detailed [package README](msnwidget/msnwidget/README.md) covers data formats, scientific conventions, network measures, controls, and the JavaScript API. Companion packages are available in the [R repository](https://github.com/grunwaldlab/msnwidgetR) and the [Python repository](https://github.com/grunwaldlab/msnwidget_py). Their documentation sites are not currently deployed.

## Development and tests

Run commands from `msnwidget/`:

```sh
npm ci
npm run dev
npm test
npx playwright install chromium
npm run test:browser
npm run docs:dev
```

See [msnwidget/msnwidget/README.md](msnwidget/msnwidget/README.md) for the full package and scientific reference.
