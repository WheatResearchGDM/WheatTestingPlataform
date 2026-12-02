'use client';

import { useState } from 'react';
import type { Activity, LocalDemandInput, NetworkLocation, PlannedActivity, TeamUpdate, Trial } from '../domain/types';
import { routeLinks } from '../lib/localDataverse';

export type LocalReportInput = { trialId?: string; text: string; team: string; kind: TeamUpdate['kind']; severity?: TeamUpdate['severity']; category?: string; score?: number; cv?: number; stand?: number; discarded?: number };
type Props = { location: NetworkLocation; trials: Trial[]; schedule: PlannedActivity[]; activities: Activity[]; locked: boolean; onDemand: (input: LocalDemandInput) => void; onReport: (input: LocalReportInput) => void; onRecord: (plan: PlannedActivity) => void; onExport: () => void };
const activitiesByStream = {
  operational: ['Semeadura','Adubação','Pulverização','Fungicida','Capina','Colheita','Outro manejo'],
  field: ['Visita técnica','Vigor','Doenças','Acamamento','Voo de drone','Outra avaliação'],
};
export default function LocalOperations({ location, trials, schedule, activities, locked, onDemand, onReport, onRecord, onExport }: Props) {
  const [stream, setStream] = useState<LocalDemandInput['stream']>('operational');
  const [kind, setKind] = useState<TeamUpdate['kind']>('Comentário');
  const [message, setMessage] = useState('');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const targets = (name: string, required = false) => <select name={name} required={required} key={name + required}><option value="">{required ? 'Selecione o ensaio' : 'Local inteiro'}</option>{trials.map((trial) => <option key={trial.id} value={trial.id}>{trial.name}</option>)}</select>;
  return <div className="dv-local">
    <button type="button" className="secondary-button" onClick={onExport}>Baixar XLSX mestre</button>
    <details open><summary>Planejar manejos e visitas</summary>
      {locked ? <p>Safra encerrada.</p> : !trials.length ? <p>Salve o croqui com os ensaios para cadastrar demandas.</p> : <form onSubmit={(event) => {
        event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
        const get = (name: string) => String(data.get(name) ?? '').trim();
        try { onDemand({ trialId: get('trial') || undefined, stream, activity: get('activity'), category: get('category'), start: get('start'), end: get('end') || get('start'), owner: get('owner'), notes: get('notes') }); form.reset(); setMessage('Demanda adicionada ao calendário e às rotas.'); }
        catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível salvar a demanda.'); }
      }}>
        <label>Abrangência{targets('trial')}</label><label>Fluxo<select value={stream} onChange={(event) => setStream(event.target.value as LocalDemandInput['stream'])}><option value="operational">Manejo</option><option value="field">Visita ou avaliação</option></select></label>
        <label>Atividade<input name="activity" list="dv-local-activity" maxLength={120} required /></label><datalist id="dv-local-activity">{activitiesByStream[stream].map((item) => <option key={item} value={item} />)}</datalist>
        <label>Estádio ou categoria<input name="category" placeholder="Ex. Perfilhamento" maxLength={80} /></label>
        <div className="dv-dates"><label>Início<input name="start" type="date" defaultValue={today} required /></label><label>Prazo<input name="end" type="date" /></label></div>
        <label>Responsável<input name="owner" maxLength={100} /></label><label>Observações<textarea name="notes" rows={2} maxLength={1500} /></label>
        <button type="submit" className="primary-button">Adicionar demanda</button>
      </form>}
    </details>
    <section><h3>Demandas do local</h3>{schedule.length === 0 && <p>Nenhuma demanda cadastrada.</p>}{[...schedule].sort((a,b) => a.start.localeCompare(b.start)).slice(0,30).map((plan) => {
      const links = routeLinks(plan.destination?.lat ?? location.lat, plan.destination?.lng ?? location.lng);
      return <article key={plan.id}><b>{plan.activity}</b><small>{plan.start} · {plan.status} · {plan.scope === 'location' ? 'Local inteiro' : trials.find((trial) => trial.id === plan.trialId)?.name}</small>
      <div className="dv-filters"><a href={links.maps} target="_blank" rel="noreferrer">Maps</a><a href={links.waze} target="_blank" rel="noreferrer">Waze</a>{!locked && plan.status !== 'Concluído' && <button type="button" onClick={() => onRecord(plan)}>Registrar execução</button>}</div></article>;
    })}</section>
    <details><summary>Comentar ou reportar</summary>{!locked && <form onSubmit={(event) => {
      event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
      const get = (name: string) => String(data.get(name) ?? '').trim();
      const number = (name: string) => get(name) ? Number(get(name)) : undefined;
      try { onReport({ trialId: get('trial') || undefined, kind, text: get('text'), team: get('team'), category: get('category'), severity: (get('severity') || undefined) as TeamUpdate['severity'], score: number('score'), cv: number('cv'), stand: number('stand'), discarded: number('discarded') }); form.reset(); setMessage('Reporte salvo no mural da safra.'); }
      catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o reporte.'); }
    }}>
      <label>Tipo<select value={kind} onChange={(event) => setKind(event.target.value as TeamUpdate['kind'])}>{['Comentário','Decisão','Ocorrência','Qualidade'].map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Abrangência{targets('trial', kind === 'Qualidade')}</label><label>Equipe<input name="team" required maxLength={80} /></label>
      {kind === 'Ocorrência' && <><label>Categoria<input name="category" required maxLength={100} placeholder="Ex. Falha de emergência" /></label><label>Gravidade<select name="severity" required>{['Baixa','Moderada','Alta','Crítica'].map((item) => <option key={item}>{item}</option>)}</select></label></>}
      {kind === 'Qualidade' && <div className="dv-dates"><label>Nota de 0 a 100<input name="score" type="number" min="0" max="100" /></label><label>CV %<input name="cv" type="number" min="0" step=".01" /></label><label>Estande<input name="stand" type="number" min="0" step="1" /></label><label>Parcelas descartadas<input name="discarded" type="number" min="0" step="1" /></label></div>}
      <label>Relato<textarea name="text" rows={3} maxLength={2000} required /></label><button type="submit" className="primary-button">Salvar no mural</button>
    </form>}</details>
    {message && <p role="status">{message}</p>}
    {activities.slice(0,20).map((log) => <article key={log.id}><b>{log.teamUpdate?.kind ?? log.type}</b><small>{log.date} · {log.teamUpdate?.team ?? log.owner}</small><p>{log.notes}</p></article>)}
  </div>;
}
