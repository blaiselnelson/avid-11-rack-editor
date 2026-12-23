// SPDX-License-Identifier: MIT
// Signs release zips for the in-app updater: node scripts/sign-update.js <version> <zip>...
// The private key comes from UPDATE_SIGNING_KEY. Writes <zip>.sig next to each.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PUBLIC_KEY, signedText } = require('../src/updater.js');

const [version, ...zips] = process.argv.slice(2);
const key = process.env.UPDATE_SIGNING_KEY;
// Nothing is published unsigned.
if (!PUBLIC_KEY || !key) { console.error('Signing is not set up: PUBLIC_KEY in src/updater.js or UPDATE_SIGNING_KEY is missing'); process.exit(1); }
for (const zip of zips) {
  const text = signedText(version, path.basename(zip), crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex'));
  const signature = crypto.sign('sha256', text, key);
  if (!crypto.verify('sha256', text, PUBLIC_KEY, signature)) { console.error('UPDATE_SIGNING_KEY does not match the key in src/updater.js'); process.exit(1); }
  fs.writeFileSync(zip + '.sig', signature.toString('base64'));
  console.log('Signed ' + zip);
}
