import type { LayoutPlot, LayoutSnapshot } from '../domain/layout';
import { isUtilityId } from './layoutValidation';
import { plotCellKey } from './plotIdentity';
import { normalizeSpreadsheetHeader } from './plotDataLink';
import type { PlotSpreadsheetResult } from './plotSpreadsheetClient';

export function spreadsheetTargets(snapshot: Pick<LayoutSnapshot, 'plots' | 'settings' | 'allocations'>, defaultTrial = '') {
  const names = new Map(snapshot.allocations?.map((allocation) => [allocation.id, [allocation.name, allocation.code]]));
  return (snapshot.plots ?? []).filter((plot) => !isUtilityId(plot.plotId)).map((plot) => {
    const id = plot.allocationId ?? plot.trialId;
    return { key: plotCellKey(plot), plotId: plot.plotId, row: plot.row, col: plot.col,
      trialAliases: [id, snapshot.settings?.trialLabels?.[id] ?? '', ...(names.get(id) ?? []), id === 'UNASSIGNED' ? defaultTrial : ''].filter(Boolean) };
  });
}

export function applySpreadsheetData(plots: LayoutPlot[], previous: LayoutSnapshot['plotHistory'], result: PlotSpreadsheetResult) {
  const history = { ...previous };
  const recordedAt = new Date().toISOString();
  const batchId = crypto.randomUUID();
  let linked = 0;
  const updatedPlots = plots.map((plot, index) => {
    const key = plotCellKey(plot);
    const data = result.records[key];
    if (!data || !Object.keys(data).length) return plot;
    linked += 1;
    history[key] = [...(history[key] ?? []), { id: batchId + '-' + index, kind: 'Upload de dados', note: 'Informações vinculadas pelo PlotID.',
      recordedAt, source: 'upload', fileName: result.fileName, data }];
    const entries = new Map(Object.entries(data).map(([name, value]) => [normalizeSpreadsheetHeader(name), value]));
    return { ...plot, genotype: entries.get('genotipo') || entries.get('genotype') || plot.genotype,
      genealogy: entries.get('genealogia') || entries.get('pedigree') || plot.genealogy };
  });
  if (!linked) throw new Error(result.ambiguousRows ? 'Há PlotIDs repetidos no mapa. Informe o Ensaio ou as colunas ROW e COL para distinguir as parcelas.' : 'Nenhum PlotID da planilha corresponde a uma parcela deste croqui.');
  const messages = [linked.toLocaleString('pt-BR') + ' de ' + plots.length.toLocaleString('pt-BR') + ' parcelas vinculadas',
    'aba “' + result.sheetName + '”', result.unmatchedRows ? result.unmatchedRows + ' sem correspondência' : '',
    result.ambiguousRows ? result.ambiguousRows + ' ambíguas. Complete Ensaio ou ROW e COL' : '',
    result.duplicateRows ? result.duplicateRows + ' linhas repetidas consolidadas' : ''];
  return { plots: updatedPlots, plotHistory: history, message: messages.filter(Boolean).join(' · ') };
}
