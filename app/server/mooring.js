'use strict';

const { randomUUID } = require('node:crypto');
const STATIONS = [
  ['1','1 Forecastle PS Windlass AFT'], ['2','2 Forecastle PS Windlass FWD'],
  ['3','3 Forecastle PS FWD'], ['4','4 Forecastle SB FWD'],
  ['5','5 Forecastle SB Windlass FWD'], ['6','6 Forecastle SB Windlass AFT'],
  ['7','7 Aft Station PS Outboard'], ['8','8 Aft Station PS Inboard'],
  ['9','9 Aft Station SB Inboard'], ['10','10 Aft Station SB Outboard'],
  ['extra-fwd-1','Extra FWD 1'], ['extra-fwd-2','Extra FWD 2'],
  ['extra-aft-1','Extra AFT 1'], ['extra-aft-2','Extra AFT 2']
].map(([id,name]) => ({id,name}));
const stationIds = new Set(STATIONS.map(s => s.id));
const fail = (status,message) => Object.assign(new Error(message),{status});
function object(value) {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw fail(400,'Check the form and try again.');
  return value;
}
function text(value,maximum,required=false) {
  if (typeof value!=='string' || value.length>maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) || (required && !value.trim()))
    throw fail(400,'A text field is missing or too long.');
  return value.trim();
}
function choice(value,options) {
  if (!options.includes(value)) throw fail(400,'Check the selected option.');
  return value;
}
function date(value,required=false) {
  if (value==='' && !required) return '';
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\d$/.test(value)) throw fail(400,'Enter a valid date.');
  const time=Date.parse(value+'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10)!==value) throw fail(400,'Enter a valid date.');
  return value;
}
function quantity(value,integer=false) {
  if (value===null) return null;
  if (!Number.isFinite(value) || value<0 || (integer && !Number.isSafeInteger(value))) throw fail(400,'Enter a valid quantity, or leave it blank.');
  return value;
}
function revision(value) {
  if (!Number.isSafeInteger(value) || value<0) throw fail(400,'Missing record revision.');
  return value;
}
function ropeId(value) {
  if (typeof value!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value)) throw fail(400,'Invalid rope identifier.');
  return value;
}
function ropeRecord(input) {
  const r=object(input);
  const item={name:text(r.name,180,true), tag:text(r.tag,120), status:choice(r.status,['in-service','spare','withdrawn']),
    stationId:text(r.stationId,30), location:text(r.location,200), brand:text(r.brand,150), material:text(r.material,180),
    diameter:quantity(r.diameter), length:quantity(r.length), inService:date(r.inService),
    endForEnd:date(r.endForEnd), notes:text(r.notes,6000),colour:text(r.colour??'',150),swatch:text(r.swatch??'',7),
    code:text(r.code??'',180),unitPrice:quantity(r.unitPrice??null),currency:text(r.currency??'',3).toUpperCase(),
    certificate:text(r.certificate??'',200),breakingForce:quantity(r.breakingForce??null)};
  if (item.swatch && !/^#[0-9a-f]{6}$/i.test(item.swatch)) throw fail(400,'Choose a valid colour swatch.');
  if ((item.currency && !/^[A-Z]{3}$/.test(item.currency)) || (item.unitPrice!==null && !item.currency))
    throw fail(400,'Enter the three-letter currency for the price.');
  if (item.breakingForce===0) throw fail(400,'Enter the certified breaking force or leave it blank when unknown.');
  if (item.stationId && (!stationIds.has(item.stationId) || item.status!=='in-service'))
    throw fail(400,'Select a winch for an in-service rope only.');
  return item;
}
function inspection(input) {
  const s=object(input);
  const result={status:choice(s.status,['draft','recorded']),bosun:text(s.bosun,180),spares:quantity(s.spares,true),
    work:text(s.work,6000),rows:[]};
  if (!Array.isArray(s.rows) || s.rows.length!==STATIONS.length) throw fail(400,'Include every inspection position.');
  const named=new Map(s.rows.map(raw=>{const row=object(raw);return [row.stationId,row];}));
  for(const station of STATIONS){
    const row=named.get(station.id);
    if (!row) throw fail(400,'A mooring position is missing.');
    const value={stationId:station.id,ropeId:row.ropeId===''?'':ropeId(row.ropeId),name:text(row.name,180),tag:text(row.tag,120),
      state:choice(row.state,['','Inspected','Not in use','Not inspected']),eye:text(row.eye,400),line:text(row.line,400),
      endToEnd:text(row.endToEnd,180),remarks:text(row.remarks,1500)};
    if (result.status==='recorded' && !value.state) throw fail(400,'Choose an inspection status for every position before recording the sheet.');
    if (result.status==='recorded' && value.state==='Inspected' && (!value.eye || !value.line)) throw fail(400,'Enter the eye and rope findings for each inspected position.');
    result.rows.push(value);
  }
  if (result.status==='recorded' && !result.bosun) throw fail(400,'Enter the Bosun’s name before recording the sheet.');
  return result;
}

function createMooring(db,{syncEquipment}={}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ios_mooring_ropes (id TEXT PRIMARY KEY,revision INTEGER NOT NULL,payload TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS ios_mooring_station_occupancy ON ios_mooring_ropes
      (json_extract(payload,'$.stationId')) WHERE json_extract(payload,'$.stationId')<>'';
    CREATE TABLE IF NOT EXISTS ios_mooring_events (
      id TEXT PRIMARY KEY,rope_id TEXT NOT NULL REFERENCES ios_mooring_ropes(id),day TEXT NOT NULL,
      kind TEXT NOT NULL,detail TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS ios_mooring_rope_events ON ios_mooring_events(rope_id,day);
    CREATE TABLE IF NOT EXISTS ios_mooring_inspections (day TEXT PRIMARY KEY,revision INTEGER NOT NULL,payload TEXT NOT NULL);
  `);
  const entry=db.prepare('SELECT id,revision,payload FROM ios_mooring_ropes WHERE id=?');
  const getSheet=db.prepare('SELECT day,revision,payload FROM ios_mooring_inspections WHERE day=?');
  const list=db.prepare("SELECT id,revision,payload FROM ios_mooring_ropes ORDER BY json_extract(payload,'$.name') COLLATE NOCASE,id");
  const readRope=row=>row && ({id:row.id,revision:row.revision,...JSON.parse(row.payload)});
  const sheet=row=>row && ({date:row.day,revision:row.revision,...JSON.parse(row.payload)});
  const allRopes=()=>list.all().map(readRope);
  const lastChecks=db.prepare(`SELECT json_extract(row.value,'$.ropeId') AS id, max(s.day) AS lastInspection
    FROM ios_mooring_inspections s,json_each(s.payload,'$.rows') row
    WHERE json_extract(s.payload,'$.status')='recorded' AND json_extract(row.value,'$.state')='Inspected'
    AND json_extract(row.value,'$.ropeId')<>'' GROUP BY json_extract(row.value,'$.ropeId')`);
  function register(){
    const checks=new Map(lastChecks.all().map(row=>[row.id,row.lastInspection]));
    return allRopes().map(r=>({...r,lastInspection:checks.get(r.id) || ''}));
  }
  const summaries=db.prepare(`SELECT day AS date,revision,json_extract(payload,'$.status') AS status,
    json_extract(payload,'$.bosun') AS bosun,json_extract(payload,'$.spares') AS spares
    FROM ios_mooring_inspections ORDER BY day DESC`);
  const addEvent=db.prepare('INSERT INTO ios_mooring_events(id,rope_id,day,kind,detail) VALUES(?,?,?,?,?)');
  const occupied=db.prepare("SELECT id FROM ios_mooring_ropes WHERE json_extract(payload,'$.stationId')=? AND id<>?");
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try {const result=fn();db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  if (syncEquipment) transaction(()=>allRopes().forEach(syncEquipment));
  const stationName=id=>STATIONS.find(s=>s.id===id)?.name || 'unassigned';
  const statusName=s=>({'in-service':'in service',spare:'spare',withdrawn:'withdrawn'}[s]);
  const conflict=()=>fail(409,'Another workstation has changed this record. Keep a copy of your edits, then reopen the latest version.');
  function saveRope(id,body) {
    const next=ropeRecord(body.rope),rev=revision(body.revision),when=date(body.eventDate,true),note=text(body.eventNote || '',3000);
    return transaction(()=>{
      const old=readRope(entry.get(id));
      if ((old?.revision || 0)!==rev) throw conflict();
      if(next.stationId && occupied.get(next.stationId,id))throw fail(409,'A rope is already assigned here. Move or withdraw that rope before assigning another.');
      const payload=JSON.stringify(next);
      if(old)db.prepare('UPDATE ios_mooring_ropes SET revision=revision+1,payload=? WHERE id=?').run(payload,id);
      else db.prepare('INSERT INTO ios_mooring_ropes VALUES(?,1,?)').run(id,payload);
      const changes=[];
      if (!old || old.status!==next.status) changes.push('Status: '+statusName(next.status));
      if (!old || old.stationId!==next.stationId) changes.push('Station: '+stationName(next.stationId));
      if (old && old.name!==next.name) changes.push('Name: '+old.name+' → '+next.name);
      if (old && old.tag!==next.tag) changes.push('Tag: '+(old.tag || '—')+' → '+(next.tag || '—'));
      if (old && old.location!==next.location) changes.push('Location: '+(next.location || 'unassigned'));
      if (old && old.endForEnd!==next.endForEnd) changes.push('Last end-for-end: '+(next.endForEnd || 'cleared'));
      if(note)changes.push(note);
      addEvent.run(randomUUID(),id,when,old?'Register update':'Added to register',changes.join('\n') || 'Rope details updated.');
      const saved={...next,id,revision:rev+1};
      if(syncEquipment)syncEquipment(saved);
      return saved;
    });
  }
  function postEvent(id,body) {
    const rev=revision(body.revision),eventId=ropeId(body.eventId),when=date(body.date,true),
      kind=choice(body.kind,['End-for-end','Maintenance','Note']),detail=text(body.detail,4000,true);
    return transaction(()=>{
      const r=readRope(entry.get(id));
      if(!r)throw fail(404,'Rope not found.');
      const replay=db.prepare('SELECT rope_id,day,kind,detail FROM ios_mooring_events WHERE id=?').get(eventId);
      if(replay){
        if(replay.rope_id===id && replay.day===when && replay.kind===kind && replay.detail===detail)return r;
        throw conflict();
      }
      if(r.revision!==rev)throw conflict();
      addEvent.run(eventId,id,when,kind,detail);
      const next=ropeRecord(r);
      if(kind==='End-for-end' && when>next.endForEnd)next.endForEnd=when;
      db.prepare('UPDATE ios_mooring_ropes SET revision=revision+1,payload=? WHERE id=?').run(JSON.stringify(next),id);
      const saved={...next,id,revision:rev+1};
      if(syncEquipment)syncEquipment(saved);
      return saved;
    });
  }
  function saveSheet(day,body) {
    const next=inspection(body.sheet),rev=revision(body.revision);
    return transaction(()=>{
      const old=sheet(getSheet.get(day));
      if((old?.revision || 0)!==rev)throw conflict();
      for(const r of next.rows)if(r.ropeId && !entry.get(r.ropeId))throw fail(400,'One of the selected ropes no longer exists.');
      if (!old)db.prepare('INSERT INTO ios_mooring_inspections VALUES(?,1,?)').run(day,JSON.stringify(next));
      else db.prepare('UPDATE ios_mooring_inspections SET revision=revision+1,payload=? WHERE day=?').run(JSON.stringify(next),day);
      return {...next,date:day,revision:rev+1};
    });
  }
  function history(id) {
    if(!entry.get(id))throw fail(404,'Rope not found.');
    const events=db.prepare('SELECT day AS date,kind,detail FROM ios_mooring_events WHERE rope_id=? ORDER BY rowid DESC').all(id);
    const inspections=db.prepare(`SELECT s.day AS date,json_extract(row.value,'$.state') AS state,
      json_extract(row.value,'$.stationId') AS stationId, json_extract(row.value,'$.eye') AS eye,
      json_extract(row.value,'$.line') AS line,json_extract(row.value,'$.remarks') AS remarks
      FROM ios_mooring_inspections s,json_each(s.payload,'$.rows') row
      WHERE json_extract(row.value,'$.ropeId')=? AND json_extract(s.payload,'$.status')='recorded'`).all(id);
    for (const i of inspections) events.push({date:i.date,kind:'Weekly inspection',detail:[stationName(i.stationId),i.state,i.eye && 'Eye: '+i.eye,i.line && 'Rope: '+i.line,i.remarks].filter(Boolean).join('\n'),inspectionDate:i.date});
    return events.sort((a,b)=>b.date.localeCompare(a.date));
  }
  return async(req,res,url,{readJson,sendJson})=>{
    const match=/^\/api\/mooring(?:\/(.*))?$/.exec(url.pathname);
    if(!match)return false;
    const tail=match[1] || '';
    const ropeMatch=/^ropes\/([A-Za-z0-9][A-Za-z0-9_-]{0,79})(?:\/(history|events))?$/.exec(tail);
    const dayMatch=/^inspections\/(\d{4}-\d\d-\d\d)$/.exec(tail);
    if (!tail && req.method==='GET')sendJson(res,200,{stations:STATIONS,ropes:register(),inspections:summaries.all()});
    else if (ropeMatch && !ropeMatch[2] && req.method==='PUT'){
      const body=object(await readJson(req)),saved=saveRope(ropeMatch[1],body);
      sendJson(res,body.revision===0?201:200,saved);
    } else if (ropeMatch?.[2]==='history' && req.method==='GET')sendJson(res,200,{events:history(ropeMatch[1])});
    else if(ropeMatch?.[2]==='events' && req.method==='POST')sendJson(res,200,postEvent(ropeMatch[1],object(await readJson(req))));
    else if(dayMatch){
      const d=date(dayMatch[1],true);
      if(req.method==='GET')sendJson(res,200,{sheet:sheet(getSheet.get(d)) || null});
      else if(req.method==='PUT')sendJson(res,200,saveSheet(d,object(await readJson(req))));
      else throw fail(405,'Method not allowed.');
    } else throw fail(404,'Mooring record not found.');
    return true;
  };
}
module.exports={createMooring,STATIONS};
