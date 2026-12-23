// SPDX-License-Identifier: MIT
// READ-ONLY MODE. On unless the app is started with --allow-writes.
//
// Two layers:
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

// Controls that never change the rack. Everything else is inert.
const READ_ONLY_ALLOWED = [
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

function installReadOnlyGuard() {
  document.body.classList.add('read-only');
  const badge = document.createElement('span');
  badge.id = 'read-only-badge';
  badge.textContent = 'READ-ONLY';
  badge.title = 'This app is not changing anything on your Eleven Rack. Use the rack to switch rigs; the window follows.';
  document.getElementById('statusbar').prepend(badge);

  const flash = function() {
    badge.classList.remove('flash');
    void badge.offsetWidth;   // restart the animation
    badge.classList.add('flash');
  };
  const block = function(e) {
    if (readOnlyAllows(e.target)) return;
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
    if (e.metaKey || e.ctrlKey || e.key === 'Tab' || e.key === 'Escape') return;
    if (readOnlyAllows(document.activeElement) && document.activeElement !== document.body) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}

if (typeof module !== 'undefined') module.exports = { isReadOnlySafe };
