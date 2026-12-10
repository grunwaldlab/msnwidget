# Examples

These examples use the locally built IIFE bundle and stylesheet, since the package is not published to npm. Follow [installation and embedding](/guide/installation) to create and serve those files. Give `#network` a definite height.

## FASTA with metadata

```html
<link rel="stylesheet" href="./vendor/msnwidget.css">
<div id="network" style="width:100%;height:600px"></div>
<script src="./vendor/msnwidget.iife.min.js"></script>
<script>
  const widget = window.msnwidget.msnWidget("#network", {
    name: "Aligned isolates",
    fasta: ">a\nACGTACGT\n>b\nACGTTCGT\n>c\nTCGTTCGT\n>d\nTCGTACGT",
    metadata: [
      { id: "a", population: "North", year: 2022 },
      { id: "b", population: "North", year: 2023 },
      { id: "c", population: "South", year: 2022 },
      { id: "d", population: "South", year: 2024 }
    ]
  }, { colorBy: "population" });
  widget.ready
    .then(() => widget.setGroup("population", "North"))
    .catch(console.error);
</script>
```

## A distance matrix

```js
const widget = window.msnwidget.msnWidget("#network", {
  name: "SNP distances",
  distanceMatrix: {
    ids: ["isolate-a", "isolate-b", "isolate-c"],
    matrix: [
      [0, 4, 8],
      [4, 0, 6],
      [8, 6, 0]
    ],
    type: "distance",
    title: "SNP differences",
    unit: "SNPs"
  }
});
widget.ready
  .then(() => console.log(widget.getState().stats))
  .catch(console.error);
```

## Load a VCF

VCF text can be supplied in the `vcf` property. The VCF must include sample columns and a `GT` field:

```js
const vcf = `##fileformat=VCFv4.2
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tsample_a\tsample_b
chr1\t10\t.\tA\tG\t.\tPASS\t.\tGT\t0/0\t0/1
chr1\t20\t.\tC\tT\t.\tPASS\t.\tGT\t0/1\t1/1`;

const widget = window.msnwidget.msnWidget("#network", {
  name: "Example VCF",
  vcf
});
widget.ready.catch(console.error);
```

For compression and genotype-comparison conventions, see [data and metadata](/guide/data-and-metadata).

## Multiple selectable datasets

Pass an array to populate the Data menu. This differs from one `{ datasets: [...] }` descriptor, which combines sources into one block-diagonal network:

```js
const widget = window.msnwidget.msnWidget("#network", [
  { name: "Alignment A", fasta: fastaA },
  { name: "Alignment B", fasta: fastaB }
]);
widget.ready.catch(console.error);
```
