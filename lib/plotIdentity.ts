import type { LayoutPlot, PlotIssue } from '../domain/layout';

/** A parcel is identified by its starting cell, even when it occupies several columns. */
export function plotCellKey(plot: Pick<LayoutPlot, 'row' | 'col'>) { return `cell:${plot.row}:${plot.col}`; }
export function lastPlotColumn(plot: Pick<LayoutPlot, 'col' | 'colSpan'>) {
  return plot.col + (plot.colSpan ?? 1) - 1;
}

export function indexPlotCells(plots: LayoutPlot[]) {
  const index = new Map<string, LayoutPlot>();
  for (const plot of plots) for (let col = plot.col; col <= lastPlotColumn(plot); col += 1) {
    index.set(plotCellKey({ row: plot.row, col }), plot);
  }
  return index;
}

export function duplicatePlotIds(plots: Array<Pick<LayoutPlot, 'plotId'>>) {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const plot of plots) { if (/PULV|LNX/i.test(plot.plotId)) continue; if (seen.has(plot.plotId)) duplicates.add(plot.plotId); seen.add(plot.plotId); }
  return [...duplicates];
}
export function latestStoredPlotIssue(issues: Record<string, PlotIssue>, plot: Pick<LayoutPlot, 'row' | 'col' | 'plotId'>) {
  const cell = issues[plotCellKey(plot)], legacy = issues[plot.plotId];
  return cell && legacy ? cell.updatedAt >= legacy.updatedAt ? cell : legacy : cell ?? legacy;
}
export function plotIssueFor(issues: Record<string, PlotIssue>, plot: Pick<LayoutPlot, 'row' | 'col' | 'plotId'>, inherited?: PlotIssue) {
  const current = latestStoredPlotIssue(issues, plot);
  const latest = inherited && (!current || inherited.updatedAt > current.updatedAt) ? inherited : current;
  return latest?.cleared ? undefined : latest;
}
