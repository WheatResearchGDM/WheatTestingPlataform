import type { LayoutPlot, LayoutSettings } from '../domain/layout';
import { layoutGridBounds, plotGridRectangle } from './layoutGeometry';

type Entry = { plot: LayoutPlot; x: number; y: number; length: number };
function lowerBound<T>(items: readonly T[], value: number, coordinate: (item: T) => number) {
  let first = 0, last = items.length;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (coordinate(items[middle]) < value) first = middle + 1;
    else last = middle;
  }
  return first;
}

export function indexVisiblePlots(plots: LayoutPlot[], settings: Partial<LayoutSettings>) {
  const { row: maxRow, col: maxCol } = layoutGridBounds(plots, settings.gridBounds);
  const { plotLength = 1, plotWidth = 6, gapLength = .1, gapWidth = 0, flipX, flipY } = settings;
  const grid = { maxRow, maxCol, plotLength, plotWidth, gapLength, gapWidth, flipX, flipY };
  const width = maxCol * (plotLength + gapLength) - gapLength;
  const height = maxRow * (plotWidth + gapWidth) - gapWidth;
  const index = new Map<number, Entry[]>();
  for (const plot of plots) {
    const rect = plotGridRectangle(plot, grid);
    const entries = index.get(rect.y);
    if (entries) entries.push({ plot, ...rect });
    else index.set(rect.y, [{ plot, ...rect }]);
  }
  const rows = [...index].sort(([a], [b]) => a - b);
  for (const [, entries] of rows) entries.sort((a, b) => a.x - b.x);
  function visit(xMin: number, yMin: number, xMax: number, yMax: number, draw: (entry: Entry) => void) {
    const first = lowerBound(rows, yMin - plotWidth, (row) => row[0]);
    for (let i = first; i < rows.length && rows[i][0] <= yMax; i++) {
      const entries = rows[i][1];
      const start = lowerBound(entries, xMin, (entry) => entry.x + entry.length);
      for (let j = start; j < entries.length && entries[j].x <= xMax; j++) draw(entries[j]);
    }
  }
  return { width, height, plotWidth, visit };
}
