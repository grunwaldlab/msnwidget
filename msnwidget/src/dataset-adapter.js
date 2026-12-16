const COMPRESSED_FILE_FORMATS = [
  { suffix: ".vcf.gz", format: "vcf.gz", field: "compressedVcf" },
  { suffix: ".fasta.gz", format: "fasta.gz", field: "compressedFasta" },
  { suffix: ".fa.gz", format: "fasta.gz", field: "compressedFasta" },
  { suffix: ".fas.gz", format: "fasta.gz", field: "compressedFasta" },
  { suffix: ".fna.gz", format: "fasta.gz", field: "compressedFasta" },
  { suffix: ".zip", format: "zip", field: "compressedArchive" },
];
const PLAIN_FILE_FORMATS = [
  { suffix: ".vcf", field: "vcf" },
  { suffix: ".json", field: "distanceMatrix" },
  { pattern: /\.(fa|fas|fasta|fna)$/, field: "fasta" },
];

export function detectCompressedFile(fileName) {
  return COMPRESSED_FILE_FORMATS.find(({ suffix }) => fileName.endsWith(suffix)) ?? null;
}

export function sourceFromFile(name, fileName, text, bytes, compressed) {
  const source = { name };
  if (compressed) {
    source[compressed.field] = bytes;
    source.compressedFormat = compressed.format;
    return source;
  }
  const plain = PLAIN_FILE_FORMATS.find(({ suffix, pattern }) => suffix ? fileName.endsWith(suffix) : pattern.test(fileName));
  if (!plain) {
    throw new Error("Supported files are FASTA, compressed FASTA, VCF, VCF.GZ, ZIP containing one FASTA or VCF, and distance JSON.");
  }
  source[plain.field] = text;
  return source;
}

export function datasetPartToSource(part) {
  if (part.compressedVcf !== undefined) {
    return { input: part.compressedVcf, format: part.compressedFormat, metadata: part.metadata };
  }
  if (part.compressedFasta !== undefined) {
    return { input: part.compressedFasta, format: part.compressedFormat, metadata: part.metadata };
  }
  if (part.compressedArchive !== undefined) {
    return { input: part.compressedArchive, format: part.compressedFormat, metadata: part.metadata };
  }
  if (part.fasta !== undefined) {
    return { input: part.fasta, format: "fasta", metadata: part.metadata };
  }
  if (part.vcf !== undefined) {
    return { input: part.vcf, format: "vcf", metadata: part.metadata };
  }
  if (part.distanceMatrix !== undefined) {
    let input = part.distanceMatrix;
    if (typeof input !== "string") {
      input = JSON.stringify(input);
    }
    return { input, format: "matrix", metadata: part.metadata };
  }
  return { input: part, metadata: part.metadata };
}

export function addSourceToPayload(source, payload) {
  if (source.compressedVcf !== undefined || source.compressedFasta !== undefined || source.compressedArchive !== undefined) {
    Object.assign(payload, { bytes: source.compressedVcf ?? source.compressedFasta ?? source.compressedArchive, format: source.compressedFormat });
  } else if (source.fasta !== undefined) {
    Object.assign(payload, { text: source.fasta, format: "fasta" });
  } else if (source.vcf !== undefined) {
    Object.assign(payload, { text: source.vcf, format: "vcf" });
  } else if (source.distanceMatrix !== undefined) {
    let text = source.distanceMatrix;
    if (typeof text !== "string") {
      text = JSON.stringify(text);
    }
    Object.assign(payload, { text, format: "matrix" });
  } else if (source.samples) {
    payload.dataset = source;
  } else {
    throw new Error("Dataset requires fasta, vcf, or distanceMatrix.");
  }
}
