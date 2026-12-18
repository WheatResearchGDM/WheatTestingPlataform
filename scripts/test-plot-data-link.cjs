const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { normalizePlotId, normalizeSpreadsheetHeader } = load('lib/plotDataLink.ts');
assert.equal(normalizePlotId(' 000123 '), '000123', 'leading zeros remain part of the PlotID');
assert.equal(normalizePlotId(' plot-a '), 'PLOT-A', 'matching is trimmed and case-insensitive');
assert.equal(normalizePlotId('ＣＸ-１２'), 'CX-12', 'full-width Unicode characters normalize');
assert.equal(normalizeSpreadsheetHeader('Plot ID'), 'plotid');
assert.equal(normalizeSpreadsheetHeader('Genealogía'), 'genealogia');
console.log('PlotID matching normalization passed.');


const { plotLookup } = load('lib/plotDataLink.ts');
const { carryPlotRecords } = load('lib/layoutRevision.ts');
const { occurrenceRows } = load('lib/mapOccurrences.ts');
const { readPhenologyProfiles, phenologyActivityOffset, phenologyCalendar, profileForRha, phaseAtDay } = load('lib/phenology.ts');
const fieldPlots = [
  { plotId: '001', row: 1, col: 1, trialId: 'A', allocationId: 'A', genotype: 'G1' },
  { plotId: '002', row: 1, col: 2, trialId: 'A', allocationId: 'A', genotype: 'G2' },
  { plotId: '001', row: 2, col: 1, trialId: 'B', allocationId: 'B', genotype: 'G3' },
];
const findPlot = plotLookup(fieldPlots.map((plot) => ({ ...plot, key: 'cell:' + plot.row + ':' + plot.col, trialAliases: [plot.trialId] })));
assert.equal(findPlot('001').key, undefined);
assert.equal(findPlot('001').ambiguous, true);
assert.equal(findPlot('001', 'B').key, 'cell:2:1');
assert.equal(findPlot('001', '', '1', '1').key, 'cell:1:1');
assert.equal(findPlot('1').key, undefined, 'numeric IDs without leading zeros do not replace text IDs');

const event = { id: 'field-report', kind: 'Falha de semeadura', note: 'Falha localizada', recordedAt: '2026-06-01T00:00:00Z', source: 'manual' };
const trialEvent = { ...event, id: 'trial-report', kind: 'Observação', note: 'Revisar semeadura', recordedAt: '2026-06-02T00:00:00Z' };
const issues = { 'cell:1:1': { kind: event.kind, note: event.note, updatedAt: event.recordedAt } };
const reports = occurrenceRows({ plots: fieldPlots, plotIssues: issues, plotHistory: { 'cell:1:1': [event] }, trialHistory: { A: [trialEvent] } });
assert.deepEqual(Array.from(reports.summary, (row) => [row[0], row[1], row[5], row[8]]), [
  ['Sem ensaio', '001', 'Sim', 'Revisar semeadura'], ['Sem ensaio', '002', 'Sem registro', 'Revisar semeadura'], ['Sem ensaio', '001', 'Sem registro', ''],
]);
assert.deepEqual(Array.from(reports.history, (row) => row[0]), ['Parcela', 'Ensaio']);
assert.equal(occurrenceRows({ plots: fieldPlots }).summary.length, 3, 'all plots appear without lookup data or notes');

const revised = carryPlotRecords([{ ...fieldPlots[1], row: 3, col: 4, genotype: '' }], fieldPlots, { 'cell:1:2': [event] }, {}, true);
assert.equal(revised.plots[0].genotype, 'G2');
assert.deepEqual(revised.plotHistory['cell:3:4'], [event]);
const profiles = readPhenologyProfiles();
const [south, parana, cerrado] = ['trigo-sul', 'trigo-pr', 'trigo-cerrado'].map((id) => profiles.find((item) => item.id === id));
const { normalizeRha } = load('lib/rha.ts');
assert.equal(normalizeRha('RHA IV'), 'RHA_4');
assert.equal(normalizeRha('RHA II'), 'RHA_2');
assert.equal(normalizeRha('VCU 3'), 'RHA_3');
assert.equal(normalizeRha('Passo Fundo - RS'), undefined);
for (const [rha, heading, maturity] of [['I', 86, 148], ['II', 76, 137], ['III', 67, 121], ['IV', 61, 116]]) {
  const current = profileForRha(profiles, 'RHA ' + rha);
  assert.equal(current.region, 'RHA ' + rha);
  assert.equal(current.crop, 'Trigo');
  assert.equal(phaseAtDay(current, heading), 'Espigamento');
  assert.equal(current.phases.at(-1).day, maturity);
}
const soy = { id: 'soja-4', crop: 'Soja', region: 'RHA IV', phases: [{ name: 'Semeadura', day: 0 }] };
assert.equal(profileForRha([soy, ...profiles], 'RHA_4').crop, 'Trigo');
assert.equal(profileForRha([soy, ...profiles], 'RHA III').region, 'RHA III');
assert.equal(profileForRha([soy, ...profiles], 'Paraná'), undefined);
assert.notEqual(phenologyActivityOffset(south, 'Espigamento', 70), phenologyActivityOffset(cerrado, 'Espigamento', 70));
assert.equal(phenologyActivityOffset(parana, 'Espigamento', 65), 71, 'relative activity offset is preserved');
assert.equal(phenologyCalendar('2026-06-01', south)[1].date, '2026-06-08');
console.log('Scoped reports, regional calendars, and map revisions passed.');

async function roundTripExcel() {
  const { Workbook } = require('exceljs');
  const { applySpreadsheetData, plotSpreadsheetInfo } = require('./load-typescript.cjs')({ crypto: require('node:crypto') })('lib/plotSpreadsheetApply.ts');
  const source = new Workbook();
  source.addWorksheet('Controle').addRows([['PlotID', 'Ensaio', 'Genótipo'], ['001', 'B', 'GEN B'], ['001', '', 'Ambíguo']]);
  let reply;
  const worker = { postMessage(message) { reply = message; } };
  require('./load-typescript.cjs')({ globalThis: worker, TextDecoder, setTimeout })('workers/plotSpreadsheet.worker.ts');
  await worker.onmessage({ data: { buffer: await source.xlsx.writeBuffer(), fileName: 'controle.xlsx',
    targets: fieldPlots.map((plot) => ({ ...plot, key: 'cell:' + plot.row + ':' + plot.col, trialAliases: [plot.trialId] })) } });
  assert.equal(reply.type, 'complete');
  assert.equal(reply.ambiguousRows, 1);
  assert.equal(reply.records['cell:2:1']['Genótipo'], 'GEN B');
  assert.equal(reply.records['cell:1:1'], undefined);

  const csv = '\uFEFFPlotID;Ensaio;ROW;COL;Genótipo;Nota\r\n001;EYT Sul;1;1;G01;"parcela; registrada\r\nem campo"\r\n001;VCU PR;2;1;G03;Outra\r\n002;EYT Sul;;;G02;Regular';
  await worker.onmessage({ data: { buffer: new TextEncoder().encode(csv).buffer, fileName: 'controle.csv',
    targets: fieldPlots.map((plot) => ({ ...plot, key: 'cell:' + plot.row + ':' + plot.col, trialAliases: [plot.trialId] })) } });
  assert.equal(reply.type, 'complete');
  assert.equal(reply.records['cell:1:1'].Nota, 'parcela; registrada\r\nem campo');
  assert.equal(reply.trialsByCell['cell:2:1'], 'VCU PR');
  const imported = applySpreadsheetData({ plots: fieldPlots }, reply);
  assert.equal(imported.groupingChanged, true);
  assert.deepEqual(Array.from(imported.allocations, ({ name, plotCount, endPlotId }) => [name, plotCount, endPlotId]), [['EYT Sul', 2, '002'], ['VCU PR', 1, '001']]);
  assert.equal(imported.plots[0].allocationId, imported.plots[1].allocationId);
  assert.notEqual(imported.plots[0].allocationId, imported.plots[2].allocationId);
  assert.equal(imported.plots[0].genotype, 'G01');
  const moreFields = { ...reply, trialsByCell: {}, records: { 'cell:1:1': { Pedigree: 'P-01' } } };
  const updated = applySpreadsheetData(imported, moreFields);
  const { buildPlotTemplate } = load('lib/plotTemplate.ts');
  const template = new Workbook();
  await template.xlsx.load(await buildPlotTemplate(imported));
  const sheet = template.getWorksheet('Plots');
  assert.equal(sheet.getCell('A2').value, '001');
  assert.equal(sheet.getCell('B2').value, 'EYT Sul');
  assert.equal(sheet.getCell('C4').value, 2);
  assert.equal(sheet.getCell('D4').value, 1);
  assert.equal(sheet.getCell('G1').value, 'Observações');
  assert.equal(sheet.getCell('E2').value, null);
  sheet.getCell('E4').value = 'GEN VCU';
  await worker.onmessage({ data: { buffer: await template.xlsx.writeBuffer(), fileName: 'modelo.xlsx',
    targets: imported.plots.map((plot) => ({ ...plot, key: 'cell:' + plot.row + ':' + plot.col, trialAliases: [] })) } });
  assert.equal(reply.type, 'complete');
  assert.equal(reply.ambiguousRows, 0);
  assert.equal(reply.records['cell:2:1']['Genótipo'], 'GEN VCU');
  assert.equal(applySpreadsheetData(imported, reply).groupingChanged, false);
  assert.equal(updated.groupingChanged, false);
  assert.deepEqual(Array.from(plotSpreadsheetInfo(updated.plotHistory['cell:1:1']).fields, ([key, value]) => [key, value]).slice(-2),
    [['Nota', 'parcela; registrada\r\nem campo'], ['Pedigree', 'P-01']]);

  let blob;
  const browser = {
    Blob,
    URL: { createObjectURL(value) { blob = value; return 'blob:ocorrencias'; }, revokeObjectURL() {} },
    document: { createElement() { return { click() {} }; } },
    setTimeout(callback) { callback(); },
  };
  const { downloadOccurrenceWorkbook } = require('./load-typescript.cjs')(browser)('lib/mapOccurrences.ts');
  await downloadOccurrenceWorkbook({ plots: fieldPlots, trialHistory: { A: [event] }, fileName: 'Croqui', savedAt: '' });
  const exported = new Workbook();
  await exported.xlsx.load(await blob.arrayBuffer());
  const plots = exported.getWorksheet('Por parcela');
  assert.equal(plots.getCell('B2').value, '001');
  assert.equal(plots.getCell('F2').value, 'Sim');
  assert.equal(plots.getCell('F3').value, 'Sim');
  assert.equal(plots.getCell('F4').value, 'Sem registro');
  assert.equal(exported.getWorksheet('Histórico').getCell('A2').value, 'Ensaio');
  console.log('Excel import and occurrence workbook round-trip passed.');
}
roundTripExcel().catch((error) => { console.error(error); process.exitCode = 1; });
