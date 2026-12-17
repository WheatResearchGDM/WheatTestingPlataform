import { Workbook } from 'exceljs';
import { spreadsheetText } from '../lib/plantingImport';
import { normalizeSpreadsheetHeader, plotLookup, type PlotJoinTarget } from '../lib/plotDataLink';

type RequestMessage = { buffer: ArrayBuffer; targets: PlotJoinTarget[]; fileName: string };
type WorkerMessage = { type: 'progress'; processed: number; total: number } | { type: 'complete'; records: Record<string, Record<string, string>>; totalRows: number; matchedRows: number; unmatchedRows: number; ambiguousRows: number; duplicateRows: number; fileName: string; sheetName: string } | { type: 'error'; message: string };
const workerScope = globalThis as unknown as { onmessage: ((event: MessageEvent<RequestMessage>) => void) | null; postMessage: (message: WorkerMessage) => void };

workerScope.onmessage = async (event) => {
  try {
    const workbook = new Workbook();
    await workbook.xlsx.load(event.data.buffer);
    const sheet = workbook.worksheets.find((item) => item.state === 'visible' && item.actualRowCount > 0) ?? workbook.worksheets.find((item) => item.state === 'visible');
    if (!sheet) throw new Error('A planilha de controle não possui abas visíveis.');
    const headerRow = sheet.getRow(1);
    if (headerRow.cellCount > 500) throw new Error('A aba tem mais de 500 colunas. Separe as informações em uma aba de controle mais enxuta.');
    const headerValues = (headerRow.values as unknown[]).slice(1);
    const rawHeaders = headerValues.map((_value, index) => spreadsheetText(headerRow.getCell(index + 1)));
    const headers: string[] = [];
    const usedHeaders = new Map<string, number>();
    rawHeaders.forEach((raw, index) => {
      const name = raw || 'Coluna ' + (index + 1);
      const n = (usedHeaders.get(name) ?? 0) + 1; usedHeaders.set(name, n);
      headers.push(n > 1 ? name + ' (' + n + ')' : name);
    });
    const plotColumn = headers.findIndex((header) => ['plotid','plot','trat','treatment','plotname','idparcela','parcela'].includes(normalizeSpreadsheetHeader(header))) + 1;
    if (!plotColumn) throw new Error('Inclua uma coluna PlotID (ou Trat) na primeira linha da aba.');
    const getColumn = (...names: string[]) => headers.findIndex((header) => names.includes(normalizeSpreadsheetHeader(header))) + 1;
    const trialColumn = getColumn('ensaio', 'ensaioid', 'trial', 'trialid', 'codigoensaio');
    const rowColumn = getColumn('row', 'linha');
    const colColumn = getColumn('col', 'coluna');
    if (!event.data.targets.length) throw new Error('O croqui não tem PlotIDs para vincular.');
    const matchPlot = plotLookup(event.data.targets);
    const records = new Map<string, Record<string, string>>();
    let totalRows = 0, matchedRows = 0, unmatchedRows = 0, ambiguousRows = 0, duplicateRows = 0;
    const lastRow = Math.min(sheet.rowCount, 250001);
    if (sheet.rowCount > 250001) throw new Error('A aba ultrapassa 250.000 linhas. Divida a planilha em arquivos menores para concluir o vínculo.');
    for (let rowNumber = 2; rowNumber <= lastRow; rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      if (!row.hasValues) continue;
      const plotId = spreadsheetText(row.getCell(plotColumn));
      if (!plotId) continue;
      totalRows += 1;
      const read = (column: number) => column ? spreadsheetText(row.getCell(column)) : undefined;
      const { key, ambiguous } = matchPlot(plotId, read(trialColumn), read(rowColumn), read(colColumn));
      if (ambiguous) { ambiguousRows += 1; continue; }
      if (!key) { unmatchedRows += 1; continue; }
      matchedRows += 1;
      const values: Record<string, string> = Object.create(null);
      headers.forEach((header, index) => {
        const value = spreadsheetText(row.getCell(index + 1));
        if (value) values[header] = value;
      });
      const previous = records.get(key);
      if (previous) duplicateRows += 1;
      records.set(key, previous ? { ...previous, ...values } : values);
      if (rowNumber % 2000 === 0) {
        workerScope.postMessage({ type: 'progress', processed: rowNumber, total: lastRow });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    workerScope.postMessage({ type: 'complete', records: Object.fromEntries(records), totalRows, matchedRows, unmatchedRows, ambiguousRows, duplicateRows, fileName: event.data.fileName, sheetName: sheet.name });
  } catch (error) {
    workerScope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Não foi possível ler a planilha de controle.' });
  }
};
