/* A report uses a snapshot of the selected workbook, filters and matching entries. */
window.ChiefLogPrint = (() => {
  'use strict';
  const titleFor = format => format === 'list' ? 'Chief Officer’s job list' : 'Chief Officer’s daily log';
  const scriptBase = typeof document === 'undefined' ? null : document.currentScript?.src;
  const labels = {
    todo: 'To-do', job: 'Planned job', low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent',
    planned: 'Planned', 'in-progress': 'In progress', blocked: 'Blocked', done: 'Done'
  };
  const label = value => labels[value] || value || '—';
  const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').normalize('NFC');
  const dt = new Intl.DateTimeFormat('en-GB', {weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
  const dateLabel = value => /^\d{4}-\d\d-\d\d$/.test(value) ? dt.format(new Date(value + 'T12:00:00Z')) : (value || 'Undated');
  const countLabel = n => n + (n === 1 ? ' entry' : ' entries');
  function snapshot(input) {
    if (!input || !Array.isArray(input.entries)) throw new Error('Open a workbook to print the current log.');
    const hidden = Array.isArray(input.hidden) ? input.hidden : [];
    const visibleText = (key, value) => hidden.includes(key) ? '' : clean(value);
    return {
      format: input.format === 'list' ? 'list' : 'report',
      hidden, workbook:clean(input.workbook), tab:clean(input.tab), scope:clean(input.scope),
      entries:input.entries.map(e => {
        const pin = e.planPin;
        const fallbackPin = pin && Number.isFinite(pin.x) && Number.isFinite(pin.y)
          ? [e.sectionName || pin.sectionId, Math.round(pin.x*100)+'% across, '+Math.round(pin.y*100)+'% down'].filter(Boolean).join(' · ') : '';
        return {
          date:clean(e.date),type:clean(e.type),title:clean(e.title),notes:visibleText('notes',e.notes),
          extraDescription:visibleText('description',e.extraDescription),
          equipmentName:visibleText('equipment',e.equipmentName),locationName:visibleText('location',e.locationName),
          pinLabel:visibleText('location',e.pinLabel || fallbackPin),
          checklist:(hidden.includes('checklist') ? [] : (e.checklist || [])).map(item => ({text:clean(item.text),done:item.done === true})),
          priority:clean(e.priority),progress:clean(e.progress),tabName:clean(e.tabName),
          attachments:(hidden.includes('files') ? [] : (e.attachments || [])).map(a => ({
            id:a.id, name:clean(a.name), size:Number(a.size), isImage:a.isImage === true,
            previewUrl:a.isImage && Number.isSafeInteger(a.id) && a.previewUrl === '/api/attachments/' + a.id + '/preview' ? a.previewUrl : null
          }))
        };
      })
    };
  }
  function referenceLine(entry) {
    return [entry.equipmentName, entry.locationName, entry.pinLabel].filter(Boolean).join('  ·  ');
  }
  function checklistCount(entry) {
    return entry.checklist.filter(step => step.done).length + ' of ' + entry.checklist.length + ' steps done';
  }
  function sections(report) {
    const groups = new Map();
    report.entries.forEach(entry => {
      if (!groups.has(entry.date)) groups.set(entry.date, []);
      groups.get(entry.date).push(entry);
    });
    return groups;
  }
  function entryMeta(e, report) {
    return [
      !report.hidden.includes('type') && label(e.type),
      !report.hidden.includes('priority') && label(e.priority) + ' priority',
      !report.hidden.includes('progress') && label(e.progress),
      !report.hidden.includes('tab') && e.tabName && e.tabName !== report.tab && e.tabName
    ].filter(Boolean).join('  ·  ');
  }
  function fileLabel(file) {
    let size = '';
    if (Number.isFinite(file.size) && file.size >= 0) {
      size = file.size < 1024 ? file.size + ' B' : file.size < 1048576
        ? Math.ceil(file.size / 1024) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB';
    }
    return [file.name, size].filter(Boolean).join('  ·  ');
  }
  const scripts = new Map();
  function loadScript(path, ready) {
    if (ready()) return Promise.resolve();
    if (scripts.has(path)) return scripts.get(path);
    const pending = new Promise((resolve,reject) => {
      const s = document.createElement('script'); s.src = new URL(path, scriptBase).href;
      s.onload = () => ready() ? resolve() : reject(new Error('The PDF writer could not start. Use Print to save the report.'));
      s.onerror = () => reject(new Error('The PDF assets could not load. Use Print or restore the data folder.'));
      document.head.append(s);
    });
    scripts.set(path,pending); pending.catch(() => scripts.delete(path));
    return pending;
  }
  async function assets() {
    await Promise.all([loadScript('../changeover-lib/pdf-lib.min.js',()=>window.PDFLib),
      loadScript('../changeover-lib/crew-font.js',()=>window.CrewFontData),
      loadScript('../changeover-pdf.js',()=>window.CrewPDF?.text)]);
  }
  async function createPDF(input, photos = new Map(), includePhotos = true) {
    const report = snapshot(input);
    const documentTitle = titleFor(report.format);
    await assets();
    const {PDFDocument, rgb} = window.PDFLib;
    const {makeFace, wrap} = window.CrewPDF.text;
    const doc = await PDFDocument.create();
    doc.setTitle(documentTitle); doc.setCreator('Inishmore OS'); doc.setSubject([report.workbook, report.tab, report.scope].filter(Boolean).join(' / '));
    const regular = makeFace(doc, window.CrewFontData.Regular, 'LogRegular');
    const bold = makeFace(doc, window.CrewFontData.Bold, 'LogBold');
    const W = 595.28, H = 841.89, M = 42, inner = W - 2*M, limit = H - 51;
    const ink = [.09,.18,.21], green = [.07,.34,.30], grey = [.26,.34,.37], line = rgb(.77,.82,.82);
    let page, y = 0, activeDate = '', activeItem = false;
    function rule(at) { page.drawLine({start:{x:M,y:H-at},end:{x:W-M,y:H-at},color:line,thickness:.65}); }
    function newPage() {
      page = doc.addPage([W,H]); regular.attach(page); bold.attach(page);
      bold.draw(page, 'ISLE OF INISHMORE', M, 32, 8.4, green);
      const folio = 'DECK DEPARTMENT';
      regular.draw(page, folio, W-M-regular.measure(folio,8), 32, 8, grey);
      rule(41); y = 58;
      if (activeDate) {
        regular.draw(page, dateLabel(activeDate) + (activeItem ? '  ·  Entry continued' : ''), M, y+4, 9.2, grey);
        y += 16;
      }
    }
    function room(height) { if (y + height > limit) newPage(); }
    function para(text, face, size, leading, color, inset = 0, strike = false) {
      for (const ln of wrap(text,face,size,inner-inset)) {
        room(leading); face.draw(page,ln,M+inset,y+size,size,color);
        if (strike && ln) {
          const lineY = H-y-size*.65;
          page.drawLine({start:{x:M+inset,y:lineY},end:{x:M+inset+face.measure(ln,size),y:lineY},thickness:.5,color:rgb(...color)});
        }
        y+=leading;
      }
    }
    newPage();
    para(documentTitle,bold,24,32,ink);
    para([report.workbook, report.tab].filter(Boolean).join('  /  '),bold,12,18,ink);
    if (report.scope) para(report.scope,regular,9.2,13,grey);
    para(countLabel(report.entries.length),regular,9,13,grey); y+=8;
    if (!report.entries.length) para('No entries match this view.',regular,11,15,ink);
    for (const [date,entries] of sections(report)) {
      activeDate = ''; activeItem = false; room(87); activeDate = date;
      page.drawRectangle({x:M,y:H-y-22,width:inner,height:22,color:rgb(.91,.95,.94)});
      page.drawRectangle({x:M,y:H-y-22,width:2.4,height:22,color:rgb(.15,.49,.43)});
      bold.draw(page,dateLabel(date),M+8,y+14.5,10.5,green); y+=28;
      for (const e of entries) {
        activeItem=false;
        const meta=entryMeta(e,report);
        if (report.format==='list') {
          const titleSize=11, indent=report.hidden.includes('progress') ? 0 : 16;
          const details=[meta, referenceLine(e), e.checklist.length ? checklistCount(e) : ''].filter(Boolean).join('  ·  ');
          room(Math.min(74,wrap(e.title,bold,titleSize,inner-indent).length*14+(details?13:0)+9));
          if (indent) {
            const left=M+1, bottom=H-y-10;
            page.drawRectangle({x:left,y:bottom,width:8,height:8,borderWidth:.75,borderColor:rgb(...green)});
            if(e.progress==='done') {
              page.drawLine({start:{x:left+1.4,y:bottom+4},end:{x:left+3.4,y:bottom+2},thickness:.85,color:rgb(...green)});
              page.drawLine({start:{x:left+3.4,y:bottom+2},end:{x:left+6.9,y:bottom+6.5},thickness:.85,color:rgb(...green)});
            }
          }
          activeItem=true;
          para(e.title,bold,titleSize,14,ink,indent);
          if(details) para(details,regular,8.5,11.5,grey,indent);
          activeItem=false; y+=3; if(y<=limit)rule(y); y+=5;
          continue;
        }
        const titleSpace = wrap(e.title,bold,13,inner).length*16;
        const metaSpace = meta ? wrap(meta,regular,9,inner).length*12 : 0;
        room(Math.min(90,titleSpace+metaSpace+(e.notes ? 18 : 7)));
        para(e.title,bold,13,16,ink);
        if(meta) para(meta,regular,9,12,grey);
        activeItem=true;
        for (const [key,value] of [['Equipment',e.equipmentName],['Location',e.locationName],['Plan pin',e.pinLabel]]) {
          if(value) para(key+' · '+value,regular,9.5,13,grey);
        }
        if (e.extraDescription) {
          room(30); y+=3;para('Description',bold,9,13,green);para(e.extraDescription,regular,10.2,14.2,ink);
        }
        if (e.notes) {
          y+=3;
          if(e.extraDescription){room(26);para('Notes',bold,9,13,green);}
          para(e.notes,regular,10.2,14.2,ink);
        }
        if (e.checklist.length) {
          room(32); y+=4; para('Checklist · '+checklistCount(e),bold,9,13,green);
          for (const step of e.checklist) {
            para((step.done?'[x] ':'[ ] ')+step.text,regular,9.8,14,step.done ? grey : ink,6,step.done);
          }
        }
        if (e.attachments.length) {
          room(34); y+=4; para('Attachments',bold,9,13,green);
          for (const a of e.attachments) {
            const photo = includePhotos && a.previewUrl ? photos.get(a.id) : null;
            let picture, w, h;
            if (photo) {
              picture = await doc.embedJpg(photo.src);
              const scale=Math.min(1,(inner-8)/picture.width,172/picture.height);
              w=picture.width*scale; h=picture.height*scale;
              room(h+Math.min(3,wrap(fileLabel(a),regular,9,inner-8).length)*12+8);
            }
            para(fileLabel(a),regular,9,12,grey,8);
            if (picture) {
              y+=3; room(h); page.drawImage(picture,{x:M+8,y:H-y-h,width:w,height:h}); y+=h+4;
            } else if (includePhotos && a.isImage) para('Photo preview unavailable',regular,8.2,12,grey,8);
          }
        }
        activeItem=false; y+=5;
        if (y<=limit) rule(y);
        y+=8;
      }
    }
    const pages=doc.getPages();
    pages.forEach((p,i) => {
      page=p; rule(H-35); regular.draw(p,documentTitle,M,H-20,8,grey);
      const num='Page '+(i+1)+' of '+pages.length;
      regular.draw(p,num,W-M-regular.measure(num,8),H-20,8,grey);
    });
    regular.finish(); bold.finish(); return doc.save();
  }

  function node(tag, cls, value) {
    const el=document.createElement(tag);
    if (cls) el.className=cls;
    if (value !== undefined) el.textContent=value;
    return el;
  }
  function reportPage(report, includePhotos, readyPhotos) {
    const compact=report.format==='list';
    const paper=node('section','chief-report-page'+(compact?' report-job-list':''));
    paper.append(node('div','report-vessel','ISLE OF INISHMORE'), node('h1','',titleFor(report.format)),
      node('p','report-place',[report.workbook,report.tab].filter(Boolean).join('  /  ')));
    if (report.scope) paper.append(node('p','report-scope',report.scope));
    paper.append(node('p','report-count',countLabel(report.entries.length)));
    if (!report.entries.length) paper.append(node('p','','No entries match this view.'));
    for (const [date,entries] of sections(report)) {
      paper.append(node('h2','',dateLabel(date)));
      for (const e of entries) {
        const article=node('article');
        const heading=node('h3','',e.title);
        const meta=entryMeta(e,report);
        if(compact) {
          if(!report.hidden.includes('progress')) {
            const mark=node('span','job-mark'+(e.progress==='done'?' checked':''),e.progress==='done'?'✓':'');
            mark.setAttribute('aria-hidden','true'); article.append(mark);
          }
          const row=node('div');row.append(heading);
          const info=[meta,referenceLine(e),e.checklist.length?checklistCount(e):''].filter(Boolean).join('  ·  ');
          if(info) row.append(node('p','report-meta',info));
          article.append(row);paper.append(article);continue;
        }
        article.append(heading);
        if(meta) article.append(node('p','report-meta',meta));
        for(const [key,value] of [['Equipment',e.equipmentName],['Location',e.locationName],['Plan pin',e.pinLabel]]) {
          if(value)article.append(node('p','report-reference',key+' · '+value));
        }
        if(e.extraDescription)article.append(node('p','report-files','Description'),node('p','report-notes',e.extraDescription));
        if(e.notes) {
          if(e.extraDescription)article.append(node('p','report-files','Notes'));
          article.append(node('p','report-notes',e.notes));
        }
        if(e.checklist.length) {
          article.append(node('p','report-files','Checklist · '+checklistCount(e)));
          const steps=node('ul','report-steps');
          for(const step of e.checklist) {
            const item=node('li'), state=node('span','step-state',step.done?'[x]':'[ ]');
            state.setAttribute('aria-label',step.done?'Done':'Open');
            item.append(state,node(step.done?'s':'span','',step.text));steps.append(item);
          }
          article.append(steps);
        }
        if(e.attachments.length) {
          article.append(node('p','report-files','Attachments'));
          const list=node('ul'); article.append(list);
          for(const file of e.attachments) list.append(node('li','',fileLabel(file)));
          if(includePhotos) for(const a of e.attachments.filter(f=>f.isImage)) {
            const figure=node('figure'); const caption=node('figcaption','',a.name);
            const src=readyPhotos ? readyPhotos.get(a.id)?.src : a.previewUrl;
            if(src) {
              const img=node('img'); img.alt=a.name; img.loading=readyPhotos?'eager':'lazy';
              img.onerror=()=>{img.remove();caption.textContent=a.name+' · Photo preview unavailable';};
              img.src=src; figure.append(img);
            } else caption.textContent=a.name+' · Photo preview unavailable';
            figure.append(caption); article.append(figure);
          }
        }
        paper.append(article);
      }
    }
    return paper;
  }
  async function readPhoto(a, signal) {
    const response=await fetch(a.previewUrl,{credentials:'same-origin',signal});
    if(!response.ok) throw new Error('Photo unavailable');
    const url=URL.createObjectURL(await response.blob());
    const image=new Image();
    try {
      image.src=url; await image.decode();
      const ratio=Math.min(1,1000/Math.max(image.naturalWidth,image.naturalHeight));
      const c=node('canvas'); c.width=Math.max(1,Math.round(image.naturalWidth*ratio)); c.height=Math.max(1,Math.round(image.naturalHeight*ratio));
      const context=c.getContext('2d'); context.fillStyle='#fff'; context.fillRect(0,0,c.width,c.height);
      context.drawImage(image,0,0,c.width,c.height);
      return {src:c.toDataURL('image/jpeg',.84),width:c.width,height:c.height};
    } finally { image.removeAttribute('src'); URL.revokeObjectURL(url); }
  }
  async function preparePhotos(report, progress, operation) {
    const files=new Map();
    for (const entry of report.entries) for (const a of entry.attachments) if(a.previewUrl) files.set(a.id,a);
    const photos=new Map();
    let index=0;
    for (const a of files.values()) {
      if (operation.aborted) throw new Error('Export cancelled.');
      progress('Preparing photo '+(++index)+' of '+files.size+'…');
      const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),20000);
      const cancel=()=>abort.abort(); operation.addEventListener('abort',cancel,{once:true});
      try { photos.set(a.id,await readPhoto(a,abort.signal)); }
      catch { /* The report retains the filename and marks any unavailable preview. */ }
      finally { clearTimeout(timeout); operation.removeEventListener('abort',cancel); }
    }
    return photos;
  }

  let dialog, nativePaper, body, status, formatSelect, photoSwitch, photoLabel, printBtn, pdfBtn, closeBtn;
  let supplied, current, printingPrepared=false, busy=false, operation;
  function bind(fn) { supplied=fn; }
  function buildShell() {
    if (dialog) return;
    dialog=node('dialog'); dialog.id='chief-report-dialog'; dialog.setAttribute('aria-labelledby','chief-report-title');
    const bar=node('div','report-toolbar'), title=node('h2','','Print preview'); title.id='chief-report-title';
    const formatLabel=node('label','','Format');
    formatSelect=node('select');
    for(const [value,text] of [['report','Detailed report'],['list','Job list']]) {
      const option=node('option','',text);option.value=value;formatSelect.append(option);
    }
    formatLabel.append(formatSelect);
    photoLabel=node('label'); photoSwitch=node('input'); photoSwitch.type='checkbox'; photoLabel.append(photoSwitch,document.createTextNode('Include photos'));
    pdfBtn=node('button','report-download','Download PDF'); printBtn=node('button','','Print'); closeBtn=node('button','','Close');
    for (const b of [pdfBtn,printBtn,closeBtn]) b.type='button';
    bar.append(title,formatLabel,photoLabel,pdfBtn,printBtn,closeBtn); status=node('p','report-announce'); status.setAttribute('role','status');
    body=node('div','report-body'); dialog.append(bar,status,body); document.body.append(dialog);
    nativePaper=node('div'); nativePaper.id='chief-native-report'; document.body.append(nativePaper);
    closeBtn.onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{ operation?.abort(); current=null;body.replaceChildren(); });
    formatSelect.onchange=()=>{
      if (!current) return;
      current.format=formatSelect.value;
      render();
    };
    photoSwitch.onchange=()=>{ status.textContent=''; render(); };
    printBtn.onclick=()=>deliver('print'); pdfBtn.onclick=()=>deliver('pdf');
  }
  function render() {
    photoLabel.hidden=current.format==='list' || !current.entries.some(e=>e.attachments.some(a=>a.isImage));
    body.replaceChildren(reportPage(current,photoSwitch.checked));
  }
  function open(input) {
    if(busy) return;
    const report=snapshot(input);
    buildShell(); current=report;
    status.textContent=report.hidden.length ? 'This report uses the fields shown in the log.' : '';
    photoSwitch.checked=true; formatSelect.value=report.format;
    render(); if(!dialog.open) dialog.showModal();
  }
  async function deliver(mode) {
    if(busy || !current) return;
    busy=true; operation=new AbortController(); const report=current, include=report.format!=='list' && photoSwitch.checked;
    for(const control of [pdfBtn,printBtn,photoSwitch,formatSelect]) control.disabled=true;
    const progress=message=>{status.textContent=message;};
    progress('Preparing report…');
    try {
      const photos=include ? await preparePhotos(report,progress,operation.signal) : new Map();
      if(operation.signal.aborted) return;
      if(mode==='pdf') {
        const bytes=await createPDF(report,photos,include);
        if(operation.signal.aborted) return;
        const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
        const a=node('a'); a.href=url;
        const dates=report.entries.map(e=>e.date).filter(Boolean).sort();
        const suffix=!dates.length?'':dates[0]===dates[dates.length-1]?'-'+dates[0]:'-'+dates[0]+'-to-'+dates[dates.length-1];
        a.download=(report.format==='list'?'Inishmore-Job-List':'Inishmore-Chief-Officer-Log')+suffix+'.pdf'; document.body.append(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000); progress('PDF prepared for download.');
      } else {
        nativePaper.replaceChildren(reportPage(report,include,photos));
        await Promise.all([...nativePaper.querySelectorAll('img')].map(i=>i.decode().catch(()=>{})));
        if(operation.signal.aborted) {nativePaper.replaceChildren();return;}
        printingPrepared=true; window.print(); progress('');
      }
    } catch(error) {progress(error?.message || 'The report could not be prepared.');}
    finally {
      busy=false; operation=null;
      for(const control of [pdfBtn,printBtn,photoSwitch,formatSelect]) control.disabled=false;
    }
  }
  window.addEventListener?.('beforeprint',()=>{
    if(printingPrepared) return;
    const input=current || supplied?.();
    if(!input) return;
    buildShell(); nativePaper.replaceChildren(reportPage(snapshot(input),current ? photoSwitch.checked : true));
    for(const img of nativePaper.querySelectorAll('img')) img.loading='eager';
  });
  window.addEventListener?.('afterprint',()=>{printingPrepared=false; nativePaper?.replaceChildren();});
  return {bind,open,createPDF};
})();
