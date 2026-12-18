import type { LayoutPlot, LayoutSnapshot, TrialAllocation } from '../domain/layout';
import { categoryAllocationId } from './prepareLayout';
import { normalizePlotId } from './plotDataLink';
import { lastPlotColumn, latestStoredPlotIssue, plotCellKey } from './plotIdentity';

export function carryPlotRecords(next: LayoutPlot[], previous: LayoutPlot[], history: LayoutSnapshot['plotHistory'], issues: LayoutSnapshot['plotIssues'], retainAssignments: boolean) {
  const byId = new Map<string, LayoutPlot[]>();
  const previousByAnchor = new Map(previous.map((plot) => [plotCellKey(plot), plot]));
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
    const previousPlots: LayoutPlot[] = [];
    if (candidates.length === 1 && nextCounts.get(id) === 1) previousPlots.push(candidates[0]);
    else for (let col = plot.col; col <= lastPlotColumn(plot); col += 1) {
      const candidate = previousByAnchor.get(plotCellKey({ row: plot.row, col }));
      if (candidate && normalizePlotId(candidate.plotId) === id) previousPlots.push(candidate);
    }
    if (!previousPlots.length) return plot;
    if (previousPlots.length === 1) {
      const events = history?.[plotCellKey(previousPlots[0])];
      if (events) plotHistory[key] = events;
    } else {
      const events = new Map(previousPlots.flatMap((item) =>
        (history?.[plotCellKey(item)] ?? []).map((event) => [event.id, event] as const)));
      if (events.size) plotHistory[key] = [...events.values()].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    }
    for (const item of previousPlots) {
      const issue = issues && latestStoredPlotIssue(issues, item);
      if (issue && (!plotIssues[key] || issue.updatedAt > plotIssues[key].updatedAt)) plotIssues[key] = issue;
    }
    const assignment = previousPlots.find((item) => item.allocationId)?.allocationId;
    return {
      ...plot,
      genotype: plot.genotype || previousPlots.find((item) => item.genotype)?.genotype || '',
      genealogy: plot.genealogy || previousPlots.find((item) => item.genealogy)?.genealogy,
      ...(retainAssignments && assignment ? { trialId: assignment, allocationId: assignment } : {}),
    };
  });
  return { plots, plotHistory, plotIssues };
}

export function retainedAllocations(allocations: TrialAllocation[], plots: LayoutPlot[]) {
  const members = new Map<string, LayoutPlot[]>();
  for (const plot of plots) {
    const id = plot.allocationId ?? plot.trialId;
    if (id === categoryAllocationId) continue;
    const group = members.get(id) ?? [];
    group.push(plot);
    members.set(id, group);
  }
  return allocations.flatMap((allocation) => {
    const group = members.get(allocation.id);
    if (!group?.length) return [];
    return [{ ...allocation, plotCount: group.length,
      startPlotId: group.some((plot) => plot.plotId === allocation.startPlotId) ? allocation.startPlotId : group[0].plotId,
      endPlotId: group.some((plot) => plot.plotId === allocation.endPlotId) ? allocation.endPlotId : group[group.length - 1].plotId }];
  });
}
