import type { Activity, NetworkLocation, PlannedActivity, Trial } from '../domain/types';
import { activityAppliesToTrial, actualSowingDate } from './fieldStatus';
import { macroGroupFor } from './trialGroups';

export function trialQuality(trial: Trial, activities: Activity[]) {
  const registered = activities.find((activity) => activityAppliesToTrial(activity, trial) && typeof activity.qualityScore === 'number');
  const baseScore = registered?.qualityScore ?? (trial.priority === 'Crítica' ? 46 : trial.priority === 'Alta' ? 64 : 76);
  const applicableAlerts = activities.filter((activity) => (activity.trial === trial.id || (activity.locationId === trial.locationId &&
    (activity.scope === 'Local inteiro' || activity.scope === 'Área total' || activity.scope === 'Croqui inteiro' && activity.mapId === trial.mapId ||
     (activity.scope === 'Tipo de ensaio' || activity.scope === 'Grupo específico') && activity.macroGroup === macroGroupFor(trial)))) && Number(activity.qualityPenalty ?? 0) > 0);
  const penalty = Math.min(100, applicableAlerts.reduce((sum, activity) => sum + Number(activity.qualityPenalty ?? 0), 0));
  const score = Math.max(0, Math.round(baseScore - (trial.layoutPenalty ?? 0) - penalty));
  const label = score >= 85 ? 'Excelente' : score >= 70 ? 'Adequado' : score >= 50 ? 'Atenção' : 'Crítico';
  const tone = score >= 85 ? 'excellent' : score >= 70 ? 'adequate' : score >= 50 ? 'attention' : 'critical';
  return { score, label, tone, measured: Boolean(registered), penalty: penalty + (trial.layoutPenalty ?? 0), alerts: applicableAlerts };
}

export function recordsForTrials(locationId: string, trials: Trial[], records: Activity[]) {
  const ids = new Set(trials.map(({ id }) => id));
  return records.filter((record) => ids.has(record.trial) || (record.locationId === locationId &&
    (record.scope === 'Local inteiro' || record.scope === 'Área total' ||
      (record.scope === 'Croqui inteiro' && trials.some((trial) => trial.mapId === record.mapId)) ||
      ((record.scope === 'Tipo de ensaio' || record.scope === 'Grupo específico' || !record.trial) &&
        trials.some((trial) => activityAppliesToTrial(record, trial))))));
}

export type NetworkMetric = { id: string; name: string; locations: number; maps: number; trials: number; plots: number;
  planted: number; planned: number; completed: number; records: number; alerts: number; qualitySum: number; measured: number };

function empty(id: string, name: string): NetworkMetric {
  return { id, name, locations: 0, maps: 0, trials: 0, plots: 0, planted: 0, planned: 0, completed: 0, records: 0, alerts: 0, qualitySum: 0, measured: 0 };
}
export const meanQuality = ({ trials, qualitySum }: NetworkMetric) => trials ? Math.round(qualitySum / trials) : undefined;

function combine(target: NetworkMetric, source: NetworkMetric) {
  target.locations += source.locations;
  target.maps += source.maps;
  target.trials += source.trials;
  target.plots += source.plots;
  target.planted += source.planted;
  target.planned += source.planned;
  target.completed += source.completed;
  target.records += source.records;
  target.alerts += source.alerts;
  target.qualitySum += source.qualitySum;
  target.measured += source.measured;
}

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function summarizeNetwork(locations: NetworkLocation[], trials: Trial[], plans: PlannedActivity[], records: Activity[], programFor: (location: NetworkLocation) => string) {
  const country = empty('Brasil', 'Brasil');
  const programs = new Map<string, NetworkMetric>();
  const sites: Array<NetworkMetric & { program: string }> = [];
  const maps: Array<NetworkMetric & { program: string; locationId: string }> = [];
  const trialById = new Map(trials.map((trial) => [trial.id, trial]));
  const plansByTrial = groupBy(plans, (plan) => plan.trialId);
  const recordsBySite = groupBy(records, (record) => record.locationId || trialById.get(record.trial)?.locationId || '');
  const trialsBySite = groupBy(trials, (trial) => trial.locationId);
  for (const location of locations) {
    const program = programFor(location);
    const site = { ...empty(location.id, location.name), program, locations: 1 };
    const localTrials = trialsBySite.get(location.id) ?? [];
    const localRecords = recordsBySite.get(location.id) ?? [];
    for (const [id, mapTrials] of groupBy(localTrials, (trial) => trial.mapId ?? '')) {
      const map = { ...empty(id, mapTrials[0].fieldName || (id ? id : 'Ensaios sem croqui')), program, locationId: location.id };
      map.maps = Number(Boolean(id));
      const mapPlans = mapTrials.flatMap((trial) => plansByTrial.get(trial.id) ?? []);
      const mapRecords = recordsForTrials(location.id, mapTrials, localRecords);
      for (const trial of mapTrials) {
        const quality = trialQuality(trial, localRecords);
        map.trials += 1;
        map.plots += Math.max(0, Number(trial.plots) || 0);
        map.planted += Number(Boolean(actualSowingDate(trial, localRecords, mapPlans)));
        map.qualitySum += quality.score;
        map.measured += Number(quality.measured);
      }
      map.planned = mapPlans.length;
      map.completed = mapPlans.filter((plan) => plan.status === 'Concluído').length;
      map.records = mapRecords.length;
      map.alerts = mapRecords.filter((record) => Boolean(record.alertCategory)).length;
      maps.push(map);
      combine(site, map);
    }
    site.records = localRecords.length;
    site.alerts = localRecords.filter((record) => Boolean(record.alertCategory)).length;
    const group = programs.get(program) ?? empty(program, 'Programa ' + program);
    combine(group, site);
    programs.set(program, group);
    sites.push(site);
    combine(country, site);
  }
  return { country, programs: [...programs.values()].sort((a, b) => a.id.localeCompare(b.id)), sites, maps };
}

export type NetworkSummary = ReturnType<typeof summarizeNetwork>;
