# Genomic Minimum Spanning Network Widget

A browser-based implementation of the genomic MSN workflow, using Graphology for graph handling, D3 for visualization, `@gmod/vcf` for VCF parsing, and `fflate` for gzip/ZIP VCF input.

## Run and Verify

Run commands from this directory (`msnwidget/`):

```sh
npm install
npm run dev
npm test
npx playwright install chromium
npm run test:browser
npm run build
npm run build:lib
npm run build:offline
```

`build` produces the demo in `dist/`. `build:lib` produces the ES module, stylesheet, and worker in `dist-lib/`. `build:offline` produces a self-contained IIFE and stylesheet in `dist-offline/`; open `offline-demo.html` directly with `file://` to try it. The offline bundle forces main-thread computation and includes its dependencies, including PDF export support.

## Embedding

```js
import { msnWidget } from "msnwidget";
import "msnwidget/style.css";

const widget = msnWidget(
  "#network",
  {
    name: "Aligned samples",
    fasta: ">sample_a\nACGT\n>sample_b\nACGA\n>sample_c\nACGA",
    metadata: [
      { id: "sample_a", population: "North", elevation: 100 },
      { id: "sample_b", population: "South", elevation: 250 },
      { id: "sample_c", population: "North", elevation: 200 },
    ],
  },
  {
    view: "collapsed",
    colorBy: "population",
    algorithm: "prim",
    mlgContraction: { method: "farthest", threshold: 0 },
    includeTies: false,
    offline: false,
    metric: "bitwise", // FASTA/VCF only; also supports 'proportion'
    // widthScale: 'similarity', // Reverse the edge-width mapping.
  },
);

await widget.ready;
widget.setDistanceCutoff(0.1);
widget.setView("collapsed");
await widget.setMetadata(
  "sample_id,population\nsample_a,North\nsample_b,South",
);
await widget.setGroup("population", "North"); // Rebuild an MSN from North samples only.
const graph = widget.getGraph(); // Independent copy of the active group's MSN.
const state = widget.getState();
await widget.exportPlot("svg"); // Also png, pdf, and json; triggers a download.
widget.destroy();
```

The regular library uses a local worker when available and falls back to the main thread if worker startup fails. Set `offline: true` to skip the worker explicitly. For `file://`, use the self-contained `dist-offline/msnwidget.iife.js` bundle and its CSS rather than source ES modules. A regular embedded widget fills its host, so give that host a definite width and height.

Pass an array of dataset objects to populate the Data menu, or omit datasets to create an empty uploadable widget. `widget.load(dataset)` asynchronously replaces the active dataset. A newer load cancels the previous worker and rejects its promise with `AbortError`; destruction also cancels a pending load. Load failures keep the prior valid graph visible, log the error to the console, and reject the returned promise. Await `ready` or `load()` before accessing the graph or assigning metadata. Metadata tables are associated with the dataset where they were uploaded; switching datasets does not silently reuse the previous dataset's metadata. Multiple widgets can coexist independently.

Dataset descriptors support `fasta` (text), `vcf` (text), `distanceMatrix` (object or JSON text), or parsed `{ samples, kind, matrix? }` data from the core parsers. Metadata can be rows as above, CSV/TSV text, or named tables:

Multiple input descriptors can be combined with `{ datasets: [...] }`. Each source is converted to a distance matrix first; the combined matrix is block-diagonal, so samples from different sources remain disconnected components. Sample IDs must be unique across sources. Metadata rows from the sources are merged by ID; identical duplicate values are accepted and conflicting values are rejected.

```js
metadata: [
  {
    name: "Locations",
    data: "sample_id,population\nsample_a,North\nsample_b,South",
  },
  {
    name: "Collection dates",
    data: "sample_id,year\nsample_a,2024\nsample_b,2025",
  },
];
```

Metadata table selection replaces, rather than merges, the active table. Uploads add named tables. At least one metadata ID must match a sample in the active dataset; unmatched extra rows are reported. The Data tab detects columns containing loaded sample IDs and presents a dropdown when more than one candidate column is present. `parseMetadata(text, { sampleIds, idColumn })` exposes the same choice to code. Group-by chooses a metadata field and group; changing it rebuilds the genotype set and MSN from only that group's samples. The R wrapper derives `options.color_by_list` from unique entries in a metadata `color_by` column, removes that control column, and restricts both color and subset fields. Without a derived list, all metadata fields are available. Numeric values are converted to numbers; nonnumeric values remain strings. Date fields are summarized as ranges. Data and metadata are rendered as text, never HTML.

## Input and Scientific Conventions

**FASTA:** aligned, equally sized, nonempty sequences. The first token after `>` is the sample ID. Lowercase DNA is normalized; IUPAC ambiguity, gaps, `?`, and `.` are treated as missing. Duplicate IDs, unknown DNA characters, and unequal lengths are rejected. Identical normalized profiles become one multilocus genotype node with all member IDs and metadata records retained. Standalone uploads also accept gzip-compressed FASTA and ZIP archives containing exactly one parsable data file.

**VCF:** accepts uncompressed `.vcf`, gzip-compressed `.vcf.gz`, and ZIP archives containing exactly one parsable data file. It requires sample columns and a `GT` field in every record. Calls are compared as unordered allele-index multisets: `0|1` and `1/0` are equivalent. Partially missing calls count as missing at that site. Haploid, diploid, and higher-ploidy calls are retained as genotype strings; this is not allele-dosage distance or haplotype inference. FILTER is not used, and indexed/streamed VCF is not supported.

**Distance matrices:** JSON with unique string IDs and a full square matrix in `[0, 1]`. A zero diagonal identifies dissimilarity; a diagonal of one identifies similarity. The upper triangle is validated and used as canonical; the internal matrix is mirrored from it. Similarity matrices are converted using `distance = 1 - similarity`:

```json
{
  "ids": ["sample_a", "sample_b", "sample_c"],
  "matrix": [
    [0, 0.1, 0.3],
    [0.1, 0, 0.2],
    [0.3, 0.2, 0]
  ]
}
```

Matrix input keeps the provided nodes separate, even when an off-diagonal distance is zero. The sequence-distance metric is not applied to precomputed matrices. Graphology 0.26 cannot safely use inherited object property names as graph node IDs, so IDs such as `__proto__`, `constructor`, and `toString` are explicitly rejected.

**Distances:** mismatching jointly called sites divided by jointly called sites (pairwise deletion). Unknown calls are never silently interpreted as A. A pair with no jointly called sites is rejected. The bitwise option packs DNA into two bits per base with a separate called-site mask; the proportion option is an unpacked reference implementation. Both yield the same DNA distance. VCF uses genotype-call comparisons with either selection.

**Pre-MSN MLG contraction and network construction:** Exact profile duplicates are grouped first. `mlgContraction` then optionally contracts those MLGs using the selected `method` (`farthest`, `average`, or `nearest`) and a strict distance threshold. The default threshold is 0, which adds no contraction beyond exact profiles, matching [Poppr's `mlg.filter`](https://grunwaldlab.github.io/poppr/reference/mlg.filter.html) threshold semantics. Contracted-group distances use the same linkage rule: maximum, average across all cross-group pairs, or minimum. The MSN algorithm (`algorithm: 'prim'` by default, or `'kruskal'`) then operates on these contracted MLGs. Edges with dissimilarity 1 (0% similarity) are omitted, yielding a forest when appropriate. `includeTies` defaults to false; when enabled, tied-edge retention follows the selected algorithm's tie decisions. Edge weights remain dissimilarities. `widthScale: 'similarity'` reverses the default edge-width mapping. `metric` applies only to FASTA/VCF (`bitwise` or `proportion`); matrix values are already calculated.

**Post-MSN clustering:** The distance-cutoff slider uses single linkage on the constructed MSN edges: edges at or below the cutoff join nodes in the same component; longer edges do not join clusters. The slider always spans zero through the largest observed MSN edge distance and starts at zero. Moving the slider never recomputes the MLG contraction or MSN. Expanded view shows all samples and MSN edges, with above-cutoff edges dashed. Clustered view collapses post-MSN components. Dashed connectors are display-only and do not join clusters. Pre-MSN MLGs stay contracted in both views; post-MSN components have separate `C1`, `C2`, … labels. The previous `threshold` option and `setThreshold(similarity)` API remain as compatibility aliases, converting similarity to distance cutoff.

## Interactions

- Data, Controls, Node Controls, and Export menus follow the companion heat-tree's compact style. The hamburger collapses the full control bar and its background, leaving only the toggle; re-clicking an open tab collapses the sub-bar.
- Group-by recomputes MLG contraction and the MSN on the selected metadata group rather than merely hiding nodes from the all-sample network. Select “All samples” to rebuild the full network.
- The default is Clustered view. Expanded view shows pre-MSN contracted MLG nodes; Clustered view shows post-MSN component meta-nodes. Node pies show composition of the selected variable, including mixed populations within an MLG.
- The Data tab chooses among metadata columns containing loaded sample IDs. The Node Controls tab offers a pencil-accessed color editor with an editable 2–8 stop interpolation palette, maximum color count, and legend title.
- Click nodes or boundaries to toggle selection. Shift-drag, or enable Lasso mode, to add everything enclosed by the polygon to the selection. Dragging a selected node or boundary moves the selected visible nodes together.
- Double-click a node or boundary to open its summary. Only one popup stays open; selecting or dragging closes it. Keyboard Space selects and Enter inspects focused nodes/boundaries.
- Hide selection removes selected MLGs and their edges from rendering only. “Recalculate excluding hidden” rebuilds the MSN without their member samples; “Restore original network” rebuilds it from the original dataset/group.
- Zoom/pan, fit to view, auto-fit, labels, label font, color/pie variable, subset-by controls, and legends are available. Mouse or touch dragging moves nodes; desktop Shift-drag supports lasso.
- The legend column remains vertically stacked. Sample circles scale with plot zoom, use equal edge-to-edge gaps, move slightly inward as they shrink, and trigger a uniform scale of the full legend column before the circles run out of room.
- Changing toolbar tabs does not reheat the force simulation; width changes can gently restart it to keep the layout responsive.
- SVG, PNG (2x resolution), and vector PDF exports include the current view and legends. “MSN matrix (JSON)” exports a weighted adjacency matrix: diagonal zero, edge dissimilarities as weights, and `null` for absent edges. Choose image width and height in the Export panel.

## Modules

- `src/index.js`: widget factory and public API. `src/parsers.js` contains FASTA, VCF, matrix, metadata, and unified decompression parsing; `decompressCompressed` extracts parsable entries and `parseDataset` recurses on them. `src/utils.js` contains parser-independent helpers; `src/network.js` contains distances, MSN algorithms, linkage, aggregation, and D3 conversion. `network.js` is exported through `msnwidget/core` for use without a DOM.
- `src/network.worker.js`: cancellable worker; `offline: true` skips it and runs the same core calculations synchronously.
- `src/widget.css`: widget styles. `src/offline.js` is the self-contained `file://` entry; `offline-demo.html` demonstrates it.
- `src/demo.js`: deterministic 60-sample demonstration without the prototype's expensive startup benchmark.
- `tests/network.test.js`: algorithm and input validation tests.
- `tests/widget.spec.js`: Chromium interaction, worker, export, mobile, and lifecycle tests.

Resource limits are configurable. Defaults are deliberately lower for synchronous/offline mode than for worker-backed mode, and also limit alignment sites, VCF variants, and estimated pairwise work. In a local Node 24 run, network construction took about 0.32s for 250 aligned samples × 1,000 sites and 2.1s for 500 × 1,000; 100 × 10,000 sites took 0.22s. VCF took 0.25s at 100 samples × 1,000 variants, and a 500-row matrix took 1.5s. These are guardrails, not universal browser guarantees. Pairwise storage remains `O(g^2)`; Prim avoids materializing the complete graph, while Kruskal requires sorting eligible edges. A group change rebuilds distances, MSN, and linkage for that subset. The test suite currently exercises Chromium.

Current defaults are worker-backed: 500 alignment samples, 250 VCF samples, or 500 matrix rows; at most 100,000 alignment sites/VCF variants and 100 million estimated pairwise work units. In offline/main-thread mode the defaults are 150 alignment samples, 100 VCF samples, or 150 matrix rows; at most 100,000 sites/variants and 200 million work units. Pass a numeric `maxSamples` to override the sample limit uniformly, or an object such as `{ alignment: 300, variants: 100, matrix: 250 }` for per-input limits. `maxSites`, `maxVariants`, and `maxPairwiseWork` override the other guardrails.
