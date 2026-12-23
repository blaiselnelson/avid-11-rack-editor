const test = require('node:test');
const assert = require('node:assert');
const { isReadOnlySafe, isBadSlotWrite } = require('../src/js/read-only.js');
const { makeBackupNamer } = require('../src/js/backup-names.js');
const { pickUpdate } = require('../src/updater.js');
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

test('writes outside the user slots are recognised', () => {
  for (const hex of ['F0 13 0B 0F 00 00 68 01 F7', 'F0 13 0B 0F 00 03 68 00 F7', 'F0 13 0B 0F 00 04 01 05 41 00 F7',
    'F0 13 0B 0F 00 02 00 68 F7', 'F0 13 0B 0F 00 02 02 05 F7', 'F0 13 0B 0F 00 03 F7']) assert.ok(isBadSlotWrite(hex), hex);
  for (const hex of ['F0 13 0B 0F 00 00 67 01 F7', 'F0 13 0B 0F 00 03 67 00 F7', 'F0 13 0B 0F 00 04 00 67 41 00 F7',
    'F0 13 0B 0F 00 02 01 05 F7', 'F0 13 0B 0F 00 11 70 03 40 00 00 00 00 F7', 'B0 11 7F']) assert.ok(!isBadSlotWrite(hex), hex);
});

test('the newest release for this kind of Mac is offered', () => {
  const from = 'https://example.test/dl/';
  const release = (v, more) => ({ tag_name: 'v' + v, body: 'n', html_url: 'p', assets: [{
    name: '11R-Editor-' + v + '-Intel.zip', browser_download_url: from + v }], ...more });
  const pick = (list, arch) => (pickUpdate(list, '0.2.0', arch || 'x64', from) || {}).version;
  assert.strictEqual(pick([release('0.3.0'), release('0.10.0'), release('0.9.1')]), '0.10.0');
  assert.strictEqual(pick([release('0.2.0'), release('0.1.9')]), undefined);
  assert.strictEqual(pick([release('0.3.0', { draft: true })]), undefined);
  assert.strictEqual(pick([release('0.3.0')], 'arm64'), undefined);
  const elsewhere = release('0.3.0');
  elsewhere.assets[0].browser_download_url = 'https://evil.test/x';
  assert.strictEqual(pick([elsewhere]), undefined);
});
