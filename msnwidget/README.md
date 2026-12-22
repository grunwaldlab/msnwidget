# Genomic Minimum Spanning Network Widget

A browser-based implementation of the genomic MSN workflow, using Graphology for graph handling, D3 for visualization, `@gmod/vcf` for VCF parsing, and `fflate` for gzip/ZIP VCF input.

> **Publication status:** this package is not published on npm. The import examples below describe the intended npm interface; until publication, build and use the browser bundle from this repository as shown under [Build and verify](#build-and-verify).

The intended documentation URL is [grunwaldlab.github.io/msnwidget](https://grunwaldlab.github.io/msnwidget/); the site will be live after these changes reach `main` and the Pages workflow deploys successfully. For the concise repository landing page, see the [root README](../README.md).

## Build and verify

Run commands from this directory (`msnwidget/`):

```sh
npm ci
npm run build:lib
npm test
npx playwright install chromium
npm run test:browser
```

`build:lib` produces self-contained browser distributions and one stylesheet in `dist-lib/`: `msnwidget.umd.min.js`, `msnwidget.iife.min.js`, `msnwidget.es.min.js`, and `msnwidget.css`. It also writes `msnwidget.umd.min.cjs`, an identical UMD file with a CommonJS extension for Node's `require()` entry. The UMD and IIFE bundle runtime dependencies, including PDF export support; the CSS must be included separately. The classic-script UMD exposes `window.msnwidget.msnWidget`. `build-info.json` records source/tool versions, and `THIRD_PARTY_LICENSES.md` carries bundled dependency notices.

`offline-demo.html` uses the IIFE and stylesheet from `dist-lib/`; build them first with `npm run build:lib`, then open the demo with `file://`. A built-artifact browser smoke test can be run alone with `npm run test:umd`; `npm run test:browser` runs the complete browser suite, including that smoke test.

To preview the docs locally, run `npm run docs:dev`; this prepares the built widget assets before starting VitePress. `npm run docs:build` builds the site in `docs/.vitepress/dist`, and `npm run docs:preview` serves that build.

## Embed the local browser build

Until an npm release is available, clone the repository and build its browser bundle:

```sh
git clone https://github.com/grunwaldlab/msnwidget.git
cd msnwidget/msnwidget
npm ci
npm run build:lib
```

Copy `dist-lib/msnwidget.iife.min.js` and `dist-lib/msnwidget.css` to a location served by your web application, then load both files. For a local `file://` example, open `offline-demo.html` after building.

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

## Embedding

The following npm imports document the package API for a future release and are not installable until publication:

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
      colorBy: "population",
      metric: "bitwise", // FASTA/VCF only; also supports 'proportion'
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
await widget.exportPlot("svg"); // Also png and pdf; triggers a download.
widget.destroy();
```

For `file://`, use the self-contained `dist-lib/msnwidget.iife.min.js` bundle and `dist-lib/msnwidget.css` rather than source ES modules. A regular embedded widget fills its host, so give that host a definite width and height.

Pass an array of dataset objects to populate the Data menu, or omit datasets to create an empty uploadable widget. `widget.load(dataset)` asynchronously replaces the active dataset. A newer load supersedes an earlier pending load, whose promise rejects with `AbortError`; destruction also cancels a pending load. Load failures keep the prior valid graph visible, log the error to the console, and reject the returned promise. Await `ready` or `load()` before accessing the graph or assigning metadata. Metadata tables are associated with the dataset where they were uploaded; switching datasets does not silently reuse the previous dataset's metadata. Multiple widgets can coexist independently.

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

**Distance matrices:** JSON with unique string IDs and a full square matrix. Legacy `{ ids, matrix }` input remains supported: an all-zero diagonal means distance and an all-one diagonal means similarity. Prefer explicit `type`, `title`, and `unit` fields:

```json
{
  "ids": ["sample_a", "sample_b", "sample_c"],
  "matrix": [
    [0, 4, 8],
    [4, 0, 6],
    [8, 6, 0]
  ],
  "type": "distance",
  "title": "SNP differences",
  "unit": "SNPs"
}
```

Distances may be any finite nonnegative values, including 1 and values greater than 1. Similarities must be in `[0, 1]`; they are converted to `1 - similarity` for network algorithms while the declared measure is retained for labels and legends. The explicit type must agree with the diagonal (distance: zero; similarity: one). The upper triangle is canonical and mirrored internally. Integer values do not imply mutation counts; use `title` and `unit` to describe their scientific meaning. Matrix inputs do not have a normalization or display-scale option. Matrix input keeps provided nodes separate, even when an off-diagonal distance is zero. The sequence-distance metric is not applied to precomputed matrices. IDs such as `__proto__`, `constructor`, and `toString` are rejected because Graphology cannot safely use inherited object property names as node IDs.

**Distances:** network weights count mismatching jointly called sites (pairwise deletion); the proportion mode instead divides those differences by jointly called sites. Unknown calls are never silently interpreted as A. A pair with no jointly called sites is rejected. The bitwise option packs DNA into two bits per base with a separate called-site mask; the proportion option is an unpacked reference implementation. Both yield the same DNA distance. VCF uses genotype-call comparisons with either selection.

**Network construction:** Exact sequence-profile duplicates are grouped first; matrix samples remain separate. The minimum spanning network uses the selected measure's actual values, without normalization. Finite distance 1 and greater values are valid edges; only disconnected pairs in internally combined block-diagonal datasets are omitted. `includeTies` defaults to false. `metric` is a sequence-computation implementation option (`bitwise` or `proportion`); it does not select the scientific network measure.

**Network measure controls:** The Data tab provides the same measure title/unit annotations for FASTA, VCF, and matrix datasets. Sequence inputs default to true pairwise difference counts and can switch to jointly-called-site difference proportions. Count mode builds the MSN using integer count weights; it is not a relabeling of proportions, and topology may change when pairs have different jointly called denominators. FASTA counts are differing called bases; VCF counts are differing genotype calls, not necessarily mutations. The Mutation edge-label mode is available for both inputs; for VCF its hash marks represent differing genotype calls rather than confirmed mutations. Title/unit edits only annotate the measure and do not transform its values. Matrix inputs keep their supplied distance/similarity semantics; bounded matrices can be explicitly and reversibly converted between distance and similarity by `1 - value`. Arbitrary matrix values cannot be converted to counts or proportions without denominators. Edits are widget-local and retained per dataset and measure mode.

An optional named sequence setting can select the initial mode:

```js
msnWidget('#network', { fasta: fastaText }, {
  measure: { mode: 'count', title: 'Different bases', unit: 'bases' }
});
```

**Post-MSN clustering and cutoffs:** The cutoff uses single linkage on MSN edges: edges at or below the cutoff join nodes in the same component. `setDistanceCutoff(x)` and `getState().distanceCutoff` use algorithmic distance units (counts in sequence count mode). The cutoff readout and numerical edge legend use the selected measure and unit. In sequence proportion displays the cutoff slider spans the full 0-1 scale; count displays span the observed count range in integer steps. Similarity matrices can display edge similarity while applying the equivalent algorithmic distance cutoff internally. Expanded view shows all samples and MSN edges, with above-cutoff edges dashed. Clustered view collapses post-MSN components.

Combined datasets must use the same source type: alignment with alignment, VCF with VCF, or matrix with matrix. Matrix combinations must also use the same class: integer, proportion, or mixed. Incompatible combinations are rejected before network construction. Accepted combined datasets remain disconnected block-diagonal components; no cross-source distances are invented. Edge stroke width/color are unitless visual encodings of selected weights. Decimal values are displayed to three significant digits; branch labels show numbers without units, while units appear in the legend title and cutoff readout. In FASTA haplotype view, hash marks remain a separate differing-base count annotation alongside the selected measure labels.

## Interactions

- The Advanced panel exposes per-dataset repulsion strength (0–500, default 180) and maximum repulsion range (default Unlimited; finite range 100–1000). The range slider's far-right stop is Unlimited. These are layout-only settings and do not alter network topology or scientific edge weights. Finite range is in layout units, not genetic distance or guaranteed screen pixels; limiting range may bring disconnected components closer. **Refresh layout** starts a new arrangement for the current view without rebuilding the network.
- Data, Controls, Node Controls, Advanced, and Export menus follow the companion heat-tree's compact style. The hamburger collapses the full control bar and its background, leaving only the toggle; re-clicking an open tab collapses the sub-bar.
- Group-by recomputes MLG contraction and the MSN on the selected metadata group rather than merely hiding nodes from the all-sample network. Select “All samples” to rebuild the full network.
- The default is Clustered view. Expanded view shows pre-MSN contracted MLG nodes; Clustered view shows post-MSN component meta-nodes. Node pies show composition of the selected variable, including mixed populations within an MLG.
- The Data tab chooses among metadata columns containing loaded sample IDs. The Node Controls tab offers a pencil-accessed color editor with an editable 2–8 stop interpolation palette, maximum color count, and legend title.
- Click nodes or boundaries to toggle selection. Shift-drag, or enable Lasso mode, to add everything enclosed by the polygon to the selection. Dragging a selected node or boundary moves the selected visible nodes together.
- Double-click a node or boundary to open its summary. Only one popup stays open; selecting or dragging closes it. Keyboard Space selects and Enter inspects focused nodes/boundaries.
- Hide selection removes selected MLGs and their edges from rendering only. “Recalculate excluding hidden” rebuilds the MSN without their member samples; “Restore original network” rebuilds it from the original dataset/group.
- Zoom/pan, fit to view, auto-fit, labels, label font, color/pie variable, subset-by controls, and legends are available. Mouse or touch dragging moves nodes; desktop Shift-drag supports lasso.
- The legend column remains vertically stacked. Sample circles scale with plot zoom, use equal edge-to-edge gaps, move slightly inward as they shrink, and trigger a uniform scale of the full legend column before the circles run out of room.
- Changing toolbar tabs does not reheat the force simulation; width changes can gently restart it to keep the layout responsive.
- SVG, PNG (2x resolution), and vector PDF exports include the current view and current measure legends. There is no JSON graph export. Choose image width and height in the Export panel.

## Modules

- `src/index.js`: widget factory and browser public API. `src/core.js` is the DOM-free public entrypoint for parser and network APIs. `src/parsers.js` contains FASTA, VCF, matrix, metadata, and unified decompression parsing; `decompressCompressed` extracts parsable entries and `parseDataset` recurses on them. `src/utils.js` contains parser-independent helpers; `src/network.js` contains distances, MSN algorithms, linkage, aggregation, and D3 conversion.
- `src/widget.css`: widget styles. `offline-demo.html` demonstrates the self-contained IIFE distribution.
- `src/demo.js`: deterministic 60-sample demonstration without the prototype's expensive startup benchmark.
- `tests/network.test.js`: algorithm and input validation tests.
- `tests/widget.spec.js`: Chromium interaction, export, mobile, and lifecycle tests; `tests/umd.spec.js` validates the generated classic-script distribution.

Pairwise distance storage is quadratic in the number of samples. A group change rebuilds the network from that subset. The browser test suite currently exercises Chromium.
