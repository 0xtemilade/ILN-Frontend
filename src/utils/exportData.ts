export type DateRange = 'all' | '90' | '365' | 'custom';

/**
 * Standard metadata included with protocol exports to maintain provenance,
 * auditability, and data freshness visibility.
 */
export interface ExportMetadata {
  /**
   * Originating data source (e.g. 'ILN Protocol', 'on-chain', 'indexer').
   */
  source?: string;
  /**
   * As-of timestamp or ISO date representing freshness point.
   */
  asOf?: string;
  /**
   * Generation timestamp of this export file.
   */
  generatedAt?: string;
  [key: string]: unknown;
}

export interface ExportOptions {
  /**
   * Custom metadata fields to attach to the export.
   */
  metadata?: ExportMetadata;
  /**
   * Whether to include source/as-of metadata headers. Defaults to true when metadata is provided.
   */
  includeMetadata?: boolean;
}

export function buildDefaultExportMetadata(custom?: ExportMetadata): ExportMetadata {
  const now = new Date().toISOString();
  return {
    source: custom?.source ?? 'ILN Protocol',
    asOf: custom?.asOf ?? now,
    generatedAt: custom?.generatedAt ?? now,
    ...custom,
  };
}

/**
 * Validates and sanitizes a cell value for export.
 *
 * Protocol correctness rule:
 * Masked values (e.g. '[MASKED]', '***') and unavailable values (null, undefined, NaN)
 * must NEVER be converted to 0 or '0', which would falsify financial accounting records.
 */
export function sanitizeExportValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null;
    return val;
  }
  return val;
}

/**
 * Characters that make spreadsheet applications (Excel, LibreOffice Calc,
 * Google Sheets, Numbers) treat a CSV cell as a formula when they appear at
 * the start of the cell, including the full-width forms some locales accept.
 * Tab and carriage return are included because they can also trigger formula
 * evaluation when they lead a cell.
 */
const FORMULA_TRIGGER_CHARS = new Set([
  '=',
  '+',
  '-',
  '@',
  '\t',
  '\r',
  '\uFF1D', // ＝ full-width equals
  '\uFF0B', // ＋ full-width plus
  '\uFF0D', // － full-width hyphen-minus
  '\uFF20', // ＠ full-width commercial at
]);

/**
 * Leading characters spreadsheet programs may skip before deciding whether a
 * cell is a formula: whitespace (incl. non-breaking/BOM) and C0/C1 controls.
 */
const IGNORABLE_LEADING_CHARS = /^[\s\u0000-\u001F\u007F-\u009F\u00A0\uFEFF]*/;

/**
 * A plain numeric literal such as `-1250.50`, `+3`, `1e-6` or `-1,234.56`.
 * These are data, not formulas, so they are exported unchanged even when
 * they start with `-` or `+` (e.g. negative financial amounts sent as text).
 */
const NUMERIC_LITERAL =
  /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function isNumericLiteral(text: string): boolean {
  const trimmed = text.trim();
  return trimmed !== '' && /\d/.test(trimmed) && NUMERIC_LITERAL.test(trimmed);
}

/**
 * Neutralizes text that a spreadsheet could interpret as a formula (#1414).
 *
 * If the first meaningful character (after any leading whitespace or control
 * characters) is a formula trigger, or the cell itself starts with a tab or
 * carriage return, the value is prefixed with a single quote (`'`), which
 * spreadsheet applications treat as "this cell is text". Plain numeric
 * literals are returned unchanged so negative amounts stay numeric.
 *
 * Tradeoff: the prefixed text is visible in the exported file, so a value such
 * as `=SUM(A1)` is exported as `'=SUM(A1)`. The original characters are kept
 * after the prefix; nothing is removed or rewritten.
 */
export function neutralizeSpreadsheetFormula(text: string): string {
  // A lone trigger character (e.g. a "-" placeholder) cannot form a formula.
  if (text.trim().length <= 1 || isNumericLiteral(text)) return text;
  const leading = IGNORABLE_LEADING_CHARS.exec(text)?.[0] ?? '';
  const firstMeaningful = text.charAt(leading.length);
  if (
    FORMULA_TRIGGER_CHARS.has(text.charAt(0)) ||
    (firstMeaningful !== '' && FORMULA_TRIGGER_CHARS.has(firstMeaningful))
  ) {
    return `'${text}`;
  }
  return text;
}

/**
 * Serializes one sanitized value as a quoted CSV cell. Numbers, bigints and
 * booleans are emitted as-is; everything else is treated as text and passed
 * through {@link neutralizeSpreadsheetFormula} before quote escaping.
 */
function toCSVCell(val: unknown): string {
  const isNonText =
    typeof val === 'number' || typeof val === 'bigint' || typeof val === 'boolean';
  const strVal = isNonText ? String(val) : neutralizeSpreadsheetFormula(String(val));
  return `"${strVal.replace(/"/g, '""')}"`;
}

export function filterByDateRange<
  T extends { submittedDate?: string; fundedDate?: string; settledDate?: string },
>(data: T[], dateRange: DateRange, customStart?: Date, customEnd?: Date): T[] {
  if (dateRange === 'all') return data;

  const now = new Date();
  const msInDay = 24 * 60 * 60 * 1000;

  return data.filter((item) => {
    // Determine the relevant date field for this record type
    const dateStr = item.submittedDate || item.fundedDate || item.settledDate;
    if (!dateStr) return true; // If no date, keep it

    const recordDate = new Date(dateStr);

    if (dateRange === '90') {
      return now.getTime() - recordDate.getTime() <= 90 * msInDay;
    }

    if (dateRange === '365') {
      return now.getTime() - recordDate.getTime() <= 365 * msInDay;
    }

    if (dateRange === 'custom' && customStart && customEnd) {
      return recordDate >= customStart && recordDate <= customEnd;
    }

    return true;
  });
}

/**
 * Formats structured tabular data as CSV with optional provenance metadata.
 *
 * Rules:
 * - Empty/null/undefined/NaN values are rendered as empty quoted strings (""), NEVER 0.
 * - Masked strings are preserved verbatim.
 * - Text cells that a spreadsheet could execute as a formula (leading `=`, `+`,
 *   `-`, `@`, tab or carriage return, also after leading whitespace/controls)
 *   are prefixed with `'`. Numeric values and numeric literals are unchanged (#1414).
 * - When metadata is requested, standard comment headers (# Source: ..., # As-Of: ...) precede the table.
 */
export function formatAsCSV<T extends Record<string, any>>(
  data: T[],
  columns?: string[],
  options?: ExportOptions
): string {
  const shouldIncludeMetadata = options?.includeMetadata ?? Boolean(options?.metadata);
  const metadataLines: string[] = [];

  if (shouldIncludeMetadata) {
    const meta = buildDefaultExportMetadata(options?.metadata);
    if (meta.source) metadataLines.push(`# Source: ${meta.source}`);
    if (meta.asOf) metadataLines.push(`# As-Of: ${meta.asOf}`);
    if (meta.generatedAt && meta.generatedAt !== meta.asOf) {
      metadataLines.push(`# Generated-At: ${meta.generatedAt}`);
    }
  }

  if (!data || data.length === 0) {
    return metadataLines.join('\n');
  }

  const headers = columns ?? Object.keys(data[0]);
  const csvRows = data.map((row) => {
    return headers
      .map((header) => {
        const rawVal = row[header];
        const val = sanitizeExportValue(rawVal);
        if (val === null || val === undefined) return '""';
        return toCSVCell(val);
      })
      .join(',');
  });

  const table = [headers.join(','), ...csvRows].join('\n');
  return metadataLines.length > 0 ? `${metadataLines.join('\n')}\n${table}` : table;
}

export function downloadFile(content: string, filename: string, mimeType: string) {
  if (typeof window === 'undefined') return;

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();

  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportToCSV<T extends Record<string, any>>(
  data: T[],
  filename: string,
  columns?: string[],
  options?: ExportOptions
) {
  const csvContent = formatAsCSV(data, columns, options);
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

export function exportToJSON<T extends Record<string, any>>(
  data: T[],
  filename: string,
  columns?: string[],
  options?: ExportOptions
) {
  const shouldIncludeMetadata = options?.includeMetadata ?? Boolean(options?.metadata);

  const rows = data.map((row) => {
    const targetKeys = columns ?? Object.keys(row);
    return targetKeys.reduce<Record<string, unknown>>((acc, key) => {
      if (key in row) {
        acc[key] = sanitizeExportValue(row[key]);
      }
      return acc;
    }, {});
  });

  const payload = shouldIncludeMetadata
    ? {
        metadata: buildDefaultExportMetadata(options?.metadata),
        data: rows,
      }
    : rows;

  const jsonContent = JSON.stringify(payload, null, 2);
  downloadFile(jsonContent, filename, 'application/json;charset=utf-8;');
}
