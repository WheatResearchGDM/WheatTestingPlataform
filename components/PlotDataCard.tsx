import type { LayoutPlot, PlotHistoryEntry } from '../domain/layout';
import { plotSpreadsheetInfo } from '../lib/plotSpreadsheetApply';

export default function PlotDataCard({ plot, trial, history, onClose }: {
  plot: LayoutPlot; trial: string; history?: PlotHistoryEntry[]; onClose: () => void;
}) {
  const { fields, latestUpload } = plotSpreadsheetInfo(history);
  return <aside className="plot-data-preview" aria-label={'Informações da parcela ' + plot.plotId}>
    <div className="plot-data-preview-head">
      <div><b>PlotID {plot.plotId}</b><small>{trial} · Linha {plot.row} · Coluna {plot.col}</small></div>
      <button type="button" aria-label="Fechar informações da parcela" onClick={onClose}>×</button>
    </div>
    {latestUpload ? <>
      <small className="plot-data-preview-file">Último arquivo: {latestUpload.fileName}</small>
      <dl className="plot-data-table">{fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </> : <small className="plot-data-preview-file">Parcela sem dados importados.</small>}
  </aside>;
}
