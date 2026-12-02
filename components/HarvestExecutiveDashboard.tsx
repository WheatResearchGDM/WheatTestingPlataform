'use client';

import { useState } from 'react';
import type { Activity, Harvest, NetworkLocation, PlannedActivity, Trial } from '../domain/types';
import { actualSowingDate } from '../lib/fieldStatus';
import { operationalDate, routeLinks } from '../lib/localDataverse';

type RatedTrial = { trial: Trial; score: number; measured: boolean };
type Props = {
  harvests: Harvest[]; harvestId: string; locations: NetworkLocation[]; trials: Trial[];
  schedule: PlannedActivity[]; activities: Activity[]; quality: RatedTrial[];
  onHarvest: (id: string) => void; onMap: (id: string) => void;
  onRoute: () => void; onExport: (id: string) => void;
};
const format = new Intl.NumberFormat('pt-BR');
const average = (values: RatedTrial[]) => values.length ? Math.round(values.reduce((sum, value) => sum + value.score, 0) / values.length) : null;

export default function HarvestExecutiveDashboard({ harvests, harvestId, locations, trials, schedule, activities, quality, onHarvest, onMap, onRoute, onExport }: Props) {
  const [localFilter, setLocalFilter] = useState('');
  const [trialFilter, setTrialFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [severity, setSeverity] = useState('');
  const [category, setCategory] = useState('');
  const local = locations.find((item) => item.id === localFilter);
  const byTrial = new Map(trials.map((item) => [item.id, item]));
  const byLocal = new Map(locations.map((item) => [item.id, item]));
  const measured = quality.filter((item) => item.measured);
  const avg = average(measured);
  const sown = trials.reduce((count, trial) => count + (actualSowingDate(trial, activities, schedule) ? trial.plots : 0), 0);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const due = schedule.filter((task) => task.end && task.end <= today);
  const completions = new Map<string, string>();
  for (const activity of activities) {
    if (!activity.plannedId || activity.details?.condicao_operacao === 'Não executado') continue;
    const date = operationalDate(activity.date);
    if (date && (!completions.has(activity.plannedId) || date < completions.get(activity.plannedId)!)) completions.set(activity.plannedId, date);
  }
  const onTime = due.filter((task) => {
    const completedOn = operationalDate(task.completedOn ?? '') || completions.get(task.id);
    return task.status === 'Concluído' && completedOn && completedOn <= task.end;
  }).length;
  const metrics = [
    ['Locais ativos', locations.length],
    ['Ensaios', trials.length],
    ['Parcelas semeadas', sown],
    ['Demandas no prazo', due.length ? Math.round(onTime * 100 / due.length) + '%' : '—'],
    ['Qualidade média', avg == null ? '—' : avg + '/100'],
  ] as const;
  const matching = activities.filter((item) => (!local || (item.locationId ?? byTrial.get(item.trial)?.locationId) === local.id) && (!trialFilter || item.trial === trialFilter));
  const allIssues = matching.filter((item) => item.alertCategory);
  const issues = allIssues.filter((item) => (!category || item.alertCategory === category) && (!severity || (item.teamUpdate?.severity ?? 'Não informada') === severity));
  const feed = matching.filter((item) => item.teamUpdate && (!teamFilter || item.teamUpdate.team === teamFilter));
  const latest = (items: Activity[]) => [...items].sort((a,b) => operationalDate(b.date).localeCompare(operationalDate(a.date)) || b.id - a.id).slice(0,20);
  const trialRanking = measured.filter(({ trial }) => (!local || trial.locationId === local.id) && (!trialFilter || trial.id === trialFilter)).sort((a,b) => b.score-a.score);
  const localRanking = locations.flatMap((location) => {
    const score = average(measured.filter((item) => item.trial.locationId === location.id));
    return score == null ? [] : [{ location, score }];
  }).sort((a,b) => b.score-a.score);
  const renderLog = (log: Activity) => {
    const trial = byTrial.get(log.trial);
    const location = byLocal.get(log.locationId ?? trial?.locationId ?? '');
    return <article key={log.id}><b>{log.alertCategory ?? log.teamUpdate?.kind ?? log.type}</b>
      <small>{log.date} · {location?.name ?? 'Local'}{trial ? ' · ' + trial.name : ''} · {log.teamUpdate?.team ?? log.owner}{log.teamUpdate?.severity ? ' · ' + log.teamUpdate.severity : ''}</small>
      <p>{log.notes}</p></article>;
  };
  const links = local && routeLinks(local.lat, local.lng);
  return <section className="dv-dashboard">
    <header className="dv-heading"><h1>Dashboard Safra</h1><label>Safra<select value={harvestId} onChange={(event) => { setLocalFilter(''); setTrialFilter(''); onHarvest(event.target.value); }}>{harvests.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></header>
    <div className="dv-metrics">{metrics.map(([label,value]) => <article className="card" key={label}><small>{label}</small><strong>{typeof value === 'number' ? format.format(value) : value}</strong></article>)}</div>
    <div className="card dv-actions">
      <label>Local<select value={localFilter} onChange={(event) => { setLocalFilter(event.target.value); setTrialFilter(''); }}><option value="">Todos os locais</option>{locations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Ensaio<select value={trialFilter} onChange={(event) => setTrialFilter(event.target.value)}><option value="">Todos os ensaios</option>{trials.filter((item) => !local || item.locationId === local.id).map((item) => <option key={item.id} value={item.id}>{item.name} · {byLocal.get(item.locationId)?.name}</option>)}</select></label>
      {local && links && <><button type="button" className="secondary-button" onClick={() => onMap(local.id)}>Abrir no GIS</button><button type="button" className="secondary-button" onClick={() => onExport(local.id)}>Baixar XLSX mestre</button><a href={links.maps} target="_blank" rel="noreferrer">Google Maps</a><a href={links.waze} target="_blank" rel="noreferrer">Waze</a></>}
      <button type="button" className="secondary-button" onClick={onRoute}>Rota do dia</button>
    </div>
    <div className="dv-board">
      <section className="card dv-section"><h2>Qualidade dos ensaios</h2><p>{measured.filter((item) => item.score < 50).length} ensaios críticos · {measured.length} avaliados</p>
        <h3>Por local</h3><ol>{localRanking.slice(0,10).map(({ location, score }) => <li key={location.id}><button type="button" onClick={() => {setLocalFilter(location.id); setTrialFilter('');}}>{location.name}</button><b>{score}/100</b></li>)}</ol>
        <h3>Por ensaio</h3><ol>{trialRanking.slice(0,20).map(({ trial, score }) => <li key={trial.id}><span>{trial.name} · {byLocal.get(trial.locationId)?.name}</span><b className={score < 50 ? 'dv-critical' : undefined}>{score}/100</b></li>)}</ol>
        {!trialRanking.length && <p>Sem avaliações neste recorte.</p>}
      </section>
      <section className="card dv-section"><h2>Problemas observados <small>{issues.length}</small></h2>
        <div className="dv-filters"><select aria-label="Categoria de ocorrência" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Todas as categorias</option>{[...new Set(allIssues.map((item) => item.alertCategory!))].sort().map((item) => <option key={item}>{item}</option>)}</select><select aria-label="Gravidade" value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="">Todas as gravidades</option>{['Baixa','Moderada','Alta','Crítica','Não informada'].map((item) => <option key={item}>{item}</option>)}</select></div>
        {latest(issues).map(renderLog)}{!issues.length && <p>Sem ocorrências neste recorte.</p>}
      </section>
      <section className="card dv-section"><h2>Mural dos responsáveis</h2><select aria-label="Equipe" value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}><option value="">Todas as equipes</option>{[...new Set(activities.flatMap((item) => item.teamUpdate ? [item.teamUpdate.team] : []))].sort().map((name) => <option key={name}>{name}</option>)}</select>{latest(feed).map(renderLog)}{!feed.length && <p>Sem comentários neste recorte.</p>}</section>
    </div>
  </section>;
}
