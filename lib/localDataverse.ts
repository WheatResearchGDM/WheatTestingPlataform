import type { Activity, NetworkLocation, PlannedActivity, Trial } from '../domain/types';
import type { LayoutSnapshot } from '../domain/layout';
import { readMapCatalog } from './mapStorage';
import { getMapFolderId, getMapFolderName } from './mapFolders';
import { parseLayout } from './layoutStorage';
import { plotCellKey } from './plotIdentity';

export const masterSheets = {
  plots: '01_Croqui_Parcelas',
  trials: '02_Ensaios_Meta',
  schedule: '03_Planejamento_Manejos_Visitas',
  reports: '04_Reportes_Qualidade',
  comments: '05_Comentarios_Equipe',
} as const;

export type LocalDataverse = {
  harvestId: string;
  location: NetworkLocation;
  maps: LayoutSnapshot[];
  trials: Trial[];
  schedule: PlannedActivity[];
  activities: Activity[];
};

export function operationalDate(value: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = match ? match[3] + '-' + match[2].padStart(2,'0') + '-' + match[1].padStart(2,'0') : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const date = new Date(iso + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === iso ? iso : '';
}

export function routeLinks(lat: number, lng: number) {
  const destination = lat + ',' + lng;
  return { maps: 'https://www.google.com/maps/dir/?api=1&destination=' + destination, waze: 'https://www.waze.com/ul?ll=' + destination + '&navigate=yes' };
}

export async function downloadLocalDataverse(scope: Omit<LocalDataverse, 'maps'>) {
  const { harvestId, location, trials, schedule, activities } = scope;
  const indexed = await readMapCatalog<LayoutSnapshot[]>(harvestId, location.id).catch(() => null);
  const legacy = parseLayout<LayoutSnapshot[]>(localStorage.getItem('field-wheat-layout-catalog-' + harvestId + '-' + location.id) ?? '[]');
  const maps = new Map<string, LayoutSnapshot>();
  for (const map of [...legacy, ...(indexed ?? [])]) {
    const key = getMapFolderId(map);
    if (!maps.get(key)?.plots?.length || map.plots?.length) maps.set(key, map);
  }
  if ([...maps.values()].some((map) => !Array.isArray(map.plots))) throw new Error('O catálogo local tem croquis sem parcelas disponíveis. Abra e salve os croquis antes de exportar.');
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  const add = (name: string, columns: string[]) => {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(columns);
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.columns.forEach((column) => { column.width = 18; });
    return sheet;
  };
  const meta = add('00_Local_Contrato', ['Versão', 'SafraID', 'LocalID', 'Local', 'Município', 'Latitude', 'Longitude']);
  meta.addRow([1, harvestId, location.id, location.name, location.city, location.lat, location.lng]);
  const parcels = add(masterSheets.plots, ['MapaID','Ensaio','EnsaioID','AlocacaoID','PlotID','ChaveParcela','ROW','COL','Genótipo','Tratamento','Pedigree','Bloco','Comprimento','Largura','GeoJSON']);
  const trialTable = add(masterSheets.trials, ['EnsaioID','MapaID','Mapa','Ensaio','Categoria','Parcelas','Semeadura','Colheita','Responsável','Status']);
  const plans = add(masterSheets.schedule, ['TarefaID','MapaID','EnsaioID','Ensaio','Escopo','Atividade','Estádio','Fluxo','Início','Fim','Status','Concluído em','Responsável','Observações','Latitude','Longitude']);
  const reports = add(masterSheets.reports, ['RegistroID','EnsaioID','TarefaID','Data','Tipo','Responsável','Equipe','Qualidade','CV%','Estande','Descartadas','Categoria','Gravidade','PlotIDs','ChavesParcelas','Relato','Latitude','Longitude','DetalhesJSON']);
  const comments = add(masterSheets.comments, ['RegistroID','EnsaioID','Data','Tipo','Equipe','Responsável','Comentário']);
  const plotHistory = add('06_Historico_Parcelas', ['MapaID','ChaveParcela','PlotID','EventoID','Origem','Tipo','Data','Relato','Genótipo substituto','Arquivo','DadosJSON','Removida']);
  const trialsById = new Map(trials.map((trial) => [trial.id, trial]));
  for (const [mapId, snapshot] of maps) {
    const allocations = new Map(snapshot.allocations?.map((allocation) => [allocation.id, allocation]));
    const byName = new Map(trials.filter((trial) => trial.mapId === mapId).map((trial) => [trial.name, trial.id]));
    const plotIds = new Map((snapshot.plots ?? []).map((plot) => [plotCellKey(plot), plot.plotId]));
    for (const [key, events] of Object.entries(snapshot.plotHistory ?? {})) {
      for (const event of events) plotHistory.addRow([mapId, key, plotIds.get(key), event.id, event.source, event.kind, event.recordedAt, event.note, event.replacementGenotype, event.fileName, event.data && JSON.stringify(event.data)]);
    }
    for (const [key, issue] of Object.entries(snapshot.plotIssues ?? {})) {
      plotHistory.addRow([mapId, key, plotIds.get(key) ?? (key.startsWith('cell:') ? undefined : key), '', 'Ocorrência do croqui', issue.kind, issue.updatedAt, issue.note, issue.replacementGenotype, '', '', issue.cleared]);
    }
    for (const plot of snapshot.plots ?? []) {
      const id = plot.allocationId ?? plot.trialId;
      const name = allocations.get(id)?.name ?? id;
      parcels.addRow([mapId, name, byName.get(name), id, plot.plotId, plotCellKey(plot), plot.row, plot.col, plot.genotype, plot.treatment, plot.genealogy, plot.block, snapshot.settings?.plotLength, snapshot.settings?.plotWidth, plot.geometry && JSON.stringify(plot.geometry)]);
    }
  }
  for (const trial of trials) trialTable.addRow([trial.id, trial.mapId, trial.mapId && maps.has(trial.mapId) ? getMapFolderName(maps.get(trial.mapId)!) : '', trial.name, trial.areaCategory ?? trial.type, trial.plots, trial.sowing, trial.harvest, trial.owner, trial.status]);
  for (const plan of schedule) {
    const trial = trialsById.get(plan.trialId);
    plans.addRow([plan.id, plan.scope === 'location' ? '' : trial?.mapId, trial?.id, plan.scope === 'location' ? '' : trial?.name, plan.scope ?? 'trial', plan.activity, plan.category, plan.stream, plan.start, plan.end, plan.status, plan.completedOn, plan.owner, plan.notes, plan.destination?.lat ?? location.lat, plan.destination?.lng ?? location.lng]);
  }
  for (const log of activities) {
    const update = log.teamUpdate;
    if (update) comments.addRow([log.id, log.trial, operationalDate(log.date), update.kind, update.team, log.owner, log.notes]);
    if (!update || update.kind === 'Qualidade' || update.kind === 'Ocorrência') reports.addRow([log.id, log.trial, log.plannedId, operationalDate(log.date), log.type, log.owner, update?.team, log.qualityScore, update?.cv, update?.stand, update?.discarded, log.alertCategory, update?.severity, log.plotIds?.join(', '), log.plotKeys?.join(', '), log.notes, log.capturedLocation?.lat, log.capturedLocation?.lng, JSON.stringify({ ...log.details, photos: log.photoIds })]);
  }
  const bytes = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Mapa_' + location.id.replace(/[^\w-]/g, '_') + '.xlsx';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
