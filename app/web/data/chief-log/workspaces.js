/* Workbook and tab settings are shared by all workstations. */
window.ChiefLogWorkspaces = (() => {
  'use strict';
  function bind({request,bookId,onOrganise,onSaved}) {
    const $ = id => document.getElementById(id);
    const dialog = $('workspace-settings');
    let books = [], selected = null, busy = false, serial = 0;
    const status = message => { $('workspace-status').textContent=message; };
    function button(text,title,action) {
      const b=document.createElement('button');b.type='button';b.textContent=text;b.setAttribute('aria-label',title);b.title=title;b.disabled=busy;
      b.addEventListener('click',action);return b;
    }
    function paint() {
      const showArchived=$('include-archived').checked;
      const visibleBooks=books.filter(b=>showArchived || !b.archived);
      if (!visibleBooks.some(b=>b.id===selected)) selected=visibleBooks[0]?.id || null;
      function draw(out,items,kind) {
        const parentArchived=kind==='tab' && books.find(b=>b.id===selected)?.archived;
        const active=items.filter(v=>!v.archived), visible=items.filter(v=>showArchived || !v.archived);
        out.replaceChildren();
        for(const item of visible){
          const row=document.createElement('div');row.className='workspace-line';
          if(kind==='workbook'){
            const name=button(item.name,'Tabs in '+item.name,()=>{
              selected=item.id;paint();$('workbook-settings-list').querySelector('[aria-pressed="true"]')?.focus();
            });
            name.className='space-name';name.setAttribute('aria-pressed',String(item.id===selected));row.append(name);
          } else {
            const name=document.createElement('strong');name.textContent=item.name;row.append(name);
          }
          if (item.archived){
            const text=document.createElement('span');text.className='space-archived';text.textContent='Archived';row.append(text);
          } else {
            const rename=button('Rename','Rename '+item.name,()=>{
              const previous={previous:item.name,revision:item.revision};
              if(kind==='workbook')onOrganise('renamebook',{...previous,bookId:item.id});
              else onOrganise('renametab',{...previous,bookId:selected,tabId:item.id});
            });
            rename.disabled=busy || parentArchived;row.append(rename);
            const i=active.indexOf(item);
            for(const [move,label,symbol] of [['up','Move up','↑'],['down','Move down','↓']]){
              const b=button(symbol,label+' '+item.name,()=>mutate(kind,item,{move}));
              b.disabled=busy || parentArchived || (move==='up'?i===0:i===active.length-1);row.append(b);
            }
          }
          const action=item.archived?'Restore':'Archive';
          const archive=button(action,action+' '+item.name,()=>{
            if(item.archived || window.confirm('Archive '+item.name+'? Its entries can be accessed again by restoring it in these settings.'))
              mutate(kind,item,{archived:!item.archived});
          });
          archive.disabled=busy || parentArchived || (!item.archived && active.length<2);row.append(archive);
          out.append(row);
        }
        if (!visible.length && !busy) {const text=document.createElement('p');text.textContent='No '+(kind==='tab'?'tabs':'workbooks')+' to show.';out.append(text);}
      }
      draw($('workbook-settings-list'),books,'workbook');
      const selectedBook=books.find(b=>b.id===selected);
      $('tabs-settings-title').textContent=selectedBook?'Tabs in '+selectedBook.name:'Tabs';
      draw($('tab-settings-list'),selectedBook?.tabs || [],'tab');
      $('workspace-done').disabled=busy;$('workspace-x').disabled=busy;$('include-archived').disabled=busy;
      $('newbook').disabled=busy;
      $('newtab').disabled=busy || !selectedBook || selectedBook.archived;
    }
    async function load(ticket){
      const response=await request('/api/workbooks?includeArchived=1');
      if(serial===ticket) books=response.workbooks;
    }
    async function mutate(kind,item,change){
      if(busy)return;
      busy=true;const ticket=++serial;paint();status('Saving…');
      try{
        await request('/api/'+(kind==='tab'?'tabs':'workbooks')+'/'+item.id,{method:'PATCH',json:{revision:item.revision,...change}});
        await load(ticket);await onSaved();status('Settings saved.');
      }catch(error){
        status(error.message);
        if(error.status===409)try{await load(ticket);await onSaved();}catch{/* Retain the conflict notice until the next load. */}
      }finally{busy=false;paint();}
    }
    async function reload(selectedId=selected){
      if(!dialog.open)return;
      busy=true;const ticket=++serial;paint();status('Loading workbooks…');
      try{await load(ticket);selected=selectedId;status('');}
      catch(error){status(error.message);}
      finally{busy=false;paint();}
    }
    function open(){
      if(dialog.open)return;
      books=[];$('include-archived').checked=false;
      dialog.showModal();void reload(bookId());
    }
    $('newbook').addEventListener('click',()=>onOrganise('newbook'));
    $('newtab').addEventListener('click',()=>onOrganise('newtab',{bookId:selected}));
    $('workspace-done').addEventListener('click',()=>dialog.close());
    $('workspace-x').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    $('include-archived').addEventListener('change',paint);
    return {open,reload};
  }
  return {bind};
})();
