const rhaLabels: Record<string, string> = { RHA_1: 'RHA I', RHA_2: 'RHA II', RHA_3: 'RHA III', RHA_4: 'RHA IV' };

export function rhaCode(value?: string): string {
  const normalized = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  const match = normalized.match(/(?:RHA_?)?(IV|III|II|I|[1-4])/);
  const number = match ? ({ I: '1', II: '2', III: '3', IV: '4' } as Record<string, string>)[match[1]] ?? match[1] : '1';
  return `RHA_${number}`;
}

export function rhaLabel(value?: string): string {
  return rhaLabels[rhaCode(value)] ?? 'RHA I';
}
