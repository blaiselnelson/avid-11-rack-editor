const test = require('node:test');
const assert = require('node:assert');
const { isReadOnlySafe } = require('../src/js/read-only.js');
const { makeBackupNamer } = require('../src/js/backup-names.js');
const { encode7bit, makeBody } = require('../simulator/rack.js');

test('read-only mode lets queries through', () => {
  for (const hex of ['F0 7E 7F 06 01 F7', 'F0 13 0B 0F 01 02 F7', 'F0 13 0B 0F 01 00 67 F7', 'f0 13 0b 0f 01 11 12 0f f7']) {
    assert.ok(isReadOnlySafe(hex), hex);
  }
});

test('read-only mode blocks everything else', () => {
  for (const hex of [
    'F0 13 0B 0F 00 02 00 05 F7',        // recall a rig
    'F0 13 0B 0F 00 03 05 00 F7',        // save
    'F0 13 0B 0F 00 00 05 01 02 F7',     // write a slot
    'F0 13 0B 0F 00 11 12 03 40 00 00 00 00 F7',
    'F0 13 0B 0F 02 02 00 05 F7',        // unknown direction
    'B0 11 40', 'C0 05',                 // control and program change
    'F0 13 0B 0F 01 02 F7 C0 05',        // something after a query
    'F0 13 0B 0F 01 02 F7 F0 13 0B 0F 00 02 00 05 F7',
    'F0 13 0B 0F 01 02', '', 'ZZ', 'F0 41 10 42 01 02 F7',
  ]) assert.ok(!isReadOnlySafe(hex), hex);
});

test('backup file names never collide, even when case is ignored', () => {
  const name = makeBackupNamer();
  const rigs = ['Lead', 'LEAD', 'Lead', 'Lead-1', 'lead-1', 'AC/DC', 'AC:DC', '', '...', '-unused-'];
  const files = rigs.map(name);
  assert.deepStrictEqual(files.slice(0, 3), ['Lead.tfx', 'LEAD-1.tfx', 'Lead-2.tfx']);
  assert.strictEqual(new Set(files.map(f => f.toLowerCase())).size, rigs.length);
  assert.ok(files.every(f => !/[\\/:]/.test(f) && f[0] !== '.'));
});

test('simulated rig data has the documented encoded size', () => {
  assert.strictEqual(encode7bit(makeBody(0)).length, 1107);
  assert.ok(encode7bit(makeBody(3)).every(b => b < 0x80));
});
