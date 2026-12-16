# Data and metadata

The widget accepts aligned sequence data, VCF genotype calls, and precomputed distance or similarity matrices. Data is provided as JavaScript strings/objects or loaded through the Data panel.

## Selectable datasets and combined inputs

These forms have different meanings:

- Pass one descriptor to initialize one dataset.
- Pass an array of descriptors to populate the Data menu so users can switch among independent datasets.
- Pass one descriptor containing `{ datasets: [...] }` to combine multiple source datasets into a single network. Sources must all be alignments, all be VCF datasets, or all be matrices. Matrix sources must also share the same matrix class: integer, proportion, or mixed. Inputs are converted to distance matrices and combined block-diagonally; different sources remain disconnected. Sample IDs must be unique within each source and are namespaced in the combined graph. Metadata rows merge by sample ID; conflicting duplicate values are rejected.

```js
const widget = window.msnwidget.msnWidget("#network", [
  { name: "Alignment", fasta: fastaText },
  { name: "Distances", distanceMatrix: matrixObject }
]);
```

## FASTA

Provide aligned sequences as text. The first token after each `>` header is the sample ID. Sequences must be nonempty, equally sized, and have unique IDs. Lowercase DNA is normalized; IUPAC ambiguity codes, gaps, `?`, and `.` are treated as missing. Exact normalized sequence profiles are grouped into multilocus genotype nodes, while their sample IDs and metadata remain available.

Gzip-compressed FASTA and ZIP files containing exactly one parsable data file are accepted by the upload interface.

## VCF

Plain VCF text, `.vcf.gz`, and ZIP files containing one parsable file are supported. Gzip input may contain multiple concatenated members; they are decompressed in sequence. The VCF must contain sample columns and a `GT` field at each record. Calls are compared as unordered allele-index multisets (for example, `0|1` equals `1/0`). Partially missing calls are missing at that site. This is genotype-call comparison, not allele-dosage distance or haplotype inference. FILTER is not applied; indexed or streamed VCF is not supported.

## Distance and similarity matrices

Use a full square matrix with unique string IDs. Prefer explicit semantic fields:

```js
const matrix = {
  ids: ["sample_a", "sample_b", "sample_c"],
  matrix: [
    [0, 4, 8],
    [4, 0, 6],
    [8, 6, 0]
  ],
  type: "distance",
  title: "SNP differences",
  unit: "SNPs"
};
```

Distances may be any finite nonnegative values, including values greater than one. Similarities must be in `[0, 1]`; the widget converts them to `1 - similarity` for network algorithms but retains the declared measure for labels and legends. Explicit `type` must agree with the diagonal (distance has zero; similarity has one). Legacy `{ ids, matrix }` input remains supported, with diagonal inference. Matrix samples remain distinct even if an off-diagonal distance is zero. Integer values do not imply mutation counts; use `title` and `unit` to describe scientific meaning.

## Metadata

Metadata can be an array of sample objects, CSV/TSV text, or named metadata tables. At least one ID must match a sample in the active dataset. If a table has multiple columns that could contain sample IDs, the Data panel offers a column selector. Data and metadata are rendered as text, not HTML.

```js
const metadata = [
  { id: "sample_a", population: "North", year: 2023 },
  { id: "sample_b", population: "South", year: 2024 }
];
```

Set `colorBy` to an available metadata column to choose an initial color field. Group-by chooses a metadata field and group and rebuilds the network using only that group's samples; selecting all samples returns to the full dataset. Metadata belongs to its dataset and is not silently reused when switching datasets.

For more scientific input conventions, see the [package README](https://github.com/grunwaldlab/msnwidget/blob/main/msnwidget/README.md).
