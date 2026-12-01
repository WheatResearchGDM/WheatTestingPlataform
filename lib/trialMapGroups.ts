export const mapTrialGroups = ['VCU', 'PRYT', 'EYT', 'Segregantes'] as const;
export type MapTrialGroup = typeof mapTrialGroups[number];

type TrialGroupSource = {
  name?: string;
  type?: string;
  subtype?: string;
  areaCategory?: string;
  fieldName?: string;
};

function normalizedSource(trial: TrialGroupSource) {
  return [trial.name, trial.type, trial.subtype, trial.areaCategory, trial.fieldName]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

/** Classify a trial using its visible name and imported area metadata. */
export function classifyTrialMapGroups(trial: TrialGroupSource): MapTrialGroup[] {
  const source = normalizedSource(trial);
  const token = (value: string) => new RegExp('(^|[^A-Z0-9])' + value + '(?=$|[^A-Z0-9])').test(source);
  const groups: MapTrialGroup[] = [];
  if (token('VCU')) groups.push('VCU');
  if (token('PRYT')) groups.push('PRYT');
  if (token('EYT')) groups.push('EYT');
  if (token('SEGREGANTES?')) groups.push('Segregantes');
  return groups;
}
