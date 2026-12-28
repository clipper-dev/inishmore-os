'use strict';

const sections = new Set(require('../web/data/plans/sections').map(section => section.id));
const {description, details} = require('./log-details');
const seed = require('./ship-seed.json');
const symbols = require('../web/data/plans/fire-symbols');
const fireByKey = new Map(symbols.map(item => [item.key, item]));
const isSectionId = id => sections.has(id);
const fail = (status,message) => Object.assign(new Error(message),{status});
function singleLine(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value))
    throw fail(400,'Enter a valid '+label+' (up to '+max+' characters).');
  return value.trim().normalize('NFC');
}
function createShipCatalog(db, {stations=[], listPlanPins=()=>[],listEquipmentJobs=()=>[]}={}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ios_ship_locations (
      id INTEGER PRIMARY KEY, source_key TEXT UNIQUE, name TEXT NOT NULL, section_id TEXT,
      x REAL, y REAL, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS ios_ship_equipment (
      id INTEGER PRIMARY KEY, source_key TEXT UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL,
      location_id INTEGER REFERENCES ios_ship_locations(id), revision INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1, source_state TEXT
    );
    CREATE INDEX IF NOT EXISTS ios_ship_names ON ios_ship_equipment(name COLLATE NOCASE);
  `);
  // The ship catalogue predates equipment-specific points and shared notes.
  // Leave inherited location pins and existing record revisions intact.
  transaction(()=>{
    for(const table of ['ios_ship_locations','ios_ship_equipment']) {
      const columns=db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name);
      if(!columns.includes('notes'))db.exec("ALTER TABLE "+table+" ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
      if(table==='ios_ship_equipment' && !columns.includes('plan_pin'))
        db.exec('ALTER TABLE ios_ship_equipment ADD COLUMN plan_pin TEXT');
    }
  });
  // Backfill only untouched, unpinned reference locations. A crew edit,
  // including clearing a pin, increments revision and must survive restart.
  const addLoc=db.prepare(`INSERT INTO ios_ship_locations(source_key,name,section_id,x,y) VALUES(?,?,?,?,?)
    ON CONFLICT(source_key) DO UPDATE SET x=excluded.x,y=excluded.y,revision=revision+1
    WHERE revision=1 AND x IS NULL AND y IS NULL AND excluded.x IS NOT NULL
      AND section_id=excluded.section_id AND name=excluded.name`);
  const addEq=db.prepare('INSERT INTO ios_ship_equipment(source_key,name,category,location_id,plan_pin) VALUES(?,?,?,?,?) ON CONFLICT(source_key) DO NOTHING');
  const allLocations=db.prepare('SELECT id,name,section_id AS sectionId,x,y,notes,revision FROM ios_ship_locations ORDER BY name COLLATE NOCASE,id');
  const eqFields='source_key,id,name,category,location_id AS locationId,active,notes,plan_pin AS planPin,revision';
  const allEquipment=db.prepare('SELECT '+eqFields+' FROM ios_ship_equipment ORDER BY active DESC,category COLLATE NOCASE,name COLLATE NOCASE,id');
  const location=db.prepare('SELECT id,name,section_id AS sectionId,x,y,notes,revision FROM ios_ship_locations WHERE id=?');
  const gear=db.prepare('SELECT '+eqFields+' FROM ios_ship_equipment WHERE id=?');
  const keyLocation=db.prepare('SELECT id FROM ios_ship_locations WHERE source_key=?');
  const ropeByKey=db.prepare('SELECT id,source_state FROM ios_ship_equipment WHERE source_key=?');
  function toGear(row) {
    if(!row)return;
    const {source_key,...item}=row;
    const fire=fireByKey.get(source_key);
    if(fire)item.fireCode=fire.code;
    return {...item,active:!!item.active,planPin:item.planPin ? JSON.parse(item.planPin) : null};
  }
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {const result=fn(); db.exec('COMMIT'); return result;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }
  function stationLocation(id) {
    if (!id) return null;
    const number=Number(id);
    const key=(id.startsWith('extra-fwd-') || (number>=1 && number<=6))?'forecastle':
      (id.startsWith('extra-aft-') || (number>=7 && number<=10))?'aft-mooring':null;
    return key ? keyLocation.get(key)?.id ?? null : null;
  }
  // The key stays stable when an officer edits the display name or location.
  // Keep the uncertain printed label separate from the machine identifier.
  const fans = {
    'deck-5':['E18','E19','E20','E21','E13','S39','S37','S40','S38'],
    'deck-3':['E26','E22','E25','E29','E27?','E28','E23','E24']
  };
  const names = {'1':'1 AFT · PS','2':'1 FWD · PS','3':'3 · PS','4':'4 · STBD',
    '5':'2 FWD · STBD','6':'2 AFT · STBD','7':'Yellow · PS','8':'Red · PS',
    '9':'Blue · STBD','10':'Orange · STBD'};
  transaction(()=>{
    for(const row of seed.locations) {
      if(row.sectionId && !isSectionId(row.sectionId))throw Error('Unknown location drawing '+row.sectionId);
      addLoc.run(row.key,row.name,row.sectionId,row.x??null,row.y??null);
    }
    for(const row of seed.equipment)
      addEq.run(row.key,row.name,row.category,row.locationKey?keyLocation.get(row.locationKey).id:null,row.planPin?JSON.stringify(row.planPin):null);
    // Callouts may be outside the hull. Only a crew-assigned pin should
    // attach a physical position to the symbol or to its log entries.
    const renameDrencher=db.prepare(`UPDATE ios_ship_equipment SET name=?,revision=revision+1
      WHERE source_key=? AND revision=1 AND name=? AND category='Fire-fighting equipment'`);
    for(const {key,name,code,category,sectionId,type} of symbols) {
      if(type==='dc')renameDrencher.run(name+' · '+code,key,'Drenching protection · '+code);
      if(key.startsWith('fire-'))
        addEq.run(key,name+' · '+code,category,keyLocation.get(sectionId).id,null);
    }
    const renameStock=db.prepare(`UPDATE ios_ship_equipment SET name=?,revision=revision+1
      WHERE source_key=? AND revision=1 AND name=? AND category='Mooring winches'`);
    for(const station of stations.filter(s=>names[s.id])){
      const key='winch-'+station.id;
      const name='Winch '+names[station.id]+' · '+station.name.replace(/^\d+ /,'');
      addEq.run(key,name,'Mooring winches',stationLocation(station.id),null);
      renameStock.run(name,key,'Winch '+station.name);
    }
    for(const [deck,labels] of Object.entries(fans)){
      const locationId=keyLocation.get(deck).id;
      for(const label of labels)
        addEq.run('fan-'+label.replace('?',''),'Fan '+label+' · Deck '+deck.slice(5),'Car deck fans',locationId,null);
    }
  });

  // Called inside the mooring transaction, so a new or reassigned rope is immediately linkable.
  function syncEquipment(rope) {
    const key='rope-'+rope.id, previous=ropeByKey.get(key);
    const name=rope.name+(rope.tag && rope.tag!==rope.name?' · '+rope.tag:'');
    const state={name,stationId:rope.stationId || '',active:rope.status!=='withdrawn'};
    const json=JSON.stringify(state);
    if (previous?.source_state===json) return;
    if (!previous) {
      db.prepare('INSERT INTO ios_ship_equipment(source_key,name,category,location_id,active,source_state) VALUES(?,?,?,?,?,?)')
        .run(key,name,'Mooring ropes',stationLocation(state.stationId),+state.active,json);
      return;
    }
    const old=JSON.parse(previous.source_state), current=gear.get(previous.id);
    db.prepare('UPDATE ios_ship_equipment SET name=?,location_id=?,active=?,source_state=?,revision=revision+1 WHERE id=?')
      .run(old.name===state.name?current.name:state.name,old.stationId===state.stationId?current.locationId:stationLocation(state.stationId),+state.active,json,previous.id);
  }
  function save(kind,id,body) {
    if(!body || typeof body!=='object' || Array.isArray(body))throw fail(400,'Send the record fields.');
    const loc=kind==='locations',allowed=loc?['name','sectionId','x','y','notes']:['name','category','locationId','planPin','notes'];
    for(const field of Object.keys(body)) if(!allowed.includes(field) && !(id && field==='revision'))throw fail(400,'Unknown catalogue field '+field+'.');
    return transaction(()=>{
      const current=id?(loc?location.get(id):toGear(gear.get(id))):null;
      if(id && !current)throw fail(404,'The selected record could not be found.');
      if(id && current.revision!==body.revision)throw fail(409,'A colleague has updated this record. Reopen it to see their changes.');
      const model={...current,...body},name=singleLine(model.name,350,'name');
      const notes=description(model.notes===undefined?'':model.notes,'Notes');
      if(loc) {
        const section=model.sectionId||null, x=model.x??null, y=model.y??null;
        if(section!==null && !isSectionId(section))throw fail(400,'Select a section from the general arrangement.');
        if((x!==null || y!==null) && (!section || ![x,y].every(n=>Number.isFinite(n) && n>=0 && n<=1)))
          throw fail(400,'Place the pin inside the selected drawing.');
        const duplicate=db.prepare('SELECT id FROM ios_ship_locations WHERE name=? COLLATE NOCASE AND section_id IS ? AND id<>?').get(name,section,id||0);
        if(duplicate)throw fail(409,'A location with this name already exists on this drawing.');
        if(id) db.prepare('UPDATE ios_ship_locations SET name=?,section_id=?,x=?,y=?,notes=?,revision=revision+1 WHERE id=?').run(name,section,x,y,notes,id);
        else id=Number(db.prepare('INSERT INTO ios_ship_locations(name,section_id,x,y,notes) VALUES(?,?,?,?,?)')
          .run(name,section,x,y,notes).lastInsertRowid);
        return {location:location.get(id)};
      }
      const category=singleLine(model.category||'General equipment',120,'category'),locId=model.locationId??null;
      if(locId!==null && (!Number.isSafeInteger(locId)||locId<1||!location.get(locId)))throw fail(400,'Choose an existing location.');
      const duplicate=db.prepare('SELECT id FROM ios_ship_equipment WHERE name=? COLLATE NOCASE AND category=? COLLATE NOCASE AND location_id IS ? AND id<>?').get(name,category,locId,id||0);
      if(duplicate)throw fail(409,'This equipment already exists in this location.');
      const {planPin}=details(model);
      const values=[name,category,locId,notes,planPin ? JSON.stringify(planPin) : null];
      if(id) db.prepare('UPDATE ios_ship_equipment SET name=?,category=?,location_id=?,notes=?,plan_pin=?,revision=revision+1 WHERE id=?').run(...values,id);
      else id=Number(db.prepare('INSERT INTO ios_ship_equipment(name,category,location_id,notes,plan_pin) VALUES(?,?,?,?,?)')
        .run(...values).lastInsertRowid);
      return {equipment:toGear(gear.get(id))};
    });
  }
  // Include jobs without plan pins. A schematic identifies equipment, not
  // a surveyed position, and a rope can move independently of the winch.
  const bySymbol=db.prepare('SELECT '+eqFields+' FROM ios_ship_equipment WHERE source_key=?');
  async function handle(req,res,url,{readJson,sendJson}) {
    if(!url.pathname.startsWith('/api/ship/'))return false;
    if(url.pathname==='/api/ship/work-status' && req.method==='GET'){
      // One snapshot of the active log. Keep note contents and job details
      // on the individual equipment route. Completed jobs remain in history.
      const items={};
      const summary=db.prepare(`WITH outstanding AS (
          SELECT e.equipment_id AS id,count(*) AS jobs
          FROM co_entries e JOIN co_tabs t ON t.id=e.tab_id
          JOIN co_workbooks w ON w.id=t.workbook_id
          WHERE e.type='job' AND e.progress!='done' AND e.equipment_id IS NOT NULL
            AND t.archived=0 AND w.archived=0 GROUP BY e.equipment_id
        ) SELECT s.source_key AS key,s.notes,o.jobs
          FROM ios_ship_equipment s LEFT JOIN outstanding o ON s.id=o.id
          WHERE s.source_key IS NOT NULL AND (s.notes!='' OR o.jobs>0)`);
      for(const row of summary.all()){
        if(!fireByKey.has(row.key) && !/^(?:fan-[ES]\d+|winch-\d+)$/.test(row.key))continue;
        const note=!!row.notes.trim();
        if(note || row.jobs)items[row.key]={note,jobs:row.jobs || 0};
      }
      sendJson(res,200,{items});return true;
    }
    const schematic=/^\/api\/ship\/schematic\/(winch-\d+|fan-[ES]\d+|fire-D\d{1,2}-\d{3}|lsa-lb[1-6]|lsa-frc|lsa-rc|ga-emergency-generator)$/.exec(url.pathname);
    if(schematic && req.method==='GET'){
      const equipment=toGear(bySymbol.get(schematic[1]));
      if(!equipment)throw fail(404,'This symbol is not in the ship directory.');
      sendJson(res,200,{equipment,jobs:listEquipmentJobs(equipment.id)});return true;
    }
    if(url.pathname==='/api/ship/catalog' && req.method==='GET'){
      const locations=allLocations.all(),equipment=allEquipment.all().map(toGear);
      sendJson(res,200,{locations,equipment}); return true;
    }
    if(url.pathname==='/api/ship/pins' && req.method==='GET'){sendJson(res,200,{pins:listPlanPins()});return true;}
    const path=/^\/api\/ship\/(equipment|locations)(?:\/([1-9]\d*))?$/.exec(url.pathname);
    if(!path) return false;
    const id=path[2]?Number(path[2]):null;
    if(id!==null && !Number.isSafeInteger(id))throw fail(400,'Invalid catalogue ID.');
    if(req.method!==(id?'PATCH':'POST'))throw fail(405,'Choose a supported catalogue action.');
    const row=save(path[1],id,await readJson(req));
    sendJson(res,id?200:201,row);return true;
  }
  return {handle,syncEquipment};
}
module.exports={createShipCatalog,isSectionId};
