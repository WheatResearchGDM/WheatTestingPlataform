export type MapCanvasGeometry = {
  width: number;
  height: number;
  scale: number;
  totalX: number;
  totalY: number;
  maxRow: number;
  maxCol: number;
  plotLength: number;
  plotWidth: number;
  gapLength: number;
  gapWidth: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
};

/** Convert a canvas pointer position back to a parcel cell, accounting for rotation, flips, and gaps. */
export function locateMapCell(xPixel: number, yPixel: number, geometry: MapCanvasGeometry,
  sameParcel?: (row: number, col: number, nextCol: number) => boolean): { row: number; col: number } | null {
  if (!geometry.scale || !Number.isFinite(geometry.scale)) return null;
  const dx = (xPixel - geometry.width / 2) / geometry.scale;
  const dy = (yPixel - geometry.height / 2) / geometry.scale;
  const cos = Math.cos(geometry.rotation);
  const sin = Math.sin(geometry.rotation);
  const x = cos * dx + sin * dy + geometry.totalX / 2;
  const y = -sin * dx + cos * dy + geometry.totalY / 2;
  const stepX = geometry.plotLength + geometry.gapLength;
  const stepY = geometry.plotWidth + geometry.gapWidth;
  const colIndex = Math.floor(x / stepX);
  const rowIndex = Math.floor(y / stepY);
  const withinX = x - colIndex * stepX;
  const withinY = y - rowIndex * stepY;
  if (colIndex < 0 || colIndex >= geometry.maxCol || rowIndex < 0 || rowIndex >= geometry.maxRow || withinX < 0 || withinY < 0 || withinY >= geometry.plotWidth) return null;
  const row = geometry.flipY ? rowIndex + 1 : geometry.maxRow - rowIndex;
  const col = geometry.flipX ? geometry.maxCol - colIndex : colIndex + 1;
  if (withinX >= geometry.plotLength && !sameParcel?.(row, col, col + (geometry.flipX ? -1 : 1))) return null;
  return { row, col };
}
