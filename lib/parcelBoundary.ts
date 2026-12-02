import type { LocalGeometry, Position } from './localGIS';

/** Test the complete rectangular parcel against the boundary, including holes and concavities. */
export function containsParcel(boundary: LocalGeometry, parcel: Position[]): boolean {
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.type === 'MultiPolygon' ? boundary.coordinates : [];
  const cross = (a: Position, b: Position, c: Position) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const epsilon = 1e-16;
  const onEdge = (a: Position, b: Position, p: Position) => Math.abs(cross(a, b, p)) < epsilon &&
    p[0] >= Math.min(a[0], b[0]) - 1e-10 && p[0] <= Math.max(a[0], b[0]) + 1e-10 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-10 && p[1] <= Math.max(a[1], b[1]) + 1e-10;
  function ringPosition(ring: Position[], p: Position) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if (onEdge(a, b, p)) return 0;
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside ? 1 : -1;
  }
  return polygons.some(([outer, ...holes]) => {
    if (!outer || parcel.length !== 4) return false;
    const allowed = (p: Position) => ringPosition(outer, p) >= 0 && holes.every((hole) => ringPosition(hole, p) <= 0);
    if (!parcel.every(allowed)) return false;
    const center: Position = [(parcel[0][0] + parcel[2][0]) / 2, (parcel[0][1] + parcel[2][1]) / 2];
    if (!allowed(center)) return false;
    return [outer, ...holes].every((ring) => ring.every((a, i) => {
      if (ringPosition(parcel, a) > 0) return false;
      const b = ring[(i + 1) % ring.length];
      return parcel.every((p, j) => {
        const q = parcel[(j + 1) % parcel.length];
        const x = cross(a, b, p), y = cross(a, b, q), u = cross(p, q, a), v = cross(p, q, b);
        return !(x * y < -(epsilon ** 2) && u * v < -(epsilon ** 2));
      });
    }));
  });
}
