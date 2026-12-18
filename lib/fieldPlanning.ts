import { plotIssueFor } from './plotIdentity';
import type { LayoutFinalization } from '../domain/layout';
import type { ActivityTemplate, HarvestSnapshot, MacroGroup, PlannedActivity, Trial } from '../domain/types';
import { addDays } from './dates';
import { expectedMaturityDate, profileForRha, type PhenologyProfile } from './phenology';
import { normalizeRha } from './rha';
import { actualSowingDate } from './fieldStatus';
import { activityTemplateOffset, templateApplies } from './activityTemplates';
import { trialIssuesFor } from './mapOccurrences';
import { withTrialCodes } from './trialCode';

export function buildFieldPlanning(payload: LayoutFinalization, current: HarvestSnapshot, templates: ActivityTemplate[], context: { program: 'U' | 'K' | 'X'; rha?: string; harvestName: string; profiles?: PhenologyProfile[] }): HarvestSnapshot {
  if (!payload.allocations.length) throw new Error('Defina pelo menos um ensaio antes de salvar.');
  const existingLocation = current.locations.find((location) => location.id === payload.location.id);
  if (existingLocation?.program && existingLocation.program !== context.program) throw new Error('Esse código de local já pertence a outro programa. Use um código diferente.');
  const rha = normalizeRha(existingLocation?.rha) ?? normalizeRha(existingLocation?.region) ??
    normalizeRha(payload.location.rha) ?? normalizeRha(payload.location.region) ?? normalizeRha(context.rha);
  if (!rha) throw new Error('Defina o RHA do local para gerar o ciclo fenológico.');
  const phenology = profileForRha(context.profiles ?? [], rha);
  const city = existingLocation?.city || payload.location.city;
  const previousTrials = current.trials.filter((trial) => trial.locationId === payload.location.id && trial.mapId === payload.mapId);
  const area = payload.areaType.toLowerCase();
  const group: MacroGroup = area.includes('cole') ? 'Coleção' : area.includes('founder') ? 'Founder' : /^pd/.test(area) ? 'PD' : area.includes('multi') ? 'Multiqualidades' : area.includes('outro') ? 'Outro' : 'Ensaios';
  const parcelsByAllocation = new Map<string, typeof payload.plots>();
  for (const plot of payload.plots) {
    const id = plot.allocationId ?? plot.trialId;
    if (!parcelsByAllocation.has(id)) parcelsByAllocation.set(id, []);
    parcelsByAllocation.get(id)!.push(plot);
  }
  const trialIssues = trialIssuesFor(payload.trialHistory);
  const impactKinds = new Set(['Linha entupida', 'Falha de semeadura', 'Passada de pulverizador', 'Fitotoxidez', 'Parcela perdida']);
  const allocatedId = (id: string) => id + '-' + payload.location.id + '-' + payload.mapId;
  const reservedIds = new Set(payload.allocations.map((allocation) => allocatedId(allocation.id)));
  const claimedIds = new Set<string>();
  const newTrials: Trial[] = payload.allocations.map((allocation) => {
    const id = allocatedId(allocation.id);
    const previous = previousTrials.find((trial) => trial.id === id) ??
      previousTrials.find((trial) => trial.name === allocation.name && !reservedIds.has(trial.id) && !claimedIds.has(trial.id));
    if (previous) claimedIds.add(previous.id);
    const parcels = parcelsByAllocation.get(allocation.id) ?? [];
    const activeIssue = (plot: typeof parcels[number]) => plotIssueFor(payload.plotIssues, plot, trialIssues.get(allocation.id));
    const affectedPlots = parcels.filter((plot) => impactKinds.has(activeIssue(plot)?.kind ?? '')).map((plot) => plot.plotId);
    const lostPlots = parcels.filter((plot) => activeIssue(plot)?.kind === 'Parcela perdida').map((plot) => plot.plotId);
    const planted = actualSowingDate({ id: previous?.id ?? id, locationId: payload.location.id, mapId: payload.mapId,
      type: group, areaCategory: payload.areaType } as Trial, current.activities, current.schedule);
    return { ...previous, id: previous?.id ?? id, name: allocation.name, type: group, subtype: payload.areaType, areaCategory: payload.areaType, mapId: payload.mapId, year: Number(payload.plannedSowingDate.slice(0, 4)), cycle: context.harvestName, locationId: payload.location.id, plots: parcels.length, sowing: payload.plannedSowingDate, harvest: expectedMaturityDate(planted ?? payload.plannedSowingDate, phenology), phenology, owner: previous?.owner ?? 'Wheat Team', rawStatus: previous?.rawStatus ?? 'Planejado', priority: previous?.priority ?? 'Normal', notes: previous?.notes ?? `Criado pelo ${payload.mapName}`, place: payload.location.name, city, status: previous?.status ?? 'Planejado', progress: previous?.progress ?? 0, next: previous?.next ?? 'Semeadura', nextDate: previous?.nextDate ?? payload.plannedSowingDate, date: payload.plannedSowingDate, fieldName: payload.mapName, issueCount: affectedPlots.length, affectedPlots, lostPlots, layoutPenalty: Math.min(40, Math.max(0, Math.round((affectedPlots.length / Math.max(1, parcels.length) - .1) * 50))) };
  });
  if (new Set(newTrials.map((trial) => trial.id)).size !== newTrials.length) throw new Error('A edição criaria dois ensaios com a mesma identificação. Confira os nomes e intervalos.');
  const retainedIds = new Set(newTrials.map((trial) => trial.id));
  const removedIds = new Set(previousTrials.filter((trial) => !retainedIds.has(trial.id)).map((trial) => trial.id));
  // Keep omitted trials that already have field records; removing them here would orphan or erase operational history.
  const protectedIds = new Set(previousTrials.filter((trial) => removedIds.has(trial.id) && current.activities.some((activity) => activity.trial === trial.id)).map((trial) => trial.id));
  const preservedIds = new Set([...retainedIds, ...protectedIds]);
  const selectedTemplates = templates.filter((template) => templateApplies(template, payload.areaType));
  const newPlans: PlannedActivity[] = selectedTemplates.map((template) => {
    const id = `${payload.location.id}-${payload.mapId}-${template.id}`;
    const previous = current.schedule.find((plan) => plan.id === id);
    const trial = newTrials.find((item) => item.id === previous?.trialId) ?? newTrials[0];
    const baseDate = actualSowingDate(trial, current.activities, current.schedule) ?? payload.plannedSowingDate;
    const date = addDays(baseDate, activityTemplateOffset(template, phenology));
    // Keep activities attached to a protected trial; a map edit must not migrate their history.
    if (previous && protectedIds.has(previous.trialId)) return { ...previous, areaCategory: payload.areaType };
    // A map edit never reopens completed operations or changes their dates.
    if (previous && (previous.status === 'Concluído' || payload.preservePlanDates)) return { ...previous, trialId: preservedIds.has(previous.trialId) ? previous.trialId : newTrials[0].id, areaCategory: payload.areaType };
    return { ...previous, id, stream: template.stream, trialId: previous && preservedIds.has(previous.trialId) ? previous.trialId : newTrials[0].id, locationId: payload.location.id, areaCategory: payload.areaType, activityTemplateId: template.id, activity: template.name, category: template.stage, start: date, end: date, owner: previous?.owner ?? 'Wheat Team', priority: previous?.priority ?? 'Normal', status: previous?.status ?? 'Não iniciado', notes: template.description || previous?.notes || `Atividade de ${payload.areaType}`, originalStart: previous?.originalStart ?? date, originalEnd: previous?.originalEnd ?? date, version: previous ? previous.version + Number(previous.start !== date) : 1 };
  });
  const newPlanIds = new Set(newPlans.map((plan) => plan.id));
  const refs = new Set(current.activities.map((item) => item.plannedId).filter(Boolean));
  const mapPrefix = payload.location.id + '-' + payload.mapId + '-';
  const currentTrialIds = new Set(previousTrials.map((trial) => trial.id));
  const schedule = [...current.schedule.filter((plan) => {
    if (newPlanIds.has(plan.id)) return false;
    if (plan.status === 'Concluído' || refs.has(plan.id)) return !removedIds.has(plan.trialId) || protectedIds.has(plan.trialId);
    if (!payload.preservePlanDates && plan.activityTemplateId && currentTrialIds.has(plan.trialId) && plan.id === mapPrefix + plan.activityTemplateId) return false;
    return !removedIds.has(plan.trialId) || protectedIds.has(plan.trialId);
  }), ...newPlans];
  const trials = [...current.trials.filter((trial) => !previousTrials.some((previous) => previous.id === trial.id) || protectedIds.has(trial.id)), ...newTrials];
  const localTrials = trials.filter((trial) => trial.locationId === payload.location.id);
  const location = { ...payload.location, ...existingLocation, city, program: existingLocation?.program ?? context.program, rha, region: rha, trials: localTrials.length, plots: localTrials.reduce((sum, trial) => sum + trial.plots, 0), status: existingLocation?.status ?? 'ok' as const };
  const rows = newTrials.map((trial, index) => ({ programa: location.program, local_codigo: location.id, local_nome: location.name, municipio: city, latitude: location.lat, longitude: location.lng, tipo_area: payload.areaType, rha_regiao: rha, mapa_id: payload.mapId, mapa_nome: payload.mapName, arquivo_croqui: payload.fileName, ensaio_codigo: trial.id, ensaio_nome: trial.name, grupo: group, parcela_inicial: payload.allocations[index].startPlotId, parcela_final: payload.allocations[index].endPlotId, parcelas: trial.plots, data_semeadura_prevista: payload.plannedSowingDate }));
  const locations = [...current.locations.filter((item) => item.id !== location.id), location];
  return { locations, trials: withTrialCodes(trials, locations), schedule, activities: current.activities, source: [...current.source.filter((row) => !(String(row.local_codigo) === location.id && String(row.mapa_id) === payload.mapId && !protectedIds.has(String(row.ensaio_codigo)))), ...rows], updatedAt: new Date().toISOString() };
}
