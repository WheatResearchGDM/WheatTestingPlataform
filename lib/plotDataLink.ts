/** Canonical PlotID key for exact Excel-to-map joins (trimmed, Unicode-normalized, case-insensitive). */
export function normalizePlotId(value: unknown): string {
  return String(value ?? '').trim().normalize('NFKC').toUpperCase();
}

export function normalizeSpreadsheetHeader(value: unknown): string {
  return String(value ?? '').trim().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[\\s_-]+/g, '');
}
