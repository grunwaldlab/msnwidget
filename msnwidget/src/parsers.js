import VCFParser from "@gmod/vcf";
import { csvParse, tsvParse } from "d3";
import { Gunzip, gunzipSync, strFromU8, unzipSync } from "fflate";
import { isDateValue, validateSamples } from "./utils.js";
import { baseFormatFromCompression, compressedFormatFromName, inferFormatFromName, isCompressedFormat } from "./file-formats.js";

const BASES = new Set("ACGT");
const MISSING = /^[NRYWSKMBDHV?.-]$/;

/** Parse aligned FASTA text into normalized sample descriptors. 
 *  Returns: object consisting of the sample list and dataset type (alignment)
*/
export function parseFasta(text) { 
  const samples = [];
  let sample;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";")) {
      continue;
    }
    if (line.startsWith(">")) {
      sample = { id: line.slice(1).trim().split(/\s+/)[0], sequence: "" };
      samples.push(sample);
    } else {
      sample.sequence += line.replace(/\s/g, "").toUpperCase();
    }
  }
  validateSamples(samples);
  const length = samples[0].sequence.length;
  if (samples.some((item) => (!item.sequence.length || item.sequence.length !== length))) {
    throw new Error("FASTA sequences must be nonempty and equally sized.");
  }
  for (const item of samples) {
    item.sequence = [...item.sequence].map((base) => {
      if (BASES.has(base)) {
        return base;
      }
      if (MISSING.test(base)) {
        return "N";
      }
      throw new Error(`Unexpected character "${base}" in ${item.id}.`);
    }).join("");
  }
  return { samples, kind: "alignment" };
}

/** Decode all concatenated gzip members so compressed uploads are not truncated. */
function gunzipAllMembers(bytes) {
  const memberOffsets = [0];
  const gunzip = new Gunzip(() => {});
  gunzip.onmember = (offset) => memberOffsets.push(offset);
  gunzip.push(bytes, true);

  // Keep the existing single-member decoder's validation behavior. Gunzip does not itself report all truncated streams as errors.
  if (memberOffsets.length === 1) {
    return gunzipSync(bytes);
  }

  memberOffsets.push(bytes.length);
  const members = [];
  let totalLength = 0;
  for (let index = 0; index < memberOffsets.length - 1; index++) {
    const start = memberOffsets[index];
    const end = memberOffsets[index + 1];
    if (start >= end) {
      throw new Error("Invalid gzip member boundary.");
    }
    const member = gunzipSync(bytes.subarray(start, end));
    members.push(member);
    totalLength += member.length;
  }

  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const member of members) {
    output.set(member, offset);
    offset += member.length;
  }
  return output;
}

/** Decode gzip or ZIP input into named text/bytes entries with format hints. */
export function decompressCompressed(input, format) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (format === "gz" || /\.gz$/i.test(format)) {
    const text = strFromU8(gunzipAllMembers(bytes));
    const hint = baseFormatFromCompression(format);
    if (!hint) {
      throw new Error("Compressed input requires an explicit format in its file name.");
    }
    return [{ name: null, text, format: hint }];
  }

  return Object.entries(unzipSync(bytes))
    .filter(([name, value]) => !name.endsWith("/") && value && value.length)
    .map(([name, value]) => {
      const nested = compressedFormatFromName(name);
      if (isCompressedFormat(nested)) {
        return { name, bytes: value, format: nested };
      }
      const text = strFromU8(value);
      return { name, text, format: inferFormatFromName(name) };
    })
    .filter((entry) => entry.format);
}

/** Parse VCF GT calls into per-sample variant profiles and preserve VCF provenance. 
 *  Returns: samples, data type string "variants", VCF as format
*/
export function parseVcf(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const header = lines.filter((line) => line.startsWith("#")).join("\n");
  const parser = new VCFParser({ header, strict: true });
  const samples = parser.samples.map((id) => ({ id, variants: [] }));
  validateSamples(samples);
  const records = lines.filter((item) => !item.startsWith("#"));

  for (const line of records) {
    if (line.split("\t").length !== samples.length + 9) {
      throw new Error("VCF sample column count does not match the header.");
    }

    const variant = parser.parseLine(line);
    if (!variant.FORMAT?.split(":").includes("GT")) {
      throw new Error("Every VCF record must contain GT calls.");
    }

    const genotypes = variant.GENOTYPES();
    for (const sample of samples) {
      const genotype = genotypes[sample.id];

      if (!genotype) {
        sample.variants.push(null);
        continue;
      }

      const alleles = genotype.split(/[|/]/);
      if (alleles.some((allele) => allele !== "." && (!/^\d+$/.test(allele) || Number(allele) > (variant.ALT?.length ?? 0)))) {
        throw new Error(`Invalid GT call for ${sample.id} at ${variant.CHROM}:${variant.POS}.`);
      }

      if (alleles.includes(".")) {
        sample.variants.push(null);
        continue;
      }

      sample.variants.push(alleles.map(Number).sort((a, b) => a - b).join("/"));
    }
  }
  if (!samples[0].variants.length) {
    throw new Error("VCF has no variant records.");
  }
  return { samples, kind: "variants", sourceFormat: "vcf" };
}

/** Parse and normalize JSON matrix input, including similarity and custom-metric metadata. */
export function parseDistanceMatrix(input) {
  const data = typeof input === "string" ? JSON.parse(input) : input;
  if (!data || !Array.isArray(data.ids)) {
    throw new Error("Distance JSON requires ids and matrix arrays.");
  }
  const samples = data.ids.map((id) => ({ id }));
  validateSamples(samples);
  const n = samples.length;

  if (!Array.isArray(data.matrix) || data.matrix.length !== n || data.matrix.some((row) => !Array.isArray(row) || row.length !== n)) {
    throw new Error("Distance matrix must be square and match the IDs.");
  }
  // The diagonal determines the input convention before values are normalized internally.
  const diagonalType = data.matrix.every((row, index) => row[index] === 0) ? "distance"
    : data.matrix.every((row, index) => row[index] === 1) ? "similarity"
    : null;

  if (!diagonalType) { // confirm that matrices have valid main diagonals 
    throw new Error("Matrix diagonal must contain only zeros (dissimilarity) or only ones (similarity).");
  }

  const title = data.title?.trim() ?? "";
  const unit = data.unit?.trim() ?? "";

  const offDiagonal = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      offDiagonal.push(data.matrix[i][j]);
    }
  }

  // Matrix class controls count/proportion normalization; mixed values retain the custom metric.
  const matrixClass = diagonalType === "distance" && offDiagonal.every((value) => Number.isInteger(value) && value >= 0) ? "integer" // integer matrices have an all-0 main diagonal and off-diagnonal values >= 0
    : offDiagonal.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1) ? "proportion" // proportion matrices have either main diagonal and off-diagonal values 0 <= n <= 1
    : "mixed"; // if neither of the others match, assume custom distance metric (mixed)

  // Store every accepted matrix as dissimilarity; similarity and mixed inputs are normalized at this boundary.
  const matrix = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    matrix[i * n + i] = 0; // dissimilarity main diagonal
    for (let j = i + 1; j < n; j++) {
      const value = data.matrix[i][j];

      if (typeof value !== "number" || value < 0 || (diagonalType === "similarity" && value > 1)) { // similarity matrices must only contain proportions
        throw new Error(diagonalType === "similarity" ? "Similarity values must be numbers between 0 and 1." : "Distance values must be nonnegative numbers.");
      }
      
      const distance = (matrixClass === "mixed") ? value : (matrixType === "similarity") ? (1 - value) : value; // convert to dissimilarity value if necessary
      matrix[i * n + j] = distance;
      matrix[j * n + i] = distance;
    }
  }
  return { samples, matrix, kind: "matrix", matrixType: "dissimilarity",
    inputMatrixType: matrixType === "mixed" || matrixClass === "mixed" ? "mixed" : matrixType, matrixClass,
    measure: {
      type: matrixType === "similarity" && matrixClass !== "mixed" ? "similarity" : "distance",
      title: title || (matrixType === "similarity" && matrixClass !== "mixed" ? "Similarity" : "Distance"),
      unit,
    },
    canShowMutationCounts: false,
  };
}

/** Select CSV versus TSV parsing from the first metadata line. */
export function parseMetadataText(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  return (firstLine.includes("\t") ? tsvParse : csvParse)(text.replace(/^\uFEFF/, ""));
}

/** Score candidate metadata columns by the number of matching sample IDs. */
function scoreColumns(columns, rows, sampleIds) {
  const ids = new Set(sampleIds.map((id) => String(id)));
  return columns.map((column, index) => ({ column, index, matches: rows.reduce((count, row) => count + (ids.has(String(row[column])) ? 1 : 0), 0) }));
}

/** Return plausible metadata ID columns in match-count and source-order priority. */
export function findMetadataIdColumnsFromRows(rows, sampleIds) {
  // return potential ID columns sorted by number of matches, then by column order
  return scoreColumns(rows.columns, rows, sampleIds)
    .filter((entry) => entry.matches > 0)
    .sort((a, b) => b.matches - a.matches || a.index - b.index)
    .map((entry) => entry.column);
}

/** Detect plausible metadata ID columns directly from CSV/TSV text. */
export function findMetadataIdColumns(text, sampleIds = []) {
  return findMetadataIdColumnsFromRows(parseMetadataText(text), sampleIds);
}

/** Normalize object rows to `{id, ...attributes}` using matching sample IDs. */
export function normalizeMetadataRows(rows, sampleIds, idColumn) {
  if (!rows.length) {
    return [];
  }

  const scores = scoreColumns([...new Set(rows.flatMap((row) => Object.keys(row)))], rows, sampleIds);
  const selected = idColumn ? scores.find((entry) => entry.column === idColumn) : scores.filter((entry) => entry.matches > 0).sort((a, b) => b.matches - a.matches || a.index - b.index)[0]; // detect matches to sample IDs

  if (!selected || (!idColumn && selected.matches === 0)) {
    throw new Error("Metadata must contain a column matching loaded sample IDs.");
  }

  if (!idColumn) {
    const tied = scores.filter((entry) => (entry.matches === selected.matches) && (entry.matches > 0)); // check for tied sample ID columns
    if (tied.length > 1) {
      throw new Error(`Choose one sample ID column from: ${tied.map((entry) => entry.column).join(", ")}.`);
    }
  }

  return rows.map((row) => {
    const { [selected.column]: value, ...attributes } = row;
    return { id: String(value), ...attributes };
  });
}

/** Parse tabular metadata, choose its ID column, and coerce numeric values. */
export function parseMetadata(text, { idColumn, sampleIds = [] } = {}) {
  const rows = parseMetadataText(text);
  const idColumns = findMetadataIdColumnsFromRows(rows, sampleIds);

  if (!idColumns.length) {
    throw new Error("Metadata must contain a column matching loaded sample IDs.");
  }

  const id = idColumn ?? idColumns[0];
  if (!id || !idColumns.includes(id)) {
    throw new Error(`Choose one sample ID column from: ${idColumns.join(", ")}.`);
  }

  const columns = rows.columns.filter((column) => column !== id);
  const normalized = rows.map((row) => ({ id: row[id], ...Object.fromEntries(columns.map((column) => [column, row[column]]))}));
  validateSamples(normalized);

  return normalized.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    const numeric = Number(value);
    return [key, key !== "id" && !isDateValue(value) && value.trim() && Number.isFinite(numeric) ? numeric : value];
  })));
}

/** Combine source-local matrices into a block-diagonal matrix with connectivity masks. */
export function combineDistanceDatasets(datasets) {
  for (const dataset of datasets) {
    const n = dataset.samples?.length ?? 0;
    if (!dataset.matrix || dataset.matrix.length !== n * n) {
      throw new Error("Combined datasets require finite nonnegative distance matrices.");
    }
  }

  const sampleIdMaps = datasets.map((dataset, sourceIndex) => {
    const ids = new Map();
    for (const sample of dataset.samples) {
      if (ids.has(sample.id)) {
        throw new Error("Each combined dataset source must have unique sample IDs.");
      }
      ids.set(sample.id, `${sourceIndex + 1}::${sample.id}`);
    }
    return ids;
  });

  const samples = datasets.flatMap((dataset, sourceIndex) => dataset.samples.map((sample) => ({
    ...sample,
    id: sampleIdMaps[sourceIndex].get(sample.id),
    originalId: sample.id,
    sourceIndex,
  })));
  const size = samples.length;

  // Only within-source blocks are connected; the resulting forest must stay disconnected across sources. Disconnected cross-source pairs have a harmless numeric placeholder in
  // matrix and are represented explicitly by connectivityMatrix. This keeps the exported result safe to serialize (no Infinity -> JSON null coercion).

  const matrix = new Float64Array(size * size);
  const connectivityMatrix = new Uint8Array(size * size);
  const hasDifferenceCounts = datasets.every((dataset) => dataset.differenceCountMatrix);
  const hasMutationCounts = datasets.every((dataset) => dataset.mutationMatrix);
  const differenceCountMatrix = hasDifferenceCounts ? new Float64Array(size * size) : null;
  const mutationMatrix = hasMutationCounts ? new Float64Array(size * size) : null;

  let offset = 0;
  for (const dataset of datasets) {
    const count = dataset.samples.length;

    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        const index = (offset + row) * size + offset + column;
        matrix[index] = dataset.matrix[row * count + column];
        connectivityMatrix[index] = 1;

        if (differenceCountMatrix) {
          differenceCountMatrix[index] = dataset.differenceCountMatrix[row * count + column];
        }

        if (mutationMatrix) {
          mutationMatrix[index] = dataset.mutationMatrix[row * count + column];
        }
      }
    }
    offset += count;
  }

  return {
    samples, matrix,  connectivityMatrix,
    ...(differenceCountMatrix ? { differenceCountMatrix, canShowDifferenceCounts: true } : {}),
    ...(mutationMatrix ? { mutationMatrix, canShowMutationCounts: true } : {}),
    kind: "matrix", matrixType: "dissimilarity", combined: true, sampleIdMaps
  };
}

/** Merge metadata by ID while rejecting conflicting nonempty attributes. */
function mergeMetadataRow(merged, row) {
  if (!merged.has(row.id)) {
    merged.set(row.id, { ...row });
    return;
  }

  const target = merged.get(row.id);

  for (const [key, value] of Object.entries(row)) {
    if (key === "id" || value === undefined || value === "") {
      continue;
    }

    if ((target[key] !== undefined) && (target[key] !== "") && (String(target[key]) !== String(value))) {
      throw new Error(`Conflicting metadata value for ${row.id}.${key}.`);
    }

    target[key] = value;
  }
}

/** Normalize and merge metadata from one or many source/table descriptor shapes. */
export function combineMetadataRows(sources, metadataSources = null, sampleIdsOverride = null, sampleIdMaps = null) {
  const normalizeInput = (input, sampleIds) => { 
    if (Array.isArray(input)) {
      const isRows = input.length && input.every((row) => row && (typeof row === "object") && (!Array.isArray(row)) && (row.data === undefined)); // check that rows are defined as such
      if (isRows) {
        return normalizeMetadataRows(input, sampleIds);
      }

      return input.flatMap((table) => { 
        if (table?.data === undefined) {
          return normalizeMetadataRows(table, sampleIds);
        }

        if (Array.isArray(table.data)) {
          return normalizeMetadataRows(table.data, sampleIds);
        }

        return parseMetadata(table.data, { sampleIds });
      });
    }

    if (input?.data !== undefined) {
      if (Array.isArray(input.data)) {
        return normalizeMetadataRows(input.data, sampleIds);
      }
      return parseMetadata(input.data, { sampleIds });
    }

    return parseMetadata(input, { sampleIds });
  };

  if (sampleIdMaps) {
    const merged = new Map();
    const perSourceInputs = Array.isArray(metadataSources) && (metadataSources.length === sources.length) && metadataSources.every((value) => Array.isArray(value));

    sources.forEach((source, sourceIndex) => {
      const originalIds = source.samples?.map((sample) => sample.id) ?? [];
      const input = metadataSources === null ? source.metadata 
        : perSourceInputs ? metadataSources[sourceIndex] 
        : metadataSources;

      for (const row of normalizeInput(input, originalIds)) {
        const id = sampleIdMaps[sourceIndex].get(row.id);
        if (!id) {
          continue;
        }
        mergeMetadataRow(merged, { ...row, id });
      }
    });
    return [...merged.values()];
  }

  const merged = new Map();
  const sampleIds = sampleIdsOverride ?? sources.flatMap((source) => source.samples?.map((sample) => sample.id) ?? []);
  const rawInputs = metadataSources ?? sources.map((source) => source.metadata).filter((value) => value !== undefined);

  const inputs = Array.isArray(rawInputs) && rawInputs.length && rawInputs.every((value) => value && typeof value === "object" && !Array.isArray(value) && value.data === undefined) 
    ? [rawInputs] : rawInputs;

  for (const input of inputs) {
    for (const row of normalizeInput(input, sampleIds)) {
      mergeMetadataRow(merged, row);
    }
  }
  return [...merged.values()];
}

const MAX_DECOMPRESSION_DEPTH = 4;

/*
function: detect and retrieve one parsed dataset object, recurses if the object is compressed
returns: list of samples, "kind" of dataset
*/
/** Parse plain or recursively compressed input, enforcing one dataset per archive. */
export function parseDataset(input, format, options = {}, depth = 0) {
  if (isCompressedFormat(format)) {
    if (depth >= MAX_DECOMPRESSION_DEPTH) { // prevent excess decompression (beyond one level)
      throw new Error("Compressed input nesting is too deep.");
    }
    // Compression hints come from the descriptor/extension, not from inspecting text content.
    const entries = decompressCompressed(input, format);

    if (entries.length !== 1) { // compressed folders must contain exactly one dataset
      throw new Error("Compressed archives must contain exactly one data file.");
    }

    const entry = entries[0];
    const hint = baseFormatFromCompression(format);
    const entryBase = baseFormatFromCompression(entry.format) ?? entry.format;
    if (hint && entryBase !== hint) { // expected format must match actual format
      throw new Error("Compressed input must contain exactly one parsable file.");
    }
    return (entry.bytes !== undefined) ? parseDataset(entry.bytes, entry.format, options, depth + 1) : parseDataset(entry.text, entry.format, options, depth + 1);
  }

  if (format === "fasta") {
    return parseFasta(input);
  }
  if (format === "vcf") {
    return parseVcf(input);
  }
  if (format === "matrix") {
    return parseDistanceMatrix(input);
  }
  throw new Error(`Unsupported input format: ${format}.`);
}
