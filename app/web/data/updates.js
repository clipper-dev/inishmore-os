(() => {
  'use strict';
  const panel = document.querySelector('.release');
  if (!panel || location.protocol === 'file:') return;
  const title = panel.querySelector('strong');
  const detail = panel.querySelector('p');
  const reload = panel.querySelector('.release-reload');
  const force = panel.querySelector('.release-force');
  const share = panel.querySelector('.release-share');
  const access = panel.querySelector('#onboard-access');
  const addresses = access.querySelector('ul');
  share.addEventListener('click', () => {
    access.hidden = !access.hidden;
    share.setAttribute('aria-expanded', String(!access.hidden));
  });

  function showAddresses(lan) {
    share.hidden = !Array.isArray(lan);
    if (share.hidden) {
      access.hidden = true;
      share.setAttribute('aria-expanded', 'false');
      return;
    }
    addresses.replaceChildren();
    for (const url of lan) {
      // Only a literal IPv4 HTTP URL can be written to a Windows shortcut.
      if (!/^http:\/\/(?:\d{1,3}\.){3}\d{1,3}:\d{1,5}\/$/.test(url)) continue;
      const row = document.createElement('li');
      const address = document.createElement('code');
      address.textContent = url;
      const shortcut = document.createElement('a');
      shortcut.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent('[InternetShortcut]\r\nURL=' + url + '\r\n');
      shortcut.download = 'Open Inishmore OS.url';
      shortcut.textContent = 'Save shortcut';
      shortcut.setAttribute('aria-label', 'Save shortcut for ' + url);
      row.append(address, shortcut);
      addresses.append(row);
    }
    if (!addresses.children.length) {
      const row = document.createElement('li');
      row.textContent = 'No onboard address available. Check the network connection and host settings.';
      addresses.append(row);
    }
  }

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
  const reasons = {
    network: 'Check the host PC’s connection to GitHub and its proxy settings.',
    timeout: 'GitHub timed out. Check the connection on the host PC.',
    certificate: 'GitHub certificate check failed. Check the host PC’s clock and network.',
    access: 'GitHub access denied. Check the host network or proxy.',
    limit: 'GitHub request limit reached. Allow the automatic retry.',
    space: 'Free space on the host PC’s Windows user drive.',
    folder: 'Update folder locked or read-only. Check the host PC’s folder permissions.',
    verification: 'Downloaded files failed verification. The current app is still running.',
    changed: 'GitHub main changed during download. Try Force update again.',
    download: 'Download failed. Check that the host PC can reach GitHub.',
    worker: 'Updater could not run. Check the launcher files with Fix-Update-Inishmore.cmd.'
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
      showAddresses(info.local ? info.lan : undefined);
      force.hidden = !info.local;
      force.disabled = !info.canForce || working;
      force.title = info.canForce ? 'Check main now and restart the host if the app has changed' :
        'Launch the updated tray using Start-Inishmore.cmd';
      panel.dataset.state = state;
      title.textContent = 'Inishmore OS v' + version + ' · ' + labels[state];
      detail.replaceChildren();
      if (state === 'failed' && Object.hasOwn(reasons,info.reason)) detail.append(reasons[info.reason]);
      if (running) detail.append(detail.textContent ? ' · Running ' : 'Running ', commit(running));
      if (main && main !== running) {
        if (detail.textContent) detail.append(' · ');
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
      showAddresses();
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
