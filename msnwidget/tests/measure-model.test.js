import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultMeasureForDisplay,
  displayValue,
  edgeDisplayModes,
  normalizeEdgeDisplay,
  titleChoices,
} from "../src/measure-model.js";

test("measure model keeps edge display modes and similarity conversion consistent", () => {
  assert.equal(normalizeEdgeDisplay("mutations"), "mutation");
  assert.equal(normalizeEdgeDisplay("distance"), null);
  assert.deepEqual(edgeDisplayModes({ sequence: true, canShowMutationCounts: true }).map((mode) => mode.value), ["similarity", "dissimilarity", "mutation"]);
  assert.equal(displayValue(0.2, "similarity"), 0.8);
  assert.ok(Math.abs(displayValue(0.8, "similarity") - 0.2) < 1e-12);
});

test("measure titles follow the selected edge display mode", () => {
  const activeMeasure = { mode: "proportion", type: "distance", unit: "proportion" };
  assert.equal(defaultMeasureForDisplay({ activeMeasure, edgeDisplay: "similarity", sequenceKind: "alignment" }).title, "Similarity");
  assert.equal(defaultMeasureForDisplay({ activeMeasure, edgeDisplay: "dissimilarity", sequenceKind: "alignment" }).title, "Proportion distance");
  assert.equal(defaultMeasureForDisplay({ activeMeasure, edgeDisplay: "mutation", sequenceKind: "alignment" }).title, "Base difference");
  assert.ok(titleChoices({ activeMeasure, edgeDisplay: "mutation", sequenceKind: "alignment" }).includes("Custom"));
});
