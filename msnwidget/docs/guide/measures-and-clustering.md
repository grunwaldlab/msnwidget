# Network measures and clustering

The selected measure determines the weights used by the minimum spanning network and the interpretation of distance cutoffs. A displayed number or integer does not by itself establish a scientific unit.

## Sequence inputs

FASTA and VCF sequence comparisons default to counts of mismatching jointly called sites (pairwise deletion), with the proportion of mismatching sites available as a display measure. A pair with no jointly called sites is rejected. The `metric` option (`bitwise` or `proportion`) selects a sequence-distance computation implementation; both produce the same DNA distance and neither selects the scientific network measure.

The Edge Labels control can switch sequence inputs to difference proportions. Proportion mode rebuilds network weights by dividing differences by jointly called sites; it is not simply a relabeling of counts, and the network topology can change when pairs have different jointly-called denominators. VCF counts are genotype-call differences, not necessarily mutations; the Mutation edge-label mode is available for both FASTA and VCF, and for VCF its hash marks show genotype-call differences.

## Matrix inputs

Matrices preserve their declared distance/similarity semantics and numeric values. Bounded similarity matrices can be converted to distances and back with `1 - value`; arbitrary unbounded distance values cannot be converted into counts or proportions without denominators. Add a meaningful `title` and `unit` to describe the matrix.

## Distance cutoff and similarity display

`setDistanceCutoff(x)` and `getState().distanceCutoff` use algorithmic distance units—counts in sequence count mode. The cutoff uses single linkage over MSN edges: edges at or below the cutoff connect nodes in the same component. Sequence proportion displays expose the full 0–1 slider scale, while count displays use the observed range in integer steps. For similarity input, the edge display can show similarity while `setDistanceCutoff` continues to use the equivalent algorithmic distance units internally.


The minimum spanning network is built from the selected measure's actual values, without normalization. Combined sources must share a data type, and combined matrices must share an integer, proportion, or mixed matrix class. Accepted combined sources produce disconnected block-diagonal components; no cross-source distances are invented. Incompatible combinations are rejected rather than asserting a shared unit or global cutoff.

## Network modes

The MLG view starts from exact sequence-profile groups. Haplotype mode offers a median-joining network and its own epsilon control. The widget can switch between collapsed cluster view and expanded sample/network view; above-cutoff edges are shown dashed in expanded view.

For the current controls and methods, see the [API reference](/api/) and [interactions guide](/guide/interactions-and-export).
