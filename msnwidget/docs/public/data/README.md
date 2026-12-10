# *Phytophthora rubi* example data

These are the public GBS example files used in the `msnwidget` documentation.

## Citation

Tabima, J. F., Coffey, M. D., Zasada, I. A., & Grünwald, N. J. (2018).
Populations of *Phytophthora rubi* show little differentiation and high rates
of migration among states in the western United States. *Molecular Plant-Microbe
Interactions*, 31, 614–622.
[https://doi.org/10.1094/MPMI-10-17-0258-R](https://doi.org/10.1094/MPMI-10-17-0258-R)

The files are also used in the lab's
[Population Genetics in R GBS tutorial](https://grunwaldlab.github.io/Population_Genetics_in_R/gbs_analysis.html).

## Files and provenance

- [`prubi_gbs.vcf.gz`](./prubi_gbs.vcf.gz): 94 samples and 615 variant records.
  Original source:
  [Population Genetics in R](https://grunwaldlab.github.io/Population_Genetics_in_R/prubi_gbs.vcf.gz)
  ([OSF download](https://osf.io/c6h4t/download)).
  SHA-256: `767893bb588fe121dbcbb1f8016caba707c55df7e3990b025ee38ea93e3af222`.
- [`prubi_gbs.vcf.gz.bin`](./prubi_gbs.vcf.gz.bin): byte-identical transport
  copy of the VCF above, used by the browser demo because some static servers
  automatically decompress files ending in `.gz` when serving them over HTTP.
  The documentation download link saves this copy as `prubi_gbs.vcf.gz`.
- [`population_data.gbs.txt`](./population_data.gbs.txt): 94 rows with
  `AccessID`, `Country`, and `State` metadata. `AccessID` matches the sample
  columns in the VCF; `State` is one of `CA`, `OR`, or `WA`.
  Original source:
  [Population Genetics in R](https://grunwaldlab.github.io/Population_Genetics_in_R/population_data.gbs.txt).
  SHA-256: `ffaa41fb6bbdfbc05420c69e0c764e503e62e41295ee048f40d88ecfdb663bd4`.

The VCF is stored byte-for-byte as published. Its valid gzip stream consists of
two concatenated gzip members. `msnwidget`'s gzip reader supports concatenated
members; no recompression, genotype filtering, or data conversion is performed
for this example. The standalone demo fetches the byte-identical `.bin` copy to
avoid static-server auto-decompression; it still checks the response signature
and also accepts a server that returns decompressed VCF text.

## Interpretation

The widget compares unordered genotype calls at jointly called sites, using
pairwise deletion for missing calls. Its count-mode edges count differing
genotype calls; they are not mutations, allele-dosage distances, or
`poppr::bitwise.dist` values. The tutorial's illustrated network filters out
seven non-biallelic variants, calculates `poppr::bitwise.dist`, and includes
ties when constructing its MSN. The `msnwidget` example instead uses all 615
input variants and the widget's genotype-call distance and default tie policy.
It demonstrates the published data, not a reproduction of the tutorial's
network figure.
