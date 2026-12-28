(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const node=(tag,content='',className='')=>{
    const el=document.createElement(tag);
    if(content!=='')el.textContent=content;
    if(className)el.className=className;
    return el;
  };
  function button(text,action){const b=node('button',text,'item-link');b.type='button';b.addEventListener('click',action);return b;}
  function option(value,label){const opt=node('option',label);opt.value=value;return opt;}
  function today(){
    const now=new Date();
    return [String(now.getFullYear()),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  }
  function dateLabel(date){
    return new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
  }
  function uniqueId(){
    const bytes=new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function api(path='',method='GET',body){
    const url=new URL('../api/mooring'+path,location.href);
    let r;
    try {r=await fetch(url,{method,cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});}
    catch{throw Error('Cannot reach the Inishmore OS server. Open this page from the onboard server and retry.');}
    const value=await r.json().catch(()=>({}));
    if(!r.ok)throw Object.assign(Error(value.error || 'Could not complete the request.'),{status:r.status});
    return value;
  }
  const ropeFields=[['name','Rope',true],['tag','Tag'],['status','Status'],['station','Winch / position'],['location','Location'],['material','Material'],['diameter','Diameter (mm)'],['length','Length (m)',false,false],['lastInspection','Last inspected'],['nextInspection','Next inspection'],['endForEnd','Last end-for-end',false,false],['brand','Manufacturer',false,false],['code','Product code',false,false],['colour','Colour',false,false],
    ['unitPrice','Price per rope',false,false],['certificate','Certificate reference',false,false],['breakingForce','Certified breaking force (kN)',false,false],['inService','Put into service',false,false]];
  const diaryFields=[['date','Inspection date',true],['status','Status'],['bosun','Bosun'],['spares','Spares']];
  const sheetFields=[['position','Winch',true],['assignment','Assigned rope'],['state','Inspection status'],['eye','Eye'],['line','Rope'],['endToEnd','End to end'],['tag','Tag'],['remarks','Remarks']];
  const statusNames={'in-service':'In service',spare:'Spare',withdrawn:'Withdrawn'};
  const sourceText=[
    'Mooring ropes to be thoroughly inspected once a week for the various types of damage that can be sustained. Excessive amount of damage as well as wear and tear on the working part of the rope indicates that renewal is required. No short splices are permitted. Winch-mounted synthetic lines are to be end-for-ended every two years unless inspection dictates a shorter period.',
    'Check condition of rope and its eye against wear, chafing and stranding.',
    'Rope to be discarded if:'
  ];
  const criteria=['Rope diameter is reduced by abrasion 10% or more','One or more strands are cut','Noticed localised reduction or increase of diameter','Noticed localised areas of stiffness','Noticed extended areas of heat fusion','Noticed areas of discoloration caused by chemical contamination'];
  function putGuidance(parent){
    sourceText.forEach(t=>parent.append(node('p',t)));
    const ul=node('ul');
    criteria.forEach(t=>ul.append(node('li',t)));
    parent.append(ul);
  }
  putGuidance($('guide'));
  function mount(table,host,fields,key){
    const root=$(table),row=root.tHead.rows[0];
    for(const [id,label] of fields){const th=node('th',label);th.scope='col';th.dataset.col=id;row.append(th);}
    return window.IOSColumns?.mount({root,host:$(host),columns:fields,key:'mooring-'+key});
  }
  const ropeCols=mount('rope-table','rope-columns',ropeFields,'register');
  mount('diary-table','diary-columns',diaryFields,'inspections');
  const sheetCols=mount('sheet-table','sheet-columns',sheetFields,'sheet');
  let data={stations:[],ropes:[],inspections:[]},selected=null,activeSheet=null,sheetDirty=false;
  let editRope=null,ropeDirty=false,eventDirty=false,eventPendingId='',sheetBusy=false,historyRequest=0,loadNumber=0,sheetNumber=0;
  const stationName=id=>data.stations.find(s=>s.id===id)?.name || '';
  function message(id,text,error=false){
    $(id).textContent=text;
    $(id).classList.toggle('problem',error);
  }
  function formError(id,text){
    $(id).textContent=text;$(id).hidden=!text;
  }
  function fieldCell(row,key,value){
    const td=node('td');td.dataset.col=key;
    if(value instanceof Node) td.append(value);
    else td.textContent=value==='' || value==null?'—':String(value);
    row.append(td);return td;
  }
  function visibleRegister(){
    const search=$('search').value.trim().toLocaleLowerCase();
    return data.ropes.filter(r=>(!$('state-filter').value || r.status===$('state-filter').value) &&
      (!search || [r.name,r.tag,r.brand,r.material,r.location,r.code,r.colour,r.certificate,stationName(r.stationId),positionLabels.get(r.stationId)].some(v=>String(v || '').toLocaleLowerCase().includes(search))));
  }
  function ropeValue(r,key){
    if(key==='status')return statusNames[r.status];
    if(key==='station')return stationName(r.stationId);
    if(key==='nextInspection'){
      if(r.status!=='in-service' || !r.lastInspection)return '';
      const day=new Date(r.lastInspection+'T12:00:00Z');
      day.setUTCDate(day.getUTCDate()+7);
      const iso=day.toISOString().slice(0,10);
      return dateLabel(iso)+(iso<today()?' · overdue':iso===today()?' · due today':'');
    }
    if(key==='unitPrice')return r.unitPrice==null?'':new Intl.NumberFormat('en-GB',{maximumFractionDigits:8}).format(r.unitPrice)+' '+(r.currency || '');
    if(key==='colour')return r.colour || r.swatch || '';
    if(key==='lastInspection')return r.lastInspection?dateLabel(r.lastInspection):'';
    return r[key];
  }
  // Plan labels are winch numbers. Register IDs identify individual drums.
  const positionLabels=new Map([
    ['2','1 FWD · PS'],['1','1 AFT · PS'],['5','2 FWD · STBD'],['6','2 AFT · STBD'],
    ['3','3 · PS'],['4','4 · STBD'],
    ['7','Yellow · PS'],['10','Orange · STBD'],['8','Red · PS'],['9','Blue · STBD']
  ]);
  const restored=window.history?.state?.station;
  let position=positionLabels.has(restored)?restored:'2';
  const assignedAt=id=>data.ropes.find(r=>r.stationId===id);
  const drums=document.querySelectorAll('#winches [data-station]');
  for(const drum of drums){
    const select=()=>{
      selectPosition(drum.dataset.station);
      if(window.matchMedia('(max-width: 930px)').matches) document.querySelector('.winch-board .equipment-work').scrollIntoView({block:'center'});
    };
    drum.addEventListener('click',select);
    drum.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();select();}
    });
  }
  function drawPositions(){
    const list=$('position-list');list.replaceChildren();
    for(const [id,label] of positionLabels){
      const rope=assignedAt(id);
      const row=button('',()=>selectPosition(id));
      row.className='position-row';
      row.dataset.position=id;
      row.append(node('span',label),node('span',rope?.name || 'Unassigned',rope?'line-name':'vacant'));
      list.append(row);
    }
    selectPosition(position);
  }
  function selectPosition(id){
    position=id;
    window.history?.replaceState({...window.history.state,station:id},'');
    window.IOSEquipmentWork?.select('winch-'+id,'Winch '+positionLabels.get(id));
    for(const drum of drums){
      const key=drum.dataset.station,rope=assignedAt(key);
      drum.classList.toggle('assigned',!!rope);
      drum.setAttribute('aria-label',positionLabels.get(key)+' · '+(rope?.name || 'Unassigned'));
      drum.setAttribute('aria-pressed',String(key===position));
    }
    for(const row of document.querySelectorAll('.position-row')) row.setAttribute('aria-pressed',String(row.dataset.position===id));
    const detail=$('position-detail'),rope=assignedAt(id);
    detail.replaceChildren(node('strong',positionLabels.get(id)),node('p',stationName(id).replace(/^\d+ /,'')));
    if(!stationName(id))return;
    const actions=node('div','','actions');
    if(rope){
      detail.append(node('b',rope.name),node('p',[rope.tag,rope.diameter && rope.diameter+' mm',rope.length && rope.length+' m'].filter(Boolean).join(' · ')));
      if(rope.lastInspection)detail.append(node('p','Last inspection · '+dateLabel(rope.lastInspection)));
      const diary=button('Rope diary',()=>openHistory(rope.id));
      diary.className='primary';
      const edit=button('Edit rope',()=>openRope(rope));edit.className='quiet';
      actions.append(diary,edit);
    }else{
      const available=data.ropes.filter(r=>!r.stationId && r.status!=='withdrawn');
      if(available.length){
        const select=node('select');select.setAttribute('aria-label','Available rope');
        select.append(option('','Choose an available rope'));
        for(const r of available)select.append(option(r.id,[r.name,r.tag,statusNames[r.status]].filter(Boolean).join(' · ')));
        const assign=button('Assign rope',()=>openRope(available.find(r=>r.id===select.value),id));
        assign.disabled=true;assign.className='primary';
        select.onchange=()=>assign.disabled=!select.value;
        detail.append(select);actions.append(assign);
      }
      const add=button('Add rope',()=>openRope(null,id));
      add.className=available.length?'quiet':'primary';actions.append(add);
    }
    detail.append(actions);
  }
  function drawRegister(){
    const body=$('rope-table').tBodies[0],items=visibleRegister();body.replaceChildren();
    $('count').textContent=items.length+' '+(items.length===1?'rope':'ropes');
    for(const r of items){
      const tr=node('tr');
      for(const [k] of ropeFields) {
        if(k==='name')fieldCell(tr,k,button(r.name,()=>openHistory(r.id)));
        else if(k==='station' && positionLabels.has(r.stationId)){
          fieldCell(tr,k,button(stationName(r.stationId),()=>{
            tab('winches');selectPosition(r.stationId);
            $('go-winches').focus();
          }));
        }else if(k==='colour' && r.swatch){
          const content=node('span','','color-cell'),dot=node('i','','dot');dot.style.backgroundColor=r.swatch;
          content.append(dot,node('span',r.colour || r.swatch));fieldCell(tr,k,content);
        }else if(k==='status'){
          const badge=node('span',statusNames[r.status],'rope-status');badge.dataset.value=r.status;fieldCell(tr,k,badge);
        }else fieldCell(tr,k,ropeValue(r,k));
      }
      body.append(tr);
    }
    $('no-ropes').hidden=!!items.length;
    $('no-ropes').textContent=data.ropes.length?'No ropes match these filters.':'No ropes registered. Add a line with its onboard identifier and current assignment.';
  }
  function drawDiary(){
    const body=$('diary-table').tBodies[0];body.replaceChildren();
    for(const s of data.inspections){
      const tr=node('tr');
      fieldCell(tr,'date',button(dateLabel(s.date),()=>openSheet(s.date)));
      fieldCell(tr,'status',s.status==='recorded'?'Recorded':'Draft');
      fieldCell(tr,'bosun',s.bosun);fieldCell(tr,'spares',s.spares);body.append(tr);
    }
    $('no-sheets').hidden=!!data.inspections.length;
    const last=data.inspections.find(s=>s.status==='recorded');
    $('last-sheet').textContent=last?'Last recorded sheet · '+dateLabel(last.date):'Sheets are filed by inspection date.';
  }
  async function refresh(){
    const seq=++loadNumber;
    try{
      const next=await api();
      if(seq!==loadNumber)return;
      if(!Array.isArray(next.stations) || !Array.isArray(next.ropes) || !Array.isArray(next.inspections))throw Error('The mooring service is unavailable on this server.');
      data=next;drawRegister();drawDiary();drawPositions();message('status','');
      ['new-rope','new-sheet','blank-print','print-register'].forEach(id=>$(id).disabled=false);
    }catch(e){if(seq===loadNumber)message('status',e.message,true);}
  }
  function discardSheet(){
    if(sheetBusy)return false;
    if(sheetDirty && !confirm('Discard the unsaved changes on this inspection sheet?'))return false;
    sheetNumber++;sheetDirty=false;activeSheet=null;$('sheet-panel').hidden=true;
    sheetLoadStatus('');
    return true;
  }
  function tab(to){
    if(to!=='inspections' && !discardSheet())return;
    $('mooring-hint').textContent={
      winches:'Select a drum for rope assignments, notes and jobs.',
      register:'Select a rope for its diary or a winch position to locate it on the plan.',
      inspections:'Open a dated sheet to record the weekly inspection.'
    }[to];
    for(const id of ['winches','register','inspections']){
      $(id).hidden=to!==id;
      $('go-'+id).setAttribute('aria-pressed',String(to===id));
    }
  }
  for(const id of ['winches','register','inspections']) $('go-'+id).onclick=()=>tab(id);
  $('refresh-data').onclick=refresh;
  $('search').oninput=drawRegister;$('state-filter').onchange=drawRegister;
  const ropeKeys=['name','tag','status','stationId','location','brand','material','diameter','length','inService','endForEnd','notes','code','colour','unitPrice','currency','certificate','breakingForce'];
  function openRope(r,position=''){
    editRope=r || {id:uniqueId(),revision:0,status:'in-service'};
    $('rope-title').textContent=r?'Edit rope':'Add rope';formError('rope-error','');
    const station=$('r-stationId');station.replaceChildren(option('','Unassigned'));
    data.stations.forEach(s=>{
      const assigned=data.ropes.find(i=>i.stationId===s.id && i.id!==editRope.id);
      const label=positionLabels.has(s.id)?positionLabels.get(s.id)+' · '+s.name.replace(/^\d+ /,''):s.name;
      const opt=option(s.id,label+(assigned?' · '+assigned.name:''));opt.disabled=!!assigned;station.append(opt);
    });
    ropeKeys.forEach(key=>$('r-'+key).value=editRope[key]??'');
    if(position){
      $('r-status').value='in-service';
      station.value=position;
    }
    $('r-use-swatch').checked=Boolean(editRope.swatch);$('r-swatch').value=editRope.swatch || '#25594c';$('r-swatch').disabled=!editRope.swatch;
    station.disabled=$('r-status').value!=='in-service';
    $('r-date').value=today();$('r-reason').value='';ropeDirty=false;$('rope-dialog').showModal();$('r-name').focus();
  }
  $('new-rope').onclick=()=>openRope(null);
  $('r-status').onchange=()=>{const control=$('r-stationId');control.disabled=$('r-status').value!=='in-service';if(control.disabled)control.value='';};
  $('r-use-swatch').onchange=()=>{$('r-swatch').disabled=!$('r-use-swatch').checked;};
  $('rope-form').oninput=()=>ropeDirty=true;
  $('rope-form').onsubmit=async e=>{
    e.preventDefault();
    const rope={swatch:$('r-use-swatch').checked?$('r-swatch').value:''};
    for(const k of ropeKeys){
      const f=$('r-'+k);
      rope[k]=['diameter','length','unitPrice','breakingForce'].includes(k)?(f.value===''?null:f.valueAsNumber):f.value;
    }
    const b=$('save-rope');if(b.disabled)return;b.disabled=true;
    try{
      const saved=await api('/ropes/'+editRope.id,'PUT',{revision:editRope.revision,rope,eventDate:$('r-date').value,eventNote:$('r-reason').value});
      ropeDirty=false;$('rope-dialog').close();
      await refresh();await openHistory(saved.id);
    }catch(error){formError('rope-error',error.message);}
    finally{b.disabled=false;}
  };
  async function openHistory(id){
    const seq=++historyRequest;
    selected=data.ropes.find(r=>r.id===id);
    if(!selected)return;
    $('history-title').textContent=selected.name;
    $('history-sub').textContent=[statusNames[selected.status],stationName(selected.stationId),selected.tag && 'Tag '+selected.tag].filter(Boolean).join(' · ');
    $('event-form').hidden=true;eventDirty=false;
    $('event-list').replaceChildren();message('history-feedback','Loading diary…');
    if(!$('history-dialog').open)$('history-dialog').showModal();
    try{
      const {events}=await api('/ropes/'+id+'/history');if(seq!==historyRequest)return;
      message('history-feedback',events.length?'':'No diary entries yet.');
      for(const event of events){
        const item=node('article'),dt=node('time',dateLabel(event.date));dt.dateTime=event.date;
        item.append(dt,node('h3',event.kind),node('p',event.detail));
        if(event.inspectionDate)item.append(button('Open inspection sheet',()=>{
          if(closeDialog('history-dialog'))void openSheet(event.inspectionDate);
        }));
        $('event-list').append(item);
      }
    }catch(error){if(seq===historyRequest)message('history-feedback',error.message,true);}
  }
  function discardEvent(){return !eventDirty || confirm('Discard the unsaved diary entry?');}
  $('edit-rope').onclick=()=>{if(closeDialog('history-dialog'))openRope(selected);};
  $('open-event').onclick=()=>{
    if(!$('event-form').hidden){$('event-note').focus();return;}
    eventPendingId=uniqueId();$('event-day').value=today();$('event-kind').value='Maintenance';$('event-note').value='';
    $('event-form').hidden=false;eventDirty=false;$('event-note').focus();
  };
  $('event-form').oninput=()=>eventDirty=true;
  $('cancel-event').onclick=()=>{if(!$('save-event').disabled && discardEvent()){eventDirty=false;$('event-form').hidden=true;}};
  $('event-form').onsubmit=async e=>{
    e.preventDefault();
    const b=$('save-event');if(b.disabled)return;
    const entry={revision:selected.revision,eventId:eventPendingId,date:$('event-day').value,kind:$('event-kind').value,detail:$('event-note').value};
    const fields=['event-day','event-kind','event-note','cancel-event'];
    b.disabled=true;
    fields.forEach(id=>$(id).disabled=true);
    try{
      const r=await api('/ropes/'+selected.id+'/events','POST',entry);
      eventDirty=false;await refresh();await openHistory(r.id);
    }catch(error){message('history-feedback',error.message,true);}
    finally{b.disabled=false;fields.forEach(id=>$(id).disabled=false);}
  };
  function closeDialog(id){
    if(id==='rope-dialog' && ($('save-rope').disabled || (ropeDirty && !confirm('Discard the unsaved rope details?'))))return false;
    if(id==='history-dialog' && ($('save-event').disabled || !discardEvent()))return false;
    if(id==='history-dialog'){eventDirty=false;historyRequest++;}
    if(id==='rope-dialog')ropeDirty=false;
    $(id).close();
    return true;
  }
  document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>closeDialog(b.dataset.close)));
  ['rope-dialog','history-dialog','date-dialog'].forEach(id=>$(id).addEventListener('cancel',e=>{e.preventDefault();closeDialog(id);}));
  function blankSheet(day,assign=false){
    return {date:day,revision:0,bosun:'',spares:null,status:'draft',work:'',rows:data.stations.map(s=>{
      const rope=assign?data.ropes.find(r=>r.stationId===s.id):null;
      return {stationId:s.id,ropeId:rope?.id || '',name:rope?.name || '',tag:rope?.tag || '',state:'',eye:'',line:'',endToEnd:rope?.endForEnd || '',remarks:''};
    })};
  }
  function dirtySheet(){sheetDirty=true;message('sheet-feedback','Unsaved inspection changes.');}
  function renderSheet(){
    const s=activeSheet;if(!s)return;
    $('sheet-title').textContent='Weekly inspection · '+dateLabel(s.date);
    $('sheet-state').textContent=s.revision?(s.status==='recorded'?'Recorded sheet':'Saved draft'):'New sheet';
    $('sheet-bosun').value=s.bosun;$('sheet-spares').value=s.spares??'';$('sheet-status').value=s.status;$('sheet-work').value=s.work;
    const body=$('sheet-table').tBodies[0];body.replaceChildren();
    for(const row of s.rows){
      const tr=node('tr'),station=stationName(row.stationId);
      fieldCell(tr,'position',station);
      const wrap=node('div'),pick=node('select');
      pick.dataset.field='assignment';pick.setAttribute('aria-label','Registered rope · '+station);pick.append(option('','Unlisted / no rope'));
      data.ropes.forEach(r=>pick.append(option(r.id,r.name+(r.tag?' · '+r.tag:''))));
      pick.value=row.ropeId;wrap.append(pick);
      function edit(key,label,max,multiline=false){
        const el=node(multiline?'textarea':'input');el.value=row[key];el.maxLength=max;el.dataset.field=key;
        if(multiline)el.rows=1;
        el.setAttribute('aria-label',label+' · '+station);
        el.addEventListener('input',()=>{row[key]=el.value;dirtySheet();});
        return el;
      }
      const name=edit('name','Rope name on sheet',180);name.placeholder='Rope name';wrap.append(name);fieldCell(tr,'assignment',wrap);
      const state=node('select');state.dataset.field='state';state.setAttribute('aria-label','Inspection status · '+station);
      ['', 'Inspected','Not in use','Not inspected'].forEach(v=>state.append(option(v,v || 'Unrecorded')));
      state.value=row.state;state.onchange=()=>{row.state=state.value;dirtySheet();};fieldCell(tr,'state',state);
      const tag=edit('tag','Tag',120),end=edit('endToEnd','End to end',180);
      fieldCell(tr,'eye',edit('eye','Eye condition',400,true));fieldCell(tr,'line',edit('line','Rope condition',400,true));
      fieldCell(tr,'endToEnd',end);fieldCell(tr,'tag',tag);fieldCell(tr,'remarks',edit('remarks','Remarks',1500,true));
      pick.onchange=()=>{
        const r=data.ropes.find(v=>v.id===pick.value);
        row.ropeId=pick.value;row.name=r?.name || '';row.tag=r?.tag || '';row.endToEnd=r?.endForEnd || '';
        name.value=row.name;tag.value=row.tag;end.value=row.endToEnd;dirtySheet();
      };
      body.append(tr);
    }
  }
  function sheetLoadStatus(text,error=false){
    message('sheet-load-status',text,error);
    $('sheet-load-status').hidden=!text;
  }
  async function openSheet(day){
    if(activeSheet?.date===day){$('sheet-panel').scrollIntoView({block:'start'});return;}
    if(!discardSheet())return;
    const ticket=sheetNumber;
    tab('inspections');
    sheetLoadStatus('Opening the inspection sheet for '+dateLabel(day)+'…');
    try{
      const {sheet}=await api('/inspections/'+day);if(ticket!==sheetNumber)return;
      activeSheet=sheet || blankSheet(day,day===today());
      renderSheet();$('sheet-panel').hidden=false;
      sheetLoadStatus('');
      message('sheet-feedback',sheet?'Loaded saved sheet.':day===today()?'Current line assignments are filled in. Inspection findings are blank.':'Enter the assignments and findings for this date.');
      $('sheet-panel').scrollIntoView({block:'start'});
    }catch(error){if(ticket===sheetNumber)sheetLoadStatus(error.message,true);}
  }
  $('new-sheet').onclick=()=>{$('open-day').value=today();$('date-dialog').showModal();};
  $('date-form').onsubmit=e=>{e.preventDefault();const day=$('open-day').value;$('date-dialog').close();void openSheet(day);};
  $('sheet-close').onclick=()=>discardSheet();
  for(const key of ['bosun','spares','status','work']){
    const f=$('sheet-'+key);
    f.addEventListener(key==='status'?'change':'input',()=>{
      activeSheet[key]=key==='spares'?(f.value===''?null:f.valueAsNumber):f.value;dirtySheet();
    });
  }
  $('sheet-form').onsubmit=async e=>{
    e.preventDefault();
    if(!activeSheet || sheetBusy)return;
    const saving=activeSheet;sheetBusy=true;$('save-sheet').disabled=true;
    const inputs=Array.from($('sheet-form').querySelectorAll('input,select,textarea'));inputs.forEach(i=>i.disabled=true);
    try{
      activeSheet=await api('/inspections/'+saving.date,'PUT',{revision:saving.revision,sheet:saving});
      sheetDirty=false;renderSheet();
      message('sheet-feedback',activeSheet.status==='recorded'?'Inspection recorded.':'Draft saved.');
      await refresh();
    }catch(error){message('sheet-feedback',error.message,true);}
    finally{inputs.forEach(i=>i.disabled=false);sheetBusy=false;$('save-sheet').disabled=false;}
  };
  function newPrint(title,sub){
    const paper=$('printout');paper.dataset.layout='portrait';paper.replaceChildren(node('p','Isle of Inishmore · Deck department','shipline'),node('h1',title));
    if(sub)paper.append(node('p',sub));
    return paper;
  }
  function printGrid(parent,headers,rows){
    const table=node('table'),thead=node('thead'),hr=node('tr'),body=node('tbody');
    headers.forEach(h=>hr.append(node('th',h)));
    thead.append(hr);table.append(thead,body);
    for(const values of rows){
      const tr=node('tr');values.forEach(v=>tr.append(node('td',v===null || v===undefined || v===''?'\u00a0':String(v))));
      body.append(tr);
    }
    parent.append(table);
  }
  function prepareSheet(blank=false){
    const s=blank?blankSheet(''):activeSheet;if(!s)return;
    const title=blank?'Weekly mooring rope inspection':'Weekly mooring rope inspection · '+dateLabel(s.date);
    const p=newPrint(title,blank?'Blank inspection sheet':((s.status==='recorded'?'Recorded':'Draft')+(sheetDirty?' · Unsaved changes':'')));
    const guide=node('section','', 'guide');putGuidance(guide);p.append(guide);
    let cols=sheetFields.filter(([id])=>blank?!['assignment','state'].includes(id):!sheetCols || sheetCols.visible(id));
    const headers=cols.map(([,label])=>label);
    printGrid(p,headers,s.rows.map(row=>cols.map(([id])=>id==='position'?stationName(row.stationId):id==='assignment'?row.name:row[id])));
    p.append(node('h2','Additional work done during the week'),node('p',s.work || '\u00a0','summary-work'));
    const foot=node('div','','signrow');foot.append(node('span','Number of spares: '+(s.spares??'________')),node('span','Bosun: '+(s.bosun || '________________')),node('span','Date: '+(s.date || '________________')));p.append(foot);
  }
  function prepareRegister(){
    const rows=visibleRegister(),keys=ropeFields.filter(([key])=>!ropeCols || ropeCols.visible(key));
    const filters=[dateLabel(today()),$('state-filter').value && statusNames[$('state-filter').value],$('search').value && 'Search: '+$('search').value,rows.length+' ropes'].filter(Boolean);
    const p=newPrint('Mooring rope register',filters.join(' · '));
    if(keys.length>7)p.dataset.layout='landscape';
    if(keys.length<=10){
      printGrid(p,keys.map(x=>x[1]),rows.map(r=>keys.map(([key])=>ropeValue(r,key))));
    }else{
      for(const r of rows){
        const section=node('section','','rope-print-card'),dl=node('dl');
        section.append(node('h2',r.name));
        for(const [key,label] of keys.filter(([k])=>k!=='name')){
          const pair=node('div'),value=ropeValue(r,key);
          pair.append(node('dt',label),node('dd',value==null || value===''?'—':String(value)));dl.append(pair);
        }
        section.append(dl);p.append(section);
      }
    }
  }
  let explicitPrint=false;
  function print(prepare){
    prepare();explicitPrint=true;
    try{window.print();}finally{explicitPrint=false;}
  }
  function prepareWinches(){
    const out=newPrint('Mooring winches', 'Port on the left · Starboard on the right');
    out.append(document.querySelector('.winch-plans').cloneNode(true));
    printGrid(out,['Position','Rope','Tag'],[...positionLabels].map(([id,label])=>{
      const rope=assignedAt(id);
      return [label,rope?.name || (data.stations.length?'Unassigned':'Unavailable'),rope?.tag || ''];
    }));
  }
  $('print-winches').onclick=()=>print(prepareWinches);
  $('blank-print').onclick=()=>print(()=>prepareSheet(true));
  $('sheet-print').onclick=()=>print(()=>prepareSheet());
  $('print-register').onclick=()=>print(prepareRegister);
  window.addEventListener('beforeprint',()=>{
    if(explicitPrint)return;
    if(!$('winches').hidden)prepareWinches();
    else if(!$('register').hidden)prepareRegister();
    else prepareSheet(!activeSheet);
  });
  window.addEventListener('beforeunload',e=>{if(ropeDirty || eventDirty || sheetDirty){e.preventDefault();e.returnValue='';}});
  void refresh();
})();
