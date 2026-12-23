// Runs the whole app against the simulated rack. Needs Playwright and, on Linux,
// a display (xvfb-run). Playwright 1.66 cannot drive Electron 28; 1.63 can.
// SCREENSHOT=<file.png> also saves a picture.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright');
const { makeBody, rigName, SLOTS } = require('../simulator/rack.js');

const root = path.join(__dirname, '..');

async function launch(env) {
  console.error('  starting app');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), '11r-'));
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [root, '--simulator', '--logs', '--user-data-dir=' + profile, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, ...env },
  });
  const log = () => {
    const dir = path.join(profile, 'logs');
    return fs.existsSync(dir) ? fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('') : '(no log)';
  };
  let page;
  try {
    for (let i = 0; i < 100 && !page; i++) {
      page = app.windows().find(w => w.url().endsWith('index.html'));
      if (!page) await new Promise(r => setTimeout(r, 100));
    }
    await page.waitForFunction('appRevealed === true', null, { timeout: 30000 });
  } catch (e) {
    // Without this the app keeps running and the test never ends.
    console.error('App did not start. Session log:\n' + log().slice(-6000));
    app.process().kill('SIGKILL');
    throw e;
  }
  console.error('  app started');
  return { app, page, profile, log };
}

// Quits the way Cmd+Q does. A bound on the wait turns a stuck quit into a failure.
async function quit(app, log) {
  const closed = app.close().then(() => true);
  const stuck = new Promise(r => setTimeout(() => r(false), 15000).unref());
  if (await Promise.race([closed, stuck])) return;
  const text = log();
  app.process().kill('SIGKILL');
  assert.fail('App did not quit. End of session log:\n' + text.split('\n').filter(l => !/BRIDGE/.test(l)).slice(-40).join('\n'));
}

async function waitFor(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.fail('Timed out waiting for: ' + what);
}

async function backUp(app, page, folder, name) {
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, folder);
  console.error('  backup: ' + name);
  await page.click('#btn-export-all-rigs');
  await page.fill('#bank-export-input', name);
  await page.click('#bank-export-ok');
  await page.waitForSelector('#backup-result-modal.open', { timeout: 90000 });
  const title = await page.textContent('#backup-result-title');
  const detail = await page.textContent('#backup-result-detail');
  console.error('  ' + title);
  await page.click('#backup-result-ok');
  return { title, detail };
}

test('shows the current rig, backs up every slot, and writes nothing', { timeout: 120000 }, async () => {
  const { app, page, profile, log } = await launch();
  try {
    assert.strictEqual(await page.textContent('#patch-name'), rigName(0));
    assert.ok(await page.isVisible('#read-only-badge'));
    if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });

    // Try to change things: buttons, wheel and keys do nothing.
    const before = await page.evaluate(() => ({ slot: currentSlot, vol: valRigVol.value }));
    for (const id of ['#btn-next', '#btn-next-bank', '#btn-tuner', '#btn-mute-main', '#btn-import-rigs']) {
      await page.click(id, { force: true });
    }
    await page.keyboard.press('ArrowRight');
    assert.deepStrictEqual(await page.evaluate(() => ({ slot: currentSlot, vol: valRigVol.value })), before);
    // Calling the send functions directly is refused too.
    assert.strictEqual(await page.evaluate(() => sendHex('F0 13 0B 0F 00 02 00 05 F7')), false);

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), '11r-backup-'));
    const result = await backUp(app, page, folder, 'My Rack');
    assert.strictEqual(result.title, 'Backup complete', result.detail);
    const dir = path.join(folder, 'My Rack');
    const xml = fs.readFileSync(path.join(dir, 'My Rack.xml'), 'utf8');
    const listed = [...xml.matchAll(/<bank type_="string">"(\w+)"<\/bank>\s*<file type_="string">"([^"]+)"/g)];
    assert.strictEqual(listed.length, SLOTS);
    assert.strictEqual(new Set(listed.map(l => l[2].toLowerCase())).size, SLOTS);
    listed.forEach(([, , file], slot) => {
      const tfx = fs.readFileSync(path.join(dir, file));
      assert.strictEqual(tfx.length, 1024);
      assert.ok(tfx.subarray(56).equals(Buffer.from(makeBody(slot))), 'slot ' + slot);
    });
    assert.ok(fs.existsSync(path.join(folder, 'My Rack.zip')));

    const again = await backUp(app, page, folder, 'My Rack');
    assert.strictEqual(again.title, 'Backup failed');
    assert.match(again.detail, /already exists/);

    // Saving a rig to disk only reads, so it works.
    await page.click('#btn-save-menu');
    await page.click('#save-dd-disk');
    await page.click('#rack-save-ok');
    await waitFor(() => /TFX saved/.test(log()), 'rig saved to disk');

    // Someone picks another rig on the rack itself: the window follows.
    await page.evaluate(() => bridgeWs.send(JSON.stringify({ cmd: 'simulate_select', slot: 5 })));
    await page.waitForFunction(n => document.getElementById('patch-name').textContent === n, rigName(5));

    // The simulated rack logs every write it receives, from startup onward.
    const session = log();
    assert.ok(session.includes('Simulated Eleven Rack ready'));
    assert.ok(!session.includes('received a write'));
    assert.ok(session.includes('Read-only: blocked F0 13 0B 0F 00 02 00 05 F7'));
  } catch (e) { console.error(e); throw e; } finally { await quit(app, log); fs.rmSync(profile, { recursive: true, force: true }); }
});

test('says so when some slots could not be read', { timeout: 120000 }, async () => {
  const { app, page, profile, log } = await launch({ SIMULATOR_SILENT_SLOTS: '5,17' });
  try {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), '11r-backup-'));
    const result = await backUp(app, page, folder, 'Partial');
    assert.strictEqual(result.title, 'Backup is incomplete');
    assert.match(result.detail, /102 of 104/);
    assert.match(result.detail, /B2, E2/);
    // Not good enough to turn editing on.
    await page.click('#read-only-badge');
    await page.waitForSelector('#edit-lock-modal.open');
    assert.ok(!await page.isVisible('#edit-lock-on'));
  } catch (e) { console.error(e); throw e; } finally { await quit(app, log); fs.rmSync(profile, { recursive: true, force: true }); }
});

test('edits, saves, loads and restores rigs once a full backup exists', { timeout: 240000 }, async () => {
  const { app, page, profile, log } = await launch();
  const step = text => console.error('  ' + text);
  const gate = () => page.evaluate(() => Number(document.getElementById('gate-thresh-wrap').dataset.value));
  const shows = (name, slot) => waitFor(() => page.evaluate(([n, s]) =>
    document.getElementById('patch-name').textContent === n && currentSlot === s && currentParamHi >= 0, [name, slot]), name);
  const pick = async (slot, name) => {
    await page.evaluate(s => goToSlot(s), slot);
    await shows(name, slot);
    await page.waitForTimeout(1500);   // the rest of the rig is read after its name
  };
  // Drags the gate knob, which reads its real value first, and returns the new one.
  const turnGate = async up => {
    const before = await gate();
    const box = await (await page.$('#gate-thresh-wrap canvas')).boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + (up ? -40 : 40), { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const after = await gate();
    assert.notStrictEqual(after, before, 'the knob moved');
    return after;
  };
  const saveRig = async name => {
    await page.click('#btn-save-menu');
    await page.click('#save-dd-rack');
    await page.fill('#rack-save-input', name);
  };
  const files = dir => [...fs.readFileSync(path.join(dir, path.basename(dir) + '.xml'), 'utf8')
    .matchAll(/<file type_="string">"([^"]+)"/g)].map(m => fs.readFileSync(path.join(dir, m[1])));
  const choose = file => app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, file);
  try {
    // No backup yet: the dialog only offers to make one.
    await page.click('#read-only-badge');
    await page.waitForSelector('#edit-lock-modal.open');
    assert.ok(!await page.isVisible('#edit-lock-on'));
    await page.click('#edit-lock-cancel');

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), '11r-backup-'));
    assert.strictEqual((await backUp(app, page, folder, 'Before')).title, 'Backup complete');
    assert.ok(!log().includes('received a write'));

    // A backup that has been moved away does not count.
    fs.renameSync(path.join(folder, 'Before'), path.join(folder, 'Gone'));
    await page.click('#read-only-badge');
    await page.waitForSelector('#edit-lock-modal.open');
    assert.ok(!await page.isVisible('#edit-lock-on'));
    await page.click('#edit-lock-cancel');
    fs.renameSync(path.join(folder, 'Gone'), path.join(folder, 'Before'));

    await page.click('#read-only-badge');
    await page.click('#edit-lock-on');
    await page.waitForFunction(() => document.getElementById('read-only-badge').textContent === 'EDITING ON');
    if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT.replace('.png', '-editing.png') });

    step('unsaved edit');
    await pick(8, rigName(8));
    const original = await gate();
    await turnGate(true);
    await pick(9, rigName(9));
    await pick(8, rigName(8));
    assert.strictEqual(await gate(), original, 'an unsaved edit is gone after switching rigs');

    step('saved edit');
    const edited = await turnGate(true);
    await saveRig('My Edit');
    await page.click('#rack-save-ok');
    await waitFor(() => /Save confirmed/.test(log()), 'save');
    await page.waitForTimeout(1500);
    const again = await turnGate(false);   // the blocks were renumbered by the save
    assert.notStrictEqual(again, edited);
    await pick(9, rigName(9));
    await pick(8, 'My Edit');
    assert.strictEqual(await gate(), edited, 'the saved edit is still there');

    step('save to another slot');
    await saveRig('Copy');
    await page.click('#rack-save-slot-label');
    await page.click('#matrix-scroll td[data-raw-slot="50"]');
    await page.click('#rack-save-ok');
    await shows('Copy', 50);
    await page.waitForTimeout(1500);
    assert.strictEqual(await gate(), edited);

    step('mono, chain order and rig volume');
    await page.evaluate(() => sendMonoStereo(true));
    await waitFor(() => page.evaluate(() => currentParamHi >= 0), 'chain map');
    await page.waitForTimeout(800);
    await page.evaluate(() => sendChainOrder([...currentChain].reverse()));
    await page.waitForTimeout(1500);
    assert.strictEqual(await page.evaluate(() => currentChain[0].slotId), 0x05);
    await turnGate(false);   // still reaches the amp after the move
    await page.evaluate(() => sendCC(17, 33));
    await page.waitForFunction(() => document.getElementById('rig-vol-wrap').dataset.value === '33');

    step('load a rig from a file');
    const before = files(path.join(folder, 'Before'));
    const tfx = path.join(folder, 'one.tfx');
    fs.writeFileSync(tfx, before[20]);
    await choose(tfx);
    await page.click('#btn-load-tfx');
    await waitFor(() => /Load complete/.test(log()), 'load');
    assert.strictEqual(await page.textContent('#patch-name'), rigName(20));
    const damaged = Buffer.from(before[21]);
    damaged[900] ^= 0x55;
    fs.writeFileSync(tfx, damaged);
    await page.click('#btn-load-tfx');
    await page.waitForSelector('#import-confirm-modal.open');
    assert.match(await page.textContent('#import-confirm-list'), /Nothing was loaded/);
    await page.click('#import-confirm-cancel');

    step('factory slots');
    for (const hex of ['F0 13 0B 0F 00 03 68 00 F7', 'F0 13 0B 0F 00 04 01 05 41 00 F7', 'F0 13 0B 0F 00 00 7F 01 F7']) {
      assert.strictEqual(await page.evaluate(h => sendHex(h), hex), false);
    }
    await pick(104 + 3, 'Factory 4');
    await saveRig('From Factory');
    assert.strictEqual(await page.textContent('#rack-save-slot-label'), 'A4');
    await page.click('#rack-save-ok');
    await shows('From Factory', 3);

    step('restore the backup');
    const changed = await backUp(app, page, folder, 'Changed');
    assert.strictEqual(changed.title, 'Backup complete');
    const differs = files(path.join(folder, 'Changed')).map((f, i) => f.equals(before[i]) ? -1 : i).filter(i => i >= 0);
    assert.deepStrictEqual(differs, [3, 8, 50], 'only the slots that were saved to changed');
    await choose(path.join(folder, 'Before', 'Before.xml'));
    // The app gives a real rack a second per rig to object; the simulated one answers at once.
    await page.evaluate(() => { const real = sleep; window.sleep = ms => real(Math.min(ms, 40)); });
    await page.click('#btn-import-rigs');
    await page.click('#import-confirm-ok');
    await page.waitForFunction(() => /104 of 104/.test(document.getElementById('import-confirm-list').textContent), null, { timeout: 60000 });
    await page.click('#import-confirm-cancel');
    await backUp(app, page, folder, 'After');
    files(path.join(folder, 'After')).forEach((f, i) => assert.ok(f.equals(before[i]), 'slot ' + i + ' is back to how it was'));

    step('editing off again');
    await page.click('#read-only-badge');
    assert.strictEqual(await page.textContent('#read-only-badge'), 'READ-ONLY');
    assert.strictEqual(await page.evaluate(() => sendHex('B0 11 40')), false);
    assert.ok(!log().includes('ignored that write'), 'every write was one the rack accepts');
  } catch (e) { console.error(e, log().split('\n').filter(l => /ignored/.test(l))); throw e; } finally { await quit(app, log); fs.rmSync(profile, { recursive: true, force: true }); }
});
