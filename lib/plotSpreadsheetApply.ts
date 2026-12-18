import type { LayoutSnapshot, PlotHistoryEntry, TrialAllocation } from '../domain/layout';
import { retainedAllocations } from './layoutRevision';
import { isUtilityId } from './layoutValidation';
import { plotCellKey } from './plotIdentity';
import { normalizePlotId, normalizeSpreadsheetHeader } from './plotDataLink';
import { categoryAllocationId } from './prepareLayout';
import { defaultTrialMapColor } from './trialMapColors';
import type { PlotSpreadsheetResult } from './plotSpreadsheetClient';

export function spreadsheetTargets(snapshot: Pick<LayoutSnapshot, 'plots' | 'settings' | 'allocations'>, defaultTrial = '') {
  const names = new Map(snapshot.allocations?.map((allocation) => [allocation.id, [allocation.name, allocation.code]]));
  return (snapshot.plots ?? []).filter((plot) => !isUtilityId(plot.plotId)).map((plot) => {
    const id = plot.allocationId ?? plot.trialId;
    return { key: plotCellKey(plot), plotId: plot.plotId, row: plot.row, col: plot.col, colSpan: plot.colSpan,
      trialAliases: [id, snapshot.settings?.trialLabels?.[id] ?? '', ...(names.get(id) ?? []), id === 'UNASSIGNED' ? defaultTrial : ''].filter(Boolean) };
  });
}

const importedTrialColors = ['#2563eb', '#ea580c', '#15803d', '#9333ea', '#b91c1c', '#0e7490', '#a16207', '#be185d'];

export function applySpreadsheetData(snapshot: Pick<LayoutSnapshot, 'plots' | 'allocations' | 'plotHistory'>, result: PlotSpreadsheetResult) {
  const plots = snapshot.plots ?? [];
  const allocations = snapshot.allocations ?? [];
  const history = { ...snapshot.plotHistory };
  const byName = new Map<string, TrialAllocation>();
  const ids = new Set(allocations.map((item) => item.id));
  const colors = new Set(allocations.map((item) => item.color));
  const category = allocations.find((item) => item.id === categoryAllocationId);
  const named = allocations.filter((item) => item.id !== categoryAllocationId);
  for (const item of named) byName.set(normalizePlotId(item.name), item);
  for (const item of named) if (!byName.has(normalizePlotId(item.code))) byName.set(normalizePlotId(item.code), item);
  const newAllocations: TrialAllocation[] = [];
  const recordedAt = new Date().toISOString();
  const batchId = crypto.randomUUID();
  let linked = 0;
  let groupingChanged = false;
  const updatedPlots = plots.map((plot, index) => {
    const key = plotCellKey(plot);
    const data = result.records[key];
    if (!data || !Object.keys(data).length) return plot;
    linked += 1;
    history[key] = [...(history[key] ?? []), { id: batchId + '-' + index, kind: 'Upload de dados', note: 'Informações vinculadas pelo PlotID.',
      recordedAt, source: 'upload', fileName: result.fileName, data }];
    const entries = new Map(Object.entries(data).map(([name, value]) => [normalizeSpreadsheetHeader(name), value]));
    const next = { ...plot, genotype: entries.get('genotipo') || entries.get('genotype') || plot.genotype,
      genealogy: entries.get('genealogia') || entries.get('pedigree') || plot.genealogy };
    const name = result.trialsByCell[key];
    if (!name) return next;
    const trialKey = normalizePlotId(name);
    const currentId = plot.allocationId ?? plot.trialId;
    let allocation = currentId === categoryAllocationId && category && normalizePlotId(category.name) === trialKey ? category : byName.get(trialKey);
    if (!allocation) {
      const baseId = 'PLANILHA-' + encodeURIComponent(trialKey);
      let id = baseId, suffix = 2;
      while (ids.has(id)) id = baseId + '-' + suffix++;
      ids.add(id);
      const candidate = defaultTrialMapColor({ name });
      const color = candidate && !colors.has(candidate) ? candidate : importedTrialColors.find((item) => !colors.has(item))
        ?? importedTrialColors[newAllocations.length % importedTrialColors.length];
      colors.add(color);
      allocation = { id, name, code: name, plotCount: 1, startPlotId: plot.plotId, endPlotId: '', color };
      byName.set(trialKey, allocation);
      newAllocations.push(allocation);
    }
    if (allocation.id !== (plot.allocationId ?? plot.trialId)) groupingChanged = true;
    return { ...next, trialId: allocation.id, allocationId: allocation.id, sourceTrialId: plot.sourceTrialId ?? plot.trialId };
  });
  if (!linked) throw new Error(result.ambiguousRows ? 'Há PlotIDs repetidos no mapa. Informe o Ensaio ou as colunas ROW e COL para distinguir as parcelas.' : 'Nenhum PlotID da planilha corresponde a uma parcela deste croqui.');
  const nextAllocations = groupingChanged ? retainedAllocations([...allocations, ...newAllocations], updatedPlots) : allocations;
  const messages = [linked.toLocaleString('pt-BR') + ' de ' + plots.length.toLocaleString('pt-BR') + ' parcelas vinculadas',
    groupingChanged ? nextAllocations.length + ' ensaios identificados' : '',
    result.sheetName ? 'aba “' + result.sheetName + '”' : result.fileName, result.unmatchedRows ? result.unmatchedRows + ' sem correspondência' : '',
    result.ambiguousRows ? result.ambiguousRows + ' ambíguas. Complete Ensaio ou ROW e COL' : '',
    result.duplicateRows ? result.duplicateRows + ' linhas repetidas consolidadas' : ''];
  return { plots: updatedPlots, allocations: nextAllocations, plotHistory: history, groupingChanged, message: messages.filter(Boolean).join(' · ') };
}

export function plotSpreadsheetInfo(history: PlotHistoryEntry[] = []) {
  const fields = new Map<string, [string, string]>();
  let latestUpload: PlotHistoryEntry | undefined;
  for (const entry of history) {
    if (entry.source !== 'upload' || !entry.data) continue;
    for (const [name, value] of Object.entries(entry.data)) fields.set(normalizeSpreadsheetHeader(name), [name, value]);
    latestUpload = entry;
  }
  return { fields: [...fields.values()], latestUpload };
}
