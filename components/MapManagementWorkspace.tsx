'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Activity, PlannedActivity, Trial } from '../domain/types';
import type { LayoutFinalization, LayoutPlot, LayoutSnapshot } from '../domain/layout';
import type { NetworkLocation } from './NetworkMap';
import { mapCatalogIndex, readMapCatalog } from '../lib/mapStorage';
import { parseLayout, stringifyLayout } from '../lib/layoutStorage';
import { getMapFolderId, getMapFolderName } from '../lib/mapFolders';
import { defaultTrialMapColor } from '../lib/trialMapColors';
import { locateMapCell, type MapCanvasGeometry } from '../lib/mapCanvasGeometry';
import { classifyTrialMapGroups, mapTrialGroups } from '../lib/trialMapGroups';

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
  const focusedAllocationId = previewSnapshot?.allocations?.find((allocation) => allocation.name === focusedTrial?.name)?.id ?? '';
  const selectedPlotAllocationId = selectedPlot ? (selectedPlot.allocationId ?? selectedPlot.trialId) : '';
  const selectedPlotAllocation = previewSnapshot?.allocations?.find((allocation) => allocation.id === selectedPlotAllocationId);
  const selectedPlotTrial = mapTrials.find((trial) => trial.name === selectedPlotAllocation?.name) ?? null;
  const activitiesForMap = useMemo(() => activities.filter((activity) => mapTrialIds.has(activity.trial)), [activities, mapTrialIds]);
  const plansForMap = useMemo(() => schedule.filter((activity) => mapTrialIds.has(activity.trialId)), [schedule, mapTrialIds]);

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
    if (!selectedLocation || locked) return;
    setCreateNewMap(create); setEditorOpen(true);
  }
  function chooseTrial(trial: Trial) {
    setFocusedTrialId(trial.id);
    const allocation = previewSnapshot?.allocations?.find((item) => item.name === trial.name);
    const first = previewSnapshot?.plots?.find((plot) => (plot.allocationId ?? plot.trialId) === allocation?.id);
    if (first) setSelectedPlot(first);
  }

  return <section className="map-management-workspace">
    <header className="map-management-heading"><div><span className="eyebrow">NAVEGAÇÃO LEVE · SAFRA</span><h1>Locais, mapas e ensaios</h1><p>Explore as pastas sem carregar o mapa pesado. Os polígonos são desenhados em canvas; o editor completo abre somente quando você escolhe editar.</p></div><div className="map-management-actions"><button className="secondary-button" onClick={onManageCatalog}>Gerenciamento completo</button><button className="primary-button" disabled={locked || !selectedLocation} onClick={() => openEditor(true)}>＋ Novo croqui</button></div></header>
    <div className="map-management-layout">
      <aside className="map-location-browser"><label>Buscar local<input value={locationSearch} onChange={(event) => setLocationSearch(event.target.value)} placeholder="Nome, código ou município" /></label><div className="map-location-list">{filteredLocations.map((location) => { const count = trialCountsByLocation.get(location.id) ?? 0; return <button key={location.id} className={location.id === selectedLocation?.id ? 'active' : ''} onClick={() => { setSelectedLocationId(location.id); setTrialSearch(''); setGroupFilter('Todos'); }}><b>{location.name}</b><small>{location.id} · {location.city}</small><span>{count} ensaios</span></button>; })}{!filteredLocations.length && <p>Nenhum local corresponde à busca.</p>}</div><button className="text-action map-new-location" onClick={onManageCatalog}>＋ Cadastrar ou editar local</button></aside>
      <div className="map-management-main">{!selectedLocation ? <section className="card no-results"><h2>Nenhum local disponível</h2><p>Cadastre um local no Gerenciamento completo.</p></section> : <>
        <section className="map-folder-toolbar"><div><span className="eyebrow">{selectedLocation.id} · {selectedLocation.city}</span><h2>{selectedLocation.name}</h2></div><label>Croqui<select value={selectedMapId} disabled={loadingFolders || !folders.length} onChange={(event) => { setSelectedMapId(event.target.value); setPreviewSnapshot(null); setSelectedPlot(null); setFocusedTrialId(''); }}>{folders.map((folder) => <option key={getMapFolderId(folder)} value={getMapFolderId(folder)}>{getMapFolderName(folder)}</option>)}</select></label></section>
        {folderError && <p className="map-folder-error" role="alert">{folderError}</p>}
        {loadingFolders ? <div className="light-map-empty">Carregando croquis salvos neste navegador…</div> : !selectedSnapshot ? <div className="light-map-empty"><b>Este local ainda não tem uma pasta de croqui.</b><span>Crie uma pasta para começar a carregar e editar mapas.</span><button className="primary-button" disabled={locked} onClick={() => openEditor(true)}>＋ Criar croqui</button></div> : <>
          <div className="map-workspace-summary"><span><b>{previewSnapshot?.plots?.length?.toLocaleString('pt-BR') ?? '—'}</b> parcelas</span><span><b>{mapTrials.length}</b> ensaios</span><span><b>{plansForMap.length}</b> atividades planejadas</span><span><b>{activitiesForMap.length}</b> registros</span><button className="secondary-button" disabled={loadingPreview} onClick={() => void loadSelectedPreview()}>{loadingPreview ? 'Carregando prévia…' : previewSnapshot ? 'Atualizar prévia' : 'Carregar prévia leve'}</button><button className="secondary-button" disabled={locked} onClick={() => openEditor(false)}>Editar croqui</button></div>
          <section className="map-workspace-grid"><div className="light-map-panel"><div className="light-map-panel-head"><div><b>{getMapFolderName(selectedSnapshot)}</b><small>{selectedSnapshot.fileName || 'Croqui por lista'} · {selectedSnapshot.savedAt ? new Date(selectedSnapshot.savedAt).toLocaleDateString('pt-BR') : 'sem alterações salvas'}</small></div><small>Visualização simplificada</small></div><PlotCanvas snapshot={previewSnapshot} focusedAllocationId={focusedAllocationId} selectedPlotId={selectedPlot ? selectedPlot.row + ':' + selectedPlot.col : ''} onSelectPlot={setSelectedPlot} /></div>
            <aside className="map-trial-browser"><div className="map-trial-heading"><div><h3>Ensaios nesta pasta</h3><small>Escolha um ensaio para destacar suas parcelas.</small></div><button className="text-action" disabled={locked} onClick={() => openEditor(false)}>Editar</button></div><div className="map-trial-filters"><input value={trialSearch} onChange={(event) => setTrialSearch(event.target.value)} placeholder="Buscar ensaio" aria-label="Buscar ensaio" /><select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)} aria-label="Filtrar ensaios por tipo"><option>Todos</option>{mapTrialGroups.map((group) => <option key={group}>{group}</option>)}</select></div><div className="map-trial-list">{filteredTrials.slice(0, 120).map((trial, index) => { const allocation = previewSnapshot?.allocations?.find((item) => item.name === trial.name); const color = allocation?.color ?? defaultTrialMapColor({ name: trial.name, type: trial.type }) ?? fallbackPalette[index % fallbackPalette.length]; const isFocused = focusedTrialId === trial.id; const quality = activities.find((item) => item.trial === trial.id && item.qualityClass)?.qualityClass; return <article className={isFocused ? 'active' : ''} key={trial.id}><button className="map-trial-select" onClick={() => chooseTrial(trial)}><i style={{ background: color }} /><span><b>{trial.name}</b><small>{trial.id} · {trial.plots} parcelas · {quality ?? trial.status}</small></span></button><button className="map-trial-open" onClick={() => onTrial(trial)} aria-label={'Abrir ensaio ' + trial.name}>Abrir</button></article>; })}{filteredTrials.length > 120 && <small className="map-trial-limit">Mostrando 120 ensaios. Use a busca para refinar.</small>}{!filteredTrials.length && <p className="empty-copy">Nenhum ensaio encontrado nesta pasta.</p>}</div></aside></section>
          {previewSnapshot && selectedPlot && <section className="selected-map-plot"><span><small>PARCELA SELECIONADA</small><b>{selectedPlot.plotId}</b></span><span><small>ENSAIO</small><b>{selectedPlotTrial?.name ?? selectedPlotAllocation?.name ?? 'Sem ensaio'}</b></span><span><small>GENÓTIPO</small><b>{selectedPlot.genotype || '—'}</b></span><span><small>GENEALOGIA</small><b>{selectedPlot.genealogy || '—'}</b></span><span><small>POSIÇÃO</small><b>Linha {selectedPlot.row} · Coluna {selectedPlot.col}</b></span></section>}
        </>}
      </>}</div>
    </div>
    {editorOpen && selectedLocation && <div className="map-workspace-editor"><FieldLayoutMap harvestId={harvestId} location={selectedLocation} trials={trials.filter((trial) => trial.locationId === selectedLocation.id)} initialMapId={createNewMap ? undefined : mapId} createNewMap={createNewMap} onClose={() => { setEditorOpen(false); setCreateNewMap(false); void refreshFolders(); }} onFinalize={(payload) => { onFinalize(payload); setSelectedMapId(payload.mapId); window.setTimeout(() => void refreshFolders(), 0); }} /></div>}
  </section>;
}
