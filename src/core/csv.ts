/**
 * Tiny dependency-free CSV parser (RFC 4180 subset): quoted fields, doubled quotes, CRLF/LF, BOM.
 * Used for test fixtures and user-supplied logs; runs in Node and in workers.
 */

export interface CsvTable {
  header: string[];
  rows: string[][];
}

export function parseCsv(text: string): CsvTable {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;

  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    // Skip completely empty lines (a lone empty field).
    if (!(record.length === 1 && record[0] === '')) records.push(record);
    record = [];
  };

  while (i < n) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
    } else if (ch === ',') {
      endField();
      i++;
    } else if (ch === '\r') {
      endRecord();
      i += text[i + 1] === '\n' ? 2 : 1;
    } else if (ch === '\n') {
      endRecord();
      i++;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== '' || record.length > 0) endRecord();

  const header = records.shift() ?? [];
  return { header, rows: records };
}

/** Index of a named column (throws if missing). */
export function csvIndex(table: CsvTable, name: string): number {
  const idx = table.header.indexOf(name);
  if (idx < 0) throw new Error(`CSV column not found: ${name}`);
  return idx;
}

export function csvColumn(table: CsvTable, name: string): string[] {
  const idx = csvIndex(table, name);
  return table.rows.map((r) => r[idx] ?? '');
}

/** Numeric column; empty strings and NaN tokens become NaN (pandas semantics). */
export function csvNumbers(table: CsvTable, name: string): Float64Array {
  const col = csvColumn(table, name);
  const out = new Float64Array(col.length);
  for (let k = 0; k < col.length; k++) {
    const s = col[k]!.trim();
    out[k] = s === '' || /^(nan|NaN|NULL|null|None)$/.test(s) ? Number.NaN : Number(s);
  }
  return out;
}
