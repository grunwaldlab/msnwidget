# Interactions and export

## Explore and select

- Use the Data panel to select a loaded dataset, load sequence/matrix data, add metadata, and choose an ID column when needed.
- Controls provide fit-to-view, zoom, manual pan, auto-fit, and lasso selection.
- Node Controls choose labels, metadata color, font, group-by subset, and palette settings.
- The floating view controls switch between collapsed clusters and expanded networks and adjust the distance cutoff.
- Click nodes or cluster boundaries to select them. Shift-drag or enable lasso mode to select enclosed items. Double-click or press Enter on focused nodes/boundaries to inspect summaries; Space selects.
- Hiding a selection removes it from rendering. Recalculating excluding hidden samples rebuilds the network; restore the original network to return to the original dataset/group.

## Export

The Export panel creates SVG, PNG (2× resolution), and vector PDF downloads for the current view, including its current measure legends. Choose export width and height in the panel. There is no JSON graph export.

## Programmatic controls

The factory returns methods for loading data, changing metadata and network controls, reading current state/graph, fitting, exporting, and destroying the instance. Call `await widget.ready` or await a `load()` before reading the graph or state. Each widget instance is independent. See the complete [JavaScript API reference](/api/).
