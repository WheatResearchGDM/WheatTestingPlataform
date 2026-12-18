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

const runs = book.addWorksheet('Sequências');
for (const at of ['A1','B1','C1','E1','F1','A2','B2']) runs.getCell(at).value = '001';
runs.getCell('D2').value = '010'; runs.getCell('E2').value = '001'; runs.getCell('F2').value = '1';
runs.mergeCells('G1:H1'); runs.getCell('G1').value = '005';
const grouped = parsePlantingSheet(runs, () => undefined);
assert.deepEqual(Array.from(grouped, (plot) => [plot.plotId, plot.row, plot.col, plot.colSpan ?? 1]), [
  ['001', 2, 1, 3], ['001', 2, 5, 2], ['005', 2, 7, 2], ['001', 1, 1, 2],
  ['010', 1, 4, 1], ['001', 1, 5, 1], ['1', 1, 6, 1],
]);
const { buildPlotTemplate } = load('lib/plotTemplate.ts');
(async () => {
  const bytes = await buildPlotTemplate({ plots: grouped });
  const exported = new Workbook(); await exported.xlsx.load(bytes);
  const template = exported.getWorksheet('Plots');
  assert.equal(template.rowCount, grouped.length + 1);
  assert.equal(template.getCell('A2').value, '001');
  assert.equal(template.getCell('D2').value, 1);
  console.log('Only horizontal runs are grouped, and each grouped plot exports once.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
