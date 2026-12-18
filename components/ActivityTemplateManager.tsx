'use client';

import { useMemo, useState, type FormEvent } from 'react';
import type { ActivityTemplate, PhenologyVisit, Trial } from '../domain/types';
import { activityCategory, areaCategories, templateApplies, templateTiming, toggleTemplateCategory } from '../lib/activityTemplates';
import { readArray } from '../lib/storage';

const stages: PhenologyVisit[] = ['Semeadura', 'Perfilhamento', 'Alongamento', 'Emborrachamento', 'Espigamento', 'Enchimento de grão', 'Maturidade'];
const streams = [{ id: 'operational', name: 'Registro operacional' }, { id: 'field', name: 'Registro de campo' }] as const;
const blank = (): ActivityTemplate => ({ id: '', name: '', description: '', stream: 'field', stage: 'Perfilhamento', timing: 'fromStage', offset: 0, categories: [], enabled: true });

export default function ActivityTemplateManager({ templates, trials, onChange }: { templates: ActivityTemplate[]; trials: Trial[]; onChange: (templates: ActivityTemplate[]) => number }) {
  const [draft, setDraft] = useState<ActivityTemplate | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const categories = useMemo(() => [...new Map([
    ...areaCategories, ...readArray<string>('field-wheat-area-types-v1'),
    ...templates.flatMap((item) => item.categories), ...trials.map((trial) => trial.areaCategory || trial.subtype || trial.type),
  ].filter((item) => item && item !== '*').map((item) => [activityCategory(item), item])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR')), [templates, trials]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !draft.name.trim() || !Number.isInteger(draft.offset)) return;
    const id = draft.id || crypto.randomUUID();
    const next = { ...draft, id, name: draft.name.trim(), description: draft.description?.trim() };
    try {
      const count = onChange(templates.some((item) => item.id === id) ? templates.map((item) => item.id === id ? next : item) : [...templates, next]);
      setDraft(null); setError(false);
      setMessage(count ? 'Atividade salva. ' + count + (count === 1 ? ' prazo atualizado.' : ' prazos atualizados.') : 'Atividade salva.');
    } catch (cause) {
      setError(true); setMessage(cause instanceof Error ? cause.message : 'Não foi possível salvar a atividade.');
    }
  }

  return <section className="area-activity-workspace">
    <div className="card area-activity-folders"><div className="card-head"><div><h2>Atividades por categoria</h2><p>Marque as atividades que devem entrar no planejamento ao salvar o croqui dessa categoria.</p></div><button type="button" className="primary-button" onClick={() => { setDraft(blank()); setMessage(''); }}>Nova atividade</button></div>
      {message && <p role={error ? 'alert' : 'status'}>{message}</p>}
      {categories.map((category) => <details key={activityCategory(category)} className="area-activity-folder"><summary>{category}<small>{templates.filter((item) => templateApplies(item, category)).length} / {templates.length} atividades</small></summary>
        {streams.map(({ id, name }) => <details key={id} className="area-activity-stream" open><summary>{name}</summary>
          {templates.filter((item) => item.stream === id).map((item) => {
            const { timing, offset } = templateTiming(item);
            const moment = timing === 'fromSowing' ? offset + ' dias após semeadura' : offset === 0 ? item.stage : Math.abs(offset) + (offset < 0 ? ' dias antes de ' : ' dias após ') + item.stage;
            return <div key={item.id} className="area-activity-row"><label><input type="checkbox" checked={templateApplies(item, category)} onChange={(event) => {
              const next = toggleTemplateCategory(item, category, event.target.checked);
              try { onChange(templates.map((template) => template.id === item.id ? next : template)); setMessage(''); }
              catch (cause) { setError(true); setMessage(cause instanceof Error ? cause.message : 'Não foi possível atualizar a categoria.'); }
            }} /><span><b>{item.name}</b><small>{moment}</small></span></label><button type="button" className="secondary-button" aria-label={'Editar ' + item.name + ' em ' + category} onClick={() => { setDraft({ ...item, ...templateTiming(item) }); setMessage(''); }}>Editar</button></div>;
          })}
        </details>)}
      </details>)}
    </div>
    {draft && <form className="card dynamic-field-form" onSubmit={save}><h2>{draft.id ? 'Editar atividade' : 'Nova atividade'}</h2>
      <label>Nome<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>Descrição<textarea rows={4} value={draft.description ?? ''} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
      <label>Registro<select value={draft.stream} onChange={(event) => setDraft({ ...draft, stream: event.target.value as ActivityTemplate['stream'] })}>{streams.map((stream) => <option key={stream.id} value={stream.id}>{stream.name}</option>)}</select></label>
      <label>Fase<select value={draft.stage} onChange={(event) => setDraft({ ...draft, stage: event.target.value as PhenologyVisit })}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
      <label>Contar dias a partir de<select value={draft.timing} onChange={(event) => { const timing = event.target.value as ActivityTemplate['timing']; setDraft({ ...draft, timing, offset: timing === 'fromSowing' ? Math.max(0, draft.offset) : draft.offset }); }}><option value="fromSowing">Data de semeadura</option><option value="fromStage">Início da fase previsto pelo RHA</option></select></label>
      <label>Dias<input type="number" step="1" min={draft.timing === 'fromStage' ? -365 : 0} max="1000" required value={Number.isFinite(draft.offset) ? draft.offset : ''} onChange={(event) => setDraft({ ...draft, offset: event.target.valueAsNumber })} />{draft.timing === 'fromStage' && <small>Use um número negativo para agendar antes da fase.</small>}</label>
      <div className="map-management-actions"><button className="primary-button">Salvar atividade</button><button className="secondary-button" type="button" onClick={() => setDraft(null)}>Cancelar</button></div>
    </form>}
  </section>;
}
