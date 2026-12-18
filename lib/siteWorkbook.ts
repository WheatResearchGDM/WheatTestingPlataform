import type { CellValue, Workbook, Worksheet } from 'exceljs';
import type { LayoutSnapshot } from '../domain/layout';
import type { Activity, NetworkLocation, PlannedActivity, Trial } from '../domain/types';
import { downloadFile } from './fileDownload';
import { actualSowingDate } from './fieldStatus';
import { layoutGridBounds, plotGridRectangle } from './layoutGeometry';
import { planColumns, planRow, managementId, visitColumns, visitRow, type ManagementEdits } from './managementRecords';
import { getMapFolderId, getMapFolderName } from './mapFolders';
import { occurrenceRows } from './mapOccurrences';
import { meanQuality, type NetworkMetric, type NetworkSummary } from './networkSummary';
import { spreadsheetText } from './plantingImport';
import { readExcelWorkbook } from './readExcelWorkbook';
import { lastPlotColumn, plotCellKey } from './plotIdentity';
import { plotSpreadsheetInfo } from './plotSpreadsheetApply';
import { rhaName } from './rha';
import { displayTrialCode } from './trialCode';
import { defaultTrialMapColor } from './trialMapColors';

function addSheet(book: Workbook, name: string, columns: string[]) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map((key) => ({ key, header: key, width: /resumo|observa|descri|agravante/.test(key) ? 44 : Math.max(14, Math.min(32, key.length + 3)) }));
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF174B38' } };
  sheet.autoFilter = { from: 'A1', to: { row: 1, column: columns.length } };
  return sheet;
}

function append(sheet: Worksheet, values: CellValue[]) {
  const row = sheet.getRow(sheet.rowCount + 1);
  values.forEach((value, i) => { if (value !== undefined && value !== null) row.getCell(i + 1).value = value; });
  return row;
}

async function writeWorkbook(book: Workbook, name: string) {
  const bytes = await book.xlsx.writeBuffer();
  const safe = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '_');
  downloadFile(safe + '.xlsx', new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}

function addVisits(book: Workbook, schedule: PlannedActivity[], records: Activity[], trials: Trial[]) {
  const codes = new Map(trials.map((trial) => [trial.id, displayTrialCode(trial)]));
  const planning = addSheet(book, 'Planejamento', planColumns);
  for (const plan of schedule) planning.addRow(planRow(plan, codes.get(plan.trialId)));
  const field = addSheet(book, 'Registro de campo', visitColumns);
  const operations = addSheet(book, 'Registro operacional', visitColumns);
  for (const record of records) (record.stream === 'operational' ? operations : field).addRow(visitRow(record, codes.get(record.trial)));
}

function addTrialSheet(book: Workbook, trials: Trial[], plans: PlannedActivity[], records: Activity[]) {
  const sheet = addSheet(book, 'Ensaios', ['ensaio_codigo', 'ensaio', 'mapa_id', 'campo', 'grupo', 'parcelas', 'semeadura_prevista', 'semeadura_realizada', 'responsavel', 'ensaio_id_interno']);
  for (const trial of trials) append(sheet, [displayTrialCode(trial), trial.name, trial.mapId, trial.fieldName, trial.subtype || trial.type,
    trial.plots, trial.sowing, actualSowingDate(trial, records, plans), trial.owner, trial.id]);
}

function chartImage(snapshot: LayoutSnapshot, colors: Map<string, string>) {
  const plots = snapshot.plots ?? [];
  if (typeof document === 'undefined' || !plots.length) return null;
  const bounds = layoutGridBounds(plots, snapshot.settings?.gridBounds);
  const settings = snapshot.settings ?? {};
  const grid = { maxRow: bounds.row, maxCol: bounds.col, plotLength: settings.plotLength ?? 1, plotWidth: settings.plotWidth ?? 6,
    gapLength: settings.gapLength ?? .1, gapWidth: settings.gapWidth ?? 0, flipX: settings.flipX, flipY: settings.flipY };
  const w = bounds.col * (grid.plotLength + grid.gapLength) - grid.gapLength;
  const h = bounds.row * (grid.plotWidth + grid.gapWidth) - grid.gapWidth;
  const angle = (settings.rotation ?? 0) * Math.PI / 180;
  const sin = Math.abs(Math.sin(angle)), cos = Math.abs(Math.cos(angle));
  const scale = Math.min(920 / (w * cos + h * sin), 520 / (w * sin + h * cos));
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 560;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#edf3ed'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(480, 280); ctx.scale(scale, -scale); ctx.rotate(angle); ctx.translate(-w / 2, -h / 2);
  for (const plot of plots) {
    const rect = plotGridRectangle(plot, grid);
    ctx.fillStyle = colors.get(plot.allocationId ?? plot.trialId) ?? '#a1aba5';
    ctx.fillRect(rect.x, rect.y, rect.length, grid.plotWidth);
  }
  return canvas.toDataURL('image/png');
}

export type WorkbookScope = { harvestId: string; harvestName: string; location: NetworkLocation; trials: Trial[]; schedule: PlannedActivity[]; records: Activity[] };
type MapScope = WorkbookScope & { snapshot: LayoutSnapshot };

export async function buildCroquiWorkbook({ harvestId, harvestName, location, trials, schedule, records, snapshot }: MapScope) {
  if (!snapshot.plots?.length) throw new Error('O croqui completo precisa estar carregado neste navegador.');
  const { Workbook } = await import('exceljs');
  const book = new Workbook();
  const mapId = getMapFolderId(snapshot);
  const colors = new Map((snapshot.allocations ?? []).map((item) => [item.id, item.color || defaultTrialMapColor({ name: item.name }) || '#468456']));
  colors.set('PULV', '#313131'); colors.set('LNX', '#d7b229');
  const info = addSheet(book, 'Identificação', [...managementId, 'safra', 'programa', 'local', 'municipio', 'rha', 'croqui', 'tipo', 'arquivo_origem', 'semeadura_prevista', 'latitude', 'longitude', 'parcelas']);
  append(info, [harvestId, location.id, mapId, 1, harvestName, location.program, location.name, location.city,
    rhaName(location.rha) || rhaName(location.region) || rhaName(snapshot.metadata?.rha), getMapFolderName(snapshot), snapshot.metadata?.areaType,
    snapshot.fileName, snapshot.metadata?.plannedSowingDate, snapshot.settings?.center?.[0] ?? location.lat,
    snapshot.settings?.center?.[1] ?? location.lng, trials.reduce((sum, trial) => sum + trial.plots, 0)]);
  const help = book.addWorksheet('Instruções');
  help.getColumn(1).width = 108;
  [
    'Importe este XLSX no mesmo croqui, na área Registros e planejamento.',
    'Edite datas previstas, responsável, nome da atividade e observações no Planejamento. Visitas concluídas preservam seus dados.',
    'Edite ou acrescente registros nas abas Registro de campo e Registro operacional. Para uma nova visita, deixe registro_id em branco.',
    'Mantenha a identificação, os códigos de ensaio e os códigos das visitas existentes. O campo visita_codigo é opcional em uma visita avulsa.',
    'A aba Reportes compartilhados é de consulta. Atualize o registro no croqui onde ele foi criado.',
    'Use a aba Parcelas no importador de CSV ou XLSX de parcelas para atualizar genótipo, pedigree e observações.',
    'Para editar a geometria ou trocar a grade de plantio, abra Editar croqui.',
  ].forEach((message) => { const row = append(help, [message]); row.height = 32; row.alignment = { wrapText: true, vertical: 'middle' }; });
  const grid = book.addWorksheet('Croqui de campo');
  const parcels = addSheet(book, 'Parcelas', ['PlotID', 'Ensaio', 'ROW', 'COL', 'Genótipo', 'Pedigree', 'Observações', 'COL final']);
  parcels.getColumn(1).numFmt = '@';
  const fieldsSheet = addSheet(book, 'Dados vinculados', ['PlotID', 'Ensaio', 'ROW', 'COL', 'Campo', 'Valor']);
  const names = new Map((snapshot.allocations ?? []).map((item) => [item.id, item.name]));
  const gridBounds = layoutGridBounds(snapshot.plots);
  const gridSupported = gridBounds.col <= 16384 && gridBounds.row <= 1048576;
  if (!gridSupported) append(grid, ['A grade excede as dimensões do Excel. As coordenadas estão na aba Parcelas.']);
  for (const plot of snapshot.plots) {
    const id = plot.allocationId ?? plot.trialId;
    const name = names.get(id) ?? snapshot.settings?.trialLabels?.[id] ?? '';
    if (gridSupported) {
      for (let col = plot.col; col <= lastPlotColumn(plot); col += 1) {
        const cell = grid.getCell(gridBounds.row - plot.row + 1, col); cell.value = plot.plotId;
        const color = colors.get(id);
        if (color && /^#[0-9a-f]{6}$/i.test(color)) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + color.slice(1).toUpperCase() } };
      }
    }
    const { fields } = plotSpreadsheetInfo(snapshot.plotHistory?.[plotCellKey(plot)]);
    const observation = fields.find(([field]) => /^observa(ções|ção)$/i.test(field))?.[1] ?? '';
    append(parcels, [plot.plotId, name, plot.row, plot.col, plot.genotype, plot.genealogy, observation, lastPlotColumn(plot)]);
    for (const [key, value] of fields) append(fieldsSheet, [plot.plotId, name, plot.row, plot.col, key, value]);
  }
  const image = book.addWorksheet('Imagem do croqui');
  append(image, ['Croqui salvo · ' + getMapFolderName(snapshot)]);
  append(image, ['Representação georreferenciada das parcelas e cores dos ensaios, com a rotação do mapa salvo.']);
  const png = chartImage(snapshot, colors);
  if (png) image.addImage(book.addImage({ base64: png, extension: 'png' }), { tl: { col: 0, row: 3 }, ext: { width: 960, height: 560 } });
  image.getColumn(1).width = 42;
  image.getColumn(2).width = 22;
  image.getColumn(1).header = 'Legenda e imagem';
  image.getCell('A36').value = 'Ensaio';
  image.getCell('B36').value = 'Cor no mapa';
  for (const [id, label] of names) {
    const color = colors.get(id);
    const row = append(image, [label, color]);
    if (color && /^#[0-9a-f]{6}$/i.test(color)) row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + color.slice(1).toUpperCase() } };
  }
  addTrialSheet(book, trials, schedule, records);
  const ownIds = new Set(trials.map((trial) => trial.id));
  addVisits(book, schedule, records.filter((record) => ownIds.has(record.trial)), trials);
  const localRecords = addSheet(book, 'Reportes compartilhados', visitColumns);
  for (const record of records.filter((item) => !ownIds.has(item.trial))) localRecords.addRow(visitRow(record));
  const fullRecords = addSheet(book, 'Detalhes dos registros', ['registro_id', 'campo', 'valor']);
  for (const record of records) {
    for (const [key, value] of Object.entries(record.details ?? {})) append(fullRecords, [String(record.id), key, value]);
    for (const name of record.photos ?? []) append(fullRecords, [String(record.id), 'foto', name]);
  }
  const occurrences = addSheet(book, 'Ocorrências', ['Abrangência', 'Ensaio', 'PlotID', 'ROW', 'COL', 'Data', 'Tipo', 'Descrição', 'Genótipo substituto']);
  for (const row of occurrenceRows(snapshot).history) append(occurrences, row);
  return book;
}

export async function exportCroquiWorkbook(scope: MapScope) {
  await writeWorkbook(await buildCroquiWorkbook(scope), scope.location.id + '_' + getMapFolderName(scope.snapshot));
}

const summaryColumns = ['codigo', 'nome', 'locais', 'croquis', 'ensaios', 'parcelas', 'ensaios_semeados', 'visitas_previstas', 'visitas_concluidas', 'registros', 'agravantes', 'qualidade_geral', 'ensaios_com_nota_registrada'];
const metricRow = (row: NetworkMetric): CellValue[] => [row.id, row.name, row.locations, row.maps, row.trials, row.plots, row.planted,
  row.planned, row.completed, row.records, row.alerts, meanQuality(row), row.measured];

export async function exportNetworkWorkbook(summary: NetworkSummary, harvestName: string, program?: string) {
  const { Workbook } = await import('exceljs');
  const book = new Workbook();
  const selected = program && summary.programs.find((row) => row.id === program);
  if (program && !selected) throw new Error('Este programa ainda não tem locais cadastrados.');
  const overall = addSheet(book, program ? 'Programa' : 'Brasil', summaryColumns);
  append(overall, metricRow(selected || summary.country));
  if (!program) {
    const programs = addSheet(book, 'Programas', summaryColumns);
    for (const row of summary.programs) append(programs, metricRow(row));
  }
  const locations = addSheet(book, 'Locais', ['programa', ...summaryColumns]);
  for (const row of summary.sites.filter((row) => !program || row.program === program)) append(locations, [row.program, ...metricRow(row)]);
  const maps = addSheet(book, 'Croquis', ['programa', 'local_codigo', ...summaryColumns]);
  for (const row of summary.maps.filter((row) => !program || row.program === program)) append(maps, [row.program, row.locationId, ...metricRow(row)]);
  await writeWorkbook(book, harvestName + '_' + (program || 'Brasil') + '_resumo');
}

export async function exportSiteWorkbook(scope: WorkbookScope, summary: NetworkSummary, folders: LayoutSnapshot[]) {
  const { Workbook } = await import('exceljs');
  const book = new Workbook();
  const { location, trials, schedule, records } = scope;
  const identification = addSheet(book, 'Identificação', managementId);
  append(identification, [scope.harvestId, location.id, 'LOCAL', 1]);
  const info = addSheet(book, 'Local', ['safra', 'programa', 'local_codigo', 'local', 'municipio', 'rha', 'latitude', 'longitude']);
  append(info, [scope.harvestName, location.program, location.id, location.name, location.city, rhaName(location.rha ?? location.region), location.lat, location.lng]);
  const siteSummary = addSheet(book, 'Resumo', summaryColumns);
  const metric = summary.sites.find((row) => row.id === location.id);
  if (metric) append(siteSummary, metricRow(metric));
  const maps = addSheet(book, 'Croquis', [...summaryColumns, 'arquivo_origem']);
  const found = new Set<string>();
  for (const row of summary.maps.filter((row) => row.locationId === location.id)) {
    const folder = folders.find((snapshot) => getMapFolderId(snapshot) === row.id);
    if (folder) found.add(row.id);
    append(maps, [...metricRow(row), folder?.fileName]);
  }
  for (const map of folders.filter((item) => !found.has(getMapFolderId(item)))) append(maps, [getMapFolderId(map), getMapFolderName(map)]);
  addTrialSheet(book, trials, schedule, records);
  const ids = new Set(trials.filter((trial) => trial.mapId).map((trial) => trial.id));
  addVisits(book, schedule.filter((plan) => ids.has(plan.trialId)), records.filter((record) => ids.has(record.trial)), trials);
  const codes = new Map(trials.map((trial) => [trial.id, displayTrialCode(trial)]));
  const otherRecords = addSheet(book, 'Registros sem croqui', visitColumns);
  for (const record of records.filter((item) => !ids.has(item.trial))) otherRecords.addRow(visitRow(record, codes.get(record.trial)));
  const otherPlans = addSheet(book, 'Planejamento sem croqui', planColumns);
  for (const plan of schedule.filter((item) => !ids.has(item.trialId))) otherPlans.addRow(planRow(plan, codes.get(plan.trialId)));
  await writeWorkbook(book, location.id + '_gerenciamento');
}

function readRows(sheet: Worksheet | undefined, columns: string[], optional: string[] = []) {
  if (!sheet) return [];
  if (sheet.rowCount > 100001) throw new Error('A aba ' + sheet.name + ' ultrapassa 100.000 registros.');
  const header = sheet.getRow(1);
  const positions = columns.map((key) => {
    const matches = Array.from({ length: header.cellCount }, (_, index) => index + 1)
      .filter((index) => spreadsheetText(header.getCell(index)).toLowerCase() === key);
    if (!matches.length && optional.includes(key)) return 0;
    if (matches.length !== 1) throw new Error('Confira a coluna ' + key + ' na aba ' + sheet.name + '.');
    return matches[0];
  });
  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const fields = positions.map((col) => col ? spreadsheetText(row.getCell(col)) : '');
    if (fields.some(Boolean)) rows.push(Object.fromEntries(columns.map((key, i) => [key, fields[i]])));
  });
  return rows;
}

export async function readCroquiWorkbook(file: Pick<File, 'name' | 'arrayBuffer'>, key: { harvestId: string; locationId: string; mapId: string }): Promise<ManagementEdits> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Selecione o XLSX exportado para este croqui.');
  const book = await readExcelWorkbook(await file.arrayBuffer());
  const [info] = readRows(book.getWorksheet('Identificação'), managementId);
  if (info?.versao !== '1' || info.safra_id !== key.harvestId || info.local_codigo !== key.locationId || info.mapa_id !== key.mapId) {
    throw new Error('O arquivo pertence a outro croqui, local ou safra.');
  }
  const plans = readRows(book.getWorksheet('Planejamento'), planColumns, ['ensaio_id_interno']);
  const visits: ManagementEdits['visits'] = [
    ...readRows(book.getWorksheet('Registro de campo'), visitColumns, ['data_plantio', 'ensaio_id_interno']).map((row) => ({ row, stream: 'field' as const })),
    ...readRows(book.getWorksheet('Registro operacional'), visitColumns, ['data_plantio', 'ensaio_id_interno']).map((row) => ({ row, stream: 'operational' as const })),
  ];
  if (!plans.length && !visits.length) throw new Error('A planilha está sem registros ou planejamento para atualizar.');
  return { plans, visits };
}
