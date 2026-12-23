// SPDX-License-Identifier: MIT
// Signs release zips for the in-app updater: node scripts/sign-update.js <version> <zip>...
// The private key comes from UPDATE_SIGNING_KEY. Writes <zip>.sig next to each.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PUBLIC_KEY, signedText } = require('../src/updater.js');

const [version, ...zips] = process.argv.slice(2);
const key = process.env.UPDATE_SIGNING_KEY;
// Nothing is published unless installed copies will accept it.
const stop = why => { console.error('Not publishing: ' + why); process.exit(1); };
if (!key) stop('the UPDATE_SIGNING_KEY secret is missing.');
let publicHalf;
try {
  crypto.createPrivateKey(key);
  publicHalf = crypto.createPublicKey(key);
} catch (e) { stop('UPDATE_SIGNING_KEY is not a private key. It should start with "-----BEGIN EC PRIVATE KEY-----".'); }
if (!publicHalf.equals(crypto.createPublicKey(PUBLIC_KEY))) stop('UPDATE_SIGNING_KEY is not the private half of the key in src/updater.js.');
for (const zip of zips) {
  const text = signedText(version, path.basename(zip), crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex'));
  const signature = crypto.sign('sha256', text, key);
  fs.writeFileSync(zip + '.sig', signature.toString('base64'));
  console.log('Signed ' + zip);
}
