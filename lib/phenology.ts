import { addDays } from './dates';
import { normalizeSpreadsheetHeader } from './plotDataLink';
import { readArray } from './storage';
import { normalizeRha, rhas } from './rha';

export type PhenologyPhase = { name: string; day: number };
export type PhenologyProfile = { id: string; crop: string; region: string; phases: PhenologyPhase[]; example?: boolean };

export const phenologyStorageKey = 'field-wheat-phenology-profiles-v1';
const wheatPhases = ['Semeadura', 'Emergência', 'Perfilhamento', 'Alongamento', 'Emborrachamento', 'Espigamento', 'Florescimento', 'Enchimento de grão', 'Maturidade'];
const examples: [string, string, number[]][] = [
  ['sul', 'Sul', [0, 7, 25, 42, 60, 81, 87, 100, 132]],
  ['pr', 'Paraná', [0, 6, 22, 37, 54, 76, 82, 95, 125]],
  ['cerrado', 'Cerrado', [0, 5, 19, 31, 45, 63, 69, 80, 107]],
];
const legacyProfiles: PhenologyProfile[] = examples.map(([id, region, days]) => ({
  id: 'trigo-' + id, crop: 'Trigo', region, example: true, phases: wheatPhases.map((name, i) => ({ name, day: days[i] })),
}));

const previousReferenceDays = [0, 7, 20, 35, 50, 70, 76, 90, 120];
// DAS planning estimates. Regional maturity is anchored to representative ZARC bands;
// heading is informed by cultivar observations, and intermediate phases are approximations.
const regionalDays = {
  RHA_1: [0, 8, 28, 51, 73, 86, 94, 101, 148],
  RHA_2: [0, 7, 25, 45, 64, 76, 83, 90, 137],
  RHA_3: [0, 6, 22, 40, 57, 67, 74, 81, 121],
  RHA_4: [0, 5, 20, 36, 51, 61, 68, 75, 116],
};

export const wheatCycleSources = {
  south: 'https://www.gov.br/agricultura/pt-br/assuntos/riscos-seguro/programa-nacional-de-zoneamento-agricola-de-risco-climatico/portarias/safra-vigente/rio-grande-do-sul/copy2_of_PORTN42.PDF#page=3',
  parana: 'https://www.gov.br/agricultura/pt-br/assuntos/riscos-seguro/programa-nacional-de-zoneamento-agricola-de-risco-climatico/portarias/2024-2025/parana-pr/PORTN34.PDF#page=4',
  cerrado: 'https://www.gov.br/agricultura/pt-br/assuntos/riscos-seguro/programa-nacional-de-zoneamento-agricola-de-risco-climatico/portarias/2024-2025/mato-grosso-mt/PO412F1.PDF#page=3',
  cultivars: 'https://www.infoteca.cnptia.embrapa.br/infoteca/bitstream/doc/1133636/1/FLYER-CULTIVARES-EMBRAPA-2021-03.08.21-b.pdf',
  dryland: 'https://www.infoteca.cnptia.embrapa.br/infoteca/bitstream/doc/1093149/1/Circular33-Chagas-corrigido.pdf#page=6',
} as const;

const initialRhaProfiles: PhenologyProfile[] = rhas.map(({ code, label }) => ({
  id: 'trigo-' + code.toLowerCase(), crop: 'Trigo', region: label, example: true,
  phases: wheatPhases.map((name, i) => ({ name, day: regionalDays[code][i] })),
}));

export function wheatCycleReference(region?: string) {
  const rha = normalizeRha(region);
  return initialRhaProfiles.find((profile) => normalizeRha(profile.region) === rha);
}

function usesPreviousReference(profile: PhenologyProfile, initial: PhenologyProfile) {
  return profile.id === initial.id && profile.example === true && profile.phases.length === wheatPhases.length &&
    profile.phases.every((phase, i) => phase.name === wheatPhases[i] && phase.day === previousReferenceDays[i]);
}

const cropKey = (crop: string) => normalizeSpreadsheetHeader(crop);
const regionKey = (region: string) => normalizeRha(region) ?? normalizeSpreadsheetHeader(region);

export function readPhenologyProfiles() {
  const saved = readArray<PhenologyProfile>(phenologyStorageKey, legacyProfiles);
  const wheat = initialRhaProfiles.map((initial) => {
    const profile = saved.find((item) => cropKey(item.crop) === 'trigo' && normalizeRha(item.region) === normalizeRha(initial.region));
    return profile && !usesPreviousReference(profile, initial) ? profile : initial;
  });
  const ids = new Set(wheat.map((profile) => profile.id));
  return [...wheat, ...saved.filter((profile) => !ids.has(profile.id))];
}

export function profileForRha(profiles: PhenologyProfile[], region?: string) {
  const rha = normalizeRha(region);
  if (!rha) return undefined;
  return profiles.find((profile) => cropKey(profile.crop) === 'trigo' && normalizeRha(profile.region) === rha) ?? wheatCycleReference(rha);
}

export function phaseAtDay(profile: PhenologyProfile | undefined, days: number) {
  if (!Number.isFinite(days)) return undefined;
  return profile?.phases.filter((phase) => phase.day <= days).at(-1)?.name;
}

export function phenologyCalendar(sowing: string, profile: PhenologyProfile) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sowing) || !Number.isFinite(Date.parse(sowing))) return [];
  return profile.phases.filter(({ name, day }) => name.trim() && Number.isInteger(day) && day >= 0 && day <= 1000)
    .map(({ name, day }) => ({ name, day, date: addDays(sowing, day) }));
}

const phaseKey = (name: string) => {
  const key = normalizeSpreadsheetHeader(name);
  if (key === 'maturacao') return 'maturidade';
  if (key === 'enchimentodegraos') return 'enchimentodegrao';
  return key;
};

export function phaseDay(profile: PhenologyProfile | undefined, phase: string) {
  return profile?.phases.find((item) => phaseKey(item.name) === phaseKey(phase))?.day;
}

// The platform's original activity offsets are expressed in days after sowing.
const originalPhaseDays: Record<string, number> = {
  semeadura: 0, perfilhamento: 20, alongamento: 35, emborrachamento: 50, espigamento: 70,
  enchimentodegrao: 90, maturidade: 120,
};

export function phenologyActivityOffset(profile: PhenologyProfile | undefined, stage: string, originalOffset: number) {
  const regionalDay = phaseDay(profile, stage);
  const originalDay = originalPhaseDays[phaseKey(stage)];
  return regionalDay === undefined || originalDay === undefined ? originalOffset : Math.max(0, regionalDay + originalOffset - originalDay);
}

export function phaseTimingOffset(stage: string, legacyOffset: number) {
  return legacyOffset - (originalPhaseDays[phaseKey(stage)] ?? 0);
}

export function expectedMaturityDate(sowing: string, profile?: PhenologyProfile) {
  const maturity = phaseDay(profile, 'Maturidade') ?? phaseDay(profile, 'Colheita');
  return sowing && maturity !== undefined ? addDays(sowing, maturity) : '';
}

export function validPhenologyProfile(profile: PhenologyProfile, otherProfiles: PhenologyProfile[]) {
  if (!profile.crop || !profile.region) throw new Error('Informe a cultura e a macrorregião.');
  if (!profile.phases.length || profile.phases.some(({ name, day }) => !name || !Number.isInteger(day) || day < 0 || day > 1000)) {
    throw new Error('Preencha todas as fases com um nome e um número inteiro de dias de 0 a 1000.');
  }
  const keys = profile.phases.map(({ name }) => phaseKey(name));
  if (new Set(keys).size !== keys.length) throw new Error('Cada fase precisa ter um nome único.');
  if (profile.phases.some(({ day }, index) => index > 0 && day < profile.phases[index - 1].day)) throw new Error('Organize as fases em ordem crescente de dias.');
  if (otherProfiles.some((item) => item.id !== profile.id && cropKey(item.crop) === cropKey(profile.crop) && regionKey(item.region) === regionKey(profile.region))) {
    throw new Error('Já existe um perfil para esta cultura e região. Selecione-o para editar.');
  }
}
