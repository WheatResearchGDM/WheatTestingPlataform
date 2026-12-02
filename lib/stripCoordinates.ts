export type StripPlot = { row: number; col: number };
export type StripCoordinate = { trialRow: number; trialCol: number };

/** Re-index a selected experiment strip from 1 while preserving its physical row/column direction. */
export function assignStripCoordinates<T extends StripPlot>(plots: T[]): Array<T & StripCoordinate> {
  const rows = [...new Set(plots.map((plot) => plot.row))].sort((a, b) => a - b);
  const columns = [...new Set(plots.map((plot) => plot.col))].sort((a, b) => a - b);
  const rowRank = new Map(rows.map((value, index) => [value, index + 1]));
  const columnRank = new Map(columns.map((value, index) => [value, index + 1]));
  return plots.map((plot) => ({
    ...plot,
    trialRow: rowRank.get(plot.row) ?? 1,
    trialCol: columnRank.get(plot.col) ?? 1,
  }));
}
