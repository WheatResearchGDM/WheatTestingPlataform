import type { HarvestSnapshot } from '../domain/types';
import { unifiedRowType } from './managementSheet';

export function harvestSeed(source: HarvestSnapshot, locationIds: string[], harvestName: string, clonePlanning: boolean, updatedAt: string): HarvestSnapshot {
  const selected = new Set(locationIds);
  const sites = source.locations.filter((location) => selected.has(location.id));
  const trials = clonePlanning ? source.trials.filter((trial) => selected.has(trial.locationId)).map((trial) => ({
    ...trial, cycle: harvestName, rawStatus: 'Planejado', status: 'Planejado', progress: 0, mapId: undefined,
    issueCount: undefined, affectedPlots: undefined, lostPlots: undefined, layoutPenalty: undefined,
  })) : [];
  const ids = new Set(trials.map((trial) => trial.id));
  const schedule = clonePlanning ? source.schedule.filter((plan) => ids.has(plan.trialId) && plan.activityTemplateId !== 'op-fill-sowing')
    .map((plan) => ({ ...plan, start: plan.originalStart || plan.start, end: plan.originalEnd || plan.end, status: 'Não iniciado', version: 1 })) : [];
  const visits = new Set(schedule.map((plan) => plan.id));
  const rows = source.source.flatMap((row) => {
    const kind = unifiedRowType(row);
    if (!selected.has(String(row.local_codigo)) || kind === 'record' ||
      (kind === 'trial' && !ids.has(String(row.ensaio_codigo))) || (kind === 'plan' && !visits.has(String(row.visita_codigo)))) return [];
    return [{ ...row, safra: harvestName, mapa_id: '', mapa_nome: '', arquivo_croqui: '', data_realizada: '', data_semeadura: '',
      checklist_concluido: '', observacoes: '', fotos: '', nota_qualidade: '', classificacao: '', status_planejamento: 'Não iniciado' }];
  });
  return { locations: sites.map((location) => {
    const local = trials.filter((trial) => trial.locationId === location.id);
    return { ...location, trials: local.length, plots: local.reduce((sum, trial) => sum + trial.plots, 0),
      status: 'ok', qualityScore: undefined, qualityTone: undefined, weather: undefined,
      plantedPercent: undefined, phenologicalStage: undefined, alertCount: undefined, trialGroups: undefined };
  }), trials, schedule, activities: [], source: rows, updatedAt };
}
