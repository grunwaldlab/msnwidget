# Getting started

`msnwidget` embeds an interactive minimum spanning network (MSN) explorer in a browser page. This walkthrough uses a small aligned FASTA dataset and metadata.

## 1. Build the browser files

The JavaScript package is not yet published on npm. Clone the repository and build its self-contained browser bundle:

```sh
git clone https://github.com/grunwaldlab/msnwidget.git
cd msnwidget/msnwidget
npm ci
npm run build:lib
```

Copy `dist-lib/msnwidget.iife.min.js` and `dist-lib/msnwidget.css` into a directory served with your application.

## 2. Add a host and load the widget

The host needs a definite height. Load the stylesheet and IIFE bundle, then call the `window.msnwidget.msnWidget` factory:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="./widget/msnwidget.css">
    <style>
      html, body { margin: 0; }
      #network { width: 100%; height: 80vh; }
    </style>
  </head>
  <body>
    <div id="network"></div>
    <script src="./widget/msnwidget.iife.min.js"></script>
    <script>
      const widget = window.msnwidget.msnWidget("#network", {
        name: "Example isolates",
        fasta: ">sample_a\nACGTACGT\n>sample_b\nACGTTCGT\n>sample_c\nTCGTTCGT\n>sample_d\nTCGTACGT",
        metadata: [
          { id: "sample_a", population: "North", year: 2023 },
          { id: "sample_b", population: "North", year: 2024 },
          { id: "sample_c", population: "South", year: 2023 },
          { id: "sample_d", population: "South", year: 2025 }
        ]
      }, { colorBy: "population" });

      widget.ready
        .then(() => console.log(widget.getState()))
        .catch((error) => console.error("Could not load network:", error));
    </script>
  </body>
</html>
```

<InteractiveExample title="Getting started: FASTA and metadata" />

This preview runs the same HTML shown above using the documentation site's local widget bundle. The widget draws the network after its `ready` promise resolves; await it before reading the graph or state.

## 3. Add data and metadata

The `datasets` argument can be one dataset descriptor, an array of selectable descriptors, or omitted to create an empty widget that accepts uploads. A descriptor may contain FASTA text, VCF text, a `distanceMatrix`, or parsed data. See [data and metadata](/guide/data-and-metadata) for accepted formats and combination semantics.

The `widget.load(dataset)` method replaces the active dataset asynchronously. The returned promise rejects if parsing fails; a failed load leaves the last valid graph displayed. See the [API reference](/api/) for lifecycle and control methods.

## Next steps

- [Installation and embedding](./installation)
- [Data and metadata](./data-and-metadata)
- [Examples](./examples)
- [Network measures and clustering](./measures-and-clustering)
