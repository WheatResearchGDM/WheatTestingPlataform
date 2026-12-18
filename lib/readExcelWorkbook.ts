const spreadsheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function unprefixSpreadsheetXml(xml: string) {
  const root = /<(?![?!])[\w.:-]+\b[^>]*>/.exec(xml)?.[0];
  const declaration = root && [...root.matchAll(/\bxmlns:([\w.-]+)\s*=\s*(["'])([^"']+)\2/g)]
    .find((match) => match[3] === spreadsheetNamespace);
  if (!declaration) return xml;
  const prefix = declaration[1].replace(/\./g, '\\.');
  if (!root?.startsWith('<' + declaration[1] + ':')) return xml;
  const unprefixed = xml.replace(new RegExp('(<\\/?)' + prefix + ':([\\w.-]+)', 'g'), '$1$2');
  if (/\bxmlns\s*=/.test(root)) return unprefixed;
  return unprefixed.replace(declaration[0], declaration[0] + ' xmlns="' + spreadsheetNamespace + '"');
}

/** Accept Open XML spreadsheet tags written with an explicit namespace prefix. */
export async function readExcelWorkbook(buffer: ArrayBuffer) {
  const { Workbook } = await import('exceljs');
  try {
    const workbook = new Workbook();
    await workbook.xlsx.load(buffer);
    if (workbook.worksheets.length) return workbook;
  } catch { /* Retry the namespace variant before reporting a file error. */ }

  try {
    const dependency = await import('jszip');
    const zip = await (typeof dependency.loadAsync === 'function' ? dependency : dependency.default).loadAsync(buffer);
    const sheets = zip.file(/^xl\/(?:workbook|styles|sharedStrings|worksheets\/[^/]+|tables\/[^/]+)\.xml$/);
    const updates = await Promise.all(sheets.map(async (entry) => {
      const xml = await entry.async('string');
      return { name: entry.name, xml, normalized: unprefixSpreadsheetXml(xml) };
    }));
    if (updates.some((item) => item.xml !== item.normalized)) {
      for (const item of updates) if (item.xml !== item.normalized) zip.file(item.name, item.normalized);
      const workbook = new Workbook();
      await workbook.xlsx.load(await zip.generateAsync({ type: 'arraybuffer' }));
      if (workbook.worksheets.length) return workbook;
    }
  } catch { /* Report the same actionable message for unreadable workbooks. */ }
  throw new Error('Não foi possível ler as abas da planilha. Confira se o arquivo abre no Excel e salve uma cópia no formato .xlsx.');
}
