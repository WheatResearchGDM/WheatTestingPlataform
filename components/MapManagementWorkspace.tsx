'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Activity, PlannedActivity, Trial } from '../domain/types';
import type { IssueKind, LayoutFinalization, LayoutPlot, LayoutSnapshot, PlotHistoryEntry } from '../domain/layout';
import type { NetworkLocation } from './NetworkMap';
import { mapCatalogIndex, readMapCatalog, writeMapCatalog } from '../lib/mapStorage';
import { parseLayout, stringifyLayout } from '../lib/layoutStorage';
import { getMapFolderId, getMapFolderName } from '../lib/mapFolders';
import { defaultTrialMapColor } from '../lib/trialMapColors';
import { locateMapCell, type MapCanvasGeometry } from '../lib/mapCanvasGeometry';
import { classifyTrialMapGroups, mapTrialGroups } from '../lib/trialMapGroups';
import { plotCellKey } from '../lib/plotIdentity';
import { applySpreadsheetData, plotSpreadsheetInfo, spreadsheetTargets } from '../lib/plotSpreadsheetApply';
import { projectLayoutPlots } from '../lib/layoutGeometry';
import { prepareLayout } from '../lib/prepareLayout';
import { profileForRha, readPhenologyProfiles } from '../lib/phenology';
import { normalizeRha, rhaName } from '../lib/rha';
import { downloadPlotTemplate } from '../lib/plotTemplate';
import PlotDataCard from './PlotDataCard';
import { downloadOccurrenceWorkbook } from '../lib/mapOccurrences';
import { linkSpreadsheetToPlots } from '../lib/plotSpreadsheetClient';

const FieldLayoutMap = dynamic(() => import('./FieldLayoutMap'), { ssr: false, loading: () => <div className="light-map-editor-loading">Carregando editor do croqui…</div> });
const fallbackPalette = ['#527c68', '#ca864b', '#6c83b1', '#9a6ea4', '#a59445', '#4b9c9b'];

type Props = {
  harvestId: string;
  locations: NetworkLocation[];
  trials: Trial[];
  activities: Activity[];
  schedule: PlannedActivity[];
  locked: boolean;
  onTrial: (trial: Trial) => void;
  onFinalize: (payload: LayoutFinalization) => void;
  onManageCatalog: () => void;
};

function mapTrialColor(name: string, allocations: LayoutSnapshot['allocations'], index: number) {
  const allocation = allocations?.find((item) => item.name === name || item.id === name);
  return allocation?.color || defaultTrialMapColor({ name }) || fallbackPalette[index % fallbackPalette.length];
}

function PlotCanvas({ snapshot, focusedAllocationId, selectedPlotId, onSelectPlot }: { snapshot: LayoutSnapshot | null; focusedAllocationId: string; selectedPlotId: string; onSelectPlot: (plot: LayoutPlot) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const plots = snapshot?.plots ?? [];
  const settings = snapshot?.settings;
  const allocations = snapshot?.allocations ?? [];
  const allocationColors = useMemo(() => new Map(allocations.map((allocation, index) => [allocation.id, mapTrialColor(allocation.name, allocations, index)])), [allocations]);
  const grid = useMemo(() => new Map(plots.map((plot) => [plot.row + ':' + plot.col, plot])), [plots]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    let frame = 0;
    let transform: MapCanvasGeometry | null = null;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      ctx.fillStyle = '#f5f8f4';
      ctx.fillRect(0, 0, rect.width, rect.height);
      if (!plots.length) { transform = null; return; }

      const extents = plots.reduce((current, plot) => ({ row: Math.max(current.row, plot.row), col: Math.max(current.col, plot.col) }), { row: 1, col: 1 });
      const maxRow = extents.row;
      const maxCol = extents.col;
      const plotLength = Math.max(.1, settings?.plotLength ?? 1);
      const plotWidth = Math.max(.1, settings?.plotWidth ?? 6);
      const gapLength = Math.max(0, settings?.gapLength ?? .1);
      const gapWidth = Math.max(0, settings?.gapWidth ?? 0);
      const totalX = maxCol * plotLength + Math.max(0, maxCol - 1) * gapLength;
      const totalY = maxRow * plotWidth + Math.max(0, maxRow - 1) * gapWidth;
      const scale = Math.max(.001, Math.min((rect.width - 36) / totalX, (rect.height - 36) / totalY));
      const rotation = (settings?.rotation ?? 0) * Math.PI / 180;
      const flipX = settings?.flipX ?? false;
      const flipY = settings?.flipY ?? false;
      transform = { width: rect.width, height: rect.height, scale, totalX, totalY, maxRow, maxCol, plotLength, plotWidth, gapLength, gapWidth, rotation, flipX, flipY };

      ctx.save();
      ctx.translate(rect.width / 2, rect.height / 2);
      ctx.rotate(rotation);
      ctx.scale(scale, scale);
      ctx.translate(-totalX / 2, -totalY / 2);
      const cellPixels = Math.min(plotLength, plotWidth) * scale;
      for (let index = 0; index < plots.length; index += 1) {
        const plot = plots[index];
        const col = flipX ? maxCol - plot.col : plot.col - 1;
        const row = flipY ? plot.row - 1 : maxRow - plot.row;
        const x = col * (plotLength + gapLength);
        const y = row * (plotWidth + gapWidth);
        const allocationId = plot.allocationId ?? plot.trialId;
        const color = allocationColors.get(allocationId) ?? (allocationId === 'UNASSIGNED' ? '#aeb8b0' : allocationId === 'PULV' ? '#212121' : allocationId === 'LNX' ? '#d7b229' : mapTrialColor(allocationId, allocations, index));
        ctx.globalAlpha = focusedAllocationId && allocationId !== focusedAllocationId ? .22 : 1;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, plotLength, plotWidth);
        if (cellPixels > 3) {
          ctx.strokeStyle = 'rgba(255,255,255,.8)';
          ctx.lineWidth = .5 / scale;
          ctx.strokeRect(x, y, plotLength, plotWidth);
        }
        if (settings?.showPlotIds && cellPixels >= 34) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#10291f';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = Math.max(.25, Math.min(plotWidth * .7, 11 / scale)) + 'px sans-serif';
          ctx.fillText(plot.plotId, x + plotLength / 2, y + plotWidth / 2, plotLength);
        }
        if (plot.row + ':' + plot.col === selectedPlotId) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#122e24';
          ctx.lineWidth = 2 / scale;
          ctx.strokeRect(x, y, plotLength, plotWidth);
        }
      }
      ctx.restore();
    };
    const scheduleDraw = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); };
    const observer = new ResizeObserver(scheduleDraw);
    observer.observe(parent);
    scheduleDraw();

    const handleClick = (event: MouseEvent) => {
      if (!transform || !plots.length) return;
      const bounds = canvas.getBoundingClientRect();
      const cell = locateMapCell(event.clientX - bounds.left, event.clientY - bounds.top, transform);
      if (!cell) return;
      const plot = grid.get(cell.row + ':' + cell.col);
      if (plot) onSelectPlot(plot);
    };
    canvas.addEventListener('click', handleClick);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); canvas.removeEventListener('click', handleClick); };
  }, [plots, settings, allocationColors, focusedAllocationId, selectedPlotId, grid, onSelectPlot]);

  return <div className="light-map-canvas-wrap"><canvas ref={canvasRef} aria-label="Pré-visualização leve dos polígonos do croqui" />{plots.length > 0 && <span className="light-map-count">{plots.length.toLocaleString('pt-BR')} parcelas · canvas</span>}</div>;
}

export default function MapManagementWorkspace({ harvestId, locations, trials, activities, schedule, locked, onTrial, onFinalize, onManageCatalog }: Props) {
  const [locationSearch, setLocationSearch] = useState('');
  const [trialSearch, setTrialSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('Todos');
  const [selectedLocationId, setSelectedLocationId] = useState(locations[0]?.id ?? '');
  const [selectedMapId, setSelectedMapId] = useState('');
  const [folders, setFolders] = useState<LayoutSnapshot[]>([]);
  const [previewSnapshot, setPreviewSnapshot] = useState<LayoutSnapshot | null>(null);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [createNewMap, setCreateNewMap] = useState(false);
  const [selectedPlot, setSelectedPlot] = useState<LayoutPlot | null>(null);
  const [focusedTrialId, setFocusedTrialId] = useState('');
  const [folderError, setFolderError] = useState('');
  const [controlImporting, setControlImporting] = useState(false);
  const [controlImportStatus, setControlImportStatus] = useState('');
  const [controlImportError, setControlImportError] = useState('');
  const [controlNoteKind, setControlNoteKind] = useState<IssueKind>('Observação');
  const [controlNote, setControlNote] = useState('');
  const [replacementGenotype, setReplacementGenotype] = useState('');
  const [savingPlotControl, setSavingPlotControl] = useState(false);
  const [colorDrafts, setColorDrafts] = useState<Record<string, string>>({});
  const [showIdsDraft, setShowIdsDraft] = useState(false);
  const controlAbortRef = useRef<AbortController | null>(null);
  const [controlView, setControlView] = useState<'map' | 'table'>('map');
  const [plotSearch, setPlotSearch] = useState('');

  useEffect(() => () => { controlAbortRef.current?.abort(); }, []);

  const selectedLocation = locations.find((location) => location.id === selectedLocationId) ?? locations[0] ?? null;
  const filteredLocations = useMemo(() => locations.filter((location) => (location.name + ' ' + location.id + ' ' + location.city).toLowerCase().includes(locationSearch.toLowerCase())), [locations, locationSearch]);
  const selectedSnapshot = folders.find((snapshot) => getMapFolderId(snapshot) === selectedMapId) ?? folders[0] ?? null;
  const mapId = selectedSnapshot ? getMapFolderId(selectedSnapshot) : selectedMapId;
  const mapTrials = useMemo(() => trials.filter((trial) => trial.locationId === selectedLocation?.id && trial.mapId === mapId), [trials, selectedLocation?.id, mapId]);
  const mapTrialIds = useMemo(() => new Set(mapTrials.map((trial) => trial.id)), [mapTrials]);
  const trialCountsByLocation = useMemo(() => trials.reduce((counts, trial) => counts.set(trial.locationId, (counts.get(trial.locationId) ?? 0) + 1), new Map<string, number>()), [trials]);
  const filteredTrials = useMemo(() => mapTrials.filter((trial) => {
    const matchesText = (trial.name + ' ' + trial.id + ' ' + (trial.areaCategory ?? '')).toLowerCase().includes(trialSearch.toLowerCase());
    const groups = classifyTrialMapGroups({ name: trial.name, type: trial.type, subtype: trial.subtype, areaCategory: trial.areaCategory });
    const matchesGroup = groupFilter === 'Todos' || groups.includes(groupFilter as typeof mapTrialGroups[number]);
    return matchesText && matchesGroup;
  }), [mapTrials, trialSearch, groupFilter]);
  const focusedTrial = mapTrials.find((trial) => trial.id === focusedTrialId) ?? null;
  const focusedAllocationId = previewSnapshot?.allocations?.find((allocation) => allocation.name === focusedTrial?.name || allocation.id === focusedTrialId)?.id ?? '';
  const pendingTrials = (previewSnapshot?.allocations ?? []).filter((allocation) => !mapTrials.some((trial) => trial.name === allocation.name) &&
    allocation.name.toLowerCase().includes(trialSearch.toLowerCase()) &&
    (groupFilter === 'Todos' || classifyTrialMapGroups({ name: allocation.name }).includes(groupFilter as typeof mapTrialGroups[number])));
  const selectedPlotAllocationId = selectedPlot ? (selectedPlot.allocationId ?? selectedPlot.trialId) : '';
  const selectedPlotAllocation = previewSnapshot?.allocations?.find((allocation) => allocation.id === selectedPlotAllocationId);
  const selectedPlotTrial = mapTrials.find((trial) => trial.name === selectedPlotAllocation?.name) ?? null;
  const selectedPlotKey = selectedPlot ? plotCellKey(selectedPlot) : '';
  const selectedPlotHistory = selectedPlotKey ? previewSnapshot?.plotHistory?.[selectedPlotKey] ?? [] : [];
  const { fields: selectedPlotFields, latestUpload: latestPlotUpload } = plotSpreadsheetInfo(selectedPlotHistory);
  const inheritedHistory = previewSnapshot?.trialHistory?.[selectedPlotAllocationId] ?? [];
  const combinedHistory = [...selectedPlotHistory, ...inheritedHistory].sort((left, right) => left.recordedAt.localeCompare(right.recordedAt));
  const activitiesForMap = useMemo(() => activities.filter((activity) => mapTrialIds.has(activity.trial)), [activities, mapTrialIds]);
  const plansForMap = useMemo(() => schedule.filter((activity) => mapTrialIds.has(activity.trialId)), [schedule, mapTrialIds]);
  const controlRows = useMemo(() => (previewSnapshot?.plots ?? []).map((plot) => {
    const history = previewSnapshot?.plotHistory?.[plotCellKey(plot)] ?? [];
    const upload = [...history].reverse().find((entry) => entry.source === 'upload' && entry.data);
    const latestEvent = history[history.length - 1];
    return { plot, upload, latestEvent };
  }), [previewSnapshot]);
  const filteredControlRows = useMemo(() => {
    const query = plotSearch.trim().toLocaleLowerCase();
    return controlRows.filter(({ plot, upload }) => !query || [plot.plotId, plot.genotype, plot.genealogy, ...(upload ? Object.values(upload.data ?? {}) : [])].some((value) => String(value ?? '').toLocaleLowerCase().includes(query)));
  }, [controlRows, plotSearch]);
  const linkedPlotCount = useMemo(() => controlRows.reduce((count, row) => count + (row.upload ? 1 : 0), 0), [controlRows]);

  useEffect(() => {
    if (!selectedLocation) { setFolders([]); setSelectedMapId(''); setPreviewSnapshot(null); setLoadingFolders(false); return; }
    let active = true;
    setFolders([]); setSelectedMapId(''); setPreviewSnapshot(null); setSelectedPlot(null); setFocusedTrialId(''); setLoadingFolders(true); setFolderError('');
    void (async () => {
      try {
        const key = 'field-wheat-layout-catalog-' + harvestId + '-' + selectedLocation.id;
        let catalog = parseLayout<LayoutSnapshot[]>(localStorage.getItem(key) ?? '[]') as LayoutSnapshot[];
        if (!catalog.length) {
          const legacy = parseLayout<LayoutSnapshot[]>(localStorage.getItem('field-wheat-layout-' + harvestId + '-' + selectedLocation.id) ?? '[]') as LayoutSnapshot[];
          catalog = legacy;
        }
        if (!catalog.length) {
          const fullCatalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, selectedLocation.id);
          catalog = fullCatalog ? mapCatalogIndex(fullCatalog) as LayoutSnapshot[] : [];
        }
        if (!active) return;
        const available = catalog ?? [];
        setFolders(available);
        setSelectedMapId(available[0] ? getMapFolderId(available[0]) : '');
      } catch (error) {
        if (!active) return;
        setFolderError(error instanceof Error ? error.message : 'Não foi possível carregar as pastas deste local.');
      } finally { if (active) setLoadingFolders(false); }
    })();
    return () => { active = false; };
  }, [harvestId, selectedLocation?.id]);

  useEffect(() => {
    setPreviewSnapshot(null);
    setSelectedPlot(null);
  }, [selectedMapId, selectedLocation?.id]);

  useEffect(() => {
    setColorDrafts(Object.fromEntries((previewSnapshot?.allocations ?? []).map((allocation) => [allocation.id, allocation.color])));
    setShowIdsDraft(previewSnapshot?.settings?.showPlotIds ?? false);
  }, [previewSnapshot]);

  useEffect(() => {
    if (!previewSnapshot?.plots) { setSelectedPlot(null); return; }
    if (selectedPlot && !previewSnapshot.plots.some((plot) => plot.row === selectedPlot.row && plot.col === selectedPlot.col)) setSelectedPlot(null);
  }, [previewSnapshot, selectedPlot]);

  const loadSelectedPreview = async () => {
    if (!selectedLocation || !selectedSnapshot) return;
    setLoadingPreview(true); setFolderError('');
    try {
      const catalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, selectedLocation.id);
      const snapshot = catalog?.find((item) => getMapFolderId(item) === getMapFolderId(selectedSnapshot)) ?? null;
      if (!snapshot) throw new Error('Não foi possível carregar os polígonos deste croqui. Abra o editor para verificar os dados.');
      setPreviewSnapshot(snapshot);
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Não foi possível carregar a prévia leve.');
    } finally { setLoadingPreview(false); }
  };

  const persistSnapshot = async (nextSnapshot: LayoutSnapshot, planning?: LayoutFinalization, expectedSavedAt?: string) => {
    if (!selectedLocation) throw new Error('Selecione um local antes de salvar.');
    const catalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, selectedLocation.id);
    if (!catalog) throw new Error('Não encontrei o catálogo salvo deste local.');
    const id = getMapFolderId(nextSnapshot);
    const index = catalog.findIndex((item) => getMapFolderId(item) === id);
    if (index < 0) throw new Error('O croqui selecionado não está mais salvo neste local.');
    if (expectedSavedAt !== undefined && catalog[index].savedAt !== expectedSavedAt) {
      throw new Error('O croqui foi atualizado durante a importação. Atualize a prévia e importe o arquivo novamente.');
    }
    const nextCatalog = [...catalog]; nextCatalog[index] = nextSnapshot;
    await writeMapCatalog(harvestId, selectedLocation.id, nextCatalog);
    if (planning) {
      try { onFinalize(planning); }
      catch (error) { await writeMapCatalog(harvestId, selectedLocation.id, catalog); throw error; }
    }
    const metadata = mapCatalogIndex(nextCatalog) as LayoutSnapshot[];
    try { localStorage.setItem('field-wheat-layout-catalog-' + harvestId + '-' + selectedLocation.id, stringifyLayout(metadata)); } catch { /* IndexedDB remains authoritative. */ }
    setFolders(metadata); setPreviewSnapshot(nextSnapshot);
    if (selectedPlot) { const refreshed = nextSnapshot.plots?.find((plot) => plot.row === selectedPlot.row && plot.col === selectedPlot.col); if (refreshed) setSelectedPlot(refreshed); }
  };

  async function importControlSheet(file?: File) {
    if (!file || !previewSnapshot?.plots?.length || !selectedLocation || locked || controlImporting || savingPlotControl) return;
    const sourceSnapshot = previewSnapshot;
    const sourcePlots = sourceSnapshot.plots ?? [];
    if (!sourcePlots.length) return;
    const controller = new AbortController(); controlAbortRef.current = controller;
    setControlImporting(true); setControlImportError(''); setControlImportStatus('Lendo o arquivo em segundo plano…');
    try {
      const result = await linkSpreadsheetToPlots(file, spreadsheetTargets(sourceSnapshot), (processed, total) => {
        setControlImportStatus('Lendo linhas da planilha… ' + Math.round(processed / Math.max(1, total) * 100) + '%');
      }, controller.signal);
      if (controller.signal.aborted) return;
      const updated = applySpreadsheetData(sourceSnapshot, result);
      const next = { ...sourceSnapshot, plots: updated.plots, plotHistory: updated.plotHistory, savedAt: new Date().toISOString() };
      if (updated.groupingChanged) {
        const { metadata, settings = {} } = sourceSnapshot;
        const rha = normalizeRha(selectedLocation.rha) ?? normalizeRha(selectedLocation.region) ?? metadata?.rha;
        const profile = profileForRha(readPhenologyProfiles(), rha, metadata?.phenologyProfileId);
        const areaType = metadata?.areaType || 'Ensaios';
        const prepared = prepareLayout(updated.plots, updated.allocations, metadata?.trialName || areaType);
        const snapshot = { ...next, ...prepared, metadata: metadata && { ...metadata, rha, phenologyProfileId: profile?.id }, settings: { ...settings,
          trialLabels: { ...settings.trialLabels, ...Object.fromEntries(prepared.allocations.map((item) => [item.id, item.name])) } } };
        const sowing = metadata?.plannedSowingDate || mapTrials.find((trial) => trial.sowing)?.sowing || '';
        const date = Date.parse(sowing + 'T12:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(sowing) || !Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== sowing) {
          await persistSnapshot(snapshot, undefined, sourceSnapshot.savedAt);
          setFocusedTrialId('');
          setControlImportStatus(updated.message + ' · Informe a semeadura no editor para atualizar o planejamento.');
          return;
        }
        const center = settings.center ?? [selectedLocation.lat, selectedLocation.lng];
        const project = projectLayoutPlots(prepared.plots, settings, center);
        const starts = new Map(prepared.allocations.map((allocation) => [allocation.id, allocation.startPlotId]));
        const coordinates = new Map<string, [number, number]>();
        for (const plot of prepared.plots) {
          const id = plot.allocationId ?? plot.trialId;
          if (!coordinates.has(id) && starts.get(id) === plot.plotId) coordinates.set(id, project(plot).plotCenter);
        }
        const planning: LayoutFinalization = {
          preservePlanDates: true, mapId: getMapFolderId(snapshot), mapName: getMapFolderName(snapshot),
          location: { ...selectedLocation, rha: rha ?? selectedLocation.rha, city: metadata?.city ?? selectedLocation.city, lat: center[0], lng: center[1] },
          areaType, plannedSowingDate: sowing, fileName: snapshot.fileName,
          allocations: prepared.allocations.map((item) => ({ ...item, firstPlotCoordinate: coordinates.get(item.id) ?? center })),
          plots: prepared.plots, plotIssues: snapshot.plotIssues ?? {}, trialHistory: snapshot.trialHistory,
          phenologyProfile: profile,
        };
        await persistSnapshot(snapshot, planning, sourceSnapshot.savedAt);
        setFocusedTrialId('');
      } else await persistSnapshot(next, undefined, sourceSnapshot.savedAt);
      setControlImportStatus(updated.message);
    } catch (error) {
      setControlImportError(error instanceof Error ? error.message : 'Não foi possível vincular a planilha.');
      setControlImportStatus('');
    } finally { if (controlAbortRef.current === controller) controlAbortRef.current = null; setControlImporting(false); }
  }

  async function savePlotAnnotation() {
    if (!selectedPlot || !previewSnapshot || !controlNote.trim() || locked || controlImporting || savingPlotControl) return;
    setSavingPlotControl(true); setControlImportError('');
    const recordedAt = new Date().toISOString();
    const key = plotCellKey(selectedPlot);
    const event: PlotHistoryEntry = {
      id: 'note-' + Date.now(),
      kind: controlNoteKind,
      note: controlNote.trim(),
      replacementGenotype: controlNoteKind === 'Troca de genótipo' ? replacementGenotype.trim() : '',
      recordedAt,
      source: 'manual',
    };
    try {
      const history = { ...(previewSnapshot.plotHistory ?? {}), [key]: [...(previewSnapshot.plotHistory?.[key] ?? []), event] };
      const issue = { kind: controlNoteKind, note: controlNote.trim(), replacementGenotype: event.replacementGenotype, updatedAt: recordedAt };
      const plotIssues = { ...(previewSnapshot.plotIssues ?? {}), [key]: issue };
      const plots = previewSnapshot.plots && controlNoteKind === 'Troca de genótipo' && event.replacementGenotype
        ? previewSnapshot.plots.map((plot) => plot.row === selectedPlot.row && plot.col === selectedPlot.col ? { ...plot, genotype: event.replacementGenotype! } : plot)
        : previewSnapshot.plots;
      await persistSnapshot({ ...previewSnapshot, plots, plotIssues, plotHistory: history, savedAt: recordedAt }, undefined, previewSnapshot.savedAt);
      setControlNote(''); setReplacementGenotype('');
      setControlImportStatus('Anotação registrada no histórico da parcela ' + selectedPlot.plotId + '.');
    } catch (error) {
      setControlImportError(error instanceof Error ? error.message : 'Não foi possível salvar a anotação.');
    } finally { setSavingPlotControl(false); }
  }

  async function saveVisualConfiguration() {
    if (!previewSnapshot || locked || controlImporting || savingPlotControl) return;
    setSavingPlotControl(true); setControlImportError('');
    try {
      const allocations = (previewSnapshot.allocations ?? []).map((allocation) => ({ ...allocation, color: colorDrafts[allocation.id] ?? allocation.color }));
      await persistSnapshot({ ...previewSnapshot, allocations, savedAt: new Date().toISOString(), settings: { ...previewSnapshot.settings, showPlotIds: showIdsDraft } }, undefined, previewSnapshot.savedAt);
      setControlImportStatus('Aparência do croqui salva.');
    } catch (error) {
      setControlImportError(error instanceof Error ? error.message : 'Não foi possível salvar a aparência.');
    } finally { setSavingPlotControl(false); }
  }

  const refreshFolders = async () => {
    if (!selectedLocation) return;
    try {
      const catalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, selectedLocation.id);
      if (catalog) {
        const index = mapCatalogIndex(catalog) as LayoutSnapshot[];
        const key = 'field-wheat-layout-catalog-' + harvestId + '-' + selectedLocation.id;
        try { localStorage.setItem(key, stringifyLayout(index)); } catch { /* IndexedDB remains the source of truth. */ }
        setFolders(index);
        setSelectedMapId((current) => catalog.some((item) => getMapFolderId(item) === current) ? current : getMapFolderId(catalog[0]));
        setPreviewSnapshot(catalog.find((item) => getMapFolderId(item) === selectedMapId) ?? null);
      }
    } catch { /* The existing editor displays storage errors; keep the current preview usable. */ }
  };

  function openEditor(create = false) {
    if (!selectedLocation || locked || controlImporting || savingPlotControl) return;
    setCreateNewMap(create); setEditorOpen(true);
  }
  function chooseTrial(trial: Trial) {
    setFocusedTrialId(trial.id);
    const allocation = previewSnapshot?.allocations?.find((item) => item.name === trial.name);
    const first = previewSnapshot?.plots?.find((plot) => (plot.allocationId ?? plot.trialId) === allocation?.id);
    if (first) setSelectedPlot(first);
  }

  return <section className="map-management-workspace">
    <header className="map-management-heading"><div><span className="eyebrow">NAVEGAÇÃO LEVE · SAFRA</span><h1>Locais, mapas e ensaios</h1><p>Explore as pastas sem carregar o mapa pesado. Os polígonos são desenhados em canvas; o editor completo abre somente quando você escolhe editar.</p></div><div className="map-management-actions"><button className="secondary-button" onClick={onManageCatalog}>Gerenciamento completo</button><button className="primary-button" disabled={locked || controlImporting || savingPlotControl || !selectedLocation} onClick={() => openEditor(true)}>＋ Novo croqui</button></div></header>
    <div className="map-management-layout">
      <aside className="map-location-browser"><label>Buscar local<input value={locationSearch} onChange={(event) => setLocationSearch(event.target.value)} placeholder="Nome, código ou município" /></label><div className="map-location-list">{filteredLocations.map((location) => { const count = trialCountsByLocation.get(location.id) ?? 0; return <button disabled={controlImporting} key={location.id} className={location.id === selectedLocation?.id ? 'active' : ''} onClick={() => { setSelectedLocationId(location.id); setTrialSearch(''); setGroupFilter('Todos'); }}><b>{location.name}</b><small>{location.id} · {location.city}</small><span>{count} ensaios</span></button>; })}{!filteredLocations.length && <p>Nenhum local corresponde à busca.</p>}</div><button className="text-action map-new-location" onClick={onManageCatalog}>＋ Cadastrar ou editar local</button></aside>
      <div className="map-management-main">{!selectedLocation ? <section className="card no-results"><h2>Nenhum local disponível</h2><p>Cadastre um local no Gerenciamento completo.</p></section> : <>
        <section className="map-folder-toolbar"><div><span className="eyebrow">{selectedLocation.id} · {selectedLocation.city}</span><h2>{selectedLocation.name}</h2></div><label>Croqui<select value={selectedMapId} disabled={controlImporting || loadingFolders || !folders.length} onChange={(event) => { setSelectedMapId(event.target.value); setPreviewSnapshot(null); setSelectedPlot(null); setFocusedTrialId(''); }}>{folders.map((folder) => <option key={getMapFolderId(folder)} value={getMapFolderId(folder)}>{getMapFolderName(folder)}</option>)}</select></label></section>
        {folderError && <p className="map-folder-error" role="alert">{folderError}</p>}
        {loadingFolders ? <div className="light-map-empty">Carregando croquis salvos neste navegador…</div> : !selectedSnapshot ? <div className="light-map-empty"><b>Este local ainda não tem uma pasta de croqui.</b><span>Crie uma pasta para começar a carregar e editar mapas.</span><button className="primary-button" disabled={locked} onClick={() => openEditor(true)}>＋ Criar croqui</button></div> : <>
          <div className="map-workspace-summary"><span><b>{previewSnapshot?.plots?.length?.toLocaleString('pt-BR') ?? '—'}</b> parcelas</span><span><b>{previewSnapshot?.allocations?.length ?? mapTrials.length}</b> ensaios</span><span><b>{plansForMap.length}</b> atividades planejadas</span><span><b>{activitiesForMap.length}</b> registros</span><button className="secondary-button" disabled={loadingPreview} onClick={() => void loadSelectedPreview()}>{loadingPreview ? 'Carregando prévia…' : previewSnapshot ? 'Atualizar prévia' : 'Carregar prévia leve'}</button><button className="secondary-button" disabled={locked || controlImporting || savingPlotControl} onClick={() => openEditor(false)}>Editar croqui</button></div>
          {previewSnapshot && <section className="plot-control-toolbar"><div><b>Planilha de controle por parcela</b><small>Vincula por PlotID e separa pela coluna Ensaio. Para IDs repetidos sem ensaio já definido, inclua ROW e COL do croqui.</small></div><label className="plot-control-upload"><input type="file" accept=".csv,.xlsx,.xlsm" disabled={locked || controlImporting || savingPlotControl} onChange={(event) => { const file = event.target.files?.[0]; void importControlSheet(file); event.currentTarget.value = ''; }} /><span>{controlImporting ? 'Processando planilha…' : 'Importar CSV ou XLSX'}</span></label><button type="button" className="secondary-button" disabled={!previewSnapshot.plots?.length || controlImporting} onClick={() => {
            const name = previewSnapshot.metadata?.trialName || previewSnapshot.metadata?.areaType || '';
            void downloadPlotTemplate({ ...previewSnapshot, ...prepareLayout(previewSnapshot.plots ?? [], previewSnapshot.allocations ?? [], name) }, getMapFolderName(previewSnapshot))
              .catch((error) => setControlImportError(error instanceof Error ? error.message : 'Não foi possível baixar o modelo de plots.'));
          }}>Baixar modelo de plots (.xlsx)</button><button className="secondary-button" type="button" disabled={!previewSnapshot.plots?.length} onClick={() => void downloadOccurrenceWorkbook(previewSnapshot).catch((error) => setControlImportError(error instanceof Error ? error.message : 'Não foi possível exportar as ocorrências.'))}>Baixar ocorrências (.xlsx)</button>{controlImportStatus && <p role="status">{controlImportStatus}</p>}{controlImportError && <p className="map-folder-error" role="alert">{controlImportError}</p>}</section>}
          {previewSnapshot && <details className="map-visual-config"><summary>Configurar aparência do croqui</summary><div className="map-visual-config-body"><label className="map-visual-check"><input type="checkbox" checked={showIdsDraft} onChange={(event) => setShowIdsDraft(event.target.checked)} /> Mostrar PlotIDs quando houver espaço na prévia</label><div className="map-visual-colors">{(previewSnapshot.allocations ?? []).map((allocation) => <label key={allocation.id}><span>{allocation.name}</span><input type="color" disabled={locked} value={colorDrafts[allocation.id] ?? allocation.color} onChange={(event) => setColorDrafts((current) => ({ ...current, [allocation.id]: event.target.value }))} aria-label={'Cor do ensaio ' + allocation.name} /></label>)}</div><button className="secondary-button" disabled={locked || savingPlotControl} onClick={() => void saveVisualConfiguration()}>{savingPlotControl ? 'Salvando…' : 'Salvar aparência'}</button></div></details>}
          <div className="plot-control-tabs"><button className={controlView === 'map' ? 'active' : ''} onClick={() => setControlView('map')}>Mapa e ensaios</button><button className={controlView === 'table' ? 'active' : ''} onClick={() => setControlView('table')}>Planilha de controle</button><span>{linkedPlotCount.toLocaleString('pt-BR')} parcelas com dados vinculados</span></div>{controlView === 'map' ? <section className="map-workspace-grid"><div className="light-map-panel"><div className="light-map-panel-head"><div><b>{getMapFolderName(selectedSnapshot)}</b><small>{selectedSnapshot.fileName || 'Croqui por lista'} · {selectedSnapshot.savedAt ? new Date(selectedSnapshot.savedAt).toLocaleDateString('pt-BR') : 'sem alterações salvas'}</small></div><small>{rhaName(selectedLocation.rha) || rhaName(selectedLocation.region) || rhaName(previewSnapshot?.metadata?.rha) || 'Visualização simplificada'}</small></div><PlotCanvas snapshot={previewSnapshot} focusedAllocationId={focusedAllocationId} selectedPlotId={selectedPlot ? selectedPlot.row + ':' + selectedPlot.col : ''} onSelectPlot={setSelectedPlot} />
              {selectedPlot && <PlotDataCard plot={selectedPlot} trial={selectedPlotAllocation?.name ?? selectedPlotTrial?.name ?? 'Sem ensaio'} history={selectedPlotHistory} onClose={() => setSelectedPlot(null)} />}
            </div>
            <aside className="map-trial-browser"><div className="map-trial-heading"><div><h3>Ensaios nesta pasta</h3><small>Escolha um ensaio para destacar suas parcelas.</small></div><button className="text-action" disabled={locked || controlImporting || savingPlotControl} onClick={() => openEditor(false)}>Editar</button></div><div className="map-trial-filters"><input value={trialSearch} onChange={(event) => setTrialSearch(event.target.value)} placeholder="Buscar ensaio" aria-label="Buscar ensaio" /><select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)} aria-label="Filtrar ensaios por tipo"><option>Todos</option>{mapTrialGroups.map((group) => <option key={group}>{group}</option>)}</select></div><div className="map-trial-list">{filteredTrials.slice(0, 120).map((trial, index) => { const allocation = previewSnapshot?.allocations?.find((item) => item.name === trial.name); const color = allocation?.color ?? defaultTrialMapColor({ name: trial.name, type: trial.type }) ?? fallbackPalette[index % fallbackPalette.length]; const isFocused = focusedTrialId === trial.id; const quality = activities.find((item) => item.trial === trial.id && item.qualityClass)?.qualityClass; return <article className={isFocused ? 'active' : ''} key={trial.id}><button className="map-trial-select" onClick={() => chooseTrial(trial)}><i style={{ background: color }} /><span><b>{trial.name}</b><small>{trial.id} · {trial.plots} parcelas · {quality ?? trial.status}</small></span></button><button className="map-trial-open" onClick={() => onTrial(trial)} aria-label={'Abrir ensaio ' + trial.name}>Abrir</button></article>; })}{filteredTrials.length > 120 && <small className="map-trial-limit">Mostrando 120 ensaios. Use a busca para refinar.</small>}{pendingTrials.map((allocation) => <article key={allocation.id} className={focusedTrialId === allocation.id ? 'active' : ''}>
              <button className="map-trial-select" onClick={() => {
                setFocusedTrialId(allocation.id);
                setSelectedPlot(previewSnapshot?.plots?.find((plot) => (plot.allocationId ?? plot.trialId) === allocation.id) ?? null);
              }}><i style={{ background: allocation.color }} /><span><b>{allocation.name}</b><small>{allocation.plotCount} parcelas · Sem planejamento</small></span></button>
            </article>)}{!filteredTrials.length && !pendingTrials.length && <p className="empty-copy">Nenhum ensaio encontrado nesta pasta.</p>}</div></aside></section> : <section className="plot-control-sheet"><div className="plot-control-sheet-head"><div><h3>Planilha de controle</h3><small>Dados mais recentes vinculados por PlotID · {filteredControlRows.length.toLocaleString('pt-BR')} linhas correspondem à busca</small></div><input value={plotSearch} onChange={(event) => setPlotSearch(event.target.value)} placeholder="Buscar PlotID, genótipo ou valor" aria-label="Buscar na planilha de controle" /></div><div className="plot-control-table-wrap"><table><thead><tr><th>PlotID</th><th>Ensaio</th><th>Genótipo</th><th>Dados vinculados</th><th>Última anotação</th><th></th></tr></thead><tbody>{filteredControlRows.slice(0,200).map(({ plot, upload, latestEvent }) => <tr key={plotCellKey(plot)} className={selectedPlotKey === plotCellKey(plot) ? 'active' : ''}><td><button className="plot-id-link" onClick={() => setSelectedPlot(plot)}>{plot.plotId}</button><small>L{plot.row} · C{plot.col}</small></td><td>{previewSnapshot?.allocations?.find((allocation) => allocation.id === (plot.allocationId ?? plot.trialId))?.name ?? plot.trialId}</td><td>{plot.genotype || upload?.data?.Genotype || upload?.data?.Genótipo || '—'}</td><td>{upload?.data ? Object.entries(upload.data).filter(([name]) => !['plotid','plot id','trat'].includes(name.toLowerCase())).slice(0,3).map(([name,value]) => <span className="plot-table-chip" key={name}><b>{name}:</b> {value}</span>) : <small>Sem planilha vinculada</small>}</td><td>{latestEvent ? <><b>{latestEvent.kind}</b><small>{new Date(latestEvent.recordedAt).toLocaleDateString('pt-BR')} · {latestEvent.note}</small></> : <small>Sem anotação</small>}</td><td><button className="map-trial-open" onClick={() => setSelectedPlot(plot)}>Abrir</button></td></tr>)}</tbody></table></div>{filteredControlRows.length > 200 && <small className="map-trial-limit">Mostrando 200 linhas. Use a busca para localizar parcelas.</small>}{!filteredControlRows.length && <p className="empty-copy">Nenhuma parcela corresponde à busca.</p>}</section>}
          {previewSnapshot && selectedPlot && <section className="plot-control-detail"><header className="plot-control-identity"><span><small>PARCELA SELECIONADA</small><b>{selectedPlot.plotId}</b></span><span><small>ENSAIO</small><b>{selectedPlotTrial?.name ?? selectedPlotAllocation?.name ?? 'Sem ensaio'}</b></span><span><small>GENÓTIPO</small><b>{selectedPlot.genotype || '—'}</b></span><span><small>GENEALOGIA</small><b>{selectedPlot.genealogy || '—'}</b></span><span><small>POSIÇÃO</small><b>Linha {selectedPlot.row} · Coluna {selectedPlot.col}</b></span></header><div className="plot-control-columns"><section className="plot-control-card"><h3>Dados vinculados pelo PlotID</h3>{latestPlotUpload?.data ? <><small>{latestPlotUpload.fileName} · {new Date(latestPlotUpload.recordedAt).toLocaleString('pt-BR')}</small><dl className="plot-data-table">{selectedPlotFields.map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}</dl></> : <p className="empty-copy">Nenhuma informação de planilha foi vinculada a esta parcela.</p>}</section><section className="plot-control-card"><h3>Registrar ocorrência ou anotação</h3><label>Tipo<select disabled={locked || savingPlotControl} value={controlNoteKind} onChange={(event) => setControlNoteKind(event.target.value as IssueKind)}><option value="Observação">Observação</option><option value="Alerta">Alerta</option><option value="Troca de genótipo">Troca de material</option><option value="Falha de semeadura">Falha de semeadura</option><option value="Linha entupida">Linha entupida</option><option value="Fitotoxidez">Fitotoxidez</option><option value="Parcela perdida">Parcela perdida</option><option value="Passada de pulverizador">Passada de pulverizador</option><option value="Outro">Outro</option></select></label>{controlNoteKind === 'Troca de genótipo' && <label>Material substituto<input disabled={locked || savingPlotControl} value={replacementGenotype} onChange={(event) => setReplacementGenotype(event.target.value)} placeholder="Novo material ou genótipo" /></label>}<label>Anotação<textarea disabled={locked || savingPlotControl} value={controlNote} onChange={(event) => setControlNote(event.target.value)} placeholder="Registre o que aconteceu nesta parcela" /></label><button className="primary-button" disabled={locked || savingPlotControl || !controlNote.trim()} onClick={() => void savePlotAnnotation()}>{savingPlotControl ? 'Salvando…' : 'Adicionar ao histórico'}</button></section></div><section className="plot-control-history"><h3>Histórico da parcela ({selectedPlotHistory.length})</h3>{combinedHistory.length ? <div>{[...combinedHistory].reverse().slice(0,40).map((entry) => <article key={entry.id}><div><b>{entry.kind}</b><time>{new Date(entry.recordedAt).toLocaleString('pt-BR')}</time></div><p>{entry.note}</p>{entry.replacementGenotype && <small>Material substituto: {entry.replacementGenotype}</small>}{entry.fileName && <small>Planilha: {entry.fileName}</small>}{entry.data && <details><summary>Ver dados deste upload ({Object.keys(entry.data).length} campos)</summary><dl className="plot-data-table">{Object.entries(entry.data).map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}</dl></details>}</article>)}</div> : <p className="empty-copy">Uploads e anotações feitos para esta parcela aparecerão aqui.</p>}</section></section>}
        </>}
      </>}</div>
    </div>
    {editorOpen && selectedLocation && <div className="map-workspace-editor"><FieldLayoutMap harvestId={harvestId} location={selectedLocation} trials={trials.filter((trial) => trial.locationId === selectedLocation.id)} initialMapId={createNewMap ? undefined : mapId} createNewMap={createNewMap} onClose={() => { setEditorOpen(false); setCreateNewMap(false); void refreshFolders(); }} onFinalize={(payload) => { onFinalize(payload); setSelectedMapId(payload.mapId); window.setTimeout(() => void refreshFolders(), 0); }} /></div>}
  </section>;
}
