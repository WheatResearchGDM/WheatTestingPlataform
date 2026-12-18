import type { Activity, PlannedActivity, Trial } from '../domain/types';
import { macroGroupFor } from './trialGroups';
import { spreadsheetDate } from './managementSheet';

export function activityAppliesToTrial(activity: Activity, trial: Trial) {
  if (activity.trial === trial.id) return true;
  if (activity.locationId !== trial.locationId || activity.scope === 'Ensaio específico') return false;
  if (activity.scope === 'Croqui inteiro') return Boolean(activity.mapId && activity.mapId === trial.mapId);
  if (activity.scope === 'Local inteiro' || activity.scope === 'Área total') return true;
  if (activity.scope === 'Tipo de ensaio' || activity.scope === 'Grupo específico') return activity.macroGroup === macroGroupFor(trial);
  return activity.details?.categoria_area === (trial.areaCategory ?? trial.type);
}
function isOperational(activity: Activity, plan?: PlannedActivity) {
  const stream = activity.stream ?? activity.details?.fluxo;
  return stream ? stream === 'operational' : /seme|plantio|fungic|herbic|pulver|adub|fertiliz|colhe|irrig|aplica/i.test(plan?.activity ?? '');
}
export function isMainSowing(plan?: Pick<PlannedActivity, 'activity' | 'activityTemplateId'> | null) {
  return Boolean(plan && plan.activityTemplateId !== 'op-fill-sowing' &&
    (plan.activityTemplateId === 'op-sowing' || /semeadura|plantio/i.test(plan.activity)) && !/enchimento/i.test(plan.activity));
}

export function actualSowingDate(trial: Trial, activities: Activity[], schedule: PlannedActivity[]) {
  let latestId = -Infinity;
  let confirmed = '';
  let legacy = '';
  for (const activity of activities) {
    if (activity.macroStage !== 'Semeadura' || activity.details?.condicao_operacao === 'Não executado') continue;
    const plan = activity.plannedId ? schedule.find((item) => item.id === activity.plannedId) : undefined;
    if (!isOperational(activity, plan) || plan?.activityTemplateId === 'op-fill-sowing' || /plantio do enchimento/i.test(plan?.activity ?? activity.type ?? '')) continue;
    if (activity.plantingDate) {
      const sameArea = activity.locationId === trial.locationId && (activity.plantingMapId ? activity.plantingMapId === trial.mapId : (activity.plantingTrialId ?? activity.trial) === trial.id);
      const date = spreadsheetDate(activity.plantingDate);
      if (sameArea && date && activity.id >= latestId) { latestId = activity.id; confirmed = date; }
    } else if (activityAppliesToTrial(activity, trial)) {
      const date = spreadsheetDate(activity.date);
      if (date && (!legacy || date < legacy)) legacy = date;
    }
  }
  return confirmed || legacy || undefined;
}
export function isTrialHarvested(trial: Trial, activities: Activity[], schedule: PlannedActivity[] = []) {
  return activities.some((activity) => isOperational(activity, schedule.find((plan) => plan.id === activity.plannedId)) && activity.macroStage === 'Colheita' && activity.details?.condicao_operacao !== 'Não executado' && activityAppliesToTrial(activity, trial));
}
