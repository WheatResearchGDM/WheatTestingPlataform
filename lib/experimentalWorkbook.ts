import type { Workbook, Worksheet } from 'exceljs';
import type { LayoutPlot, TrialAllocation, WorkbookTask } from '../domain/layout';
import { spreadsheetText } from './plantingImport';

const token = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isSchedule = (sheet: Worksheet) => /^(cronograma|conducao|agenda|schedule|03planejamentomanejosvisitas)/.test(token(sheet.name));

export function readExperimentalWorkbook(workbook: Workbook, selection?: { mapId: string; locationId: string; harvestId: string; hasSavedMap?: boolean }) {
  const plots: LayoutPlot[] = [];
  const groups = new Map<string, TrialAllocation>();
  const cells = new Set<string>();
  const workbookTasks: WorkbookTask[] = [];
  const taskKeys = new Set<string>();
  let dimensions: { length: number; width: number } | undefined;
  const sheets = workbook.worksheets.filter((sheet) => sheet.state === 'visible');
  const master = sheets.find((sheet) => token(sheet.name) === '01croquiparcelas');
  const contract = workbook.getWorksheet('00_Local_Contrato');
  if (contract && selection) {
    const row = contract.getRow(2);
    if (spreadsheetText(row.getCell(2)) !== selection.harvestId || spreadsheetText(row.getCell(3)) !== selection.locationId) {
      throw new Error('O XLSX mestre pertence a outro local ou safra.');
    }
  }
  let sourceMapId = '';
  if (master) {
    let mapColumn: number | undefined;
    master.getRow(1).eachCell((cell, col) => { if (token(spreadsheetText(cell)) === 'mapaid') mapColumn = col; });
    const ids = new Set<string>();
    if (mapColumn) master.eachRow((row, index) => { if (index > 1) { const id = spreadsheetText(row.getCell(mapColumn!)); if (id) ids.add(id); } });
    if (selection && ids.has(selection.mapId)) sourceMapId = selection.mapId;
    else if (ids.size && selection?.hasSavedMap) throw new Error('Este XLSX mestre não contém dados do croqui aberto.');
    else if (ids.size === 1) sourceMapId = [...ids][0];
    else if (ids.size > 1) throw new Error('Abra o croqui correspondente antes de importar o XLSX mestre com vários mapas.');
  }
  const tables = (master ? [master] : sheets).filter((sheet) => !isSchedule(sheet)).flatMap((sheet) => {
    for (let index = 1; index <= Math.min(sheet.rowCount, 20); index++) {
      const columns = new Map<string, number>();
      sheet.getRow(index).eachCell((cell, col) => columns.set(token(spreadsheetText(cell)), col));
      if (columns.has('plotid') && ['row', 'linha', 'col', 'coluna', 'column'].some((key) => columns.has(key))) return [{ sheet, index, columns }];
    }
    return [];
  });
  for (const { sheet, index, columns } of tables) {
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= index) return;
      const get = (...keys: string[]) => {
        const col = keys.map((key) => columns.get(key)).find((value) => value !== undefined);
        return col ? spreadsheetText(row.getCell(col)) : '';
      };
      if (sourceMapId && get('mapaid') !== sourceMapId) return;
      const plotId = get('plotid');
      if (!plotId) return;
      const r = Number(get('row', 'linha')), c = Number(get('col', 'column', 'coluna'));
      if (![r, c].every((value) => Number.isInteger(value) && value >= 1 && value <= 50000)) throw new Error(sheet.name + ': ROW e COL devem ser inteiros positivos. PlotID ' + plotId + '.');
      const cellKey = r + ':' + c;
      if (cells.has(cellKey)) throw new Error('ROW/COL repetidos no mapa: ' + cellKey + '. Use coordenadas de grade únicas entre as abas.');
      if (plots.length >= 50000) throw new Error('Divida o arquivo em mapas de até 50.000 parcelas.');
      cells.add(cellKey);
      const name = get('ensaio', 'layer', 'trial') || sheet.name;
      const id = (master && get('alocacaoid')) || 'xlsx-' + encodeURIComponent(name.toLocaleLowerCase('pt-BR'));
      const length = get('comprimento', 'comprimentom', 'length'), width = get('largura', 'larguram', 'width');
      if (length || width) {
        const size = { length: Number(length.replace(',', '.')), width: Number(width.replace(',', '.')) };
        if (![size.length, size.width].every((value) => Number.isFinite(value) && value > 0)) throw new Error('Informe comprimento e largura positivos para ' + plotId + '.');
        if (dimensions && (dimensions.length !== size.length || dimensions.width !== size.width)) throw new Error('Separe parcelas de dimensões diferentes em croquis distintos.');
        dimensions = size;
      }
      const previous = groups.get(id);
      if (!/PULV|LNX/i.test(plotId)) groups.set(id, { id, name: previous?.name ?? name, code: name, startPlotId: previous?.startPlotId ?? plotId, endPlotId: plotId, color: previous?.color ?? ['#287759', '#2872a5', '#ad633d', '#7952a1'][groups.size % 4], plotCount: (previous?.plotCount ?? 0) + 1 });
      const utility = /PULV/i.test(plotId) ? 'PULV' : /LNX/i.test(plotId) ? 'LNX' : id;
      plots.push({ plotId, row: r, col: c, genotype: get('genotipo', 'genotype'), treatment: get('tratamento', 'treatment', 'trat'), genealogy: get('pedigree', 'genealogia'), block: get('bloco', 'block'), trialId: utility, sourceTrialId: utility, allocationId: utility });
    });
  }
  const readDate = (value: string) => {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
    const iso = match ? match[3] + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0') : value;
    const date = new Date(iso + 'T12:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error('Data de cronograma inválida: ' + value);
    return iso;
  };
  for (const sheet of sheets.filter(isSchedule)) {
    const cols = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, col) => cols.set(token(spreadsheetText(cell)), col));
    if (!cols.has('atividade') || !cols.has('inicio')) throw new Error(sheet.name + ': use os cabeçalhos Atividade e Início.');
    sheet.eachRow((row, index) => {
      if (index === 1) return;
      const get = (key: string) => cols.has(key) ? spreadsheetText(row.getCell(cols.get(key)!)) : '';
      const locationScope = Boolean(master && get('escopo') === 'location');
      if (master && !locationScope && sourceMapId && get('mapaid') !== sourceMapId) return;
      const name = get('atividade');
      if (!name) return;
      const start = readDate(get('inicio')), end = readDate(get('fim') || start);
      if (end < start) throw new Error('Fim anterior ao início em ' + name + '.');
      const trialName = get('ensaio');
      const key = get('tarefaid') || [trialName, name].map(token).join(':');
      if (taskKeys.has(key)) throw new Error('Informe um TarefaID único para atividades repetidas em ' + sheet.name + '.');
      taskKeys.add(key);
      const flux = get('fluxo');
      workbookTasks.push({ key, trialName, name, stage: get('estadio') || name, start, end,
        ...(master && get('tarefaid') ? { existingPlanId: get('tarefaid') } : {}),
        ...(master ? { scope: locationScope ? 'location' : 'trial', owner: get('responsavel'), notes: get('observacoes'), stream: flux === 'field' || flux === 'operational' ? flux : undefined } : {}),
      });
    });
  }
  if (master && !plots.length) throw new Error('A planilha mestre não contém parcelas para este croqui.');
  return { plots, allocations: [...groups.values()], workbookTasks, dimensions, gridSheets: sheets.filter((sheet) => !isSchedule(sheet)) };
}
