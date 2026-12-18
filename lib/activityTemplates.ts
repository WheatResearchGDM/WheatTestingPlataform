import type { ActivityTemplate } from '../domain/types';
import { phaseDay, phenologyActivityOffset, phaseTimingOffset, type PhenologyProfile } from './phenology';

export const areaCategories = ['Ensaios', 'Coleções', 'PDs', 'Founder', 'Segregantes', 'Ensaios de N', 'Ensaios de fungicida', 'Nursery', 'Multiqualidades', 'Outro'];
export const activityCategory = (label: string) => label.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');

export function templateApplies(template: ActivityTemplate, category: string) {
  const key = activityCategory(category);
  return template.enabled && !template.excludedCategories?.some((item) => activityCategory(item) === key) &&
    template.categories.some((item) => item === '*' || activityCategory(item) === key);
}

export function toggleTemplateCategory(template: ActivityTemplate, category: string, enabled: boolean): ActivityTemplate {
  if (!template.enabled && enabled) return { ...template, enabled: true, categories: [category], excludedCategories: [] };
  const key = activityCategory(category);
  const exclusions = (template.excludedCategories ?? []).filter((item) => activityCategory(item) !== key);
  if (template.categories.includes('*')) return { ...template, excludedCategories: enabled ? exclusions : [...exclusions, category] };
  return { ...template, categories: enabled ? [...template.categories.filter((item) => activityCategory(item) !== key), category] :
    template.categories.filter((item) => activityCategory(item) !== key), excludedCategories: exclusions };
}

export function templateTiming(template: ActivityTemplate) {
  const timing = template.timing ?? 'fromStage';
  const offset = template.timing ? template.offset : phaseTimingOffset(template.stage, template.offset);
  return { timing, offset };
}

export function activityTemplateOffset(template: ActivityTemplate, profile?: PhenologyProfile) {
  if (!template.timing) return phenologyActivityOffset(profile, template.stage, template.offset);
  const base = template.timing === 'fromStage' ? phaseDay(profile, template.stage) ?? 0 : 0;
  return Math.max(0, base + template.offset);
}
