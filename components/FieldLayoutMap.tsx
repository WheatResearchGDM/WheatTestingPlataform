'use client';

import type { Workbook } from 'exceljs';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { divIcon, latLngBounds } from 'leaflet';
import { MapContainer, Marker, Polygon, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LayoutPlot, MapStyle, TrialAllocation, IssueKind, PlotIssue, PlotHistoryEntry, LayoutSettings, AreaMetadata, LayoutSnapshot, LayoutFinalization } from '../domain/layout';
export type { LayoutPlot, LayoutFinalization, PlotIssue, TrialAllocation } from '../domain/layout';
import LayoutMovePreview from './LayoutMovePreview';
import PlotCanvasLayer from './PlotCanvasLayer';
import LayoutBaseTiles from './LayoutBaseTiles';
import { parsePlantingSheet } from '../lib/plantingImport';
import { layoutGridBounds, projectLayoutPlots, trialSilhouettes } from '../lib/layoutGeometry';
import PlotDataCard from './PlotDataCard';
import { duplicatePlotIds, lastPlotColumn, plotCellKey, plotIssueFor } from '../lib/plotIdentity';
import { linkSpreadsheetToPlots } from '../lib/plotSpreadsheetClient';
import { applySpreadsheetData, plotSpreadsheetInfo, spreadsheetTargets } from '../lib/plotSpreadsheetApply';
import { downloadFile } from '../lib/fileDownload';
import { carryPlotRecords, retainedAllocations } from '../lib/layoutRevision';
import { downloadOccurrenceWorkbook, trialIssuesFor } from '../lib/mapOccurrences';
import { phenologyCalendar, profileForRha, readPhenologyProfiles } from '../lib/phenology';
import { normalizeRha, rhaName, rhas, type RhaCode } from '../lib/rha';
import { downloadPlotTemplate } from '../lib/plotTemplate';
import { categoryAllocationId, prepareLayout } from '../lib/prepareLayout';
import { validateLayout } from '../lib/layoutValidation';
import { writeStorageBatch } from '../lib/storage';
import { getLocationMapUsage, mapCatalogIndex, readMapCatalog, writeMapCatalog } from '../lib/mapStorage';
import ListLayoutBeta from './ListLayoutBeta';
import { parseLayout, stringifyLayout } from '../lib/layoutStorage';
import { defaultTrialMapColor } from '../lib/trialMapColors';
import { getMapFolderName } from '../lib/mapFolders';
import { moveLayoutPlot } from '../lib/moveLayoutPlot';

const layoutTools = [
  { id: 'grade', label: 'Grade e ciclo', icon: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18' },
  { id: 'position', label: 'Mover e posicionar', icon: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3' },
  { id: 'trials', label: 'Ensaios e intervalos', icon: 'M4 6h4m4 0h8M4 12h4m4 0h8M4 18h4m4 0h8' },
  { id: 'dimensions', label: 'Dimensões e espaçamento', icon: 'M3 15L15 3l6 6L9 21zM8 10l3 3m1-7l3 3m1-7l2 2' },
  { id: 'sheet', label: 'Planilha de parcelas', icon: 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h8' },
  { id: 'issues', label: 'Ocorrências de campo', icon: 'M12 3L2 20h20zM12 9v5m0 2v1' },
  { id: 'layers', label: 'Camadas e exportação', icon: 'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5' },
  { id: 'settings', label: 'Pastas e dados da área', icon: 'M3 6h7l2 2h9v11H3z' },
] as const;
type LayoutTool = typeof layoutTools[number]['id'];

function ToolIcon({ path }: { path: string }) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

type LayoutTrial = { id: string; name: string; type: string; subtype?: string; plots: number };

const defaultAreaTypes = ['Ensaios', 'Coleções', 'PDs', 'Founder', 'Segregantes', 'Ensaios de N', 'Ensaios de fungicida', 'Nursery', 'Multiqualidades', 'Outro'];

const palette = ['#1f77b4','#e07b39','#3f8f5b','#8d5bb4','#d5a021','#c44e52','#2f8f9d','#7a6b3a'];

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' })[character] ?? character);
}

function isUtilityPlot(plot: LayoutPlot) {
  const label = plot.plotId.trim().toUpperCase();
  return label.includes('PULV') || label.includes('LNX');
}

function excelFillColor(fill: unknown) {
  if (!fill || typeof fill !== 'object') return undefined;
  const source = fill as { type?: string; pattern?: string; fgColor?: { argb?: string; indexed?: number } };
  if (source.type !== 'pattern' || source.pattern === 'none') return undefined;
  const argb = source.fgColor?.argb?.replace(/^#/, '').toUpperCase();
  if (argb && /^[0-9A-F]{6}$/.test(argb)) return `#${argb}`;
  if (argb && /^[0-9A-F]{8}$/.test(argb) && argb.slice(0, 2) !== '00') return `#${argb.slice(2)}`;
  const indexedColors: Record<number, string> = {
    0:'#000000', 1:'#FFFFFF', 2:'#FF0000', 3:'#00FF00', 4:'#0000FF', 5:'#FFFF00', 6:'#FF00FF', 7:'#00FFFF',
    8:'#000000', 9:'#FFFFFF', 10:'#FF0000', 11:'#00FF00', 12:'#0000FF', 13:'#FFFF00', 14:'#FF00FF', 15:'#00FFFF',
    16:'#800000', 17:'#008000', 18:'#000080', 19:'#808000', 20:'#800080', 21:'#008080', 22:'#C0C0C0', 23:'#808080'
  };
  return source.fgColor?.indexed === undefined ? undefined : indexedColors[source.fgColor.indexed];
}

function ZoomTracker({ onZoom }: { onZoom: (zoom: number) => void }) {
  useMapEvents({ zoomend(event) { onZoom(event.target.getZoom()); } });
  return null;
}

function LayoutCenter({ center, dragging }: { center: [number, number]; dragging: boolean }) {
  const map = useMap();
  useEffect(() => { if (!dragging) map.panTo(center, { animate: false }); }, [map, center[0], center[1], dragging]);
  return null;
}

function FitLayoutBounds({ positions, token }: { positions: Array<{ positions: [number, number][] }>; token: number }) {
  const map = useMap();
  const fittedToken = useRef(-1);
  useEffect(() => {
    const element = map.getContainer();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize({ pan: false, debounceMoveend: true }));
    });
    observer.observe(element);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [map]);
  useEffect(() => {
    if (fittedToken.current === token || !positions.length) return;
    const bounds = latLngBounds([]);
    for (const parcel of positions) for (const corner of parcel.positions) bounds.extend(corner);
    if (!bounds.isValid()) return;
    fittedToken.current = token;
    map.invalidateSize({ pan: false });
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 22, animate: false });
  }, [map, positions, token]);
  return null;
}

export default function FieldLayoutMap({ location, trials, harvestId, onClose, onFinalize, readOnly = false, initialMapId, createNewMap = false }: { location: { id: string; name: string; city: string; lat: number; lng: number; region?: string; rha?: string }; trials: LayoutTrial[]; harvestId: string; onClose: () => void; onFinalize?: (payload: LayoutFinalization) => void; readOnly?: boolean; initialMapId?: string; createNewMap?: boolean }) {
  const legacyStorageKey = `field-wheat-layout-${harvestId}-${location.id}`;
  const catalogKey = `field-wheat-layout-catalog-${harvestId}-${location.id}`;
  const defaults: LayoutSettings = { plotLength: 1, plotWidth: 6, gapLength: .1, gapWidth: 0, rotation: Number(localStorage.getItem('field-wheat-last-rotation') || 0), flipX: false, flipY: false, mapStyle: 'google', showPlotIds: false, center: [location.lat, location.lng], trialLabels: {}, trialVisibility: {} };
  const [savedLayouts, setSavedLayouts] = useState<LayoutSnapshot[]>(() => { try { const catalog = parseLayout<LayoutSnapshot[]>(localStorage.getItem(catalogKey) ?? '[]') as LayoutSnapshot[]; if (catalog.length) return catalog; const legacy = parseLayout<LayoutSnapshot | null>(localStorage.getItem(legacyStorageKey) ?? 'null') as LayoutSnapshot | null; return legacy ? [{ ...legacy, metadata: { city: legacy.metadata?.city ?? location.city, areaType: legacy.metadata?.areaType ?? 'Ensaios', plannedSowingDate: legacy.metadata?.plannedSowingDate ?? '', detectionThreshold: legacy.metadata?.detectionThreshold ?? 1, mapId: 'mapa-1', mapName: legacy.metadata?.mapName ?? 'Mapa principal' } }] : []; } catch { return []; } });
  const [storageInitializing, setStorageInitializing] = useState(true);
  const newMapIdRef = useRef<string | null>(null);
  if (createNewMap && !newMapIdRef.current) newMapIdRef.current = `mapa-${Date.now()}`;
  const [mapUsage, setMapUsage] = useState<{ usedBytes: number; limitBytes: number }>({ usedBytes: 0, limitBytes: 2 * 1024 ** 3 });
  const [activeMapId, setActiveMapId] = useState(() => newMapIdRef.current ?? initialMapId ?? savedLayouts[0]?.metadata?.mapId ?? 'mapa-1');
  const [savedSnapshot, setSavedSnapshot] = useState<LayoutSnapshot | null>(() => createNewMap ? null : savedLayouts.find((item) => (item.metadata?.mapId ?? 'mapa-1') === activeMapId) ?? savedLayouts[0] ?? null);
  const initial = { ...defaults, ...(savedSnapshot?.settings ?? {}) };
  const [tool, setTool] = useState<LayoutTool | null>(createNewMap ? 'grade' : null);
  const [moveRequest, setMoveRequest] = useState(0);
  const [gridBounds, setGridBounds] = useState<LayoutSettings['gridBounds']>(initial.gridBounds);
  const [widthHorizontal, setWidthHorizontal] = useState(initial.widthHorizontal ?? false);
  const [generatedFromList, setGeneratedFromList] = useState(initial.generatedFromList ?? false);
  const [plotLength, setPlotLength] = useState(initial.plotLength);
  const [plotWidth, setPlotWidth] = useState(initial.plotWidth);
  const [gapLength, setGapLength] = useState(initial.gapLength);
  const [gapWidth, setGapWidth] = useState(initial.gapWidth);
  const [rotation, setRotation] = useState(initial.rotation);
  useEffect(() => { if (isFinite(rotation)) localStorage.setItem('field-wheat-last-rotation', String(rotation)); }, [rotation]);
  const [movePending, setMovePending] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [flipX, setFlipX] = useState(initial.flipX);
  const [flipY, setFlipY] = useState(initial.flipY);
  const [mapStyle, setMapStyle] = useState<MapStyle>(initial.mapStyle);
  const [showPlotIds, setShowPlotIds] = useState(initial.showPlotIds);
  const [center, setCenter] = useState<[number, number]>(initial.center);
  const [centerInput, setCenterInput] = useState(`${initial.center[0].toFixed(6)}, ${initial.center[1].toFixed(6)}`);
  const [trialLabels, setTrialLabels] = useState<Record<string, string>>(initial.trialLabels);
  const [trialVisibility, setTrialVisibility] = useState<Record<string, boolean>>(initial.trialVisibility);
  const [importedPlots, setImportedPlots] = useState<LayoutPlot[] | null>(() => savedSnapshot?.plots ?? null);
  const [fileName, setFileName] = useState(() => savedSnapshot?.fileName ?? '');
  const [savedAt, setSavedAt] = useState(() => savedSnapshot?.savedAt ?? '');
  const [isEditing, setIsEditing] = useState(() => !readOnly);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) return; const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; }; window.addEventListener('beforeunload', beforeUnload); return () => window.removeEventListener('beforeunload', beforeUnload); }, [dirty]);
  const [mapZoom, setMapZoom] = useState(19);
  const [fitBoundsToken, setFitBoundsToken] = useState(0);
  const [importing, setImporting] = useState(false);
  const importRequest = useRef(0);
  const activeMapRef = useRef(activeMapId);
  activeMapRef.current = activeMapId;
  useEffect(() => {
    let current = true;
    void (async () => {
      setStorageInitializing(true);
      try {
        let layouts = await readMapCatalog<LayoutSnapshot[]>(harvestId, location.id);
        if (!layouts) {
          const stored = parseLayout<LayoutSnapshot[]>(localStorage.getItem(catalogKey) ?? '[]');
          if (stored.some((snapshot) => Array.isArray(snapshot.plots) && snapshot.plots.length)) layouts = stored;
          else {
            const legacy = parseLayout<LayoutSnapshot | null>(localStorage.getItem(legacyStorageKey) ?? 'null');
            layouts = legacy ? [{ ...legacy, metadata: { city: legacy.metadata?.city ?? location.city, areaType: legacy.metadata?.areaType ?? 'Ensaios', plannedSowingDate: legacy.metadata?.plannedSowingDate ?? '', detectionThreshold: legacy.metadata?.detectionThreshold ?? 1, mapId: 'mapa-1', mapName: legacy.metadata?.mapName ?? 'Mapa principal' } }] : [];
          }
          if (layouts.length) {
            const usage = await writeMapCatalog(harvestId, location.id, layouts);
            localStorage.setItem(catalogKey, stringifyLayout(mapCatalogIndex(layouts)));
            localStorage.removeItem(legacyStorageKey);
            if (current) setMapUsage(usage);
          }
        }
        if (!current) return;
        const available = layouts ?? [];
        if (available.length) { try { localStorage.setItem(catalogKey, stringifyLayout(mapCatalogIndex(available))); } catch { /* The indexed map remains available if local metadata storage is full. */ } }
        setSavedLayouts(available);
        const selected = available.find((snapshot) => (snapshot.metadata?.mapId ?? 'mapa-1') === activeMapRef.current) ?? (createNewMap ? null : available[0] ?? null);
        if (selected) { setActiveMapId(selected.metadata?.mapId ?? 'mapa-1'); setSavedSnapshot(selected); restore(selected); }
        else if (createNewMap) { setSavedSnapshot(null); restore(null); setFolderName('Croqui ' + (available.length + 1)); setIsEditing(!readOnly); }
        setMapUsage(await getLocationMapUsage(location.id));
      } catch (error) {
        if (current) setImportError(error instanceof Error ? error.message : 'Não foi possível carregar os mapas deste local.');
      } finally { if (current) setStorageInitializing(false); }
    })();
    return () => { current = false; };
  }, [catalogKey, harvestId, location.id, legacyStorageKey, location.city, createNewMap]);
  const [importStatus, setImportStatus] = useState('');
  const workbookRef = useRef<Workbook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [sheetName, setSheetName] = useState('');
  const [importError, setImportError] = useState('');
  const [allocations, setAllocations] = useState<TrialAllocation[]>(() => savedSnapshot?.allocations ?? []);
  const [plotIssues, setPlotIssues] = useState<Record<string, PlotIssue>>(() => savedSnapshot?.plotIssues ?? {});
  const [trialHistory, setTrialHistory] = useState<NonNullable<LayoutSnapshot['trialHistory']>>({});
  const inheritedIssues = useMemo(() => trialIssuesFor(trialHistory), [trialHistory]);
  const [plotHistory, setPlotHistory] = useState<Record<string, PlotHistoryEntry[]>>(() => savedSnapshot?.plotHistory ?? {});
  const [selectedPlotId, setSelectedPlotId] = useState('');
  const [allocationName, setAllocationName] = useState('');
  const [editingAllocationId, setEditingAllocationId] = useState('');
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [issueScope, setIssueScope] = useState<'plot' | 'trial'>('plot');
  const [issueTrialId, setIssueTrialId] = useState('');
  const [issueKind, setIssueKind] = useState<IssueKind>('Observação');
  const [issueNote, setIssueNote] = useState('');
  const [replacementGenotype, setReplacementGenotype] = useState('');
  const savedMetadata = savedSnapshot?.metadata;
  const [city, setCity] = useState(savedMetadata?.city ?? location.city.replace(/\s*-\s*[A-Z]{2}$/, ''));
  const [areaTypes, setAreaTypes] = useState<string[]>(() => { try { const saved = JSON.parse(localStorage.getItem('field-wheat-area-types-v1') ?? '[]') as string[]; return [...new Set([...defaultAreaTypes, ...saved])]; } catch { return defaultAreaTypes; } });
  const [areaType, setAreaType] = useState(savedMetadata?.areaType ?? 'Ensaios');
  const [primaryTrialName, setPrimaryTrialName] = useState('');
  const [phenologyProfiles] = useState(readPhenologyProfiles);
  const locationRha = normalizeRha(location.rha) ?? normalizeRha(location.region);
  const [mapRha, setMapRha] = useState<RhaCode | undefined>(savedMetadata?.rha);
  const rha = locationRha ?? mapRha;
  const [phenologyId, setPhenologyId] = useState(savedMetadata?.phenologyProfileId ?? '');
  const regionalProfiles = phenologyProfiles.filter((profile) => normalizeRha(profile.region) === rha && Boolean(rha));
  const phenologyProfile = profileForRha(phenologyProfiles, rha, phenologyId);
  const [folderName, setFolderName] = useState(savedMetadata?.mapName ?? '');
  const [customAreaType, setCustomAreaType] = useState('');
  const [plannedSowingDate, setPlannedSowingDate] = useState(savedMetadata?.plannedSowingDate ?? '');
  const [detectionThreshold, setDetectionThreshold] = useState(savedMetadata?.detectionThreshold ?? 1);

  const generatedPlots = useMemo(() => {
    const next: LayoutPlot[] = [];
    const columns = 16;
    trials.forEach((trial) => {
      for (let index = 0; index < trial.plots; index += 1) {
        const position = next.length;
        next.push({ plotId: `${trial.id}-${String(index + 1).padStart(3, '0')}`, row: Math.floor(position / columns) + 1, col: position % columns + 1, genotype: `Tratamento ${index + 1}`, trialId: trial.id, sourceTrialId: trial.id });
      }
    });
    return next;
  }, [trials]);

  const plots = importedPlots ?? (savedSnapshot ? generatedPlots : []);
  const defaultTrialName = primaryTrialName.trim() || customAreaType.trim() || areaType;
  const hasUngroupedPlots = plots.some((plot) => !isUtilityPlot(plot) && (!plot.allocationId || plot.allocationId === categoryAllocationId));
  const duplicateIds = useMemo(() => duplicatePlotIds(plots), [plots]);
  const duplicateKey = duplicateIds.join('|');
  const [ignoreDuplicates, setIgnoreDuplicates] = useState(false);
  useEffect(() => { setIgnoreDuplicates(false); }, [duplicateKey, fileName]);
  const trialIds = useMemo(() => [...new Set(plots.map((plot) => plot.trialId))], [plots]);
  const largeMap = plots.length > 4000;
  const plotOptions = useMemo(() => [...new Set(plots.slice(0, 1500).map((plot) => plot.plotId))], [plots]);
  const colors = Object.fromEntries(trialIds.map((id, index) => { const allocation = allocations.find((item) => item.id === id); const trial = trials.find((item) => item.id === id); const name = allocation?.name ?? trialLabels[id] ?? trial?.name ?? ''; return [id, id === 'PULV' ? '#212121' : id === 'LNX' ? '#d7b229' : id === 'UNASSIGNED' ? '#8f9992' : allocation?.color ?? defaultTrialMapColor({ name, type: trial?.type }) ?? palette[index % palette.length]]; }));
  const trialName = (id: string) => id === 'UNASSIGNED' || id === categoryAllocationId ? defaultTrialName : trialLabels[id]?.trim() || trials.find((trial) => trial.id === id)?.name || (id === 'PULV' ? 'Pista Pulverização' : id === 'UNASSIGNED' ? 'Parcelas sem ensaio' : `Ensaio ${id}`);

  const polygons = useMemo(() => plots.map(projectLayoutPlots(plots, { gridBounds, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY }, center)),
    [plots, gridBounds, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY, center]);

  const silhouettes = useMemo(() => trialSilhouettes(polygons).map((shape) => ({ ...shape, color: allocations.find((allocation) => allocation.id === shape.id)?.color ?? '#2d7a57' })), [polygons, allocations]);

  const otherMapPolygons = useMemo(() => savedLayouts.filter((snapshot) => snapshot.metadata?.mapId !== activeMapId).flatMap((snapshot) => {
    const source = snapshot.plots ?? []; const settings = { ...defaults, ...(snapshot.settings ?? {}) }; if (!source.length) return [];
    const project = projectLayoutPlots(source, settings, settings.center);
    return trialSilhouettes(source.map(project)).filter((shape) => shape.positions.length >= 3).map((shape) => ({
      ...shape, mapId: snapshot.metadata?.mapId ?? '', mapName: snapshot.metadata?.mapName ?? 'Mapa cadastrado',
      areaType: snapshot.metadata?.areaType ?? 'Área',
    }));
  }), [savedLayouts, activeMapId]);

  const firstPlotByTrial = useMemo(() => {
    const first: Record<string, LayoutPlot> = {};
    plots.filter((plot) => !isUtilityPlot(plot) && plot.trialId !== 'UNASSIGNED').forEach((plot) => { const current = first[plot.trialId]; if (!current || plot.row < current.row || (plot.row === current.row && plot.col < current.col)) first[plot.trialId] = plot; });
    return first;
  }, [plots]);

  const largeMapLabels = useMemo(() => {
    if (!largeMap) return [];
    const project = projectLayoutPlots(plots, { gridBounds, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY }, center);
    return Object.entries(firstPlotByTrial).map(([id, plot]) => ({ id, position: project(plot).positions[0] }));
  }, [largeMap, firstPlotByTrial, plots, gridBounds, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY, center]);

  const brokenSequencePlotIds = useMemo(() => {
    const broken = new Set<string>();
    if (generatedFromList) return broken;
    const grouped = new Map<string, LayoutPlot[]>();
    plots.filter((plot) => !isUtilityPlot(plot)).forEach((plot) => { const key = plot.allocationId ?? plot.trialId; if (!grouped.has(key)) grouped.set(key, []); grouped.get(key)!.push(plot); });
    grouped.forEach((group) => {
      const ordered = [...group].sort((a, b) => a.row - b.row || a.col - b.col);
      for (let index = 1; index < ordered.length; index += 1) {
        const previous = Number(ordered[index - 1].plotId.match(/\d+(?!.*\d)/)?.[0]);
        const current = Number(ordered[index].plotId.match(/\d+(?!.*\d)/)?.[0]);
        if (Number.isFinite(previous) && Number.isFinite(current) && Math.abs(current - previous) > detectionThreshold) {
          broken.add(ordered[index - 1].plotId); broken.add(ordered[index].plotId);
        }
      }
    });
    return broken;
  }, [plots, detectionThreshold, generatedFromList]);

  function applyWorksheet(workbook: Workbook, name: string, source: string) {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) throw new Error('Selecione uma aba válida do Excel.');
    const neutralPlots = parsePlantingSheet(sheet, excelFillColor);
    const carried = carryPlotRecords(neutralPlots, plots, plotHistory, plotIssues, true);
    const nextAllocations = retainedAllocations(allocations, carried.plots);
    setSheetName(name); setGeneratedFromList(false); setWidthHorizontal(false); setGridBounds(undefined);
    setImportedPlots(carried.plots); setAllocations(nextAllocations); setPlotIssues(carried.plotIssues); setPlotHistory(carried.plotHistory); setSelectedPlotId('');
    setTrialLabels({ ...trialLabels, PULV: 'Pista Pulverização', LNX: 'Linha auxiliar', UNASSIGNED: 'Parcelas sem ensaio' });
    setTrialVisibility({}); setFileName(source); setDirty(true); setImportError('');
    setFitBoundsToken((value) => value + 1);
    const merged = neutralPlots.filter((plot) => (plot.colSpan ?? 1) > 1).length;
    setImportStatus(neutralPlots.length.toLocaleString('pt-BR') + ' parcelas carregadas da aba ' + name + (merged ? ' · ' + merged.toLocaleString('pt-BR') + ' agrupadas em sequência' : '') + (rha ? ' · ciclo de ' + rhaName(rha) + ' vinculado.' : ' · selecione o RHA para vincular o ciclo.'));
  }
  function changeWorksheet(name: string) {
    if (!workbookRef.current || (allocations.length && !window.confirm('Trocar a aba substitui a grade. Os registros das parcelas identificadas serão mantidos. Continuar?'))) return;
    try { applyWorksheet(workbookRef.current, name, fileName); }
    catch (error) { setImportError(error instanceof Error ? error.message : 'Não foi possível ler esta aba.'); }
  }
  async function importLayout(file?: File) {
    if (!file || !isEditing) return;
    if (plots.length && !window.confirm('Substituir as parcelas deste mapa pelo novo Excel? Os outros mapas do local serão mantidos.')) return;
    const request = ++importRequest.current; const mapId = activeMapId;
    setImporting(true); setImportError(''); setImportStatus('Lendo o croqui…');
    try {
      const { Workbook } = await import('exceljs');
      const workbook = new Workbook(); await workbook.xlsx.load(await file.arrayBuffer());
      if (request !== importRequest.current || mapId !== activeMapRef.current) return;
      const sheets = workbook.worksheets.filter((sheet) => sheet.state === 'visible');
      if (!sheets.length) throw new Error('A planilha não possui abas visíveis.');
      workbookRef.current = workbook; setSheetNames(sheets.map((sheet) => sheet.name));
      // Prefer a populated sheet, while keeping every visible sheet available to the user.
      const first = sheets.find((sheet) => sheet.name === 'Croqui de campo' && sheet.actualRowCount > 0) ??
        sheets.find((sheet) => sheet.actualRowCount > 0) ?? sheets[0];
      applyWorksheet(workbook, first.name, file.name);
    } catch (error) {
      if (request === importRequest.current && mapId === activeMapRef.current) {
        setImportError(error instanceof Error ? error.message : 'Não foi possível ler o Excel. Use um arquivo .xlsx com os PlotIDs nas células.'); setImportStatus('');
      }
    } finally { if (request === importRequest.current) setImporting(false); }
  }

  async function importPlotInformation(file?: File) {
    if (!file || !plots.length || !isEditing || importing || isSaving) return;
    const request = ++importRequest.current;
    setImporting(true); setImportError(''); setImportStatus('Lendo planilha de parcelas…');
    try {
      const prepared = prepareLayout(plots, allocations, defaultTrialName);
      const result = await linkSpreadsheetToPlots(file, spreadsheetTargets({ ...prepared, settings: currentSettings() }, defaultTrialName), (processed, total) => {
        if (request === importRequest.current) setImportStatus('Lendo planilha de parcelas… ' + Math.round(processed / Math.max(1, total) * 100) + '%');
      });
      if (request !== importRequest.current) return;
      const updated = applySpreadsheetData({ ...prepared, plotHistory }, result);
      if (updated.groupingChanged) {
        setAllocations(updated.allocations);
        setTrialLabels((labels) => ({ ...labels, ...Object.fromEntries(updated.allocations.map((item) => [item.id, item.name])) }));
      }
      setImportedPlots(updated.plots); setPlotHistory(updated.plotHistory); setDirty(true); setImportStatus(updated.message);
    } catch (error) {
      if (request === importRequest.current) { setImportError(error instanceof Error ? error.message : 'Não foi possível vincular a planilha.'); setImportStatus(''); }
    } finally { if (request === importRequest.current) setImporting(false); }
  }

  function currentSettings(): LayoutSettings { return { gridBounds, generatedFromList, widthHorizontal, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY, mapStyle, showPlotIds, center, trialLabels, trialVisibility }; }
  async function saveLayout(startNew = false) {
    if (!isEditing || savingRef.current || importing) return;
    if (!rha) { setImportError('Selecione o RHA para vincular o ciclo fenológico ao croqui.'); return; }
    if (movePending) { setImportError('Clique no mapa para fixar o croqui ou cancele o posicionamento.'); return; }
    savingRef.current = true; setIsSaving(true); setImportError('');
    try {
      const saved = new Date().toISOString();
      const category = customAreaType.trim() || areaType;
      const mapFolderName = folderName.trim() || primaryTrialName.trim() || category;
      const metadata: AreaMetadata = { city: city.trim(), areaType: category, plannedSowingDate, detectionThreshold, mapId: activeMapId, mapName: mapFolderName, trialName: primaryTrialName.trim(), rha, phenologyProfileId: phenologyProfile?.id };
      const prepared = prepareLayout(importedPlots ?? [], allocations, defaultTrialName);
      const settings = { ...currentSettings(), trialLabels: { ...trialLabels, ...Object.fromEntries(prepared.allocations.map((item) => [item.id, item.name])) } };
      const snapshot: LayoutSnapshot = { plots: prepared.plots, fileName, savedAt: saved, settings, allocations: prepared.allocations, plotIssues, plotHistory, trialHistory, metadata };
      validateLayout(snapshot);
      const previousCatalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, location.id) ?? savedLayouts;
      const previous = previousCatalog.find((item) => (item.metadata?.mapId ?? 'mapa-1') === activeMapId);
      if ((previous?.savedAt ?? '') !== (savedSnapshot?.savedAt ?? '')) {
        throw new Error('O croqui foi alterado em outra sessão. Reabra a versão salva antes de editar.');
      }
      const nextLayouts = [...previousCatalog.filter((item) => (item.metadata?.mapId ?? 'mapa-1') !== activeMapId), snapshot];
      const nextTypes = areaTypes.includes(category) ? areaTypes : [...areaTypes, category];
      const storageUpdates = { [catalogKey]: stringifyLayout(mapCatalogIndex(nextLayouts)), [legacyStorageKey]: null, 'field-wheat-area-types-v1': JSON.stringify(nextTypes) };
      const allocationStarts = new Map(prepared.allocations.map((allocation) => [allocation.id, allocation.startPlotId]));
      const firstCoordinates = new Map<string, [number, number]>();
      prepared.plots.forEach((plot, index) => {
        const id = plot.allocationId ?? plot.trialId;
        if (!firstCoordinates.has(id) && allocationStarts.get(id) === plot.plotId && polygons[index]) firstCoordinates.set(id, polygons[index].plotCenter);
      });
      const payload: LayoutFinalization = { storageUpdates, continueEditing: true, mapId: activeMapId, mapName: mapFolderName, location: { ...location, rha, region: rha, city: city.trim(), lat: center[0], lng: center[1] }, areaType: category, plannedSowingDate, fileName, allocations: prepared.allocations.map((allocation) => ({ ...allocation, firstPlotCoordinate: firstCoordinates.get(allocation.id) ?? center })), plots: prepared.plots, plotIssues, trialHistory, phenologyProfile };
      const usage = await writeMapCatalog(harvestId, location.id, nextLayouts);
      try {
        if (onFinalize) onFinalize(payload);
        else writeStorageBatch(storageUpdates);
      } catch (error) {
        await writeMapCatalog(harvestId, location.id, previousCatalog);
        throw error;
      }
      setMapUsage(usage);
      setImportedPlots(prepared.plots); setAllocations(prepared.allocations); setTrialLabels(settings.trialLabels);
      setSavedLayouts(nextLayouts); setSavedSnapshot(snapshot); setSavedAt(saved); setDirty(false); setAreaTypes(nextTypes); setAreaType(category); setCustomAreaType('');
      setImportStatus('Mapa e planejamento salvos.');
      // Keep the editor open; save actions remain in the fixed toolbar.
      if (startNew) {
        setMoveRequest(0);
        setPrimaryTrialName(''); setGridBounds(undefined); setTool('grade'); setMapRha(undefined); setPhenologyId(''); setTrialHistory({}); setIssueTrialId(''); setIssueScope('plot');
        workbookRef.current = null; setSheetNames([]); setSheetName(''); setActiveMapId('mapa-' + Date.now()); setSavedSnapshot(null); setImportedPlots([]); setFileName(''); setAllocations([]); setPlotIssues({}); setPlotHistory({}); setTrialLabels({}); setTrialVisibility({}); setSelectedPlotId(''); setSavedAt(''); setFolderName('Croqui ' + (nextLayouts.length + 1)); setImportStatus('Mapa anterior salvo. Carregue as parcelas do próximo mapa.');
      }
      setIsEditing(true);
    } catch (error) { setImportError(error instanceof Error ? error.message : 'Não foi possível salvar o mapa.'); }
    finally { savingRef.current = false; setIsSaving(false); }
  }
  function restore(snapshot: LayoutSnapshot | null) {
    importRequest.current += 1; setMoveRequest(0); workbookRef.current = null; setSheetNames([]); setSheetName(''); setImportError(''); setImportStatus(''); setImporting(false); setMovePending(false);
    const settings = { ...defaults, ...(snapshot?.settings ?? {}) };
    setPrimaryTrialName(snapshot?.metadata?.trialName ?? snapshot?.allocations?.find((item) => item.id === categoryAllocationId)?.name ?? '');
    setMapRha(snapshot?.metadata?.rha);
    setPhenologyId(snapshot?.metadata?.phenologyProfileId ?? '');
    setTrialHistory(snapshot?.trialHistory ?? {}); setIssueScope('plot'); setIssueTrialId('');
    setImportedPlots(snapshot?.plots ?? []); setGridBounds(settings.gridBounds); clearAllocationEditor();
    if (snapshot?.plots?.length) setFitBoundsToken((current) => current + 1);
    setFileName(snapshot?.fileName ?? ''); setSavedAt(snapshot?.savedAt ?? '');
    setGeneratedFromList(settings.generatedFromList ?? false); setWidthHorizontal(settings.widthHorizontal ?? false); setPlotLength(settings.plotLength); setPlotWidth(settings.plotWidth); setGapLength(settings.gapLength); setGapWidth(settings.gapWidth); setRotation(settings.rotation); setFlipX(settings.flipX); setFlipY(settings.flipY); setMapStyle(settings.mapStyle); setShowPlotIds(settings.showPlotIds);
    setCenter(settings.center); setCenterInput(`${settings.center[0].toFixed(6)}, ${settings.center[1].toFixed(6)}`); setTrialLabels(settings.trialLabels); setTrialVisibility(settings.trialVisibility); setAllocations(snapshot?.allocations ?? []); setPlotIssues(snapshot?.plotIssues ?? {}); setPlotHistory(snapshot?.plotHistory ?? {}); setCity(snapshot?.metadata?.city ?? location.city.replace(/\s*-\s*[A-Z]{2}$/, '')); setAreaType(snapshot?.metadata?.areaType ?? 'Ensaios'); setPlannedSowingDate(snapshot?.metadata?.plannedSowingDate ?? ''); setDetectionThreshold(snapshot?.metadata?.detectionThreshold ?? 1); setFolderName(snapshot?.metadata?.mapName ?? ''); setSelectedPlotId(''); setDirty(false); setIsEditing(!readOnly);
  }
  function selectMap(mapId: string) { if ((dirty || movePending) && !window.confirm('Trocar de mapa sem salvar as alterações atuais?')) return; const snapshot = savedLayouts.find((item) => item.metadata?.mapId === mapId) ?? null; setActiveMapId(mapId); setSavedSnapshot(snapshot); restore(snapshot); }
  function newMap() { if ((dirty || movePending) && !window.confirm('Descartar as alterações não salvas e iniciar outro mapa? Use Salvar mapa e carregar outro para preservar este croqui.')) return; const id = `mapa-${Date.now()}`; setActiveMapId(id); setSavedSnapshot(null); restore(null); setFolderName('Croqui ' + (savedLayouts.length + 1)); setTool('grade'); setIsEditing(true); }
  function applyCenter() {
    const parsed = centerInput.split(',').map((part) => Number(part.trim()));
    if (parsed.length !== 2 || parsed.some((value) => !Number.isFinite(value)) || Math.abs(parsed[0]) > 85 || Math.abs(parsed[1]) > 180) {
      setImportError('Informe uma latitude entre -85 e 85 e uma longitude entre -180 e 180.'); return;
    }
    setImportError(''); setCenter([parsed[0], parsed[1]]); setDirty(true);
  }
  function selectPlot(plotId: string) {
    if (movePending) return;
    setSelectedPlotId(plotId);
    setIssueScope('plot');
    const plot = plots.find((item) => plotCellKey(item) === plotId);
    const issue = plot ? plotIssueFor(plotIssues, plot) : undefined;
    setIssueKind(issue?.kind ?? 'Observação'); setIssueNote(issue?.note ?? ''); setReplacementGenotype(issue?.replacementGenotype ?? '');
  }
  function clearAllocationEditor() {
    setEditingAllocationId(''); setAllocationName(''); setRangeStart(''); setRangeEnd('');
  }
  function editAllocation(item: TrialAllocation) {
    setEditingAllocationId(item.id); setAllocationName(item.name); setRangeStart(item.startPlotId); setRangeEnd(item.endPlotId);
    setImportError('');
  }
  function applyAllocation() {
    if (importing) return;
    const name = allocationName.trim();
    const ordered = [...plots].sort((a, b) => a.row - b.row || a.col - b.col);
    const startIndex = ordered.findIndex((plot) => plot.plotId === rangeStart.trim());
    const endIndex = ordered.findIndex((plot) => plot.plotId === rangeEnd.trim());
    if (!name || startIndex < 0 || endIndex < 0) { setImportError('Informe o nome do ensaio e PlotIDs inicial e final existentes no croqui.'); return; }
    const plotNumber = (value: string) => { const match = value.trim().match(/\d+(?:[.,]\d+)?(?!.*\d)/)?.[0]; return match ? Number(match.replace(',', '.')) : Number.NaN; };
    const startNumber = plotNumber(ordered[startIndex].plotId); const endNumber = plotNumber(ordered[endIndex].plotId);
    if (!Number.isFinite(startNumber) || !Number.isFinite(endNumber)) { setImportError('Os PlotIDs inicial e final precisam conter uma numeração Trat válida.'); return; }
    const minimum = Math.min(startNumber, endNumber), maximum = Math.max(startNumber, endNumber);
    const selected = plots.filter((plot) => !isUtilityPlot(plot) && (() => { const value = plotNumber(plot.plotId); return Number.isFinite(value) && value >= minimum && value <= maximum; })());
    if (!selected.length) { setImportError('Nenhuma parcela foi encontrada dentro do intervalo informado.'); return; }
    const selectedIds = new Set(selected.map((plot) => plot.plotId));
    const id = editingAllocationId || name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || `ENSAIO-${allocations.length + 1}`;
    const existing = allocations.find((allocation) => allocation.id === id);
    if (allocations.some((item) => item.id !== id && item.name.trim().toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
      setImportError('Já existe um ensaio com esse nome neste croqui.'); return;
    }
    const colorFrequency = selected.reduce<Record<string, number>>((frequency, plot) => { if (plot.excelColor) frequency[plot.excelColor] = (frequency[plot.excelColor] ?? 0) + 1; return frequency; }, {});
    const importedColor = Object.entries(colorFrequency).sort((a, b) => b[1] - a[1])[0]?.[0];
    const allocation: TrialAllocation = { id, code: name, name, startPlotId: ordered[startIndex].plotId, endPlotId: ordered[endIndex].plotId, color: existing?.color || defaultTrialMapColor({ name }) || importedColor || palette[allocations.length % palette.length], plotCount: selected.length };
    const updatedPlots = plots.map((plot) => {
      if (selectedIds.has(plot.plotId) && !isUtilityPlot(plot)) return { ...plot, trialId: id, allocationId: id, sourceTrialId: plot.sourceTrialId ?? plot.trialId };
      if (editingAllocationId && (plot.allocationId ?? plot.trialId) === id) return { ...plot, trialId: 'UNASSIGNED', allocationId: undefined };
      return plot;
    });
    const nextAllocations = [...allocations.filter((item) => item.id !== id), allocation].flatMap((item) => {
      const members = updatedPlots.filter((plot) => (plot.allocationId ?? plot.trialId) === item.id);
      return members.length ? [{ ...item, plotCount: members.length, startPlotId: members.some((plot) => plot.plotId === item.startPlotId) ? item.startPlotId : members[0].plotId, endPlotId: members.some((plot) => plot.plotId === item.endPlotId) ? item.endPlotId : members[members.length - 1].plotId }] : [];
    });
    setImportedPlots(updatedPlots); setAllocations(nextAllocations);
    setTrialLabels({ ...trialLabels, [id]: name }); setTrialVisibility({ ...trialVisibility, [id]: true }); setDirty(true); setSelectedPlotId(plotCellKey(ordered[startIndex])); setImportError(''); clearAllocationEditor();
  }
  function removeAllocation(id: string) {
    if (importing) return;
    setImportedPlots(plots.map((plot) => (plot.allocationId ?? plot.trialId) === id ? { ...plot, trialId: 'UNASSIGNED', allocationId: undefined } : plot));
    setAllocations(allocations.filter((allocation) => allocation.id !== id)); setDirty(true);
  }
  function renameAllocation(id: string, name: string) {
    if (importing) return;
    if (id === categoryAllocationId || id === 'UNASSIGNED') setPrimaryTrialName(name);
    setAllocations(allocations.map((allocation) => allocation.id === id ? { ...allocation, name } : allocation));
    setTrialLabels({ ...trialLabels, [id]: name }); setDirty(true);
  }
  function changeAllocationColor(id: string, color: string) {
    if (importing) return;
    const existing = allocations.find((allocation) => allocation.id === id);
    const members = plots.filter((plot) => (plot.allocationId ?? plot.trialId) === id).sort((a, b) => a.row - b.row || a.col - b.col);
    const name = existing?.name ?? trialLabels[id] ?? trials.find((trial) => trial.id === id)?.name ?? id;
    const next: TrialAllocation = existing
      ? { ...existing, color }
      : { id, code: name, name, startPlotId: members[0]?.plotId ?? '', endPlotId: members[members.length - 1]?.plotId ?? '', color, plotCount: members.length };
    setAllocations([...allocations.filter((allocation) => allocation.id !== id), next]); setDirty(true);
  }
  function saveIssue() {
    if (!issueNote.trim() || importing || (issueScope === 'plot' ? !selectedPlotId : !issueTrialId)) return;
    const recordedAt = new Date().toISOString();
    const kind = issueScope === 'trial' && issueKind === 'Troca de genótipo' ? 'Observação' : issueKind;
    const replacement = kind === 'Troca de genótipo' ? replacementGenotype.trim() : '';
    const event: PlotHistoryEntry = { id: crypto.randomUUID(), kind, note: issueNote.trim(), replacementGenotype: replacement, recordedAt, source: 'manual' };
    if (issueScope === 'trial') {
      const available = allocations.some((item) => item.id === issueTrialId) || (hasUngroupedPlots && issueTrialId === categoryAllocationId);
      if (!available) return;
      setTrialHistory({ ...trialHistory, [issueTrialId]: [...(trialHistory[issueTrialId] ?? []), event] });
      setIssueNote(''); setDirty(true); return;
    }
    setPlotIssues({ ...plotIssues, [selectedPlotId]: { kind, note: issueNote.trim(), replacementGenotype: replacement, updatedAt: recordedAt } });
    setPlotHistory({ ...plotHistory, [selectedPlotId]: [...(plotHistory[selectedPlotId] ?? []), event] });
    setDirty(true);
  }
  function clearIssue() {
    if (!selectedPlotId || importing) return;
    const recordedAt = new Date().toISOString();
    const next = { ...plotIssues }; delete next[selectedPlotId];
    if (selectedPlot && next[selectedPlot.plotId]) { next[selectedPlotId] = { kind: 'Observação', note: '', cleared: true, updatedAt: recordedAt }; delete next[selectedPlot.plotId]; }
    const event: PlotHistoryEntry = { id: 'clear-' + Date.now(), kind: 'Observação', note: 'Ocorrência ativa removida do mapa; o registro histórico foi preservado.', recordedAt, source: 'manual' };
    setPlotIssues(next); setPlotHistory({ ...plotHistory, [selectedPlotId]: [...(plotHistory[selectedPlotId] ?? []), event] }); setIssueKind('Observação'); setIssueNote(''); setReplacementGenotype(''); setDirty(true);
  }
  function issueColor(issue?: PlotIssue) {
    if (!issue) return '';
    if (issue.kind !== 'Observação' && issue.kind !== 'Troca de genótipo') return '#d33b32';
    if (issue.kind === 'Troca de genótipo') return '#e48621';
    return '#2e73b8';
  }
  function exportGeoJson() {
    const features = polygons.filter(({ plot }) => trialVisibility[plot.trialId] !== false).map(({ plot, positions }) => ({ type: 'Feature', properties: { parcela: plot.plotId, ensaio: plot.trialId, nome_ensaio: trialName(plot.trialId), genotipo: plot.genotype, pedigree: plot.genealogy ?? '', rha: rhaName(rha), linha: plot.row, coluna: plot.col, coluna_final: lastPlotColumn(plot), dados_plot: Object.fromEntries(plotSpreadsheetInfo(plotHistory[plotCellKey(plot)]).fields), ocorrencia_tipo: plotIssueFor(plotIssues, plot, inheritedIssues.get(plot.allocationId ?? plot.trialId))?.kind ?? '', ocorrencia: plotIssueFor(plotIssues, plot, inheritedIssues.get(plot.allocationId ?? plot.trialId))?.note ?? '', genotipo_substituto: plotIssueFor(plotIssues, plot)?.replacementGenotype ?? '' }, geometry: { type: 'Polygon', coordinates: [[...positions.map(([lat,lng]) => [Number(lng.toFixed(7)),Number(lat.toFixed(7))]), [Number(positions[0][1].toFixed(7)),Number(positions[0][0].toFixed(7))]]] } }));
    downloadFile('croqui-' + location.id + '.geojson', new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/geo+json' }));
  }

  function requestClose() { if (isSaving) return; if ((dirty || movePending) && !window.confirm('Fechar sem salvar as alterações do mapa?')) return; onClose(); }

  const setAndDirty = (action: () => void) => { action(); setDirty(true); };
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => { document.body.style.overflow = before; if (active instanceof HTMLElement && active.isConnected) active.focus(); };
  }, []);
  const visibleCount = plots.filter((plot) => trialVisibility[plot.trialId] !== false).length;
  const selectedPlot = plots.find((plot) => plotCellKey(plot) === selectedPlotId);

  const trialNamesKey = trials.map((trial) => trial.id + ':' + trial.name).join('|');
  const parcelLayer = useMemo(() => largeMap ? null : polygons.filter(({ plot }) => trialVisibility[plot.trialId] !== false).map(({ plot, positions, plotCenter }) => { const issue = plotIssueFor(plotIssues, plot, inheritedIssues.get(plot.allocationId ?? plot.trialId)); const selected = selectedPlotId === plotCellKey(plot); const sequenceBreak = isEditing && brokenSequencePlotIds.has(plot.plotId); const showMapLabel = !isUtilityPlot(plot); return <Fragment key={`${plot.plotId}-${plot.row}-${plot.col}`}><Polygon positions={positions} eventHandlers={{ click: () => selectPlot(plotCellKey(plot)) }} pathOptions={{ color: selected ? '#00d4ff' : issue ? issueColor(issue) : '#ffffff', weight: selected ? 3.5 : issue ? 2.4 : .7, fillColor: colors[plot.trialId] ?? '#4d885e', fillOpacity: selected ? .9 : .7 }}><Tooltip sticky><b>PlotID / Trat {plot.plotId}</b>{sequenceBreak && <><br /><strong style={{ color: '#c6382f' }}>Quebra de sequência</strong></>}<br />Ensaio: {trialName(plot.trialId)}<br />Linha {plot.row} · Coluna {plot.col}<br />Genótipo: {plot.genotype || 'não informado'}{plot.genealogy && <><br />Genealogia: {plot.genealogy}</>}{issue && <><br /><strong style={{ color: issueColor(issue) }}>{issue.kind}</strong><br />{issue.note}{issue.replacementGenotype && <><br />Novo genótipo: {issue.replacementGenotype}</>}</>}</Tooltip></Polygon>{showMapLabel && showPlotIds && mapZoom >= 18 && <Marker position={plotCenter} interactive={false} zIndexOffset={sequenceBreak ? 1200 : 0} icon={divIcon({ className:`layout-plot-id-icon${sequenceBreak ? ' sequence-break' : ''}`, html:`<span>${escapeHtml(plot.plotId)}</span>`, iconSize:[54,18], iconAnchor:[27,9] })} />}{issue && <Marker position={plotCenter} interactive={false} zIndexOffset={900} icon={divIcon({ className:`layout-issue-icon ${issue.kind === 'Observação' ? 'note' : 'alert'}`, html:'<span>!</span>', iconSize:[20,20], iconAnchor:[-8,10] })} />}{showMapLabel && firstPlotByTrial[plot.trialId]?.row === plot.row && firstPlotByTrial[plot.trialId]?.col === plot.col && <Marker position={positions[0]} interactive={false} zIndexOffset={1000} icon={divIcon({ className:'layout-trial-start-icon', html:`<span>${escapeHtml(trialName(plot.trialId))}</span>`, iconSize:[140,26], iconAnchor:[0,26] })} />}</Fragment>; }), [largeMap, polygons, plotIssues, inheritedIssues, selectedPlotId, isEditing, brokenSequencePlotIds, showPlotIds, mapZoom, trialVisibility, allocations, trialLabels, trialNamesKey, defaultTrialName]);

  const bounds = useMemo(() => layoutGridBounds(plots, gridBounds), [plots, gridBounds]);
  const toolTitle = layoutTools.find((item) => item.id === tool)?.label;
  return createPortal(<div ref={dialogRef} className="layout-modal layout-expanded" role="dialog" aria-modal="true" aria-label={`Croqui de ${location.name}`} onKeyDown={(event) => {
    if (event.key === 'Escape' && !movePending && tool) setTool(null);
  }}>
    <section className="layout-dialog">
      <header><div><h2>{folderName || 'Croqui de ' + location.name}</h2><p>{location.name} · {visibleCount.toLocaleString('pt-BR')} parcelas</p></div><button ref={closeRef} type="button" className="layout-close" onClick={requestClose} aria-label="Voltar ao mapa do local">×</button></header>
      <div className="layout-workspace">
        <aside id="layout-tool-panel" className="layout-tool-panel" hidden={!tool} aria-label={toolTitle ?? 'Ferramentas do croqui'}>
          <div className="layout-tool-panel-title"><h3>{toolTitle}</h3><button type="button" onClick={() => setTool(null)} aria-label="Recolher ferramenta">×</button></div>
          <div className="layout-tool-content">
          <section className="layout-control layout-tool-section" hidden={tool !== 'grade'}><div className="layout-flow-body">
            <label>Nome do ensaio padrão<input value={primaryTrialName} maxLength={100} disabled={!isEditing || importing} placeholder="Ex.: VCU Centro 2026" onChange={(event) => setAndDirty(() => setPrimaryTrialName(event.target.value))} /></label>
            <small className="layout-help">O nome identifica as parcelas sem intervalo próprio. Para dividir a grade, use os intervalos de ensaios.</small>
            <section className="layout-control layout-file-step"><h3>Grade de plantio</h3><p>PlotIDs iguais em colunas consecutivas da mesma linha formam uma parcela. Uma célula vazia ou outro código encerra a sequência.</p><label>Arquivo do croqui (.xlsx)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={!isEditing || importing || isSaving || storageInitializing} onChange={(event) => { void importLayout(event.target.files?.[0]); event.target.value = ''; }} /></label>{sheetNames.length > 0 && <label>Aba do Excel<select disabled={importing || !isEditing} value={sheetName} onChange={(event) => changeWorksheet(event.target.value)}>{sheetNames.map((name) => <option key={name}>{name}</option>)}</select></label>}{fileName && <small>Arquivo atual: {fileName}</small>}{importStatus && <p role="status">{importStatus}</p>}{importError && <p role="alert">{importError}</p>}</section>
            <div className="layout-control"><h3>Ciclo fenológico do croqui</h3>
              <label>RHA<select value={rha ?? ''} disabled={!isEditing || importing || Boolean(locationRha)} onChange={(event) => setAndDirty(() => setMapRha(normalizeRha(event.target.value)))}>
                <option value="">Selecione o RHA</option>
                {rhas.map(({ code, label }) => <option value={code} key={code}>{label}</option>)}
              </select></label>
              {locationRha && <small className="layout-help">RHA do local selecionado.</small>}
              <label>Perfil fenológico<select value={phenologyProfile?.id ?? ''} disabled={!isEditing || importing || !rha} onChange={(event) => setAndDirty(() => setPhenologyId(event.target.value))}>
                {!rha && <option value={phenologyProfile?.id ?? ''}>Selecione o RHA</option>}
                {regionalProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.crop} · {rhaName(profile.region)}</option>)}
              </select></label>
              <label>Data prevista de semeadura<input disabled={!isEditing} type="date" value={plannedSowingDate} onChange={(event) => setAndDirty(() => setPlannedSowingDate(event.target.value))} /></label>
              {phenologyProfile?.example && <small className="layout-help">Estimativas regionais editáveis em Gerenciamento → Ciclo fenológico.</small>}
              {phenologyProfile && plannedSowingDate && <details><summary>Datas fenológicas previstas</summary><dl className="layout-phenology-dates">
                {phenologyCalendar(plannedSowingDate, phenologyProfile).map((phase) => <div key={phase.name}><dt>{phase.name}</dt><dd>{phase.date.split('-').reverse().join('/')}</dd></div>)}
              </dl></details>}
            </div>
            {duplicateIds.length > 0 && !ignoreDuplicates && <section className="duplicate-warning" role="status"><b>PlotIDs repetidos: {duplicateIds.slice(0, 10).join(', ')}{duplicateIds.length > 10 ? '…' : ''}</b><p>Você pode continuar. As ocorrências fora da mesma sequência são identificadas pela posição no croqui.</p><button type="button" onClick={() => setIgnoreDuplicates(true)}>Ignorar aviso</button></section>}
          </div></section>
            <section className="layout-control layout-tool-section layout-allocation" hidden={tool !== 'trials'}>
              <label>Nome do ensaio padrão<input value={primaryTrialName} maxLength={100} disabled={!isEditing || importing} onChange={(event) => setAndDirty(() => setPrimaryTrialName(event.target.value))} /></label>
              <h3>Intervalos de ensaios</h3><small className="layout-help">Use intervalos de Trat para organizar vários ensaios na mesma grade.</small>{isEditing && <div className={brokenSequencePlotIds.size ? 'sequence-diagnostic warning' : 'sequence-diagnostic'}><b>{brokenSequencePlotIds.size}</b><span>{brokenSequencePlotIds.size ? 'PlotIDs nas bordas de sequências interrompidas estão destacados em vermelho no mapa.' : 'Nenhuma quebra de sequência detectada.'}</span><label>Salto mínimo<input type="number" min="1" value={detectionThreshold} onChange={(event) => setDetectionThreshold(Number(event.target.value) || 1)} /></label></div>}{allocations.length > 0 && <div className="layout-allocation-list registration">{allocations.map((allocation) => <div key={allocation.id}><i style={{ background: allocation.color }} /><span><b>{allocation.name}</b><small>Trat inicial: {allocation.startPlotId} · Trat final: {allocation.endPlotId} · {allocation.plotCount} parcelas</small></span>{isEditing && allocation.id !== categoryAllocationId && <button type="button" className="layout-action-button" onClick={() => editAllocation(allocation)}>Editar intervalo</button>}{isEditing && <button className="allocation-delete" onClick={() => { if (window.confirm(`Remover o ensaio ${allocation.name} deste croqui?`)) removeAllocation(allocation.id); }}>Excluir</button>}</div>)}</div>}<div className="layout-advanced-detection"><h3>{editingAllocationId ? 'Editar ensaio' : 'Definir intervalo do ensaio'}</h3><div className="layout-input-grid"><label>Nome do ensaio<input disabled={!isEditing} value={allocationName} onChange={(event) => setAllocationName(event.target.value)} placeholder="Ex.: VCU I Precoce" /></label></div><div className="layout-range-grid"><label>PlotID inicial<input list={`plot-options-${location.id}`} disabled={!isEditing} value={rangeStart} onChange={(event) => setRangeStart(event.target.value)} /></label><button disabled={!isEditing || !selectedPlotId} onClick={() => setRangeStart(selectedPlot?.plotId ?? '')}>Usar selecionada</button><label>PlotID final<input list={`plot-options-${location.id}`} disabled={!isEditing} value={rangeEnd} onChange={(event) => setRangeEnd(event.target.value)} /></label><button disabled={!isEditing || !selectedPlotId} onClick={() => setRangeEnd(selectedPlot?.plotId ?? '')}>Usar selecionada</button></div><button className="layout-action-button" disabled={!isEditing || !allocationName.trim() || !rangeStart || !rangeEnd} onClick={applyAllocation}>{editingAllocationId ? 'Aplicar alterações no ensaio' : 'Colorir e etiquetar ensaio'}</button>{editingAllocationId && <button type="button" className="layout-action-button" onClick={clearAllocationEditor}>Cancelar edição do ensaio</button>}</div></section>
          <section className="layout-control layout-tool-section" hidden={tool !== 'position'}><div className="layout-flow-body">
            <button type="button" className="layout-action-button" disabled={!isEditing || !plots.length || movePending} onClick={() => setMoveRequest((request) => request + 1)}>Mover croqui no mapa</button><label>Rotação <span className="rotation-entry"><input disabled={!isEditing} type="number" min="-360" max="360" step=".1" value={rotation} onChange={(event) => setAndDirty(() => setRotation(Number(event.target.value)))} aria-label="Ângulo de rotação em graus" /><b>°</b></span><input disabled={!isEditing} type="range" min="0" max="360" step=".5" value={((rotation % 360) + 360) % 360} onChange={(event) => setAndDirty(() => setRotation(Number(event.target.value)))} /></label><div className="layout-coordinate"><input disabled={!isEditing} value={centerInput} onChange={(event) => setCenterInput(event.target.value)} aria-label="Coordenada central" /><button disabled={!isEditing} onClick={applyCenter}>Ir</button></div><small className="layout-help">Digite o ângulo exato ou use a barra. Clique no ícone de mover, escolha a posição e clique novamente para fixar.</small><label className="layout-check"><input disabled={!isEditing} type="checkbox" checked={flipX} onChange={(event) => setAndDirty(() => setFlipX(event.target.checked))} />Espelhar horizontal</label><label className="layout-check"><input disabled={!isEditing} type="checkbox" checked={flipY} onChange={(event) => setAndDirty(() => setFlipY(event.target.checked))} />Espelhar vertical</label></div>
            <div className="layout-position-parcel"><h3>Mover parcela na grade</h3>{!selectedPlot ? <small>Clique em uma parcela no mapa para escolher qual mover.</small> : <form key={selectedPlotId} onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              try {
                const next = moveLayoutPlot({ plots, plotHistory, plotIssues, gridBounds, key: selectedPlotId, row: Number(data.get('row')), col: Number(data.get('col')), swap: data.has('swap') });
                setImportedPlots(next.plots); setGridBounds(next.gridBounds);
                setPlotHistory(next.plotHistory ?? {}); setPlotIssues(next.plotIssues ?? {});
                setSelectedPlotId(next.key); setDirty(true); setImportError(''); setImportStatus('Parcela ' + selectedPlot.plotId + ' reposicionada.');
              } catch (error) { setImportError(error instanceof Error ? error.message : 'Não foi possível mover a parcela.'); }
            }}>
              <p>PlotID {selectedPlot.plotId} · ROW {selectedPlot.row} · COL {selectedPlot.col}</p>
              <div className="layout-input-grid"><label>ROW de destino<input type="number" name="row" min="1" max={bounds.row} step="1" required defaultValue={selectedPlot.row} /></label>
              <label>COL de destino<input type="number" name="col" min="1" max={bounds.col} step="1" required defaultValue={selectedPlot.col} /></label></div>
              <label className="layout-check"><input type="checkbox" name="swap" />Trocar com a parcela no destino se tiver a mesma largura</label>
              <button type="submit" className="layout-action-button" disabled={!isEditing || importing || isSaving || movePending}>Mover parcela</button>
            </form>}</div></section>
          <section className="layout-control layout-tool-section" hidden={tool !== 'dimensions'}><div className="layout-flow-body"><div className="layout-input-grid"><label>{widthHorizontal ? 'Largura (m)' : 'Comprimento'}<input disabled={!isEditing} type="number" min=".5" step=".5" value={plotLength} onChange={(event) => setAndDirty(() => setPlotLength(Number(event.target.value)))} /></label><label>{widthHorizontal ? 'Comprimento (m)' : 'Largura'}<input disabled={!isEditing} type="number" min=".2" step=".1" value={plotWidth} onChange={(event) => setAndDirty(() => setPlotWidth(Number(event.target.value)))} /></label><label>Espaçamento<input disabled={!isEditing} type="number" min="0" step=".1" value={gapLength} onChange={(event) => setAndDirty(() => setGapLength(Number(event.target.value)))} /></label><label>Entrelinhas<input disabled={!isEditing} type="number" min="0" step=".1" value={gapWidth} onChange={(event) => setAndDirty(() => setGapWidth(Number(event.target.value)))} /></label></div></div></section>
          <section className="layout-control layout-tool-section" hidden={tool !== 'sheet'}><div className="layout-flow-body layout-file-step">
            <button type="button" className="layout-action-button" disabled={!plots.length || importing} onClick={() => {
              void downloadPlotTemplate(prepareLayout(plots, allocations, defaultTrialName), folderName.trim() || defaultTrialName).catch((error) =>
                setImportError(error instanceof Error ? error.message : 'Não foi possível baixar o modelo de plots.'));
            }}>Baixar modelo de plots (.xlsx)</button>
            <small className="layout-help">O modelo já traz PlotID, Ensaio, ROW e COL. Preencha Genótipo, Pedigree e Observações e importe o arquivo preenchido.</small>
            <label>Arquivo de informações (.csv ou .xlsx)<input type="file" accept=".csv,.xlsx,.xlsm" disabled={!isEditing || !plots.length || importing || isSaving} onChange={(event) => { void importPlotInformation(event.target.files?.[0]); event.target.value = ''; }} /></label>
            <small className="layout-help">O arquivo associa os dados pelo PlotID ou Trat e separa os ensaios pela coluna Ensaio. Se um ID repetido ainda não puder ser distinguido pelo ensaio, inclua ROW e COL do croqui.</small>
          </div></section>
          <section className="layout-control layout-tool-section layout-occurrence" hidden={tool !== 'issues'}>
            <div className="layout-flow-body">
              <label>Abrangência<select value={issueScope} disabled={!isEditing || importing} onChange={(event) => {
                const scope = event.target.value as 'plot' | 'trial';
                setIssueScope(scope); setIssueNote(''); setIssueKind('Observação');
                if (scope === 'trial' && selectedPlot) setIssueTrialId(selectedPlot.allocationId ?? categoryAllocationId);
              }}><option value="plot">Parcela selecionada</option><option value="trial">Ensaio inteiro</option></select></label>
              {issueScope === 'trial' ? <label>Ensaio<select disabled={!isEditing || importing} value={issueTrialId} onChange={(event) => setIssueTrialId(event.target.value)}>
                <option value="">Selecione</option>
                {allocations.filter((item) => item.id !== categoryAllocationId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                {hasUngroupedPlots && <option value={categoryAllocationId}>{defaultTrialName}</option>}
              </select></label> : selectedPlot ? <div className="layout-selected-plot"><b>{selectedPlot.plotId}</b><small>{trialName(selectedPlot.trialId)} · linha {selectedPlot.row}, coluna {selectedPlot.col}</small></div> :
                <small className="layout-help">Clique em uma parcela no mapa para registrar uma ocorrência específica.</small>}
              {(issueScope === 'trial' || selectedPlot) && <>
                <label>Tipo<select disabled={!isEditing || importing} value={issueKind} onChange={(event) => setIssueKind(event.target.value as IssueKind)}>
                  <option>Observação</option><option>Alerta</option><option>Falha de semeadura</option><option>Sem falha</option><option>Linha entupida</option><option>Passada de pulverizador</option><option>Fitotoxidez</option><option>Parcela perdida</option>
                  {issueScope === 'plot' && <option>Troca de genótipo</option>}<option>Outro</option>
                </select></label>
                {issueScope === 'plot' && issueKind === 'Troca de genótipo' && <label>Novo genótipo<input disabled={!isEditing || importing} value={replacementGenotype} onChange={(event) => setReplacementGenotype(event.target.value)} /></label>}
                <label>Descrição<textarea disabled={!isEditing || importing} value={issueNote} onChange={(event) => setIssueNote(event.target.value)} /></label>
                {isEditing && <div className="layout-issue-actions">{issueScope === 'plot' && <button type="button" onClick={clearIssue} disabled={importing || !selectedPlot || !plotIssueFor(plotIssues, selectedPlot)}>Remover</button>}
                  <button type="button" className="layout-action-button" onClick={saveIssue} disabled={importing || !issueNote.trim() || (issueScope === 'trial' && !issueTrialId)}>Registrar ocorrência</button>
                </div>}
              </>}
              <button type="button" className="layout-action-button" disabled={!plots.length || importing} onClick={() => {
                const prepared = prepareLayout(plots, allocations, defaultTrialName);
                void downloadOccurrenceWorkbook({ ...prepared, plotIssues, plotHistory, trialHistory, fileName, savedAt, settings: currentSettings(),
                  metadata: { city, areaType, plannedSowingDate, detectionThreshold, mapName: folderName || defaultTrialName } }).catch((error) =>
                  setImportError(error instanceof Error ? error.message : 'Não foi possível exportar as ocorrências.'));
              }}>Baixar ocorrências (.xlsx)</button>
            </div>
          </section>
          <section className="layout-tool-section layout-extras" hidden={tool !== 'settings' && tool !== 'grade'}>
          <div className="layout-control layout-map-catalog" hidden={tool !== 'settings'}><h3>Pastas de croqui deste local</h3><label>Nome da pasta<input disabled={!isEditing} value={folderName} onChange={(event) => { setFolderName(event.target.value); setDirty(true); }} placeholder="Ex.: VCU Centro 2026" /></label><label>Mapa ativo<select value={activeMapId} onChange={(event) => selectMap(event.target.value)}>{savedLayouts.map((item) => <option key={item.metadata?.mapId} value={item.metadata?.mapId}>{getMapFolderName(item)}</option>)}{!savedLayouts.some((item) => item.metadata?.mapId === activeMapId) && <option value={activeMapId}>Novo mapa</option>}</select></label>{!readOnly && <button className="layout-action-button" type="button" onClick={newMap}>＋ Inserir novo mapa de plantio</button>}<small className="layout-help">Cada mapa é salvo no aparelho, isolado por categoria. Uso: {(mapUsage.usedBytes / 1024 ** 3).toFixed(2)} / 2 GB. A cota real depende do espaço liberado pelo navegador.</small></div>

          <div className="layout-control layout-area-data" hidden={tool !== 'settings'}><h3>Dados da área e ciclo</h3><label>Categoria da área<select disabled={!isEditing} value={areaType} onChange={(event) => setAndDirty(() => setAreaType(event.target.value))}>{areaTypes.map((type) => <option key={type}>{type}</option>)}</select></label>{areaType === 'Outro' && <label>Nova categoria<input disabled={!isEditing} value={customAreaType} onChange={(event) => setAndDirty(() => setCustomAreaType(event.target.value))} placeholder="Digite para salvar como nova opção" /></label>}<label>Cidade<input disabled={!isEditing} value={city} onChange={(event) => setAndDirty(() => setCity(event.target.value))} placeholder="Município da área" /></label>
</div>
          {!readOnly && tool === 'grade' && <ListLayoutBeta disabled={!isEditing || importing || isSaving} onApply={(result, options, source) => {
            if (importedPlots?.length && !window.confirm('Substituir as parcelas e os ensaios da prévia atual pela lista?')) return false;
            workbookRef.current = null; setSheetNames([]); setSheetName('');
            const carried = carryPlotRecords(result.plots, plots, plotHistory, plotIssues, false);
            setGeneratedFromList(true); setGridBounds(undefined); setImportedPlots(carried.plots); setAllocations(result.allocations);
            setTrialLabels(Object.fromEntries(result.allocations.map((a) => [a.id, a.name])));
            setTrialVisibility({}); setPlotIssues(carried.plotIssues); setPlotHistory(carried.plotHistory); setSelectedPlotId('');
            setWidthHorizontal(true); setPlotLength(options.width); setPlotWidth(options.length); setGapLength(result.gap); setGapWidth(0);
            setFlipX(false); setFlipY(false); setFileName(`Lista beta · ${source}`);
            setDirty(true); setImportError(''); setImportStatus(`${result.plots.length} parcelas geradas em zigue-zague. Confira e conclua o cadastro.`);
            setFitBoundsToken((value) => value + 1);
          }} />}
          {tool === 'settings' && savedAt && <div className="layout-linked"><span>✓ CROQUI VINCULADO</span><b>{location.name}</b><small>{harvestId} · salvo em {new Date(savedAt).toLocaleString('pt-BR')}</small></div>}
          </section>
          <datalist id={`plot-options-${location.id}`}>{plotOptions.map((plotId) => <option key={plotId} value={plotId} />)}</datalist>
          <section className="layout-tool-section" hidden={tool !== 'layers'}>
          <div className="layout-control"><h3>Camada e identificação</h3><div className="segmented layout-map-options"><button disabled={!isEditing} className={mapStyle === 'satellite' ? 'active' : ''} onClick={() => setAndDirty(() => setMapStyle('satellite'))}>Esri</button><button disabled={!isEditing} className={mapStyle === 'google' ? 'active' : ''} onClick={() => setAndDirty(() => setMapStyle('google'))}>Google Earth</button><button disabled={!isEditing} className={mapStyle === 'street' ? 'active' : ''} onClick={() => setAndDirty(() => setMapStyle('street'))}>Mapa</button></div><label className="layout-check"><input type="checkbox" disabled={!isEditing} checked={showPlotIds} onChange={(event) => setAndDirty(() => setShowPlotIds(event.target.checked))} />Exibir PlotID nas parcelas</label><small className="layout-help">O nome do ensaio permanece sempre identificado em sua primeira parcela.</small></div>
          <div className="layout-control"><h3>Ensaios no croqui</h3><div className="layout-legend editable">{trialIds.map((id) => <span key={id}><input type="checkbox" disabled={!isEditing} checked={trialVisibility[id] !== false} onChange={(event) => setAndDirty(() => setTrialVisibility({ ...trialVisibility, [id]: event.target.checked }))} aria-label={`Exibir ${trialName(id)}`} /><i style={{ background: colors[id] }} /><input type="color" disabled={!isEditing || id === 'PULV' || id === 'LNX' || id === 'UNASSIGNED'} value={colors[id]} onChange={(event) => changeAllocationColor(id, event.target.value)} aria-label={`Cor do ensaio ${trialName(id)}`} title="Alterar cor do ensaio" /><b>{id}</b><input type="text" disabled={!isEditing} value={trialLabels[id] ?? trials.find((trial) => trial.id === id)?.name ?? (id === 'PULV' ? 'Pista Pulverização' : '')} placeholder={`Nome do ensaio ${id}`} onChange={(event) => renameAllocation(id, event.target.value)} /></span>)}</div></div>
          <button className="primary-button wide" onClick={exportGeoJson}>↓ Exportar GeoJSON</button></section>
          </div>
        </aside>
        <nav className="layout-icon-rail" aria-label="Ferramentas do mapa">
          <button type="button" aria-label="Enquadrar parcelas" title="Enquadrar parcelas" disabled={!plots.length} onClick={() => setFitBoundsToken((current) => current + 1)}><ToolIcon path="M9 3H3v6m12-6h6v6m0 6v6h-6m-6 0H3v-6M9 12h6m-3-3v6" /></button>
          {layoutTools.map((item) => <button type="button" key={item.id} aria-label={item.label} title={item.label} aria-pressed={tool === item.id} aria-controls="layout-tool-panel" onClick={() => setTool((current) => current === item.id ? null : item.id)}><ToolIcon path={item.icon} /></button>)}
        </nav>
        <div className={movePending ? 'layout-map layout-preview-pending' : 'layout-map'}>
          <MapContainer key={location.id} center={center} zoom={19} minZoom={3} maxZoom={24} zoomSnap={.25} zoomDelta={.5} wheelPxPerZoomLevel={40} scrollWheelZoom doubleClickZoom boxZoom zoomAnimation={false} preferCanvas className="leaflet-map layout-leaflet">
            <ZoomTracker onZoom={setMapZoom} />
            <LayoutCenter center={center} dragging={movePending} />
            <FitLayoutBounds positions={polygons} token={fitBoundsToken} />
            <LayoutBaseTiles style={mapStyle} />
            {otherMapPolygons.map(({ mapId, id, mapName: otherName, areaType: otherType, positions }) => <Polygon key={`other-${mapId}-${id}`} positions={positions} pathOptions={{ color:'#426a58', weight:.5, fillColor:'#8ca89a', fillOpacity:.24 }}><Tooltip><b>Mapa já alocado: {otherName}</b><br />{otherType}</Tooltip></Polygon>)}
            {isEditing && plots.length > 0 && <LayoutMovePreview key={activeMapId} request={moveRequest} center={center} silhouettes={silhouettes} onPending={setMovePending} onConfirm={(next) => { setCenter(next); setCenterInput(`${next[0].toFixed(6)}, ${next[1].toFixed(6)}`); setDirty(true); }} />}
            {largeMap ? <PlotCanvasLayer plots={plots} settings={{ gridBounds, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY, showPlotIds, trialVisibility }} interactive={!movePending} center={center} colors={colors} selected={selectedPlotId} onSelect={(plot) => selectPlot(plotCellKey(plot))}
              issueColor={(plot) => issueColor(plotIssueFor(plotIssues, plot, inheritedIssues.get(plot.allocationId ?? plot.trialId)))} /> : parcelLayer}
            {largeMap && largeMapLabels.map(({ id, position }) => trialVisibility[id] === false ? null : <Marker key={id} position={position} interactive={false} icon={divIcon({ className: 'layout-trial-start-icon', html: `<span>${escapeHtml(trialName(id))}</span>`, iconSize: [140, 26], iconAnchor: [0, 26] })} />)}
          </MapContainer>
          {selectedPlot && tool !== 'position' && tool !== 'trials' && <PlotDataCard plot={selectedPlot} trial={trialName(selectedPlot.trialId)} history={plotHistory[selectedPlotId]} onClose={() => setSelectedPlotId('')} />}
          <div className="layout-zoom-indicator">Zoom {mapZoom.toFixed(2)} / 24 · {savedLayouts.length - (savedSnapshot ? 1 : 0)} mapa(s) já alocado(s)</div><div className="layout-map-hint">{selectedPlot ? `Parcela ${selectedPlot.plotId} selecionada. Use o painel para registrar a ocorrência.` : isEditing ? 'Os mapas translúcidos já estão alocados. Posicione o novo mapa sem sobreposição.' : 'Clique em uma parcela para consultar seus dados e ocorrências.'}</div>
        </div>
      </div>
      <footer className="layout-save-toolbar"><div role={importError ? 'alert' : 'status'}>{importError || (storageInitializing ? 'Carregando mapas salvos neste navegador…' : movePending ? 'Confirme ou cancele a prévia de posição antes de salvar.' : isSaving ? 'Salvando mapa e planejamento…' : importStatus || (dirty ? 'Alterações ainda não salvas' : savedAt ? 'Mapa salvo neste navegador' : 'Dê um nome ao ensaio, carregue a grade e posicione o croqui.'))}</div>{!readOnly && <div className="layout-save-actions"><button type="button" disabled={isSaving} onClick={() => { if (isEditing) { if (!dirty || window.confirm('Descartar as alterações deste mapa?')) restore(savedSnapshot); } else setIsEditing(true); }}>{isEditing ? 'Cancelar alterações' : 'Editar mapa'}</button><button type="button" className="layout-save" disabled={!isEditing || importing || isSaving || movePending || storageInitializing} onClick={() => void saveLayout(true)}>Salvar e carregar outro</button><button type="button" className="layout-save" disabled={!isEditing || importing || isSaving || movePending || storageInitializing} onClick={() => void saveLayout()}>Salvar mapa</button></div>}</footer>
    </section>
  </div>, document.body);
}
