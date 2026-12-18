'use client';

import { useState, type FormEvent } from 'react';
import { todayIso } from '../lib/dates';
import { rhaName, rhas } from '../lib/rha';
import { phenologyCalendar, phenologyStorageKey, readPhenologyProfiles, validPhenologyProfile, wheatCycleReference, wheatCycleSources, type PhenologyProfile } from '../lib/phenology';

const blank = (): PhenologyProfile => ({ id: '', crop: '', region: '', phases: [{ name: 'Semeadura', day: 0 }] });

export default function PhenologyProfiles() {
  const [profiles, setProfiles] = useState(readPhenologyProfiles);
  const [draft, setDraft] = useState(() => profiles[0] ?? blank());
  const [sowing, setSowing] = useState(todayIso);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const selected = profiles.find((item) => item.id === draft.id);
  const reference = draft.crop.trim().toLowerCase() === 'trigo' ? wheatCycleReference(draft.region) : undefined;
  const calendar = selected && sowing ? phenologyCalendar(sowing, selected) : [];
  const patchPhase = (index: number, patch: Partial<PhenologyProfile['phases'][number]>) =>
    setDraft((current) => ({ ...current, phases: current.phases.map((phase, i) => index === i ? { ...phase, ...patch } : phase) }));

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const next = { ...draft, id: draft.id || crypto.randomUUID(), crop: draft.crop.trim(), region: rhaName(draft.region) || draft.region.trim(),
        phases: draft.phases.map((phase) => ({ ...phase, name: phase.name.trim() })) };
      next.example = Boolean(reference && JSON.stringify(next.phases) === JSON.stringify(reference.phases));
      validPhenologyProfile(next, profiles);
      const updated = selected ? profiles.map((item) => item.id === next.id ? next : item) : [...profiles, next];
      localStorage.setItem(phenologyStorageKey, JSON.stringify(updated));
      setProfiles(updated); setDraft(next); setError(false); setMessage('Perfil salvo. Ele fica disponível nos croquis do mesmo RHA.');
    } catch (cause) { setError(true); setMessage(cause instanceof Error ? cause.message : 'Não foi possível salvar o perfil.'); }
  }

  return <section className="card phenology-workspace">
    <form className="phenology-form" onSubmit={save}>
      <h2>Ciclo fenológico por RHA</h2>
      <label>Perfil<select value={draft.id} onChange={(event) => { setDraft(profiles.find((item) => item.id === event.target.value) ?? blank()); setMessage(''); }}>
        <option value="">Novo perfil</option>
        {profiles.map((item) => <option key={item.id} value={item.id}>{item.crop} · {item.region}</option>)}
      </select></label>
      <div className="phenology-fields">
        <label>Cultura<input value={draft.crop} required maxLength={80} list="phenology-crop-list" onChange={(event) => setDraft({ ...draft, crop: event.target.value })} /></label>
        <datalist id="phenology-crop-list"><option value="Trigo" /><option value="Milho" /><option value="Soja" /></datalist>
        <label>Região homogênea de adaptação<select value={rhaName(draft.region) || draft.region} required onChange={(event) => setDraft({ ...draft, region: event.target.value })}>
          <option value="">Selecione o RHA</option>
          {rhas.map(({ code, label }) => <option key={code} value={label}>{label}</option>)}
          {draft.region && !rhaName(draft.region) && <option value={draft.region}>{draft.region} · perfil anterior</option>}
        </select></label>
      </div>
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
      </tbody></table> : <p>Salve um perfil e informe a semeadura para calcular as datas.</p>}
    </div>
  </section>;
}
