# Network measures and clustering

The selected measure determines the weights used by the minimum spanning network and the interpretation of distance cutoffs. A displayed number or integer does not by itself establish a scientific unit.

## Sequence inputs

FASTA and VCF sequence comparisons default to the proportion of mismatching jointly called sites (pairwise deletion). A pair with no jointly called sites is rejected. The `metric` option (`bitwise` or `proportion`) selects a sequence-distance computation implementation; both produce the same DNA distance and neither selects the scientific network measure.

The Data panel can switch sequence inputs to true pairwise difference counts. Count mode recomputes network weights using differing called bases (FASTA) or genotype calls (VCF); it is not simply a relabeling of proportions, and the network topology can change when pairs have different jointly-called denominators. VCF counts are genotype-call differences, not necessarily mutations.

## Matrix inputs

Matrices preserve their declared distance/similarity semantics and numeric values. Bounded similarity matrices can be converted to distances and back with `1 - value`; arbitrary unbounded distance values cannot be converted into counts or proportions without denominators. Add a meaningful `title` and `unit` to describe the matrix.

## Distance cutoff and similarity threshold

`setDistanceCutoff(x)` and `getState().distanceCutoff` use algorithmic distance units—counts in sequence count mode. The cutoff uses single linkage over MSN edges: edges at or below the cutoff connect nodes in the same component. For similarity input, the interface can display a similarity threshold while applying the equivalent distance cutoff internally.

The legacy `setThreshold(similarity)` is only compatible with sequence proportion mode and bounded `[0, 1]` matrices. It throws for sequence count mode and unbounded distance matrices; `getState().threshold` is `null` where that compatibility threshold is undefined. Prefer `setDistanceCutoff` for unambiguous units.

The minimum spanning network is built from the selected measure's actual values, without normalization. Combined source datasets produce disconnected block-diagonal components; no cross-source distances are invented. Combined datasets with incompatible measure descriptions are marked mixed rather than asserting a shared unit or global cutoff.

## Network modes

The MLG view starts from exact sequence-profile groups. Haplotype mode offers a median-joining network and its own epsilon control. The widget can switch between collapsed cluster view and expanded sample/network view; above-cutoff edges are shown dashed in expanded view.

For the current controls and methods, see the [API reference](/api/) and [interactions guide](/guide/interactions-and-export).
