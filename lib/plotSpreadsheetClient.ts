import type { PlotJoinTarget } from './plotDataLink';

export type PlotSpreadsheetResult = { records: Record<string, Record<string, string>>; trialsByCell: Record<string, string>; totalRows: number; matchedRows: number; unmatchedRows: number; ambiguousRows: number; duplicateRows: number; fileName: string; sheetName: string };
type WorkerReply = ({ type: 'progress'; processed: number; total: number } & Partial<PlotSpreadsheetResult>) | ({ type: 'complete' } & PlotSpreadsheetResult) | { type: 'error'; message: string };

/** Parse an Excel control sheet in a dedicated worker so large workbooks do not block the map UI. */
export async function linkSpreadsheetToPlots(file: File, targets: PlotJoinTarget[], onProgress?: (processed: number, total: number) => void, signal?: AbortSignal): Promise<PlotSpreadsheetResult> {
  const buffer = await file.arrayBuffer();
  if (signal?.aborted) throw new DOMException('Operação cancelada.', 'AbortError');
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/plotSpreadsheet.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = () => { if (settled) return; settled = true; signal?.removeEventListener('abort', abort); worker.terminate(); };
    const abort = () => { finish(); reject(new DOMException('Operação cancelada.', 'AbortError')); };
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const message = event.data;
      if (message.type === 'progress') { onProgress?.(message.processed, message.total); return; }
      finish();
      if (message.type === 'error') reject(new Error(message.message));
      else resolve(message);
    };
    worker.onerror = (event) => { finish(); reject(new Error(event.message || 'Falha ao processar a planilha em segundo plano.')); };
    worker.postMessage({ buffer, targets, fileName: file.name }, [buffer]);
  });
}
