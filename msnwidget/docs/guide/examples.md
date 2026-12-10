# Examples

These examples use the documentation site's locally built IIFE bundle and stylesheet, since the package is not published to npm. In the code, `./widget/` resolves to the site's bundled files; for your own page, use the paths where you copied the files as described in [installation and embedding](/guide/installation). Give `#network` a definite height.

## FASTA with metadata

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="./widget/msnwidget.css">
    <style>html,body{margin:0}#network{width:100%;height:560px}</style>
  </head>
  <body>
    <div id="network"></div>
    <script src="./widget/msnwidget.iife.min.js"></script>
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
  </body>
</html>
```

<InteractiveExample title="FASTA with metadata" />

## A distance matrix

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="./widget/msnwidget.css">
    <style>html,body{margin:0}#network{width:100%;height:560px}</style>
  </head>
  <body>
    <div id="network"></div>
    <script src="./widget/msnwidget.iife.min.js"></script>
    <script>
      const widget = window.msnwidget.msnWidget("#network", {
        name: "SNP distances",
        distanceMatrix: {
          ids: ["isolate-a", "isolate-b", "isolate-c"],
          matrix: [[0, 4, 8], [4, 0, 6], [8, 6, 0]],
          type: "distance",
          title: "SNP differences",
          unit: "SNPs"
        }
      });
      widget.ready
        .then(() => console.log(widget.getState().stats))
        .catch(console.error);
    </script>
  </body>
</html>
```

<InteractiveExample title="Distance matrix" />

## Load a VCF

VCF text can be supplied in the `vcf` property. The VCF must include sample columns and a `GT` field:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="./widget/msnwidget.css">
    <style>html,body{margin:0}#network{width:100%;height:560px}</style>
  </head>
  <body>
    <div id="network"></div>
    <script src="./widget/msnwidget.iife.min.js"></script>
    <script>
      const vcf = `##fileformat=VCFv4.2
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tsample_a\tsample_b
chr1\t10\t.\tA\tG\t.\tPASS\t.\tGT\t0/0\t0/1
chr1\t20\t.\tC\tT\t.\tPASS\t.\tGT\t0/1\t1/1`;
      const widget = window.msnwidget.msnWidget("#network", {
        name: "Example VCF",
        vcf
      });
      widget.ready.catch(console.error);
    </script>
  </body>
</html>
```

<InteractiveExample title="VCF input" />

For compression and genotype-comparison conventions, see [data and metadata](/guide/data-and-metadata).

## Tabima et al. 2018 — *P. rubi* GBS

This example uses published genotyping-by-sequencing data from 94 *Phytophthora rubi* isolates and 615 variant sites, along with sample-state metadata:

> Tabima, J. F., Coffey, M. D., Zasada, I. A., & Grünwald, N. J. (2018). Populations of *Phytophthora rubi* show little differentiation and high rates of migration among states in the western United States. *Molecular Plant-Microbe Interactions*, 31, 614–622. [https://doi.org/10.1094/MPMI-10-17-0258-R](https://doi.org/10.1094/MPMI-10-17-0258-R)

The files are available in the lab's [GBS analysis tutorial](https://grunwaldlab.github.io/Population_Genetics_in_R/gbs_analysis.html) and alongside this example: <a href="../data/prubi_gbs.vcf.gz.bin" download="prubi_gbs.vcf.gz">download the original VCF (`.vcf.gz`)</a> and [sample metadata (`.txt`)](../data/population_data.gbs.txt). The metadata's `AccessID` column matches the VCF sample IDs; `State` identifies CA, OR, and WA. The VCF is stored byte-for-byte unchanged and contains two concatenated gzip members, both of which `msnwidget` now reads. The docs also include a byte-identical `.bin`-suffixed copy for the demo: some static servers interpret `.gz` as an HTTP content-encoding and automatically decompress it, which can truncate this multi-member file before JavaScript receives it.

The standalone code below assumes the `msnwidget` browser bundle and stylesheet are loaded as described in [installation and embedding](/guide/installation). It fetches the same published example assets from this repository; if you host the code elsewhere, host the two files at an accessible URL and set `dataBase` accordingly.

```js
const dataBase = "https://raw.githubusercontent.com/grunwaldlab/msnwidget/dev/msnwidget/docs/public/data/";
const [vcfResponse, metadataResponse] = await Promise.all([
  fetch(new URL("prubi_gbs.vcf.gz.bin", dataBase)),
  fetch(new URL("population_data.gbs.txt", dataBase)),
]);
if (!vcfResponse.ok || !metadataResponse.ok) {
  throw new Error("Could not load the published example data.");
}

const vcfBytes = new Uint8Array(await vcfResponse.arrayBuffer());
// Check the bytes so the descriptor also works if a server decompresses them.
const vcfInput = vcfBytes[0] === 0x1f && vcfBytes[1] === 0x8b
  ? { compressedVcf: vcfBytes, compressedFormat: "vcf.gz" }
  : { vcf: new TextDecoder().decode(vcfBytes) };

const widget = window.msnwidget.msnWidget("#network", {
  name: "Tabima et al. 2018 — Phytophthora rubi GBS",
  ...vcfInput,
  metadata: await metadataResponse.text(),
  metadataIdColumn: "AccessID",
}, {
  colorBy: "State",
  measure: {
    mode: "count",
    title: "Different genotype calls",
    unit: "genotype calls",
  },
});
await widget.ready;
```

<MsnWidgetDemo src="/prubi-demo.html" title="Tabima et al. 2018 Phytophthora rubi GBS network" />

The widget compares unordered genotype calls at jointly called sites, with pairwise deletion for missing calls. In count mode, edge weights are **counts of differing genotype calls**, not mutation counts, allele-dosage distances, or `poppr::bitwise.dist` values. The tutorial's published MSN filters out seven non-biallelic variants, uses `poppr::bitwise.dist`, and includes tied edges. This widget example uses all 615 VCF records and its own default tie policy; it demonstrates the public data, not a reproduction of the tutorial's network figure. Use the `State` metadata to color samples or explore the state groups with the widget's subset controls.

## Multiple selectable datasets

Pass an array to populate the Data menu. This differs from one `{ datasets: [...] }` descriptor, which combines sources into one block-diagonal network:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="./widget/msnwidget.css">
    <style>html,body{margin:0}#network{width:100%;height:560px}</style>
  </head>
  <body>
    <div id="network"></div>
    <script src="./widget/msnwidget.iife.min.js"></script>
    <script>
      const widget = window.msnwidget.msnWidget("#network", [
        { name: "Alignment A", fasta: ">a\nACGT\n>b\nACGA\n>c\nTCGA" },
        { name: "Alignment B", fasta: ">x\nAAAA\n>y\nAAAT\n>z\nAATT" }
      ]);
      widget.ready.catch(console.error);
    </script>
  </body>
</html>
```

<InteractiveExample title="Multiple selectable datasets" />
