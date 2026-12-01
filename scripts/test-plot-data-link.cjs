const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { normalizePlotId, normalizeSpreadsheetHeader } = load('lib/plotDataLink.ts');
assert.equal(normalizePlotId(' 000123 '), '000123', 'leading zeros remain part of the PlotID');
assert.equal(normalizePlotId(' plot-a '), 'PLOT-A', 'matching is trimmed and case-insensitive');
assert.equal(normalizePlotId('ＣＸ-１２'), 'CX-12', 'full-width Unicode characters normalize');
assert.equal(normalizeSpreadsheetHeader('Plot ID'), 'plotid');
assert.equal(normalizeSpreadsheetHeader('Genealogía'), 'genealogia');
console.log('PlotID matching normalization passed.');
