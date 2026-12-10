# JavaScript API

This reference describes the current JavaScript entry points. The npm package is not published yet; see [installation and embedding](/guide/installation) for using the local browser build.

## `msnWidget(container, datasets?, options?)`

Creates and mounts an independent widget instance.

```js
const widget = window.msnwidget.msnWidget(container, datasets, options);
await widget.ready;
```

- `container`: CSS selector or DOM element.
- `datasets`: one dataset descriptor, an array of descriptors (independently selectable), or omitted/empty for an uploadable empty widget.
- `options`: optional initialization settings.

Common dataset descriptor properties:

- `name`: dataset label.
- `fasta`: aligned FASTA text.
- `vcf`: VCF text.
- `distanceMatrix`: matrix object or JSON text.
- `metadata`: metadata rows, delimited text, or named metadata tables.
- `datasets`: multiple source descriptors combined as one block-diagonal network (not the same as passing an array of selectable datasets).

The first dataset begins loading on construction. `ready` resolves when its initial load completes and rejects on load failure. A failed load is also reported to the console; attach a rejection handler. The widget is mounted before loading finishes. A newer pending load supersedes an earlier one, which rejects with `AbortError`; destroying the widget cancels pending work.

### Initialization options

These options are consumed by the current widget implementation:

| Option | Meaning |
| --- | --- |
| `metric` | Sequence-computation implementation: `"bitwise"` (default) or `"proportion"`. Not the scientific measure selection. |
| `measure` | Optional initial named sequence measure, e.g. `{ mode: "count", title: "Different bases", unit: "bases" }`. |
| `includeTies` | Include tied edges in network construction; defaults to false. |
| `algorithm` | Network algorithm; defaults to `"prim"`. |
| `medianEpsilon` | Initial median-joining epsilon. |
| `distanceCutoff` | Initial algorithmic distance cutoff. |
| `threshold` | Legacy similarity threshold, only valid for supported bounded measures. |
| `colorBy` | Initial metadata color field when that field is available. |
| `color_by_list` | Optional allowed metadata fields, used by the R wrapper integration. |

Unknown/unsupported settings should not be assumed to change behavior. For scientific semantics, see [measures and clustering](/guide/measures-and-clustering).

## Widget instance

| Member | Description |
| --- | --- |
| `ready` | Promise for the initial dataset load. |
| `load(source, settings?)` | Asynchronously replace the active dataset; returns a promise. |
| `setMetadata(rows, options?)` | Set metadata; can be awaited. Options include `replaceTable` and `idColumn`. |
| `setDistanceCutoff(value)` | Set algorithmic distance cutoff. |
| `setThreshold(similarity)` | Legacy bounded-similarity threshold; may throw for unsupported measures. |
| `setNetworkMode(value)` / `setMode(value)` | Select network mode (currently `"mlg"` or `"haplotype"`). |
| `setMedianEpsilon(value)` | Change median-joining epsilon. |
| `setView(value)` | Set collapsed or expanded network view. |
| `setGroup(field, value)` | Rebuild the active network for a metadata group; use empty field/all samples to clear grouping. |
| `fit()` | Fit the visualization to its host. |
| `exportPlot(format)` | Export the current plot; supported formats are `"svg"`, `"png"`, and `"pdf"`. |
| `getGraph()` | Return an independent copy of the active Graphology graph, or `null` if none is loaded. |
| `getState()` | Return a snapshot of cutoff/mode/view/group/selection and dataset statistics. |
| `destroy()` | Stop the simulation, disconnect resize handling, and remove this instance from the DOM. |

Await `ready` or `load()` before using methods that depend on the loaded graph. A typical lifecycle:

```js
const widget = window.msnwidget.msnWidget("#network", dataset);
try {
  await widget.ready;
  const graph = widget.getGraph();
  console.log(graph.order, widget.getState());
  await widget.exportPlot("svg");
} catch (error) {
  console.error("Dataset load failed:", error);
} finally {
  widget.destroy();
}
```

The Advanced toolbar panel exposes per-dataset **Repulsion strength** (`0–500`, default `180`) and **Repulsion range** (default Unlimited). The range slider's rightmost stop is Unlimited; other stops select `100–1000` layout units. These affect visual force layout only and do not change network construction or scientific edge weights. A finite maximum range is measured in layout units, not genetic distance or guaranteed on-screen pixels. Settings are retained per dataset for the lifetime of the widget instance. **Refresh layout** creates a new arrangement of the current view without rebuilding the network or changing its data-derived settings.

## Named parser exports

The package entry point also exports these parser utilities:

- `parseFasta(text)`
- `parseVcf(text)`
- `parseDistanceMatrix(input)`
- `parseMetadata(text, options?)`
- `parseDataset(input, format, options?)`
- `decompressCompressed(input, format)`
- `inferFormat(name, text)`
- `findMetadataIdColumns(text, sampleIds?)`

Their result shapes follow the parser data types used by the widget. They are useful when an application wants to inspect/prepare input before passing a descriptor to the widget. Additional low-level exports exist through the `msnwidget/core` subpath, but are currently implementation-oriented; use the documented parser exports and widget factory as the supported integration surface unless a specific core function is separately documented.
