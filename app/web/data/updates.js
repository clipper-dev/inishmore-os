(() => {
  'use strict';
  const panel = document.querySelector('.release');
  if (!panel || location.protocol === 'file:') return;
  const title = panel.querySelector('strong');
  const detail = panel.querySelector('p');
  const reload = panel.querySelector('button');
  const labels = {
    checking: 'Checking GitHub for updates…',
    current: 'App matches main',
    restarting: 'Update downloaded · Restarting host…',
    applied: 'Update installed · Host restarted',
    failed: 'Check failed · Retrying in five minutes',
    rollback: 'Update failed to start · Previous app restored',
    manual: 'Automatic updates off for this launch',
    unreported: 'Update status unavailable'
  };
  const time = stamp => new Date(stamp).toLocaleString('en-GB', {dateStyle:'medium', timeStyle:'medium'});
  function commit(hash) {
    const link = document.createElement('a');
    link.href = 'https://github.com/clipper-dev/inishmore-os/commit/' + hash;
    link.textContent = hash.slice(0, 8);
    link.title = 'View commit ' + hash + ' on GitHub';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  let firstStart, timer, last = '', busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    clearTimeout(timer);
    let delay = 15000;
    try {
      const response = await fetch('/api/updates', {cache:'no-store', signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw Error();
      const info = await response.json();
      const {state, version, running, main, checkedAt, appliedAt, startedAt} = info;
      if (!Object.hasOwn(labels, state)) throw Error();
      if (['checking','restarting','unreported'].includes(state)) delay = 3000;
      const key = JSON.stringify(info);
      if (key === last) return;
      last = key;
      firstStart ??= startedAt;
      reload.hidden = firstStart === startedAt;
      panel.dataset.state = state;
      title.textContent = 'Inishmore OS v' + version + ' · ' + labels[state];
      detail.replaceChildren();
      if (running) detail.append('Running ', commit(running));
      if (main && main !== running) {
        if (running) detail.append(' · ');
        detail.append(state === 'failed' ? 'Last known main ' : 'GitHub main ', commit(main));
      }
      if (checkedAt) detail.append((detail.textContent ? ' · ' : '') + 'Last check ' + time(checkedAt));
      if (appliedAt) detail.append(' · Installed ' + time(appliedAt));
      if (state === 'unreported' || info.launcher) {
        const notes = {
          restart: 'Use Stop host in the tray, then reopen Start-Inishmore.cmd once.',
          custom: 'Custom launcher left unchanged.',
          unavailable: 'Could not update the launcher. Check write access to the installation folder.'
        };
        if (info.launcher === 'restart') title.textContent = 'Inishmore OS v' + version + ' · Tray update ready';
        detail.append((detail.textContent ? ' · ' : '') + (notes[info.launcher] || 'This launcher does not report update checks.'));
      }
      if (state === 'manual') detail.append(' Use a standard ZIP launch to enable automatic checks.');
      if (state === 'checking' && !checkedAt) detail.append(' Checking the app files against main.');
    } catch {
      last = '';
      delay = 3000;
      panel.dataset.state = 'offline';
      title.textContent = 'Waiting for the host…';
      detail.textContent = 'Update status will refresh when the host reconnects.';
    } finally {
      panel.hidden = false;
      busy = false;
      timer = setTimeout(refresh, delay);
    }
  }
  reload.addEventListener('click', () => location.reload());
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', refresh);
  refresh();
})();
