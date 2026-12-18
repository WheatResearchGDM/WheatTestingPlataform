const assert = require('node:assert/strict');
const { Workbook } = require('exceljs');
const createLoader = require('./load-typescript.cjs');
const load = createLoader({ TextDecoder });
const { buildManagementWorkbook, readManagementSheet, unifiedColumns, validateUnifiedSheet } = load('lib/managementSheet.ts');
const { readPhenologyProfiles } = load('lib/phenology.ts');
const { buildUnifiedImport } = load('lib/unifiedPlanningImport.ts');

async function main() {
  const context = { program: 'U', harvestName: '2026', profiles: readPhenologyProfiles(), now: Date.parse('2026-12-18T12:00:00Z') };
  const headers = [...unifiedColumns, 'tipo_registro', 'programa', 'mapa_id', 'vcu_regiao', 'municipio', 'uf', 'latitude',
    'data_semeadura_prevista', 'data_prevista', 'data_fim', 'data_realizada', 'registro_id', 'registro_tipo', 'registro_fluxo',
    'registro_abrangencia', 'estadio_previsto', 'observacoes', 'status_planejamento'];
  const rows = [
    { tipo_registro: 'Localidade', local_codigo: '0003', local_nome: 'Local RS', programa: 'U', vcu_regiao: 'RHA II', municipio: 'Coxilha', uf: 'RS' },
    { tipo_registro: 'Ensaio', local_codigo: '0003', ensaio_codigo: '0001', ensaio_nome: 'EYT', mapa_id: 'MAPA', data_semeadura_prevista: '2026-07-15' },
    { tipo_registro: 'Planejamento', local_codigo: '0003', ensaio_codigo: '0001', visita_codigo: '0004', data_prevista: '15/07/2026', data_fim: '16/07/2026' },
    { tipo_registro: 'Registro de campo', local_codigo: '0003', ensaio_codigo: '0001', data_realizada: '2026-07-16', registro_id: 31,
      registro_tipo: 'Semeadura', registro_fluxo: 'operational', observacoes: 'Verificar / Revisar\nEnsaio' },
  ];
  const buffer = await buildManagementWorkbook(headers, rows);
  const workbook = new Workbook();
  await workbook.xlsx.load(buffer);
  assert.equal(workbook.getWorksheet('Gestão da Safra').getCell('A3').value, 'local_codigo');
  const input = await readManagementSheet({ name: 'base.xlsx', arrayBuffer: async () => buffer }, 'Planejamento Unificado', unifiedColumns);
  assert.equal(input[1].ensaio_codigo, '0001');
  assert.equal(input[3].observacoes, rows[3].observacoes);
  assert.equal(validateUnifiedSheet(input).length, 0);
  const empty = { locations: [], trials: [], schedule: [], activities: [], source: [], updatedAt: '' };
  const saved = buildUnifiedImport(input, empty, context);
  assert.equal(saved.trials[0].phenology.region, 'RHA II');
  assert.equal(saved.trials[0].mapId, 'MAPA');
  assert.equal(saved.schedule[0].id, '0004');
  assert.equal(saved.schedule[0].end, '2026-07-16');
  assert.equal(saved.activities[0].id, 31);
  saved.schedule[0].status = 'Concluído';
  saved.activities[0].photoIds = ['31-0'];
  const repeated = buildUnifiedImport(input, saved, context);
  assert.equal(repeated.activities.length, 1);
  assert.equal(repeated.activities[0].photoIds[0], '31-0');
  assert.equal(repeated.schedule[0].status, 'Concluído');

  const csv = '\uFEFFPlot ID;Ensaio;Genótipo;Pedigree\r\n0007;RHA;G1;"Trigo; campo\r\nrepetição 2"';
  const list = await readManagementSheet({ name: 'lista.csv', arrayBuffer: async () => new TextEncoder().encode(csv).buffer }, 'Parcelas', ['plotid','ensaio','genotipo']);
  assert.equal(list[0].plotid, '0007');
  assert.equal(list[0].pedigree, 'Trigo; campo\r\nrepetição 2');
  await assert.rejects(readManagementSheet({ name: 'base.xls', arrayBuffer: async () => buffer }, 'Planejamento Unificado', unifiedColumns), /Converta/);
  assert.ok(validateUnifiedSheet([...input, input[2]]).some((message) => message.includes('repetido')));
  assert.throws(() => buildUnifiedImport([{ ...rows[2], data_prevista: '2026-02-30' }], saved, context), /data prevista/);

  const defaultRha = context.profiles.find((profile) => profile.region === 'RHA I');
  const oldDefault = { ...defaultRha, phases: defaultRha.phases.map((phase, i) => ({ ...phase, day: [0, 7, 20, 35, 50, 70, 76, 90, 120][i] })) };
  const preserveRha = { ...context.profiles.find((profile) => profile.region === 'RHA II'), phases: [{ name: 'Semeadura', day: 0 }, { name: 'Maturidade', day: 125 }], example: false };
  const local = createLoader({ window: {}, localStorage: { getItem: () => JSON.stringify([oldDefault, preserveRha]) } })('lib/phenology.ts').readPhenologyProfiles();
  assert.equal(local.find((profile) => profile.region === 'RHA I').phases.at(-1).day, 148);
  assert.equal(local.find((profile) => profile.region === 'RHA II').phases.at(-1).day, 125);
  console.log('Management exchange: XLSX round-trip, dates, scope, CSV, and RHA profile migration passed.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
