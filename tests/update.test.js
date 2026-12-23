// Has the built app update itself: serves a pretend newer version from this
// computer and checks that the installed copy is replaced and opens again.
// macOS only; run after `npm run build`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const { _electron } = require('playwright');
const { signedText } = require('../src/updater.js');

const sh = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const built = path.join(__dirname, '..', 'dist', process.arch === 'arm64' ? 'mac-arm64' : 'mac', '11R Editor.app');

test('the installed app replaces itself with a newer version', { timeout: 150000 }, async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), '11r-update-')));
  const installed = path.join(dir, 'Apps', '11R Editor.app');
  const fresh = path.join(dir, 'fresh', '11R Editor.app');
  const plist = app => path.join(app, 'Contents', 'Info.plist');
  const version = app => sh('plutil', '-extract', 'CFBundleShortVersionString', 'raw', plist(app));
  for (const to of [installed, fresh]) sh('ditto', built, to);
  sh('plutil', '-replace', 'CFBundleShortVersionString', '-string', '99.0.0', plist(fresh));
  sh('codesign', '--force', '--deep', '--sign', '-', fresh);
  const zip = path.join(dir, 'update.zip');
  sh('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', fresh, zip);
  const data = fs.readFileSync(zip);
  const name = '11R-Editor-99.0.0-' + (process.arch === 'arm64' ? 'Apple-Silicon' : 'Intel') + '.zip';
  const text = signedText('99.0.0', name, crypto.createHash('sha256').update(data).digest('hex'));
  const newKey = () => crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ours = newKey();
  let signature = crypto.sign('sha256', text, newKey().privateKey);   // somebody else's

  const server = http.createServer((req, res) => {
    if (req.url === '/update.zip') { res.setHeader('content-length', data.length); res.end(data); return; }
    if (req.url === '/update.zip.sig') { res.end(signature.toString('base64')); return; }
    res.end(JSON.stringify([{ tag_name: 'v99.0.0', body: 'Pretend notes', html_url: '', assets: [{
      name, browser_download_url: feed + 'update.zip' }] }]));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const feed = 'http://127.0.0.1:' + server.address().port + '/';
  const running = () => spawnSync('pgrep', ['-f', installed + '/Contents/MacOS/']).status === 0;
  try {
    const app = await _electron.launch({
      executablePath: path.join(installed, 'Contents', 'MacOS', '11R Editor'),
      args: ['--simulator', '--user-data-dir=' + path.join(dir, 'profile')],
      env: { ...process.env, UPDATE_TEST_FEED: feed,
        UPDATE_TEST_KEY: ours.publicKey.export({ type: 'spki', format: 'pem' }) },
    });
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      page = app.windows().find(w => w.url().endsWith('index.html'));
      if (!page) await new Promise(r => setTimeout(r, 100));
    }
    await page.click('#update-badge', { timeout: 30000 });
    assert.match(await page.textContent('#update-detail'), /Pretend notes/);

    // A download signed with any other key is refused.
    await page.click('#update-install');
    await page.waitForFunction(() => /not signed/.test(document.getElementById('update-detail').textContent), null, { timeout: 30000 });
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'Apps')), ['11R Editor.app']);
    await page.click('#update-cancel');

    signature = crypto.sign('sha256', text, ours.privateKey);
    await page.click('#update-badge');
    const gone = app.waitForEvent('close', { timeout: 60000 });
    await page.click('#update-install');
    await gone;
    for (let i = 0; i < 100 && !(fs.existsSync(plist(installed)) && version(installed) === '99.0.0' && running()); i++) {
      await new Promise(r => setTimeout(r, 200));
    }
    assert.strictEqual(version(installed), '99.0.0');
    assert.ok(running(), 'the new version opened');
    sh('codesign', '--verify', '--deep', '--strict', installed);
    for (let i = 0; i < 50 && fs.readdirSync(path.join(dir, 'Apps')).length > 1; i++) await new Promise(r => setTimeout(r, 100));
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'Apps')), ['11R Editor.app'], 'nothing is left behind');
  } finally {
    server.close();
    spawnSync('pkill', ['-f', dir]);   // only copies started from this test's own folder
  }
});
