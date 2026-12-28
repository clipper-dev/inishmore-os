/* Ship's shared equipment, named locations and GA coordinates. */
window.IOSShipPicker = (() => {
  'use strict';
  const endpoint = '/api/ship/';
  const sections = () => window.IOSPlanSections || [];
  const sectionById = id => sections().find(row => row.id === id);
  const idOf = value => Number.isSafeInteger(Number(value)) && Number(value)>0 ? Number(value) : null;
  const unit = value => Number.isFinite(value) && value>=0 && value<=1;
  const point = v => v && sectionById(v.sectionId) && unit(v.x) && unit(v.y) ?
    {sectionId:v.sectionId,x:v.x,y:v.y} : null;
  const round = v => Math.round(Math.max(0,Math.min(1,v))*1e6)/1e6;
  const rowById = (rows,id) => rows.find(r => r.id===id);
  const nameSort = (a,b) => a.name.localeCompare(b.name,'en',{numeric:true,sensitivity:'base'});
  const el = (tag,text,cls) => {
    const node=document.createElement(tag);
    if (text!==undefined) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  function button(text,fn,cls='') {
    const b=el('button',text,'ship-btn '+cls); b.type='button';
    if (fn) b.addEventListener('click',fn);
    return b;
  }
  function label(text,control) {
    const l=el('label',undefined,'ship-label'); l.append(el('span',text),control); return l;
  }
  function opt(value,text) {
    const node=el('option',text); node.value=value; return node;
  }
  function status(node,text,error=false) {
    node.textContent=text; node.classList.toggle('ship-error',error);
  }
  let cache=null, requestInFlight=null, generation=0;
  async function request(path,options={}) {
    if(location.protocol==='file:') throw Error('Open Inishmore OS from the onboard server to use the shared directory.');
    let response;
    try { response=await fetch(endpoint+path,{cache:'no-store',...options}); }
    catch { throw Error('Cannot reach the shipboard server. Check the connection and try again.'); }
    const body=await response.json().catch(()=>({}));
    if (!response.ok) throw Object.assign(new Error(body.error || 'The shipboard server could not complete this request.'),{status:response.status});
    return body;
  }
  async function catalog(fresh=false) {
    if (!fresh && cache) return cache;
    if (requestInFlight) return requestInFlight;
    const start=generation;
    requestInFlight=request('catalog').then(data=>{
      if (!Array.isArray(data.equipment)||!Array.isArray(data.locations)) throw Error('The ship directory is unavailable. Check the running server version.');
      if (start===generation || !cache) cache=data;
      return cache;
    }).finally(()=>{requestInFlight=null;});
    return requestInFlight;
  }
  async function saveRecord(kind,previous,fields) {
    const key=kind==='equipment'?'equipment':'locations';
    const data=await request(key+(previous?'/'+previous.id:''),{
      method:previous?'PATCH':'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(previous?{...fields,revision:previous.revision}:fields)
    });
    const saved=data[kind];
    if (!saved || !idOf(saved.id)) throw Error('Unexpected save response. Refresh the directory before trying again.');
    const current=cache || await catalog();
    generation++;
    cache={...current,[key]:[...current[key].filter(r=>r.id!==saved.id),saved].sort(nameSort)};
    window.dispatchEvent(new CustomEvent('shipcatalogchange',{detail:cache}));
    return saved;
  }

  // All map calculations are in fractions of the image element itself, even while the viewport scrolls.
  function mapView(host,{atlas=false,fire=false,initialSection,initialPoint=null,markers=()=>[],onChange=()=>{},onMark=()=>{},onSection=()=>{}}={}) {
    const list=sections(),held=point(initialPoint);
    let section=sectionById(held?.sectionId || initialSection) || list[0];
    let pin=held, percent=100, scrollEpoch=0, pan=null, showPins=true, dragged=false;
    const outer=el('div',undefined,'ship-map');
    const bar=el('div',undefined,'ship-map-tools');
    const selector=el('select'), zoom=el('select');
    for(const s of list) selector.append(opt(s.id,s.label));
    const zoomLevels=[100,150,200,300,400,600,800,1200,1600];
    for(const n of zoomLevels) zoom.append(opt(n,n===100?'Fit width':n+'%'));
    const customZoom=opt('custom','');customZoom.disabled=true;customZoom.hidden=true;zoom.append(customZoom);
    if(section)selector.value=section.id;
    const tabs=el('div',undefined,'ship-tabs');
    if(atlas) {
      tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Decks and ship views');
      tabs.append(el('span','Deck','ship-tabs-title'));
      const short={'double-bottom':'Double bottom','profile-port':'Port','profile-starboard':'Starboard','bow-view':'Bow'};
      for(const s of list) {
        const tab=button(short[s.id] || s.id.slice(5),()=>switchSection(s.id),'ship-tab');
        tab.setAttribute('aria-label',s.label);tab.title=s.label;tab.dataset.section=s.id;
        tabs.append(tab);
      }
      bar.append(tabs);
    } else bar.append(label('Deck or ship view',selector));
    const controls=el('div',undefined,'ship-zoom');
    const minus=button('−',()=>changeZoom([...zoomLevels].reverse().find(n=>n<percent)));
    const plus=button('+',()=>changeZoom(zoomLevels.find(n=>n>percent)));
    minus.setAttribute('aria-label','Zoom out');plus.setAttribute('aria-label','Zoom in');
    zoom.setAttribute('aria-label','Zoom');
    controls.append(minus,zoom,plus);bar.append(controls);
    const view=el('div',undefined,'ship-viewport'), stage=el('div',undefined,'ship-stage');
    const img=el('img'), layer=el('div',undefined,'ship-markers');
    img.draggable=false;stage.tabIndex=0;stage.setAttribute('role','group');
    stage.setAttribute('aria-label','Drawing. Click to place a pin. With the drawing focused, press Enter to place a pin and use the arrow keys to adjust it.');
    // Extra margins in the fire plan hold off-hull symbols. Keep the
    // interactive stage exactly in the original GA coordinate system.
    const sheet=el('div',undefined,'ship-sheet');
    sheet.append(img,stage);stage.append(layer);view.append(sheet);
    function fireFrame(){return fire && window.IOSFireFrames?.[section.id];}
    function source(){return fireFrame()?section.src.replace('/deck-','/fire-'):section.src;}
    const hint=el('p',matchMedia('(pointer:coarse)').matches ?
      'Use + or − to zoom · Swipe to pan · Tap to place a pin' :
      'Scroll to zoom · Drag to pan · Click to place a pin','ship-help');
    const caption=el('div',undefined,'ship-caption');
    const viewName=el('strong');
    const toggle=button('Hide pins',()=>{
      showPins=!showPins;toggle.textContent=showPins?'Hide pins':'Show pins';drawMarks();
    },'ship-link');
    caption.append(viewName,hint);
    if(atlas)caption.append(toggle);
    const error=el('p',undefined,'ship-error');error.setAttribute('role','status');
    outer.append(bar,view,caption,error);host.replaceChildren(outer);
    const planner=atlas ? window.IOSPlanning.mount({outer,stage,view,hint,layer,getPin:()=>pin}) : null;
    function groups() {
      const clusters=new Map();
      for(const item of markers(section.id) || []) {
        if(!unit(item.x)||!unit(item.y))continue;
        const key=item.x+','+item.y;
        if(!clusters.has(key))clusters.set(key,[]);
        clusters.get(key).push(item);
      }
      return clusters.values();
    }
    function drawMarks() {
      layer.replaceChildren();
      if(!section)return;
      let onMarker=false;
      for(const group of showPins ? groups() : []) {
        const first=group[0];
        if(pin && Math.abs(first.x-pin.x)<.000001 && Math.abs(first.y-pin.y)<.000001)onMarker=true;
        const mark=el('button',group.length>1?String(group.length):first.type==='job'?'J':first.type==='equipment'?'E':'L','ship-marker ship-'+first.type);
        mark.type='button';mark.style.left=(first.x*100)+'%';mark.style.top=(first.y*100)+'%';
        mark.title=group.map(row=>row.name).join(' · ');mark.setAttribute('aria-label',mark.title);
        mark.addEventListener('click',e=>{e.stopPropagation();selectPoint(first,false);onMark(group);});
        layer.append(mark);
      }
      if(pin && pin.sectionId===section.id) {
        const selected=el('span',undefined,'ship-selected-marker');
        if(onMarker)selected.classList.add('ship-on-marker');
        selected.setAttribute('aria-hidden','true');selected.style.left=pin.x*100+'%';selected.style.top=pin.y*100+'%';layer.append(selected);
      }
    }
    function applyZoom() {
      minus.disabled=percent<=zoomLevels[0];
      plus.disabled=percent>=zoomLevels.at(-1);
      sheet.style.width=percent+'%';
      customZoom.textContent=Math.round(percent)+'%';
      zoom.value=zoomLevels.includes(percent)?String(percent):customZoom.value;
    }
    function drawSection() {
      pin=point(pin);
      error.textContent='';
      if(!section){error.textContent='The drawing list could not be loaded. Extract the complete Inishmore OS folder.';return;}
      selector.value=section.id;
      const frame=fireFrame();
      const [x,y,w,h]=frame || [0,0,section.width,section.height];
      sheet.style.aspectRatio=w+' / '+h;
      stage.style.width=section.width*100/w+'%';
      stage.style.height=section.height*100/h+'%';
      stage.style.left=-x*100/w+'%';
      stage.style.top=-y*100/h+'%';
      for(const tab of tabs.querySelectorAll('button'))tab.setAttribute('aria-pressed',String(tab.dataset.section===section.id));
      viewName.textContent=section.label;
      img.alt=section.label+' · Isle of Inishmore '+(frame?'fire control and safety':'general arrangement');
      img.src=source();applyZoom();planner?.setSection(section);
      drawMarks();
    }
    function center(focus) {
      const epoch=++scrollEpoch;
      requestAnimationFrame(()=>{
        if(epoch!==scrollEpoch || !stage.isConnected)return;
        view.scrollLeft=stage.offsetLeft+stage.offsetWidth*focus.x-view.clientWidth/2;
        view.scrollTop=stage.offsetTop+stage.offsetHeight*focus.y-view.clientHeight/2;
      });
    }
    function selectPoint(p,reveal=false) {
      if(!section)return;
      pin={sectionId:section.id,x:round(p.x),y:round(p.y)};
      drawMarks(); if(reveal)center(pin);
      onChange({...pin});
    }
    function switchSection(id,p=null) {
      const next=sectionById(id); if(!next)return;
      const changed=section?.id!==next.id;
      section=next;pin=point(p);
      if(section.kind!=='deck')fire=false;
      if(changed){percent=100;view.scrollTop=0;view.scrollLeft=0;scrollEpoch++;}
      drawSection();
      if(!changed)planner?.exit();
      if(changed)onSection(section.id);
      onChange(pin?{...pin}:null);
      if(pin)center(pin);
    }
    selector.addEventListener('change',()=>switchSection(selector.value));
    function changeZoom(next){
      if(!next)return;
      const anchor=(!planner?.editing() && pin) || {x:(view.scrollLeft-stage.offsetLeft+view.clientWidth/2)/stage.offsetWidth,y:(view.scrollTop-stage.offsetTop+view.clientHeight/2)/stage.offsetHeight};
      percent=next;applyZoom();center(anchor);
    }
    zoom.addEventListener('change',()=>changeZoom(Number(zoom.value)));
    view.addEventListener('wheel',event=>{
      if(!section || !event.deltaY)return;
      event.preventDefault();
      const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?view.clientHeight:1);
      const next=Math.max(zoomLevels[0],Math.min(zoomLevels.at(-1),percent*Math.exp(-delta*0.0015)));
      if(next===percent)return;
      const before=stage.getBoundingClientRect();
      if(!before.width || !before.height)return;
      const x=(event.clientX-before.left)/before.width, y=(event.clientY-before.top)/before.height;
      scrollEpoch++;
      percent=next;applyZoom();
      // Measure again because resizing can change the viewport's scrollbars.
      const after=stage.getBoundingClientRect();
      view.scrollLeft+=after.left+x*after.width-event.clientX;
      view.scrollTop+=after.top+y*after.height-event.clientY;
    },{passive:false});
    function endPan(event) {
      if(pan?.id!==event.pointerId)return;
      pan=null;view.classList.remove('ship-panning');
      if(view.hasPointerCapture(event.pointerId))view.releasePointerCapture(event.pointerId);
    }
    view.addEventListener('pointerdown',event=>{
      dragged=false;
      if(!section || pan || ![0,1].includes(event.button) || event.pointerType==='touch' ||
        event.target.closest('button:not(.fire-target)') || !sheet.contains(event.target))return;
      if(event.button===1)event.preventDefault();
      pan={id:event.pointerId,x:event.clientX,y:event.clientY};
    });
    view.addEventListener('pointermove',event=>{
      if(pan?.id!==event.pointerId)return;
      if(!(event.buttons&5)){endPan(event);return;}
      if(!dragged){
        if(Math.hypot(pan.x-event.clientX,pan.y-event.clientY)<4)return;
        dragged=true;scrollEpoch++;
        view.setPointerCapture(event.pointerId);
        view.classList.add('ship-panning');
      }
      view.scrollLeft+=pan.x-event.clientX;
      view.scrollTop+=pan.y-event.clientY;
      pan.x=event.clientX;pan.y=event.clientY;
    });
    view.addEventListener('pointerleave',event=>{if(!dragged)endPan(event);});
    view.addEventListener('pointerup',endPan);
    view.addEventListener('pointercancel',endPan);
    view.addEventListener('lostpointercapture',endPan);
    view.addEventListener('auxclick',event=>{if(event.button===1)event.preventDefault();});
    img.addEventListener('error',()=>{error.textContent='The drawing could not be opened. Check the plans/assets folder.';});
    img.addEventListener('load',()=>{error.textContent='';});
    stage.addEventListener('click',event=>{
      if(!section || (dragged && event.detail) || event.target.closest('button'))return;
      const box=stage.getBoundingClientRect();
      if(!box.width || !box.height)return;
      const p={x:(event.clientX-box.left)/box.width,y:(event.clientY-box.top)/box.height};
      if (!planner?.click(p,event)) selectPoint(p);
    });
    stage.addEventListener('keydown',event=>{
      if(planner?.editing())return;
      if(event.target!==stage || !['Enter',' ','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();const p=pin || {x:.5,y:.5}, step=event.shiftKey ? 0.0005 : 0.005;
      const dx=event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0;
      const dy=event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0;
      selectPoint({x:p.x+dx,y:p.y+dy},true);
    });
    drawSection();
    return {get fire(){return !!fireFrame();},get source(){return source();},
      focusSymbol(item){
        // Use the entire fire sheet for a printed symbol, not the GA pin frame.
        const frame=fireFrame();
        if(!frame || item.sectionId!==section.id)return;
        planner?.exit();
        if(pin){pin=null;drawMarks();onChange(null);}
        const [left,top,width]=frame;
        const minimum=3200*width/(view.clientWidth*Math.min(item.width,item.height));
        percent=Math.max(percent,zoomLevels.find(level=>level>=minimum) || zoomLevels.at(-1));
        applyZoom();
        center({x:(left+item.x)/section.width,y:(top+item.y)/section.height});
      },
      setFire(next){
        fire=next;
        if(fire && section.kind!=='deck'){switchSection('deck-1');return;}
        const anchor={x:(view.scrollLeft-stage.offsetLeft+view.clientWidth/2)/stage.offsetWidth,
          y:(view.scrollTop-stage.offsetTop+view.clientHeight/2)/stage.offsetHeight};
        drawSection();center(anchor);onSection(section.id);
      },
      get sectionId(){return section?.id || '';},get pin(){return pin?{...pin}:null;},select:switchSection,refresh:drawMarks};
  }

  function dialog(title,wide=false) {
    const modal=el('dialog',undefined,'ship-dialog'+(wide?' ship-wide':''));
    const id='shipdlg-'+ ++dialog.seq,heading=el('h2',title);
    heading.id=id;modal.setAttribute('aria-labelledby',id);
    const close=button('×',()=>modal.close(),'ship-close');close.setAttribute('aria-label','Close '+title);
    const head=el('header',undefined,'ship-dhead');head.append(heading,close);
    const body=el('div',undefined,'ship-dbody'),foot=el('footer',undefined,'ship-dfoot');
    modal.append(head,body,foot);document.body.append(modal);
    modal.addEventListener('close',()=>modal.remove(),{once:true});
    return {modal,body,foot,close,show:()=>modal.showModal()};
  }
  dialog.seq=0;
  function pickPoint(initial,{sectionId=null,locations=[]}={}) {
    return new Promise(resolve=>{
      const d=dialog('Place pin on general arrangement',true);
      let accepted=null;
      const host=el('div'), display=el('span',undefined,'ship-help');
      const use=button('Use this pin',()=>{accepted=map.pin;d.modal.close();},'ship-primary');
      const draw=p=>{use.disabled=!p;display.textContent=p?pointLabel(p):'Choose a point on the drawing.';};
      d.body.append(host);d.foot.append(display,button('Cancel',()=>d.modal.close()),use);
      const map=mapView(host,{initialSection:sectionId,initialPoint:initial,
        markers:id=>locations.filter(loc=>loc.sectionId===id && point(loc)).map(loc=>({...loc,type:'location'})),
        onChange:draw});
      draw(map.pin);d.modal.addEventListener('close',()=>resolve(accepted),{once:true});d.show();
    });
  }
  function pointLabel(p) {
    const s=sectionById(p?.sectionId);
    if(!s)return '';
    return window.IOSPlanGeometry.position(s,{x:p.x*s.width,y:p.y*s.height});
  }
  function fillSelect(select,rows,selected,emptyText,group=false) {
    select.replaceChildren(opt('',emptyText));
    const ordered=[...rows].sort((a,b)=>group?(String(a.category || '').localeCompare(String(b.category || '')) || nameSort(a,b)):nameSort(a,b));
    const groups=new Map();
    for(const item of ordered) {
      let parent=select;
      if(group) {
        const key=item.category || 'Other';
        if(!groups.has(key)){const g=el('optgroup');g.label=key;groups.set(key,g);select.append(g);}
        parent=groups.get(key);
      }
      parent.append(opt(item.id,item.name+(item.active===false?' (withdrawn)':'')));
    }
    if(selected && !ordered.some(r=>r.id===selected))select.append(opt(selected,'Saved record #'+selected));
    select.value=selected?String(selected):'';
  }

  async function editRecord(kind,previous=null,defaults={}) {
    let directory=await catalog();
    const equipment=kind==='equipment',title=(previous?'Edit ':'New ')+(equipment?'equipment':'location');
    const d=dialog(title),form=el('form',undefined,'ship-form');
    const name=el('input');name.required=true;name.maxLength=350;name.value=previous?.name || '';name.autocomplete='off';
    form.append(label('Name',name));
    const category=el('input'),location=el('select'),section=el('select');
    const savedPin=equipment ? previous?.planPin : previous;
    let pin=point(!previous || defaults.placeHere ? defaults : savedPin);
    const sectionId=(previous || defaults).sectionId || '';
    const notes=el('textarea');
    notes.maxLength=40000;notes.rows=3;notes.value=previous?.notes || '';
    const hint=el('p',undefined,'ship-help');
    if(equipment) {
      category.maxLength=120;category.value=previous?.category || defaults.category || '';
      const suggested=el('datalist');suggested.id='shipcategories-'+dialog.seq;
      for(const k of [...new Set(['Life-saving appliances','Fire-fighting equipment',...directory.equipment.map(e=>e.category).filter(Boolean)])].sort())suggested.append(opt(k,k));
      category.setAttribute('list',suggested.id);form.append(label('Category',category),suggested);
      fillSelect(location,directory.locations,previous?.locationId || defaults.locationId || null,'No assigned location');
      const add=button('New location',async()=>{
        try {const result=await editRecord('location',null,defaults);if(result){
          directory=await catalog();
          fillSelect(location,directory.locations,result.id,'No assigned location');updateHint();
        }}
        catch(err){status(hint,err.message,true);}
      },'ship-link');
      form.append(label('Location',location),add);
    }else{
      section.append(opt('','No drawing selected'));for(const s of sections())section.append(opt(s.id,s.label));
      section.value=sectionId;form.append(label('Deck or ship view',section));
      section.addEventListener('change',()=>{if(pin?.sectionId!==section.value)pin=null;updateHint();});
    }
    function inherited(){return rowById(directory.locations,idOf(location.value));}
    function updateHint(){
      clear.hidden=!pin;
      choose.textContent=pin?'Move pin':'Place on drawing';
      hint.textContent=pin?pointLabel(pin):equipment && point(inherited())?
        'Using location pin · '+pointLabel(inherited()):'No pin on the drawing.';
    }
    const choose=button('Place on drawing',async()=>{
      const initial=pin || (equipment?point(inherited()):null);
      const selected=await pickPoint(initial,{sectionId:section.value || inherited()?.sectionId || defaults.sectionId,locations:directory.locations});
      if(selected){pin=selected;section.value=pin.sectionId;updateHint();}
    });
    const clear=button('Clear pin',()=>{pin=null;updateHint();},'ship-link');
    location.addEventListener('change',updateHint);
    const ops=el('div',undefined,'ship-actions');ops.append(choose,clear);
    form.append(ops,hint,label('Shared notes',notes));updateHint();
    const message=el('p',undefined,'ship-status');message.setAttribute('role','status');
    form.append(message);d.body.append(form);
    const save=button(previous?'Save changes':'Add '+kind,()=>form.requestSubmit(),'ship-primary');
    const cancel=button('Cancel',()=>d.modal.close());
    d.foot.append(cancel,save);
    let saved=null,busy=false;
    d.modal.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    form.addEventListener('submit',async e=>{
      e.preventDefault();if(busy)return;
      if(!name.value.trim()){name.setCustomValidity('Enter a name.');name.reportValidity();name.setCustomValidity('');return;}
      busy=true;d.close.disabled=cancel.disabled=save.disabled=true;status(message,'Saving…');
      try {
        saved=await saveRecord(kind,previous,equipment?
          {name:name.value.trim(),category:category.value.trim() || 'Other',locationId:idOf(location.value),notes:notes.value,planPin:pin}:
          {name:name.value.trim(),sectionId:section.value || null,x:pin?.x ?? null,y:pin?.y ?? null,notes:notes.value});
        d.modal.close();
      }catch(err){
        status(message,err.status===409?err.message+' Close and refresh the directory to review the latest record.':err.message,true);
      }finally{busy=false;d.close.disabled=cancel.disabled=save.disabled=false;}
    });
    const result=new Promise(resolve=>d.modal.addEventListener('close',()=>resolve(saved),{once:true}));
    d.show();name.focus();return result;
  }

  function mount(host,{onChange=()=>{}}={}) {
    let value={equipmentId:null,locationId:null,planPin:null},disabled=false;
    let data=cache || {equipment:[],locations:[]};
    const root=el('fieldset',undefined,'ship-assignment');root.append(el('legend','Equipment and location'));
    const fields=el('div',undefined,'ship-fields'),eq=el('select'),loc=el('select');
    const actions=el('div',undefined,'ship-actions'),msg=el('p',undefined,'ship-status'),summary=el('p',undefined,'ship-help');
    msg.setAttribute('role','status');
    const search=el('input');search.type='search';search.placeholder='Search names or equipment categories';
    const filter=el('details',undefined,'ship-choice-filter');filter.append(el('summary','Filter equipment and location choices'),label('Search choices',search));
    fields.append(label('Equipment',eq),label('Location',loc));root.append(filter,fields,actions,summary,msg);host.replaceChildren(root);
    const notify=()=>onChange(getValue());
    const place=button('Pin on drawing',async()=>{
      const current=associatedLocation();
      const chosen=await pickPoint(value.planPin || point(current),{sectionId:current?.sectionId,locations:data.locations});
      if(chosen){value.planPin=chosen;display();notify();}
    });
    const remove=button('Clear job pin',()=>{value.planPin=null;display();notify();},'ship-link');
    function add(kind) {
      return async()=>{try {
        const r=await editRecord(kind,null,kind==='equipment'?{...value.planPin,locationId:value.locationId}:value.planPin || {});
        if(!r)return;
        if(kind==='equipment')chooseEquipment(r.id);
        else value.locationId=r.id;
        display();notify();
      }catch(err){status(msg,err.message,true);}};
    }
    const newEq=button('New equipment',add('equipment'),'ship-link');
    const newLoc=button('New location',add('location'),'ship-link');
    const retry=button('Reload directory',async()=>{await refresh();},'ship-link');
    actions.append(place,remove,newEq,newLoc,retry);
    function associatedLocation(){
      const equip=rowById(data.equipment,value.equipmentId);
      const location=rowById(data.locations,value.locationId),equipmentLocation=rowById(data.locations,equip?.locationId);
      if(point(location) && location.id!==equip?.locationId)return location;
      if(point(equip?.planPin))return {...equip.planPin,name:equip.name,fromEquipment:true};
      return point(location)?location:point(equipmentLocation)?equipmentLocation:location || equipmentLocation;
    }
    function chooseEquipment(newId) {
      const prev=rowById(data.equipment,value.equipmentId);
      value.equipmentId=newId;
      if(!value.locationId || value.locationId===prev?.locationId) value.locationId=rowById(data.equipment,newId)?.locationId || null;
    }
    function getValue() {
      return {equipmentId:value.equipmentId,locationId:value.locationId,planPin:value.planPin?{...value.planPin}:null};
    }
    function display() {
      const term=search.value.trim().toLocaleLowerCase('en-GB');
      const matches=row=>!term || (row.name+' '+(row.category || '')).toLocaleLowerCase('en-GB').includes(term);
      fillSelect(eq,data.equipment.filter(e=>e.id===value.equipmentId || (e.active!==false && matches(e))),value.equipmentId,'No equipment',true);
      fillSelect(loc,data.locations.filter(l=>l.id===value.locationId || matches(l)),value.locationId,'No named location');
      const inherited=associatedLocation();
      place.textContent=value.planPin?'Move job pin':'Pin on drawing';remove.hidden=!value.planPin;
      summary.textContent=value.planPin?'Job pin · '+pointLabel(value.planPin):
        point(inherited)?(inherited.fromEquipment?'Using equipment pin · ':'Using location pin · ')+inherited.name+' · '+pointLabel(inherited):
        inherited?.sectionId?'Location drawing · '+(sectionById(inherited.sectionId)?.label || inherited.sectionId):'';
      root.disabled=disabled;
    }
    search.addEventListener('input',display);
    eq.addEventListener('change',()=>{chooseEquipment(idOf(eq.value));display();notify();});
    loc.addEventListener('change',()=>{value.locationId=idOf(loc.value);display();notify();});
    function changed(e){data=e.detail;display();}
    window.addEventListener('shipcatalogchange',changed);
    async function refresh(fresh=true) {
      try{data=await catalog(fresh);display();status(msg,'');retry.hidden=true;}
      catch(err){status(msg,err.message,true);retry.hidden=false;}
    }
    display();void refresh(false);
    return {getValue,setValue(next={}){search.value='';filter.open=false;value={equipmentId:idOf(next.equipmentId),locationId:idOf(next.locationId),planPin:point(next.planPin)};display();void refresh();},
      setDisabled(flag){disabled=Boolean(flag);root.disabled=disabled;},refresh,
      destroy(){window.removeEventListener('shipcatalogchange',changed);host.replaceChildren();}};
  }
  return {catalog,editRecord,mapView,mount,point,pointLabel,sectionById};
})();
