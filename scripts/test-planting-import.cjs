const assert = require('node:assert/strict');
const { Workbook } = require('exceljs');
const load = require('./load-typescript.cjs')();
const { parsePlantingSheet, spreadsheetText } = load('lib/plantingImport.ts');
const book = new Workbook(), sheet = book.addWorksheet('Mapa');
sheet.getCell('A1').value = 1; sheet.getCell('A1').numFmt = '000';
sheet.getCell('B1').value = 'PULV'; sheet.getCell('B2').value = 'PULV';
sheet.getCell('C3').value = { formula: '1+1', result: 2 };
sheet.getCell('Z10000').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FF00' } };
const plots = parsePlantingSheet(sheet, () => '#123456');
assert.equal(plots.length, 4); assert.equal(plots[0].plotId, '001'); assert.equal(plots[0].row, 3);
assert.equal(plots.at(-1).plotId, '2'); assert.equal(plots.at(-1).row, 1);
assert.equal(plots[0].excelColor, '#123456'); assert.equal(spreadsheetText(sheet.getCell('A1')), '001');
sheet.getCell('D1').value = '001';
const repeated = parsePlantingSheet(sheet, () => undefined);
assert.equal(repeated.length, 5);
assert.equal(load('lib/plotIdentity.ts').duplicatePlotIds(repeated).join(','), '001');
const merged = book.addWorksheet('Merged blanks');
merged.mergeCells('A1:C1');
merged.getCell('D1').value = 0;
merged.getCell('D1').numFmt = '000';
merged.getCell('A2').value = { formula: '1-1', result: 0 };
merged.getCell('B2').value = { formula: 'IF(1, "", "")', result: '' };
merged.getCell('C2').value = { richText: [{ text: 'TRAT-' }, { text: '02' }] };
assert.throws(() => merged.getCell('B1').text, /toString/, 'reproduce the reported ExcelJS error');
assert.equal(spreadsheetText(merged.getCell('B1')), '');
const safe = parsePlantingSheet(merged, () => undefined);
assert.equal(safe.map((plot) => plot.plotId).join(','), '000,0,TRAT-02');
console.log('Excel import: sparse sheets, formatting outside map, leading zeros, formula results, colors and duplicate validation passed.');

const { readExperimentalWorkbook } = load('lib/experimentalWorkbook.ts');
const { containsParcel } = load('lib/parcelBoundary.ts');
const experimental = new Workbook();
experimental.addWorksheet('VCU P').addRows([
  ['PlotID', 'ROW', 'COL', 'Genótipo', 'Bloco', 'Comprimento', 'Largura'],
  ['001', 1, 1, 'G1', 'B1', 2, 1],
]);
const eyt = experimental.addWorksheet('EYT T SOFT');
eyt.addRows([['PlotID', 'Linha', 'Coluna'], ['001', 1, 2]]);
experimental.addWorksheet('Cronograma').addRows([
  ['TarefaID', 'Ensaio', 'Atividade', 'Início', 'Fim'],
  ['vcu-sow', 'VCU P', 'Semeadura', '02/12/2026', '2026-12-03'],
]);
const preview = readExperimentalWorkbook(experimental);
assert.equal(preview.plots.length, 2);
assert.equal(preview.plots[0].block, 'B1');
assert.equal(preview.allocations.map(({ name }) => name).join(','), 'VCU P,EYT T SOFT');
assert.equal(preview.workbookTasks[0].start, '2026-12-02');
assert.equal(preview.workbookTasks[0].trialName, 'VCU P');
assert.equal(preview.dimensions.length, 2);
const { buildFieldPlanning } = load('lib/fieldPlanning.ts');
const payload = {
  mapId: 'map-1', mapName: 'Campo piloto', fileName: 'piloto.xlsx',
  location: { id: 'PFA3', name: 'PFA3', city: 'Passo Fundo', lat: -28, lng: -52 },
  plannedSowingDate: '2026-12-02', areaType: 'Ensaios', plots: preview.plots,
  allocations: preview.allocations.map((item) => ({ ...item, firstPlotCoordinate: [-28.1, -52.2] })),
  plotIssues: {}, workbookTasks: preview.workbookTasks,
};
const context = { program: 'U', rha: 'RHA_1', harvestName: 'Safra 2026' };
const initial = { locations: [], trials: [], schedule: [], activities: [], source: [], updatedAt: '' };
const snapshot = buildFieldPlanning(payload, initial, [], context);
assert.equal(snapshot.schedule.length, 1);
assert.equal(snapshot.schedule[0].trialId, snapshot.trials[0].id);
assert.equal(snapshot.schedule[0].destination.lat, -28.1);
snapshot.schedule[0].status = 'Concluído';
const reimport = buildFieldPlanning(payload, snapshot, [], context);
assert.equal(reimport.schedule.length, 1);
assert.equal(reimport.schedule[0].status, 'Concluído');
eyt.getCell('C2').value = 1;
assert.throws(() => readExperimentalWorkbook(experimental), /ROW\/COL repetidos/);

const boundary = { type: 'Polygon', coordinates: [
  [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
  [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
] };
assert.ok(containsParcel(boundary, [[1, 1], [2, 1], [2, 2], [1, 2]]));
assert.ok(!containsParcel(boundary, [[-1, 1], [2, 1], [2, 2], [-1, 2]]));
assert.ok(!containsParcel(boundary, [[3, 3], [7, 3], [7, 7], [3, 7]]));
console.log('Experimental workbook, imported agenda, reimport, and parcel boundary checks passed.');
