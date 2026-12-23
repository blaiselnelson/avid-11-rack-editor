// SPDX-License-Identifier: MIT
// Tells the user about a new version and installs it (src/updater.js).
function installUpdateNotice() {
  const api = window.electronAPI;
  const el = id => document.getElementById(id);
  const modal = el('update-modal');
  const close = () => modal.classList.remove('open');
  const show = function(title, detail, buttons) {
    el('update-title').textContent = title;
    el('update-detail').textContent = detail;
    el('update-cancel').textContent = buttons.install ? 'Not now' : 'Close';
    el('update-cancel').style.display = buttons.none ? 'none' : '';
    el('update-page').style.display = buttons.page ? '' : 'none';
    el('update-install').style.display = buttons.install ? '' : 'none';
    modal.classList.add('open');
  };
  let update = null;

  function offer() {
    const problem = update.blocked || (update.failedBefore ? 'The last try to install this version did not work.' : '');
    show('Version ' + update.version + ' is available',
      'You have ' + update.current + '.' + (problem ? '\n\n' + problem : '') + (update.notes ? '\n\n' + update.notes : ''),
      { install: !update.blocked, page: !!problem });
  }

  async function check(asked) {
    const res = await api.checkUpdate();
    update = res.ok ? res.update : null;
    if (update && !el('update-badge')) {
      const badge = document.createElement('button');
      badge.id = 'update-badge';
      badge.textContent = 'UPDATE AVAILABLE';
      badge.addEventListener('click', offer);
      el('read-only-badge').after(badge);
    }
    if (!asked) return;   // a check at launch never interrupts
    if (update) offer();
    else if (res.ok) show('11R Editor is up to date', '', {});
    else show('Could not check for updates', res.error, { page: true });
  }

  el('update-cancel').addEventListener('click', close);
  el('update-page').addEventListener('click', () => api.openReleasesPage());
  el('update-install').addEventListener('click', async function() {
    if (exportInProgress || importInProgress || scanInProgress) {
      show('Not yet', 'Wait for the backup or import to finish, then update.', {});
      return;
    }
    show('Downloading version ' + update.version, 'Starting…', { none: true });
    const res = await api.installUpdate();
    if (!res.ok) show('The update was not installed', res.error, { page: true });
  });
  api.onUpdateProgress(p => { el('update-detail').textContent = p < 100 ? p + '%' : 'Checking the download. The app will restart.'; });
  api.onMenuCheckUpdate(() => check(true));
  check(false);
}
