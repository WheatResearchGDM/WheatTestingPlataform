/** Canonical PlotID key for exact Excel-to-map joins (trimmed, Unicode-normalized, case-insensitive). */
export function normalizePlotId(value: unknown): string {
  return String(value ?? '').trim().normalize('NFKC').toUpperCase();
}

export function normalizeSpreadsheetHeader(value: unknown): string {
  return String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s_-]+/g, '');
}

export type PlotJoinTarget = { key: string; plotId: string; trialAliases: string[]; row: number; col: number };

export function plotLookup(plots: PlotJoinTarget[]) {
  const byId = new Map<string, PlotJoinTarget[]>();
  for (const plot of plots) {
    const id = normalizePlotId(plot.plotId);
    const candidates = byId.get(id) ?? [];
    candidates.push({ ...plot, trialAliases: plot.trialAliases.map(normalizePlotId) });
    byId.set(id, candidates);
  }
  return (plotId: string, trial?: string, row?: string, col?: string) => {
    const candidates = (byId.get(normalizePlotId(plotId)) ?? []).filter((plot) =>
      (!trial || plot.trialAliases.includes(normalizePlotId(trial))) &&
      (!row || Number(row) === plot.row) && (!col || Number(col) === plot.col));
    return { key: candidates.length === 1 ? candidates[0].key : undefined, ambiguous: candidates.length > 1 };
  };
}
