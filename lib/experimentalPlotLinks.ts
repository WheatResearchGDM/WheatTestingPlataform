import type { LayoutSnapshot } from '../domain/layout';
import type { Trial } from '../domain/types';
import { readMapCatalog } from './mapStorage';
import { getMapFolderId } from './mapFolders';
import { parseLayout } from './layoutStorage';

export async function getTrialPlots(harvestId: string, trial: Trial) {
  if (!trial.mapId) return [];
  const catalog = await readMapCatalog<LayoutSnapshot[]>(harvestId, trial.locationId).catch(() => null);
  const find = (maps: LayoutSnapshot[]) => maps.find((map) => getMapFolderId(map) === trial.mapId && Array.isArray(map.plots));
  const snapshot = find(catalog ?? []) ?? find(parseLayout<LayoutSnapshot[]>(localStorage.getItem('field-wheat-layout-catalog-' + harvestId + '-' + trial.locationId) ?? '[]'));
  if (!snapshot) return [];
  const allocation = snapshot.allocations?.find((item) => trial.id === item.id + '-' + trial.locationId + '-' + trial.mapId || trial.name === item.name);
  return (snapshot.plots ?? []).filter((plot) => allocation && (plot.allocationId ?? plot.trialId) === allocation.id);
}
