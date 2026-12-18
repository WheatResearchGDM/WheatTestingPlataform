import type { LayoutSnapshot } from '../domain/layout';
import { isUtilityId } from './layoutValidation';

const headers = ['PlotID', 'Ensaio', 'ROW', 'COL', 'Genótipo', 'Pedigree', 'Observações'];
const widths = [18, 28, 10, 10, 28, 34, 48];

export async function buildPlotTemplate(snapshot: Pick<LayoutSnapshot, 'plots' | 'allocations' | 'settings'>) {
  const plots = (snapshot.plots ?? []).filter((plot) => !isUtilityId(plot.plotId));
  if (!plots.length) throw new Error('Carregue as parcelas do croqui para gerar o modelo.');
  plots.sort((a, b) => a.row - b.row || a.col - b.col);
  const names = new Map(snapshot.allocations?.map((allocation) => [allocation.id, allocation.name]));
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Plots', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  sheet.columns = headers.map((header, index) => ({ header, width: widths[index] }));
  sheet.getColumn(1).numFmt = '@';
  sheet.getRow(1).font = { bold: true };
  sheet.autoFilter = { from: 'A1', to: 'G1' };
  plots.forEach((plot, index) => {
    const id = plot.allocationId ?? plot.trialId;
    const name = names.get(id) ?? (id === 'UNASSIGNED' ? '' : snapshot.settings?.trialLabels?.[id] ?? '');
    const row = sheet.getRow(index + 2);
    [plot.plotId, name, plot.row, plot.col].forEach((value, col) => { row.getCell(col + 1).value = value; });
  });
  return workbook.xlsx.writeBuffer();
}

export async function downloadPlotTemplate(snapshot: Pick<LayoutSnapshot, 'plots' | 'allocations' | 'settings'>, mapName: string) {
  const buffer = await buildPlotTemplate(snapshot);
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  const name = mapName.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 90);
  link.download = 'modelo-plots-' + (name || 'croqui') + '.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
