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
  } catch (e) { console.error(e); throw e; } finally { await quit(app, log); fs.rmSync(profile, { recursive: true, force: true }); }
});
