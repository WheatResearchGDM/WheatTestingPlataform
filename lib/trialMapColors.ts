import { classifyTrialMapGroups } from './trialMapGroups';

const trialGroupColors: Record<string, string> = {
  VCU: '#2563eb',
  PRYT: '#f97316',
  EYT: '#16a34a',
  Segregantes: '#9333ea',
};

/** Consistent default map color based on the trial type/name. */
export function defaultTrialMapColor(trial: { name?: string; type?: string; subtype?: string; areaCategory?: string; fieldName?: string }): string | undefined {
  const group = classifyTrialMapGroups(trial)[0];
  return group ? trialGroupColors[group] : undefined;
}
