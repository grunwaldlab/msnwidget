# Draft Revision 3
My main focuses for this iteration are VCF support, MSN algorithms, clustering logic, and making function parameters vs. UI options distinct and concrete. I would also like to make the offline worker fallback more efficient, since this widget will often be opened in HTML documents via file://.

## MSN Logic
- If any samples are 0% similar, display them as disconnected sets 

### Tie Breaking
- Function parameter that includes equivalent edges during construction; defaults to false

### Algorithms
- Support both Kruskal's and Prim's as parameters; default to Prim's.

### Clustering
- Farthest, average, or nearest neighbor; default to farthest. If we're going to support all, would any of these require recalculating the network once the threshold is changed?
- Default to clustered view once widget starts
- In clustered view, single genotypes should be labeled as themselves, but clusters containing multiple genotypes should be labeled as 'C1' and such.

## Parsing
- Accept zipped VCF and unzip

### Matrices
- Only perform validation on the upper triangle?

### ID column verification
- Instead of aliases, assume the default ID column name is 'sample_id'. 
- Include a 'valid_id_cols' function parameter to declare column names as the ID columns. Allow multiple ID columns.   

## File Restructuring
- 'widget.js' should become 'index.js', since that's where the widget is instantiated.
- Include a 'parsers.js' file for all parser functions.
- Include a 'utils.js' file for all minor utility functions unrelated to parsing.
- Functions in the initial MSN function should be in utils if they don't use previously defined non-argument variables.

## Worker Fallback
- `offline` parameter instead of real-time detection.
- Consider realistic sample and length limits for each data type and limit to what is practical without a worker vs. with. 
- Ways to decrease single-threaded runtime when run offline?

## UI vs. Parameter Designations

### UI-only options
- Network view (default should be collapsed). Adjust names accordingly to "clustered view" and "expanded view".
- (New) option to export the network as matrix in JSON format
- Remove option to export as PDF?
- Option to alter color palette (same as heat-tree)
- Option to recalculate MSN by excluding currently hidden nodes? When unhidden, MSN will return to original.

### UI and parameters
- Upload VCF, matrix, or alignment

### Parameter-only options
- MSN algorithm (Prim's or Kruskal's)
- Clustering algorithm 
- Distance metric (only applicable to VCF or alignment formats)
- Show tied edges
- Width scale (new) - scale line thickness in reverse (similarity vs. dissimilarity)

## Small Alterations/Bugs
- Force layout seems to slightly restart/jitter when toolbar tabs are changed
- Parsing issue: In sample_data, I found a sample vcf to upload to the wdiget along with a sample metadata sheet I made. When I upload the metadata sheet, no color_by columns are recognized (only single color is an option), and and all columns with non-numeric values are just listed as NaN in summary statistics. However, all categorical variables still subset correctly.
- Change the node size legend to resize the full legend container (with all 3) when (slightly before) the circles exceed the container size. Also move the circles inward sligthy on zoom-out, maintaining the gap consistency.