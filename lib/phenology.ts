import { addDays } from './dates';
import { normalizeSpreadsheetHeader } from './plotDataLink';
import { readArray } from './storage';

export type PhenologyPhase = { name: string; day: number };
export type PhenologyProfile = { id: string; crop: string; region: string; phases: PhenologyPhase[]; example?: boolean };

export const phenologyStorageKey = 'field-wheat-phenology-profiles-v1';
const wheatPhases = ['Semeadura', 'Emergência', 'Perfilhamento', 'Alongamento', 'Emborrachamento', 'Espigamento', 'Florescimento', 'Enchimento de grão', 'Maturidade'];
const examples: [string, string, number[]][] = [
  ['sul', 'Sul', [0, 7, 25, 42, 60, 81, 87, 100, 132]],
  ['pr', 'Paraná', [0, 6, 22, 37, 54, 76, 82, 95, 125]],
  ['cerrado', 'Cerrado', [0, 5, 19, 31, 45, 63, 69, 80, 107]],
];
const initialProfiles: PhenologyProfile[] = examples.map(([id, region, days]) => ({
  id: 'trigo-' + id, crop: 'Trigo', region, example: true, phases: wheatPhases.map((name, i) => ({ name, day: days[i] })),
}));

export function readPhenologyProfiles() {
  return readArray<PhenologyProfile>(phenologyStorageKey, initialProfiles);
}

export function defaultPhenologyProfile(city: string) {
  const uf = city.match(/(?:\s-\s|\/)([A-Z]{2})\s*$/i)?.[1]?.toUpperCase();
  if (uf === 'PR') return 'trigo-pr';
  if (['RS', 'SC'].includes(uf ?? '')) return 'trigo-sul';
  return '';
}

export function phenologyCalendar(sowing: string, profile: PhenologyProfile) {
  return profile.phases.map(({ name, day }) => ({ name, day, date: addDays(sowing, day) }));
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

export function validPhenologyProfile(profile: PhenologyProfile, otherProfiles: PhenologyProfile[]) {
  if (!profile.crop || !profile.region) throw new Error('Informe a cultura e a macrorregião.');
  if (!profile.phases.length || profile.phases.some(({ name, day }) => !name || !Number.isInteger(day) || day < 0 || day > 1000)) {
    throw new Error('Preencha todas as fases com um nome e um número inteiro de dias de 0 a 1000.');
  }
  const keys = profile.phases.map(({ name }) => phaseKey(name));
  if (new Set(keys).size !== keys.length) throw new Error('Cada fase precisa ter um nome único.');
  if (profile.phases.some(({ day }, index) => index > 0 && day < profile.phases[index - 1].day)) throw new Error('Organize as fases em ordem crescente de dias.');
  if (otherProfiles.some((item) => item.id !== profile.id && normalizeSpreadsheetHeader(item.crop) === normalizeSpreadsheetHeader(profile.crop) && normalizeSpreadsheetHeader(item.region) === normalizeSpreadsheetHeader(profile.region))) {
    throw new Error('Já existe um perfil para esta cultura e macrorregião. Selecione-o para editar.');
  }
}
