(() => {
  'use strict';
  const shell = document.querySelector('.app-shell');
  if (!shell) return;

  const toolRoot = new URL('.', document.currentScript.src);
  const paths = {
    ship:'M3 15l2-5 7-2 7 2 2 5-3 4H6z M7 9V5h10v4 M10 5V3h4v2 M12 8v9 M2 20q2 2 5 0 2 2 5 0 2 2 5 0 3 2 5 0',
    overview:'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
    log:'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 3v18m3-13h5m-5 4h5',
    inventory:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4',
    mooring:'M3 20h18M4 17h16M7 17v-6m10 6v-6M5 9a7 3 0 1 1 14 0A7 3 0 0 1 5 9ZM5 12c0 4 14 4 14 0M10 3h4',
    fans:'M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M10 11C6 7 9 2 14 2c4 0 2 5-1 8 M14 11c5-2 9 3 6 8-2 3-5-1-7-5 M11 14c-1 5-7 6-9 1-1-4 4-4 8-3',
    drencher:'M3 4h18M12 4v4M8 11l2-3h4l2 3z M6 14l-2 3m6-3-1 3m5-3 1 3m3-3 2 3M7 20l-.5 1m5.5-1v1m5-1 .5 1',
    plans:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16M15 5v16',
    crew:'M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M16 4a3.5 3.5 0 0 1 0 7m1 3q5 0 5 6',
    fire:'M3 21h18M6 21V3h12v18M9 6h6v15M12 13h.5',
    lsa:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M5.6 5.6l3.6 3.6m5.6 5.6 3.6 3.6m0-12.8-3.6 3.6m-5.6 5.6-3.6 3.6',
    sidebar:'M3 5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM9 4v16'
  };
  function icon(key) {
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',paths[key]);
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.classList.add('os-icon');
    svg.append(path);
    return svg;
  }
  const tools = [
    ['overview','../Inishmore-OS.html','Overview'],
    ['log','chief-log.html','Chief’s Log Book'],
    ['inventory','inventory.html','Inventory'],
    ['plans','ship-plans.html','Ship plans'],
    ['mooring','mooring.html','Mooring winches'],
    ['fans','car-deck-fans.html','Car deck fans'],
    ['crew','changeover.html','Crew changeover'],
    ['fire','fire-doors.html','Fire doors'],
    ['lsa','Inishmore-LSA-Planner.html','LSA launch planner'],
    ['drencher','drencher.html','Drencher system']
  ];
  const inner=shell.querySelector('.app-shell-inner');
  const brand=inner.querySelector('.app-brand');
  const mark=brand.querySelector('.app-flag');
  mark.replaceChildren(icon('ship'));
  const nav=document.createElement('nav');
  nav.id='os-navigation';
  nav.setAttribute('aria-label','Workspace');
  const toggle=document.createElement('button');
  toggle.type='button';
  toggle.className='os-toggle';
  toggle.setAttribute('aria-controls',nav.id);
  toggle.append(icon('sidebar'));
  const home=!!document.querySelector('.home-wrap');
  const groups = {log:'Operations',mooring:'Equipment',crew:'Crew & safety'};
  for(const [key,file,label] of tools){
    if(groups[key]){
      const group=document.createElement('span');
      group.textContent=groups[key];
      nav.append(group);
    }
    const link=document.createElement('a');
    link.href=new URL(file,toolRoot).href;
    link.title=label;
    link.append(icon(key),label);
    if((home && key==='overview') || link.pathname===location.pathname){
      link.setAttribute('aria-current','page');
      document.body.dataset.tool=key;
    }
    nav.append(link);
    document.querySelector('.home-wrap [data-col="'+key+'"] .glyph')?.replaceChildren(icon(key));
  }
  const status=document.createElement('span');
  status.className='os-status';
  status.setAttribute('role','status');
  status.textContent='Checking host…';
  inner.append(toggle,nav,status);
  // Keep focus targets and the Fire doors deck list below the visible bar.
  const toolbar=document.querySelector('#app-main h1')?.closest('#app-main > *');
  toolbar?.classList.add('os-toolbar');
  const barSize=new ResizeObserver(([entry])=>{
    document.documentElement.style.setProperty('--os-bar-height',entry.target.offsetHeight+'px');
  });
  const desktop=matchMedia('(min-width: 1150px)');
  function setOpen(open,persist=false){
    nav.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.title=(open?'Hide':'Show')+' sidebar';
    toggle.setAttribute('aria-label',toggle.title);
    const sidebar=desktop.matches && open;
    document.body.classList.toggle('os-sidebar',sidebar);
    barSize.disconnect();
    barSize.observe(sidebar && toolbar ? toolbar : shell,{box:'border-box'});
    if(persist && desktop.matches){
      try{localStorage.setItem('inishmore:sidebar',open?'open':'closed');}catch{}
    }
  }
  function restore(){
    let expanded=true;
    try{expanded=localStorage.getItem('inishmore:sidebar')!=='closed';}catch{}
    setOpen(desktop.matches && expanded);
  }
  desktop.addEventListener('change',restore);
  restore();
  toggle.addEventListener('click',()=>setOpen(nav.hidden,true));
  function dismiss(event){
    if(!desktop.matches && !nav.hidden && !shell.contains(event.target))setOpen(false);
  }
  document.addEventListener('click',dismiss);
  document.addEventListener('focusin',dismiss);
  shell.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !desktop.matches && !nav.hidden){
      setOpen(false);toggle.focus();
    }
  });
  const date=document.querySelector('#overview-date');
  if(date)date.textContent=new Intl.DateTimeFormat('en-GB',{dateStyle:'full'}).format(new Date());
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
    status.dataset.state = state;
    status.textContent = text;
  }

  if (window.location.protocol === 'file:') {
    setStatus('offline', 'Opened from a file');
    showHelp('For shared records, double-click Start-Inishmore.cmd in the project folder to open the hosted workspace.');
    return;
  }

  function unavailable() {
    setStatus('offline', 'Host unavailable');
    showHelp('Keep Inishmore OS running in the host PC’s tray. On another PC, use the address under Overview → Onboard access on the host.');
  }

  async function checkHost() {
    try {
      const response = await fetch(new URL('../api/health', toolRoot), {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000)
      });
      const health = response.ok && await response.json();
      if (health?.app !== 'inishmore-os' || health.status !== 'ok') throw new Error('Host unavailable');
      setStatus('connected', 'Host connected');
      if (help) showHelp('');
    } catch {
      unavailable();
    }
  }

  checkHost();
  window.addEventListener('online', checkHost);
  window.addEventListener('offline', unavailable);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkHost(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted) checkHost(); });
})();
