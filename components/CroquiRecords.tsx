'use client';

import { useState, type FormEvent } from 'react';
import type { Activity, PlannedActivity, Trial } from '../domain/types';
import { stages, visitColumns, visitRow, type ManagementEdits, type VisitEdit } from '../lib/managementRecords';
import { readCroquiWorkbook } from '../lib/siteWorkbook';
import { todayIso } from '../lib/dates';
import { displayTrialCode } from '../lib/trialCode';

type Props = { harvestId: string; locationId: string; mapId: string; trials: Trial[]; records: Activity[]; plans: PlannedActivity[];
  locked: boolean; onSave: (edits: ManagementEdits) => void; onPlanned: (item: PlannedActivity) => void; };

export default function CroquiRecords({ harvestId, locationId, mapId, trials, records, plans, locked, onSave, onPlanned }: Props) {
  const [stream, setStream] = useState<'field' | 'operational'>('field');
  const [editing, setEditing] = useState<Activity | null>(null);
  const [stage, setStage] = useState('Condução');
  const [condition, setCondition] = useState('Executado');
  const [pending, setPending] = useState<ManagementEdits | null>(null);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const trialNames = new Map(trials.map((trial) => [trial.id, trial.name + ' · ' + displayTrialCode(trial)]));
  const matching = records.filter((item) => (item.stream ?? 'field') === stream);
  const draft = editing && visitRow(editing);

  async function load(file?: File) {
    if (!file || locked || reading) return;
    setMessage(null); setPending(null); setReading(true);
    try { setPending(await readCroquiWorkbook(file, { harvestId, locationId, mapId })); }
    catch (error) { setMessage({ text: error instanceof Error ? error.message : 'Não foi possível ler o arquivo.', error: true }); }
    finally { setReading(false); }
  }
  function apply(edits: ManagementEdits) {
    try {
      onSave(edits); setPending(null); setEditing(null); setStage('Condução'); setCondition('Executado');
      setMessage({ text: 'Dados salvos. O croqui, o local e os resumos já refletem os registros.' });
      return true;
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : 'Não foi possível salvar.', error: true }); return false; }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const row = Object.fromEntries(visitColumns.map((key) => [key, String(data.get(key) ?? '')]));
    const visit: VisitEdit = { stream, row };
    if (apply({ visits: [visit], plans: [] })) form.reset();
  }

  return <section className="croqui-registers">
    {trials.length ? <>
      <div className="local-panel-actions">
        <div className="plot-control-tabs"><button type="button" className={stream === 'field' ? 'active' : ''} onClick={() => { setEditing(null); setStage('Condução'); setCondition('Executado'); setStream('field'); }}>Registro de campo</button><button type="button" className={stream === 'operational' ? 'active' : ''} onClick={() => { setEditing(null); setStage('Condução'); setCondition('Executado'); setStream('operational'); }}>Registro operacional</button></div>
        <label className="plot-control-upload"><input type="file" accept=".xlsx" disabled={locked || reading} onChange={(event) => { void load(event.target.files?.[0]); event.currentTarget.value = ''; }} /><span>{reading ? 'Lendo XLSX…' : 'Importar atualizações do XLSX'}</span></label>
      </div>
      {pending && <div className="local-import-review"><p>{pending.visits.length} registros e {pending.plans.length} atividades lidos. A aplicação valida os códigos do croqui e preserva as visitas concluídas.</p><button type="button" className="primary-button" disabled={locked} onClick={() => apply(pending)}>Aplicar atualizações</button><button type="button" className="secondary-button" onClick={() => setPending(null)}>Cancelar</button></div>}
      {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'map-folder-error' : 'folder-export-message'}>{message.text}</p>}
      {!locked && <details className="local-record-form" open={editing ? true : undefined}>
        <summary>{editing ? 'Editar registro ' + editing.id : 'Adicionar visita ou operação'}</summary>
        <form key={stream + ':' + (editing?.id ?? '')} onSubmit={submit}>
          <input type="hidden" name="registro_id" value={editing?.id ?? ''} />
          {draft ? <input type="hidden" name="abrangencia" value={draft.abrangencia} /> : <label>Abrangência<select name="abrangencia"><option>Ensaio específico</option><option>Croqui inteiro</option></select></label>}
          {editing && <input type="hidden" name="visita_codigo" value={draft ? draft.visita_codigo : ''} />}
          <label>Ensaio{editing ? <><span>{trialNames.get(editing.trial)}</span><input type="hidden" name="ensaio_codigo" value={editing.trial} /></> :
            <select name="ensaio_codigo" required>{trials.map((item) => <option key={item.id} value={item.id}>{item.name} · {displayTrialCode(item)}</option>)}</select>}</label>
          <label>Data realizada<input name="data_realizada" type="date" required defaultValue={draft ? draft.data_realizada : todayIso()} /></label>
          <label>Etapa<select name="etapa" value={stage} onChange={(event) => setStage(event.target.value)}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
          <label>{stream === 'field' ? 'Visita' : 'Operação'}<input name="atividade" required defaultValue={draft ? draft.atividade : ''} /></label>
          <label>Responsável<input name="responsavel" defaultValue={draft ? draft.responsavel : ''} /></label>
          {stream === 'operational' && <label>Condição<select name="condicao" value={condition} onChange={(event) => setCondition(event.target.value)}><option>Executado</option><option>Parcialmente executado</option><option>Não executado</option></select></label>}
          {stream === 'operational' && stage === 'Semeadura' && condition !== 'Não executado' && <label>Data efetiva de plantio<input name="data_plantio" type="date" max={todayIso()} required defaultValue={draft?.data_plantio || (editing ? draft?.data_realizada : '')} /></label>}
          {!editing && <label>Vincular ao planejamento<select name="visita_codigo"><option value="">Visita avulsa</option>{plans.filter((item) => item.status !== 'Concluído').map((item) => <option key={item.id} value={item.id}>{item.start} · {item.activity}</option>)}</select></label>}
          <label className="local-form-wide">Resumo do reporte<textarea name="resumo" required rows={2} defaultValue={draft ? draft.resumo : ''} /></label>
          <label>Agravante de qualidade<input name="agravante" defaultValue={draft ? draft.agravante : ''} placeholder="Ex.: falha de implantação" /></label>
          <label>Descrição do agravante<input name="descricao_agravante" defaultValue={draft ? draft.descricao_agravante : ''} /></label>
          <label>PlotIDs afetados<input name="plotids" defaultValue={draft ? draft.plotids : ''} /></label>
          <label>Nota de qualidade (0–100)<input name="nota_qualidade" type="number" min="0" max="100" step="0.1" defaultValue={draft ? draft.nota_qualidade : ''} /></label>
          <label>Penalidade (0–100)<input name="penalidade" type="number" min="0" max="100" step="0.1" defaultValue={draft ? draft.penalidade : ''} /></label>
          <div className="local-form-wide"><button className="primary-button">Salvar registro</button>{editing && <button className="secondary-button" type="button" onClick={() => { setEditing(null); setStage('Condução'); setCondition('Executado'); }}>Cancelar</button>}</div>
        </form>
      </details>}
      <div className="plot-control-table-wrap"><table><thead><tr><th>Data</th><th>Ensaio</th><th>Visita ou operação</th><th>Resumo</th><th>Agravante</th><th>Qualidade</th><th></th></tr></thead><tbody>
        {matching.map((item) => <tr key={item.id}><td>{item.date}</td><td>{item.scope === 'Croqui inteiro' ? item.scope : trialNames.get(item.trial) ?? item.scope ?? item.trial}</td><td>{item.type}</td><td>{item.notes}</td><td>{[item.alertCategory, item.details?.ocorrencia].filter(Boolean).join(' · ')}</td><td>{item.qualityScore ?? '—'}</td><td>{!locked && trialNames.has(item.trial) && <button className="text-action" onClick={() => { setEditing(item); setStage(item.macroStage ?? 'Condução'); setCondition(item.details?.condicao_operacao || 'Executado'); }}>Editar</button>}</td></tr>)}
      </tbody></table>{!matching.length && <p className="empty-copy">Sem registros neste fluxo.</p>}</div>
      <details className="local-plan-list"><summary>Planejamento do croqui ({plans.length})</summary><div className="plot-control-table-wrap"><table><thead><tr><th>Data prevista</th><th>Atividade</th><th>Status</th><th></th></tr></thead><tbody>{plans.map((item) => <tr key={item.id}><td>{item.start}</td><td>{item.activity}</td><td>{item.status}</td><td>{!locked && item.status !== 'Concluído' && <button className="text-action" onClick={() => onPlanned(item)}>Registrar</button>}</td></tr>)}</tbody></table></div></details>
    </> : <p className="empty-copy">Salve o croqui com os ensaios e a data de semeadura para gerar o planejamento.</p>}
  </section>;
}
