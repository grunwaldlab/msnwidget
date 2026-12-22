const FORMAT_EXTENSIONS = {
  fasta: [".fa", ".fas", ".fasta", ".fna", ".seq", ".mfa", ".afa"],
  vcf: [".vcf"],
  matrix: [".json", ".matrix"],
};

const SOURCE_FIELDS = { fasta: "fasta", vcf: "vcf", matrix: "distanceMatrix" };
export const SUPPORTED_EXTENSIONS = [...Object.values(FORMAT_EXTENSIONS).flat(), ...Object.values(FORMAT_EXTENSIONS).flat().flatMap((extension) => [`${extension}.gz`, `${extension}.zip`]),".zip"];

/** Infer a plain dataset format from a filename or extension-like string. */
export function inferFormatFromName(name) {
  const lower = String(name ?? "").toLowerCase();
  for (const [format, extensions] of Object.entries(FORMAT_EXTENSIONS)) {
    if (extensions.some((extension) => lower.endsWith(extension))) { 
      return format;
    }
  }
  return null;
}

/** Report whether a format token denotes gzip or ZIP input. */
export function isCompressedFormat(format) {
  return format === "zip" || format === "gz" || /\.gz$/i.test(format) || /\.zip$/i.test(format);
}

/** Remove a compression suffix, returning the underlying format token. */
export function baseFormatFromCompression(format) {
  if (/\.gz$/i.test(format)) {
    return format.slice(0, -3);
  }
  if (/\.zip$/i.test(format)) {
    return format.slice(0, -4);
  }
  return null;
}

/** Derive the compressed format token, retaining a known base format when possible. */
export function compressedFormatFromName(name) {
  const lower = String(name ?? "").toLowerCase();
  const base = inferFormatFromName(lower.replace(/\.(gz|zip)$/i, ""));
  if (/\.gz$/i.test(lower)) {
    return base ? `${base}.gz` : "gz";
  }
  if (/\.zip$/i.test(lower)) {
    return base ? `${base}.zip` : "zip";
  }
  return null;
}

/** Map gzip/ZIP compression to the source property consumed by the loader. */
function compressedField(format, base) {
  if (/\.gz$/i.test(format)) {
    if (base === "fasta") {
        return "compressedFasta";
    }
    if (base === "vcf") {
        return "compressedVcf";
    }
  }
  return "compressedArchive";
}

export function detectFileFormat(name) {
  const format = compressedFormatFromName(name); // check the name of the file for a compressed format
  if (format) { // if the format is compressed, return that format, the format it is compressed from, that it is compressed, and the compressed type
    let baseFormat = baseFormatFromCompression(format);
    return { format, baseFormat, compressed: true, field: compressedField(format, baseFormat) };
  }
  
  const plain = inferFormatFromName(name); // otherwise, return the non-compressed format (extension-only detection)
  if (!plain) return null;
  return { format: plain, baseFormat: plain, compressed: false, field: SOURCE_FIELDS[plain] };
}
