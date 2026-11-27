(() => {
  'use strict';

  const shell = document.querySelector('.app-shell');
  if (!shell) return;

  const toolRoot = new URL('.', document.currentScript.src);
  const tools = [
    ['chief-log.html', 'Chief Officer’s log'],
    ['inventory.html', 'Inventory'],
    ['mooring.html', 'Mooring ropes'],
    ['ship-plans.html', 'Ship plans'],
    ['changeover.html', 'Crew changeover'],
    ['fire-doors.html', 'Fire doors'],
    ['Inishmore-LSA-Planner.html', 'LSA launch planner']
  ];

  const menu = document.createElement('details');
  menu.className = 'app-tools';
  const summary = document.createElement('summary');
  summary.textContent = 'Tools';
  const nav = document.createElement('nav');
  nav.className = 'app-tools-nav';
  nav.setAttribute('aria-label', 'Switch shipboard tool');

  for (const [file, label] of tools) {
    const link = document.createElement('a');
    link.href = new URL(file, toolRoot).href;
    link.textContent = label;
    if (link.pathname === window.location.pathname) link.setAttribute('aria-current', 'page');
    nav.append(link);
  }
  menu.append(summary, nav);
  shell.querySelector('.app-shell-inner').append(menu);

  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener('keydown', (event) => {
    if (menu.open && event.key === 'Escape') {
      menu.open = false;
      summary.focus();
    }
  });
  nav.addEventListener('click', () => { menu.open = false; });

  const status = document.querySelector('[data-app-connection]');
  let help;

  function showHelp(text) {
    if (!help) {
      help = document.createElement('p');
      help.className = 'app-help';
      help.setAttribute('role', 'status');
      help.append(document.createElement('span'));
      shell.after(help);
    }
    help.firstElementChild.textContent = text;
    help.hidden = !text;
  }

  function setStatus(state, text) {
    if (!status) return;
    status.dataset.state = state;
    status.textContent = text;
  }

  if (window.location.protocol === 'file:') {
    setStatus('offline', 'Opened from a file');
    showHelp('For shared records, double-click Start-Inishmore.cmd in the project folder to open the hosted workspace.');
    return;
  }

  if (!status) return;

  async function checkHost() {
    try {
      const response = await fetch(new URL('../api/health', toolRoot), {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000)
      });
      const health = response.ok && await response.json();
      if (health?.app !== 'inishmore-os' || health.status !== 'ok') throw new Error('Host unavailable');
      setStatus('connected', 'Connected to host');
      if (help) showHelp('');
    } catch {
      setStatus('offline', 'Host unavailable');
      showHelp('On the host PC, open Start-Inishmore.cmd and leave its window open. On another PC, use the address shown in that window.');
    }
  }

  checkHost();
  window.addEventListener('online', checkHost);
  window.addEventListener('pageshow', (event) => { if (event.persisted) checkHost(); });
})();
