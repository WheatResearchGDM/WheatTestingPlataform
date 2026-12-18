import type { NetworkLocation, Trial } from '../domain/types';
import { classifyTrialMapGroups } from './trialMapGroups';

const slug = (value: string) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function trialKind(trial: Trial) {
  const tags = [trial.subtype, trial.areaCategory, trial.type].map((item) => slug(item ?? ''));
  const explicit = tags.find((tag) => tag && !['ENSAIO', 'ENSAIOS', 'OUTRO'].includes(tag));
  const name = slug(trial.name);
  if (/(^|-)PRE-?EYT($|-)/.test(explicit || name)) return 'PRE-EYT';
  if (explicit) return explicit;
  return slug(classifyTrialMapGroups({ name: trial.name, fieldName: trial.fieldName })[0] ?? tags.find(Boolean) ?? 'ENSAIOS');
}

function baseFor(trial: Trial, site?: NetworkLocation) {
  const year = /^\d{4}-/.test(trial.sowing) ? trial.sowing.slice(0, 4) : String(trial.year);
  const local = slug(site?.id ?? trial.locationId);
  return local && site?.program && /^(?:19|20)\d{2}$/.test(year) ? [local, trialKind(trial), site.program, year].join('-') : '';
}

export const displayTrialCode = (trial: Pick<Trial, 'id' | 'code'>) => trial.code || trial.id;

/** Keep stable keys for relationships and reserve existing human-facing codes before numbering new trials. */
export function withTrialCodes(trials: Trial[], locations: NetworkLocation[]): Trial[] {
  const sites = new Map(locations.map((site) => [site.id, site]));
  const entries = trials.map((trial) => ({ trial, base: baseFor(trial, sites.get(trial.locationId)) }));
  const taken = new Set<string>();
  const codes = new Map<string, string>();
  for (const { trial, base } of entries) {
    const code = trial.code;
    if (!base || !code || taken.has(code)) continue;
    const suffix = code.slice(base.length);
    if (code === base || code.startsWith(base) && /^-(?:0[2-9]|[1-9]\d+)$/.test(suffix)) {
      taken.add(code); codes.set(trial.id, code);
    }
  }
  const unassigned = entries.filter(({ trial, base }) => base && !codes.has(trial.id));
  unassigned.sort((a, b) => a.trial.id.localeCompare(b.trial.id));
  const sequences = new Map<string, number>();
  for (const { trial, base } of unassigned) {
    let number = sequences.get(base) ?? 1;
    let code = number === 1 ? base : base + '-' + String(number).padStart(2, '0');
    while (taken.has(code)) {
      number += 1;
      code = base + '-' + String(number).padStart(2, '0');
    }
    taken.add(code); codes.set(trial.id, code); sequences.set(base, number + 1);
  }
  return trials.map((trial) => {
    const code = codes.get(trial.id) ?? trial.code;
    return trial.code === code ? trial : { ...trial, code };
  });
}
