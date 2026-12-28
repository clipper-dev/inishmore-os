// Notes belong to the directory record. Jobs are Chief's Log Book entries.
window.IOSEquipmentWork = (() => {
  'use strict';
  const panel=document.querySelector('.equipment-work');
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const button=(name,action,cls)=>{
    const b=el('button',name,cls);b.type='button';b.onclick=action;return b;
  };
  const progress={planned:'Planned','in-progress':'In progress',blocked:'Blocked',done:'Done'};
  let selected=null, sequence=0;
  async function request(url,method='GET',body,key){
    const headers={};
    if(body)headers['Content-Type']='application/json';
    if(key)headers['Idempotency-Key']=key;
    let response;
    try{response=await fetch('/api/'+url,{method,headers,cache:'no-store',body:JSON.stringify(body)});}
    catch{throw Error('Cannot reach the host. Check the connection and retry.');}
    const data=await response.json().catch(()=>null);
    if(!response.ok || !data)throw Object.assign(Error(data?.error || 'The host could not complete this request.'),{status:response.status});
    return data;
  }
  function show(item,{equipment,jobs}){
    const header=el('div',null,'work-heading'), actions=el('div',null,'work-actions');
    const edit=button(equipment.notes?'Edit notes':'Add note',()=>editor(item,equipment,false));
    const create=button('New job',()=>editor(item,equipment,true),'work-primary');
    actions.append(edit,create);
    header.append(el('strong',item.label),actions);
    panel.replaceChildren(header);
    if(equipment.notes){
      const notes=el('div',equipment.notes,'work-notes');
      notes.tabIndex=0;
      panel.append(notes);
    }
    if(jobs.length){
      const list=el('div',null,'work-list');
      for(const job of jobs){
        const link=el('a');
        link.href='chief-log.html?entry='+job.id;
        link.append(el('span',job.title),el('small',progress[job.progress]+' · '+job.date));
        link.title='Open in Chief’s Log Book · '+job.workbook+' / '+job.tab;
        list.append(link);
      }
      panel.append(list);
    }
    if(!equipment.notes && !jobs.length)panel.append(el('small','No notes or jobs yet.'));
  }
  async function select(key,label){
    const seq=++sequence;
    panel.hidden=!key;
    if(!key){selected=null;panel.replaceChildren();return;}
    const item=selected={key,label};
    panel.replaceChildren(el('strong',label),el('small','Loading notes and jobs…'));
    try{
      const data=await request('ship/schematic/'+key);
      if(seq===sequence)show(item,data);
    }catch(error){
      if(seq===sequence)panel.replaceChildren(el('strong',label),el('p',error.message),button('Retry',()=>select(key,label)));
    }
  }
  function editor(item,equipment,isJob){
    const dialog=el('dialog',null,'work-editor');
    dialog.setAttribute('aria-labelledby','work-editor-title');
    const form=el('form'),heading=el('h2',isJob?'New job':'Equipment notes');
    heading.id='work-editor-title';
    form.append(heading,el('p',item.label));
    if(!item.label.startsWith(equipment.name))form.append(el('small','Ship directory · '+equipment.name));
    const field=(name,tag='input',type='text')=>{
      const control=el(tag),label=el('label',name);
      if(tag==='input')control.type=type;
      label.append(control);form.append(label);return control;
    };
    const error=el('p',null,'work-error');error.setAttribute('role','alert');
    const actions=el('div',null,'work-actions');
    const save=el('button',isJob?'Add to Chief’s Log Book':'Save notes','work-primary');
    const cancel=button('Cancel',()=>dialog.close());
    save.type='submit';actions.append(cancel,save);
    let title,date,priority,tab,requestKey;
    if(isJob){
      requestKey=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      title=field('Job title');title.required=true;title.maxLength=240;
      date=field('Date','input','date');date.required=true;
      const now=new Date();
      date.value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
      priority=field('Priority','select');
      for(const level of ['Low','Normal','High','Urgent'])priority.add(new Option(level,level.toLowerCase()));
      priority.value='normal';
      tab=field('Log book and tab','select');tab.required=true;tab.disabled=true;save.disabled=true;
      tab.add(new Option('Loading…',''));
      request('workbooks').then(({workbooks})=>{
        tab.replaceChildren();
        for(const book of workbooks)for(const t of book.tabs)tab.add(new Option(book.name+' · '+t.name,t.id));
        if(!tab.length)throw Error('Restore or create a tab in the Chief’s Log Book first.');
        tab.disabled=false;save.disabled=false;
      }).catch(e=>{error.textContent=e.message;});
    }
    const notes=field(isJob?'Job notes (optional)':'Shared notes','textarea');
    notes.rows=isJob?3:7;notes.maxLength=40000;
    if(!isJob)notes.value=equipment.notes;
    form.append(error,actions);dialog.append(form);document.body.append(dialog);
    let busy=false,dirty=false;
    form.oninput=()=>{dirty=true;};
    dialog.oncancel=e=>{if(busy || (dirty && !confirm('Discard unsaved changes?')))e.preventDefault();};
    dialog.onclose=()=>dialog.remove();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy || save.disabled)return;
      if(isJob && !title.value.trim()){error.textContent='Enter a job title.';title.focus();return;}
      busy=true;error.textContent='';
      for(const control of form.elements)control.disabled=true;
      try{
        if(isJob){
          await request('entries','POST',{type:'job',tabId:Number(tab.value),date:date.value,priority:priority.value,
            title:title.value.trim(),notes:notes.value,equipmentId:equipment.id},requestKey);
        }else{
          await request('ship/equipment/'+equipment.id,'PATCH',{revision:equipment.revision,notes:notes.value});
        }
        dialog.close();
        window.dispatchEvent(new Event('equipmentworksaved'));
        if(selected===item)await select(item.key,item.label);
      }catch(err){
        busy=false;
        for(const control of form.elements)control.disabled=false;
        error.textContent=err.message;
        if(!isJob && err.status===409){
          save.disabled=true;
          error.textContent+=' Copy your changes before closing this window.';
          dialog.addEventListener('close',()=>select(item.key,item.label),{once:true});
        }
      }
    };
    dialog.showModal();(title || notes).focus();
  }
  window.addEventListener('focus',()=>{
    if(selected && !document.querySelector('dialog[open]'))select(selected.key,selected.label);
  });
  window.addEventListener('pageshow',e=>{
    if(e.persisted && selected)select(selected.key,selected.label);
  });
  return {select,refresh(){if(selected)select(selected.key,selected.label);}};
})();
