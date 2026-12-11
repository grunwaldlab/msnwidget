---
layout: home
title: msnwidget
titleTemplate: Interactive genomic network visualization
hero:
  name: msnwidget
  text: Explore genomic minimum spanning networks
  tagline: A JavaScript widget for aligned FASTA, VCF, and pairwise distance data—with interactive metadata, clustering, and export.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: View on GitHub
      link: https://github.com/grunwaldlab/msnwidget
---

## Explore a published dataset

The live example uses 94 *Phytophthora rubi* isolates and 615 GBS variants from Tabima et al. (2018), with samples colored by state. Its network uses `msnwidget`'s genotype-call distance; it is not a reproduction of the paper's `poppr::bitwise.dist` network. See the [full example and citation](/guide/examples#tabima-et-al-2018-p-rubi-gbs).

<MsnWidgetDemo src="/prubi-demo.html" title="Tabima et al. 2018 Phytophthora rubi GBS network" />

This package is **not yet published on npm**. The live demo above and examples on this site use a self-hosted build of the widget.

## Features

- Load aligned FASTA, VCF, or distance/similarity matrix data.
- Explore minimum spanning networks and median-joining networks.
- Color networks with sample metadata, subset by metadata groups, and inspect samples and clusters.
- Adjust distance cutoffs, zoom and pan the view, and export SVG, PNG, or PDF.
- Embed an independently mounted widget in an existing web page.

## Quick start

Build the browser distribution from a clone of the repository:

```sh
git clone https://github.com/grunwaldlab/msnwidget.git
cd msnwidget/msnwidget
npm ci
npm run build:lib
```

Then serve `dist-lib/msnwidget.iife.min.js` and `dist-lib/msnwidget.css` from your web application. Include both files, provide a host with a definite height, and initialize the widget:

```html
<link rel="stylesheet" href="./vendor/msnwidget.css">
<div id="network" style="width:100%;height:70vh"></div>
<script src="./vendor/msnwidget.iife.min.js"></script>
<script>
  const widget = window.msnwidget.msnWidget("#network", {
    name: "Small alignment",
    fasta: ">sample_a\nACGT\n>sample_b\nACGA\n>sample_c\nTCGA"
  });
  widget.ready.catch(console.error);
</script>
```

## Learn more

- [Getting started](/guide/getting-started)
- [Installation and embedding](/guide/installation)
- [Data formats and metadata](/guide/data-and-metadata)
- [Examples](/guide/examples)
- [Measures and clustering](/guide/measures-and-clustering)
- [Interactions and export](/guide/interactions-and-export)
- [JavaScript API reference](/api/)

Companion packages are available in the [R repository](https://github.com/grunwaldlab/msnwidgetR) and the [Python repository](https://github.com/grunwaldlab/msnwidget_py). Their documentation sites are not currently deployed.
