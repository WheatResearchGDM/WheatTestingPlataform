export type Position = [number, number];
export type LocalGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };
export type LocalFeature = { type: 'Feature'; id?: string; geometry: LocalGeometry | null; properties: Record<string, unknown> };
export type LocalLayer = { id: string; name: string; kind: 'subarea' | 'sampling' | 'infrastructure' | 'other'; visible: boolean; features: LocalFeature[] };
export type LocalAttachment = { id: string; name: string; mimeType: string; sizeBytes: number; uploadedAt: string };
export type LocalHistoryEvent = { id: string; action: string; summary: string; timestamp: string; user?: string };
export type LocalGISRecord = {
  schemaVersion: 1; id: string; harvestId: string; code: string; name: string; city: string; uf: string;
  category: string; owner: string; rha: string; notes: string; customProperties: Record<string, string>;
  boundary: LocalFeature | null; subAreaLayers: LocalLayer[]; attachments: LocalAttachment[];
  rasters?: Partial<Record<'orthomosaic' | 'ndvi', { url: string; opacity: number; visible: boolean }>>;
  history: LocalHistoryEvent[]; baseLayer: 'satellite' | 'hybrid' | 'terrain' | 'street';
  center: Position; zoom: number; createdAt: string; updatedAt: string; version: number;
};

export function newLocalGISRecord(harvestId: string, lat = -29.63, lng = -53.05): LocalGISRecord {
  const now = new Date().toISOString();
  return { schemaVersion: 1, id: makeId(), harvestId, code: '', name: '', city: '', uf: 'RS', category: 'Pesquisa agrícola', owner: '', rha: 'RHA_1', notes: '', customProperties: {}, boundary: null, subAreaLayers: [], attachments: [], history: [], baseLayer: 'satellite', center: [lng, lat], zoom: 15, createdAt: now, updatedAt: now, version: 1 };
}
export function makeId() { return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'local-' + Date.now().toString(36) + Math.random().toString(36).slice(2); }

export function areaSquareMeters(geometry: LocalGeometry | null): number {
  if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) return 0;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const ringArea = (ring: Position[]) => {
    let sum = 0;
    for (let i = 0; i < ring.length; i += 1) {
      const [lon1, lat1] = ring[i];
      const [lon2, lat2] = ring[(i + 1) % ring.length];
      sum += (lon2 - lon1) * Math.PI / 180 * (2 + Math.sin(lat1 * Math.PI / 180) + Math.sin(lat2 * Math.PI / 180));
    }
    return Math.abs(sum * 6371008.8 * 6371008.8 / 2);
  };
  return polygons.reduce((total, polygon) => total + Math.max(0, ringArea(polygon[0] ?? []) - polygon.slice(1).reduce((sum, ring) => sum + ringArea(ring), 0)), 0);
}
export function lineLengthMeters(points: Position[]): number {
  const radians = (value: number) => value * Math.PI / 180;
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [lon1, lat1] = points[i - 1], [lon2, lat2] = points[i];
    const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
    total += 6371008.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  return total;
}
export function geometryPositions(geometry: LocalGeometry | null): Position[] {
  if (!geometry) return [];
  if (geometry.type === 'Point') return [geometry.coordinates];
  if (geometry.type === 'LineString') return geometry.coordinates;
  if (geometry.type === 'Polygon') return geometry.coordinates.flat();
  return geometry.coordinates.flat(2);
}
export function geometryBounds(geometry: LocalGeometry | null): [[number, number], [number, number]] | null {
  const points = geometryPositions(geometry);
  if (!points.length) return null;
  const lngs = points.map(([lng]) => lng), lats = points.map(([, lat]) => lat);
  return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
}
export function lonLatToUtm(longitude: number, latitude: number): { easting: number; northing: number; zone: number; hemisphere: 'N' | 'S' } {
  const a = 6378137, eccSq = 0.00669438, k0 = 0.9996;
  const eccPrimeSq = eccSq / (1 - eccSq);
  const lat = latitude * Math.PI / 180, lon = longitude * Math.PI / 180;
  const zone = Math.max(1, Math.min(60, Math.floor((longitude + 180) / 6) + 1));
  const lonOrigin = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  const sinLat = Math.sin(lat), cosLat = Math.cos(lat), tanLat = Math.tan(lat);
  const n = a / Math.sqrt(1 - eccSq * sinLat * sinLat);
  const t = tanLat * tanLat, c = eccPrimeSq * cosLat * cosLat, aa = cosLat * (lon - lonOrigin);
  const e2 = eccSq * eccSq, e3 = e2 * eccSq;
  const m = a * ((1 - eccSq / 4 - 3 * e2 / 64 - 5 * e3 / 256) * lat
    - (3 * eccSq / 8 + 3 * e2 / 32 + 45 * e3 / 1024) * Math.sin(2 * lat)
    + (15 * e2 / 256 + 45 * e3 / 1024) * Math.sin(4 * lat)
    - (35 * e3 / 3072) * Math.sin(6 * lat));
  const easting = 500000 + k0 * n * (aa + (1 - t + c) * aa ** 3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * eccPrimeSq) * aa ** 5 / 120);
  let northing = k0 * (m + n * tanLat * (aa * aa / 2 + (5 - t + 9 * c + 4 * c * c) * aa ** 4 / 24 + (61 - 58 * t + t * t + 600 * c - 330 * eccPrimeSq) * aa ** 6 / 720));
  const hemisphere = latitude >= 0 ? 'N' : 'S';
  if (hemisphere === 'S') northing += 10000000;
  return { easting, northing, zone, hemisphere };
}

export function utmToLonLat(easting: number, northing: number, zone: number, hemisphere: 'N' | 'S'): Position {
  if (zone < 1 || zone > 60) throw new Error('O fuso UTM deve estar entre 1 e 60.');
  const a = 6378137, eccSq = 0.00669438, k0 = 0.9996;
  const x = easting - 500000;
  const y = hemisphere === 'S' ? northing - 10000000 : northing;
  const eccPrimeSq = eccSq / (1 - eccSq);
  const m = y / k0;
  const mu = m / (a * (1 - eccSq / 4 - 3 * eccSq ** 2 / 64 - 5 * eccSq ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - eccSq)) / (1 + Math.sqrt(1 - eccSq));
  const j1 = 3 * e1 / 2 - 27 * e1 ** 3 / 32, j2 = 21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32;
  const j3 = 151 * e1 ** 3 / 96, j4 = 1097 * e1 ** 4 / 512;
  const fp = mu + j1 * Math.sin(2 * mu) + j2 * Math.sin(4 * mu) + j3 * Math.sin(6 * mu) + j4 * Math.sin(8 * mu);
  const sinFp = Math.sin(fp), cosFp = Math.cos(fp), tanFp = Math.tan(fp);
  const c1 = eccPrimeSq * cosFp ** 2, t1 = tanFp ** 2;
  const n1 = a / Math.sqrt(1 - eccSq * sinFp ** 2), r1 = a * (1 - eccSq) / (1 - eccSq * sinFp ** 2) ** 1.5;
  const d = x / (n1 * k0);
  const lat = fp - (n1 * tanFp / r1) * (d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * eccPrimeSq) * d ** 4 / 24 + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * eccPrimeSq - 3 * c1 ** 2) * d ** 6 / 720);
  const lon = ((d - (1 + 2 * t1 + c1) * d ** 3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * eccPrimeSq + 24 * t1 ** 2) * d ** 5 / 120) / cosFp) + ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  return [lon * 180 / Math.PI, lat * 180 / Math.PI];
}
