window.CrewShiftUI = (() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const clone = value => JSON.parse(JSON.stringify(value));
  const palette = {
    '#376db4':'Blue', '#27836e':'Green', '#c47d22':'Amber', '#795ba8':'Purple',
    '#b74953':'Red', '#238aa0':'Teal', '#636d78':'Grey', '#b44982':'Pink'
  };
  const duties = [['day','Day'],['night','Night'],['home','Home']];
  const startingDuties = {
    '1':{from:'night',to:'day'}, '2':{from:'day',to:'home'},
    '3':{from:'home',to:'night'}, '4':{from:'home',to:'home'}
  };
  const namespace = 'inishmore-os:crew-shifts:v1:' + location.pathname + ':';
  const hosted = location.protocol !== 'file:';
  const apiUrl = new URL('../api/crew-roster',location.href);
  function readLocal(key,fallback) {
    try { return JSON.parse(localStorage.getItem(namespace+key) || 'null') ?? fallback; }
    catch { return fallback; }
  }
  function writeLocal(key,value) {
    localStorage.setItem(namespace+key,JSON.stringify(value));
  }
  async function api(method,body,day) {
    let response;
    try {
      const url=day?new URL('../api/crew-changeovers/'+day,location.href):apiUrl;
      response = await fetch(url,{method,cache:'no-store',
        headers: body ? {'Content-Type':'application/json'} : {}, body:body && JSON.stringify(body)});
    } catch {throw new Error('Cannot reach the Inishmore OS server. Check the connection and reload the roster.');}
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Unable to load or save the crew roster.'),{status:response.status,data});
    if (!Number.isSafeInteger(data.revision) || !Object.hasOwn(data,day?'changeover':'roster')) throw new Error('The crew roster API is unavailable. Open this page from the Inishmore OS server.');
    return data;
  }
  function el(tag,text,className) {
    const result=document.createElement(tag);
    if (text !== undefined) result.textContent=text;
    if (className) result.className=className;
    return result;
  }
  function input(value,label,max) {
    const control=el('input');
    control.value=value;
    control.setAttribute('aria-label',label);
    control.maxLength=max;
    return control;
  }
  function select(options,value,label) {
    const control=el('select');
    options.forEach(([key,title])=>{const o=el('option',title);o.value=key;control.append(o);});
    control.value=value;
    control.setAttribute('aria-label',label);
    return control;
  }
  function button(text,action,className) {
    const control=el('button',text,className);
    control.type='button';control.addEventListener('click',action);
    return control;
  }
  function labelled(label,control) {
    const wrapper=el('label',undefined,'stacked');
    wrapper.append(el('span',label),control);
    return wrapper;
  }
  function td(tr,key,control) {
    const cell=el('td');
    if(key)cell.dataset.col=key;
    cell.append(control);tr.append(cell);
  }
  const colourName = color => palette[color.toLowerCase()] || color.toUpperCase();
  function shiftLabel(shift) {
    const badge=el('span',undefined,'shift-key'),dot=el('i');
    dot.style.setProperty('--shade',shift?.color || '#a7b2af');
    const name=shift ? shift.name : 'Unassigned';
    badge.append(dot,document.createTextNode(name));
    if(shift)badge.append(el('small',colourName(shift.color)));
    return badge;
  }
  function fresh(sample) {
    return {
      shifts:Object.keys(startingDuties).map((id,i)=>({id,name:'Shift '+id,color:Object.keys(palette)[i]})),
      crew:window.CrewShiftEngine.seedCrew(sample.groups,'17 November 2026 worksheet')
    };
  }
  function newId() {
    return 'crew-'+(globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
  }
  function start({sample,getReport,validateReport,replace,validDate,localDate,feedback,canReplace,resizeCells}) {
    const engine=window.CrewShiftEngine;
    const sourceById=new Map();
    for(const person of engine.seedCrew(sample.groups)) {
      const [,g,r]=person.id.split('-');
      sourceById.set(person.id,{name:person.name,hours:sample.groups[Number(g)-1].rows[Number(r)-1].slice(4)});
    }
    let directory=null,revision=0,dirty=false,busy=false,editVersion=0,view='report';
    let date=readLocal('last-date',localDate());
    if(!validDate(date))date=localDate();
    let plan,patterns;
    function savedPlan(day) {
      const saved=readLocal('plan-'+day,{});
      return {
        plan:{
          assignments:{...clone(startingDuties),...saved.assignments},
          peopleOverrides:Object.assign(Object.create(null),saved.peopleOverrides || {}),
          watch:['DAY','NIGHT',''].includes(saved.watch)?saved.watch:'DAY'
        },
        patterns:saved.patterns || readLocal('patterns',{})
      };
    }
    function loadPlan() {
      ({plan,patterns}=savedPlan(date));
      byId('plan-date').value=date;
      byId('plan-watch').value=plan.watch;
    }
    loadPlan();
    function status(node,message,error=false) {
      node.textContent=message;node.classList.toggle('err',error);
    }
    const directoryStatus = (text,error) => status(byId('directory-status'),text,error);
    const planStatus = (text,error) => status(byId('plan-status'),text,error);
    function savePlan() {
      try {writeLocal('plan-'+date,{...plan,patterns});writeLocal('last-date',date);}
      catch {planStatus('Planning choices are available for this session. Browser storage is unavailable.',true);}
    }
    function setView(next) {
      view=next;
      document.querySelectorAll('.crew-tabs button').forEach(b=>{
        if(b.dataset.view===view) b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
      });
      for(const v of ['report','plan','directory']) byId('view-'+v).hidden=v!==view;
      byId('report-actions').hidden=view!=='report';
      byId('source').hidden=view!=='report';
      if(view==='plan' && directory)renderPlan();
      if(view==='report')requestAnimationFrame(resizeCells);
    }
    document.querySelector('.crew-tabs').addEventListener('click',e=>{
      const viewButton=e.target.closest('button[data-view]');
      if(viewButton)setView(viewButton.dataset.view);
    });
    function mountColumns(host,root,key,columns,spanningSelector) {
      return window.IOSColumns?.mount({host:byId(host),root:byId(root),key:'crew-'+key,columns,
        onChange:shown=>{if(spanningSelector)byId(root).querySelectorAll(spanningSelector).forEach(cell=>cell.colSpan=shown.length+1);}});
    }
    const directoryColumns=mountColumns('directory-columns','directory-root','directory',[['name','Name',true],['position','Position'],['shift','Shift'],['section','Report section'],['note','Roster note']],'.crew-section th');
    mountColumns('movement-columns','movement-root','movements',[['shift','Shift',true],['total','Crew'],['from','Before changeover'],['to','After changeover']]);
    mountColumns('pattern-columns','pattern-root','patterns',[['movement','Movement',true],['prior','Previous day'],['day','Changeover day'],['after','Following day']]);
    const exceptionColumns=mountColumns('exception-columns','exceptions-root','exceptions',[['name','Crew member',true],['from','Before changeover'],['to','After changeover'],['hours','Individual hours'],['include','Include']],'.crew-empty');

    function controls() {
      byId('directory-save').disabled=!directory || !dirty || busy;
      byId('directory-reload').disabled=busy;
      byId('import-people').disabled=!directory || busy;
    }
    function changed() {
      editVersion++;dirty=true;controls();
      directoryStatus('Unsaved roster changes.');
    }
    function loadedStatus() {
      const n=directory.crew.filter(p=>!p.shiftId).length;
      directoryStatus((hosted?'Shared roster saved on the server.':'Roster saved in this browser.')+
        (n?' '+n+' unassigned. Confirm their shifts before using them in the plan.':''));
    }
    function renderSettings() {
      const content=byId('shift-settings');
      content.replaceChildren();
      for(const shift of directory.shifts) {
        const block=el('div',undefined,'shift-card');
        block.style.setProperty('--shade',shift.color);
        const name=input(shift.name,'Name of shift '+shift.id,80);
        const options=Object.entries(palette);
        if(!palette[shift.color.toLowerCase()])options.push([shift.color,shift.color]);
        const color=select(options,palette[shift.color.toLowerCase()]?shift.color.toLowerCase():shift.color,'Colour of shift '+shift.id);
        const custom=el('input');custom.type='color';custom.value=shift.color;
        custom.setAttribute('aria-label','Custom colour of shift '+shift.id);
        name.addEventListener('input',()=>{shift.name=name.value;changed();});
        name.addEventListener('change',renderDirectory);
        const changeColor=value=>{shift.color=value;changed();renderSettings();renderDirectory();};
        color.addEventListener('change',()=>changeColor(color.value));
        custom.addEventListener('change',()=>changeColor(custom.value));
        block.append(labelled('Shift '+shift.id+' name',name),labelled('Colour',color),labelled('Custom colour',custom));
        content.append(block);
      }
    }
    function addPerson(shiftId) {
      if(directory.crew.length>=750){directoryStatus('The roster can contain up to 750 people.',true);return;}
      const id=newId();
      directory.crew.push({id,name:'',position:'',shiftId,officer:false,note:''});
      changed();renderDirectory();
      byId('directory-people').querySelector('[data-member="'+id+'"] input').focus();
    }
    function renderDirectory() {
      const body=byId('directory-people');
      const fragment=document.createDocumentFragment();
      for(const shift of [...directory.shifts,null]) {
        const shiftId=shift?.id || '';
        const people=directory.crew.filter(p=>p.shiftId===shiftId);
        const header=el('tr',undefined,'crew-section'),th=el('th'),group=el('div',undefined,'shift-heading');
        th.colSpan=(directoryColumns?.visibleKeys().length ?? 5)+1;th.scope='colgroup';
        const label=shiftLabel(shift);label.append(el('small','· '+people.length));
        const add=button('Add crew',()=>addPerson(shiftId),'add');
        add.setAttribute('aria-label','Add crew to '+(shift?.name || 'Unassigned'));
        group.append(label,add);th.append(group);header.append(th);fragment.append(header);
        for(const person of people) {
          const tr=el('tr');tr.dataset.member=person.id;
          function textCell(key,title,max) {
            const field=input(person[key],title+' · '+(person.name || 'New crew member'),max);
            field.addEventListener('input',()=>{person[key]=field.value;changed();});
            td(tr,key,field);
          }
          textCell('name','Name',240);textCell('position','Position',160);
          const shiftChoice=select([['','Unassigned'],...directory.shifts.map(s=>[s.id,s.name])],person.shiftId,'Shift · '+person.name);
          shiftChoice.addEventListener('change',()=>{person.shiftId=shiftChoice.value;changed();renderDirectory();});
          td(tr,'shift',shiftChoice);
          const section=select([['deck','Deck crew'],['officer','Officer / petty officer']],person.officer?'officer':'deck','Report section · '+person.name);
          section.addEventListener('change',()=>{person.officer=section.value==='officer';changed();});
          td(tr,'section',section);
          textCell('note','Roster note',3000);
          const remove=button('×',()=>{
            if((person.name || person.position) && !confirm('Remove '+(person.name || person.position)+' from the shared crew roster?'))return;
            directory.crew=directory.crew.filter(c=>c.id!==person.id);changed();renderDirectory();
          },'delete');
          remove.setAttribute('aria-label','Remove '+(person.name || 'entry')+' from crew roster');td(tr,null,remove);
          fragment.append(tr);
        }
      }
      body.replaceChildren(fragment);
    }
    async function loadDirectory() {
      if(busy || (dirty && !confirm('Discard your unsaved roster edits and load the saved roster?')))return;
      const startingVersion=editVersion;
      busy=true;controls();directoryStatus('Loading crew roster…');
      try {
        let value;
        if(hosted) {
          value=await api('GET');
          if(value.roster===null){
            try {value=await api('PUT',{revision:value.revision,roster:fresh(sample)});}
            catch(error){if(error.status!==409 || !error.data?.roster)throw error;value=error.data;}
          }
        } else {
          value=readLocal('directory',null);
          if(!value){value={revision:1,roster:fresh(sample)};writeLocal('directory',value);}
        }
        if(editVersion!==startingVersion){directoryStatus('Newer edits are still shown. Save or reload the roster when you have finished editing.');return;}
        revision=value.revision;directory=value.roster;dirty=false;
        renderSettings();renderDirectory();renderPlan();loadedStatus();
      } catch(error){directoryStatus(error.message,true);planStatus(error.message,true);}
      finally {busy=false;controls();}
    }
    async function saveDirectory() {
      if(!directory || !dirty || busy)return;
      if(directory.shifts.some(s=>!s.name.trim()) || directory.crew.some(c=>!c.name.trim())){
        directoryStatus('Enter a name for every shift and crew member before saving.',true);return;
      }
      const version=editVersion,request={revision,roster:clone(directory)};
      busy=true;controls();directoryStatus('Saving crew roster…');
      try {
        let value;
        if(hosted)value=await api('PUT',request);
        else {
          if(readLocal('directory',{}).revision!==revision)throw new Error('Another tab saved a roster. Reload the roster to see its changes.');
          value={revision:revision+1,roster:request.roster};writeLocal('directory',value);
        }
        revision=value.revision;dirty=editVersion!==version;
        if(dirty)directoryStatus('Earlier changes saved. Newer edits are waiting to be saved.');else loadedStatus();
        if(view==='plan')renderPlan();
      } catch(error){
        directoryStatus(error.status===409?'Another officer saved this roster. Your edits are still shown. Review them, then reload the shared roster to make your changes on the latest version.':error.message,true);
      } finally {busy=false;controls();}
    }
    byId('directory-reload').addEventListener('click',loadDirectory);
    byId('directory-save').addEventListener('click',saveDirectory);
    byId('import-people').addEventListener('click',()=>{
      if(!directory)return;
      const report=getReport();
      const candidates=engine.seedCrew(report.groups,report.source || 'Working roster '+report.date);
      // Count source occurrences so a genuinely ambiguous pair of names need not collapse into one.
      const count=new Map();
      const signature=p=>[p.name,p.position].map(s=>s.trim().toLowerCase()).join('\u0000');
      directory.crew.forEach(p=>count.set(signature(p),(count.get(signature(p)) || 0)+1));
      let added=0;
      for(const person of candidates){
        const key=signature(person),existing=count.get(key)||0;
        if(existing){count.set(key,existing-1);continue;}
        if(directory.crew.length>=750)break;
        directory.crew.push({...person,id:newId()});added++;
      }
      if(added){changed();renderDirectory();}
      directoryStatus(added?added+' new roster entries added to Unassigned. Check the entries and save the roster.':'All named entries in the working roster are already in the crew roster.');
    });

    const sharedButtons=['plan-share-open','plan-share-save','report-share-open','report-share-save'];
    const sharedRevisions=readLocal('shared-revisions',{});
    let sharing=false;
    function rememberShared(day,rev) {
      sharedRevisions[day]=rev;
      try {writeLocal('shared-revisions',{...readLocal('shared-revisions',{}),[day]:rev});}
      catch {}
    }
    function sharedMessage(message,error) {
      planStatus(message,error);feedback(message,error);
    }
    function checkShared(changeover,day) {
      const value=changeover?.plan;
      if(!value || !Object.hasOwn(value,'watch') || !['DAY','NIGHT',''].includes(value.watch) ||
         !value.assignments || !value.peopleOverrides || !changeover.patterns) throw new Error('The shared changeover is incomplete.');
      const validDuty=duty=>duties.some(([id])=>id===duty);
      const validHours=hours=>Array.isArray(hours) && hours.length===3 && hours.every(h=>typeof h==='string');
      for(const key of Object.keys(startingDuties)){
        if(!validDuty(value.assignments[key]?.from) || !validDuty(value.assignments[key]?.to))
          throw new Error('The shared changeover has an incomplete shift movement.');
      }
      if(!Object.entries(changeover.patterns).every(([key,v])=>Object.hasOwn(engine.patterns,key)&&validHours(v)) ||
         !Object.entries(value.peopleOverrides).every(([key,p])=>/^[\w-]{1,100}$/.test(key) && p && 
           (!p.from || validDuty(p.from)) && (!p.to || validDuty(p.to)) && (!p.hours || validHours(p.hours))))
        throw new Error('The shared working-hour patterns or individual duty changes could not be read.');
      const report=changeover.report && validateReport(changeover.report);
      if(report && report.date!==day)throw new Error('The shared report date does not match the selected changeover.');
      return {plan:value,patterns:changeover.patterns,report};
    }
    async function share(action,fromReport) {
      if(sharing || !hosted)return;
      const day=fromReport?byId('date').value:byId('plan-date').value;
      if(!validDate(day)){sharedMessage('Enter a valid date before accessing a shared changeover.',true);return;}
      sharing=true;sharedButtons.forEach(id=>byId(id).disabled=true);
      try {
        const current=await api('GET',undefined,day);
        if(action==='open'){
          if(!current.changeover){sharedMessage('There is no shared changeover for '+day+'.');return;}
          const incoming=checkShared(current.changeover,day);
          const oldReport=getReport();
          let message='Open the shared changeover for '+day+' and replace this browser’s planning choices for that date?';
          if(incoming.report)message+=' The shared working roster will replace the one currently open. Save an editable copy first if needed.';
          else if(oldReport.date===day)message+=' This shared plan has no working roster. The current sheet will stay open.';
          if(!confirm(message))return;
          date=day;plan=incoming.plan;patterns=incoming.patterns;
          byId('plan-date').value=date;byId('plan-watch').value=plan.watch;savePlan();
          if(incoming.report){replace(incoming.report);detachSheet(null);}
          else if(oldReport.date===day)detachSheet(JSON.stringify(oldReport));
          rememberShared(day,current.revision);
          if(directory)renderPlan();
          setView(fromReport && incoming.report?'report':'plan');
          sharedMessage('Opened the shared changeover for '+day+(incoming.report?' with its working roster.':'. Only the plan has been shared.'));
        }else{
          if(current.changeover && current.revision!==sharedRevisions[day]){
            sharedMessage('A shared changeover already exists for '+day+'. Open the latest shared changeover before saving. Your current edits are still in this browser.',true);return;
          }
          if(dirty && !fromReport){
            await saveDirectory();
            if(dirty){sharedMessage(byId('directory-status').textContent,true);return;}
          }
          const working=getReport();
          const selected=day===date?{plan,patterns}:savedPlan(day);
          const attachSheet=working.date===day && (fromReport || JSON.stringify(working)!==ignoreReport);
          const changeover={...clone(selected),report:attachSheet?working:(current.changeover?.report || null)};
          const updated=await api('PUT',{revision:current.revision,changeover},day);
          rememberShared(day,updated.revision);
          if(attachSheet)detachSheet(null);
          sharedMessage('Saved the shared changeover for '+day+(changeover.report?' with its working roster.':'. The plan is ready to open at another station.'));
        }
      }catch(error){
        sharedMessage(error.status===409?'Another station updated this date. Open the latest shared changeover before saving. Your current edits are still in this browser.':error.message,true);
      }finally{
        sharing=false;sharedButtons.forEach(id=>byId(id).disabled=false);
      }
    }
    let ignoreReport=readLocal('detached-sheet',null);
    function detachSheet(snapshot) {
      ignoreReport=snapshot;
      try{writeLocal('detached-sheet',snapshot);}catch{}
    }
    if(hosted){
      for(const id of sharedButtons)byId(id).addEventListener('click',()=>share(id.endsWith('-open')?'open':'save',id.startsWith('report')));
    }else{
      ['report-share-open','report-share-save','report-share-separator','plan-share-actions'].forEach(id=>byId(id).hidden=true);
    }

    function renderMovements() {
      const body=byId('movements');body.replaceChildren();
      for(const shift of directory.shifts) {
        const tr=el('tr'),movement=plan.assignments[shift.id];
        td(tr,'shift',shiftLabel(shift));td(tr,'total',document.createTextNode(directory.crew.filter(p=>p.shiftId===shift.id).length));
        for(const field of ['from','to']) {
          const choice=select(duties,movement[field],shift.name+' · '+(field==='from'?'Before changeover':'After changeover'));
          choice.addEventListener('change',()=>{movement[field]=choice.value;savePlan();preview();});
          td(tr,field,choice);
        }
        body.append(tr);
      }
    }
    function renderPatterns() {
      const body=byId('patterns');body.replaceChildren();
      for(const [key,original] of Object.entries(engine.patterns)) {
        if(key==='home>home')continue;
        const title=key.split('>').map(s=>s[0].toUpperCase()+s.slice(1)).join(' → ');
        const tr=el('tr'),label=el('div',title);
        if(!original.supported)label.append(el('div','No worksheet example','muted-crew'));
        td(tr,'movement',label);
        const hours=patterns[key] || original.hours;
        ['prior','day','after'].forEach((field,index)=>{
          const fieldName=['previous day','changeover day','following day'][index];
          const control=input(hours[index],title+' · '+fieldName,180);
          control.addEventListener('input',()=>{
            if(!Array.isArray(patterns[key]))patterns[key]=[...original.hours];
            patterns[key][index]=control.value;
            savePlan();preview();
          });
          td(tr,field,control);
        });
        body.append(tr);
      }
    }
    function renderExceptions() {
      const body=byId('exceptions'),chooser=byId('exception-member');
      body.replaceChildren();chooser.replaceChildren();
      const people=directory.crew.filter(person=>person.name.trim());
      const used=people.filter(p=>Object.hasOwn(plan.peopleOverrides,p.id));
      const options=people.filter(p=>!Object.hasOwn(plan.peopleOverrides,p.id));
      const title=person=>{
        const shift=directory.shifts.find(s=>s.id===person.shiftId);
        return [person.name,person.position,shift?.name || 'Unassigned'].filter(Boolean).join(' · ');
      };
      for(const person of options){const o=el('option',title(person));o.value=person.id;chooser.append(o);}
      chooser.disabled=!options.length;byId('add-exception').disabled=!options.length;
      byId('exceptions-count').textContent=used.length?'('+used.length+')':'';
      if(!used.length){
        const tr=el('tr'),cell=el('td','No individual duty changes for this date.','muted-crew');
        cell.classList.add('crew-empty');cell.colSpan=(exceptionColumns?.visibleKeys().length ?? 5)+1;tr.append(cell);body.append(tr);
      }
      for(const person of used) {
        const tr=el('tr'),entry=plan.peopleOverrides[person.id];
        td(tr,'name',document.createTextNode(title(person)));
        for(const field of ['from','to']) {
          const choice=select([['','Use shift duty'],...duties],entry[field] || '',person.name+' · '+(field==='from'?'individual previous duty':'individual next duty'));
          choice.addEventListener('change',()=>{entry[field]=choice.value;savePlan();preview();});
          td(tr,field,choice);
        }
        const hoursBox=el('details',undefined,'person-hours');
        hoursBox.append(el('summary',Array.isArray(entry.hours)?'Custom hours':'Use shift pattern'));
        const hoursBody=el('div');
        const setHours=values=>{entry.hours=[...values];savePlan();renderExceptions();preview();};
        if(Array.isArray(entry.hours)){
          ['Previous day','Changeover day','Following day'].forEach((label,i)=>{
            const field=input(entry.hours[i],person.name+' · '+label,180);
            field.addEventListener('input',()=>{entry.hours[i]=field.value;savePlan();preview();});
            hoursBody.append(labelled(label,field));
          });
          hoursBody.append(button('Clear custom hours',()=>{delete entry.hours;savePlan();renderExceptions();preview();},'add'));
        }else{
          hoursBody.append(button('Enter individual hours',()=>setHours(['','','']),'add'));
        }
        const reference=sourceById.get(person.id);
        if(reference && reference.name===person.name && reference.hours.some(Boolean)){
          const sourceHours=button('Use November worksheet hours',()=>setHours(reference.hours),'add');
          sourceHours.title=reference.hours.map(t=>t || '—').join(' / ');
          hoursBody.append(sourceHours);
        }
        hoursBox.append(hoursBody);td(tr,'hours',hoursBox);
        const include=el('input');include.type='checkbox';include.checked=!entry.exclude;
        include.setAttribute('aria-label','Include '+person.name+' in the changeover');
        include.addEventListener('change',()=>{entry.exclude=!include.checked;savePlan();preview();});td(tr,'include',include);
        td(tr,null,button('Remove',()=>{delete plan.peopleOverrides[person.id];savePlan();renderExceptions();preview();},'add'));
        body.append(tr);
      }
    }
    function generate() {
      return engine.generate({...directory,assignments:plan.assignments,peopleOverrides:plan.peopleOverrides,patterns});
    }
    function canBuild(result) {
      if(result.groups.some(g=>g.rows.length))return true;
      // An explicitly assigned all-home rotation can produce a blank sheet or retain one-off entries.
      return directory.crew.some(person=>person.name.trim() && (person.shiftId ||
        (plan.peopleOverrides[person.id]?.from && plan.peopleOverrides[person.id]?.to)));
    }
    function preview() {
      if(!directory)return;
      const result=generate(),total=result.groups.reduce((n,g)=>n+g.rows.length,0);
      byId('plan-summary').textContent=total+' scheduled '+(total===1?'entry':'entries')+' · '+result.skipped+' omitted';
      const notes=[];
      if(result.unassigned)notes.push('Assign the remaining crew in Crew roster, or give individuals both duties in this plan.');
      if(dirty)notes.push('Building the roster will save the crew roster edits to '+(hosted?'the server.':'this browser.'));
      if(!notes.length)notes.push('You can adjust individual hours and add extra joiners in the working roster.');
      byId('plan-summary-note').textContent=notes.join(' ');
      byId('plan-review').hidden=!result.warnings.length;
      byId('plan-review-list').replaceChildren(...result.warnings.map(w=>el('li',w)));
      byId('generate-roster').textContent=dirty?'Save crew and build working roster':'Build working roster';
      byId('generate-roster').disabled=!canBuild(result) || !validDate(byId('plan-date').value);
    }
    function renderPlan() {renderMovements();renderPatterns();renderExceptions();preview();}
    byId('add-exception').addEventListener('click',()=>{
      const id=byId('exception-member').value;if(!id)return;
      plan.peopleOverrides[id]={from:'',to:'',exclude:false};
      savePlan();renderExceptions();preview();
    });
    byId('plan-date').addEventListener('input',()=>{
      const value=byId('plan-date').value;
      if(!validDate(value)){byId('generate-roster').disabled=true;planStatus('Choose a valid changeover date.',true);return;}
      date=value;loadPlan();savePlan();planStatus('');if(directory)renderPlan();
    });
    byId('plan-watch').addEventListener('change',()=>{plan.watch=byId('plan-watch').value;savePlan();});
    byId('generate-roster').addEventListener('click',async()=>{
      if(!directory || busy || !validDate(byId('plan-date').value))return;
      if(dirty){
        await saveDirectory();
        if(dirty){planStatus(byId('directory-status').textContent,true);return;}
      }
      const result=generate();
      if(!canBuild(result))return;
      const previous=getReport();
      const same=previous.date===date && previous.generation?.date===date && byId('keep-individual-edits').checked;
      if(!same && previous.groups.some(g=>g.rows.length) && !canReplace())return;
      const next=window.CrewShiftDraft.assemble(same?previous:{...previous,generation:undefined},result,date);
      next.watch=plan.watch;
      replace(next);setView('report');
      if(next.generation.warnings.length)byId('report-review').open=true;
      feedback(same?'Working roster rebuilt. Individual cell edits, removed entries and extra rows for this date were kept.':
        'Working roster built. Edit individual hours here or use Add extra joiner in On signers.');
    });
    window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
    loadDirectory();
  }
  return {start};
})();
