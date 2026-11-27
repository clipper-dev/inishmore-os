'use strict';
const fs=require('node:fs'), path=require('node:path');
const Zip=require('../web/data/changeover-lib/jszip.min.js');
const sax=require('./vendor/sax');
const maxBytes=12*1024*1024, dayMs=86400000;
const boats=['LB1','LB2','LB3','LB4','LB5','LB6','FRC','RC'];
const fail=(status,message)=>Object.assign(new Error(message),{status});
const fallbackName='IOI D 039 LSA Launching Dates.xlsx';
const nameOf=tag=>tag.split(':').at(-1);
const norm=s=>String(s??'').trim().toUpperCase().replace(/\s+/g,' ');
function boatId(s){
  const name=norm(s), match=/^(?:LB|LIFE\s*BOAT)\s*(?:NO\.?|#)?\s*([1-6])$/.exec(name);
  if(match)return 'LB'+match[1];
  if(/^(?:FRC|FAST RESCUE (CRAFT|BOAT))( PAPA)?$/.test(name))return 'FRC';
  if(/^(?:RC|RB|RESCUE (CRAFT|BOAT))( SIERRA)?$/.test(name))return 'RC';
  return '';
}
// Element offsets allow surgical edits without reserialising worksheet drawing or print markup.
function tree(xml){
  if(/<!DOCTYPE/i.test(xml))throw fail(422,'Unsupported XML document type in the workbook.');
  const parser=sax.parser(true),root={children:[]},stack=[root];
  parser.onopentag=tag=>{const el={name:nameOf(tag.name),tag:tag.name,a:tag.attributes,children:[],text:'',start:parser.startTagPosition-1,openEnd:parser.position};
    stack.at(-1).children.push(el);stack.push(el);};
  parser.ontext=parser.oncdata=value=>{stack.at(-1).text+=value;};
  parser.onclosetag=()=>{stack.pop().end=parser.position;};
  parser.write(xml).close();return root;
}
const child=(el,n)=>el?.children.find(c=>c.name===n);
function all(el,n){const out=[];function visit(e){if(e.name===n)out.push(e);for(const c of e.children)visit(c);}visit(el);return out;}
const stringRuns=node=>(node?.children??[]).map(c=>c.name==='t'?c.text:c.name==='r'?child(c,'t')?.text||'':'').join('');
function part(from,target){
  if(typeof target!=='string'||!target||target.includes('\\')||/^\w+:|^\/\//.test(target))throw fail(422,'Invalid workbook relationship.');
  const result=path.posix.normalize(target.startsWith('/')?target.slice(1):path.posix.join(path.posix.dirname(from),target));
  if(result.startsWith('../'))throw fail(422,'Invalid workbook part.');
  return result;
}
async function layout(bytes){
  try{
    const zip=await Zip.loadAsync(bytes);
    let total=0;const entries=Object.values(zip.files);
    if(entries.length>1600 || entries.some(f=>{total+=f._data?.uncompressedSize||0;return total>48*1024*1024;}))throw fail(422,'This register is too large to inspect.');
    const xml=async name=>{const f=zip.file(name);if(!f || f._data?.uncompressedSize>6*1024*1024)throw fail(422,'Missing or too large: '+name);return await f.async('string');};
    const contentTypes=await xml('[Content_Types].xml');
    if(!contentTypes.includes('spreadsheetml.sheet.main+xml') || /macroEnabled|vbaProject|digital-signature/i.test(contentTypes))throw fail(422,'Choose an unsigned .xlsx register.');
    const wbPath='xl/workbook.xml',wbXml=await xml(wbPath),wb=tree(wbXml), rels=all(tree(await xml('xl/_rels/workbook.xml.rels')),'Relationship');
    const sheet=all(wb,'sheet').find(s=>norm(s.a.name)==='DATES');
    const rel=rels.find(r=>r.a.Id===sheet?.a['r:id'] && r.a.Type.endsWith('/worksheet'));
    if(!rel || rel.a.TargetMode==='External')throw fail(422,'The workbook needs an internal Dates worksheet.');
    const sheetPath=part(wbPath,rel.a.Target), sheetXml=await xml(sheetPath), document=tree(sheetXml);
    const ss=rels.find(r=>r.a.Type.endsWith('/sharedStrings'));
    const shared=ss?all(tree(await xml(part(wbPath,ss.a.Target))),'si').map(stringRuns):[];
    const workbookPr=all(wb,'workbookPr')[0];
    const use1904=['true','1'].includes(workbookPr?.a.date1904);
    const data=all(document,'sheetData')[0];if(!data)throw fail(422,'Dates worksheet has no cells.');
    let launchCol,swingCol;const mapped={};
    for(const row of data.children.filter(r=>r.name==='row')){
      const cells=new Map();
      for(const c of row.children.filter(c=>c.name==='c')){
        const ref=/^([A-Z]+)(\d+)$/.exec(c.a.r||'');
        if(!ref)continue;
        const v=child(c,'v')?.text||'';
        const text=c.a.t==='s'?shared[Number(v)]||'':c.a.t==='inlineStr'?stringRuns(child(c,'is')):v;
        cells.set(ref[1],{cell:c,text});
      }
      if(!launchCol){
        const l=[...cells].find(([,c])=>norm(c.text)==='LAST TAKEN AWAY'), s=[...cells].find(([,c])=>norm(c.text)==='LAST LOWERED');
        if(l&&s){launchCol=l[0];swingCol=s[0];}continue;
      }
      const id=[...cells.values()].map(c=>boatId(c.text)).find(Boolean);if(!id)continue;
      if(mapped[id])throw fail(422,'Duplicate row for '+id+' in Dates.');
      mapped[id]={row,cells};
    }
    if(!launchCol||boats.some(b=>!mapped[b]))throw fail(422,'The Dates sheet must identify six lifeboats, FRC and RC, with LAST TAKEN AWAY and LAST LOWERED headings.');
    return {zip,wbXml,wb,wbPath,sheetXml,sheetPath,document,mapped,launchCol,swingCol,use1904};
  }catch(e){if(e.status)throw e;throw fail(422,'Could not read this .xlsx register. Check that it opens in Excel and is unencrypted.');}
}
function dateSerial(value,use1904){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1904-01-01')throw fail(422,'Enter a valid completion date.');
  const n=Date.parse(value+'T00:00:00Z');
  if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==value)throw fail(422,'Enter a valid completion date.');
  const now=new Date();const today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
  if(n>today)throw fail(422,'Record work only after its completion date.');
  return Math.round((n-(use1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30)))/dayMs);
}
const colNumber=s=>[...s].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0);
async function record(bytes,action){
  const book=await layout(bytes);
  if(all(book.document,'sheetProtection').length)throw fail(422,'The Dates sheet is protected. Make the change in Excel and replace the shared workbook.');
  const {boat,kind,date}=action;
  if(!boats.includes(boat)||!['launch','swing'].includes(kind)||(kind==='swing'&&!boat.startsWith('LB')))throw fail(422,'Choose a valid exercise for this boat.');
  const changes=[[boat,kind]];
  if(action.swing===true && kind==='launch'&&boat.startsWith('LB')) changes.push([boat,'swing']);
  if(action.companion===true && kind==='launch'&&['LB5','LB6'].includes(boat))changes.push([boat==='LB5'?'RC':'FRC','launch']);
  const serial=dateSerial(date,book.use1904), edits=[];
  for(const [id,field] of changes){
    const {row,cells}=book.mapped[id], col=field==='swing'?book.swingCol:book.launchCol, entry=cells.get(col), c=entry?.cell;
    if(c && (child(c,'f') || (c.a.t && c.a.t!=='n')))throw fail(422,'This actual-date cell uses text or a formula. Edit it in Excel, then upload the workbook.');
    if(c && Number(entry.text)>serial)throw fail(422,'A newer actual date is already recorded for '+id+'. Use Excel to make a historical correction.');
    if(c){
      const prefix=c.tag.includes(':')?c.tag.split(':')[0]+':':'';
      const value='<'+prefix+'v>'+serial+'</'+prefix+'v>';
      const oldValue=child(c,'v');
      if(oldValue){
        edits.push({at:oldValue.start,end:oldValue.end,text:value});
      }else{
        const open=book.sheetXml.slice(c.start,c.openEnd);
        if(open.endsWith('/>')){
          edits.push({at:c.start,end:c.end,text:open.slice(0,-2)+'>'+value+'</'+c.tag+'>'});
        }else{
          edits.push({at:c.openEnd,end:c.openEnd,text:value});
        }
      }
    }else{
      const after=[...cells].find(([s])=>colNumber(s)>colNumber(col))?.[1].cell;
      const last=[...cells.values()].at(-1)?.cell;const at=after?.start??last?.end;
      if(at==null || !/^\d+$/.test(row.a.r))throw fail(422,'This blank date needs an Excel cell first.');
      const sample=cells.get(col===book.swingCol?book.launchCol:book.swingCol)?.cell||Object.values(book.mapped).map(x=>x.cells.get(col)?.cell).find(Boolean);
      const style=sample?.a.s;if(style==null||!/^\d+$/.test(style))throw fail(422,'Format the blank date cell in Excel first.');
      const prefix=row.tag.includes(':')?row.tag.split(':')[0]+':':'';
      edits.push({at,end:at,column:colNumber(col),text:'<'+prefix+'c r="'+col+row.a.r+'" s="'+style+'"><'+prefix+'v>'+serial+'</'+prefix+'v></'+prefix+'c>'});
    }
  }
  let newSheet=book.sheetXml;for(const e of edits.sort((a,b)=>b.at-a.at || (b.column||0)-(a.column||0)))newSheet=newSheet.slice(0,e.at)+e.text+newSheet.slice(e.end);
  book.zip.file(book.sheetPath,newSheet,{createFolders:false});
  // Keep original formulas and request fresh cached deadlines when Excel next opens.
  const calc=all(book.wb,'calcPr')[0];
  const flags=' calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"';
  let wbXml=book.wbXml;
  if(calc){
    let open=wbXml.slice(calc.start,calc.openEnd).replace(/\s+(?:fullCalcOnLoad|forceFullCalc|calcMode)\s*=\s*(?:"[^"]*"|'[^']*')/g,'');
    open=open.replace(/(\/?>)$/,flags+'$1');
    wbXml=wbXml.slice(0,calc.start)+open+wbXml.slice(calc.openEnd);
  }else{
    const root=child(book.wb,'workbook'), prefix=root.tag.includes(':')?root.tag.split(':')[0]+':':'';
    const following=new Set(['oleSize','customWorkbookViews','pivotCaches','smartTagPr','smartTagTypes','webPublishing','fileRecoveryPr','webPublishObjects','extLst']);
    const at=root.children.find(c=>following.has(c.name))?.start ?? wbXml.lastIndexOf('</'+root.tag+'>');
    if(at<0)throw fail(422,'The workbook calculation settings cannot be updated.');
    wbXml=wbXml.slice(0,at)+'<'+prefix+'calcPr'+flags+'/>'+wbXml.slice(at);
  }
  book.zip.file(book.wbPath,wbXml,{createFolders:false});
  return book.zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
function lsaWorkbook(db,seedPath){
  db.exec('CREATE TABLE IF NOT EXISTS ios_lsa_register(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL, name TEXT NOT NULL, confirmed INTEGER NOT NULL, content BLOB NOT NULL)');
  if(!db.prepare('SELECT 1 FROM ios_lsa_register WHERE id=1').get())db.prepare('INSERT OR IGNORE INTO ios_lsa_register VALUES(1,1,?,0,?)').run(fallbackName,fs.readFileSync(seedPath));
  const meta=db.prepare('SELECT revision,name,confirmed FROM ios_lsa_register WHERE id=1'), file=db.prepare('SELECT content FROM ios_lsa_register WHERE id=1');
  const set=db.prepare('UPDATE ios_lsa_register SET content=?,name=?,revision=revision+1,confirmed=1 WHERE id=1 AND revision=?');
  const confirm=db.prepare('UPDATE ios_lsa_register SET confirmed=1,revision=revision+1 WHERE id=1 AND revision=?');
  return async(req,res,url,{sendJson,readJson})=>{
    const isDownload = url.pathname==='/api/lsa/workbook/download' || /^\/api\/lsa\/workbook\/download\/[^/]+\.xlsx$/i.test(url.pathname);
    if(url.pathname!=='/api/lsa/workbook' && !isDownload)return false;
    const state=meta.get();
    if(req.method==='GET'||req.method==='HEAD'){
      if(isDownload){
        const content=file.get().content, name=encodeURIComponent(state.name).replace(/'/g,'%27');
        res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':"attachment; filename=\"LSA-register.xlsx\"; filename*=UTF-8''"+name,'ETag':'"'+state.revision+'"','X-LSA-Revision':String(state.revision),'Content-Length':content.byteLength});
        res.end(req.method==='HEAD'?undefined:content);
      }else sendJson(res,200,{...state,confirmed:!!state.confirmed});
    }else if(['PUT','PATCH'].includes(req.method)&&!isDownload){
      const rev=Number(req.headers['if-match']?.replace(/^"|"$/g,''));
      const stale=()=>fail(409,'The shared register has changed. Refresh it and review the latest dates before saving.');
      if(!rev||rev!==state.revision)throw stale();
      if(req.method==='PUT'){
        const name=url.searchParams.get('name')||'';
        if(!/\.xlsx$/i.test(name)||name.length>180||/[\\/\x00-\x1f\x7f]/.test(name))throw fail(400,'Select a valid .xlsx filename.');
        if(+req.headers['content-length']>maxBytes){req.resume();throw fail(413,'The workbook exceeds 12 MiB.');}
        let total=0;const chunks=[];for await(const c of req){total+=c.length;if(total<=maxBytes)chunks.push(c);}
        if(total>maxBytes)throw fail(413,'The workbook exceeds 12 MiB.');
        const b=Buffer.concat(chunks);await layout(b);if(!set.run(b,name,rev).changes)throw stale();
      }else {
        const body=await readJson(req);if(!body || typeof body!=='object')throw fail(400,'Choose a register action.');
        if(body.action==='confirm'){if(!confirm.run(rev).changes)throw stale();}
        else if(body.action==='record'){if(!state.confirmed)throw fail(409,'Confirm the working register or upload the current workbook before recording an exercise.');
          const bytes=await record(file.get().content,body);if(!set.run(bytes,state.name,rev).changes)throw stale();}
        else throw fail(400,'Unknown register action.');
      }
      const updated=meta.get();sendJson(res,200,{...updated,confirmed:!!updated.confirmed});
    }else throw fail(405,'Method not allowed.');
    return true;
  };
}
module.exports={lsaWorkbook,layout,record};
