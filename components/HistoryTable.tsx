'use client';

import { useMemo, useState } from 'react';
import type { Activity, NetworkLocation, Trial } from '../domain/types';
import { spreadsheetDate } from '../lib/managementSheet';
import { downloadFile } from '../lib/fileDownload';
import { todayIso } from '../lib/dates';
import { displayTrialCode } from '../lib/trialCode';
import { ActivityPhotoGallery } from './ActivityPhotos';

const columns = ['Data do registro', 'Data de plantio', 'Local', 'Ensaio', 'Responsável', 'Registro', 'Atividade', 'Abrangência', 'Resumo', 'Agravante', 'Qualidade'];
const dateLabel = (date: string) => date ? date.split('-').reverse().join('/') : '';

export default function HistoryTable({ records, trials, locations, onNew }: { records: Activity[]; trials: Trial[]; locations: NetworkLocation[]; onNew: () => void }) {
  const [site, setSite] = useState('');
  const [trial, setTrial] = useState('');
  const [owner, setOwner] = useState('');
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const trialIndex = new Map(trials.map((item) => [item.id, item]));
    const siteIndex = new Map(locations.map((item) => [item.id, item.name]));
    return records.map((record) => {
      const entry = trialIndex.get(record.trial);
      const siteId = record.locationId || entry?.locationId || '';
      return { record, siteId, siteName: siteIndex.get(siteId) || siteId, trialName: entry?.name || record.trial, trialCode: entry ? displayTrialCode(entry) : record.trial, date: spreadsheetDate(record.date) };
    }).sort((a, b) => b.date.localeCompare(a.date) || b.record.id - a.record.id);
  }, [records, trials, locations]);
  const labels = (items: Array<[string, string]>) => [...new Map(items.filter(([id]) => id)).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const sites = labels(rows.map((row) => [row.siteId, row.siteName]));
  const experiments = labels(rows.filter((row) => !site || row.siteId === site).map((row) => [row.record.trial, row.trialName + (row.trialCode && row.trialCode !== row.trialName ? ' · ' + row.trialCode : '')]));
  const owners = labels(rows.map(({ record }) => [record.owner, record.owner]));
  const filtered = rows.filter((row) => (!site || row.siteId === site) && (!trial || row.record.trial === trial) && (!owner || row.record.owner === owner));
  function values({ record, siteName, trialName, trialCode, date }: typeof rows[number]) {
    return [dateLabel(date), dateLabel(spreadsheetDate(record.plantingDate)), siteName, trialCode && trialCode !== trialName ? trialName + ' · ' + trialCode : trialName, record.owner, record.stream === 'operational' ? 'Operacional' : 'Campo', record.type, record.scope ?? '', record.notes, record.alertCategory ?? '', record.qualityScore ?? ''];
  }
  function exportHistory() {
    const csvCell = (value: string | number) => {
      const text = String(value);
      return '"' + (/^[\s]*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"';
    };
    const csv = [columns, ...filtered.map(values)].map((row) => row.map(csvCell).join(';')).join('\r\n');
    downloadFile('historico-' + todayIso() + '.csv', new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  }
  return <section className="card history-table-panel"><div className="card-head"><div><h2>Histórico de manejo</h2><p>{filtered.length.toLocaleString('pt-BR')} registros</p></div><div className="local-panel-actions"><button type="button" className="secondary-button" disabled={!filtered.length} onClick={exportHistory}>Exportar CSV</button><button type="button" className="primary-button" onClick={onNew}>Nova atividade</button></div></div>
    <div className="form-grid"><label>Local<select value={site} onChange={(event) => { setSite(event.target.value); setTrial(''); setPage(0); }}><option value="">Todos os locais</option>{sites.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
    <label>Ensaio<select value={trial} onChange={(event) => { setTrial(event.target.value); setPage(0); }}><option value="">Todos os ensaios</option>{experiments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
    <label>Responsável<select value={owner} onChange={(event) => { setOwner(event.target.value); setPage(0); }}><option value="">Todos os responsáveis</option>{owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label></div>
    <div className="plot-control-table-wrap"><table><thead><tr>{columns.map((name) => <th key={name} scope="col">{name}</th>)}<th scope="col">Fotos</th></tr></thead><tbody>
      {filtered.slice(page * 50, (page + 1) * 50).map((row) => <tr key={row.record.id}>{values(row).map((value, index) => <td key={columns[index]}>{value}</td>)}<td>{Boolean(row.record.photoIds?.length) && <details><summary>{row.record.photoIds?.length} foto(s)</summary><ActivityPhotoGallery ids={row.record.photoIds!} /></details>}</td></tr>)}
    </tbody></table>{!filtered.length && <p className="empty-copy">Nenhum registro para estes filtros.</p>}</div>
    {filtered.length > 50 && <div className="local-panel-actions local-pagination"><button className="secondary-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page + 1} de {Math.ceil(filtered.length / 50)}</span><button className="secondary-button" disabled={(page + 1) * 50 >= filtered.length} onClick={() => setPage(page + 1)}>Próxima</button></div>}
  </section>;
}
