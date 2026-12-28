// Shared live indicators for the schematic pages. Only the legend changes
// on refresh. Never replace a target, its focus, or an open editor.
window.IOSWorkStatus=(()=>{
  'use strict';
  const legend=document.querySelector('.work-status');
  const svgNS='http://www.w3.org/2000/svg';
  let items={},state='Loading work status…',sequence=0;
  const jobPath='M0 -9A9 9 0 1 0 0 9A9 9 0 1 0 0 -9M-1 -5H1V1H-1ZM-1 3H1V5H-1Z';
  const notePath='M-8 -8H8V4L4 8H-8ZM-5 -4H5V-2H-5ZM-5 0H3V2H-5Z';
  const make=(tag,cls,text)=>{
    const node=document.createElement(tag);
    node.className=cls;node.textContent=text;return node;
  };
  function badge(target,jobs,note){
    const value=(jobs?'job':'')+(note?'note':'');
    if((target.dataset.work || '')===value)return;
    target.dataset.work=value;
    target.querySelector('.work-badges')?.remove();
    if(!value)return;
    const svg=target.namespaceURI===svgNS;
    const group=svg?document.createElementNS(svgNS,'g'):document.createElementNS(svgNS,'svg');
    group.setAttribute('class','work-badges');
    group.setAttribute('aria-hidden','true');
    const count=Number(!!jobs)+Number(note);
    if(svg){
      const rect=target.querySelector('rect');
      // Keep winch rope assignment dots at the top right unobstructed.
      const x=rect?rect.x.baseVal.value-3:30;
      const y=rect?rect.y.baseVal.value+7:-23;
      group.setAttribute('transform','translate('+x+' '+y+') scale('+(rect?2.45:1.55)+')');
    }else{
      group.setAttribute('viewBox','-11 -11 '+(count*22)+' 22');
      group.setAttribute('width',count*16);
      group.setAttribute('height',16);
    }
    function icon(what,path,second){
      const mark=document.createElementNS(svgNS,'path');
      mark.setAttribute('class','work-'+what);
      mark.setAttribute('d',path);
      mark.setAttribute('fill-rule','evenodd');
      if(second)mark.setAttribute('transform',svg?'translate(0 22)':'translate(22 0)');
      group.append(mark);
    }
    if(jobs)icon('job',jobPath,false);
    if(note)icon('note',notePath,jobs);
    target.append(group);
  }
  let lastNodes=[];
  function draw(){
    const visible=new Map();
    const nodes=document.querySelectorAll('[data-work-key],.fan[data-fan],#winches [data-station]');
    for(const node of nodes){
      const {workKey,fan,station}=node.dataset;
      const key=workKey || (fan?'fan-'+fan.replace('?',''):'winch-'+station);
      const {jobs=0,note=false}=items[key] || {};
      badge(node,jobs,note);
      const description=[jobs?jobs+' outstanding '+(jobs===1?'job':'jobs'):'',note?'Shared notes':''].filter(Boolean).join(' · ');
      if(description)node.setAttribute('aria-description',description);
      else node.removeAttribute('aria-description');
      if(node.classList.contains('fire-target')){
        node.title=[node.getAttribute('aria-label'),description].filter(Boolean).join(' · ');
      }
      if((jobs || note) && (!visible.has(key) || !node.dataset.boat))visible.set(key,node);
    }
    legend.hidden=!nodes.length;
    const details=legend.querySelector('details');
    const expanded=!!details?.open;
    const list=make('details','work-index','');
    list.open=expanded;
    let total=0,notes=0;
    for(const [key,node] of visible){
      const {jobs,note}=items[key];
      total+=jobs;notes+=Number(note);
      const title=node.getAttribute('aria-label') || node.textContent.trim();
      const b=make('button','work-jump',title+' · '+node.getAttribute('aria-description'));
      b.type='button';
      b.onclick=()=>{
        list.open=false;
        if(node.getAttribute('aria-pressed')!=='true')node.dispatchEvent(new MouseEvent('click',{bubbles:true}));
        if(!node.classList.contains('fire-target'))node.scrollIntoView({block:'center',inline:'center'});
      };
      list.append(b);
    }
    list.prepend(make('summary','',visible.size+' '+(visible.size===1?'item':'items')+' with work'));
    const contents=[make('span','work-legend-job',total+' outstanding '+(total===1?'job':'jobs')),
      make('span','work-legend-note',notes+' '+(notes===1?'item':'items')+' with notes')];
    if(visible.size)contents.push(list);
    if(state)contents.splice(0,contents.length,make('span','work-unavailable',state));
    const currentNodes=[...visible.values()];
    // A redraw can replace targets without changing the displayed counts.
    if(lastNodes.some((node,i)=>node!==currentNodes[i]) ||
       legend.innerHTML!==contents.map(el=>el.outerHTML).join(''))legend.replaceChildren(...contents);
    lastNodes=currentNodes;
    // Stacked views can depict the same boat. Count its work once per deck.
    for(const tab of document.querySelectorAll('.ship-tab[data-section^="deck-"]')){
      const deck=window.IOSFireSymbols.filter(s=>s.sectionId===tab.dataset.section ||
        (tab.dataset.section==='deck-7' && s.key.startsWith('lsa-lb')));
      const flags=deck.map(s=>items[s.key]).filter(Boolean);
      tab.classList.toggle('has-work-job',!!nodes.length && flags.some(s=>s.jobs));
      tab.classList.toggle('has-work-note',!!nodes.length && flags.some(s=>s.note));
    }
  }
  async function refresh(){
    const ticket=++sequence;
    try{
      const response=await fetch('/api/ship/work-status',{cache:'no-store'});
      const data=await response.json();
      if(!response.ok || !data.items)throw Error();
      if(ticket!==sequence)return;
      items=data.items;state='';
    }catch{
      if(ticket!==sequence)return;
      state='Work status unavailable · Check the connection to the host.';
      items={};
    }
    draw();
  }
  for(const name of ['focus','equipmentworksaved','shipcatalogchange','pageshow'])
    window.addEventListener(name,refresh);
  document.getElementById('refresh-data')?.addEventListener('click',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  setInterval(()=>{if(!document.hidden)refresh();},30000);
  draw();
  return {draw,refresh};
})();
