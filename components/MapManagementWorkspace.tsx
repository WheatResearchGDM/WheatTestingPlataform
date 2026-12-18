'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { MapContainer } from 'react-leaflet';
import LayoutBaseTiles from './LayoutBaseTiles';
import PlotCanvasLayer from './PlotCanvasLayer';
import CroquiRecords from './CroquiRecords';
import type { Activity, PlannedActivity, Trial } from '../domain/types';
import type { IssueKind, LayoutFinalization, LayoutPlot, LayoutSnapshot, PlotHistoryEntry } from '../domain/layout';
import type { NetworkLocation } from './NetworkMap';
import { mapCatalogIndex, readMapCatalog, writeMapCatalog } from '../lib/mapStorage';
import { parseLayout, stringifyLayout } from '../lib/layoutStorage';
import { getMapFolderId, getMapFolderName } from '../lib/mapFolders';
import { defaultTrialMapColor } from '../lib/trialMapColors';
import { classifyTrialMapGroups, mapTrialGroups } from '../lib/trialMapGroups';
import { plotCellKey } from '../lib/plotIdentity';
import { applySpreadsheetData, plotSpreadsheetInfo, spreadsheetTargets } from '../lib/plotSpreadsheetApply';
import { projectLayoutPlots } from '../lib/layoutGeometry';
import { prepareLayout } from '../lib/prepareLayout';
import { normalizeRha, rhaName, rhas } from '../lib/rha';
import { actualSowingDate } from '../lib/fieldStatus';
import { displayTrialCode } from '../lib/trialCode';
import { recordsForTrials, type NetworkSummary } from '../lib/networkSummary';
import { exportCroquiWorkbook, exportSiteWorkbook, readCroquiWorkbook } from '../lib/siteWorkbook';
import type { ManagementEdits } from '../lib/managementRecords';
import { downloadPlotTemplate } from '../lib/plotTemplate';
import PlotDataCard from './PlotDataCard';
import { downloadOccurrenceWorkbook } from '../lib/mapOccurrences';
import { linkSpreadsheetToPlots } from '../lib/plotSpreadsheetClient';

const FieldLayoutMap = dynamic(() => import('./FieldLayoutMap'), { ssr: false, loading: () => <div className="light-map-editor-loading">Carregando editor do croqui…</div> });
const fallbackPalette = ['#527c68', '#ca864b', '#6c83b1', '#9a6ea4', '#a59445', '#4b9c9b'];

export type LocalEdit = { code: string; name: string; city: string; region: string; lat: number; lng: number; existingId?: string };
type Props = {
  harvestId: string;
  harvestName: string;
  summary: NetworkSummary;
  locations: NetworkLocation[];
  trials: Trial[];
  activities: Activity[];
  schedule: PlannedActivity[];
  locked: boolean;
  onTrial: (trial: Trial) => void;
  onFinalize: (payload: LayoutFinalization) => void;
  onLocationSave: (edit: LocalEdit) => NetworkLocation;
  onDeleteLocation: (id: string) => void;
  onDeleteTrial: (id: string) => void;
  onManagementEdits: (locationId: string, mapId: string, edits: ManagementEdits) => void;
  onPlanned: (item: PlannedActivity) => void;
};

function mapTrialColor(name: string, allocations: LayoutSnapshot['allocations'], index: number) {
  const allocation = allocations?.find((item) => item.name === name || item.id === name);
  return allocation?.color || defaultTrialMapColor({ name }) || fallbackPalette[index % fallbackPalette.length];
}

const emptyPlots: LayoutPlot[] = [];
const emptySettings = {};
function PlotCanvas({ location, snapshot, focusedAllocationId, selectedPlotId, onSelectPlot }: { location: NetworkLocation; snapshot: LayoutSnapshot | null; focusedAllocationId: string; selectedPlotId: string; onSelectPlot: (plot: LayoutPlot) => void }) {
  const plots = snapshot?.plots ?? emptyPlots;
  const settings = snapshot?.settings ?? emptySettings;
  const center: [number, number] = snapshot?.settings?.center ?? [location.lat, location.lng];
  const colors = useMemo(() => Object.fromEntries((snapshot?.allocations ?? []).map((item, index, list) => [item.id, mapTrialColor(item.name, list, index)])), [snapshot?.allocations]);
  return <div className="light-map-canvas-wrap local-geographic-map">
    <MapContainer center={center} zoom={17} minZoom={3} maxZoom={23} zoomSnap={.25} scrollWheelZoom zoomAnimation={false} className="local-leaflet">
      <LayoutBaseTiles style={snapshot?.settings?.mapStyle} maxZoom={23} />
      <PlotCanvasLayer plots={plots} settings={settings} colors={colors} center={center} selected={selectedPlotId} focused={focusedAllocationId} onSelect={onSelectPlot} fit />
    </MapContainer>
  </div>;
}

export default function MapManagementWorkspace({ harvestId, harvestName, summary, locations, trials, activities, schedule, locked, onTrial, onFinalize, onLocationSave, onDeleteLocation, onDeleteTrial, onManagementEdits, onPlanned }: Props) {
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
  const [controlView, setControlView] = useState<'map' | 'table' | 'records'>('map');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [locationForm, setLocationForm] = useState<'new' | 'edit' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [siteImport, setSiteImport] = useState<{ locationId: string; edits: ManagementEdits } | null>(null);
  const [siteReading, setSiteReading] = useState(false);
  const [siteMessage, setSiteMessage] = useState('');
  const [folderVersion, setFolderVersion] = useState(0);
  const [folderOwner, setFolderOwner] = useState('');
  const [page, setPage] = useState(0);
  const [plotSearch, setPlotSearch] = useState('');

  useEffect(() => () => { controlAbortRef.current?.abort(); }, []);

  const selectedLocation = locations.find((location) => location.id === selectedLocationId) ?? locations[0] ?? null;
  const filteredLocations = useMemo(() => locations.filter((location) => (location.name + ' ' + location.id + ' ' + location.city).toLowerCase().includes(locationSearch.toLowerCase())), [locations, locationSearch]);
  const currentFolders = folderOwner === selectedLocation?.id ? folders : [];
  const selectedSnapshot = currentFolders.find((snapshot) => getMapFolderId(snapshot) === selectedMapId) ?? currentFolders[0] ?? null;
  const mapId = selectedSnapshot ? getMapFolderId(selectedSnapshot) : selectedMapId;
  const mapTrials = useMemo(() => trials.filter((trial) => trial.locationId === selectedLocation?.id && trial.mapId === mapId), [trials, selectedLocation?.id, mapId]);
  const localTrials = useMemo(() => trials.filter((trial) => trial.locationId === selectedLocation?.id), [trials, selectedLocation?.id]);
  const effectiveSowingDates = useMemo(() => {
    const dates: Record<string, string> = {};
    for (const trial of localTrials) {
      if (!trial.mapId) continue;
      const sowing = actualSowingDate(trial, activities, schedule);
      if (sowing && (!dates[trial.mapId] || sowing < dates[trial.mapId])) dates[trial.mapId] = sowing;
    }
    return dates;
  }, [localTrials, activities, schedule]);
  const mapTrialIds = useMemo(() => new Set(mapTrials.map((trial) => trial.id)), [mapTrials]);
  const trialCountsByLocation = useMemo(() => trials.reduce((counts, trial) => counts.set(trial.locationId, (counts.get(trial.locationId) ?? 0) + 1), new Map<string, number>()), [trials]);
  const filteredTrials = useMemo(() => mapTrials.filter((trial) => {
    const matchesText = (trial.name + ' ' + displayTrialCode(trial) + ' ' + trial.id + ' ' + (trial.areaCategory ?? '')).toLowerCase().includes(trialSearch.toLowerCase());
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
  const activitiesForMap = useMemo(() => recordsForTrials(selectedLocation?.id ?? '', mapTrials, activities), [selectedLocation?.id, activities, mapTrials]);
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
    setFolders([]); setFolderOwner(''); setPreviewSnapshot(null); setSelectedPlot(null); setFocusedTrialId(''); setLoadingFolders(true); setFolderError('');
    void (async () => {
      try {
        const key = 'field-wheat-layout-catalog-' + harvestId + '-' + selectedLocation.id;
        let catalog = parseLayout<LayoutSnapshot[]>(localStorage.getItem(key) ?? '[]') as LayoutSnapshot[];
        if (!catalog.length) {
          const legacy = parseLayout<LayoutSnapshot | LayoutSnapshot[] | null>(localStorage.getItem('field-wheat-layout-' + harvestId + '-' + selectedLocation.id) ?? 'null');
          catalog = Array.isArray(legacy) ? legacy : legacy ? [legacy] : [];
        }
        if (!catalog.length) {
          const fullCatalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, selectedLocation.id);
          catalog = fullCatalog ? mapCatalogIndex(fullCatalog) as LayoutSnapshot[] : [];
        }
        if (!active) return;
        const available = catalog ?? [];
        setFolderOwner(selectedLocation.id);
        setFolders(available);
        setSelectedMapId((value) => available.some((item) => getMapFolderId(item) === value) ? value : available[0] ? getMapFolderId(available[0]) : '');
      } catch (error) {
        if (!active) return;
        setFolderError(error instanceof Error ? error.message : 'Não foi possível carregar as pastas deste local.');
      } finally { if (active) setLoadingFolders(false); }
    })();
    return () => { active = false; };
  }, [harvestId, selectedLocation?.id, folderVersion]);

  useEffect(() => {
    setPreviewSnapshot(null); setSelectedPlot(null); setPage(0);
    if (!selectedLocation || !selectedSnapshot) { setLoadingPreview(false); return; }
    let active = true;
    setLoadingPreview(true);
    void readMapCatalog<LayoutSnapshot[]>(harvestId, selectedLocation.id).then((catalog) => {
      const snapshot = catalog?.find((item) => getMapFolderId(item) === mapId) ?? (selectedSnapshot.plots?.length ? selectedSnapshot : null);
      if (!active) return;
      if (!snapshot?.plots?.length) setFolderError('As parcelas deste croqui precisam estar disponíveis neste navegador.');
      setPreviewSnapshot(snapshot);
    }).catch((error) => {
      if (!active) return;
      if (selectedSnapshot.plots?.length) setPreviewSnapshot(selectedSnapshot);
      else setFolderError(error instanceof Error ? error.message : 'Não foi possível abrir o croqui.');
    })
      .finally(() => { if (active) setLoadingPreview(false); });
    return () => { active = false; };
  }, [harvestId, selectedLocation?.id, folderOwner, mapId, folderVersion]);

  useEffect(() => {
    setColorDrafts(Object.fromEntries((previewSnapshot?.allocations ?? []).map((allocation) => [allocation.id, allocation.color])));
    setShowIdsDraft(previewSnapshot?.settings?.showPlotIds ?? false);
  }, [previewSnapshot]);

  useEffect(() => {
    if (!previewSnapshot?.plots) { setSelectedPlot(null); return; }
    if (selectedPlot && !previewSnapshot.plots.some((plot) => plot.row === selectedPlot.row && plot.col === selectedPlot.col)) setSelectedPlot(null);
  }, [previewSnapshot, selectedPlot]);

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
        const areaType = metadata?.areaType || 'Ensaios';
        const prepared = prepareLayout(updated.plots, updated.allocations, metadata?.trialName || areaType);
        const snapshot = { ...next, ...prepared, metadata: metadata && { ...metadata, rha, phenologyProfileId: undefined }, settings: { ...settings,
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

  async function editPlotData(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPlot || !previewSnapshot?.plots || locked || controlImporting || savingPlotControl) return;
    const form = new FormData(event.currentTarget);
    const recordedAt = new Date().toISOString();
    const key = plotCellKey(selectedPlot);
    const genotype = String(form.get('genotype') ?? '').trim();
    const genealogy = String(form.get('genealogy') ?? '').trim();
    const note = String(form.get('observation') ?? '').trim();
    const fields = { ...Object.fromEntries(selectedPlotFields), 'Genótipo': genotype, 'Pedigree': genealogy, 'Observações': note };
    for (const field of Object.keys(fields)) {
      if (field !== 'Observações' && /^observa(ção|ções)$/i.test(field)) delete (fields as Record<string, string>)[field];
    }
    setSavingPlotControl(true); setControlImportError('');
    try {
      const entry: PlotHistoryEntry = { id: 'edit-' + recordedAt, kind: 'Upload de dados', note: 'Dados editados na planilha do croqui.', source: 'upload', recordedAt, data: fields };
      const plots = previewSnapshot.plots.map((plot) => plotCellKey(plot) === key ? { ...plot, genotype, genealogy } : plot);
      await persistSnapshot({ ...previewSnapshot, plots, savedAt: recordedAt, plotHistory: {
        ...previewSnapshot.plotHistory, [key]: [...selectedPlotHistory, entry],
      } }, undefined, previewSnapshot.savedAt);
      setControlImportStatus('Dados da parcela ' + selectedPlot.plotId + ' salvos.');
    } catch (error) { setControlImportError(error instanceof Error ? error.message : 'Não foi possível salvar a parcela.'); }
    finally { setSavingPlotControl(false); }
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

  function saveLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const location = onLocationSave({ code: String(data.get('code')), name: String(data.get('name')), city: String(data.get('city')),
        region: String(data.get('rha')), lat: Number(data.get('lat')), lng: Number(data.get('lng')), existingId: locationForm === 'edit' ? selectedLocation?.id : undefined });
      setSelectedLocationId(location.id); setSelectedMapId(''); setCollapsed((items) => items.filter((item) => item !== location.id));
      setFolderError(''); setLocationForm(null); setControlView('map');
    } catch (error) { setFolderError(error instanceof Error ? error.message : 'Não foi possível salvar o local.'); }
  }

  async function exportWorkbook(level: 'map' | 'local') {
    if (!selectedLocation || exporting) return;
    setExporting(true); setFolderError('');
    try {
      const scope = { harvestId, harvestName, location: selectedLocation, trials: localTrials,
        schedule: schedule.filter((item) => localTrials.some((trial) => trial.id === item.trialId)),
        records: activities.filter((item) => item.locationId === selectedLocation.id || localTrials.some((trial) => trial.id === item.trial)) };
      if (level === 'local') await exportSiteWorkbook(scope, summary, currentFolders);
      else {
        if (!previewSnapshot) throw new Error('Abra o croqui antes de exportar.');
        await exportCroquiWorkbook({ ...scope, snapshot: previewSnapshot, trials: mapTrials, schedule: plansForMap, records: activitiesForMap });
      }
    } catch (error) { setFolderError(error instanceof Error ? error.message : 'Não foi possível exportar o Excel.'); }
    finally { setExporting(false); }
  }

  async function readSite(file?: File) {
    if (!selectedLocation || !file || locked || siteReading) return;
    const locationId = selectedLocation.id;
    setSiteReading(true); setFolderError(''); setSiteMessage(''); setSiteImport(null);
    try { setSiteImport({ locationId, edits: await readCroquiWorkbook(file, { harvestId, locationId, mapId: 'LOCAL' }) }); }
    catch (error) { setFolderError(error instanceof Error ? error.message : 'Não foi possível ler a gestão do local.'); }
    finally { setSiteReading(false); }
  }

  function selectLocal(id: string) {
    if (selectedLocation?.id !== id) { setSelectedMapId(''); setFolderOwner(''); setPreviewSnapshot(null); }
    setSelectedLocationId(id); setCollapsed((list) => list.filter((item) => item !== id)); setLocationForm(null);
    setTrialSearch(''); setGroupFilter('Todos'); setSelectedPlot(null); setControlView('map'); setFolderError(''); setSiteImport(null); setSiteMessage('');
  }

  function openEditor(create = false) {
    if (!selectedLocation || locked || controlImporting || savingPlotControl) return;
    setControlView('map'); setCreateNewMap(create); setEditorOpen(true);
  }
  function chooseTrial(trial: Trial) {
    setFocusedTrialId(trial.id);
    const allocation = previewSnapshot?.allocations?.find((item) => item.name === trial.name);
    const first = previewSnapshot?.plots?.find((plot) => (plot.allocationId ?? plot.trialId) === allocation?.id);
    if (first) setSelectedPlot(first);
  }

  return <section className="map-management-workspace">
    <div className="map-management-layout local-desktop-workspace">
      <aside className="map-location-browser">
        <div className="local-folder-heading"><h2>Locais</h2><button className="secondary-button" disabled={locked || controlImporting || savingPlotControl} onClick={() => { setLocationForm('new'); setFolderError(''); }}>Novo local</button></div>
        <label>Buscar local<input value={locationSearch} onChange={(event) => setLocationSearch(event.target.value)} placeholder="Nome, código ou município" /></label>
        <div className="map-location-list local-folder-tree">{filteredLocations.map((location) => {
          const active = location.id === selectedLocation?.id;
          const expanded = active && !collapsed.includes(location.id);
          return <section key={location.id}>
            <div className="local-tree-row"><button type="button" className="local-tree-toggle" aria-expanded={expanded} aria-label={(expanded ? 'Recolher ' : 'Expandir ') + location.name} disabled={controlImporting || savingPlotControl} onClick={() => { if (expanded) setCollapsed((items) => [...items, location.id]); else selectLocal(location.id); }}>{expanded ? '▾' : '▸'}</button>
              <button disabled={controlImporting || savingPlotControl} className={active ? 'active' : ''} onClick={() => selectLocal(location.id)}><b>{location.name}</b><small>{location.city}</small><span>{trialCountsByLocation.get(location.id) ?? 0} ensaios</span></button></div>
            {expanded && <div className="local-tree-maps">{currentFolders.map((folder) => {
              const id = getMapFolderId(folder);
              return <button type="button" key={id} aria-current={id === mapId ? 'true' : undefined} className={id === mapId ? 'active' : ''} disabled={controlImporting || savingPlotControl} onClick={() => { setSelectedMapId(id); setFocusedTrialId(''); setSelectedPlot(null); setControlView('map'); setFolderError(''); }}>{getMapFolderName(folder)}</button>;
            })}{loadingFolders && <small>Carregando croquis…</small>}{!loadingFolders && !currentFolders.length && <small>Sem croquis</small>}</div>}
          </section>;
        })}{!filteredLocations.length && <p>Nenhum local encontrado.</p>}</div>
      </aside>
      <div className="map-management-main">
        {folderError && <p className="map-folder-error" role="alert">{folderError}</p>}
        {locationForm && <section className="local-location-form"><h2>{locationForm === 'new' ? 'Cadastrar local' : 'Editar local'}</h2><form key={locationForm + (selectedLocation?.id ?? '')} onSubmit={saveLocation}>
          <label>Código<input name="code" required maxLength={40} pattern="[A-Za-z0-9_\\-]+" readOnly={locationForm === 'edit'} defaultValue={locationForm === 'edit' ? selectedLocation?.id : ''} /></label>
          <label>Nome<input name="name" required maxLength={100} defaultValue={locationForm === 'edit' ? selectedLocation?.name : ''} /></label>
          <label>Município e UF<input name="city" required maxLength={100} placeholder="Ex.: Coxilha - RS" defaultValue={locationForm === 'edit' ? selectedLocation?.city : ''} /></label>
          <label>RHA<select name="rha" required defaultValue={locationForm === 'edit' ? normalizeRha(selectedLocation?.rha || selectedLocation?.region) : ''}><option value="">Selecione</option>{rhas.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}</select></label>
          <label>Latitude<input name="lat" type="number" step="any" min="-85" max="85" required defaultValue={locationForm === 'edit' ? selectedLocation?.lat : ''} /></label>
          <label>Longitude<input name="lng" type="number" step="any" min="-180" max="180" required defaultValue={locationForm === 'edit' ? selectedLocation?.lng : ''} /></label>
          <div className="local-form-wide"><button className="primary-button">Salvar local</button><button className="secondary-button" type="button" onClick={() => { setLocationForm(null); setFolderError(''); }}>Cancelar</button></div>
        </form></section>}
        {!selectedLocation && !locationForm ? <section className="card no-results"><h2>Nenhum local neste programa</h2><p>Cadastre um local para começar a criar seus croquis.</p></section> : selectedLocation && <>
        <section className="map-folder-toolbar local-map-toolbar"><div><h2>{selectedLocation.name}</h2><small>{selectedLocation.id} · {selectedLocation.city} · {rhaName(selectedLocation.rha || selectedLocation.region)}</small></div><div className="local-panel-actions"><button className="primary-button" disabled={locked || controlImporting || savingPlotControl} onClick={() => openEditor(true)}>Novo croqui</button><button className="secondary-button" disabled={exporting} onClick={() => void exportWorkbook('local')}>Exportar local (.xlsx)</button><label className="plot-control-upload"><input type="file" accept=".xlsx" disabled={locked || siteReading || controlImporting || savingPlotControl} onChange={(event) => { void readSite(event.target.files?.[0]); event.currentTarget.value = ''; }} /><span>{siteReading ? 'Lendo XLSX…' : 'Importar dados do local'}</span></label><details className="local-actions-menu"><summary>Ações do local</summary><button className="text-action" disabled={locked} onClick={() => { setLocationForm('edit'); setFolderError(''); }}>Editar identificação</button><button className="danger-link" disabled={locked} onClick={() => { if (window.confirm('Excluir o local e seus croquis, ensaios e registros?')) onDeleteLocation(selectedLocation.id); }}>Excluir local</button></details></div></section>
        {siteMessage && <p role="status">{siteMessage}</p>}
        {siteImport?.locationId === selectedLocation.id && <div className="local-import-review"><p>{siteImport.edits.visits.length} registros e {siteImport.edits.plans.length} atividades neste arquivo.</p><button className="primary-button" disabled={locked} onClick={() => {
          try { onManagementEdits(selectedLocation.id, 'LOCAL', siteImport.edits); setSiteImport(null); setSiteMessage('Registros e planejamento do local atualizados.'); }
          catch (error) { setFolderError(error instanceof Error ? error.message : 'Não foi possível aplicar os dados do local.'); }
        }}>Aplicar atualizações</button><button className="secondary-button" onClick={() => setSiteImport(null)}>Cancelar</button></div>}
        {loadingFolders ? <div className="light-map-empty">Carregando croquis salvos neste navegador…</div> : !selectedSnapshot ? <PlotCanvas location={selectedLocation} snapshot={null} selectedPlotId="" focusedAllocationId="" onSelectPlot={setSelectedPlot} /> : <>
          <div className="map-workspace-summary"><span><b>{previewSnapshot?.plots?.length?.toLocaleString('pt-BR') ?? '—'}</b> parcelas</span><span><b>{previewSnapshot?.allocations?.length ?? mapTrials.length}</b> ensaios</span><span><b>{plansForMap.length}</b> atividades planejadas</span><span><b>{activitiesForMap.length}</b> registros</span><button className="secondary-button" disabled={loadingPreview || exporting || !previewSnapshot?.plots?.length} onClick={() => void exportWorkbook('map')}>{exporting ? 'Exportando…' : 'Exportar croqui (.xlsx)'}</button><button className="secondary-button" disabled={locked || controlImporting || savingPlotControl} onClick={() => openEditor(false)}>Editar croqui</button></div>
          {previewSnapshot && controlView === 'table' && <section className="plot-control-toolbar"><div><b>Planilha de controle por parcela</b><small>Vincula por PlotID e separa pela coluna Ensaio. Para IDs repetidos sem ensaio já definido, inclua ROW e COL do croqui.</small></div><label className="plot-control-upload"><input type="file" accept=".csv,.xlsx,.xlsm" disabled={locked || controlImporting || savingPlotControl} onChange={(event) => { const file = event.target.files?.[0]; void importControlSheet(file); event.currentTarget.value = ''; }} /><span>{controlImporting ? 'Processando planilha…' : 'Importar CSV ou XLSX'}</span></label><button type="button" className="secondary-button" disabled={!previewSnapshot.plots?.length || controlImporting} onClick={() => {
            const name = previewSnapshot.metadata?.trialName || previewSnapshot.metadata?.areaType || '';
            void downloadPlotTemplate({ ...previewSnapshot, ...prepareLayout(previewSnapshot.plots ?? [], previewSnapshot.allocations ?? [], name) }, getMapFolderName(previewSnapshot))
              .catch((error) => setControlImportError(error instanceof Error ? error.message : 'Não foi possível baixar o modelo de plots.'));
          }}>Baixar modelo de plots (.xlsx)</button><button className="secondary-button" type="button" disabled={!previewSnapshot.plots?.length} onClick={() => void downloadOccurrenceWorkbook(previewSnapshot).catch((error) => setControlImportError(error instanceof Error ? error.message : 'Não foi possível exportar as ocorrências.'))}>Baixar ocorrências (.xlsx)</button>{controlImportStatus && <p role="status">{controlImportStatus}</p>}{controlImportError && <p className="map-folder-error" role="alert">{controlImportError}</p>}</section>}
          {previewSnapshot && controlView === 'map' && <details className="map-visual-config"><summary>Configurar aparência do croqui</summary><div className="map-visual-config-body"><label className="map-visual-check"><input type="checkbox" checked={showIdsDraft} onChange={(event) => setShowIdsDraft(event.target.checked)} /> Mostrar PlotIDs quando houver espaço na prévia</label><div className="map-visual-colors">{(previewSnapshot.allocations ?? []).map((allocation) => <label key={allocation.id}><span>{allocation.name}</span><input type="color" disabled={locked} value={colorDrafts[allocation.id] ?? allocation.color} onChange={(event) => setColorDrafts((current) => ({ ...current, [allocation.id]: event.target.value }))} aria-label={'Cor do ensaio ' + allocation.name} /></label>)}</div><button className="secondary-button" disabled={locked || savingPlotControl} onClick={() => void saveVisualConfiguration()}>{savingPlotControl ? 'Salvando…' : 'Salvar aparência'}</button></div></details>}
          <div className="plot-control-tabs"><button className={controlView === 'map' ? 'active' : ''} onClick={() => setControlView('map')}>Mapa e ensaios</button><button className={controlView === 'table' ? 'active' : ''} onClick={() => setControlView('table')}>Parcelas</button><button className={controlView === 'records' ? 'active' : ''} onClick={() => setControlView('records')}>Registros e planejamento</button></div>{loadingPreview ? <p role="status">Carregando mapa e parcelas…</p> : controlView === 'records' ? <CroquiRecords key={selectedLocation.id + ':' + mapId} harvestId={harvestId} locationId={selectedLocation.id} mapId={mapId} trials={mapTrials} records={activitiesForMap} plans={plansForMap} locked={locked} onSave={(edits) => onManagementEdits(selectedLocation.id, mapId, edits)} onPlanned={onPlanned} /> : controlView === 'map' ? <section className="map-workspace-grid"><div className="light-map-panel"><div className="light-map-panel-head"><div><b>{getMapFolderName(selectedSnapshot)}</b><small>{selectedSnapshot.fileName || 'Croqui por lista'} · {selectedSnapshot.savedAt ? new Date(selectedSnapshot.savedAt).toLocaleDateString('pt-BR') : 'sem alterações salvas'}</small></div><small>{rhaName(selectedLocation.rha) || rhaName(selectedLocation.region) || rhaName(previewSnapshot?.metadata?.rha) || 'Visualização simplificada'}</small></div><PlotCanvas location={selectedLocation} snapshot={previewSnapshot} focusedAllocationId={focusedAllocationId} selectedPlotId={selectedPlotKey} onSelectPlot={setSelectedPlot} />
              {selectedPlot && <PlotDataCard plot={selectedPlot} trial={selectedPlotAllocation?.name ?? selectedPlotTrial?.name ?? 'Sem ensaio'} history={selectedPlotHistory} onClose={() => setSelectedPlot(null)} />}
            </div>
            <aside className="map-trial-browser"><div className="map-trial-heading"><div><h3>Ensaios nesta pasta</h3><small>Escolha um ensaio para destacar suas parcelas.</small></div><button className="text-action" disabled={locked || controlImporting || savingPlotControl} onClick={() => openEditor(false)}>Editar</button></div><div className="map-trial-filters"><input value={trialSearch} onChange={(event) => setTrialSearch(event.target.value)} placeholder="Buscar ensaio" aria-label="Buscar ensaio" /><select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)} aria-label="Filtrar ensaios por tipo"><option>Todos</option>{mapTrialGroups.map((group) => <option key={group}>{group}</option>)}</select></div><div className="map-trial-list">{filteredTrials.slice(0, 120).map((trial, index) => { const allocation = previewSnapshot?.allocations?.find((item) => item.name === trial.name); const color = allocation?.color ?? defaultTrialMapColor({ name: trial.name, type: trial.type }) ?? fallbackPalette[index % fallbackPalette.length]; const isFocused = focusedTrialId === trial.id; const quality = activities.find((item) => item.trial === trial.id && item.qualityClass)?.qualityClass; return <article className={isFocused ? 'active' : ''} key={trial.id}><button className="map-trial-select" onClick={() => chooseTrial(trial)}><i style={{ background: color }} /><span><b>{trial.name}</b><small>{displayTrialCode(trial)} · {trial.plots} parcelas · {quality ?? trial.status}</small></span></button><button className="map-trial-open" onClick={() => onTrial(trial)} aria-label={'Abrir ensaio ' + trial.name}>Abrir</button>{!locked && <button className="danger-link" aria-label={'Excluir ensaio ' + trial.name} onClick={() => { if (window.confirm('Excluir o ensaio e seus registros específicos?')) { onDeleteTrial(trial.id); } }}>×</button>}</article>; })}{filteredTrials.length > 120 && <small className="map-trial-limit">Mostrando 120 ensaios. Use a busca para refinar.</small>}{pendingTrials.map((allocation) => <article key={allocation.id} className={focusedTrialId === allocation.id ? 'active' : ''}>
              <button className="map-trial-select" onClick={() => {
                setFocusedTrialId(allocation.id);
                setSelectedPlot(previewSnapshot?.plots?.find((plot) => (plot.allocationId ?? plot.trialId) === allocation.id) ?? null);
              }}><i style={{ background: allocation.color }} /><span><b>{allocation.name}</b><small>{allocation.plotCount} parcelas · Sem planejamento</small></span></button>
            </article>)}{!filteredTrials.length && !pendingTrials.length && <p className="empty-copy">Nenhum ensaio encontrado nesta pasta.</p>}</div></aside></section> : <section className="plot-control-sheet"><div className="plot-control-sheet-head"><div><h3>Planilha de controle</h3><small>Dados mais recentes vinculados por PlotID · {filteredControlRows.length.toLocaleString('pt-BR')} linhas correspondem à busca</small></div><input value={plotSearch} onChange={(event) => { setPlotSearch(event.target.value); setPage(0); }} placeholder="Buscar PlotID, genótipo ou valor" aria-label="Buscar na planilha de controle" /></div><div className="plot-control-table-wrap"><table><thead><tr><th>PlotID</th><th>Ensaio</th><th>Genótipo</th><th>Dados vinculados</th><th>Última anotação</th><th></th></tr></thead><tbody>{filteredControlRows.slice(page * 100, page * 100 + 100).map(({ plot, upload, latestEvent }) => <tr key={plotCellKey(plot)} className={selectedPlotKey === plotCellKey(plot) ? 'active' : ''}><td><button className="plot-id-link" onClick={() => setSelectedPlot(plot)}>{plot.plotId}</button><small>L{plot.row} · C{plot.col}</small></td><td>{previewSnapshot?.allocations?.find((allocation) => allocation.id === (plot.allocationId ?? plot.trialId))?.name ?? plot.trialId}</td><td>{plot.genotype || upload?.data?.Genotype || upload?.data?.Genótipo || '—'}</td><td>{upload?.data ? Object.entries(upload.data).filter(([name]) => !['plotid','plot id','trat'].includes(name.toLowerCase())).slice(0,3).map(([name,value]) => <span className="plot-table-chip" key={name}><b>{name}:</b> {value}</span>) : <small>Sem planilha vinculada</small>}</td><td>{latestEvent ? <><b>{latestEvent.kind}</b><small>{new Date(latestEvent.recordedAt).toLocaleDateString('pt-BR')} · {latestEvent.note}</small></> : <small>Sem anotação</small>}</td><td><button className="map-trial-open" onClick={() => setSelectedPlot(plot)}>Abrir</button></td></tr>)}</tbody></table></div>{filteredControlRows.length > 100 && <div className="local-panel-actions local-pagination"><button type="button" className="secondary-button" disabled={page === 0} onClick={() => setPage((index) => index - 1)}>Anterior</button><span>Página {page + 1} de {Math.ceil(filteredControlRows.length / 100)} · {linkedPlotCount.toLocaleString('pt-BR')} parcelas com dados vinculados</span><button type="button" className="secondary-button" disabled={(page + 1) * 100 >= filteredControlRows.length} onClick={() => setPage((index) => index + 1)}>Próxima</button></div>}{!filteredControlRows.length && <p className="empty-copy">Nenhuma parcela corresponde à busca.</p>}</section>}
          {previewSnapshot && selectedPlot && controlView !== 'records' && <section className="plot-control-detail"><header className="plot-control-identity"><span><small>PARCELA SELECIONADA</small><b>{selectedPlot.plotId}</b></span><span><small>ENSAIO</small><b>{selectedPlotTrial?.name ?? selectedPlotAllocation?.name ?? 'Sem ensaio'}</b></span><span><small>GENÓTIPO</small><b>{selectedPlot.genotype || '—'}</b></span><span><small>GENEALOGIA</small><b>{selectedPlot.genealogy || '—'}</b></span><span><small>POSIÇÃO</small><b>Linha {selectedPlot.row} · Coluna {selectedPlot.col}</b></span></header><div className="plot-control-columns"><section className="plot-control-card"><h3>Dados vinculados pelo PlotID</h3>
          {controlView === 'table' && !locked && <form key={selectedPlotKey} onSubmit={editPlotData} className="local-plot-edit"><label>Genótipo<input name="genotype" defaultValue={selectedPlot.genotype} /></label><label>Pedigree<input name="genealogy" defaultValue={selectedPlot.genealogy} /></label><label>Observações<textarea name="observation" rows={2} defaultValue={selectedPlotFields.find(([field]) => /^observa(ção|ções)$/i.test(field))?.[1] ?? ''} /></label><button className="primary-button" disabled={savingPlotControl || controlImporting}>Salvar dados da parcela</button></form>}{latestPlotUpload?.data ? <><small>{latestPlotUpload.fileName || 'Edição na plataforma'} · {new Date(latestPlotUpload.recordedAt).toLocaleString('pt-BR')}</small><dl className="plot-data-table">{selectedPlotFields.map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}</dl></> : <p className="empty-copy">Nenhuma informação de planilha foi vinculada a esta parcela.</p>}</section><section className="plot-control-card"><h3>Registrar ocorrência ou anotação</h3><label>Tipo<select disabled={locked || savingPlotControl} value={controlNoteKind} onChange={(event) => setControlNoteKind(event.target.value as IssueKind)}><option value="Observação">Observação</option><option value="Alerta">Alerta</option><option value="Troca de genótipo">Troca de material</option><option value="Falha de semeadura">Falha de semeadura</option><option value="Linha entupida">Linha entupida</option><option value="Fitotoxidez">Fitotoxidez</option><option value="Parcela perdida">Parcela perdida</option><option value="Passada de pulverizador">Passada de pulverizador</option><option value="Outro">Outro</option></select></label>{controlNoteKind === 'Troca de genótipo' && <label>Material substituto<input disabled={locked || savingPlotControl} value={replacementGenotype} onChange={(event) => setReplacementGenotype(event.target.value)} placeholder="Novo material ou genótipo" /></label>}<label>Anotação<textarea disabled={locked || savingPlotControl} value={controlNote} onChange={(event) => setControlNote(event.target.value)} placeholder="Registre o que aconteceu nesta parcela" /></label><button className="primary-button" disabled={locked || savingPlotControl || !controlNote.trim()} onClick={() => void savePlotAnnotation()}>{savingPlotControl ? 'Salvando…' : 'Adicionar ao histórico'}</button></section></div><section className="plot-control-history"><h3>Histórico da parcela ({selectedPlotHistory.length})</h3>{combinedHistory.length ? <div>{[...combinedHistory].reverse().slice(0,40).map((entry) => <article key={entry.id}><div><b>{entry.kind}</b><time>{new Date(entry.recordedAt).toLocaleString('pt-BR')}</time></div><p>{entry.note}</p>{entry.replacementGenotype && <small>Material substituto: {entry.replacementGenotype}</small>}{entry.fileName && <small>Planilha: {entry.fileName}</small>}{entry.data && <details><summary>Ver dados deste upload ({Object.keys(entry.data).length} campos)</summary><dl className="plot-data-table">{Object.entries(entry.data).map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}</dl></details>}</article>)}</div> : <p className="empty-copy">Uploads e anotações feitos para esta parcela aparecerão aqui.</p>}</section></section>}
        </>}
      </>}</div>
    </div>
    {editorOpen && selectedLocation && <div className="map-workspace-editor"><FieldLayoutMap harvestId={harvestId} location={selectedLocation} trials={trials.filter((trial) => trial.locationId === selectedLocation.id)} initialMapId={createNewMap ? undefined : mapId} createNewMap={createNewMap} effectiveSowingDates={effectiveSowingDates} onClose={() => { setEditorOpen(false); setCreateNewMap(false); }} onFinalize={(payload) => { onFinalize(payload); setSelectedMapId(payload.mapId); setFolderVersion((value) => value + 1); }} /></div>}
  </section>;
}
