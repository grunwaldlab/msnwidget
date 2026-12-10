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
