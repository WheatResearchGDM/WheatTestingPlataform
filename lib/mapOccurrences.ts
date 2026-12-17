import type { LayoutSnapshot, PlotHistoryEntry, PlotIssue } from '../domain/layout';
import { getMapFolderName } from './mapFolders';
import { isUtilityId } from './layoutValidation';
import { plotCellKey, plotIssueFor } from './plotIdentity';

const failures = new Set(['Linha entupida', 'Falha de semeadura', 'Parcela perdida']);
const inspected = (kind: string) => failures.has(kind) || kind === 'Sem falha';

export function latestOccurrence(history: PlotHistoryEntry[] = [], predicate: (kind: string) => boolean = () => true): PlotIssue | undefined {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const { source, kind, note, recordedAt, replacementGenotype } = history[index];
    if (source === 'manual' && kind !== 'Upload de dados' && predicate(kind)) return { kind, note, updatedAt: recordedAt, replacementGenotype };
  }
}

export function trialIssuesFor(history: LayoutSnapshot['trialHistory']) {
  return new Map(Object.entries(history ?? {}).map(([id, items]) => [id, latestOccurrence(items)]));
}

export function occurrenceRows(snapshot: LayoutSnapshot) {
  const plots = (snapshot.plots ?? []).filter((plot) => !isUtilityId(plot.plotId));
  const names = new Map((snapshot.allocations ?? []).map((allocation) => [allocation.id, allocation.name]));
  const trialIssues = trialIssuesFor(snapshot.trialHistory);
  const trialFailures = new Map(Object.entries(snapshot.trialHistory ?? {}).map(([id, items]) => [id, latestOccurrence(items, inspected)]));
  const summary: (string | number)[][] = [];
  const history: (string | number)[][] = [];

  for (const plot of plots) {
    const id = plot.allocationId ?? plot.trialId;
    const name = names.get(id) || snapshot.settings?.trialLabels?.[id] || snapshot.metadata?.trialName || 'Sem ensaio';
    const notes = snapshot.plotHistory?.[plotCellKey(plot)] ?? [];
    const direct = plotIssueFor(snapshot.plotIssues ?? {}, plot);
    const inherited = trialFailures.get(id);
    const directFailure = direct && inspected(direct.kind) ? direct : latestOccurrence(notes, inspected);
    const lastFailure = inherited && (!directFailure || inherited.updatedAt > directFailure.updatedAt) ? inherited : directFailure;
    const latest = plotIssueFor(snapshot.plotIssues ?? {}, plot, trialIssues.get(id));
    const failure = lastFailure ? failures.has(lastFailure.kind) ? 'Sim' : 'Não' : 'Sem registro';
    summary.push([name, plot.plotId, plot.row, plot.col, plot.genotype, failure, lastFailure?.updatedAt ?? '',
      latest?.kind ?? '', latest?.note ?? '', latest?.updatedAt ?? '']);
    for (const note of notes) if (note.source === 'manual') {
      history.push(['Parcela', name, plot.plotId, plot.row, plot.col, note.recordedAt, note.kind, note.note, note.replacementGenotype ?? '']);
    }
    if (direct && !notes.some((note) => note.source === 'manual' && note.recordedAt === direct.updatedAt)) {
      history.push(['Parcela', name, plot.plotId, plot.row, plot.col, direct.updatedAt, direct.kind, direct.note, direct.replacementGenotype ?? '']);
    }
  }
  for (const [id, events] of Object.entries(snapshot.trialHistory ?? {})) for (const note of events) {
    history.push(['Ensaio', names.get(id) ?? id, '', '', '', note.recordedAt, note.kind, note.note, note.replacementGenotype ?? '']);
  }
  return { summary, history };
}

export async function downloadOccurrenceWorkbook(snapshot: LayoutSnapshot) {
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  const { summary, history } = occurrenceRows(snapshot);
  const exportSheets = [
    { name: 'Por parcela', headers: ['Ensaio', 'PlotID', 'Linha', 'Coluna', 'Genótipo', 'Falha', 'Data da situação',
      'Ocorrência atual', 'Descrição', 'Data da ocorrência'], rows: summary },
    { name: 'Histórico', headers: ['Abrangência', 'Ensaio', 'PlotID', 'Linha', 'Coluna', 'Data', 'Ocorrência',
      'Descrição', 'Genótipo substituto'], rows: history },
  ];
  for (const { name, headers, rows } of exportSheets) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = headers.map((header) => ({ header, width: header === 'Descrição' ? 52 : Math.max(13, header.length + 4) }));
    rows.forEach((values, index) => {
      const row = sheet.getRow(index + 2);
      values.forEach((value, column) => { row.getCell(column + 1).value = value; });
    });
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = { from: 'A1', to: { row: 1, column: headers.length } };
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'ocorrencias-' + (getMapFolderName(snapshot).replace(/[^\p{L}\p{N}-]+/gu, '-')) + '.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
