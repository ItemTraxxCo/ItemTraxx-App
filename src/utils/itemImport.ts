import { BARCODE_PATTERN, optionalText, requireText, ValidationError } from "../../supabase/functions/_shared/validation";
import type { bulkImportItem } from "../services/adminOpsService";
import { ITEM_STATUS_OPTIONS } from "./itemStatus";

type CsvRecord = { row: number; fields: string[] };
export type ImportIssue = { row: number | undefined; barcode: string; reason: string };

type ItemPreview = {
  items: Parameters<typeof bulkImportItem>[0];
  issues: ImportIssue[];
  sourceRows: Map<string, number>;
  hasAccounts: boolean;
  hasOtherColumns: boolean;
  hasStatus: boolean;
  error: string;
};

const parseCsv = (raw: string): { rows: CsvRecord[]; error?: string } => {
  const source = raw.replace(/^\uFEFF/, "");
  const rows: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let row = 1;

  const finishRow = () => {
    fields.push(field.trim());
    if (fields.some(Boolean)) rows.push({ row, fields });
    fields = [];
    field = "";
    row = line;
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    // Track the starting line of each record, including blank and quoted lines.
    if (char === "\r" || (char === "\n" && source[index - 1] !== "\r")) line += 1;
    if (inQuotes) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (char === ",") {
      fields.push(field.trim());
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      finishRow();
    } else {
      field += char;
    }
  }

  if (inQuotes) {
    return { rows: [], error: `Row ${row} contains an unclosed quoted field.` };
  }

  finishRow();
  return { rows };
};

const template = ["name", "barcode", "serial_number", "notes"];
const supported = [...template, "status"];

function readText(value: string, label: string, maxLen: number, required = false) {
  if (!value && required) throw new ValidationError(label + " is required.");
  if (value.length > maxLen) throw new ValidationError(`${label} cannot exceed ${maxLen} characters.`);
  try {
    return required ? requireText(value, { maxLen }) : optionalText(value, { maxLen });
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    throw new ValidationError(`Unsupported characters in ${label.toLowerCase()}.`);
  }
}

export function parseItemCsv(raw: string): ItemPreview {
  const { rows, error } = parseCsv(raw);
  const preview: ItemPreview = {
    items: [], issues: [], sourceRows: new Map(), hasAccounts: false, hasOtherColumns: false, hasStatus: false, error: "",
  };
  const first = rows[0];
  if (!first) return { ...preview, error: error ?? "Paste at least one CSV row." };

  const names = first.fields.map(field => field.toLowerCase().replace(/[ -]+/g, "_"));
  // A single value like "Notes" can be an item name in a file without headers.
  const knownColumn = (name: string) => supported.includes(name) || name === "tenant_accounts";
  // Treat common spreadsheet headings as a header, but never silently use an SKU as a barcode.
  const looksLikeItemHeader = names.some(name => ["name", "item", "item_name"].includes(name))
    && names.some(name => name === "barcode" || name === "sku");
  const hasHeader = names.filter(knownColumn).length >= 2 || looksLikeItemHeader;
  const columns = hasHeader ? names : template;
  if (hasHeader) {
    for (const name of ["name", "barcode"]) {
      if (!columns.includes(name)) return { ...preview, error: `Row ${first.row} needs a ${name} column.` };
    }
    for (const name of supported) {
      if (columns.indexOf(name) !== columns.lastIndexOf(name)) {
        return { ...preview, error: `Row ${first.row} has a duplicate ${name} column.` };
      }
    }
    preview.hasAccounts = columns.includes("tenant_accounts");
    preview.hasOtherColumns = columns.some(name => !knownColumn(name));
    preview.hasStatus = columns.includes("status");
  }

  const indexes = new Map(columns.map((name, index) => [name, index]));
  const positional = columns.length === template.length && columns.every((name, i) => name === template[i]);
  for (const { row, fields } of hasHeader ? rows.slice(1) : rows) {
    const cell = (name: string) => fields[indexes.get(name) ?? -1] ?? "";
    // CSV exports prefix spreadsheet-sensitive values. A literal apostrophe
    // cannot be part of a valid barcode, so this escape is unambiguous.
    const barcode = preview.hasAccounts ? cell("barcode").replace(/^'(?=[@-])/, "") : cell("barcode");
    try {
      if (hasHeader && !positional && fields.length > columns.length) {
        throw new ValidationError("More values than columns. Put quotes around values containing commas.");
      }
      const name = readText(cell("name"), "Name", 120, true);
      readText(barcode, "Barcode", 64, true);
      if (!BARCODE_PATTERN.test(barcode)) throw new ValidationError("Barcode contains unsupported characters.");
      const serial = readText(cell("serial_number"), "Serial number", 64);
      const notes = readText(positional ? fields.slice(3).join(",") : cell("notes"), "Notes", 500);
      const status = cell("status").toLowerCase().replace(/ +/g, "_");
      if (status && !ITEM_STATUS_OPTIONS.some(option => option === status)) {
        throw new ValidationError("Unknown status. Use " + ITEM_STATUS_OPTIONS.join(", ") + ".");
      }
      const key = barcode.toLowerCase();
      if (preview.sourceRows.has(key)) throw new ValidationError("Duplicate barcode in import.");
      preview.sourceRows.set(key, row);
      preview.items.push({
        name, barcode, serial_number: serial || undefined, status: status || undefined, notes: notes || undefined,
      });
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      preview.issues.push({ row, barcode: barcode || "(blank)", reason: err.message });
    }
  }
  if (!preview.items.length) preview.error = "No valid rows found after parsing.";
  return preview;
}
