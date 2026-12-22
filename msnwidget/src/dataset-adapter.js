import { detectFileFormat } from "./file-formats.js";

const FIELD_FORMATS = { fasta: "fasta", vcf: "vcf", distanceMatrix: "matrix" };
const COMPRESSED_FIELDS = ["compressedVcf", "compressedFasta", "compressedArchive"];

/** Build the widget source descriptor from file text or compressed bytes. */
export function sourceFromFile(name, fileName, text, bytes) {
  const detected = detectFileFormat(fileName); 
  if (!detected?.field) { 
    throw new Error("Supported files are FASTA, compressed FASTA, VCF, VCF.GZ, ZIP containing one FASTA or VCF, and distance JSON.");
  }
  const source = { name };
  if (detected.compressed) { // if compressed, handle as bytes
    source[detected.field] = bytes; 
    source.compressedFormat = detected.format;
  } else {
    source[detected.field] = text; // otherwise handle as text
  }
  return source;
}

/** Normalize the supported source property variants into parser input metadata. */
function resolveSource(source) { 
  const compressedField = COMPRESSED_FIELDS.find((field) => source[field] !== undefined);
  if (compressedField) {
    return { input: source[compressedField], format: source.compressedFormat, bytes: true };
  }
  const field = Object.keys(FIELD_FORMATS).find((key) => source[key] !== undefined);
  if (!field) {
    return null;
  }
  return {
    input: field === "distanceMatrix" && typeof source[field] !== "string" ? JSON.stringify(source[field]) : source[field],
    format: FIELD_FORMATS[field],
    bytes: false,
  };
}

/** Convert one combined-dataset part to the payload descriptor expected by the loader. */
export function datasetPartToSource(part) {
  const resolved = resolveSource(part);
  if (!resolved) { // a parsed dataset is already usable; only descriptor-shaped parts need parser input fields.
    return { input: part, metadata: part.metadata };
  }
  const { bytes, ...rest } = resolved;
  return { ...rest, metadata: part.metadata };
}

/** Attach a source descriptor to a payload without changing its text/bytes identity. */
export function addSourceToPayload(source, payload) {
  const resolved = resolveSource(source);
  if (resolved) {
    Object.assign(payload, resolved.bytes ? { bytes: resolved.input, format: resolved.format } : { text: resolved.input, format: resolved.format });
    return;
  }
  if (source.samples) { // in-memory parsed datasets bypass text/bytes parsing and remain attached as the dataset object.
    payload.dataset = source;
    return;
  }
  throw new Error("Dataset requires fasta, vcf, or distanceMatrix.");
}
