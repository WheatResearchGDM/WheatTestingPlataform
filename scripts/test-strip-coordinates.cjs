const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { assignStripCoordinates } = load('lib/stripCoordinates.ts');
assert.deepEqual(assignStripCoordinates([
  { plotId: '1', row: 4, col: 8 },
  { plotId: '2', row: 4, col: 9 },
  { plotId: '3', row: 4, col: 10 },
]).map(({ trialRow, trialCol }) => [trialRow, trialCol]), [[1, 1], [1, 2], [1, 3]], 'horizontal strips restart columns at one');
assert.deepEqual(assignStripCoordinates([
  { plotId: '1', row: 10, col: 3 },
  { plotId: '2', row: 11, col: 3 },
  { plotId: '3', row: 12, col: 3 },
]).map(({ trialRow, trialCol }) => [trialRow, trialCol]), [[1, 1], [2, 1], [3, 1]], 'vertical strips restart rows at one');
console.log('Allocated strip row/column sequencing passed.');
