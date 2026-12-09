# Parsing Logic Document
This describes the desired flow of information from the R project PathoSurveilR (from the pathogensurveillance pipeline) -> msnwidgetR (R wrapper) -> this JavaScript widget. R packages are installed one directory above this one.

## PathoSurveilr MSN plotting function
- Read alignments into df
- For each alignment, dentify matching metadata reference row from reference used in alignment
- Convert reference columns to the same names used in the sample columns (e.g. just "id")
- Bind reference row to sample rows
- Attach another column "type" and supply "sample" or "reference" to it per row. Add this column to "color_by".
- Supply dataset(s) of alignment df + shared metadata to R wrapper

## R Wrapper
- Check for data types in datasets: df, file, zipped file, folder with multiple datasets. Parse? or should the JS widget do this for things like zipped VCF?
- Check for "color_by" in metadata columns. Add each unique color_by value to a color_by_list, otherwise add every metadata column to it.
- Pass data and metadata or list of datasets to JS widget along with the color_by list. 

## JS Widget
- Receives list of datasets or data + metadata, plus color_by list (can be null) (JS should not have to interpret color_by)
- Detect ID columns by matches, same as now

## Important Requirements 
- Any number of data files/objects (of the same type) and any number of metadata tables should be able to be concatenated per dataset when supplied via function parameter
- JS interprets only what it's given regarding color columns (every metadata column is the default). When supplied at runtime, use all columns also.
- JS assumes that concatenated metadata tables have the same column names, and any missing color assignments due to mismatches are on the user.
- Use of the JS widget should be able to be standalone, and likewise, using the R wrapper for the widget should not depend on PathoSurveilR or its output being a prior process.

