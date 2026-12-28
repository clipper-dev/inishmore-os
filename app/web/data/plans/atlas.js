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
  let fireWork;
  function mapMatches(row) {
    if(type.value==='lsa' || type.value==='ffe'){
      const categories=type.value==='lsa'?['life-saving appliances','davits','lsa']:['fire-fighting equipment','ffe','fire fighting equipment'];
      return row.type==='equipment' && categories.includes(row.category.toLowerCase()) && matchesText(row);
    }
    return (!type.value || type.value===row.type) && matchesText(row);
  }
  function matchesText(row) {
    const term=filter.value.trim().toLocaleLowerCase('en-GB');
    return !term || [row.name,row.category,row.original?.notes,row.locationName,tools.sectionById(row.sectionId)?.label].join(' ').toLocaleLowerCase('en-GB').includes(term);
  }
  const map=tools.mapView(byId('drawing'),{atlas:true,fire:q.get('plan')==='fire',initialSection:q.get('section'),initialPoint:initial,
    markers:id=>rows.filter(r=>r.sectionId===id && tools.point(r) && mapMatches(r)),
    onSection:()=>{updateDownload();page=0;},
    onChange:pin=>{
      fireWork?.clear();
      if(location.protocol!=='file:'){
        const params=new URLSearchParams({section:map.sectionId});
        if(map.fire)params.set('plan','fire');
        if(pin){params.set('x',pin.x);params.set('y',pin.y);}
        history.replaceState(null,'','?'+params);
      }
      selectedGroup=[];showSelection(pin);renderList();
    },
    onMark:group=>{selectedGroup=group;showSelection(map.pin);}
  });
  function updateDownload(){
    fireWork?.draw();
    const download=byId('download-svg');
    download.href=map.source;
    download.download='Inishmore-'+(map.fire?'fire-':'')+map.sectionId+'.svg';
    byId('show-ga').setAttribute('aria-pressed',String(!map.fire));
    byId('show-fire').setAttribute('aria-pressed',String(map.fire));
    byId('source-pdf').href='plans/assets/'+(map.fire?'fire-control':'general-arrangement')+'.pdf';
    byId('plan-source').textContent=map.fire?'Fire control & safety · 31 Jan 2023 · Traced reference only. Verify against the approved plan.':'General arrangement · 2 Dec 2022 · Reference only';
  }
  for(const name of ['ga','fire'])byId('show-'+name).onclick=()=>{
    map.setFire(name==='fire');
    const url=new URL(location.href);
    if(map.fire)url.searchParams.set('plan','fire');
    else url.searchParams.delete('plan');
    if(location.protocol!=='file:')history.replaceState(null,'',url);
  };
  fireWork=window.IOSFireWork(map);
  updateDownload();
  if(map.fire && q.has('symbol'))fireWork.open(q.get('symbol'));
  window.addEventListener('equipmentworksaved',load);
  byId('reload-directory').addEventListener('click',window.IOSWorkStatus.refresh);
  function rebuildRows(){
    const locations=new Map(directory.locations.map(l=>[l.id,l]));
    rows=directory.locations.map(l=>({...l,name:l.name,type:'location',locationName:l.name,category:'',original:l}));
    for(const e of directory.equipment){
      const location=locations.get(e.locationId);
      const pin=tools.point(e.planPin) || location;
      rows.push({type:'equipment',id:e.id,name:e.name,category:e.category,active:e.active,original:e,
        locationName:location?.name || '',sectionId:pin?.sectionId || null,x:pin?.x,y:pin?.y});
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
  function newJob(row,pin){
    const link=node('a','New job','ship-btn ship-link');
    const params=new URLSearchParams({newJob:'1'});
    if(row)params.set(row.type+'Id',row.id);
    else for(const key of ['sectionId','x','y'])params.set(key,pin[key]);
    link.href='chief-log.html?'+params;
    return link;
  }
  function showSelection(pin){
    byId('new-equipment').textContent=pin?'New equipment here':'New equipment';
    byId('new-location').textContent=pin?'New location here':'New location';
    selected.replaceChildren();selected.hidden=!pin;
    if(!pin)return;
    const content=node('div');
    if(selectedGroup.length){
      for(const r of selectedGroup){
        const p=node('p');p.append(node('b',r.name),document.createTextNode(' · '+cap[r.type]+' '));
        if(r.type==='job')p.append(linkJob(r.id));
        else {
          p.append(button('Edit & notes',()=>edit(r.type,r.original)),newJob(r));
          if(r.original.notes)p.append(node('span',r.original.notes,'atlas-note'));
        }
        content.append(p);
      }
      content.append(node('small',tools.pointLabel(pin)));
    }else content.append(node('strong',tools.pointLabel(pin),'atlas-position'),newJob(null,pin));
    selected.append(content,button('Clear selection',()=>map.select(map.sectionId)));
  }
  function renderList() {
    const visible=rows.filter(row=>{
      if(!mapMatches(row))return false;
      if(scope.value==='section' && map.fire && fireWork.onDeck(row.original?.fireCode))return true;
      if(scope.value==='unpinned')return !tools.point(row);
      if(scope.value==='unassigned')return !row.sectionId;
      return scope.value==='all' || row.sectionId===map.sectionId;
    });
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
          if(key==='name' && row.original?.notes)td.append(node('small',row.original.notes,'atlas-row-note'));
          tr.append(td);
        }
        const td=node('td');td.dataset.col='actions';const actions=node('div',undefined,'ship-actions');
        if(row.original?.fireCode)actions.append(button('View symbol',()=>fireWork.open(row.original.fireCode)));
        if(tools.point(row))actions.append(button('View pin',()=>{
          map.select(row.sectionId,tools.point(row));selectedGroup=[row];showSelection(map.pin);
          byId('drawing').scrollIntoView({block:'start'});
        }));
        if(row.type==='job')actions.append(linkJob(row.id));
        else {
          actions.append(button('Edit & notes',()=>edit(row.type,row.original)),newJob(row));
          if(row.type==='equipment' && map.pin && !row.original.planPin)
            actions.append(button('Place here',()=>edit('equipment',row.original,{...map.pin,placeHere:true})));
        }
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
      if(kind==='equipment' && !previous){
        if(type.value==='lsa')proposed.category='Life-saving appliances';
        if(type.value==='ffe')proposed.category='Fire-fighting equipment';
      }
      if(kind==='equipment' && !previous && map.pin) {
        const nearby=directory.locations.filter(l=>tools.point(l) && l.sectionId===map.pin.sectionId && Math.abs(l.x-map.pin.x)<.000001 && Math.abs(l.y-map.pin.y)<.000001);
        if(nearby.length===1)proposed.locationId=nearby[0].id;
      }
      const record=await tools.editRecord(kind,previous,proposed);
      if(record){notice((kind==='location'?'Location':'Equipment')+' saved.');
        const pin=tools.point(kind==='equipment'?record.planPin:record);
        if(pin){
          map.select(pin.sectionId,pin);
          selectedGroup=rows.filter(r=>r.type===kind && r.id===record.id);
          showSelection(pin);
        }
        await load();
      }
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
  window.addEventListener('shipcatalogchange',e=>{directory=e.detail;rebuildRows();window.IOSEquipmentWork.refresh();});
  window.IOSColumns?.mount({host:byId('directory-columns'),root:byId('atlas-rows'),key:'ship-directory',
    columns:[['name','Name',true],['type','Type'],['location','Location'],['drawing','Drawing'],['actions','Actions']]});
  window.addEventListener('pageshow',event=>{if(event.persisted)void load();});
  showSelection(initial);void load();
})();
