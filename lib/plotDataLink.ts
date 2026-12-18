import { lastPlotColumn } from './plotIdentity';

/** Canonical PlotID key for exact Excel-to-map joins (trimmed, Unicode-normalized, case-insensitive). */
export function normalizePlotId(value: unknown): string {
  return String(value ?? '').trim().normalize('NFKC').toUpperCase();
}

export function normalizeSpreadsheetHeader(value: unknown): string {
  return String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s_-]+/g, '');
}

export type PlotJoinTarget = { key: string; plotId: string; trialAliases: string[]; row: number; col: number; colSpan?: number };

export const plotHeaderNames = ['plotid', 'plot', 'trat', 'treatment', 'plotname', 'idparcela', 'parcela'];
export const trialHeaderNames = ['ensaio', 'nomeensaio', 'nomedoensaio', 'trial', 'trialname', 'ensaioid', 'trialid', 'codigoensaio', 'ensaiocodigo'];

export function plotLookup(plots: PlotJoinTarget[]) {
  const byId = new Map<string, PlotJoinTarget[]>();
  for (const plot of plots) {
    const id = normalizePlotId(plot.plotId);
    const candidates = byId.get(id) ?? [];
    candidates.push({ ...plot, trialAliases: plot.trialAliases.map(normalizePlotId) });
    byId.set(id, candidates);
  }
  return (plotId: string, trial?: string, row?: string, col?: string, assignTrial = false) => {
    const candidatesForId = byId.get(normalizePlotId(plotId)) ?? [];
    if (assignTrial && candidatesForId.length === 1) return { key: candidatesForId[0].key, ambiguous: false };
    const byPosition = candidatesForId.filter((plot) =>
      (!row || Number(row) === plot.row) && (!col || (Number.isInteger(Number(col)) && Number(col) >= plot.col && Number(col) <= lastPlotColumn(plot))));
    if (!trial || (assignTrial && byPosition.length === 1)) {
      return { key: byPosition.length === 1 ? byPosition[0].key : undefined, ambiguous: byPosition.length > 1 };
    }
    const candidates = byPosition.filter((plot) => plot.trialAliases.includes(normalizePlotId(trial)));
    if (assignTrial && byPosition.length > 1 && !candidates.length) return { key: undefined, ambiguous: true };
    return { key: candidates.length === 1 ? candidates[0].key : undefined, ambiguous: candidates.length > 1 };
  };
}
