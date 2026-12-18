import type { Activity, HarvestSnapshot, MacroStage, PlannedActivity } from '../domain/types';
import { spreadsheetDate } from './managementSheet';
import { macroGroupFor } from './trialGroups';
import { actualSowingDate } from './fieldStatus';
import { expectedMaturityDate } from './phenology';
import { todayIso } from './dates';
import { addDays } from './dates';

export const visitColumns = ['registro_id', 'visita_codigo', 'ensaio_codigo', 'data_realizada', 'atividade', 'etapa', 'responsavel', 'resumo', 'agravante', 'descricao_agravante', 'penalidade', 'nota_qualidade', 'plotids', 'abrangencia', 'condicao', 'data_plantio', 'ensaio_id_interno'];
export const planColumns = ['visita_codigo', 'ensaio_codigo', 'atividade', 'estadio', 'data_prevista', 'data_fim', 'status', 'responsavel', 'observacoes', 'ensaio_id_interno'];
export const stages: MacroStage[] = ['Semeadura', 'Condução', 'Colheita'];

export type VisitEdit = { stream: 'field' | 'operational'; row: Record<string, string> };
export type ManagementEdits = { visits: VisitEdit[]; plans: Record<string, string>[] };
export const managementId = ['safra_id', 'local_codigo', 'mapa_id', 'versao'];

const text = (value: unknown) => String(value ?? '').trim();
export function visitRow(record: Activity, trialCode = record.trial) {
  return {
    registro_id: String(record.id), visita_codigo: record.plannedId ?? '', ensaio_codigo: trialCode, ensaio_id_interno: record.trial,
    data_realizada: spreadsheetDate(record.date), atividade: record.type, etapa: record.macroStage ?? 'Condução',
    responsavel: record.owner, resumo: record.notes, agravante: record.alertCategory ?? '',
    descricao_agravante: record.details?.ocorrencia ?? '', penalidade: record.qualityPenalty ?? '',
    nota_qualidade: record.qualityScore ?? '', plotids: (record.plotIds ?? []).join('; '), abrangencia: record.scope ?? '',
    condicao: record.details?.condicao_operacao ?? '', data_plantio: record.plantingDate ?? '',
  };
}
export function planRow(plan: PlannedActivity, trialCode = plan.trialId) {
  return { visita_codigo: plan.id, ensaio_codigo: trialCode, ensaio_id_interno: plan.trialId, atividade: plan.activity, estadio: plan.category,
    data_prevista: plan.start, data_fim: plan.end, status: plan.status, responsavel: plan.owner, observacoes: plan.notes };
}

function score(value: string | undefined, label: string) {
  if (!text(value)) return undefined;
  const result = Number(text(value).replace(',', '.'));
  if (!Number.isFinite(result) || result < 0 || result > 100) throw new Error(label + ' deve estar entre 0 e 100.');
  return result;
}
const qualityClass = (value: number) => value >= 85 ? 'Excelente' : value >= 70 ? 'Adequado' : value >= 50 ? 'Atenção' : 'Crítico';

export function applyManagementEdits(current: HarvestSnapshot, locationId: string, mapId: string, edits: ManagementEdits, now: number) {
  const scope = current.trials.filter((trial) => trial.locationId === locationId && (mapId === 'LOCAL' ? Boolean(trial.mapId) : trial.mapId === mapId));
  const trials = new Map(scope.map((trial) => [trial.id, trial]));
  if (!trials.size) throw new Error('O croqui precisa ter pelo menos um ensaio salvo.');
  const trialCodes = new Map(scope.flatMap((trial) => trial.code ? [[trial.code, trial] as const] : []));
  function resolveTrial(row: Record<string, string>) {
    const code = text(row.ensaio_codigo);
    const id = text(row.ensaio_id_interno);
    const match = trials.get(code) ?? trialCodes.get(code);
    const canonical = id ? trials.get(id) : undefined;
    if (id && (!canonical || (match && match.id !== canonical.id))) return undefined;
    return match ?? canonical;
  }
  const plans = new Map(current.schedule.map((plan) => [plan.id, plan]));
  const records = new Map(current.activities.map((record) => [record.id, record]));
  const planIds = new Set<string>();
  const visitIds = new Set<number>();
  const nextPlans = new Map(plans);
  const nextRecords = new Map(records);
  const rescheduled = new Set<string>();
  let nextId = now;
  for (const [i, row] of edits.plans.entries()) {
    const previous = plans.get(text(row.visita_codigo));
    if (!previous || resolveTrial(row)?.id !== previous.trialId || planIds.has(previous.id)) {
      throw new Error('Planejamento, linha ' + (i + 2) + ': código duplicado ou fora do croqui.');
    }
    planIds.add(previous.id);
    if (previous.status === 'Concluído') continue;
    const start = spreadsheetDate(row.data_prevista), end = spreadsheetDate(row.data_fim);
    if (!start || !end || end < start) throw new Error('Planejamento, linha ' + (i + 2) + ': confira as datas previstas.');
    const activity = text(row.atividade) || previous.activity;
    const owner = text(row.responsavel) || previous.owner;
    const notes = text(row.observacoes);
    if (start !== previous.start || end !== previous.end || activity !== previous.activity || owner !== previous.owner || notes !== previous.notes) {
      if (start !== previous.start || end !== previous.end) rescheduled.add(previous.id);
      nextPlans.set(previous.id, { ...previous, start, end, originalStart: start, originalEnd: end, activity, owner, notes, version: previous.version + 1 });
    }
  }

  for (const [i, { row, stream }] of edits.visits.entries()) {
    const date = spreadsheetDate(row.data_realizada);
    const trial = resolveTrial(row);
    const stage = text(row.etapa) as MacroStage;
    const plannedId = text(row.visita_codigo);
    const plan = plannedId ? nextPlans.get(plannedId) : undefined;
    const savedId = text(row.registro_id) ? Number(row.registro_id) : null;
    const previous = savedId === null ? undefined : records.get(savedId);
    const error = (message: string) => new Error('Registro ' + (i + 1) + ': ' + message);
    if (!trial || !date || !stages.includes(stage) || !text(row.atividade)) throw error('informe ensaio do croqui, data, atividade e etapa válidos.');
    if (plannedId && (!plan || trials.get(plan.trialId)?.mapId !== trial.mapId)) throw error('a visita planejada pertence a outro croqui ou foi removida.');
    if (savedId !== null && (!previous || previous.trial !== trial.id || (previous.stream ?? 'field') !== stream ||
      text(previous.plannedId) !== plannedId || visitIds.has(savedId))) throw error('identificador duplicado ou incompatível com o registro original.');
    if (!previous && !text(row.resumo)) throw error('preencha o resumo da visita.');
    const scope = text(row.abrangencia);
    const condition = text(row.condicao);
    const sowing = stream === 'operational' && stage === 'Semeadura' && condition !== 'Não executado' &&
      plan?.activityTemplateId !== 'op-fill-sowing' && !/enchimento/i.test(plan?.activity ?? text(row.atividade));
    const planted = spreadsheetDate(row.data_plantio);
    if (text(row.data_plantio) && (!sowing || !planted || planted > date || planted > todayIso())) {
      throw error('informe uma data de plantio válida até a data do registro, em uma semeadura executada.');
    }
    const plantingDate = sowing ? planted || previous?.plantingDate : undefined;
    if (previous && scope !== text(previous.scope)) throw error('a abrangência precisa ser mantida ao editar um registro.');
    if (!previous && !['', 'Ensaio específico', 'Croqui inteiro'].includes(scope)) throw error('escolha Ensaio específico ou Croqui inteiro.');
    let quality: number | undefined, penalty: number | undefined;
    try { quality = score(row.nota_qualidade, 'A nota de qualidade'); penalty = score(row.penalidade, 'A penalidade'); }
    catch (cause) { throw error((cause as Error).message); }
    const category = text(row.agravante);
    if (category && !text(row.descricao_agravante) && !text(row.resumo)) throw error('descreva o agravante identificado.');
    if (!previous && [...nextRecords.values()].some((item) => text(item.plannedId) === plannedId && item.trial === trial.id &&
      (item.stream ?? 'field') === stream && spreadsheetDate(item.date) === date && item.type === text(row.atividade) && item.notes === text(row.resumo) &&
      text(item.scope || 'Ensaio específico') === (scope || 'Ensaio específico') && item.plantingDate === plantingDate)) continue;
    while (!previous && nextRecords.has(nextId)) nextId += 1;
    const id = previous?.id ?? nextId++;
    visitIds.add(id);
    nextRecords.set(id, {
      ...previous, id, date, trial: trial.id, type: text(row.atividade), owner: text(row.responsavel) || trial.owner,
      notes: text(row.resumo), stream, plannedId: plannedId || undefined, locationId,
      macroGroup: previous?.macroGroup ?? macroGroupFor(trial), macroStage: stage, scope: scope || previous?.scope || 'Ensaio específico', mapId: trial.mapId,
      plantingDate, plantingMapId: plantingDate ? previous?.plantingMapId ?? (scope === 'Croqui inteiro' ? trial.mapId : undefined) : undefined,
      plantingTrialId: plantingDate ? previous?.plantingTrialId ?? trial.id : undefined,
      qualityScore: quality, qualityClass: quality === undefined ? undefined : qualityClass(quality),
      alertCategory: category || undefined, qualityPenalty: category ? penalty ?? previous?.qualityPenalty ?? 1 : undefined,
      plotIds: [...new Set(text(row.plotids).split(/[;,\s]+/).filter(Boolean))],
      details: { ...previous?.details, categoria_area: trial.areaCategory ?? trial.type, fluxo: stream,
        ocorrencia: text(row.descricao_agravante), condicao_operacao: text(row.condicao) || (stream === 'operational' ? 'Executado' : '') },
    });
    if (plan && plan.status !== 'Concluído' && text(row.condicao) !== 'Não executado') nextPlans.set(plan.id, { ...plan, status: 'Concluído' });
  }
  const activities = [...nextRecords.values()].sort((a, b) => b.id - a.id);
  const editedSchedule = [...nextPlans.values()];
  const schedule = shiftAfterSowing(current.activities, activities, scope, editedSchedule, rescheduled);
  return { ...current, schedule, activities, trials: syncSowingMaturity(current.trials, current.activities, activities, schedule), updatedAt: new Date(now).toISOString() };
}

export function syncSowingMaturity(trials: HarvestSnapshot['trials'], previous: Activity[], next: Activity[], plans: PlannedActivity[]) {
  return trials.map((trial) => {
    const before = actualSowingDate(trial, previous, plans);
    const after = actualSowingDate(trial, next, plans);
    if (before === after) return trial;
    const harvest = expectedMaturityDate(after ?? trial.sowing, trial.phenology);
    return harvest ? { ...trial, harvest } : trial;
  });
}

export function shiftAfterSowing(previous: Activity[], next: Activity[], trials: HarvestSnapshot['trials'], plans: PlannedActivity[], edits = new Set<string>()) {
  const delays = new Map<string, number>();
  for (const trial of trials) {
    const before = actualSowingDate(trial, previous, plans) ?? trial.sowing;
    const after = actualSowingDate(trial, next, plans) ?? trial.sowing;
    if (before !== after && spreadsheetDate(before) && spreadsheetDate(after)) {
      delays.set(trial.id, Math.round((Date.parse(after) - Date.parse(before)) / 86400000));
    }
  }
  if (!delays.size) return plans;
  return plans.map((plan) => {
    const delay = delays.get(plan.trialId);
    if (!delay || plan.status === 'Concluído' || edits.has(plan.id)) return plan;
    return { ...plan, start: addDays(plan.start, delay), end: addDays(plan.end, delay), version: plan.version + 1 };
  });
}
