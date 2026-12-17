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
const { readPhenologyProfiles, phenologyActivityOffset, phenologyCalendar } = load('lib/phenology.ts');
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
const [south, parana, cerrado] = readPhenologyProfiles();
assert.notEqual(phenologyActivityOffset(south, 'Espigamento', 70), phenologyActivityOffset(cerrado, 'Espigamento', 70));
assert.equal(phenologyActivityOffset(parana, 'Espigamento', 65), 71, 'relative activity offset is preserved');
assert.equal(phenologyCalendar('2026-06-01', south)[1].date, '2026-06-08');
console.log('Scoped reports, regional calendars, and map revisions passed.');

async function roundTripExcel() {
  const { Workbook } = require('exceljs');
  const source = new Workbook();
  source.addWorksheet('Controle').addRows([['PlotID', 'Ensaio', 'Genótipo'], ['001', 'B', 'GEN B'], ['001', '', 'Ambíguo']]);
  let reply;
  const worker = { postMessage(message) { reply = message; } };
  require('./load-typescript.cjs')({ globalThis: worker, setTimeout })('workers/plotSpreadsheet.worker.ts');
  await worker.onmessage({ data: { buffer: await source.xlsx.writeBuffer(), fileName: 'controle.xlsx',
    targets: fieldPlots.map((plot) => ({ ...plot, key: 'cell:' + plot.row + ':' + plot.col, trialAliases: [plot.trialId] })) } });
  assert.equal(reply.type, 'complete');
  assert.equal(reply.ambiguousRows, 1);
  assert.equal(reply.records['cell:2:1']['Genótipo'], 'GEN B');
  assert.equal(reply.records['cell:1:1'], undefined);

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
