// SPDX-License-Identifier: MIT
// In-app updates. Runs in the main process.
//
// macOS's built-in updater only accepts apps signed with an Apple certificate,
// which this app does not have. So this downloads the new version's zip from the
// project's GitHub releases, checks it, and swaps the app once it has quit.
//
// The check is a signature. Each release's zip is signed with a private key that
// only the project's release step can use, and only once the owner approves it
// (.github/workflows/mac.yml). This is the public half: without a matching
// signature nothing is installed, whoever published the file. While it is null
// the app only tells the user about new versions.
const PUBLIC_KEY = null;

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const REPO = 'blaiselnelson/avid-11-rack-editor';
const BUNDLE_ID = 'io.github.blaiselnelson.avid-11-rack-editor';

// Tests point this at a server on this computer. Nothing else is accepted.
const testFeed = /^http:\/\/127\.0\.0\.1:\d+\//.test(process.env.UPDATE_TEST_FEED || '') ? process.env.UPDATE_TEST_FEED : null;
const FEED = testFeed || 'https://api.github.com/repos/' + REPO + '/releases?per_page=20';
const DOWNLOADS = testFeed || 'https://github.com/' + REPO + '/releases/download/';

const publicKey = testFeed ? process.env.UPDATE_TEST_KEY : PUBLIC_KEY;

// What gets signed. The version and name are in it so that an old or different
// file cannot be passed off as this one.
const signedText = (version, name, sha256) => Buffer.from(['11R Editor update', version, name, sha256].join('\n'));

function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Picks the newest release that has a zip for this kind of Mac.
function pickUpdate(releases, current, arch, downloads) {
  const suffix = arch === 'arm64' ? 'Apple-Silicon.zip' : 'Intel.zip';
  let best = null;
  for (const r of releases) {
    const version = String(r.tag_name).replace(/^v/, '');
    if (r.draft || !/^\d+\.\d+\.\d+$/.test(version) || !isNewer(version, best ? best.version : current)) continue;
    const name = '11R-Editor-' + version + '-' + suffix;
    const asset = (r.assets || []).find(a => a.name === name);
    if (!asset || !asset.browser_download_url.startsWith(downloads)) continue;
    best = { version, name, notes: r.body || '', url: asset.browser_download_url };
  }
  return best;
}

async function findUpdate(fetch, current, arch) {
  const res = await fetch(FEED, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error('GitHub answered ' + res.status);
  return pickUpdate(await res.json(), current, arch, DOWNLOADS);
}

const run = (cmd, args) => new Promise((resolve, reject) =>
  execFile(cmd, args, (err, stdout, stderr) => err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout.trim())));

// Why the app cannot replace itself where it is, or null if it can.
function blockedReason(appPath) {
  if (!publicKey) return 'This copy cannot install updates itself. Get the new version from the download page.';
  if (!appPath.endsWith('.app')) return 'This copy was not installed as an app.';
  if (appPath.includes('/AppTranslocation/') || appPath.startsWith('/Volumes/')) {
    return 'Quit, drag 11R Editor into your Applications folder, open it from there, and try again.';
  }
  try {
    fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
    fs.accessSync(appPath, fs.constants.W_OK);
  } catch (e) { return 'Your Mac account is not allowed to change apps in ' + path.dirname(appPath) + '.'; }
  return null;
}

// Downloads and checks the update, and leaves it in a folder next to the app so
// that the swap is only a rename. Returns that folder.
async function prepareUpdate(fetch, update, appPath, onProgress) {
  const stage = fs.mkdtempSync(path.join(path.dirname(appPath), '.11r-editor-update-'));
  try {
    const res = await fetch(update.url);
    if (!res.ok) throw new Error('The download failed (' + res.status + ').');
    const total = Number(res.headers.get('content-length')) || 0;
    const zip = path.join(stage, 'update.zip');
    const out = fs.openSync(zip, 'w');
    const hash = crypto.createHash('sha256');
    let got = 0;
    try {
      for await (const chunk of res.body) {
        fs.writeSync(out, chunk);
        hash.update(chunk);
        got += chunk.length;
        if (total) onProgress(Math.floor(got / total * 100));
      }
    } finally { fs.closeSync(out); }
    const sig = await fetch(update.url + '.sig');
    const signature = Buffer.from(sig.ok ? await sig.text() : '', 'base64');
    if (!crypto.verify('sha256', signedText(update.version, update.name, hash.digest('hex')), publicKey, signature)) {
      throw new Error('This download is not signed by the 11R Editor project, or it was damaged. Nothing was changed.');
    }

    await run('/usr/bin/ditto', ['-x', '-k', zip, path.join(stage, 'new')]);
    fs.unlinkSync(zip);
    const found = fs.readdirSync(path.join(stage, 'new')).filter(f => f.endsWith('.app'));
    if (found.length !== 1) throw new Error('The download does not contain the app.');
    fs.renameSync(path.join(stage, 'new', found[0]), path.join(stage, 'new.app'));
    const fresh = path.join(stage, 'new.app');
    const plist = key => run('/usr/bin/plutil', ['-extract', key, 'raw', path.join(fresh, 'Contents', 'Info.plist')]);
    if (await plist('CFBundleIdentifier') !== BUNDLE_ID || await plist('CFBundleShortVersionString') !== update.version) {
      throw new Error('The download is not the expected version.');
    }
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', fresh]);
    return stage;
  } catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}

// Waits for this process to end, swaps the app and opens it. If the new app
// cannot be put in place, the old one goes back.
const SWAP = [
  'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done',
  'pid=$1; app=$2; stage=$3; shift 3',
  'if mv "$app" "$stage/old.app"; then mv "$stage/new.app" "$app" || mv "$stage/old.app" "$app"; fi',
  'if [ -d "$app" ]; then rm -rf "$stage"; fi',
  'open "$app" --args "$@"',
].join('\n');

function swapAfterQuit(appPath, stage, args) {
  spawn('/bin/sh', ['-c', SWAP, 'sh', String(process.pid), appPath, stage, ...args],
    { detached: true, stdio: 'ignore', cwd: '/' }).unref();
}

module.exports = { PUBLIC_KEY, signedText, findUpdate, pickUpdate, blockedReason, prepareUpdate, swapAfterQuit, testing: !!testFeed };
