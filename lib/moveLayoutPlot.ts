import type { LayoutPlot, LayoutSettings, LayoutSnapshot } from '../domain/layout';
import { layoutGridBounds } from './layoutGeometry';
import { lastPlotColumn, plotCellKey } from './plotIdentity';

type MoveInput = Pick<LayoutSnapshot, 'plotHistory' | 'plotIssues'> & {
  plots: LayoutPlot[];
  gridBounds?: LayoutSettings['gridBounds'];
  key: string;
  row: number;
  col: number;
  swap: boolean;
};

export function moveLayoutPlot({ plots, plotHistory, plotIssues, gridBounds, key, row, col, swap }: MoveInput) {
  const selected = plots.find((plot) => plotCellKey(plot) === key);
  if (!selected) throw new Error('Selecione uma parcela no mapa.');
  const bounds = layoutGridBounds(plots, gridBounds);
  const destination = { ...selected, row, col };
  const nextKey = plotCellKey(destination);
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 1 || col < 1 || row > bounds.row || lastPlotColumn(destination) > bounds.col) {
    throw new Error('Informe uma posição dentro da grade, considerando a largura da parcela.');
  }
  if (nextKey === key) return { plots, plotHistory, plotIssues, gridBounds: bounds, key };
  const conflicts = plots.filter((plot) => plot !== selected && row === plot.row && plot.col <= lastPlotColumn(destination) && col <= lastPlotColumn(plot));
  const other = conflicts[0];
  if (other && (!swap || conflicts.length !== 1 || plotCellKey(other) !== nextKey || (other.colSpan ?? 1) !== (selected.colSpan ?? 1))) {
    throw new Error('O destino está ocupado. Escolha uma posição livre ou troque duas parcelas de mesma largura pelo ROW e COL de início.');
  }
  const moveKeys = <T,>(records?: Record<string, T>) => {
    const next = { ...records };
    delete next[key]; delete next[nextKey];
    if (records?.[key] !== undefined) next[nextKey] = records[key];
    if (other && records?.[nextKey] !== undefined) next[key] = records[nextKey];
    return next;
  };
  const updated = plots.map((plot) => plot === selected ? destination : plot === other ? { ...plot, row: selected.row, col: selected.col } : plot);
  return { plots: updated, plotHistory: moveKeys(plotHistory), plotIssues: moveKeys(plotIssues), gridBounds: bounds, key: nextKey };
}
