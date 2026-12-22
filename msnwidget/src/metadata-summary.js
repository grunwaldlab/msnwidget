// TODO: merge this into metadata-controller
import { isDateValue } from "./utils.js";

/** Summarize each non-ID field while preserving missing counts and value type. */
export function summarizeMetadata(records) {
  const keys = [...new Set(records.flatMap((row) => Object.keys(row)))].filter((key) => key !== "id");

  return Object.fromEntries(keys.map((key) => {
    const values = records.map((row) => row[key]).filter((v) => v !== undefined && v !== null && v !== "");
    const base = { count: values.length, missing: records.length - values.length };

    if (values.length && values.every(isDateValue)) { // handle date values specially
      const times = values.map((value) => value instanceof Date ? value.getTime() : Date.parse(value));
      return [key, { type: "date", ...base, min: new Date(Math.min(...times)).toISOString(), max: new Date(Math.max(...times)).toISOString() }];
    }

    if (values.length && values.every((v) => typeof v === "number" && Number.isFinite(v))) { // summary statistics for numeric values
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
      return [key, { type: "numeric", ...base, mean, variance: values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length }];
    }

    const counts = new Map();
    for (const value of values) {
      counts.set(String(value), (counts.get(String(value)) ?? 0) + 1);
    }
    return [key, { type: "categorical", ...base, proportions: Object.fromEntries([...counts].map(([value, count]) => [value, count / values.length])) }]; // calculate proportions for categorical data
  }));
}
