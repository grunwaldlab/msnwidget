# Priorities for Release

## Node Menus
- Make sure this shows up when nodes are selected with either lasso or single click
- Add individual collapse/expand buttons for cluster
- Make them heattree-like labels, not the current aria-selected
- Don't remove the global controls for these features

## File Organization
- legends.js for functions that involve rendering/updating legends

## Distance Cutoff
- Use the second-highest cutoff value as max to prevent all nodes from clsutering into one meta-node 
- Legend label next to edge similarity text -> 'edge similarity (%)'

## Bugs
- 'Recalculate excluding hidden' is non-functional 
- Hide color menu when switching off of 'node controls' tab

## UI
- Change recalculate/hide buttons to icons?
- Size legend - interpolate between smallest/largest amout of nodes present in one cluster?
- Fix edge similarity legend alignment

## Potential Haplotype Network Representation
### Edge Display Toggle
- GUI/parameter setting to change how edges are displayed: as hashes (number of differentiating mutations) or as floating similarity values (general similarity)
- Also automatically detect whether hashes can or cannot be used (always for alignment/VCF format, only with integer-based matrices for matrix format)
- Allow matrices to be integer-based, assume main diagonals will always be 0 for this case

### Network Type Toggle
- We will no longer restrict networks to MSN-only representations, but make this the default setting (GUI toggle/parameter).
- Exclude Kruskal's algorithm as a possibility; only use Prim's during MSN construction
- For generic network construction, remove edges below a certain similarity threshold (another threshold slider)
- Only recalculate network in MSN mode