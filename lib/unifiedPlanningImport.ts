import type { Activity, HarvestSnapshot, NetworkLocation, PlannedActivity, Trial } from '../domain/types';
import { addDays } from './dates';
import { mergeRows, spreadsheetDate, unifiedRowKey, unifiedRowType, validateUnifiedSheet } from './managementSheet';
import { phaseDay, profileForRha, type PhenologyProfile } from './phenology';
import { normalizeRha } from './rha';

type Row = Record<string, unknown>;
type Context = { program: 'U' | 'K' | 'X'; harvestName: string; profiles: PhenologyProfile[]; now: number };
const value = (row: Row, key: string) => String(row[key] ?? '').trim();
const list = (text: string) => text.split(';').map((item) => item.trim()).filter(Boolean);
const finite = (text: string) => text && Number.isFinite(Number(text.replace(',', '.'))) ? Number(text.replace(',', '.')) : undefined;

function detailsFrom(row: Row) {
  const keys = ['estadio_fenologico', 'estadio_previsto', 'motivo_alteracao_estadio', 'enchimento_plantado', 'data_prevista_enchimento',
    'controle_daninhas', 'doencas_identificadas', 'doencas_observacoes'];
  let extra: Record<string, string> = {};
  try {
    const saved: unknown = JSON.parse(value(row, 'registro_detalhes') || '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) extra = Object.fromEntries(Object.entries(saved).filter(([, item]) => typeof item === 'string'));
  } catch { /* Explicit spreadsheet columns can still be imported. */ }
  const detail = Object.fromEntries(keys.filter((key) => value(row, key)).map((key) => [key === 'estadio_fenologico' ? 'estadio' : key, value(row, key)]));
  for (const [key, cell] of Object.entries(row)) {
    if (!String(cell ?? '').trim()) continue;
    if (key.endsWith('_presente')) detail['doenca_' + key.slice(0, -9)] = String(cell);
    if (key.endsWith('_nota')) detail[key.slice(0, -5)] = String(cell);
    if (key.startsWith('variavel_')) detail[key.slice(9)] = String(cell);
  }
  return { ...extra, ...detail };
}

export function buildUnifiedImport(rows: Row[], current: HarvestSnapshot, context: Context): HarvestSnapshot {
  if (!rows.length) throw new Error('O arquivo não contém registros para importar.');
  const errors = validateUnifiedSheet(rows);
  if (errors.length) throw new Error(errors[0]);
  const locations = new Map(current.locations.map((location) => [location.id, location]));
  const trials = new Map(current.trials.map((trial) => [trial.id, trial]));
  const schedule = new Map(current.schedule.map((item) => [item.id, item]));
  const preparedRows = rows.map((row) => ({ row, kind: unifiedRowType(row) }));
  for (const { row } of preparedRows) {
    const id = value(row, 'local_codigo');
    const previous = locations.get(id);
    const program = value(row, 'programa');
    if (previous?.program && program && program !== previous.program) throw new Error('O código ' + id + ' já pertence a outro programa.');
    const mappedProgram = program === 'U' || program === 'K' || program === 'X' ? program : context.program;
    const rha = normalizeRha(value(row, 'rha_regiao') || value(row, 'vcu_regiao') || value(row, 'rha')) ?? normalizeRha(previous?.rha ?? previous?.region);
    const city = [value(row, 'municipio'), value(row, 'uf')].filter(Boolean).join(' - ');
    const location: NetworkLocation = {
      ...previous, id, name: value(row, 'local_nome') || previous?.name || id, city: city || previous?.city || '',
      program: previous?.program ?? mappedProgram, region: rha ?? previous?.region ?? '', rha,
      lat: finite(value(row, 'latitude')) ?? previous?.lat ?? -29.63, lng: finite(value(row, 'longitude')) ?? previous?.lng ?? -53.05,
      trials: previous?.trials ?? 0, plots: previous?.plots ?? 0, status: previous?.status ?? 'ok',
    };
    locations.set(id, location);
  }

  for (const { row, kind } of preparedRows) {
    const id = value(row, 'ensaio_codigo');
    if (!id || kind === 'location' || (kind === 'record' && trials.has(id))) continue;
    const location = locations.get(value(row, 'local_codigo'))!;
    const previous = trials.get(id);
    if (previous && previous.locationId !== location.id) throw new Error('O ensaio ' + id + ' já está vinculado a outro local.');
    const sowing = spreadsheetDate(row.data_semeadura_prevista) || spreadsheetDate(row.data_semeadura) ||
      previous?.sowing || spreadsheetDate(row.data_prevista) || spreadsheetDate(row.data_realizada);
    if (!sowing) throw new Error('Informe a semeadura prevista do ensaio ' + id + '.');
    const phenology = previous?.phenology ?? profileForRha(context.profiles, location.rha);
    const harvest = spreadsheetDate(row.data_colheita_prevista) ||
      (previous?.sowing === sowing ? previous.harvest : addDays(sowing, phaseDay(phenology, 'Maturidade') ?? 120));
    const trial: Trial = {
      ...previous, id, locationId: location.id, name: value(row, 'ensaio_nome') || previous?.name || id,
      type: value(row, 'grupo') || previous?.type || 'Outro', subtype: value(row, 'subtipo_ensaio') || previous?.subtype,
      fieldName: value(row, 'campo_nome') || previous?.fieldName, mapId: value(row, 'mapa_id') || previous?.mapId,
      areaCategory: value(row, 'tipo_area') || previous?.areaCategory, phenology,
      plots: finite(value(row, 'parcelas')) ?? previous?.plots ?? 0, sowing, harvest,
      year: Number(sowing.slice(0, 4)), cycle: previous?.cycle ?? context.harvestName,
      owner: previous?.owner ?? (value(row, 'responsavel') || 'Equipe de campo'),
      rawStatus: previous?.rawStatus ?? 'Planejado', status: previous?.status ?? 'Planejado',
      priority: previous?.priority ?? (value(row, 'prioridade') || 'Normal'), notes: previous?.notes ?? '',
      place: location.name, city: location.city, progress: previous?.progress ?? 0, next: previous?.next ?? 'Semeadura',
      nextDate: previous?.nextDate ?? sowing, date: previous?.date ?? sowing.split('-').reverse().join('/'),
    };
    trials.set(id, trial);
  }
  for (const { row, kind } of preparedRows) {
    if (kind !== 'plan') continue;
    const id = value(row, 'visita_codigo'), trialId = value(row, 'ensaio_codigo');
    const previous = schedule.get(id);
    if (previous && previous.trialId !== trialId) throw new Error('A visita ' + id + ' já está vinculada a outro ensaio.');
    if (previous?.status === 'Concluído') continue;
    const start = spreadsheetDate(row.data_prevista);
    const end = spreadsheetDate(row.data_fim) || start;
    const status = value(row, 'status_planejamento');
    if (end < start) throw new Error('A data final da visita ' + id + ' é anterior à data prevista.');
    const item: PlannedActivity = {
      ...previous, id, trialId, locationId: value(row, 'local_codigo'), start, end,
      activity: value(row, 'atividade_descricao') || previous?.activity || 'Atividade de campo',
      category: value(row, 'estadio_previsto') || value(row, 'estadio_fenologico') || previous?.category || 'Condução',
      owner: value(row, 'responsavel') || previous?.owner || 'Equipe de campo',
      priority: value(row, 'prioridade') || previous?.priority || 'Normal',
      status: /finalizado|conclu[ií]do/i.test(status) ? 'Concluído' : status || previous?.status || 'Não iniciado',
      notes: value(row, 'observacoes_planejamento') || previous?.notes || value(row, 'observacoes'),
      originalStart: previous?.originalStart ?? (spreadsheetDate(row.data_original_inicio) || start),
      originalEnd: previous?.originalEnd ?? (spreadsheetDate(row.data_original_fim) || end),
      version: previous ? previous.version + Number(previous.start !== start || previous.end !== end) : 1,
    };
    schedule.set(id, item);
  }

  const activities = new Map(current.activities.map((record) => [record.id, record]));
  const byVisit = new Map(current.activities.filter((record) => record.plannedId).map((record) => [record.plannedId!, record]));
  const fingerprints = new Map(current.activities.map((record) => [JSON.stringify([record.trial, record.locationId ?? '', spreadsheetDate(record.date), record.type, record.notes]), record]));
  let nextId = context.now;
  for (const { row } of preparedRows) {
    const date = spreadsheetDate(row.data_realizada);
    if (!date) continue;
    const trial = value(row, 'ensaio_codigo'), locationId = value(row, 'local_codigo');
    if (trial && trials.get(trial)?.locationId !== locationId) throw new Error('Há um registro associado a um ensaio de outro local.');
    const plannedId = value(row, 'registro_visita_codigo') || value(row, 'visita_codigo');
    const explicitId = finite(value(row, 'registro_id'));
    const prior = explicitId === undefined ? undefined : activities.get(explicitId);
    const type = value(row, 'registro_tipo') || value(row, 'estadio_fenologico') || 'Visita';
    const notes = value(row, 'observacoes');
    const key = JSON.stringify([trial, locationId, date, type, notes]);
    const previous = prior && prior.trial === trial && prior.locationId === locationId ? prior :
      (explicitId === undefined && plannedId ? byVisit.get(plannedId) : undefined) ?? fingerprints.get(key);
    if (previous) continue;
    while (activities.has(nextId)) nextId += 1;
    const id = explicitId !== undefined && !activities.has(explicitId) ? explicitId : nextId++;
    const recordedStream = value(row, 'registro_fluxo');
    const stream = recordedStream === 'field' || recordedStream === 'operational' ? recordedStream :
      /semeadura|aduba|aplica|colheita/i.test(type) ? 'operational' : 'field';
    const record: Activity = {
      id, date: date.split('-').reverse().join('/'), type, stream, trial, locationId, plannedId: plannedId || undefined,
      owner: value(row, 'registro_responsavel') || value(row, 'responsavel') || 'Equipe de campo', notes,
      macroStage: value(row, 'registro_macroetapa') === 'Semeadura' ? 'Semeadura' : value(row, 'registro_macroetapa') === 'Colheita' ? 'Colheita' : /semeadura/i.test(type) ? 'Semeadura' : /maturidade|colheita/i.test(type) ? 'Colheita' : 'Condução',
      qualityScore: finite(value(row, 'nota_registro') || value(row, 'nota_qualidade')),
      qualityClass: value(row, 'classe_registro') || value(row, 'classificacao') || undefined,
      checks: list(value(row, 'checklist_concluido')), plotIds: list(value(row, 'registro_plotids')),
      macroGroup: (value(row, 'registro_macrogrupo') || undefined) as Activity['macroGroup'],
      scope: value(row, 'registro_abrangencia') || undefined, alertCategory: value(row, 'registro_alerta') || undefined,
      qualityPenalty: finite(value(row, 'registro_desconto')), details: detailsFrom(row),
    };
    activities.set(id, record); fingerprints.set(key, record);
    if (plannedId) byVisit.set(plannedId, record);
  }

  const counts = new Map<string, { trials: number; plots: number }>();
  for (const trial of trials.values()) {
    const entry = counts.get(trial.locationId) ?? { trials: 0, plots: 0 };
    entry.trials += 1; entry.plots += trial.plots; counts.set(trial.locationId, entry);
  }
  return {
    locations: [...locations.values()].map((location) => ({ ...location, ...(counts.get(location.id) ?? { trials: 0, plots: 0 }) })),
    trials: [...trials.values()], schedule: [...schedule.values()], activities: [...activities.values()],
    source: mergeRows(current.source, rows, unifiedRowKey), updatedAt: new Date(context.now).toISOString(),
  };
}
