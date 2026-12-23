// SPDX-License-Identifier: MIT
// File names for a full backup. Every slot must get its own file: Mac disks
// normally ignore case, so "Lead" and "LEAD" would overwrite each other, and a
// rig really named "Lead-1" must not collide with the second "Lead".
// Repeats follow Avid's own convention: Name.tfx, Name-1.tfx, Name-2.tfx.
function makeBackupNamer() {
  const used = new Set();
  const key = s => s.normalize('NFC').toLowerCase();
  return function(rigName) {
    let base = String(rigName || '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').trim();
    if (!base) base = '-unused-';
    if (base[0] === '.') base = '_' + base.slice(1);   // a leading dot would hide the file
    let name = base;
    for (let n = 1; used.has(key(name)); n++) name = base + '-' + n;
    used.add(key(name));
    return name + '.tfx';
  };
}

if (typeof module !== 'undefined') module.exports = { makeBackupNamer };
