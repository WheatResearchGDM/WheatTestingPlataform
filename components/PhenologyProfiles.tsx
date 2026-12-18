'use client';

import { useState, type FormEvent } from 'react';
import { todayIso } from '../lib/dates';
import { rhas } from '../lib/rha';
import { phenologyCalendar, phenologyStorageKey, profileForRha, validPhenologyProfile, wheatCycleReference, wheatCycleSources, type PhenologyProfile } from '../lib/phenology';

export default function PhenologyProfiles({ profiles, onChange }: { profiles: PhenologyProfile[]; onChange: (profiles: PhenologyProfile[]) => void }) {
  const [rha, setRha] = useState<string>(rhas[0].code);
  const [draft, setDraft] = useState(() => profileForRha(profiles, rha)!);
  const [sowing, setSowing] = useState(todayIso);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const reference = wheatCycleReference(rha)!;
  const calendar = sowing ? phenologyCalendar(sowing, draft) : [];
  const patchPhase = (index: number, patch: Partial<PhenologyProfile['phases'][number]>) =>
    setDraft((current) => ({ ...current, phases: current.phases.map((phase, i) => index === i ? { ...phase, ...patch } : phase) }));

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const next = { ...draft, crop: 'Trigo', region: reference.region,
        phases: draft.phases.map((phase) => ({ ...phase, name: phase.name.trim() })) };
      next.example = Boolean(reference && JSON.stringify(next.phases) === JSON.stringify(reference.phases));
      validPhenologyProfile(next, []);
      const updated = [next, ...profiles.filter((item) => item.id !== next.id)];
      localStorage.setItem(phenologyStorageKey, JSON.stringify(updated));
      onChange(updated); setDraft(next); setError(false); setMessage('Ciclo salvo para ' + reference.region + '.');
    } catch (cause) { setError(true); setMessage(cause instanceof Error ? cause.message : 'Não foi possível salvar o perfil.'); }
  }

  return <section className="card phenology-workspace">
    <form className="phenology-form" onSubmit={save}>
      <h2>Ciclo fenológico por RHA</h2>
      <label>RHA<select value={rha} onChange={(event) => {
        setRha(event.target.value); setDraft(profileForRha(profiles, event.target.value)!); setMessage('');
      }}>
        {rhas.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
      </select></label>
      {reference && <div className="farm-box">
        <p>Valores em dias após a semeadura. A referência combina faixas do ZARC para trigo de sequeiro e exemplos de cultivares da Embrapa. As fases intermediárias são estimativas de planejamento.</p>
        <details><summary>Referências e valores de {reference.region}</summary>
          <ul>{reference.phases.map((phase) => <li key={phase.name}>{phase.name} · {phase.day} dias</li>)}</ul>
          <p><a href={wheatCycleSources.south} target="_blank" rel="noreferrer">ZARC · RHA I e II</a> · <a href={wheatCycleSources.parana} target="_blank" rel="noreferrer">ZARC · RHA III</a> · <a href={wheatCycleSources.cerrado} target="_blank" rel="noreferrer">ZARC · RHA IV</a></p>
          <p><a href={wheatCycleSources.cultivars} target="_blank" rel="noreferrer">Embrapa · cultivares para o Sul</a> · <a href={wheatCycleSources.dryland} target="_blank" rel="noreferrer">Embrapa · BRS 404</a></p>
        </details>
        <button className="secondary-button" type="button" onClick={() => { setDraft({ ...draft, phases: reference.phases }); setMessage(''); }}>Carregar dias de referência</button>
      </div>}
      {draft.phases.map((phase, index) => <div className="phenology-phase" key={index}>
        <label>Fase<input value={phase.name} required maxLength={100} onChange={(event) => patchPhase(index, { name: event.target.value })} /></label>
        <label>Dias após semeadura<input type="number" required min="0" max="1000" step="1" value={Number.isFinite(phase.day) ? phase.day : ''} onChange={(event) => patchPhase(index, { day: event.target.valueAsNumber })} /></label>
        <button className="secondary-button" type="button" onClick={() => setDraft((current) => ({ ...current, phases: current.phases.filter((_, i) => i !== index) }))}>Remover</button>
      </div>)}
      <div className="map-management-actions"><button className="secondary-button" type="button" onClick={() => setDraft((current) => ({ ...current, phases: [...current.phases, { name: '', day: Number.NaN }] }))}>Adicionar fase</button><button className="primary-button">Salvar perfil</button></div>
      {message && <p role={error ? 'alert' : 'status'}>{message}</p>}
    </form>
    <div className="phenology-form"><h2>Calendário previsto</h2>
      <label>Data de semeadura<input type="date" value={sowing} onChange={(event) => setSowing(event.target.value)} /></label>
      {calendar.length ? <table className="phenology-table"><thead><tr><th>Fase</th><th>Dias</th><th>Data prevista</th></tr></thead><tbody>
        {calendar.map((phase) => <tr key={phase.name}><td>{phase.name}</td><td>{phase.day}</td><td>{phase.date.split('-').reverse().join('/')}</td></tr>)}
      </tbody></table> : <p>Informe a data de semeadura para calcular as datas.</p>}
    </div>
  </section>;
}
