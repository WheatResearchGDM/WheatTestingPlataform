'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, Tooltip, MapContainer, Marker, Polygon, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { divIcon } from 'leaflet';
import type { Activity, NetworkLocation, PlannedActivity, Trial } from '../domain/types';
import type { LayoutSnapshot } from '../domain/layout';
import { mapCatalogIndex, readMapCatalog } from '../lib/mapStorage';
import { getMapFolderId, getMapFolderName } from '../lib/mapFolders';
import { parseLayout } from '../lib/layoutStorage';
import { classifyTrialMapGroups, mapTrialGroups } from '../lib/trialMapGroups';
import { addLocalGISTab, removeLocalGISTab } from '../lib/localGISNavigation';
import {
  areaSquareMeters, geometryBounds, lineLengthMeters, lonLatToUtm, makeId, newLocalGISRecord, utmToLonLat,
  type LocalAttachment, type LocalFeature, type LocalGISRecord, type LocalGeometry, type LocalLayer, type Position,
} from '../lib/localGIS';
import { getLocalGISAttachment, listLocalGIS, putLocalGIS, putLocalGISAttachment } from '../lib/localGISRepository';

type Props = {
  harvestId: string; harvestName: string; locations: NetworkLocation[]; trials: Trial[]; schedule: PlannedActivity[]; locked: boolean;
  onExit: () => void;
  onUpsertLocation: (input: { code: string; name: string; city: string; uf: string; region: string; lat: number; lng: number }) => void;
  activities: Activity[];
  initialLocationId?: string;
  renderOperations: (location: NetworkLocation, tasks: PlannedActivity[], logs: Activity[]) => React.ReactNode;
  onRouteStop: (locationId: string) => void;
  onExportLocal: (locationId: string) => void;
  onPlotControl: (locationId: string, mapId: string) => void;
  onDeleteTrial: (trialId: string) => Promise<void>;
  onDeleteLocation: (locationId: string) => Promise<boolean>;
  renderAllocation: (locationId: string, mapId: string | null, boundary: LocalGeometry | null, close: () => void, refresh: () => void, plan: () => void) => React.ReactNode;
};
type Tool = 'pan' | 'boundary' | 'subarea' | 'marker' | 'measure';
type PanelTab = 'overview' | 'trials' | 'subareas' | 'history' | 'attachments' | 'settings';
type LocalGISSession = { record: LocalGISRecord; selectedMapId: string | null; tab: PanelTab; points: Position[]; tool: Tool };

function leafletPositions(points: Position[]) { return points.map(([lng, lat]) => [lat, lng] as [number, number]); }
function geometryPolygons(geometry: LocalGeometry | null): Position[][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}
function polygonAreaLabel(geometry: LocalGeometry | null) {
  const area = areaSquareMeters(geometry);
  return area >= 10000 ? (area / 10000).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' ha' : area.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' m²';
}
function createKmlFeatures(text: string): LocalFeature[] {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('O KML está malformado ou não pôde ser lido.');
  const features: LocalFeature[] = [];
  const parseCoords = (node: Element) => (node.textContent ?? '').trim().split(/\s+/).map((token) => token.split(',').slice(0, 2).map(Number) as Position).filter((point) => point.length === 2 && point.every(Number.isFinite));
  xml.querySelectorAll('Placemark').forEach((placemark) => {
    const name = placemark.querySelector('name')?.textContent?.trim() ?? 'Elemento importado';
    placemark.querySelectorAll('Polygon').forEach((polygon) => {
      const rings = [...polygon.querySelectorAll('LinearRing coordinates')].map(parseCoords).filter((ring) => ring.length >= 3);
      if (rings.length) {
        const closed = rings.map((ring) => ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring : [...ring, ring[0]]);
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: closed }, properties: { name } });
      }
    });
    placemark.querySelectorAll('LineString coordinates').forEach((node) => {
      const coordinates = parseCoords(node);
      if (coordinates.length >= 2) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { name } });
    });
    placemark.querySelectorAll('Point coordinates').forEach((node) => {
      const point = parseCoords(node)[0];
      if (point) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: { name } });
    });
  });
  if (!features.length) throw new Error('O KML não contém geometria reconhecida.');
  return features;
}
function normalizeGeoJson(value: unknown): LocalFeature[] {
  if (!value || typeof value !== 'object') throw new Error('Arquivo GeoJSON inválido.');
  const source = value as { type?: string; features?: unknown[]; geometry?: LocalGeometry | null; properties?: Record<string, unknown>; coordinates?: unknown };
  let features: unknown[] = [];
  if (source.type === 'FeatureCollection' && Array.isArray(source.features)) features = source.features;
  else if (source.type === 'Feature') features = [source];
  else if (source.type) features = [{ type: 'Feature', geometry: source, properties: {} }];
  return features.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const feature = item as { type?: string; geometry?: LocalGeometry | null; properties?: Record<string, unknown> };
    if (feature.type !== 'Feature' || !feature.geometry || !['Polygon', 'MultiPolygon', 'Point', 'LineString'].includes(feature.geometry.type)) return [];
    return [{ type: 'Feature' as const, geometry: feature.geometry, properties: feature.properties ?? {} }];
  });
}
async function unzipEntries(file: File): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i -= 1) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('O arquivo ZIP não possui diretório central válido.');
  const count = view.getUint16(eocd + 10, true), centralOffset = view.getUint32(eocd + 16, true);
  let cursor = centralOffset;
  const output = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true), compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true), extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    const localName = view.getUint16(localOffset + 26, true), localExtra = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localName + localExtra;
    const compressed = bytes.slice(dataStart, dataStart + compressedSize);
    let data: Uint8Array;
    if (method === 0) data = compressed;
    else if (method === 8) {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
    } else { cursor += 46 + nameLength + extraLength + commentLength; continue; }
    output.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return output;
}
async function importedFeatures(file: File): Promise<LocalFeature[]> {
  const extension = file.name.toLowerCase().split('.').pop();
  if (extension === 'geojson' || extension === 'json') return normalizeGeoJson(JSON.parse(await file.text()));
  if (extension === 'kml') return createKmlFeatures(await file.text());
  if (extension === 'kmz') {
    const entries = await unzipEntries(file);
    const kml = [...entries.entries()].find(([name]) => name.toLowerCase().endsWith('.kml'));
    if (!kml) throw new Error('O KMZ não contém um arquivo KML.');
    return createKmlFeatures(new TextDecoder().decode(kml[1]));
  }
  if (extension === 'zip') {
    const moduleLoader = new Function('url', 'return import(url)') as (url: string) => Promise<{ default?: (input: ArrayBuffer) => unknown }>;
    const shp = await moduleLoader('https://esm.sh/shpjs@6.2.0');
    const result = await shp.default?.(await file.arrayBuffer());
    return normalizeGeoJson(result);
  }
  throw new Error('Formato não reconhecido. Use GeoJSON, KML, KMZ ou ZIP com shapefile.');
}
function exportGeoJson(record: LocalGISRecord) {
  const features = [...(record.boundary ? [record.boundary] : []), ...record.subAreaLayers.flatMap((layer) => layer.features)];
  const data = { type: 'FeatureCollection', name: record.name || record.code, features };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/geo+json' }));
  const link = document.createElement('a'); link.href = url; link.download = (record.code || 'local') + '.geojson'; link.click(); URL.revokeObjectURL(url);
}
function exportKml(record: LocalGISRecord) {
  const all = [...(record.boundary ? [record.boundary] : []), ...record.subAreaLayers.flatMap((layer) => layer.features)];
  const coordText = (points: Position[]) => points.map((point) => point.join(',')).join(' ');
  const geometries = all.map((feature) => {
    const geometry = feature.geometry;
    if (!geometry) return '';
    const name = String(feature.properties.name ?? 'Elemento').replace(/[<&>]/g, '');
    if (geometry.type === 'Polygon') return '<Placemark><name>' + name + '</name><Polygon><outerBoundaryIs><LinearRing><coordinates>' + coordText(geometry.coordinates[0] ?? []) + '</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>';
    if (geometry.type === 'Point') return '<Placemark><name>' + name + '</name><Point><coordinates>' + geometry.coordinates.join(',') + '</coordinates></Point></Placemark>';
    if (geometry.type === 'LineString') return '<Placemark><name>' + name + '</name><LineString><coordinates>' + coordText(geometry.coordinates) + '</coordinates></LineString></Placemark>';
    return '';
  }).join('');
  const xml = '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + record.name + '</name>' + geometries + '</Document></kml>';
  const url = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.google-earth.kml+xml' }));
  const link = document.createElement('a'); link.href = url; link.download = (record.code || 'local') + '.kml'; link.click(); URL.revokeObjectURL(url);
}
function ActiveMap({ record, tool, points, fitToken, browserOpen, panelOpen, onMapPoint, onVertex }: {
  record: LocalGISRecord; tool: Tool; points: Position[]; fitToken: number; browserOpen: boolean; panelOpen: boolean; onMapPoint: (point: Position) => void; onVertex: (ringIndex: number, vertexIndex: number, point: Position) => void;
}) {
  const map = useMap();
  const lastFit = useRef(-1);
  const hudLayout = useRef({ browserOpen, panelOpen });
  hudLayout.current = { browserOpen, panelOpen };
  useEffect(() => {
    if (lastFit.current !== fitToken) {
      lastFit.current = fitToken;
      const bounds = geometryBounds(record.boundary?.geometry ?? null);
      if (bounds) {
        const size = map.getSize();
        const compact = size.x <= 760;
        const leftPadding = !compact && hudLayout.current.browserOpen ? 292 : 16;
        const rightPadding = !compact && hudLayout.current.panelOpen ? Math.min(430, Math.max(16, size.x - leftPadding - 180)) : 16;
        const topPadding = compact ? Math.min(190, size.y * .28) : 132;
        const bottomPadding = compact && hudLayout.current.panelOpen ? Math.min(360, size.y * .4) : 44;
        map.flyToBounds(bounds, { paddingTopLeft: [leftPadding, topPadding], paddingBottomRight: [rightPadding, bottomPadding], maxZoom: 19, animate: true, duration: .65 });
      }
      else map.setView([record.center[1], record.center[0]], record.zoom);
    } else {
      map.setView([record.center[1], record.center[0]], record.zoom);
    }
  }, [record.id, record.center[0], record.center[1], record.zoom, fitToken, map]);
  useMapEvents({
    click(event) {
      const point: Position = [event.latlng.lng, event.latlng.lat];
      if (tool === 'boundary' || tool === 'subarea' || tool === 'measure' || tool === 'marker') onMapPoint(point);
    },
  });
  const geometry = record.boundary?.geometry;
  const rings = geometryPolygons(geometry ?? null);
  const vertexIcon = useMemo(() => divIcon({ className: 'local-gis-vertex', html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] }), []);
  return <>
    <TileLayer key={record.baseLayer + '-base'} attribution={record.baseLayer === 'street' ? '&copy; OpenStreetMap contributors' : '&copy; Esri'} url={record.baseLayer === 'satellite' || record.baseLayer === 'hybrid' ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' : record.baseLayer === 'terrain' ? 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png' : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'} />
    {record.baseLayer === 'hybrid' && <TileLayer attribution='Labels &copy; Esri' url='https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}' />}
    {Object.entries(record.rasters ?? {}).map(([key, layer]) => layer.visible && layer.url && <TileLayer key={key + layer.url} url={layer.url} opacity={layer.opacity} />)}
    {rings.map((polygon, polygonIndex) => <Polygon key={'boundary-' + polygonIndex} positions={polygon.map(leafletPositions)} pathOptions={{ color: '#f2c14e', weight: 3, fillColor: '#2c8d55', fillOpacity: .16 }} />)}
    {geometry?.type === 'Point' && <CircleMarker center={[geometry.coordinates[1], geometry.coordinates[0]]} radius={9} pathOptions={{ color: '#fff', fillColor: '#e17e38', fillOpacity: .95 }} />}
    {geometry?.type === 'LineString' && <Polyline positions={leafletPositions(geometry.coordinates)} pathOptions={{ color: '#f2c14e', weight: 4 }} />}
    {record.boundary?.geometry?.type === 'Polygon' && record.boundary.geometry.coordinates[0]?.map((point, vertexIndex) => <Marker key={'vertex-' + vertexIndex} position={[point[1], point[0]]} icon={vertexIcon} draggable={tool === 'pan'} eventHandlers={{ dragend: (event) => { const latlng = event.target.getLatLng(); onVertex(0, vertexIndex, [latlng.lng, latlng.lat]); } }} />)}
    {record.subAreaLayers.filter((layer) => layer.visible).flatMap((layer) => layer.features.map((feature) => {
      const item = feature.geometry;
      if (!item) return null;
      if (item.type === 'Polygon') return <Polygon key={String(feature.id)} positions={item.coordinates.map(leafletPositions)} pathOptions={{ color: '#2b7a61', weight: 2, fillOpacity: .24 }} />;
      if (item.type === 'MultiPolygon') return item.coordinates.map((poly, i) => <Polygon key={String(feature.id) + '-' + i} positions={poly.map(leafletPositions)} pathOptions={{ color: '#2b7a61', weight: 2, fillOpacity: .24 }} />);
      if (item.type === 'LineString') return <Polyline key={String(feature.id)} positions={leafletPositions(item.coordinates)} pathOptions={{ color: '#2c6aa0', weight: 3 }} />;
      return <CircleMarker key={String(feature.id)} center={[item.coordinates[1], item.coordinates[0]]} radius={7} pathOptions={{ color: '#fff', fillColor: '#c46837', fillOpacity: 1 }} />;
    }))}
    {points.length > 1 && <Polyline positions={leafletPositions(points)} pathOptions={{ color: '#ed6a5a', weight: 3, dashArray: tool === 'measure' ? '5 6' : undefined }} />}
    {points.map((point, index) => <CircleMarker key={'temp-' + index} center={[point[1], point[0]]} radius={5} pathOptions={{ color: '#fff', weight: 2, fillColor: '#f2c14e', fillOpacity: 1 }} />)}
  </>;
}
function MapStatusTracker({ onCursor, onZoom }: { onCursor: (point: Position | null) => void; onZoom: (zoom: number) => void }) {
  const map = useMap();
  useMapEvents({
    mousemove(event) { onCursor([event.latlng.lng, event.latlng.lat]); },
    mouseout() { onCursor(null); },
    zoomend() { onZoom(map.getZoom()); },
  });
  useEffect(() => { onZoom(map.getZoom()); }, [map, onZoom]);
  return null;
}

function FitNetworkLocations({ locations }: { locations: NetworkLocation[] }) {
  const map = useMap();
  const points = locations.map(({ lat, lng }): [number, number] => [lat, lng]);
  const key = JSON.stringify(points);
  useEffect(() => {
    const bounds = JSON.parse(key) as [number, number][];
    if (bounds.length) map.fitBounds(bounds, { padding: [25, 25], maxZoom: 12 });
    else map.setView([-29.63, -53.05], 7);
  }, [key, map]);
  return null;
}

export default function LocalGISWorkspace({ harvestId, harvestName, locations, trials, schedule, locked, onExit, onUpsertLocation, activities, onRouteStop, onExportLocal, onPlotControl, onDeleteTrial, onDeleteLocation, renderAllocation, initialLocationId, renderOperations }: Props) {
  const [allocation, setAllocation] = useState<{ locationId: string; mapId: string | null } | null>(null);
  const [recordsReady, setRecordsReady] = useState(false);
  const [networkGroup, setNetworkGroup] = useState('');
  const [records, setRecords] = useState<LocalGISRecord[]>([]);
  const [mapCatalogs, setMapCatalogs] = useState<Record<string, LayoutSnapshot[]>>({});
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);
  const [record, setRecord] = useState<LocalGISRecord | null>(null);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const sessionCache = useRef(new Map<string, LocalGISSession>());
  const [tool, setTool] = useState<Tool>('pan');
  const [tab, setTab] = useState<PanelTab>('overview');
  const [points, setPoints] = useState<Position[]>([]);
  const [search, setSearch] = useState('');
  const [subAreaName, setSubAreaName] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [customField, setCustomField] = useState('');
  const [customValue, setCustomValue] = useState('');
  const [historyText, setHistoryText] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [browserOpen, setBrowserOpen] = useState(true);
  const [cursorPosition, setCursorPosition] = useState<Position | null>(null);
  const [mapZoomLevel, setMapZoomLevel] = useState(15);
  const [fitToken, setFitToken] = useState(0);
  useEffect(() => {
    let active = true;
    setRecordsReady(false);
    void listLocalGIS(harvestId)
      .then((items) => { if (active) setRecords(items as LocalGISRecord[]); })
      .catch((error) => { if (active) setMessage(error instanceof Error ? error.message : 'Falha ao carregar locais GIS.'); })
      .finally(() => { if (active) setRecordsReady(true); });
    return () => { active = false; };
  }, [harvestId]);
  function rememberCurrentSession() {
    if (!record) return;
    sessionCache.current.set(record.id, { record, selectedMapId, tab, points: [...points], tool });
  }
  useEffect(() => {
    if (!record) return;
    sessionCache.current.set(record.id, { record, selectedMapId, tab, points: [...points], tool });
  }, [record, selectedMapId, tab, points, tool]);
  function focusSession(nextRecord: LocalGISRecord, defaults: Partial<LocalGISSession> = {}) {
    rememberCurrentSession();
    const cached = sessionCache.current.get(nextRecord.id);
    const next: LocalGISSession = cached ?? {
      record: nextRecord, selectedMapId: defaults.selectedMapId ?? null,
      tab: defaults.tab ?? 'overview', points: defaults.points ?? [], tool: defaults.tool ?? 'pan',
    };
    sessionCache.current.set(nextRecord.id, next);
    setOpenTabIds((current) => addLocalGISTab(current, nextRecord.id));
    setRecord(next.record); setSelectedMapId(next.selectedMapId); setTab(next.tab);
    setPoints([...next.points]); setTool(next.tool); setFitToken((value) => value + 1);
    setPanelOpen(true); setMessage('');
  }
  function activateOpenTab(id: string) {
    const session = sessionCache.current.get(id);
    if (!session) return;
    rememberCurrentSession();
    setOpenTabIds((current) => addLocalGISTab(current, id));
    setRecord(session.record); setSelectedMapId(session.selectedMapId); setTab(session.tab);
    setPoints([...session.points]); setTool(session.tool); setFitToken((value) => value + 1);
    setPanelOpen(true); setMessage('');
  }
  function hasUnsavedEdits(target: LocalGISRecord) {
    const saved = records.find((item) => item.id === target.id);
    if (saved) return JSON.stringify(saved) !== JSON.stringify(target);
    return Boolean(target.code.trim() || target.name.trim() || target.boundary || target.subAreaLayers.length || target.attachments.length);
  }
  function closeOpenTab(id: string) {
    const target = record?.id === id ? record : sessionCache.current.get(id)?.record;
    if (target && hasUnsavedEdits(target) && !window.confirm('Este local tem alterações ainda não salvas. Fechar a aba e descartar o rascunho?')) return;
    const remaining = removeLocalGISTab(openTabIds, id);
    setOpenTabIds(remaining);
    if (record?.id === id) {
      const fallback = remaining[remaining.length - 1];
      if (fallback) activateOpenTab(fallback);
      else { setRecord(null); setSelectedMapId(null); setPoints([]); setTool('pan'); setTab('overview'); setPanelOpen(false); }
    }
    sessionCache.current.delete(id);
  }

  async function refreshMapCatalogs() {
    const locationIds = [...new Set([...locations.map((location) => location.id), ...records.map((item) => item.code).filter(Boolean)])];
    const entries = await Promise.all(locationIds.map(async (locationId) => {
      let index: LayoutSnapshot[] = [];
      try { index = parseLayout<LayoutSnapshot[]>(localStorage.getItem(`field-wheat-layout-catalog-${harvestId}-${locationId}`) ?? '[]'); } catch { /* Recover from IndexedDB below. */ }
      if (index.length) return [locationId, mapCatalogIndex(index)] as const;
      try {
        const catalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, locationId);
        return [locationId, mapCatalogIndex(catalog ?? [])] as const;
      } catch { return [locationId, []] as const; }
    }));
    setMapCatalogs(Object.fromEntries(entries));
  }
  useEffect(() => { void refreshMapCatalogs(); }, [harvestId, locations, records]);
  const knownCodes = useMemo(() => new Set(records.map((item) => item.code.toUpperCase())), [records]);
  function openCroqui(location: NetworkLocation, mapId: string) {
    openExisting(location);
    setAllocation({ locationId: location.id, mapId });
    setSelectedMapId(mapId); setTab('trials'); setTool('pan'); setPoints([]); setPanelOpen(true);
  }

  function openExisting(location: NetworkLocation) {
    const found = records.find((item) => item.code === location.id);
    const next = found ?? newLocalGISRecord(harvestId, location.lat, location.lng);
    if (!found) {
      next.id = location.id; next.code = location.id; next.name = location.name;
      next.city = location.city.replace(/\s*-\s*[A-Z]{2}$/,''); next.uf = 'RS';
      next.category = 'Pesquisa agrícola'; next.owner = ''; next.rha = location.rha ?? 'RHA_1';
    }
    focusSession(next, { tab: 'overview', tool: 'pan', selectedMapId: null, points: [] });
  }
  const hasOpenedInitial = useRef(false);
  useEffect(() => {
    if (!recordsReady || !initialLocationId || hasOpenedInitial.current) return;
    const location = locations.find((item) => item.id === initialLocationId);
    if (location) { hasOpenedInitial.current = true; openExisting(location); }
  }, [recordsReady, initialLocationId, locations]);
  function openStored(saved: LocalGISRecord) {
    focusSession(saved, { tab: 'overview', tool: 'pan', selectedMapId: null, points: [] });
  }
  function newLocal() {
    if (locked) { setMessage('A safra está encerrada. Reabra-a para cadastrar locais.'); return; }
    const next = newLocalGISRecord(harvestId);
    focusSession(next, { tab: 'overview', tool: 'boundary', selectedMapId: null, points: [] });
  }
  function patchRecord(patch: Partial<LocalGISRecord>) { setRecord((current) => current ? { ...current, ...patch } : current); }

  function onMapPoint(point: Position) {
    if (tool === 'boundary' || tool === 'subarea' || tool === 'measure') { setPoints((current) => [...current, point]); return; }
    if (tool === 'marker' && record) {
      const layer: LocalLayer = record.subAreaLayers.find((item) => item.kind === 'sampling') ?? { id: makeId(), name: 'Pontos de interesse', kind: 'sampling', visible: true, features: [] };
      const feature: LocalFeature = { type: 'Feature', id: makeId(), geometry: { type: 'Point', coordinates: point }, properties: { name: 'Ponto ' + (layer.features.length + 1), createdAt: new Date().toISOString() } };
      const layers = record.subAreaLayers.some((item) => item.id === layer.id) ? record.subAreaLayers.map((item) => item.id === layer.id ? { ...item, features: [...item.features, feature] } : item) : [...record.subAreaLayers, { ...layer, features: [...layer.features, feature] }];
      patchRecord({ subAreaLayers: layers }); setTool('pan');
    }
  }
  function finishGeometry() {
    if (!record) return;
    if (points.length < 3 && tool !== 'measure') { setMessage('Desenhe pelo menos três vértices para criar um polígono.'); return; }
    if (tool === 'measure') { setMessage('Distância: ' + lineLengthMeters(points).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' m'); setTool('pan'); return; }
    const closed = [...points, points[0]];
    const geometry: LocalGeometry = { type: 'Polygon', coordinates: [closed] };
    if (tool === 'boundary') { const box = geometryBounds(geometry); const center = box ? [(box[0][1] + box[1][1]) / 2, (box[0][0] + box[1][0]) / 2] as Position : record.center; patchRecord({ boundary: { type: 'Feature', id: record.code || record.id, geometry, properties: { name: record.name, code: record.code } }, center }); setFitToken((value) => value + 1); }
    else {
      const feature: LocalFeature = { type: 'Feature', id: makeId(), geometry, properties: { name: subAreaName.trim() || 'Subárea', category: categoryName || 'Talhão' } };
      const layer: LocalLayer = { id: makeId(), name: subAreaName.trim() || 'Subáreas', kind: 'subarea', visible: true, features: [feature] };
      patchRecord({ subAreaLayers: [...record.subAreaLayers, layer] }); setTab('subareas'); setSubAreaName('');
    }
    setPoints([]); setTool('pan'); setMessage('Geometria desenhada. Salve o local para confirmar as alterações.');
  }
  function updateVertex(ringIndex: number, vertexIndex: number, point: Position) {
    if (!record?.boundary?.geometry || record.boundary.geometry.type !== 'Polygon') return;
    const rings = record.boundary.geometry.coordinates.map((ring) => [...ring]);
    const ring = rings[ringIndex];
    if (!ring) return;
    if (vertexIndex === 0) ring[ring.length - 1] = point;
    ring[vertexIndex] = point;
    patchRecord({ boundary: { ...record.boundary, geometry: { type: 'Polygon', coordinates: rings } } });
  }
  async function saveRecord() {
    if (!record || busy || locked) return;
    if (!record.code.trim() || !record.name.trim() || !record.boundary?.geometry || !['Polygon','MultiPolygon'].includes(record.boundary.geometry.type)) { setMessage('Preencha código e nome e delimite/importa o perímetro antes de salvar.'); setTab('overview'); return; }
    if ((knownCodes.has(record.code.trim().toUpperCase()) || locations.some((item) => item.id === record.code.trim().toUpperCase())) && !records.some((item) => item.code === record.code && item.id === record.id) && !locations.some((item) => item.id === record.id && item.id === record.code)) { setMessage('Já existe um local com este código nesta safra.'); return; }
    setBusy(true); setMessage('');
    try {
      const now = new Date().toISOString();
      const next: LocalGISRecord = { ...record, code: record.code.trim().toUpperCase(), name: record.name.trim(), updatedAt: now, version: record.version + 1, history: [...record.history, { id: makeId(), action: record.version === 1 ? 'Cadastro' : 'Edição', summary: historyText.trim() || 'Geometria ou dados cadastrais atualizados.', timestamp: now }] };
      await putLocalGIS(next);
      onUpsertLocation({ code: next.code, name: next.name, city: next.city, uf: next.uf || 'RS', region: next.rha, lat: next.center[1], lng: next.center[0] });
      setRecord(next); setRecords((current) => [...current.filter((item) => item.id !== next.id), next]); setHistoryText(''); setMessage('Local e geometria salvos na safra ' + harvestName + '.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o local.'); }
    finally { setBusy(false); }
  }
  function setSearchCenter(lng: number, lat: number) {
    if (record) {
      patchRecord({ center: [lng, lat], zoom: 17 });
      setFitToken((value) => value + 1);
    } else {
      const draft = newLocalGISRecord(harvestId, lat, lng);
      draft.zoom = 17;
      focusSession(draft, { tab: 'overview', tool: 'pan', selectedMapId: null, points: [] });
    }
  }
  async function searchPlace() {
    if (!search.trim()) return;
    const normalizedSearch = search.trim().toLocaleLowerCase('pt-BR');
    const localMatch = locations.find((item) => [item.name, item.id, item.city].some((value) => value?.toLocaleLowerCase('pt-BR').includes(normalizedSearch)));
    if (localMatch) { openExisting(localMatch); return; }
    const savedMatch = records.find((item) => [item.name, item.code, item.city].some((value) => value?.toLocaleLowerCase('pt-BR').includes(normalizedSearch)));
    if (savedMatch) { openStored(savedMatch); return; }
    const decimal = search.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)$/);
    const utm = search.trim().match(/^(?:UTM\s*)?(\d{1,2})\s*([NS])?\s*[,; ]\s*(\d{5,7})\s*[,; ]\s*(\d{6,8})$/i);
    if (decimal) { const lat = Number(decimal[1]), lng = Number(decimal[2]); if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { setSearchCenter(lng, lat); return; } }
    if (utm) { const point = utmToLonLat(Number(utm[3]), Number(utm[4]), Number(utm[1]), (utm[2] ?? 'S').toUpperCase() as 'N'|'S'); setSearchCenter(point[0], point[1]); return; }
    setBusy(true);
    try {
      const response = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(search.trim()));
      if (!response.ok) throw new Error('Busca indisponível. Tente coordenadas decimais ou UTM.');
      const results = await response.json() as Array<{lat:string;lon:string;display_name:string}>;
      if (!results.length) throw new Error('Nenhum endereço foi encontrado.');
      setSearchCenter(Number(results[0].lon), Number(results[0].lat)); setMessage(results[0].display_name);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha na busca do local.'); }
    finally { setBusy(false); }
  }
  async function importFile(file?: File) {
    if (!file || !record) return;
    setBusy(true);
    try {
      const features = await importedFeatures(file);
      setFitToken((value) => value + 1);
      const polygons = features.filter((feature) => feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon');
      const pointsAndLines = features.filter((feature) => feature.geometry && !['Polygon','MultiPolygon'].includes(feature.geometry.type));
      if (!polygons.length) throw new Error('O arquivo não contém polígonos para usar como limite do local.');
      const geometries = polygons.map((feature) => feature.geometry as LocalGeometry);
      const polygonCoordinates = geometries.reduce<Position[][][]>((all, geometry) => { if (geometry.type === 'Polygon') all.push(geometry.coordinates); else if (geometry.type === 'MultiPolygon') all.push(...geometry.coordinates); return all; }, []);
      const combined: LocalGeometry = geometries.length === 1 ? geometries[0] : { type: 'MultiPolygon', coordinates: polygonCoordinates };
      patchRecord({ boundary: { type: 'Feature', id: record.code || record.id, geometry: combined, properties: { name: record.name, sourceFile: file.name } }, center: [geometryBounds(combined) ? (geometryBounds(combined)![0][1] + geometryBounds(combined)![1][1]) / 2 : record.center[0], geometryBounds(combined) ? (geometryBounds(combined)![0][0] + geometryBounds(combined)![1][0]) / 2 : record.center[1]], subAreaLayers: pointsAndLines.length ? [...record.subAreaLayers, { id: makeId(), name: 'Elementos importados', kind: 'other', visible: true, features: pointsAndLines }] : record.subAreaLayers });
      setMessage(file.name + ' importado. Revise o limite e salve o local.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível importar o arquivo.'); }
    finally { setBusy(false); }
  }
  async function addAttachment(file?: File) {
    if (!file || !record) return;
    try {
      const attachment = await putLocalGISAttachment(record.id, file);
      patchRecord({ attachments: [...record.attachments, attachment] }); setMessage('Anexo armazenado no navegador.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível armazenar o anexo.'); }
  }
  async function downloadAttachment(attachment: LocalAttachment) {
    const file = await getLocalGISAttachment(attachment.id);
    if (!file) { setMessage('O arquivo anexado não está disponível neste navegador.'); return; }
    const url = URL.createObjectURL(file.blob); const link = document.createElement('a'); link.href = url; link.download = file.name; link.click(); URL.revokeObjectURL(url);
  }
  function addHistory() {
    if (!record || !historyText.trim()) return;
    const event = { id: makeId(), action: 'Anotação', summary: historyText.trim(), timestamp: new Date().toISOString() };
    patchRecord({ history: [...record.history, event] }); setHistoryText(''); setMessage('Anotação adicionada. Salve o local para persistir.');
  }
  function addCustomProperty() {
    if (!record || !customField.trim()) return;
    patchRecord({ customProperties: { ...record.customProperties, [customField.trim()]: customValue } }); setCustomField(''); setCustomValue('');
  }
  function leaveGIS(next = onExit) {
    const hasDrafts = openTabIds.some((id) => {
      const target = record?.id === id ? record : sessionCache.current.get(id)?.record;
      return Boolean(target && hasUnsavedEdits(target));
    });
    if (hasDrafts && !window.confirm('Há alterações não salvas em uma ou mais abas. Sair e descartar os rascunhos?')) return;
    setRecord(null); setOpenTabIds([]); sessionCache.current.clear(); setSelectedMapId(null); setTool('pan'); setPoints([]); next();
  }

  const mapCenter = record?.center ?? [-53.05, -29.63] as Position;
  const recordSaved = Boolean(record && (records.some((item) => item.id === record.id) || locations.some((item) => item.id === record.id)));
  const screenState = allocation ? 'ALLOCATE_MAP' : !record || !panelOpen ? 'EXPLORE' : recordSaved ? 'MANAGE_LOCAL' : 'CREATE_LOCATION';
  const showBrowser = browserOpen && screenState === 'EXPLORE';
  const localTrials = useMemo(() => record ? trials.filter((trial) => trial.locationId === record.code) : [], [record?.code, trials]);
  const localTrialIds = useMemo(() => new Set(localTrials.map((trial) => trial.id)), [localTrials]);
  const visibleLocations = useMemo(() => {
    if (!networkGroup) return locations;
    const matching = new Set(trials.filter((trial) => classifyTrialMapGroups(trial).some((group) => group === networkGroup)).map((trial) => trial.locationId));
    return locations.filter((location) => matching.has(location.id));
  }, [locations, trials, networkGroup]);
  const mapLocations = visibleLocations.filter((location) => Number.isFinite(location.lat) && Number.isFinite(location.lng) && Math.abs(location.lat) <= 90 && Math.abs(location.lng) <= 180);
  const localTasks = record ? schedule.filter((item) => item.locationId === record.code || localTrialIds.has(item.trialId)) : [];
  const localLogs = record ? activities.filter((item) => item.locationId === record.code || localTrialIds.has(item.trial)) : [];
  const gps = record ? (locations.find((item) => item.id === record.code) ?? { lat: record.center[1], lng: record.center[0] }) : null;
  const statusPoint = cursorPosition ?? record?.center ?? null;
  const statusUtm = statusPoint ? lonLatToUtm(statusPoint[0], statusPoint[1]) : null;
  const scaleLatitude = statusPoint?.[1] ?? 0;
  const scaleDenominator = Math.max(1, Math.round((156543.03392 * Math.cos(scaleLatitude * Math.PI / 180) / 2 ** mapZoomLevel) / .000264583));
  const scaleBarMeters = 80 * scaleDenominator * .000264583;
  const scaleBarLabel = scaleBarMeters >= 1000 ? (scaleBarMeters / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' km' : Math.round(scaleBarMeters).toLocaleString('pt-BR') + ' m';
  const boundaryGeometry = record?.boundary?.geometry ?? null;
  const perimeterMeters = geometryPolygons(boundaryGeometry).reduce((sum, polygon) => sum + polygon.reduce((part, ring) => part + lineLengthMeters(ring), 0), 0);

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (allocation) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input,textarea,select,[contenteditable="true"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (record && !locked && !busy) void saveRecord();
      } else if (event.key === 'Escape') {
        if (points.length) { setPoints([]); setTool('pan'); }
        else if (panelOpen) setPanelOpen(false);
        else if (browserOpen) setBrowserOpen(false);
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'n' && !locked) {
        newLocal();
      } else if (!event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'm' && record) {
        setPoints([]); setTool('measure');
      }
    }
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [panelOpen, browserOpen, points.length, record, locked, saveRecord, newLocal, allocation]);

  if (screenState === 'ALLOCATE_MAP' && allocation) {
    return <div className="local-gis-root local-gis-allocation-shell" data-state={screenState}>
      {renderAllocation(allocation.locationId, allocation.mapId, record?.boundary?.geometry ?? null, () => { setAllocation(null); setSelectedMapId(null); setTab('trials'); setPanelOpen(true); }, refreshMapCatalogs, () => { setAllocation(null); setSelectedMapId(null); setTab('history'); setPanelOpen(true); })}
    </div>;
  }
  return <div className="local-gis-root local-gis-exclusive" data-state={screenState} role="application" aria-label="Cadastro e gerenciamento geográfico de locais">
    <header className="local-gis-header">
      <button type="button" className="local-gis-nav-toggle" aria-expanded={showBrowser} aria-label={showBrowser ? 'Recolher navegador de locais' : 'Abrir navegador de locais'} title="Navegador de locais" onClick={() => { if (screenState === 'EXPLORE') setBrowserOpen((open) => !open); else { setPanelOpen(false); setBrowserOpen(true); } }}>☰</button>
      <div className="local-gis-header-context">
        <nav className="local-gis-breadcrumb" aria-label="Caminho do local">
          <span>{harvestName}</span><span aria-hidden="true">›</span><strong>{record?.name || record?.code || 'Cadastro e gestão GIS'}</strong>
        </nav>
        <label className="local-gis-spatial-search">
          <span aria-hidden="true">⌕</span>
          <input aria-label="Buscar endereço, nome, coordenada Lat/Long ou UTM" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void searchPlace(); }} placeholder="Buscar endereço, local, Lat/Long ou UTM" />
          <button type="button" onClick={() => void searchPlace()} disabled={busy}>Buscar</button>
        </label>
        <div className="local-gis-open-tabs" aria-label="Locais abertos">
          {openTabIds.map((id) => {
            const session = sessionCache.current.get(id);
            const openedRecord = record?.id === id ? record : session?.record ?? records.find((item) => item.id === id);
            const label = openedRecord?.name || openedRecord?.code || 'Novo local';
            return <span className="local-gis-tab" key={id}>
              <button type="button" className={record?.id === id ? 'active' : ''} onClick={() => activateOpenTab(id)} title={label}>{label}</button>
              <button type="button" className="local-gis-tab-close" onClick={() => closeOpenTab(id)} aria-label={'Fechar ' + label} title="Fechar aba">×</button>
            </span>;
          })}
          <button type="button" className="local-gis-new-tab" disabled={locked} aria-label="Novo local" title="Novo local (N)" onClick={newLocal}>＋</button>
        </div>
      </div>
      <div className="local-gis-head-actions">
        <button type="button" onClick={() => leaveGIS()}>Voltar</button>
      </div>
    </header>

    <div className="local-gis-toolbar" role="toolbar" aria-label="Ferramentas do mapa">
      <button type="button" className={tool === 'pan' ? 'active' : ''} title="Mover o mapa e editar vértices" aria-pressed={tool === 'pan'} onClick={() => { setTool('pan'); setPoints([]); }}><span aria-hidden="true">✥</span><span>Mover</span></button>
      <button type="button" className={tool === 'boundary' ? 'active' : ''} disabled={!record || locked} title="Desenhar ou atualizar o perímetro" aria-pressed={tool === 'boundary'} onClick={() => { setTool('boundary'); setPoints([]); }}><span aria-hidden="true">⬠</span><span>Perímetro</span></button>
      <button type="button" className={tool === 'subarea' ? 'active' : ''} disabled={!record || locked} title="Desenhar subárea" aria-pressed={tool === 'subarea'} onClick={() => { setTool('subarea'); setPoints([]); if (recordSaved) setTab('subareas'); }}><span aria-hidden="true">▧</span><span>Subárea</span></button>
      <button type="button" className={tool === 'marker' ? 'active' : ''} disabled={!record || locked} title="Adicionar ponto de interesse" aria-pressed={tool === 'marker'} onClick={() => setTool('marker')}><span aria-hidden="true">⌖</span><span>Ponto</span></button>
      <button type="button" className={tool === 'measure' ? 'active' : ''} disabled={!record} title="Medir distância, área e perímetro (M)" aria-pressed={tool === 'measure'} onClick={() => { setTool('measure'); setPoints([]); }}><span aria-hidden="true">⌁</span><span>Medir</span></button>
      <label className="local-gis-layer-select"><span>Base</span><select aria-label="Camada base" value={record?.baseLayer ?? 'satellite'} disabled={!record} onChange={(event) => patchRecord({ baseLayer: event.target.value as LocalGISRecord['baseLayer'] })}><option value="satellite">Satélite</option><option value="hybrid">Híbrido</option><option value="terrain">Terreno</option><option value="street">Ruas</option></select></label>
      <label className="local-gis-file-button" title="Importar GeoJSON, KML, KMZ ou shapefile ZIP"><span aria-hidden="true">↑</span><span>Importar</span><input type="file" accept=".geojson,.json,.kml,.kmz,.zip" disabled={!record || locked || busy} onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
      {(tool === 'boundary' || tool === 'subarea' || tool === 'measure') && <button type="button" className="local-gis-finish-tool" onClick={finishGeometry}>{tool === 'measure' ? 'Concluir medida' : 'Concluir desenho'}</button>}
      {points.length > 0 && <button type="button" className="local-gis-clear-tool" onClick={() => setPoints([])}>Limpar</button>}
      {record && <details className="local-gis-tools-more"><summary>Mais</summary><div>{record && <><button type="button" onClick={() => exportGeoJson(record)}>Exportar GeoJSON</button><button type="button" onClick={() => exportKml(record)}>Exportar KML</button></>}</div></details>}
      {record && <button type="button" className="local-gis-panel-toggle" aria-expanded={panelOpen} onClick={() => setPanelOpen((open) => !open)}>{panelOpen ? 'Recolher painel' : 'Inspector'}</button>}
    </div>

    {showBrowser && <aside className="local-gis-browser" aria-label="Navegador de locais, croquis e ensaios">
      <div className="local-gis-browser-head">
        <div><small>{harvestName}</small><b>Locais e croquis</b></div>
        <button type="button" disabled={locked} onClick={newLocal}>＋ Novo</button>
      </div>
      <label className="local-gis-network-filter">Grupo de ensaio<select value={networkGroup} onChange={(event) => setNetworkGroup(event.target.value)}><option value="">Todos</option>{mapTrialGroups.map((group) => <option key={group}>{group}</option>)}</select></label>
      <div className="local-gis-local-list">
        {visibleLocations.map((location) => {
          const folders = mapCatalogs[location.id] ?? [];
          const localTrials = trials.filter((trial) => trial.locationId === location.id);
          const activityCount = schedule.filter((item) => localTrials.some((trial) => trial.id === item.trialId)).length;
          return (
            <section className="local-gis-location-tree" key={location.id}>
              <button className={`local-gis-tree-location ${record?.code === location.id ? 'active' : ''}`} onClick={() => openExisting(location)}>
                <b>{location.name}</b>
                <small>{location.id} · {location.city} · {location.plots.toLocaleString('pt-BR')} parcelas · {activityCount} atividades</small>
              </button>
              {folders.map((snapshot) => {
                const mapId = getMapFolderId(snapshot);
                const folderTrials = localTrials.filter((trial) => trial.mapId === mapId);
                const folderActivityCount = schedule.filter((item) => folderTrials.some((trial) => trial.id === item.trialId)).length;
                const savedLabel = snapshot.savedAt ? new Date(snapshot.savedAt).toLocaleDateString('pt-BR') : 'sem alterações salvas';
                const parcelLabel = Array.isArray(snapshot.plots) ? (snapshot.plots.length.toLocaleString('pt-BR') + ' parcelas') : 'geometria salva';
                return (
                  <div className="local-gis-tree-folder" key={mapId}>
                    <button className={`local-gis-tree-map ${selectedMapId === mapId ? 'active' : ''}`} onClick={() => openCroqui(location, mapId)}>
                      <b>▤ {getMapFolderName(snapshot)}</b>
                      <small>{snapshot.fileName || 'Croqui por lista'} · {savedLabel}</small>
                      <small>{parcelLabel} · {folderTrials.length} ensaios · {folderActivityCount} atividades</small>
                    </button>
                    {folderTrials.map((trial) => (
                      <button key={trial.id} className="local-gis-tree-trial" onClick={() => openCroqui(location, mapId)} title={trial.name + ' · ' + trial.plots + ' parcelas'}>
                        🌱 {trial.name}
                        <small>{trial.id} · {trial.plots.toLocaleString('pt-BR')} parcelas</small>
                      </button>
                    ))}
                  </div>
                );
              })}
              {!folders.length && <small className="local-gis-tree-empty">Sem pastas de croqui</small>}
            </section>
          );
        })}
        {!networkGroup && records.filter((item) => !locations.some((location) => location.id === item.code)).map((item) => (
          <button key={item.id} className={`local-gis-tree-location ${record?.id === item.id ? 'active' : ''}`} onClick={() => openStored(item)}>
            <b>{item.name || item.code}</b>
            <small>{item.code || 'Sem código'} · {item.city}</small>
          </button>
        ))}
      </div>
    </aside>}

    <section className="local-gis-map" aria-label="Mapa interativo">
      <MapContainer center={[mapCenter[1], mapCenter[0]]} zoom={record?.zoom ?? 9} scrollWheelZoom className="local-gis-leaflet">
        <MapStatusTracker onCursor={setCursorPosition} onZoom={setMapZoomLevel} />
        {record && screenState !== 'EXPLORE' ? <ActiveMap record={record} tool={tool} points={points} fitToken={fitToken} browserOpen={showBrowser} panelOpen={panelOpen} onMapPoint={onMapPoint} onVertex={updateVertex} /> : <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />}
        {screenState === 'EXPLORE' && <FitNetworkLocations locations={mapLocations} />}
        {screenState === 'EXPLORE' && mapLocations.map((location) =>
          <CircleMarker key={location.id} center={[location.lat, location.lng]} radius={7} pathOptions={{color:'#1a644f', fillOpacity:0.85}} eventHandlers={{click: () => openExisting(location)}}><Tooltip>{location.name}</Tooltip></CircleMarker>
        )}
      </MapContainer>
      {record && <div className="local-gis-measure-readout"><span>Área</span><b>{polygonAreaLabel(record.boundary?.geometry ?? null)}</b><span>Perímetro</span><b>{perimeterMeters ? perimeterMeters.toLocaleString('pt-BR',{maximumFractionDigits:1}) + ' m' : '—'}</b>{tool === 'measure' && points.length > 1 && <><span>Régua</span><b>{lineLengthMeters(points).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' m'}</b></>}</div>}
      {message && <div role="status" className="local-gis-message">{message}</div>}
    </section>

    {record && panelOpen && <aside className="local-gis-drawer" aria-label={recordSaved ? 'Gestão do local' : 'Cadastro do local'}>
      <header className="local-gis-inspector-head">
        <div><small>{recordSaved ? 'GESTÃO DO LOCAL' : 'CADASTRO DE LOCAL'}</small><h2>{record.name || record.code || 'Novo local'}</h2></div>
        <button type="button" onClick={() => setPanelOpen(false)} aria-label="Recolher Inspector">×</button>
      </header>
      <div className="local-gis-inspector-kpis">
        <span><small>ÁREA</small><b>{polygonAreaLabel(record.boundary?.geometry ?? null)}</b></span>
        <span><small>SAFRA</small><b>{harvestName}</b></span>
        <span><small>STATUS</small><b>{recordSaved ? 'Salvo' : record.boundary ? 'Pronto para salvar' : 'Rascunho'}</b></span>
      </div>
      {screenState === 'MANAGE_LOCAL' && <nav className="local-gis-inspector-tabs" aria-label="Seções do local">
        {([['overview','Visão Geral & GPS'],['trials','Ensaios & Croquis'],['history','Operações & Agenda'],['subareas','Camadas']] as Array<[PanelTab,string]>).map(([key,label]) => <button type="button" key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}
        <details className={`local-gis-more-tabs ${tab === 'attachments' || tab === 'settings' ? 'active' : ''}`}><summary>Mais</summary><div><button type="button" onClick={() => setTab('attachments')}>Anexos</button><button type="button" onClick={() => setTab('settings')}>Configurações</button></div></details>
      </nav>}
      <div className="local-gis-drawer-body">
        {tab === 'trials' && <section className="local-gis-croqui-manager">
          <div className="local-gis-croqui-actions">
            <button type="button" className="primary-button" disabled={locked || !locations.some((location) => location.id === record.code)} onClick={() => setAllocation({ locationId: record.code, mapId: null })}>Novo croqui</button>
            <button type="button" className="secondary-button" onClick={() => onExportLocal(record.code)}>Baixar XLSX mestre</button>
          </div>
          {(mapCatalogs[record.code] ?? []).map((snapshot) => {
            const mapId = getMapFolderId(snapshot);
            const folderTrials = localTrials.filter((trial) => trial.mapId === mapId);
            return <article className="local-gis-croqui-card" key={mapId}>
              <button type="button" className="local-gis-croqui-open" onClick={() => setAllocation({ locationId: record.code, mapId })}><b>{getMapFolderName(snapshot)}</b><small>{folderTrials.length} ensaios</small></button>
              <div className="local-gis-croqui-actions"><button type="button" className="secondary-button" onClick={() => leaveGIS(() => onPlotControl(record.code, mapId))}>Controle de parcelas</button></div>
              {!!folderTrials.length && <details className="local-gis-croqui-trial-list"><summary>Ensaios</summary>{folderTrials.map((trial) => <div key={trial.id}><span>{trial.name}</span><button type="button" className="danger-link" disabled={locked} onClick={() => { if (window.confirm('Excluir o ensaio ' + trial.name + ' e seus vínculos?')) void onDeleteTrial(trial.id).then(refreshMapCatalogs); }}>Excluir</button></div>)}</details>}
            </article>;
          })}
          {!mapCatalogs[record.code]?.length && <p>Nenhum croqui cadastrado neste local.</p>}
          <details className="local-gis-location-actions"><summary>Excluir local</summary><button type="button" className="danger-link" disabled={locked} onClick={async () => {
            if (!window.confirm('Excluir o local ' + record.name + ' e todos os croquis e registros vinculados?')) return;
            if (!await onDeleteLocation(record.code)) return;
            setRecords((items) => items.filter((item) => item.code !== record.code));
            setOpenTabIds((items) => removeLocalGISTab(items, record.id));
            sessionCache.current.delete(record.id);
            setRecord(null); setSelectedMapId(null); setTab('overview');
          }}>Excluir local e vínculos</button></details>
        </section>}
        {tab === 'overview' && <div className="local-gis-form">
          {screenState === 'MANAGE_LOCAL' && gps && <section className="local-gis-form-section">
            <b>Coordenadas de navegação</b><span>{gps.lat.toFixed(6)}, {gps.lng.toFixed(6)}</span>
            <a className="secondary-button" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${gps.lat},${gps.lng}`}>Abrir no Google Maps</a>
            <a className="secondary-button" target="_blank" rel="noopener noreferrer" href={`https://waze.com/ul?ll=${gps.lat},${gps.lng}&navigate=yes`}>Abrir no Waze</a>
            <button type="button" className="secondary-button" onClick={() => { onRouteStop(record.code); setMessage('Local adicionado à rota do dia.'); }}>Adicionar à rota do dia</button>
          </section>}
          <section className="local-gis-form-section"><span>Identificação</span>
            <label>Código / ID<input maxLength={80} disabled={locked || recordSaved} value={record.code} onChange={(event) => patchRecord({ code: event.target.value.toUpperCase() })} placeholder="Ex.: PF01" /></label>
            <label>Nome do local<input maxLength={160} disabled={locked} value={record.name} onChange={(event) => patchRecord({ name: event.target.value })} placeholder="Ex.: Santa Rosa" /></label>
            <div className="local-gis-form-row"><label>Município<input disabled={locked} value={record.city} onChange={(event) => patchRecord({ city: event.target.value })} /></label><label>UF<select disabled={locked} value={record.uf} onChange={(event) => patchRecord({ uf: event.target.value })}>{['RS','SC','PR','SP','MG','GO','MS','MT','BA','DF','Outro'].map((uf) => <option key={uf}>{uf}</option>)}</select></label></div>
          </section>
          <details className="local-gis-progressive-section" open={!recordSaved}><summary>Dados agronômicos e responsáveis</summary>
            <label>Categoria / tipo de uso<input maxLength={80} disabled={locked} value={record.category} onChange={(event) => patchRecord({ category: event.target.value })} /></label>
            <label>Responsável<input disabled={locked} value={record.owner} onChange={(event) => patchRecord({ owner: event.target.value })} /></label>
            <label>RHA<select disabled={locked} value={record.rha} onChange={(event) => patchRecord({ rha: event.target.value })}>{['RHA_1','RHA_2','RHA_3','RHA_4'].map((rha,index) => <option key={rha} value={rha}>RHA {['I','II','III','IV'][index]}</option>)}</select></label>
            <label>Observações<textarea rows={3} disabled={locked} value={record.notes} onChange={(event) => patchRecord({ notes: event.target.value })} /></label>
            <div className="local-gis-custom-fields"><b>Propriedades personalizadas</b><div className="local-gis-inline"><input value={customField} onChange={(event) => setCustomField(event.target.value)} placeholder="Campo" /><input value={customValue} onChange={(event) => setCustomValue(event.target.value)} placeholder="Valor" /><button type="button" onClick={addCustomProperty}>Adicionar</button></div>{Object.entries(record.customProperties).map(([key,value]) => <div key={key} className="local-gis-property"><span>{key}</span><input value={value} onChange={(event) => patchRecord({ customProperties: { ...record.customProperties, [key]: event.target.value } })} /><button type="button" onClick={() => { const next={...record.customProperties}; delete next[key]; patchRecord({customProperties:next}); }}>×</button></div>)}</div>
          </details>
          <section className="local-gis-geometry-summary"><b>Resumo geométrico</b><div className="local-gis-readonly-stats"><span>Área<b>{polygonAreaLabel(record.boundary?.geometry ?? null)}</b></span><span>Perímetro<b>{perimeterMeters ? perimeterMeters.toLocaleString('pt-BR',{maximumFractionDigits:1}) + ' m' : 'Desenhe ou importe um limite'}</b></span><span>Vértices<b>{record.boundary?.geometry?.type === 'Polygon' ? (record.boundary.geometry.coordinates[0]?.length ?? 1) - 1 : '—'}</b></span></div></section>
          {record.boundary && <button type="button" className="secondary-button" onClick={() => { setTool('pan'); setMessage('Arraste os vértices amarelos para editar o limite.'); }}>Editar vértices no mapa</button>}
        </div>}
        {tab === 'subareas' && <div className="local-gis-form">
          {(['orthomosaic', 'ndvi'] as const).map((key) => {
            const layer = record.rasters?.[key] ?? { url: '', opacity: .75, visible: false };
            const update = (patch: Partial<typeof layer>) => patchRecord({ rasters: { ...record.rasters, [key]: { ...layer, ...patch } } });
            return <section className="local-gis-form-section" key={key}>
              <b>{key === 'ndvi' ? 'NDVI' : 'Ortomosaico'}</b>
              <label>URL XYZ<input type="url" disabled={locked} placeholder="https://servidor/{z}/{x}/{y}.png" value={layer.url} onChange={(event) => update({ url: event.target.value.trim(), visible: false })} /></label>
              <label>Opacidade<input type="range" min="0" max="1" step=".05" disabled={locked} value={layer.opacity} onChange={(event) => update({ opacity: Number(event.target.value) })} /></label>
              <button type="button" disabled={locked || !/^https:\/\//i.test(layer.url) || !['{z}','{x}','{y}'].every((part) => layer.url.includes(part))} onClick={() => update({ visible: !layer.visible })}>{layer.visible ? 'Ocultar camada' : 'Exibir camada'}</button>
            </section>;
          })}
          <p>Gerencie as camadas internas, subáreas, pontos de coleta e infraestrutura vinculados ao local.</p><label>Nome da subárea<input value={subAreaName} onChange={(event) => setSubAreaName(event.target.value)} placeholder="Ex.: Talhão norte" /></label><label>Categoria<input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="Talhão, coleta, infraestrutura…" /></label><button type="button" disabled={locked} onClick={() => { setTool('subarea'); setPoints([]); setMessage('Clique nos vértices da subárea e conclua o desenho na barra do mapa.'); }}>Desenhar polígono da subárea</button><button type="button" disabled={locked} onClick={() => setTool('marker')}>Adicionar ponto no mapa</button>{record.subAreaLayers.map((layer) => <section className="local-gis-layer-row" key={layer.id}><label><input type="checkbox" checked={layer.visible} onChange={(event) => patchRecord({ subAreaLayers: record.subAreaLayers.map((item) => item.id === layer.id ? {...item,visible:event.target.checked}:item) })} /><b>{layer.name}</b></label><small>{layer.features.length} elemento(s) · {layer.kind}</small></section>)}</div>}
        {tab === 'history' && (() => {
          const location = locations.find((item) => item.id === record.code);
          return location ? renderOperations(location, localTasks, localLogs) : <p>Salve o local para organizar as demandas.</p>;
        })()}
        {tab === 'attachments' && <div className="local-gis-form"><p>Arquivos e documentos ficam guardados no armazenamento local deste navegador.</p><label className="local-gis-attach">Adicionar arquivo<input type="file" onChange={(event) => { void addAttachment(event.target.files?.[0]); event.target.value=''; }} /></label>{record.attachments.map((item) => <button type="button" className="local-gis-attachment" key={item.id} onClick={() => void downloadAttachment(item)}><b>{item.name}</b><small>{(item.sizeBytes / 1024 / 1024).toFixed(2)} MB · {new Date(item.uploadedAt).toLocaleDateString('pt-BR')}</small></button>)}</div>}
        {tab === 'settings' && <div className="local-gis-form"><details><summary>Histórico técnico do local</summary><label>Anotação<textarea value={historyText} onChange={(event) => setHistoryText(event.target.value)} /></label><button type="button" disabled={locked} onClick={addHistory}>Adicionar ao histórico</button>{[...record.history].reverse().map((item) => <p key={item.id}>{item.summary}</p>)}</details><p>Preferências da navegação e formatos de exportação deste local.</p><label>Camada base<select value={record.baseLayer} onChange={(event) => patchRecord({baseLayer:event.target.value as LocalGISRecord['baseLayer']})}><option value="satellite">Satélite</option><option value="hybrid">Híbrido</option><option value="terrain">Terreno</option><option value="street">Ruas</option></select></label><label>Centro do mapa<input value={record.center[1].toFixed(6) + ', ' + record.center[0].toFixed(6)} onChange={(event) => { const match=event.target.value.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/); if(match) patchRecord({center:[Number(match[2]),Number(match[1])]}); }} /></label><button type="button" onClick={() => record && exportGeoJson(record)}>Exportar GeoJSON</button><button type="button" onClick={() => record && exportKml(record)}>Exportar KML</button></div>}
      </div>
      {tab !== 'trials' && <footer className="local-gis-inspector-actions">
        <button type="button" className="secondary-button" onClick={() => { const saved = records.find((item) => item.id === record.id); if (saved) { setRecord(saved); sessionCache.current.set(saved.id, { record: saved, selectedMapId, tab, points: [], tool: 'pan' }); setMessage('Alterações descartadas.'); } else closeOpenTab(record.id); }}>Cancelar</button>
        <button type="button" className="primary-button" disabled={locked || busy} onClick={() => void saveRecord()}>{busy ? 'Salvando…' : recordSaved ? 'Salvar alterações' : 'Salvar Local'}</button>
      </footer>}
    </aside>}
    {record && !panelOpen && <button type="button" className="local-gis-open-drawer" onClick={() => setPanelOpen(true)}>Abrir Inspector</button>}

    <footer className="local-gis-statusbar" aria-label="Status do mapa">
      <span><small>Lat/Long</small><b>{statusPoint ? statusPoint[1].toFixed(6) + ', ' + statusPoint[0].toFixed(6) : '—'}</b></span>
      <span><small>UTM</small><b>{statusUtm ? statusUtm.zone + statusUtm.hemisphere + ' · ' + Math.round(statusUtm.easting).toLocaleString('pt-BR') + ' E / ' + Math.round(statusUtm.northing).toLocaleString('pt-BR') + ' N' : '—'}</b></span>
      <span className="local-gis-status-scale"><small>Escala</small><i className="local-gis-scale-graphic" aria-hidden="true"></i><b>1:{scaleDenominator.toLocaleString('pt-BR')} · {scaleBarLabel}</b></span>
      <span><small>Zoom</small><b>{mapZoomLevel.toFixed(1)}</b></span>
      <span><small>CRS</small><b>{statusUtm ? 'EPSG:' + (statusUtm.hemisphere === 'S' ? '327' : '326') + String(statusUtm.zone).padStart(2, '0') : 'WGS 84'}</b></span>
    </footer>
  </div>;
}
