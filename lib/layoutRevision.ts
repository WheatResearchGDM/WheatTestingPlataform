import type { LayoutPlot, LayoutSnapshot, TrialAllocation } from '../domain/layout';
import { categoryAllocationId } from './prepareLayout';
import { normalizePlotId } from './plotDataLink';
import { plotCellKey, plotIssueFor } from './plotIdentity';

export function carryPlotRecords(next: LayoutPlot[], previous: LayoutPlot[], history: LayoutSnapshot['plotHistory'], issues: LayoutSnapshot['plotIssues'], retainAssignments: boolean) {
  const byId = new Map<string, LayoutPlot[]>();
  const nextCounts = new Map<string, number>();
  for (const plot of previous) {
    const id = normalizePlotId(plot.plotId);
    const matches = byId.get(id) ?? [];
    matches.push(plot);
    byId.set(id, matches);
  }
  for (const plot of next) {
    const id = normalizePlotId(plot.plotId);
    nextCounts.set(id, (nextCounts.get(id) ?? 0) + 1);
  }
  const plotHistory: NonNullable<LayoutSnapshot['plotHistory']> = {};
  const plotIssues: NonNullable<LayoutSnapshot['plotIssues']> = {};
  const plots = next.map((plot) => {
    const id = normalizePlotId(plot.plotId);
    const candidates = byId.get(id) ?? [];
    const key = plotCellKey(plot);
    const previousPlot = candidates.length === 1 && nextCounts.get(id) === 1 ? candidates[0] : candidates.find((item) => plotCellKey(item) === key);
    if (!previousPlot) return plot;
    const previousKey = plotCellKey(previousPlot);
    if (history?.[previousKey]?.length) plotHistory[key] = history[previousKey];
    const issue = issues && plotIssueFor(issues, previousPlot);
    if (issue) plotIssues[key] = issue;
    const assignment = previousPlot.allocationId;
    return { ...plot, genotype: plot.genotype || previousPlot.genotype, genealogy: plot.genealogy || previousPlot.genealogy,
      ...(retainAssignments && assignment ? { trialId: assignment, allocationId: assignment } : {}) };
  });
  return { plots, plotHistory, plotIssues };
}

export function retainedAllocations(allocations: TrialAllocation[], plots: LayoutPlot[]) {
  const members = new Map<string, LayoutPlot[]>();
  for (const plot of plots) {
    if (!plot.allocationId || plot.allocationId === categoryAllocationId) continue;
    const group = members.get(plot.allocationId) ?? [];
    group.push(plot);
    members.set(plot.allocationId, group);
  }
  return allocations.flatMap((allocation) => {
    const group = members.get(allocation.id);
    if (!group?.length) return [];
    return [{ ...allocation, plotCount: group.length,
      startPlotId: group.some((plot) => plot.plotId === allocation.startPlotId) ? allocation.startPlotId : group[0].plotId,
      endPlotId: group.some((plot) => plot.plotId === allocation.endPlotId) ? allocation.endPlotId : group[group.length - 1].plotId }];
  });
}
