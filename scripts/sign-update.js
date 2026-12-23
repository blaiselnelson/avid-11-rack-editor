// SPDX-License-Identifier: MIT
// Signs release zips for the in-app updater: node scripts/sign-update.js <version> <zip>...
// The private key comes from UPDATE_SIGNING_KEY. Writes <zip>.sig next to each.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PUBLIC_KEY, signedText } = require('../src/updater.js');

const [version, ...zips] = process.argv.slice(2);
const key = process.env.UPDATE_SIGNING_KEY;
if (!PUBLIC_KEY && !key) { console.log('No signing key is set up yet, so the app will only announce this version.'); process.exit(0); }
if (!PUBLIC_KEY || !key) { console.error('The app has ' + (key ? 'no public key' : 'a public key but UPDATE_SIGNING_KEY is missing')); process.exit(1); }
for (const zip of zips) {
  const text = signedText(version, path.basename(zip), crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex'));
  const signature = crypto.sign('sha256', text, key);
  if (!crypto.verify('sha256', text, PUBLIC_KEY, signature)) { console.error('UPDATE_SIGNING_KEY does not match the key in src/updater.js'); process.exit(1); }
  fs.writeFileSync(zip + '.sig', signature.toString('base64'));
  console.log('Signed ' + zip);
}
