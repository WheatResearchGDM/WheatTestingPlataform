import type { ActivityTemplate, HarvestSnapshot } from '../domain/types';
import { activityCategory, activityTemplateOffset, templateApplies, templateTiming } from './activityTemplates';
import { profileForRha, type PhenologyProfile } from './phenology';
import { normalizeRha } from './rha';
import { actualSowingDate } from './fieldStatus';
import { addDays } from './dates';
import { spreadsheetDate } from './managementSheet';

export function rescheduleActivityTemplates(snapshot: HarvestSnapshot, previous: ActivityTemplate[], next: ActivityTemplate[], profiles: PhenologyProfile[], updatedAt: string) {
  const previousById = new Map(previous.map((template) => [template.id, template]));
  const changes = next.flatMap((after) => {
    const before = previousById.get(after.id);
    if (!before || !after.enabled) return [];
    const x = templateTiming(before), y = templateTiming(after);
    return x.offset !== y.offset || x.timing !== y.timing || before.stage !== after.stage ? [{ before, after }] : [];
  });
  if (!changes.length) return { snapshot, count: 0 };
  const byId = new Map(changes.map((change) => [change.after.id, change]));
  const trials = new Map(snapshot.trials.map((trial) => [trial.id, trial]));
  const locations = new Map(snapshot.locations.map((location) => [location.id, location]));
  const completed = new Set(snapshot.activities.filter((activity) => activity.plannedId && activity.details?.condicao_operacao !== 'Não executado')
    .map((activity) => activity.plannedId));
  const sowingDates = new Map<string, string>();
  const moved = new Map<string, HarvestSnapshot['schedule'][number]>();
  const schedule = snapshot.schedule.map((plan) => {
    if (/^(conclu[ií]d[ao]|finalizad[ao]|realizad[ao])$/i.test(plan.status.trim()) || completed.has(plan.id)) return plan;
    const trial = trials.get(plan.trialId);
    if (!trial) return plan;
    const category = trial.areaCategory || plan.areaCategory || trial.subtype || trial.type;
    let change = plan.activityTemplateId ? byId.get(plan.activityTemplateId) : undefined;
    if (!plan.activityTemplateId) {
      const legacy = previous.filter((item) => templateApplies(item, category) && activityCategory(item.name) === activityCategory(plan.activity) &&
        activityCategory(item.stage) === activityCategory(plan.category) && (!plan.stream || plan.stream === item.stream));
      if (legacy.length === 1) change = byId.get(legacy[0].id);
    }
    if (!change || !templateApplies(change.before, category) || !templateApplies(change.after, category)) return plan;
    const location = locations.get(plan.locationId ?? trial.locationId);
    const rha = normalizeRha(location?.rha) ?? normalizeRha(location?.region) ?? normalizeRha(trial.phenology?.region);
    const profile = profileForRha(profiles, rha);
    if (!profile && templateTiming(change.after).timing === 'fromStage') return plan;
    let sowing = sowingDates.get(trial.id);
    if (sowing === undefined) {
      sowing = spreadsheetDate(actualSowingDate(trial, snapshot.activities, snapshot.schedule) ?? trial.sowing);
      sowingDates.set(trial.id, sowing);
    }
    if (!sowing) return plan;
    const start = addDays(sowing, activityTemplateOffset(change.after, profile));
    const oldStart = spreadsheetDate(plan.start), oldEnd = spreadsheetDate(plan.end);
    const duration = oldStart && oldEnd ? Math.max(0, (Date.parse(oldEnd) - Date.parse(oldStart)) / 86400000) : 0;
    const end = addDays(start, duration);
    if (plan.start === start && plan.end === end && plan.category === change.after.stage) return plan;
    const updated = { ...plan, start, end, category: change.after.stage, activityTemplateId: change.after.id, version: (plan.version || 1) + 1 };
    moved.set(plan.id, updated);
    return updated;
  });
  if (!moved.size) return { snapshot, count: 0 };
  const source = snapshot.source.map((row) => {
    const plan = moved.get(String(row.visita_codigo ?? ''));
    return plan ? { ...row, data_prevista: plan.start, data_fim: plan.end, estadio_previsto: plan.category } : row;
  });
  return { snapshot: { ...snapshot, schedule, source, updatedAt }, count: moved.size };
}
