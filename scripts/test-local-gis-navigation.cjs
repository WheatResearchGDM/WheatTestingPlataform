const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs')();
const { addLocalGISTab, removeLocalGISTab } = load('lib/localGISNavigation.ts');

assert.deepEqual(Array.from(addLocalGISTab([], 'local-a')), ['local-a'], 'opening a location creates a tab');
assert.deepEqual(Array.from(addLocalGISTab(['local-a', 'local-b'], 'local-a')), ['local-b', 'local-a'], 'reopening a tab focuses it without duplicating it');
assert.deepEqual(Array.from(addLocalGISTab(['a', 'b', 'c'], 'd', 3)), ['b', 'c', 'd'], 'tab count stays within the configured limit');
const afterClose = Array.from(removeLocalGISTab(['a', 'b', 'c'], 'b'));
assert.deepEqual(afterClose, ['a', 'c'], 'closing one tab preserves its neighbors');
assert.equal(afterClose[afterClose.length - 1], 'c', 'the most recent remaining tab is available as fallback');
console.log('Local GIS navigation tabs passed.');
