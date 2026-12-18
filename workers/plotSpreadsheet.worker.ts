import { readExcelWorkbook } from '../lib/readExcelWorkbook';
import { spreadsheetText } from '../lib/plantingImport';
import { parsePlotCsv } from '../lib/plotCsv';
import { normalizePlotId, normalizeSpreadsheetHeader, plotHeaderNames, trialHeaderNames, plotLookup, type PlotJoinTarget } from '../lib/plotDataLink';
import type { PlotSpreadsheetResult } from '../lib/plotSpreadsheetClient';

type RequestMessage = { buffer: ArrayBuffer; targets: PlotJoinTarget[]; fileName: string };
type WorkerMessage = { type: 'progress'; processed: number; total: number } | ({ type: 'complete' } & PlotSpreadsheetResult) | { type: 'error'; message: string };
const workerScope = globalThis as unknown as { onmessage: ((event: MessageEvent<RequestMessage>) => void) | null; postMessage: (message: WorkerMessage) => void };

async function readPlotFile({ buffer, fileName }: RequestMessage) {
  if (/\.csv$/i.test(fileName)) {
    const rows = parsePlotCsv(buffer);
    return { sheetName: '', rowCount: rows.length, readRow: (number: number) => rows[number - 1] ?? [] };
  }
  if (!/\.(xlsx|xlsm)$/i.test(fileName)) throw new Error('Selecione um arquivo CSV ou XLSX.');
  const workbook = await readExcelWorkbook(buffer);
  const sheets = workbook.worksheets.filter((sheet) => sheet.state === 'visible');
  const sheet = sheets.find((item) => {
    const header = item.getRow(1);
    return header.cellCount <= 500 && Array.from({ length: header.cellCount }, (_, i) =>
      normalizeSpreadsheetHeader(spreadsheetText(header.getCell(i + 1)))).some((name) => plotHeaderNames.includes(name));
  }) ?? sheets.find((item) => item.actualRowCount > 0) ?? sheets[0];
  if (!sheet) throw new Error('A planilha de controle não possui abas visíveis.');
  const width = sheet.getRow(1).cellCount;
  if (width > 500) throw new Error('A aba tem mais de 500 colunas.');
  return { sheetName: sheet.name, rowCount: sheet.rowCount, readRow: (number: number) => {
    const row = sheet.findRow(number);
    return row?.hasValues ? Array.from({ length: width }, (_, i) => spreadsheetText(row.getCell(i + 1))) : [];
  } };
}

workerScope.onmessage = async (event) => {
  try {
    if (!event.data.targets.length) throw new Error('O croqui não tem PlotIDs para vincular.');
    const { sheetName, rowCount, readRow } = await readPlotFile(event.data);
    if (rowCount > 250001) throw new Error('O arquivo ultrapassa 250.000 linhas de dados. Divida-o em arquivos menores.');
    const rawHeaders = readRow(1);
    const normalized = rawHeaders.map(normalizeSpreadsheetHeader);
    const column = (...names: string[]) => names.reduce((found, name) => found < 0 ? normalized.indexOf(name) : found, -1);
    const plotColumn = column(...plotHeaderNames);
    if (plotColumn < 0) throw new Error('Inclua uma coluna PlotID (ou Trat) na primeira linha do arquivo.');
    const trialColumn = column(...trialHeaderNames);
    const rowColumn = column('row', 'linha');
    const colColumn = column('col', 'coluna');
    const used = new Set<string>();
    const headers = rawHeaders.map((header, i) => {
      const name = header || 'Coluna ' + (i + 1);
      let label = name, suffix = 2;
      while (used.has(label)) label = name + ' (' + suffix++ + ')';
      used.add(label);
      return label;
    });
    const matchPlot = plotLookup(event.data.targets);
    const records = new Map<string, Record<string, string>>();
    const trials = new Map<string, string>();
    let totalRows = 0, matchedRows = 0, unmatchedRows = 0, ambiguousRows = 0, duplicateRows = 0;
    for (let rowNumber = 2; rowNumber <= rowCount; rowNumber += 1) {
      const row = readRow(rowNumber);
      if (rowNumber % 2000 === 0) workerScope.postMessage({ type: 'progress', processed: rowNumber, total: rowCount });
      const plotId = row[plotColumn];
      if (!plotId) continue;
      totalRows += 1;
      const trial = row[trialColumn]?.trim().replace(/\s+/g, ' ');
      const { key, ambiguous } = matchPlot(plotId, trial, row[rowColumn], row[colColumn], true);
      if (ambiguous) { ambiguousRows += 1; continue; }
      if (!key) { unmatchedRows += 1; continue; }
      if (trial) {
        const priorTrial = trials.get(key);
        if (priorTrial && normalizePlotId(priorTrial) !== normalizePlotId(trial)) {
          throw new Error('O PlotID ' + plotId + ' foi associado a dois ensaios diferentes. Confira o registro ' + rowNumber + '.');
        }
        trials.set(key, trial);
      }
      matchedRows += 1;
      const values = Object.fromEntries(headers.flatMap((header, i) => row[i] ? [[header, row[i]]] : []));
      const previous = records.get(key);
      if (previous) duplicateRows += 1;
      records.set(key, { ...previous, ...values });
    }
    workerScope.postMessage({ type: 'complete', records: Object.fromEntries(records), trialsByCell: Object.fromEntries(trials),
      totalRows, matchedRows, unmatchedRows, ambiguousRows, duplicateRows, fileName: event.data.fileName, sheetName });
  } catch (error) {
    workerScope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Não foi possível ler o arquivo de parcelas.' });
  }
};
