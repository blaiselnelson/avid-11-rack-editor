// SPDX-License-Identifier: MIT
// READ-ONLY MODE. Every launch starts in it. The badge in the status bar opens a
// dialog that turns editing on, which needs a full backup of the rack first.
//
// Two layers while editing is off:
//   1. isReadOnlySafe() is the actual guarantee. sendHex (transport.js) is the
//      only place MIDI leaves the app, and it drops anything this rejects.
//      It is an allowlist: only messages known to be queries get through.
//   2. installReadOnlyGuard() stops the controls from moving, so the window
//      never shows a value the rack does not have.

// Rack queries are F0 13 0B 0F 01 [cmd] ... F7. Direction 01 means "request";
// 00 means "set" (Technical Reference, section 2). Program and control changes
// are refused too: they switch rigs or change settings.
function isReadOnlySafe(hex) {
  const parts = String(hex).trim().split(/\s+/);
  if (!parts.every(p => /^[0-9a-f]{2}$/i.test(p))) return false;
  const b = parts.map(p => parseInt(p, 16));
  if (b.length < 6 || b[0] !== 0xF0 || b[b.length - 1] !== 0xF7) return false;
  // One message only: no second message hidden behind the first.
  if (b.slice(1, -1).some(x => x > 0x7F)) return false;
  // Universal identity request, used for the firmware check.
  if (b.length === 6 && b[1] === 0x7E && b[2] === 0x7F && b[3] === 0x06 && b[4] === 0x01) return true;
  return b.length >= 7 && b[1] === 0x13 && b[2] === 0x0B && b[3] === 0x0F && b[4] === 0x01;
}

// Messages that name a slot past Z4 (0x67). Writing there damaged the state of a
// real rack and could crash its driver (Technical Reference, section 15), so
// these are refused even while editing is on.
function isBadSlotWrite(hex) {
  const b = String(hex).trim().split(/\s+/).map(p => parseInt(p, 16));
  if (b[0] !== 0xF0 || b[1] !== 0x13 || b[4] !== 0x00) return false;
  const beyond = n => !(n <= 0x67);
  if (b[5] === 0x00 || b[5] === 0x03) return beyond(b[6]);
  if (b[5] === 0x04) return b[6] !== 0x00 || beyond(b[7]);
  if (b[5] === 0x02) return !(b[6] <= 0x01) || beyond(b[7]);
  return false;
}

// Controls that never change the rack. Everything else is inert.
const READ_ONLY_ALLOWED = [
  '#read-only-badge', '#edit-lock-modal', '#update-badge', '#update-modal', '#rack-save-modal',
  '#btn-export-all-rigs', '#bank-export-modal', '#backup-result-modal', '#export-dirty-modal', '#btn-scan-skip',
  '#btn-save-menu', '#save-dd-disk', '#save-dd-cancel',
  '#btn-patches', '#matrix-tools', '#matrix-close-btn', '#matrix-scroll',
  '#btn-about', '#about-overlay', '#btn-manual', '#btn-restart-bridge', '#watchdog-overlay',
  '#btn-settings', '.settings-btn', '.settings-ctl-btn', '.size-btn',
  '.chain-thumb', '#number-display-btn', 'button[id^="btn-"][id$="-close"]', 'a[href]',
].join(',');
// ...except these, which sit inside an allowed area but recall a rig.
const READ_ONLY_DENIED = '#matrix-scroll td, #matrix-scroll th';

function readOnlyAllows(target) {
  if (!target || !target.closest) return true;
  if (target.closest(READ_ONLY_DENIED)) return false;
  return !!target.closest(READ_ONLY_ALLOWED);
}

function showEditingState() {
  const badge = document.getElementById('read-only-badge');
  document.body.classList.toggle('read-only', !editingOn);
  badge.textContent = editingOn ? 'EDITING ON' : 'READ-ONLY';
  badge.title = editingOn
    ? 'Changes go to your Eleven Rack. Click to turn editing off.'
    : 'This app is not changing anything on your Eleven Rack. Click to turn editing on.';
}

function setEditing(on) {
  editingOn = on;
  appLog('Editing turned ' + (on ? 'ON' : 'OFF'));
  showEditingState();
}

async function openEditDialog() {
  const backup = await window.electronAPI.getFullBackup();
  document.getElementById('edit-lock-detail').textContent = backup
    ? 'Your last full backup is from ' + new Date(backup.date).toLocaleString() + ', in ' + backup.dir + '. ' +
      'With editing on, controls change the rack as you move them. A rig is only kept when you save it to a slot.'
    : 'Before this app changes anything, back up all 104 rigs so you can put them back. ' +
      'The backup covers your rigs, not rack-wide settings such as the main volume or the input.';
  document.getElementById('edit-lock-backup').textContent = backup ? 'Back up again' : 'Back up now';
  document.getElementById('edit-lock-on').style.display = backup ? '' : 'none';
  document.getElementById('edit-lock-modal').classList.add('open');
}

function installReadOnlyGuard() {
  const badge = document.createElement('button');
  badge.id = 'read-only-badge';
  document.getElementById('statusbar').prepend(badge);
  showEditingState();

  const modal = document.getElementById('edit-lock-modal');
  const close = () => modal.classList.remove('open');
  badge.addEventListener('click', function() {
    if (editingOn) setEditing(false);
    else openEditDialog();
  });
  document.getElementById('edit-lock-cancel').addEventListener('click', close);
  document.getElementById('edit-lock-backup').addEventListener('click', function() {
    close();
    document.getElementById('btn-export-all-rigs').click();
  });
  document.getElementById('edit-lock-on').addEventListener('click', async function() {
    close();
    // Ask again: the backup may have been moved while the dialog was open.
    if (await window.electronAPI.getFullBackup()) setEditing(true);
    else openEditDialog();
  });

  const flash = function() {
    badge.classList.remove('flash');
    void badge.offsetWidth;   // restart the animation
    badge.classList.add('flash');
  };
  const block = function(e) {
    if (editingOn || readOnlyAllows(e.target)) return;
    e.stopImmediatePropagation();
    // Leave wheel alone so the page still scrolls.
    if (e.type !== 'wheel') e.preventDefault();
    if (e.type === 'mousedown' && e.target.closest('button,select,input,canvas,[draggable="true"],td')) flash();
  };
  ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu',
   'wheel', 'dragstart', 'drop', 'input', 'change'].forEach(function(type) {
    window.addEventListener(type, block, { capture: true, passive: false });
  });
  window.addEventListener('keydown', function(e) {
    if (editingOn || e.metaKey || e.ctrlKey || e.key === 'Tab' || e.key === 'Escape') return;
    if (readOnlyAllows(document.activeElement) && document.activeElement !== document.body) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}

if (typeof module !== 'undefined') module.exports = { isReadOnlySafe, isBadSlotWrite };
