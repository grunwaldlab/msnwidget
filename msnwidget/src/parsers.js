import VCFParser from "@gmod/vcf";
import { csvParse, tsvParse } from "d3";
import { Gunzip, gunzipSync, strFromU8, unzipSync } from "fflate";
import { isDateValue, validateSamples } from "./utils.js";

const BASES = new Set("ACGT");
const MISSING = /^[NRYWSKMBDHV?.-]$/;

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

const FASTA_EXTENSIONS = /\.(?:fa|fas|fasta|fna)$/i;
const VCF_EXTENSIONS = /\.vcf$/i;
const MATRIX_EXTENSIONS = /\.(?:json|matrix)$/i;

function inferFormatFromName(name) {
  if (FASTA_EXTENSIONS.test(name)) return "fasta";
  if (VCF_EXTENSIONS.test(name)) return "vcf";
  if (MATRIX_EXTENSIONS.test(name)) return "matrix";
  return null;
}

function inferFormatFromText(text) {
  const first = text.replace(/^\uFEFF/, "").split(/\r?\n/).find((line) => line.trim()) ?? "";
  if (first.startsWith(">")) return "fasta";
  if (first.startsWith("#")) return "vcf";
  return null;
}

export function inferFormat(name, text) {
  return inferFormatFromName(name ?? "") ?? inferFormatFromText(text ?? "");
}

function isCompressedFormat(format) {
  return format === "zip" || format === "gz" || /\.gz$/i.test(format) || /\.zip$/i.test(format);
}

function baseFormatFromCompression(format) {
  if (/\.gz$/i.test(format)) return format.slice(0, -3);
  if (/\.zip$/i.test(format)) return format.slice(0, -4);
  return null;
}

function compressedFormatFromName(name) {
  if (/\.gz$/i.test(name)) return `${inferFormatFromName(name.replace(/\.gz$/i, "")) ?? "gz"}.gz`;
  if (/\.zip$/i.test(name)) {
    const base = inferFormatFromName(name.replace(/\.zip$/i, ""));
    return base ? `${base}.zip` : "zip";
  }
  return null;
}

function gunzipAllMembers(bytes) {
  const memberOffsets = [0];
  const gunzip = new Gunzip(() => {});
  gunzip.onmember = (offset) => memberOffsets.push(offset);
  gunzip.push(bytes, true);

  // Keep the existing single-member decoder's validation behavior. Gunzip's
  // streaming API locates concatenated members, but does not itself report all
  // truncated streams as errors.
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

export function decompressCompressed(input, format) {
  if (!isCompressedFormat(format)) {
    throw new Error(`Unsupported compressed format: ${format}.`);
  }
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (format === "gz" || /\.gz$/i.test(format)) {
    const text = strFromU8(gunzipAllMembers(bytes));
    const hint = baseFormatFromCompression(format);
    return [{ name: null, text, format: hint ?? inferFormat(null, text) }];
  }
  return Object.entries(unzipSync(bytes))
    .filter(([name, value]) => !name.endsWith("/") && value && value.length)
    .map(([name, value]) => {
      const nested = compressedFormatFromName(name);
      if (isCompressedFormat(nested)) {
        return { name, bytes: value, format: nested };
      }
      const text = strFromU8(value);
      return { name, text, format: inferFormat(name, text) };
    })
    .filter((entry) => entry.format);
}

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
  const diagonalType = data.matrix.every((row, index) => row[index] === 0)
    ? "distance"
    : data.matrix.every((row, index) => row[index] === 1)
      ? "similarity"
      : null;
  if (!diagonalType) {
    throw new Error("Matrix diagonal must contain only zeros (dissimilarity) or only ones (similarity).");
  }
  const matrixType = data.type ?? diagonalType;
  if (!["distance", "similarity", "mixed"].includes(matrixType)) {
    throw new Error('Matrix type must be "distance", "similarity", or "mixed".');
  }
  if (matrixType !== "mixed" && matrixType !== diagonalType) {
    throw new Error(`Matrix type "${matrixType}" does not match its ${diagonalType} diagonal.`);
  }
  if (data.title !== undefined && typeof data.title !== "string") {
    throw new Error("Matrix title must be text.");
  }
  if (data.unit !== undefined && typeof data.unit !== "string") {
    throw new Error("Matrix unit must be text.");
  }
  const title = data.title?.trim() ?? "";
  const unit = data.unit?.trim() ?? "";
  if (title.length > 120 || /[\u0000-\u001f\u007f]/.test(title)) {
    throw new Error("Matrix title must be plain text of at most 120 characters.");
  }
  if (unit.length > 40 || /[\u0000-\u001f\u007f]/.test(unit)) {
    throw new Error("Matrix unit must be plain text of at most 40 characters.");
  }
  const offDiagonal = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      offDiagonal.push(data.matrix[i][j]);
    }
  }
  const matrixClass = diagonalType === "distance" && offDiagonal.every((value) => Number.isInteger(value) && value >= 0)
    ? "integer"
    : offDiagonal.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1)
      ? "proportion"
      : "mixed";
  if (matrixClass === "mixed" && matrixType !== "mixed" && diagonalType === "similarity" && offDiagonal.some((value) => value > 1)) {
    throw new Error('Custom similarity matrices with values above 1 must use type "mixed".');
  }
  const matrix = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    matrix[i * n + i] = 0;
    for (let j = i + 1; j < n; j++) {
      const value = data.matrix[i][j];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (matrixType === "similarity" && value > 1)) {
        throw new Error(matrixType === "similarity"
          ? "Similarity values in the upper triangle must be numbers between 0 and 1."
          : "Distance values in the upper triangle must be finite nonnegative numbers.");
      }
      const distance = matrixClass === "mixed" || matrixType === "mixed" ? value : matrixType === "similarity" ? 1 - value : value;
      matrix[i * n + j] = distance;
      matrix[j * n + i] = distance;
    }
  }
  return {
    samples,
    matrix,
    kind: "matrix",
    matrixType: "dissimilarity",
    inputMatrixType: matrixType === "mixed" || matrixClass === "mixed" ? "mixed" : matrixType,
    matrixClass,
    measure: {
      type: matrixType === "similarity" && matrixClass !== "mixed" ? "similarity" : "distance",
      title: title || (matrixType === "similarity" && matrixClass !== "mixed" ? "Similarity" : "Distance"),
      unit,
    },
    canShowMutationCounts: false,
  };
}

function parseMetadataText(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  return (firstLine.includes("\t") ? tsvParse : csvParse)(text.replace(/^\uFEFF/, ""));
}

function scoreColumns(columns, rows, sampleIds) {
  const ids = new Set(sampleIds.map((id) => String(id)));
  return columns.map((column, index) => ({ column, index, matches: rows.reduce((count, row) => count + (ids.has(String(row[column])) ? 1 : 0), 0) }));
}

function findMetadataIdColumnsFromRows(rows, sampleIds) {
  // return potential ID columns sorted by number of matches, then by column order
  return scoreColumns(rows.columns, rows, sampleIds)
    .filter((entry) => entry.matches > 0)
    .sort((a, b) => b.matches - a.matches || a.index - b.index)
    .map((entry) => entry.column);
}

export function findMetadataIdColumns(text, sampleIds = []) {
  return findMetadataIdColumnsFromRows(parseMetadataText(text), sampleIds);
}

export function normalizeMetadataRows(rows, sampleIds, idColumn) {
  if (!Array.isArray(rows)) {
    throw new Error("Metadata rows must be an array.");
  }
  if (!rows.length) {
    return [];
  }
  const scores = scoreColumns([...new Set(rows.flatMap((row) => Object.keys(row)))], rows, sampleIds);
  const selected = idColumn ? scores.find((entry) => entry.column === idColumn) : scores.filter((entry) => entry.matches > 0).sort((a, b) => b.matches - a.matches || a.index - b.index)[0];
  if (!selected || (!idColumn && selected.matches === 0)) {
    throw new Error("Metadata must contain a column matching loaded sample IDs.");
  }
  if (!idColumn) {
    const tied = scores.filter((entry) => entry.matches === selected.matches && entry.matches > 0);
    if (tied.length > 1) {
      throw new Error(`Choose one sample ID column from: ${tied.map((entry) => entry.column).join(", ")}.`);
    }
  }
  return rows.map((row) => {
    const { [selected.column]: value, ...attributes } = row;
    return { id: String(value), ...attributes };
  });
}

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

export function combineDistanceDatasets(datasets) {
  const kinds = new Set(datasets.map((dataset) => dataset.kind).filter(Boolean));
  if (kinds.size > 1) {
    throw new Error("Combined datasets must use the same data type: alignment, VCF, or matrix.");
  }
  if (kinds.has("matrix")) {
    const matrixClasses = new Set(datasets.map((dataset) => dataset.matrixClass).filter(Boolean));
    if (matrixClasses.size > 1) {
      throw new Error("Combined matrices must use the same matrix class: integer, proportion, or mixed.");
    }
  }
  for (const dataset of datasets) {
    const n = dataset.samples?.length ?? 0;
    if (!dataset.matrix || dataset.matrix.length !== n * n) {
      throw new Error("Combined datasets require finite nonnegative distance matrices.");
    }
    for (const value of dataset.matrix) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error("Combined datasets require finite nonnegative distance matrices.");
      }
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
  // Disconnected cross-source pairs have a harmless numeric placeholder in
  // matrix and are represented explicitly by connectivityMatrix. This keeps
  // the exported result safe to serialize (no Infinity -> JSON null coercion).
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
        if (differenceCountMatrix) differenceCountMatrix[index] = dataset.differenceCountMatrix[row * count + column];
        if (mutationMatrix) mutationMatrix[index] = dataset.mutationMatrix[row * count + column];
      }
    }
    offset += count;
  }
  return {
    samples,
    matrix,
    connectivityMatrix,
    ...(differenceCountMatrix ? { differenceCountMatrix, canShowDifferenceCounts: true } : {}),
    ...(mutationMatrix ? { mutationMatrix, canShowMutationCounts: true } : {}),
    kind: "matrix",
    matrixType: "dissimilarity",
    combined: true,
    sampleIdMaps,
  };
}

function mergeMetadataRow(merged, row) {
  if (!merged.has(row.id)) {
    merged.set(row.id, { ...row });
    return;
  }
  const target = merged.get(row.id);
  for (const [key, value] of Object.entries(row)) {
    if (key === "id" || value === undefined || value === "") continue;
    if (target[key] !== undefined && target[key] !== "" && String(target[key]) !== String(value)) {
      throw new Error(`Conflicting metadata value for ${row.id}.${key}.`);
    }
    target[key] = value;
  }
}

export function combineMetadataRows(sources, metadataSources = null, sampleIdsOverride = null, sampleIdMaps = null) {
  const normalizeInput = (input, sampleIds) => {
    if (input === undefined) {
      return [];
    }
    if (Array.isArray(input)) {
      const isRows = input.length && input.every((row) => row && typeof row === "object" && !Array.isArray(row) && row.data === undefined);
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
    const perSourceInputs = Array.isArray(metadataSources) && metadataSources.length === sources.length && metadataSources.every((value) => Array.isArray(value));
    sources.forEach((source, sourceIndex) => {
      const originalIds = source.samples?.map((sample) => sample.id) ?? [];
      const input = metadataSources === null ? source.metadata : perSourceInputs ? metadataSources[sourceIndex] : metadataSources;
      for (const row of normalizeInput(input, originalIds)) {
        const id = sampleIdMaps[sourceIndex].get(row.id);
        if (!id) continue;
        mergeMetadataRow(merged, { ...row, id });
      }
    });
    return [...merged.values()];
  }

  const merged = new Map();
  const sampleIds = sampleIdsOverride ?? sources.flatMap((source) => source.samples?.map((sample) => sample.id) ?? []);
  const rawInputs = metadataSources ?? sources.map((source) => source.metadata).filter((value) => value !== undefined);
  const inputs = Array.isArray(rawInputs) && rawInputs.length && rawInputs.every((value) => value && typeof value === "object" && !Array.isArray(value) && value.data === undefined) ? [rawInputs] : rawInputs;
  for (const input of inputs) {
    for (const row of normalizeInput(input, sampleIds)) {
      mergeMetadataRow(merged, row);
    }
  }
  return [...merged.values()];
}

const MAX_DECOMPRESSION_DEPTH = 4;

function compressionError(format) {
  if (format === "fasta.zip") return "ZIP archives must contain exactly one FASTA file.";
  if (format === "vcf.zip") return "ZIP archives must contain exactly one .vcf file.";
  if (format === "zip") return "ZIP archives must contain exactly one FASTA or VCF file.";
  return "Compressed input must contain exactly one parsable file.";
}

export function parseDataset(input, format, options = {}, depth = 0) {
  if (isCompressedFormat(format)) {
    if (depth >= MAX_DECOMPRESSION_DEPTH) {
      throw new Error("Compressed input nesting is too deep.");
    }
    const entries = decompressCompressed(input, format);
    if (entries.length !== 1) {
      throw new Error(compressionError(format));
    }
    const entry = entries[0];
    const hint = baseFormatFromCompression(format);
    const entryBase = baseFormatFromCompression(entry.format) ?? entry.format;
    if (hint && entryBase !== hint) {
      throw new Error(compressionError(format));
    }
    return entry.bytes !== undefined ? parseDataset(entry.bytes, entry.format, options, depth + 1) : parseDataset(entry.text, entry.format, options, depth + 1);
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
