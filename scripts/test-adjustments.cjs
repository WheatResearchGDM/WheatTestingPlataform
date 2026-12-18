const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { generateListLayout } = load('lib/listLayout.ts');
const { duplicatePlotIds, plotCellKey, plotIssueFor } = load('lib/plotIdentity.ts');
const { validateLayout } = load('lib/layoutValidation.ts');
const { prepareLayout, categoryAllocationId } = load('lib/prepareLayout.ts');
const unnamed = [{ plotId: '101', row: 1, col: 1, trialId: 'UNASSIGNED', genotype: 'G1' }, { plotId: '102', row: 1, col: 2, trialId: 'UNASSIGNED', genotype: 'G2' }, { plotId: 'PULV', row: 1, col: 3, trialId: 'PULV', genotype: '' }];
const initial = prepareLayout(unnamed, [], 'Coleções');
assert.equal(initial.allocations.length, 1); assert.equal(initial.allocations[0].name, 'Coleções'); assert.equal(initial.allocations[0].plotCount, 2);
assert.equal(initial.plots[2].trialId, 'PULV'); assert.equal(unnamed[0].trialId, 'UNASSIGNED');
validateLayout({ ...initial, settings: { plotLength: 1, plotWidth: 6, gapLength: .1, gapWidth: 0, rotation: 0, center: [-28, -52] }, metadata: { city: 'Teste', plannedSowingDate: '2026-11-10' } });
const again = prepareLayout(initial.plots, initial.allocations, 'Coleções');
assert.equal(again.allocations.length, 1); assert.equal(again.allocations[0].id, categoryAllocationId);
const namedTrial = { id: 'A', code: 'A', name: 'Ensaio A', startPlotId: '101', endPlotId: '101', color: '#123456', plotCount: 1 };
const partial = prepareLayout(initial.plots.map((p, i) => i === 0 ? { ...p, trialId: 'A', allocationId: 'A' } : p), [namedTrial, ...initial.allocations], 'Coleções');
assert.equal(partial.allocations[0].name, 'Ensaio A'); assert.equal(partial.allocations[1].plotCount, 1);
const complete = prepareLayout(initial.plots.map((p) => p.trialId === 'PULV' ? p : { ...p, trialId: 'A', allocationId: 'A' }), [{ ...namedTrial, plotCount: 2 }, ...initial.allocations], 'Coleções');
assert.equal(complete.allocations.length, 1); assert.equal(complete.allocations[0].id, 'A');
const { buildFieldPlanning } = load('lib/fieldPlanning.ts');
const draftPlan = buildFieldPlanning({ ...initial, mapId: 'mapa-1', mapName: 'Coleções', areaType: 'Coleções', location: { id: 'QA', name: 'QA', city: 'Teste', lat: -28, lng: -52 }, plannedSowingDate: '2026-11-10', fileName: 'mapa.xlsx', plotIssues: {} }, { locations: [], trials: [], schedule: [], activities: [], source: [], updatedAt: '' }, [], { program: 'U', rha: 'RHA I', harvestName: '2026' });
assert.equal(draftPlan.locations[0].plots, 2); assert.equal(draftPlan.trials[0].name, 'Coleções');
const priorId = 'LEGACY-QA-mapa-1';
const legacySnapshot = {
  locations: [],
  trials: [{ id: priorId, name: 'Ensaio legado', type: 'Coleções', mapId: 'mapa-1', locationId: 'QA', plots: 1 }],
  schedule: [{ id: 'legacy-plan', trialId: priorId, locationId: 'QA', activity: 'Avaliação', status: 'Planejado' }],
  activities: [{ id: 'legacy-activity', trial: priorId, activity: 'Emergência' }],
  source: [{ local_codigo: 'QA', mapa_id: 'mapa-1', ensaio_codigo: priorId, ensaio_nome: 'Ensaio legado' }],
  updatedAt: '',
};
const editedPayload = { ...initial, mapId: 'mapa-1', mapName: 'Coleções', areaType: 'Coleções', location: { id: 'QA', name: 'QA', city: 'Teste', lat: -28, lng: -52 }, plannedSowingDate: '2026-11-10', fileName: 'mapa.xlsx', plotIssues: {} };
const editedSnapshot = buildFieldPlanning(editedPayload, legacySnapshot, [], { program: 'U', rha: 'RHA I', harvestName: '2026' });
assert.ok(editedSnapshot.trials.some((trial) => trial.id === priorId), 'trial with activity records is kept when omitted from edited map');
assert.ok(editedSnapshot.trials.some((trial) => trial.name === 'Coleções'), 'newly configured trial is saved alongside protected trial');
assert.ok(editedSnapshot.schedule.some((plan) => plan.id === 'legacy-plan' && plan.trialId === priorId), 'existing schedule remains linked to protected trial');
assert.ok(editedSnapshot.source.some((row) => row.ensaio_codigo === priorId), 'source row remains linked to protected trial');
const { defaultTrialMapColor } = load('lib/trialMapColors.ts');
assert.equal(defaultTrialMapColor({ name: 'VCU_P' }), '#2563eb');
assert.equal(defaultTrialMapColor({ name: 'PRYT_P_K26' }), '#f97316');
assert.equal(defaultTrialMapColor({ name: 'EYT_T' }), '#16a34a');
assert.equal(defaultTrialMapColor({ name: 'Segregantes' }), '#9333ea');
assert.equal(defaultTrialMapColor({ name: 'Ensaio experimental' }), undefined);
const { getMapFolderId, getMapFolderName } = load('lib/mapFolders.ts');
assert.equal(getMapFolderId({ metadata: { mapId: 'mapa-vcu' } }), 'mapa-vcu');
assert.equal(getMapFolderId({}), 'mapa-1');
assert.equal(getMapFolderName({ metadata: { mapName: 'VCU Centro', areaType: 'Ensaios' } }), 'VCU Centro');
assert.equal(getMapFolderName({ metadata: { areaType: 'Segregantes' } }), 'Segregantes');
assert.equal(getMapFolderName({ fileName: 'croqui.xlsx' }), 'croqui.xlsx');
const entries = [{ plotId: '001', trial: 'A', genotype: 'G1' }, { plotId: '001', trial: 'A', genotype: 'G2' }];
const result = generateListLayout(entries, { rows: 1, width: 1.2, length: 6, strip: 12 });
assert.equal(result.plots.length, 2); assert.equal(duplicatePlotIds(result.plots).join(','), '001');
assert.notEqual(plotCellKey(result.plots[0]), plotCellKey(result.plots[1]));
assert.equal(result.plots[1].genotype, 'G2');
validateLayout({ plots: result.plots, allocations: result.allocations, settings: { plotLength: 1.2, plotWidth: 6, gapLength: 0, gapWidth: 0, rotation: 0, center: [-28, -52] }, metadata: { city: 'Teste', plannedSowingDate: '2026-11-10' } });
const issue = { kind: 'Parcela perdida', note: 'Somente a primeira célula', updatedAt: '2026-11-03T10:00:00Z' };
const issues = { [plotCellKey(result.plots[0])]: issue };
assert.equal(plotIssueFor(issues, result.plots[0]).note, issue.note);
assert.equal(plotIssueFor(issues, result.plots[1]), undefined);
assert.equal(plotIssueFor({ '001': issue }, result.plots[1]).kind, 'Parcela perdida', 'legacy PlotID-wide records still load');
assert.equal(plotIssueFor({ '001': issue, [plotCellKey(result.plots[0])]: { ...issue, cleared: true, updatedAt: '2026-11-04' } }, result.plots[0]), undefined);
const { diseaseRecordDetails } = load('lib/diseaseRecord.ts');
const disease = diseaseRecordDetails(4, ['giberela', 'mosaico', 'outros'], 'Observação de campo');
assert.equal(disease.doencas, '4'); assert.equal(disease.doenca_giberela, 'Sim'); assert.equal(disease.doenca_oidio, 'Não');
assert.equal(disease.doencas_identificadas, 'Mosaico; Giberela; Outros'); assert.equal(disease.doencas_observacoes, 'Observação de campo');
assert.equal(diseaseRecordDetails(1, ['giberela'], 'antiga').doencas_identificadas, '');
assert.throws(() => diseaseRecordDetails(3, [], ''), /Selecione/);
console.log('Requested adjustments: repeated PlotIDs remain separate, warnings do not block saving, cell-specific issues and one disease score passed.');

const { carryPlotRecords } = load('lib/layoutRevision.ts');
const merged = { ...result.plots[0], genotype: '', col: 1, row: 1, colSpan: 2 };
const old = Array.from([1, 2], (col) => ({ ...merged, colSpan: undefined, col, genotype: 'G' + col }));
const left = { id: 'left', kind: 'Observação', note: 'Lado esquerdo', recordedAt: '2026-11-03', source: 'manual' };
const right = { id: 'right', kind: 'Observação', note: 'Lado direito', recordedAt: '2026-11-04', source: 'manual' };
const retained = carryPlotRecords([merged], old, { 'cell:1:1': [left], 'cell:1:2': [right] },
  { 'cell:1:1': issue, 'cell:1:2': { ...issue, note: 'Mais recente', updatedAt: '2026-11-04' } }, true);
assert.equal(retained.plots.length, 1);
assert.equal(retained.plots[0].genotype, 'G1');
assert.equal(Array.from(retained.plotHistory['cell:1:1'], (event) => event.id).join(','), 'left,right');
assert.equal(retained.plotIssues['cell:1:1'].note, 'Mais recente');
const lookup = load('lib/plotDataLink.ts').plotLookup([
  { key: 'cell:1:1', plotId: '001', row: 1, col: 1, colSpan: 2, trialAliases: [] },
  { key: 'cell:1:4', plotId: '001', row: 1, col: 4, trialAliases: [] },
]);
assert.equal(lookup('001', undefined, '1', '2', true).key, 'cell:1:1');
assert.equal(lookup('001', undefined, '1', '3', true).key, undefined);
const overlap = prepareLayout([merged, { ...merged, plotId: '002', col: 2, colSpan: 1 }], [], 'Test');
assert.throws(() => validateLayout({ ...overlap, metadata: { city: 'Teste', plannedSowingDate: '2026-11-10' },
  settings: { plotLength: 1, plotWidth: 6, gapLength: 0, gapWidth: 0, rotation: 0, center: [-28, -52] } }), /mesma célula/);
console.log('Grouped legacy records, spreadsheet matching and overlap validation passed.');
