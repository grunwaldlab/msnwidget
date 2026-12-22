import { findMetadataIdColumnsFromRows, normalizeMetadataRows, parseMetadata, parseMetadataText } from "./parsers.js";

const isMissing = (value) => value === undefined || value === null || value === "";

/** Owns metadata tables and the controls that select and filter them. */
export function createMetadataController(context) {
  // Context supplies controls, source identity, and refresh callbacks; table state stays local to this controller.
  let metadata = [];
  let metadataTables = [];
  let groupChoices = [];

  /** Normalize a metadata table descriptor, optionally deferring ID detection for uploads. */
  function createMetadataTable(name, data, idColumn, deferIdDetection = false) {
    if (typeof data !== "string") {
      return { name, rows: data };
    }
    // Uploaded tables may arrive before sample IDs; defer column matching until the dataset load completes.
    if (deferIdDetection) {
      return { name, raw: data, idColumns: [], idColumn: idColumn ?? null, rows: [] };
    }

    const idColumns = findMetadataIdColumnsFromRows(parseMetadataText(data), context.getSampleIds());

    if (!idColumns.length) {
      if (!context.getSampleIds().length) {
        return { name, raw: data, idColumns: [], idColumn: null, rows: [] };
      }
      throw new Error("Metadata must contain a column matching loaded sample IDs.");
    }

    const selectedIdColumn = idColumn && idColumns.includes(idColumn) ? idColumn : idColumns[0];
    return { name, raw: data, idColumns, idColumn: selectedIdColumn, rows: parseMetadata(data, { idColumn: selectedIdColumn, sampleIds: context.getSampleIds() }) };
  }

  /** Resolve source metadata shapes into cached table descriptors for a load. */
  function tablesForSource(source, preserveMetadata) {
    let tables = preserveMetadata ? metadataTables : (context.metadataByDataset.get(source) ?? []);

    if (!preserveMetadata && !context.metadataByDataset.has(source) && source.metadata?.length) {
      const separateRows = Array.isArray(source.metadata) && source.metadata.length && source.metadata.every((table) => Array.isArray(table));
      
      if (source.metadata[0]?.data !== undefined) {
        tables = source.metadata.map((table) => createMetadataTable(table.name ?? "Metadata", table.data, table.idColumn, true));
      } else if (separateRows) {
        tables = source.metadata.map((rows, index) => ({ name: `Metadata ${index + 1}`, rows }));
      } else {
        tables = [createMetadataTable("Sample metadata", source.metadata, source.metadataIdColumn)];
      }
    }

    if (!preserveMetadata && Array.isArray(source.datasets)) {
      tables = [{ name: "Combined metadata", rows: [] }];
    }
    return tables;
  }

  /** Return sample IDs matching the selected metadata group, or undefined for all. */
  function getGroupSampleIds() {
    const choice = groupChoices[Number(context.control("group-value").value)];
    if (!context.control("group-by").value || !context.control("group-value").value || !choice) {
      return undefined;
    }

    const records = new Map(metadata.map((row) => [row.id, row]));
    return context.getSampleIds().filter((id) => {
      const value = records.get(id)?.[context.control("group-by").value];
      return choice.missing ? isMissing(value) : String(value) === choice.value;
    });
  }

  /** Synchronize the ID-column selector with the active metadata table. */
  function updateMetadataIdColumnControl() {
    const select = context.control("metadata-id-column");
    const table = metadataTables[Number(context.control("metadata-table").value)];
    select.replaceChildren();

    if (!table?.idColumns?.length) {
      // Record-shaped metadata has no selectable text ID column, so expose a disabled fallback.
      select.add(new Option(table ? "Provided as records" : "No metadata loaded", ""));
      select.disabled = true;
      return;
    }

    table.idColumns.forEach((column) => select.add(new Option(column, column)));
    select.value = table.idColumn;
    select.disabled = false;
  }

  /** Reparse deferred tables and refresh table/ID controls after dataset changes. */
  function updateMetadataControls() {
    metadataTables = metadataTables.map((table) => {
      if (!table.raw) {
        return table;
      }
      const idColumns = findMetadataIdColumnsFromRows(parseMetadataText(table.raw), context.getSampleIds());
      if (!idColumns.length) return { ...table, idColumns: [], idColumn: null, rows: [] };
      const idColumn = idColumns.includes(table.idColumn) ? table.idColumn : idColumns[0];
      return { ...table, idColumns, idColumn, rows: parseMetadata(table.raw, { idColumn, sampleIds: context.getSampleIds() }) };
    });

    const previous = context.control("metadata-table").value;
    context.control("metadata-table").replaceChildren(new Option("No metadata", ""));
    metadataTables.forEach((table, index) => context.control("metadata-table").add(new Option(table.name, String(index))));
    if (metadataTables[Number(previous)]) {
      context.control("metadata-table").value = previous;
    }

    updateMetadataIdColumnControl();
    context.updateAvailability();
  }

  /** Rebuild group choices and counts from the currently selected metadata field. */
  function updateGroupValues(previous = "") {
    const field = context.control("group-by").value;
    const select = context.control("group-value");
    select.replaceChildren(new Option("All groups", ""));
    groupChoices = [];

    if (field) {
      const records = new Map(metadata.map((row) => [row.id, row]));
      for (const id of context.getSampleIds()) {
        const value = records.get(id)?.[field];
        const missing = isMissing(value), key = missing ? null : String(value);
        const group = groupChoices.find((choice) => choice.missing === missing && choice.value === key);

        if (group) {
          group.count++;
        } else {
          groupChoices.push({ value: key, missing, count: 1 });
        }
      }
      groupChoices.sort((a, b) => b.count - a.count || String(a.value ?? "").localeCompare(String(b.value ?? "")));
      groupChoices.forEach((choice, index) => select.add(new Option(choice.missing ? "Missing" : choice.value, String(index))));
    }

    select.disabled = !field;
    select.value = groupChoices[Number(previous)] ? previous : "";
  }

  /** Recompute available color, label, and grouping fields without losing valid selections. */
  function updateFields() {
    const fields = [...new Set(metadata.flatMap((row) => Object.keys(row)))].filter((key) => key !== "id"); // detect metadata columns that are not an ID column
    const oldColor = context.control("color").value, oldLabel = context.control("label").value;
    const oldGroup = context.control("group-by").value, oldGroupValue = context.control("group-value").value;

    context.control("color").replaceChildren(new Option("Single color", ""));
    context.control("label").replaceChildren(new Option("Sample / cluster ID", "id"), new Option("No labels", "none"));
    context.control("group-by").replaceChildren(new Option("All samples", ""));

    fields.forEach((field) => context.control("label").add(new Option(field, field)));
    fields.forEach((field) => context.control("group-by").add(new Option(field, field)));
    fields.forEach((field) => context.control("color").add(new Option(field, field)));

    context.control("color").value = fields.includes(oldColor) ? oldColor 
      : fields.includes(context.options.colorBy ?? "population") ? context.options.colorBy ?? "population" 
      : fields[0] ?? "";
    context.control("label").value = fields.includes(oldLabel) || ["id", "none"].includes(oldLabel) ? oldLabel : "id";
    context.control("group-by").value = fields.includes(oldGroup) ? oldGroup : "";
    
    updateGroupValues(oldGroupValue);
    context.updateColorScale();
  }

  /** Commit loaded metadata and propagate normalized records into network nodes. */
  function setLoaded({ source, tables, rows, activeTable, sampleIds }) {
    metadataTables = tables.map((table) => ({ ...table, rows: table.rows?.length 
      ? normalizeMetadataRows(table.rows.flatMap((row) => Array.isArray(row) ? row : [row]), sampleIds) : table.rows }));

    metadata = rows;
    context.metadataByDataset.set(source, metadataTables);
    context.metadataSelectionByDataset.set(source, metadata.length ? activeTable : "");
    context.control("metadata-table").value = activeTable;
    updateMetadataControls();

    context.control("metadata-table").value = activeTable;
    metadata = metadataTables[Number(activeTable)]?.rows ?? rows;
    context.updateNodeMetadata(metadata);
    updateFields();
  }

  /** Replace or overlay metadata, updating source caches and triggering the view refresh. */
  function setMetadata(rows, { replaceTable = true, idColumn } = {}) {
    const parsed = typeof rows === "string" ? parseMetadata(rows, { idColumn, sampleIds: context.getSampleIds() }) : rows;

    if (!Array.isArray(parsed) || parsed.some((row) => !row.id) || new Set(parsed.map((row) => row.id)).size !== parsed.length) {
      throw new Error("Metadata needs unique string IDs.");
    }
    if (parsed.length && !parsed.some((row) => context.getSampleIds().includes(row.id))) {
      throw new Error("At least one metadata ID must match a sample ID in the dataset.");
    }

    if (replaceTable) {
      const activeIndex = Number(context.control("metadata-table").value);
      metadataTables = metadataTables.length && metadataTables[activeIndex] ? metadataTables.map((table, index) => index === activeIndex ? { ...table, rows: parsed } : table) : parsed.length ? [{ name: "Sample metadata", rows: parsed }] : [];
      updateMetadataControls();
      context.control("metadata-table").value = metadataTables.length ? String(Math.min(activeIndex, metadataTables.length - 1)) : "";
    }

    metadata = parsed;
    context.updateNodeMetadata(parsed);
    context.getStats().unmatchedMetadata = parsed.filter((row) => !context.getSampleIds().includes(row.id)).map((row) => row.id);
    const source = context.getCurrentSource();

    if (source) {
      source.metadata = parsed;
      context.metadataByDataset.set(source, metadataTables);
      context.metadataSelectionByDataset.set(source, context.control("metadata-table").value);
    }

    updateFields();
    context.updateAvailability();
    if (context.control("group-by").value && context.control("group-value").value !== "") return context.load(source, { preserveMetadata: true });
    context.render();
  }

  return {
    createMetadataTable, tablesForSource, setLoaded, setMetadata, updateMetadataControls,
    updateMetadataIdColumnControl, updateFields, updateGroupValues, getGroupSampleIds,
    getMetadata: () => metadata, getMetadataTables: () => metadataTables, getGroupChoices: () => groupChoices,
    appendTable: (table) => { metadataTables.push(table); },
  };
}
