const csvSeparators = [';', ',', '\t'];
const maxRecords = 250001;

function csvSeparator(text: string) {
  const counts = new Map(csvSeparators.map((item) => [item, 0]));
  let quoted = false;
  for (const character of text) {
    if (character === '"') quoted = !quoted;
    if (quoted) continue;
    if (character === '\r' || character === '\n') break;
    if (counts.has(character)) counts.set(character, counts.get(character)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

function decodeCsv(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(buffer);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('windows-1252').decode(buffer); }
}

/** Read Excel-style CSV without coercing identifiers, even when cells are quoted or span multiple lines. */
export function parsePlotCsv(buffer: ArrayBuffer) {
  let text = decodeCsv(buffer).trimStart();
  const separatorLine = /^sep=([;,\t])\r?\n/i.exec(text);
  if (separatorLine) text = text.slice(separatorLine[0].length).trimStart();
  const delimiter = separatorLine?.[1] ?? csvSeparator(text);
  const records: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  function pushField() {
    row.push(field.trim());
    field = '';
    if (row.length > 500) throw new Error('O CSV tem mais de 500 colunas.');
  }
  function pushRow() {
    pushField();
    if (row.some(Boolean)) records.push(row);
    row = [];
    if (records.length > maxRecords) throw new Error('O CSV ultrapassa 250.000 linhas de dados. Divida-o em arquivos menores.');
  }
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (quoted || !field.trim()) quoted = !quoted;
      else field += character;
    } else if (!quoted && character === delimiter) pushField();
    else if (!quoted && (character === '\r' || character === '\n')) {
      pushRow();
      if (character === '\r' && text[index + 1] === '\n') index += 1;
    } else field += character;
  }
  if (quoted) throw new Error('Há uma célula do CSV com aspas abertas. Confira o arquivo antes de importar.');
  if (field || row.length) pushRow();
  return records;
}
