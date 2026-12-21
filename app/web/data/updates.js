(() => {
  'use strict';
  const panel = document.querySelector('.release');
  if (!panel || location.protocol === 'file:') return;
  const title = panel.querySelector('strong');
  const detail = panel.querySelector('p');
  const reload = panel.querySelector('.release-reload');
  const force = panel.querySelector('.release-force');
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

  let firstStart, timer, last = '', busy = false, queued = false;
  async function refresh(request = false) {
    if (busy) {
      if (request === true) queued = true;
      return;
    }
    if (document.hidden && request !== true) return;
    busy = true;
    clearTimeout(timer);
    let delay = 15000;
    try {
      if (request === true) {
        force.disabled = true;
        last = '';
        title.textContent = 'Requesting update…';
        const result = await fetch('/api/updates/check', {
          method:'POST', headers:{'X-Inishmore-Update':'check'}, signal:AbortSignal.timeout(4000)
        });
        if (!result.ok && result.status !== 409) {
          title.textContent = 'Could not request an update';
          detail.textContent = 'Open Overview at localhost on the host PC and try again.';
          delay = 6000;
          return;
        }
      }
      const response = await fetch('/api/updates', {cache:'no-store', signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw Error();
      const info = await response.json();
      const {state, version, running, main, checkedAt, appliedAt, startedAt} = info;
      if (!Object.hasOwn(labels, state)) throw Error();
      const working = ['checking','restarting'].includes(state);
      if (working || state === 'unreported') delay = 1500;
      const key = JSON.stringify(info);
      if (key === last) return;
      last = key;
      firstStart ??= startedAt;
      reload.hidden = firstStart === startedAt;
      force.hidden = !info.local;
      force.disabled = !info.canForce || working;
      force.title = info.canForce ? 'Check main now and restart the host if the app has changed' :
        'Launch the updated tray using Start-Inishmore.cmd';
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
      if (info.local && (state === 'unreported' || info.launcher || (!info.canForce && state !== 'manual'))) {
        const notes = {
          restart: 'Use Stop host in the tray, then reopen Start-Inishmore.cmd once.',
          custom: 'Custom launcher left unchanged.',
          unavailable: 'Could not update the launcher. Check write access to the installation folder.'
        };
        if (info.launcher === 'restart') title.textContent = 'Inishmore OS v' + version + ' · Tray update ready';
        detail.append((detail.textContent ? ' · ' : '') + (notes[info.launcher] || 'To enable Force update, choose Stop host in the tray and reopen Start-Inishmore.cmd.'));
      }
      if (state === 'manual') detail.append(' Use a standard ZIP launch to enable automatic checks.');
      if (state === 'checking' && !checkedAt) detail.append(' Checking the app files against main.');
    } catch {
      last = '';
      delay = 3000;
      force.disabled = true;
      panel.dataset.state = 'offline';
      title.textContent = 'Waiting for the host…';
      detail.textContent = 'Update status will refresh when the host reconnects.';
    } finally {
      panel.hidden = false;
      busy = false;
      if (queued && !force.disabled) {
        queued = false;
        refresh(true);
      } else {
        queued = false;
        timer = setTimeout(refresh, delay);
      }
    }
  }
  force.addEventListener('click', () => refresh(true));
  reload.addEventListener('click', () => location.reload());
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('online', refresh);
  refresh();
})();
