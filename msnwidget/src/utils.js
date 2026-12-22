/** Validate the shared sample descriptor shape and enforce unique string IDs. */
export function validateSamples(samples) {
  if (!Array.isArray(samples) || !samples.length) {
    throw new Error("At least one sample is required.");
  }
  const ids = new Set();
  for (const sample of samples) {
    if (typeof sample.id !== "string" || !sample.id.trim() || ids.has(sample.id)) {
      throw new Error("Sample IDs must be nonempty, unique strings.");
    }
    ids.add(sample.id);
  }
}

/** Recognize the date formats accepted by metadata classification and scales. */
export function isDateValue(value) {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime());
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:[Tt ][0-9:.+-]+Z?)?$/.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}
