/** Create the palette state adapter used by metadata coloring controls. */
export function createPaletteController({ root, find, control, d3, isMissing, isDateValue, missingColor, getMetadata, getSampleIds, setColorField, setColorScale, onChange }) {
  const paletteStops = (scope = root) => [...scope.querySelectorAll("[data-palette-stop]")];
  const paletteColors = () => paletteStops().map((input) => input.value);

  function updatePaletteStopButtons() {
    const count = paletteStops().length;
    const maximum = Number(control("max-colors").value);

    find('[data-action="palette-add"]').disabled = count >= maximum;
    find('[data-action="palette-remove"]').disabled = count <= 2;
    find("[data-palette-gradient]").style.background = `linear-gradient(to right, ${paletteColors().join(", ")})`;
  }

  function getPaletteInterpolator() {
    return d3.interpolateRgbBasis(paletteColors());
  }

  /** Infer continuous/date versus categorical coloring from the current metadata. */
  function updateColorScale() {
    const field = control("color").value;
    setColorField(field);
    if (!field) {
      setColorScale(null);
      return;
    }

    const paletteInterpolator = getPaletteInterpolator();
    const metadata = getMetadata();
    const sampleIds = getSampleIds();
    const metadataMap = new Map(metadata.map((row) => [row.id, row]));
    const values = sampleIds.map((id) => metadataMap.get(id)?.[field]);
    const observed = values.filter((value) => !isMissing(value));
    const dateValues = observed.length > 0 && observed.every(isDateValue);
    
    const continuousValues = observed.map((value) => {
      if (dateValues) {
        if (value instanceof Date) {
          return value.getTime();
        }
        return Date.parse(value);
      }

      if (typeof value === "number") {
        return value;
      }

      return Number(value);
    });

    const continuous = observed.length > 0 && (dateValues || continuousValues.every(Number.isFinite));
    if (continuous) {
      const [min, max] = d3.extent(continuousValues);
      let valueType = "numeric";
      if (dateValues) {
        valueType = "date";
      }
      setColorScale({
        type: "continuous", valueType, min, max,
        sortCategories: (a, b) => {
          const aMissing = isMissing(a), bMissing = isMissing(b);
          if (aMissing || bMissing) {
            return aMissing === bMissing ? 0 : aMissing ? 1 : -1;
          }

          const toNumber = (value) => dateValues ? (value instanceof Date ? value.getTime() : Date.parse(value)) : Number(value);
          return toNumber(a) - toNumber(b);
        },
        get: (value) => {
          if (isMissing(value)) {
            return missingColor;
          }

          let numeric;
          if (dateValues) {
            if (value instanceof Date) {
              numeric = value.getTime();
            } else {
              numeric = Date.parse(value);
            }
          } else {
            numeric = Number(value);
          }

          let position = 0.5;
          if (min !== max) {
            position = (numeric - min) / (max - min);
          }
          return paletteInterpolator(position);
        },
      });
      return;
    }
    const frequencies = new Map();
    for (const value of observed) {
      frequencies.set(String(value), (frequencies.get(String(value)) ?? 0) + 1);
    }

    const categories = [...frequencies].sort((a, b) => b[1] - a[1]).map(([value]) => value);
    const maxColors = Number(control("max-colors").value);
    const colors = new Map(categories.map((category, index) => {
      let position = 0;
      if (categories.length > 1) {
        position = Math.min(index, maxColors - 1) / (Math.min(categories.length, maxColors) - 1);
      }
      return [category, paletteInterpolator(position)];
    }));
    
    setColorScale({
      type: "categorical", categories,
      sortCategories: (a, b) => {
        const aIndex = isMissing(a) ? categories.length : categories.indexOf(String(a));
        const bIndex = isMissing(b) ? categories.length : categories.indexOf(String(b));
        return aIndex - bIndex;
      },
      get: (value) => {
        if (isMissing(value)) {
          return missingColor;
        }
        return colors.get(String(value)) ?? missingColor;
      },
      colors,
    });
  }

  function changePaletteStopCount(change) {
    const container = find("[data-palette-colors]");
    const inputs = paletteStops(container);
    const maximum = Number(control("max-colors").value);

    if (change > 0 && inputs.length < maximum) {
      const label = document.createElement("label");
      label.textContent = `Color ${inputs.length + 1}:`;

      const input = document.createElement("input");
      input.type = "color";
      input.dataset.paletteStop = String(inputs.length);
      input.value = inputs.at(-1).value;
      input.setAttribute("aria-label", `Palette color ${inputs.length + 1}`);
      
      label.append(input);
      container.append(label);
    } else if (change < 0 && inputs.length > 2) {
      inputs.at(-1).parentElement.remove();
    }

    updatePaletteStopButtons();
    updateColorScale();
    onChange();
  }

  return { paletteStops, paletteColors, updatePaletteStopButtons, updateColorScale, changePaletteStopCount, getPaletteInterpolator };
}
