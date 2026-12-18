export const rhas = [
  { code: 'RHA_1', label: 'RHA I' },
  { code: 'RHA_2', label: 'RHA II' },
  { code: 'RHA_3', label: 'RHA III' },
  { code: 'RHA_4', label: 'RHA IV' },
] as const;

export type RhaCode = typeof rhas[number]['code'];

const roman = ['I', 'II', 'III', 'IV'];
export function normalizeRha(value?: string): RhaCode | undefined {
  const name = (value ?? '').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const token = name.match(/^(?:(?:RHA|VCU|REGIAO)[\s_-]*)?(IV|III|II|I|[1-4])(?:\s*[-–:].*)?$/)?.[1];
  if (!token) return undefined;
  const index = /^\d$/.test(token) ? Number(token) - 1 : roman.indexOf(token);
  return rhas[index]?.code;
}

export function rhaName(value?: string) {
  return rhas.find(({ code }) => code === normalizeRha(value))?.label ?? '';
}
