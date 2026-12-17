import type { LayoutPlot, LayoutSettings } from '../domain/layout';

type Point = [number, number];
type Parcel = { plot: { trialId: string; row: number; col: number }; positions: Point[] };
function hull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (list: Point[]) => { const result: Point[] = []; for (const point of list) { while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop(); result.push(point); } return result; };
  return [...half(sorted).slice(0, -1), ...half(sorted.reverse()).slice(0, -1)];
}
/** Only the outer parcels of each row are needed for a lightweight convex silhouette. */
export function trialSilhouettes(parcels: Parcel[]) {
  const trials = new Map<string, Map<number, { first: Parcel; last: Parcel }>>();
  for (const parcel of parcels) {
    if (!trials.has(parcel.plot.trialId)) trials.set(parcel.plot.trialId, new Map());
    const rows = trials.get(parcel.plot.trialId)!;
    const row = rows.get(parcel.plot.row);
    if (!row) rows.set(parcel.plot.row, { first: parcel, last: parcel });
    else { if (parcel.plot.col < row.first.plot.col) row.first = parcel; if (parcel.plot.col > row.last.plot.col) row.last = parcel; }
  }
  return [...trials].map(([id, rows]) => ({ id, positions: hull([...rows.values()].flatMap((row) => [...row.first.positions, ...row.last.positions])) }));
}

export function translateSilhouette(points: Point[], from: Point, to: Point): Point[] {
  return points.map(([lat, lng]) => [lat + to[0] - from[0], lng + to[1] - from[1]]);
}

export function projectLayoutPlots(plots: LayoutPlot[], settings: Partial<LayoutSettings>, center: Point) {
  const { plotLength = 1, plotWidth = 6, gapLength = .1, gapWidth = 0, rotation = 0, flipX, flipY } = settings;
  const bounds = plots.reduce((limit, plot) => {
    limit.col = Math.max(limit.col, plot.col); limit.row = Math.max(limit.row, plot.row);
    return limit;
  }, { row: 1, col: 1 });
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const totalX = bounds.col * plotLength + (bounds.col - 1) * gapLength;
  const totalY = bounds.row * plotWidth + (bounds.row - 1) * gapWidth;
  const metersLat = 1 / 111111;
  const metersLng = 1 / (111111 * Math.cos(center[0] * Math.PI / 180));
  const toPoint = (x: number, y: number): Point => [center[0] + (x * sin + y * cos) * metersLat, center[1] + (x * cos - y * sin) * metersLng];
  return (plot: LayoutPlot) => {
    const col = flipX ? bounds.col - plot.col : plot.col - 1;
    const row = flipY ? plot.row - 1 : bounds.row - plot.row;
    const x = col * (plotLength + gapLength) - totalX / 2;
    const y = row * (plotWidth + gapWidth) - totalY / 2;
    return { plot, positions: [toPoint(x,y), toPoint(x + plotLength,y), toPoint(x + plotLength,y + plotWidth), toPoint(x,y + plotWidth)],
      plotCenter: toPoint(x + plotLength / 2, y + plotWidth / 2) };
  };
}
