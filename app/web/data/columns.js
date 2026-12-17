/* Inishmore OS display preferences. Hiding a field leaves its underlying value intact. */
(() => {
  'use strict';
  if (window.IOSColumns) return;
  const byHost = new WeakMap();
  let nextId = 0;
  function element(tag, text, cls) {
    const part = document.createElement(tag);
    if (text !== undefined) part.textContent = text;
    if (cls) part.className = cls;
    return part;
  }
  const base = element('style');
  base.textContent = `
  button.iosc-button{display:inline-flex;align-items:center;justify-content:center;gap:.45em;width:auto;min-height:34px;padding:.39rem .7rem;border:1px solid var(--os-control,#b9cbc7);background:white;color:var(--os-ink,#244e49);border-radius:6px;cursor:pointer;font:600 .87rem/1.32 var(--os-font,system-ui,sans-serif);white-space:nowrap}
  button.iosc-button:hover{background:var(--os-canvas,#edf4f1)}button.iosc-button:focus-visible,.iosc-dialog :focus-visible{outline:3px solid var(--os-focus,#278875);outline-offset:2px}
  .iosc-button::before{content:'';box-sizing:border-box;width:15px;height:12px;border:1.5px solid currentColor;border-radius:2px;background:linear-gradient(to right,transparent 30%,currentColor 30% 37%,transparent 37% 64%,currentColor 64% 71%,transparent 71%)}
  dialog.iosc-dialog{box-sizing:border-box;padding:0;inset:0;margin:auto;width:min(340px,calc(100% - 32px));max-height:min(85vh,630px);border:1px solid var(--os-line,#c8d5d2);border-radius:9px;background:#fff;color:var(--os-ink,#1c3535);box-shadow:0 18px 74px #19393838;text-align:left;font:normal 1rem/1.4 var(--os-font,system-ui,sans-serif);overflow:auto}
  dialog.iosc-dialog::backdrop{background:#112d316f}.iosc-dialog header.iosc-head{padding:18px 20px 12px;border:0;background:white;color:var(--os-ink,#1c3535);display:block;min-height:0}
  .iosc-dialog h2.iosc-title{margin:0;font:650 1.2rem/1.3 var(--os-font,system-ui,sans-serif);letter-spacing:-.02em;color:var(--os-ink,#1c3535)}
  .iosc-dialog .iosc-choices{display:grid;gap:2px;padding:0 12px}.iosc-dialog label.iosc-choice{display:flex;align-items:center;gap:10px;min-height:36px;padding:.25rem .5rem;margin:0;cursor:pointer;color:inherit;font:normal .93rem/1.35 var(--os-font,system-ui,sans-serif)}
  .iosc-dialog .iosc-choice:hover{background:var(--os-canvas,#f1f5f3)}.iosc-dialog input.iosc-box{appearance:auto;display:inline-block;flex:0 0 auto;accent-color:var(--os-blue,#186656);width:17px;height:17px;min-height:0;margin:0;padding:0}.iosc-dialog .iosc-required{font-size:.76rem;color:var(--os-muted,#596d69);margin-left:auto}
  .iosc-dialog .iosc-foot{display:flex;gap:8px;justify-content:space-between;align-items:center;padding:12px 18px 15px;margin-top:8px;border-top:1px solid var(--os-line,#e1e9e6)}
  .iosc-dialog button.iosc-reset,.iosc-dialog button.iosc-done{min-height:32px;border:0;border-radius:5px;box-shadow:none;cursor:pointer;padding:.32rem .58rem;font:600 .87rem/1.35 var(--os-font,system-ui,sans-serif)}
  .iosc-dialog button.iosc-reset{background:transparent;color:var(--os-blue,#1c6056)}.iosc-dialog button.iosc-done{background:var(--os-blue,#155d53);color:white;padding-inline:1rem}
  .iosc-dialog .iosc-storage{margin:.4rem 20px;color:#734b2a;font-size:.81rem}
  @media print{button.iosc-button,dialog.iosc-dialog{display:none!important}}
  `;
  document.head.append(base);

  function mount({host,root,key,columns,label='Columns',selectors={},onChange}) {
    if (!root || !host || !key || !Array.isArray(columns) || !columns.length) return null;
    byHost.get(host)?.destroy();
    const fields = columns.map(([id,name,locked=false,initial=true]) => {
      if (!/^[a-z][a-z0-9_-]*$/i.test(id)) throw Error('Invalid column key');
      return {id,name,locked:Boolean(locked),initial:locked || initial!==false};
    });
    const prefix='iosc-'+ ++nextId;
    const storageKey='InishmoreOS:columns-v1:'+key;
    let saved={};
    try {
      const value=JSON.parse(localStorage.getItem(storageKey));
      if (value && typeof value==='object' && !Array.isArray(value)) saved=value;
    } catch {}
    const shown = new Set();
    function assign(defaults) {
      shown.clear();
      for (const field of fields) {
        const stored=defaults ? undefined : saved[field.id];
        if (field.locked || (typeof stored==='boolean' ? stored : field.initial)) shown.add(field.id);
      }
      if (!shown.size) shown.add(fields[0].id);
    }
    assign(false);
    const keys=()=>fields.filter(f=>shown.has(f.id)).map(f=>f.id);
    const scope='[data-ioscols-scope="'+prefix+'"]';
    root.setAttribute('data-ioscols-scope',prefix);
    const rules = element('style');
    rules.textContent = fields.map(f=>{
      const applicable=['[data-col~="'+f.id+'"]',...(selectors[f.id]||[])];
      return applicable.map(s=>scope+'[data-column-hidden~="'+f.id+'"] '+s).join(',')+'{display:none!important}';
    }).join('\n');
    document.head.append(rules);
    const launch=element('button',label,'iosc-button');
    launch.type='button';launch.setAttribute('aria-haspopup','dialog');
    const dialog=element('dialog',undefined,'iosc-dialog');
    const head=element('header',undefined,'iosc-head');
    const title=element('h2',label==='Columns'?'Choose columns':label,'iosc-title');
    title.id=prefix+'-title';head.append(title);
    dialog.setAttribute('aria-labelledby',title.id);
    const choices=element('div',undefined,'iosc-choices'),inputs=new Map();
    for(const f of fields){
      const row=element('label',undefined,'iosc-choice'),input=element('input',undefined,'iosc-box');
      input.type='checkbox';inputs.set(f.id,input);
      input.addEventListener('change',()=>{
        if(input.checked) shown.add(f.id);
        else if(!f.locked && shown.size>1) shown.delete(f.id);
        apply(true);
      });
      row.append(input,element('span',f.name));
      if(f.locked) row.append(element('small','Always shown','iosc-required'));
      choices.append(row);
    }
    const note=element('p',undefined,'iosc-storage');
    note.hidden=true;note.setAttribute('role','status');
    const foot=element('div',undefined,'iosc-foot'),reset=element('button','Restore defaults','iosc-reset'),done=element('button','Done','iosc-done');
    reset.type=done.type='button';
    reset.addEventListener('click',()=>{assign(true);apply(true);});
    done.addEventListener('click',()=>dialog.close());
    foot.append(reset,done);dialog.append(head,choices,note,foot);document.body.append(dialog);
    launch.addEventListener('click',()=>{
      if(!dialog.open) dialog.showModal();
    });
    dialog.addEventListener('close',()=>launch.focus());
    host.append(launch);
    function apply(persist) {
      root.setAttribute('data-column-hidden',fields.filter(f=>!shown.has(f.id)).map(f=>f.id).join(' '));
      for(const f of fields){
        const input=inputs.get(f.id);
        input.checked=shown.has(f.id);
        input.disabled=f.locked || (shown.size===1 && input.checked);
      }
      if(persist){
        try {
          localStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(fields.map(f=>[f.id,shown.has(f.id)]))));
          note.hidden=true;
        } catch {
          note.textContent='These choices apply for this visit. Your browser could not save them.';note.hidden=false;
        }
      }
      if(onChange) onChange(keys());
    }
    const handle={visible:id=>shown.has(id),visibleKeys:keys,destroy(){
      if(dialog.open)dialog.close();
      dialog.remove();launch.remove();rules.remove();byHost.delete(host);
      if(root.getAttribute('data-ioscols-scope')===prefix){root.removeAttribute('data-ioscols-scope');root.removeAttribute('data-column-hidden');}
    }};
    byHost.set(host,handle);apply(false);
    return handle;
  }
  function start(){
    for(const host of document.querySelectorAll('[data-columns-for]')){
      if(byHost.has(host))continue;
      const root=document.getElementById(host.dataset.columnsFor);
      const columns=JSON.parse(host.dataset.columnsOptions);
      const selectors=JSON.parse(host.dataset.columnsSelectors || '{}');
      mount({host,root,columns,selectors,key:host.dataset.columnsKey,label:host.dataset.columnsLabel || 'Columns'});
    }
  }
  window.IOSColumns={mount};
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();
