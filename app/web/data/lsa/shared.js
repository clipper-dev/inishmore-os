'use strict';

window.LSAShared = (() => {
  const route = '/api/lsa/workbook';
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const supplied = 'lsa/IOI-D-039-LSA-Launching-Dates.xlsx';
  const el = id => document.getElementById(id);
  function localDate() {
    const now = new Date();
    return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  }
  async function request(url, options={}) {
    const response = await fetch(url,{cache:'no-store',...options});
    if (!response.ok) {
      const detail = await response.json().catch(()=>({}));
      throw Object.assign(new Error(detail.error || 'Could not read the shared workbook. Check the connection and refresh.'),{status:response.status});
    }
    return response;
  }
  function start(callbacks) {
    if (!['http:','https:'].includes(location.protocol)) {
      el('shared-title').textContent = 'Supplied Excel workbook';
      return LSAConnection.start(callbacks);
    }
    const preference = 'inishmore-lsa:workbook-source:'+location.pathname;
    let preferShared;
    try { preferShared = localStorage.getItem(preference) === 'shared'; } catch {}
    // A pre-existing local link has first choice unless this browser explicitly selected the server.
    let mode = preferShared ? 'shared' : 'initial';
    let generation = 0, requestNumber = 0, shown = null, meta = null, records = null;
    let busy = false, uploadRevision = null, recordRevision = null, readError = '';
    const dialog = el('shared-record-dialog');
    el('shared-manage').hidden = false;
    function remember(next) {
      mode = next;
      generation++;
      requestNumber++;
      shown = null;
      records = null;
      try { localStorage.setItem(preference,next); } catch {}
    }
    function sharedState(status,message) {
      callbacks.onState({status,message,name:meta?.name || 'Shared Excel register',shared:true,
        confirmed:!!meta?.confirmed,linked:false,persistent:false});
    }
    function paint() {
      const active = mode === 'shared';
      const current = meta && active && meta.revision === shown;
      const workbookUrl = meta ? new URL(route+'/download/'+encodeURIComponent(meta.name),location.origin).href : null;
      const download = el('shared-download');
      download.href = workbookUrl || supplied;
      download.textContent = workbookUrl ? 'Download .xlsx' : 'Download supplied .xlsx';
      el('shared-excel').hidden = !workbookUrl;
      if (workbookUrl) el('shared-excel').href = 'ms-excel:ofv|u|'+workbookUrl;
      el('shared-excel').title = 'View the server workbook in desktop Excel';
      const info = meta ? meta.name+' · Revision '+meta.revision+'. ' : '';
      el('shared-info').textContent = !meta ? (readError ? 'Shared workbook unavailable. Refresh to reconnect or choose a local workbook.' : 'Checking the shared workbook…') :
        !meta.confirmed ? info+'Check that the supplied copy is current, then confirm it or upload the working register.' :
        info+(active?'The planner reads this register.':'The planner is using another source.')+' Upload Excel edits to share them with the ship.';
      el('shared-use').hidden = active || !meta;
      el('shared-use').disabled = busy;
      el('shared-confirm').hidden = !meta || meta.confirmed;
      el('shared-confirm').disabled = busy;
      el('shared-upload').disabled = !meta || busy;
      el('shared-record').hidden = !current || !meta.confirmed;
      el('shared-record').disabled = busy;
      el('shared-refresh').disabled = busy;
      const stale = dialog.open && recordRevision !== shown;
      if (stale && !busy) {
        el('shared-record-notice').textContent = 'The register changed or is unavailable. Close this form, review the latest dates, then reopen it.';
      }
      el('shared-save').disabled = busy || stale || !current;
    }
    function latestMessage() {
      return meta.confirmed ? 'Shared with all workstations. Refreshes on opening and when you return to this page.' :
        'Confirm the supplied workbook or upload the working copy in Equipment register to draft an email and record exercises.';
    }
    function readSucceeded() {
      if (readError && el('shared-notice').textContent === readError) el('shared-notice').textContent = '';
      readError = '';
    }
    async function refresh(force=false) {
      const ticket = ++requestNumber;
      try {
        for (let attempt=0;attempt<3;attempt++) {
          const latest = await (await request(route)).json();
          if (ticket !== requestNumber) return false;
          if (!Number.isSafeInteger(latest.revision) || !latest.name) throw Error('The server did not return a shared workbook.');
          if (mode !== 'shared' || (!force && shown === latest.revision)) {
            meta = latest; readSucceeded(); paint(); return true;
          }
          if (shown !== latest.revision) {
            shown = null; records = null;
            sharedState('loading','Reading the latest workbook…'); paint();
          }
          const download = await request(route+'/download');
          if (Number(download.headers.get('X-LSA-Revision')) !== latest.revision) continue;
          const file = new File([await download.arrayBuffer()],latest.name,{type:mime});
          const snapshot = await callbacks.read(file);
          if (ticket !== requestNumber) return false;
          meta = latest; shown = latest.revision; records = snapshot.records; readSucceeded();
          callbacks.onLoad(snapshot,file,{shared:true,confirmed:meta.confirmed});
          sharedState('ready',latestMessage()); paint(); return true;
        }
        throw Error('The workbook changed while loading. Refresh to read the latest revision.');
      } catch (error) {
        if (ticket !== requestNumber) return false;
        meta = null; shown = null; records = null;
        if (mode === 'shared') sharedState('error',error.message);
        readError = error.message; paint(); el('shared-notice').textContent = readError; return false;
      }
    }
    function selectShared() {
      remember('shared');
      sharedState('loading','Reading the shared workbook…'); paint();
      return refresh();
    }
    function selectLocal() {
      remember('local');
      if (dialog.open) dialog.close();
      el('shared-notice').textContent = '';
      paint();
    }
    const local = LSAConnection.start({
      ...callbacks,
      onSelect:selectLocal, useSaved:!preferShared, canVerify:()=>mode !== 'shared',
      onLoad(data,file,options) {
        if (mode !== 'shared') callbacks.onLoad(data,file,options);
      },
      onState(state) {
        if (state.status === 'empty') {
          if (mode === 'initial') mode='shared';
          if (mode === 'shared') {
            sharedState('loading','Reading the shared workbook…'); void refresh(); return;
          }
        }
        if (mode === 'shared') return;
        if (state.status !== 'loading' && mode === 'initial') mode='local';
        callbacks.onState(state);
        if (state.status !== 'loading') void refresh();
      }
    });
    function onFocus() {
      if (document.visibilityState !== 'hidden' && !busy) void refresh();
    }
    window.addEventListener('focus',onFocus);
    document.addEventListener('visibilitychange',onFocus);
    el('shared-use').addEventListener('click',()=>{ el('shared-notice').textContent=''; void selectShared(); });
    el('shared-refresh').addEventListener('click',async()=>{
      el('shared-notice').textContent='';
      if (await refresh(true)) el('shared-notice').textContent='Shared register refreshed.';
    });

    async function save(method, url, revision, body, success) {
      if (busy) return;
      const sameSource = generation;
      busy = true; paint();
      el('shared-notice').textContent = '';
      el('shared-record-notice').textContent = '';
      try {
        await request(url,{method,headers:{'If-Match':'"'+revision+'"','Content-Type':method==='PUT'?mime:'application/json'},
          body:method==='PUT'?body:JSON.stringify(body)});
        if (dialog.open) dialog.close();
        const loaded = sameSource === generation && mode !== 'shared' ? await selectShared() : await refresh(true);
        el('shared-notice').textContent = loaded ? success : success+' Refresh the shared register to view it.';
      } catch (err) {
        if (err.status===409 || !err.status) await refresh();
        el('shared-notice').textContent = err.message;
        if (dialog.open) el('shared-record-notice').textContent = err.message;
      } finally { busy = false; paint(); }
    }
    el('shared-confirm').addEventListener('click',()=>{
      if (!meta || meta.confirmed) return;
      const revision=meta.revision;
      if (window.confirm('Use '+meta.name+' as the ship’s current shared working register? This enables email drafts and completion recording.')) {
        void save('PATCH',route,revision,{action:'confirm'},'Workbook confirmed as the shared working register.');
      }
    });
    el('shared-upload').addEventListener('click',()=>{
      if (!meta) return;
      uploadRevision = meta.revision;
      el('shared-upload-input').click();
    });
    el('shared-upload-input').addEventListener('change',event=>{
      const file=event.target.files[0], revision=uploadRevision;
      event.target.value=''; uploadRevision=null;
      if (!file || !revision) return;
      if (!/\.xlsx$/i.test(file.name) || file.size>12*1024*1024) {
        el('shared-notice').textContent='Choose an .xlsx workbook of up to 12 MiB.'; return;
      }
      if (window.confirm('Replace the shared workbook with '+file.name+' for every workstation? Download the existing workbook first if you need a separate copy.')) {
        void save('PUT',route+'?name='+encodeURIComponent(file.name),revision,file,'Uploaded the working register.');
      }
    });

    const boat=el('shared-boat'),kind=el('shared-kind'),date=el('shared-date');
    const swing=el('shared-swing'),companion=el('shared-companion');
    function exerciseOptions() {
      const lifeboat=boat.value.startsWith('LB');
      kind.options[1].disabled = !lifeboat;
      if (!lifeboat) kind.value='launch';
      const launch=kind.value==='launch';
      const partner=boat.value==='LB5'?'RC Sierra':boat.value==='LB6'?'FRC Papa':'';
      swing.checked=false; companion.checked=false;
      swing.parentElement.hidden = !(lifeboat && launch);
      companion.parentElement.hidden = !(partner && launch);
      el('shared-companion-label').textContent='Also record the '+partner+' launch';
      const actual = records?.[boat.value]?.[kind.value];
      el('shared-last').textContent = actual ? 'Last recorded '+(launch?'launch':'swing')+' on '+actual+'.' : 'No previous date is recorded for this exercise.';
    }
    el('shared-record').addEventListener('click',()=>{
      if (busy || mode!=='shared' || !meta?.confirmed || shown!==meta.revision) return;
      recordRevision=shown;
      date.max=localDate(); date.value=date.max;
      boat.value='LB1'; kind.value='launch'; exerciseOptions();
      el('shared-record-notice').textContent='';
      dialog.showModal(); paint(); boat.focus();
    });
    boat.addEventListener('change',exerciseOptions); kind.addEventListener('change',exerciseOptions);
    for (const id of ['shared-cancel','shared-cancel-x']) el(id).addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{recordRevision=null;});
    el('shared-record-form').addEventListener('submit',event=>{
      event.preventDefault();
      if (busy || recordRevision===null || recordRevision!==shown || !meta?.confirmed || mode!=='shared') return;
      if (!date.reportValidity()) return;
      void save('PATCH',route,recordRevision,{action:'record',boat:boat.value,kind:kind.value,date:date.value,
        swing:swing.checked && !swing.parentElement.hidden,companion:companion.checked && !companion.parentElement.hidden},
        'Completion recorded. The schedule now uses the updated actual dates.');
    });
    paint();
    return {...local,verify:()=>mode==='shared'?refresh():local.verify(),dispose:()=>{
      requestNumber++; local.dispose();
      window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);
    }};
  }
  return {start};
})();
