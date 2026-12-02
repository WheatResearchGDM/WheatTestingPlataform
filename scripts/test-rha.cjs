const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { rhaCode, rhaLabel } = load('lib/rha.ts');
for (const [value, code, label] of [
  ['RHA I', 'RHA_1', 'RHA I'],
  ['RHA II', 'RHA_2', 'RHA II'],
  ['RHA III', 'RHA_3', 'RHA III'],
  ['RHA IV', 'RHA_4', 'RHA IV'],
  ['RHA_4', 'RHA_4', 'RHA IV'],
  ['4', 'RHA_4', 'RHA IV'],
]) {
  assert.equal(rhaCode(value), code, `normalize ${value}`);
  assert.equal(rhaLabel(value), label, `label ${value}`);
}
console.log('RHA I–IV normalization passed.');
