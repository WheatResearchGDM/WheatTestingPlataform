import { spreadsheetText } from './plantingImport';
import { parsePlotCsv } from './plotCsv';

export type SheetRow = Record<string, string>;
export const unifiedColumns = ['local_codigo', 'local_nome', 'ensaio_codigo', 'ensaio_nome', 'visita_codigo'];
const unifiedSheet = 'Planejamento Unificado';
const clean = (value: unknown) => String(value ?? '').trim();
const normalized = (value: string) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const columnName = (value: string) => normalized(value).replace(/[\s-]+/g, '_').replace(/^plot_id$/, 'plotid');

export async function readManagementSheet(file: Pick<File, 'name' | 'arrayBuffer'>, dataset: string, required: string[]) {
  const isCsv = /\.csv$/i.test(file.name);
  if (!isCsv && !/\.(xlsx|xlsm)$/i.test(file.name)) throw new Error('Selecione um arquivo CSV ou XLSX. Converta arquivos .xls no Excel antes de importar.');
  const buffer = await file.arrayBuffer();
  let matrix: string[][];
  const containsHeaders = (row: string[]) => {
    const names = new Set(row.map(columnName));
    return required.every((header) => names.has(header));
  };
  if (isCsv) matrix = parsePlotCsv(buffer);
  else {
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer);
    const sheets = workbook.worksheets.filter((sheet) => sheet.state === 'visible');
    const name = normalized(dataset);
    const labeled = (label: string) => normalized(label).includes(name) || (dataset === unifiedSheet && normalized(label) === 'gestao da safra');
    sheets.sort((a, b) => Number(labeled(b.name)) - Number(labeled(a.name)));
    const sheet = sheets.find((item) => {
      for (let row = 1; row <= Math.min(item.rowCount, 25); row += 1) {
        const cells = item.getRow(row);
        if (cells.cellCount <= 500 && containsHeaders(Array.from({ length: cells.cellCount }, (_, i) => spreadsheetText(cells.getCell(i + 1))))) return true;
      }
      return false;
    }) ?? sheets[0];
    if (!sheet) throw new Error('O Excel não contém abas visíveis.');
    if (sheet.rowCount > 250001) throw new Error('A planilha ultrapassa 250.000 linhas de dados. Divida o arquivo em partes menores.');
    matrix = [];
    sheet.eachRow((row) => {
      if (row.cellCount > 500) throw new Error('A planilha ultrapassa 500 colunas.');
      matrix.push(Array.from({ length: row.cellCount }, (_, i) => spreadsheetText(row.getCell(i + 1))));
    });
  }
  const headerIndex = matrix.slice(0, 25).findIndex(containsHeaders);
  const headers = (matrix[Math.max(headerIndex, 0)] ?? []).map(columnName);
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length) throw new Error('Colunas ausentes: ' + missing.join(', ') + '.');
  const keys = headers.filter(Boolean);
  if (new Set(keys).size !== keys.length) throw new Error('Há nomes de coluna repetidos no cabeçalho.');
  const rows = matrix.slice(headerIndex + 1).filter((row) => row.some(Boolean))
    .map((row) => Object.fromEntries(headers.flatMap((header, i) => header ? [[header, row[i] ?? '']] : [])));
  if (!rows.length) throw new Error('O arquivo tem cabeçalhos, mas está sem registros para importar.');
  return rows;
}

export function spreadsheetDate(value: unknown) {
  const text = clean(value);
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const serial = /^[2-8]\d{4}$/.test(text) ? Number(text) : undefined;
  const date = br ? br[3] + '-' + br[2].padStart(2, '0') + '-' + br[1].padStart(2, '0') :
    serial ? new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10) : text.slice(0, 10);
  const time = Date.parse(date + 'T12:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : '';
}

export function unifiedRowType(row: Record<string, unknown>) {
  const kind = normalized(clean(row.tipo_registro));
  if (kind === 'localidade' || (kind !== 'registro de campo' && !clean(row.ensaio_codigo) && !clean(row.visita_codigo) && !clean(row.data_realizada))) return 'location';
  if (clean(row.visita_codigo)) return 'plan';
  return kind === 'registro de campo' || clean(row.data_realizada) ? 'record' : 'trial';
}

export function validateUnifiedSheet(rows: Record<string, unknown>[]) {
  const errors: string[] = [];
  const visits = new Set<string>();
  const locationsByTrial = new Map<string, string>();
  for (const [index, row] of rows.entries()) {
    const report = (message: string) => { if (errors.length < 12) errors.push('Registro ' + (index + 1) + ': ' + message); };
    const kind = unifiedRowType(row);
    const location = clean(row.local_codigo), trial = clean(row.ensaio_codigo), visit = clean(row.visita_codigo);
    if (!location) report('informe local_codigo.');
    if (kind === 'location' && !clean(row.local_nome)) report('informe local_nome.');
    if (kind === 'plan' && !spreadsheetDate(row.data_prevista)) report('a data prevista deve ser válida.');
    if (kind === 'record' && !spreadsheetDate(row.data_realizada)) report('a data realizada deve ser válida.');
    if (kind === 'plan' && !trial) report('informe ensaio_codigo.');
    for (const field of ['data_semeadura', 'data_semeadura_prevista', 'data_realizada', 'data_fim', 'data_colheita_prevista']) {
      if (clean(row[field]) && !spreadsheetDate(row[field])) report('data inválida em ' + field + '.');
    }
    if (kind === 'plan' && visits.has(visit)) report('código de visita repetido: ' + visit + '.');
    if (kind === 'plan') visits.add(visit);
    if (trial) {
      const previous = locationsByTrial.get(trial);
      if (previous && previous !== location) report('o ensaio ' + trial + ' aponta para mais de um local.');
      locationsByTrial.set(trial, location);
    }
  }
  return errors;
}

export function mergeRows<T>(current: T[], imported: T[], id: (row: T) => string | number) {
  return [...new Map([...current, ...imported].map((row) => [id(row), row])).values()];
}

export function unifiedRowKey(row: Record<string, unknown>) {
  const kind = unifiedRowType(row);
  if (kind === 'plan') return 'plan:' + clean(row.visita_codigo);
  if (kind === 'record') return 'record:' + (clean(row.registro_id) || JSON.stringify([row.local_codigo, row.ensaio_codigo, row.data_realizada, row.atividade_descricao, row.observacoes]));
  if (kind === 'trial') return 'trial:' + clean(row.ensaio_codigo);
  return 'location:' + clean(row.local_codigo);
}

export async function buildManagementWorkbook(headers: string[], rows: Record<string, unknown>[]) {
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Gestão da Safra', { views: [{ state: 'frozen', ySplit: 3, xSplit: 2 }] });
  sheet.columns = headers.map((header) => ({ width: header.includes('observacoes') ? 45 : Math.min(34, Math.max(17, header.length + 3)) }));
  sheet.mergeCells(1, 1, 1, headers.length);
  sheet.mergeCells(2, 1, 2, headers.length);
  sheet.getCell('A1').value = 'FIELD WHEAT TESTING · BASE DE GESTÃO DA SAFRA';
  sheet.getCell('A2').value = 'LOCAIS, ENSAIOS, PLANEJAMENTO E REGISTROS';
  for (const number of [1, 2, 3]) {
    const row = sheet.getRow(number);
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: number === 1 ? 15 : 11 };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: number === 2 ? 'FF2D7656' : 'FF174B38' } };
    row.height = number === 3 ? 24 : 27;
  }
  headers.forEach((header, i) => { sheet.getRow(3).getCell(i + 1).value = header; });
  for (const [index, values] of rows.entries()) {
    const row = sheet.getRow(index + 4);
    headers.forEach((header, i) => {
      const value = values[header];
      if (value === '' || value === null || value === undefined) return;
      row.getCell(i + 1).value = typeof value === 'number' || typeof value === 'boolean' || value instanceof Date ? value : String(value);
    });
  }
  sheet.autoFilter = { from: 'A3', to: { row: 3, column: headers.length } };
  return workbook.xlsx.writeBuffer();
}
