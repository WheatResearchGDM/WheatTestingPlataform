const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { rescheduleActivityTemplates } = load('lib/rescheduleActivityTemplates.ts');
const { displayTrialCode, withTrialCodes } = load('lib/trialCode.ts');
const { applyManagementEdits } = load('lib/managementRecords.ts');
const { buildCroquiWorkbook, readCroquiWorkbook } = load('lib/siteWorkbook.ts');

const locations = [{ id: 'COX', name: 'Coxilha', program: 'U', region: 'RHA II', lat: -28, lng: -52 }];
const first = { id: 'key-A', name: 'VCU precoce', type: 'Ensaios', areaCategory: 'Ensaios', locationId: 'COX', sowing: '2026-06-01', year: 2026, mapId: 'map-1', plots: 1 };
const second = { ...first, id: 'key-B', name: 'VCU tardio' };
const other = { ...first, id: 'key-C', name: 'PRYT', areaCategory: 'Coleções', subtype: 'PRYT', mapId: 'map-2' };
const trials = withTrialCodes([second, other, first], locations);
const byId = new Map(trials.map((trial) => [trial.id, trial]));
assert.equal(byId.get('key-A').code, 'COX-VCU-U-2026');
assert.equal(byId.get('key-B').code, 'COX-VCU-U-2026-02');
assert.equal(byId.get('key-C').code, 'COX-PRYT-U-2026');
assert.equal(displayTrialCode(withTrialCodes([byId.get('key-B'), { ...first, id: 'key-NEW' }], locations)[0]), 'COX-VCU-U-2026-02');
assert.equal(withTrialCodes([byId.get('key-A')], [{ ...locations[0], program: 'K' }])[0].code, 'COX-VCU-K-2026');

const template = { id: 'check', name: 'Inspeção', categories: ['Ensaios'], enabled: true, timing: 'fromStage', stage: 'Espigamento', stream: 'field', offset: 0 };
const plan = { id: 'P1', trialId: first.id, activityTemplateId: 'check', activity: 'Inspeção', category: 'Espigamento', start: '2026-08-16', end: '2026-08-18', originalStart: '2026-08-16', originalEnd: '2026-08-18', status: 'Planejado', owner: 'Equipe', notes: '', version: 1 };
const snapshot = { locations, trials, schedule: [
  plan, { ...plan, id: 'P2', status: 'Concluído' },
  { ...plan, id: 'P3', trialId: other.id }, { ...plan, id: 'P4' },
  { ...plan, id: 'P5', activityTemplateId: undefined, trialId: second.id },
], activities: [
  { id: 1, trial: first.id, locationId: 'COX', plantingMapId: 'map-1', plantingDate: '2026-06-05', stream: 'operational', type: 'Semeadura', macroStage: 'Semeadura' },
  { id: 2, trial: first.id, plannedId: 'P4', stream: 'field', type: 'Visita' },
], source: [{ visita_codigo: 'P1', data_prevista: plan.start }], updatedAt: '' };
const revised = rescheduleActivityTemplates(snapshot, [template], [{ ...template, offset: 3 }], [], '2026-12-18');
assert.equal(revised.count, 2);
assert.equal(revised.snapshot.schedule[0].start, '2026-08-23');
assert.equal(revised.snapshot.schedule[0].end, '2026-08-25');
assert.equal(revised.snapshot.schedule[0].originalStart, plan.originalStart);
assert.equal(revised.snapshot.schedule[0].version, 2);
assert.equal(revised.snapshot.schedule[1], snapshot.schedule[1]);
assert.equal(revised.snapshot.schedule[2], snapshot.schedule[2]);
assert.equal(revised.snapshot.schedule[3], snapshot.schedule[3]);
assert.equal(revised.snapshot.schedule[4].activityTemplateId, 'check');
assert.equal(revised.snapshot.source[0].data_prevista, '2026-08-23');
assert.equal(rescheduleActivityTemplates(revised.snapshot, [template], [{ ...template, offset: 3 }], [], '2026-12-18').count, 0);

async function exchange() {
  const trial = byId.get('key-A');
  const workbook = await buildCroquiWorkbook({ harvestId: 'S', harvestName: 'Safra 2026', location: locations[0], trials: [trial], schedule: [plan], records: [],
    snapshot: { savedAt: '2026-06-01', fileName: 'croqui.xlsx', metadata: { mapId: 'map-1' }, plots: [{ plotId: '001', row: 1, col: 1, trialId: 'A', genotype: '' }] } });
  assert.equal(workbook.getWorksheet('Ensaios').getCell('A2').value, trial.code);
  assert.equal(workbook.getWorksheet('Planejamento').getCell('B2').value, trial.code);
  assert.equal(workbook.getWorksheet('Planejamento').getCell('J2').value, trial.id);
  const edits = await readCroquiWorkbook({ name: 'croqui.xlsx', arrayBuffer: () => workbook.xlsx.writeBuffer() }, { harvestId: 'S', locationId: 'COX', mapId: 'map-1' });
  const next = applyManagementEdits(snapshot, 'COX', 'map-1', edits, Date.now());
  assert.equal(next.schedule[0].trialId, trial.id);
  const legacy = { ...edits, plans: [{ ...edits.plans[0], ensaio_codigo: trial.id, ensaio_id_interno: '' }] };
  assert.equal(applyManagementEdits(snapshot, 'COX', 'map-1', legacy, Date.now()).schedule[0].trialId, trial.id);
  console.log('Deadline propagation, immutable completed work, contextual trial codes and XLSX exchange passed.');
}

exchange().catch((error) => { console.error(error); process.exitCode = 1; });
