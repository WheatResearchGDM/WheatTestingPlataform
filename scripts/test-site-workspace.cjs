const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const load = require('./load-typescript.cjs')();
const { indexVisiblePlots } = load('lib/visiblePlots.ts');
const { moveLayoutPlot } = load('lib/moveLayoutPlot.ts');
const { plotCellKey } = load('lib/plotIdentity.ts');
const { projectLayoutPlots } = load('lib/layoutGeometry.ts');
const { readExcelWorkbook } = load('lib/readExcelWorkbook.ts');
const { parsePlantingSheet } = load('lib/plantingImport.ts');
const { summarizeNetwork, meanQuality } = load('lib/networkSummary.ts');
const { applyManagementEdits, planRow } = load('lib/managementRecords.ts');
const { actualSowingDate } = load('lib/fieldStatus.ts');
const { profileForRha, readPhenologyProfiles } = load('lib/phenology.ts');
const { harvestSeed } = load('lib/harvestSeed.ts');
const { activityTemplateOffset, templateApplies, toggleTemplateCategory } = load('lib/activityTemplates.ts');
const { buildCroquiWorkbook, readCroquiWorkbook } = load('lib/siteWorkbook.ts');

async function run() {
  const publishedTemplate = readFileSync(join(__dirname, '../public/planejamento-unificado-field-wheat-testing.xlsx'));
  const prefixedBook = await readExcelWorkbook(publishedTemplate);
  assert.ok(prefixedBook.getWorksheet('Planejamento Unificado').rowCount > 1, 'the published template uses namespaced Open XML');
  assert.ok(parsePlantingSheet(prefixedBook.getWorksheet('LEIA-ME'), () => undefined).length > 0);
  const plots = Array.from({ length: 30000 }, (_, i) => ({ plotId: String(i + 1), row: Math.floor(i / 150) + 1, col: i % 150 + 1, trialId: 'test', genotype: '' }));
  const index = indexVisiblePlots(plots, { plotLength: 1, plotWidth: 1, gapLength: 0, gapWidth: 0, flipY: true });
  let visible = 0;
  index.visit(100.1, 30.1, 109.9, 39.9, () => { visible += 1; });
  assert.equal(visible, 100, '30,000 parcel layout visits only the visible viewport cells');
  const grouped = indexVisiblePlots([{ ...plots[0], colSpan: 2 }], { plotLength: 1, plotWidth: 1, gapLength: .25, flipX: true });
  grouped.visit(1.125, .5, 1.125, .5, ({ plot }) => assert.equal(plot.plotId, '1'));
  assert.equal(grouped.width, 2.25);
  const original = [
    { ...plots[0], plotId: 'A', row: 2, col: 1, colSpan: 2 },
    { ...plots[1], plotId: 'B', row: 1, col: 1, colSpan: 2 },
    { ...plots[2], plotId: 'C', row: 1, col: 3 },
  ];
  const startCell = plotCellKey(original[0]), endCell = plotCellKey(original[1]);
  const move = { plots: original, plotHistory: { [startCell]: [{ id: 'history-A' }] }, plotIssues: { [endCell]: { kind: 'Alerta' } },
    key: startCell, row: 1, col: 1, swap: true };
  const swapped = moveLayoutPlot(move);
  assert.equal(swapped.plots[0].row, 1);
  assert.equal(swapped.plots[1].row, 2);
  assert.equal(swapped.plotHistory[endCell][0].id, 'history-A');
  assert.equal(swapped.plotIssues[startCell].kind, 'Alerta');
  assert.throws(() => moveLayoutPlot({ ...move, swap: false }), /destino está ocupado/);
  assert.throws(() => moveLayoutPlot({ ...move, col: 3 }), /dentro da grade/);
  const sparse = [original[0], original[2]];
  const moved = moveLayoutPlot({ plots: sparse, key: startCell, row: 1, col: 1, swap: false });
  const center = [-28, -52];
  const before = projectLayoutPlots(sparse, {}, center)(sparse[1]).positions;
  const after = projectLayoutPlots(moved.plots, { gridBounds: moved.gridBounds }, center)(moved.plots[1]).positions;
  assert.equal(JSON.stringify(before), JSON.stringify(after), 'moving an edge plot must not shift other plots');

  const location = { id: 'A', name: 'Local A', city: 'Coxilha - RS', region: 'RHA_1', program: 'U', lat: -28, lng: -52, trials: 2, plots: 30002, status: 'ok' };
  const trial = { id: 'T', mapId: 'M', locationId: 'A', name: 'Ensaio A', plots: 30000, priority: 'Normal', owner: 'Equipe', sowing: '2026-06-01', type: 'Ensaios' };
  const other = { ...trial, id: 'T2', mapId: 'M2', plots: 2 };
  const plan = { id: 'P', trialId: 'T', activity: 'Visita de campo', originalStart: '2026-06-20', originalEnd: '2026-06-20', category: 'Perfilhamento', start: '2026-06-20', end: '2026-06-20', status: 'Planejado', owner: 'Equipe', notes: '', version: 1 };
  const current = { locations: [location], trials: [trial, other], schedule: [plan], activities: [], source: [], updatedAt: '' };
  const row = { ensaio_codigo: 'T', data_realizada: '04/06/2026', etapa: 'Semeadura', atividade: 'Operação de plantio', resumo: 'Plantio concluído', agravante: 'Linha entupida', descricao_agravante: 'Uma parcela', nota_qualidade: '90', penalidade: '3', plotids: '1', condicao: 'Executado' };
  const edits = { plans: [], visits: [{ row, stream: 'operational' }] };
  const result = applyManagementEdits(current, 'A', 'M', edits, 1000);
  assert.equal(result.schedule[0].start, '2026-06-23');
  assert.equal(result.activities[0].date, '2026-06-04');
  assert.equal(result.activities[0].details.ocorrencia, 'Uma parcela');
  assert.equal(applyManagementEdits(result, 'A', 'M', edits, 2000).activities.length, 1);
  assert.throws(() => applyManagementEdits(current, 'A', 'M2', edits, 1000), /ensaio do croqui/);
  const summary = summarizeNetwork([location], [trial, other], result.schedule, result.activities, (site) => site.program);
  assert.equal(summary.country.plots, 30002);
  assert.equal(summary.programs[0].maps, 2);
  assert.equal(summary.country.records, 1);
  assert.equal(meanQuality(summary.country), 82);
  assert.equal(summary.maps.find((map) => map.id === 'M2').records, 0);
  const regional = profileForRha(readPhenologyProfiles(), 'RHA I');
  const wheat = { ...trial, phenology: regional };
  const sibling = { ...wheat, id: 'T3' };
  const dated = { ...edits, visits: [{ stream: 'operational', row: { ...row,
    data_realizada: '08/06/2026', data_plantio: '04/06/2026', abrangencia: 'Croqui inteiro' } }] };
  const recorded = applyManagementEdits({ ...current, trials: [wheat, other, sibling] }, 'A', 'M', dated, 1000);
  assert.equal(recorded.activities[0].date, '2026-06-08');
  assert.equal(actualSowingDate(sibling, recorded.activities, recorded.schedule), '2026-06-04');
  assert.equal(actualSowingDate(other, recorded.activities, recorded.schedule), undefined);
  assert.equal(recorded.schedule[0].start, '2026-06-23');
  assert.equal(recorded.trials[0].harvest, '2026-10-30');
  assert.throws(() => applyManagementEdits(current, 'A', 'M', { plans: [], visits: [{ stream: 'operational', row: { ...row, data_plantio: '05/06/2026' } }] }, 1000), /data de plantio/);
  const alternate = { ...regional, id: 'milho-i', crop: 'Milho', phases: [{ name: 'Maturidade', day: 10 }] };
  assert.equal(profileForRha([alternate], 'RHA I').crop, 'Trigo');
  assert.equal(profileForRha([alternate], 'Sul'), undefined);
  const standard = { applicable: true, enabled: true, categories: ['*'], stage: 'Espigamento', offset: -5, timing: 'fromStage' };
  assert.equal(activityTemplateOffset(standard, regional), 81);
  assert.equal(templateApplies(toggleTemplateCategory(standard, 'Ensaios', false), 'Ensaios'), false);
  assert.equal(templateApplies(toggleTemplateCategory(standard, 'Ensaios', false), 'Coleções'), true);
  const seed = harvestSeed({ ...recorded, locations: [location, { ...location, id: 'B' }] }, ['A'], 'Safra 2027', false, '2026-12-18');
  assert.equal(seed.locations.length, 1);
  assert.equal(seed.locations[0].lat, location.lat);
  assert.equal(seed.trials.length, 0);
  assert.equal(seed.activities.length, 0);
  const copied = harvestSeed(recorded, ['A'], 'Safra 2027', true, '2026-12-18');
  assert.equal(copied.schedule[0].start, plan.start);
  assert.equal(copied.trials[0].mapId, undefined);
  const snapshot = { metadata: { mapId: 'M', mapName: 'Croqui A' }, plots: [{ ...plots[0], colSpan: 2 }], fileName: 'origem.xlsx', savedAt: '2026-06-01' };
  const workbook = await buildCroquiWorkbook({ harvestId: '2026', harvestName: 'Safra 2026', location, trials: [trial], schedule: result.schedule, records: result.activities, snapshot });
  assert.equal(workbook.getWorksheet('Identificação').getCell('C2').value, 'M');
  assert.equal(workbook.getWorksheet('Croqui de campo').getCell('B1').value, '1');
  assert.equal(workbook.getWorksheet('Parcelas').rowCount, 2);
  assert.equal(workbook.getWorksheet('Registro operacional').getCell('I2').value, 'Linha entupida');
  const file = { name: 'Croqui.xlsx', arrayBuffer: async () => workbook.xlsx.writeBuffer() };
  const imported = await readCroquiWorkbook(file, { harvestId: '2026', locationId: 'A', mapId: 'M' });
  assert.equal(imported.visits.length, 1);
  assert.equal(imported.plans[0].data_prevista, planRow(result.schedule[0]).data_prevista);
  assert.equal(applyManagementEdits(result, 'A', 'M', imported, 2000).activities[0].id, 1000);
  await assert.rejects(readCroquiWorkbook(file, { harvestId: '2026', locationId: 'A', mapId: 'M2' }), /outro croqui/);
  console.log('Cadastro de local: viewport com 30.000 parcelas, resumo em cascata e retorno do XLSX verificados.');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
