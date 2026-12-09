# Revisions

## Manual
- Make less similar values more variable with scale interpolation
- Fix legend cutoff on SVG export
- Make export button bold
- Fix size legend resizing
- Exclude color_by from sample statistics 
- Remove color palettes except for manual and viridis
- Leave bitwise proportion of dissimilarity as the only distance metric for now

## Agentic 
- Make the color dropdown a pencil icon as heat-tree has
- Revise widthSimilarity to also include edge color (interpolate between dark and wide -> light and thin)
- Fix bug with gzipped vcfs + add support for zipped/gzipped fasta or fna

### Clustering
Clustering logic needs to be revised to encompass two separate features (and they probably need separate naming conventions):

#### Pre-MSN MLG Contraction
- Uses a user-preset threshold
- Uses the clustering algorithm selected by the user
- Clusters nodes according to this
- Will change how the network would have been calculated otherwise 
- Nodes clustered this way stay clustered in expanded view

#### Post-MSN Clustering
- Uses the sliding-bar threshold in the UI, with min and max set by the user
- Uses single-linkage (nearest-neighbor) clustering only close nodes.
- Does not change how the network is constructed, only shows relationships within it
- Nodes clustered this way collapse and expand based on network view
- The user moves a slider representing a "Distance Cutoff". As they slide the threshold (making it more restrictive), edges that are longer than the cutoff break. The nodes on the broken sides instantly pull together and collapse into meta-nodes.


## Think About
- Which distance metrics are necessary/useful to implement out of poppr's set?
- Min/max cluster threshold parameters
- Only include color_by variables as valid subset variables? 