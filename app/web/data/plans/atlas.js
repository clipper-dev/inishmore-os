(() => {
  'use strict';
  const tools=window.IOSShipPicker;
  const node=(tag,text,cls) => {
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  };
  const byId=id=>document.getElementById(id);
  const button=(text,fn)=>{
    const b=node('button',text,'ship-btn ship-link');b.type='button';
    b.addEventListener('click',fn);return b;
  };
  const cap={equipment:'Equipment',job:'Job',location:'Location'};
  const filter=byId('search'),type=byId('record-type'),scope=byId('scope'),selected=byId('selected-point');
  let directory={equipment:[],locations:[]},jobs=[],rows=[],page=0,refreshSeq=0;
  let selectedGroup=[];
  const q=new URLSearchParams(location.search);
  const initial=tools.point({sectionId:q.get('section'),x:q.has('x')?Number(q.get('x')):null,y:q.has('y')?Number(q.get('y')):null});
  function mapMatches(row) {
    return (!type.value || type.value===row.type) && matchesText(row);
  }
  function matchesText(row) {
    const term=filter.value.trim().toLocaleLowerCase('en-GB');
    return !term || [row.name,row.category,row.locationName,tools.sectionById(row.sectionId)?.label].join(' ').toLocaleLowerCase('en-GB').includes(term);
  }
  const map=tools.mapView(byId('drawing'),{initialSection:q.get('section'),initialPoint:initial,
    markers:id=>rows.filter(r=>r.sectionId===id && tools.point(r) && mapMatches(r)),
    onSection:()=>{selectedGroup=[];page=0;renderList();},
    onChange:pin=>{selectedGroup=[];showSelection(pin);},
    onMark:group=>{selectedGroup=group;showSelection(map.pin);}
  });
  function rebuildRows(){
    const locations=new Map(directory.locations.map(l=>[l.id,l]));
    rows=directory.locations.map(l=>({...l,name:l.name,type:'location',locationName:l.name,category:'',original:l}));
    for(const e of directory.equipment){
      const location=locations.get(e.locationId);
      rows.push({type:'equipment',id:e.id,name:e.name,category:e.category,active:e.active,original:e,
        locationName:location?.name || '',sectionId:location?.sectionId || null,x:location?.x,y:location?.y});
    }
    for(const job of jobs){
      rows.push({...job,id:job.entryId,type:'job',name:job.title,locationName:locations.get(job.locationId)?.name || ''});
    }
    rows.sort((a,b)=>a.name.localeCompare(b.name,'en-GB',{numeric:true}) || a.type.localeCompare(b.type));
    map.refresh();renderList();
    if(map.pin){
      selectedGroup=rows.filter(r=>r.sectionId===map.pin.sectionId && tools.point(r) && Math.abs(r.x-map.pin.x)<.000001 && Math.abs(r.y-map.pin.y)<.000001 && mapMatches(r));
      showSelection(map.pin);
    }
  }
  function linkJob(id){
    const link=node('a','Open job','ship-btn ship-link');
    link.href='chief-log.html?entry='+encodeURIComponent(id);return link;
  }
  function showSelection(pin){
    selected.replaceChildren();selected.hidden=!pin;
    if(!pin)return;
    const content=node('div');
    if(selectedGroup.length){
      for(const r of selectedGroup){
        const p=node('p');p.append(node('b',r.name),document.createTextNode(' · '+cap[r.type]+' '));
        p.append(r.type==='job'?linkJob(r.id):button('Edit',()=>edit(r.type,r.original)));content.append(p);
      }
    }else content.append(node('strong','Selected point'));
    content.append(node('small',tools.pointLabel(pin)));
    selected.append(content,button('New location here',()=>edit('location',null,pin)));
  }
  function renderList() {
    const visible=rows.filter(row=>mapMatches(row) && (scope.value==='all' || (scope.value==='unassigned'?!row.sectionId:row.sectionId===map.sectionId)));
    const perPage=30;page=Math.max(0,Math.min(page,Math.ceil(visible.length/perPage)-1));
    const host=byId('atlas-rows');host.replaceChildren();
    if(!visible.length)host.append(node('p',scope.value==='section'?'No matching records on this drawing. Choose All drawings and unassigned to search the full directory.':'No matching records.','atlas-empty'));
    else{
      const wrap=node('div',undefined,'atlas-tablewrap'),table=node('table');
      table.setAttribute('aria-label','Equipment, locations and jobs');
      const head=node('thead'),tr=node('tr'),body=node('tbody');
      for(const [key,title] of [['name','Name'],['type','Type'],['location','Location'],['drawing','Drawing'],['actions','Actions']]){
        const th=node('th',title);th.scope='col';th.dataset.col=key;tr.append(th);
      }
      head.append(tr);table.append(head,body);
      for(const row of visible.slice(page*perPage,(page+1)*perPage)){
        const tr=node('tr');
        const drawing=tools.sectionById(row.sectionId);
        const text={name:row.name,type:row.category || cap[row.type],location:row.type==='location'?'—':row.locationName || '—',drawing:drawing?.label || 'Unassigned'};
        for(const key of ['name','type','location','drawing']){
          const td=node('td',text[key]);td.dataset.col=key;
          if(key==='name' && row.type==='equipment' && row.active===false)td.append(node('small','Withdrawn','atlas-row-note'));
          tr.append(td);
        }
        const td=node('td');td.dataset.col='actions';const actions=node('div',undefined,'ship-actions');
        if(tools.point(row))actions.append(button('View pin',()=>{
          map.select(row.sectionId,tools.point(row));selectedGroup=[row];showSelection(map.pin);
          byId('drawing').scrollIntoView({block:'start'});
        }));
        actions.append(row.type==='job'?linkJob(row.id):button('Edit',()=>edit(row.type,row.original)));
        td.append(actions);tr.append(td);body.append(tr);
      }
      wrap.append(table);host.append(wrap);
    }
    byId('match-count').textContent=visible.length?'Showing '+(page*perPage+1)+'–'+Math.min((page+1)*perPage,visible.length)+' of '+visible.length:'0 records';
    byId('previous').disabled=page===0;byId('next').disabled=(page+1)*perPage>=visible.length;
  }
  function notice(text,error=false){
    const out=byId('connection');out.textContent=text;out.classList.toggle('ship-error',error);
  }
  async function edit(kind,previous=null,defaults=null){
    try {
      const proposed={...(defaults || map.pin || {sectionId:map.sectionId})};
      if(kind==='equipment' && !previous && map.pin) {
        const nearby=directory.locations.filter(l=>tools.point(l) && l.sectionId===map.pin.sectionId && Math.abs(l.x-map.pin.x)<.000001 && Math.abs(l.y-map.pin.y)<.000001);
        if(nearby.length===1)proposed.locationId=nearby[0].id;
      }
      const record=await tools.editRecord(kind,previous,proposed);
      if(record){notice((kind==='location'?'Location':'Equipment')+' saved.');
        if (kind==='location' && tools.point(record))map.select(record.sectionId,tools.point(record));}
    }catch(err){notice(err.message,true);}
  }
  async function load() {
    const ticket=++refreshSeq;notice('Loading ship directory…');
    byId('reload-directory').disabled=true;
    const [cat,pins]=await Promise.allSettled([
      tools.catalog(true),
      location.protocol==='file:'?Promise.reject(Error('Open the shipboard server for job pins.')):
        fetch('/api/ship/pins',{cache:'no-store'}).then(async r=>{
          if(!r.ok)throw Error('Job pins could not be loaded. Refresh to retry.');const data=await r.json();
          if(!Array.isArray(data.pins))throw Error('Job pins could not be loaded. Refresh to retry.');
          return data.pins;
        })
    ]);
    if(ticket!==refreshSeq)return;
    let messages=[];
    if(cat.status==='fulfilled')directory=cat.value;else messages.push(cat.reason.message);
    if(pins.status==='fulfilled')jobs=pins.value;else if(location.protocol!=='file:')messages.push(pins.reason.message);
    byId('reload-directory').disabled=false;
    notice(messages.join(' '),messages.length>0);rebuildRows();
  }
  byId('new-location').addEventListener('click',()=>edit('location'));
  byId('new-equipment').addEventListener('click',()=>edit('equipment'));
  byId('reload-directory').addEventListener('click',load);
  for(const [control,event] of [[filter,'input'],[scope,'change'],[type,'change']]) control.addEventListener(event,()=>{
    page=0;selectedGroup=[];map.refresh();showSelection(map.pin);renderList();
  });
  byId('previous').addEventListener('click',()=>{page--;renderList();});
  byId('next').addEventListener('click',()=>{page++;renderList();});
  window.addEventListener('shipcatalogchange',e=>{directory=e.detail;rebuildRows();});
  window.IOSColumns?.mount({host:byId('directory-columns'),root:byId('atlas-rows'),key:'ship-directory',
    columns:[['name','Name',true],['type','Type'],['location','Location'],['drawing','Drawing'],['actions','Actions']]});
  showSelection(initial);void load();
})();
