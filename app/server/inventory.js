'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const writable = ['category','name','colour','swatch','brand','code','unit','unitPrice','currency','minimum','notes','stock'];
const columns = writable.filter(key => key !== 'stock');
const snapshotColumns = [...columns,'source'];
const defaults = {
  category:'General', colour:'', swatch:'', brand:'', code:'', unit:'',
  unitPrice:null, currency:'', minimum:null, notes:'', stock:[]
};
const limits = {category:120, name:400, colour:180, swatch:7, brand:180, code:240, unit:100, currency:3, notes:8000};

function problem(status, message) { return Object.assign(new Error(message), {status}); }
function requireShape(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw problem(400,'Send a JSON object.');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw problem(400,'Unknown inventory field: '+key+'.');
  }
}
function str(value, key, max, multiline=false) {
  if (typeof value !== 'string') throw problem(400,'Enter text for '+key+'.');
  const clean = value.trim().normalize('NFC').replace(/\r\n?/g,'\n');
  const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (clean.length > max || controls.test(clean)) throw problem(400,'Invalid '+key+' (up to '+max+' characters).');
  return clean;
}
function measurement(value,label) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER)
    throw problem(400,'Enter a non-negative number for '+label+', or leave it unknown.');
  return value;
}
function normaliseValue(key, raw) {
  if (key === 'unitPrice' || key === 'minimum') return measurement(raw,key === 'unitPrice' ? 'unit price' : 'minimum stock');
  if (key === 'stock') {
    if (!Array.isArray(raw) || raw.length > 512) throw problem(400,'An item may have up to 512 stock locations.');
    const seen = new Set();
    return raw.map(row => {
      requireShape(row,['location','quantity']);
      const location = str(row.location,'stock location',200);
      if (!location) throw problem(400,'Enter a location for each stock count.');
      const normalized = location.toLowerCase();
      if (seen.has(normalized)) throw problem(400,'Each location may appear once per item.');
      seen.add(normalized);
      return {location,quantity:measurement(row.quantity,'quantity onboard')};
    });
  }
  const text = str(raw,key,limits[key],key === 'notes');
  if ((key==='name' || key==='category') && !text) throw problem(400,'Enter the item '+key+'.');
  if (key === 'swatch' && text !== '' && !/^#[0-9a-f]{6}$/i.test(text)) throw problem(400,'Choose a six-digit colour swatch.');
  if (key === 'currency' && text !== '' && !/^[a-z]{3}$/i.test(text)) throw problem(400,'Use a three-letter currency such as EUR or GBP.');
  return key === 'swatch' || key === 'currency' ? text.toUpperCase() : text;
}
function checkedItem(input, base) {
  const row = {};
  for (const key of writable) {
    row[key] = normaliseValue(key, Object.hasOwn(input,key) ? input[key] : base[key]);
  }
  if (row.unitPrice !== null && !row.currency) throw problem(400,'Choose the currency for this unit price.');
  return row;
}
function revision(body) {
  if (!Number.isSafeInteger(body.revision) || body.revision < 1) throw problem(400,'A valid item revision is required.');
  return body.revision;
}
function requestKey(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(raw)) throw problem(400,'Invalid request key.');
  return raw;
}

function createInventory(db, seedFile=path.join(__dirname,'inventory-seed.json')) {
  function tx(mode, callback) {
    db.exec(mode==='read' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try { const result = callback(); db.exec('COMMIT'); return result; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  }
  tx('write', () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ios_inv_meta (
        key TEXT PRIMARY KEY, value TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ios_inv_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
        category TEXT NOT NULL, name TEXT NOT NULL, colour TEXT NOT NULL, swatch TEXT NOT NULL,
        brand TEXT NOT NULL, code TEXT NOT NULL, unit TEXT NOT NULL,
        unitPrice REAL CHECK(unitPrice IS NULL OR unitPrice >= 0), currency TEXT NOT NULL,
        minimum REAL CHECK(minimum IS NULL OR minimum >= 0), notes TEXT NOT NULL, source TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ios_inv_stock (
        item_id INTEGER NOT NULL REFERENCES ios_inv_items(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, location TEXT NOT NULL, quantity REAL CHECK(quantity IS NULL OR quantity >= 0),
        PRIMARY KEY(item_id, position), UNIQUE(item_id,location COLLATE NOCASE)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ios_inv_reference (
        item_id INTEGER PRIMARY KEY REFERENCES ios_inv_items(id) ON DELETE CASCADE,
        referenceQuantity REAL CHECK(referenceQuantity IS NULL OR referenceQuantity >= 0),
        referenceUnit TEXT NOT NULL, referenceLabel TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ios_inv_notes (
        id INTEGER PRIMARY KEY, category TEXT NOT NULL, text TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS ios_inv_creates (
        token TEXT PRIMARY KEY, digest TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES ios_inv_items(id)
      ) STRICT;
    `);
    const existing = db.prepare("SELECT value FROM ios_inv_meta WHERE key='schema'").get();
    if (existing && existing.value !== '1') throw Error('Unsupported inventory database version.');
    if (!existing) db.prepare("INSERT INTO ios_inv_meta(key,value) VALUES('schema','1')").run();
  });

  const select = "SELECT i.id,i.revision,"+snapshotColumns.map(k=>'i.'+k).join(',')+
    ",r.referenceQuantity,COALESCE(r.referenceUnit,'') AS referenceUnit,COALESCE(r.referenceLabel,'') AS referenceLabel "+
    "FROM ios_inv_items i LEFT JOIN ios_inv_reference r ON r.item_id=i.id WHERE i.active=1";
  const one = db.prepare(select+' AND id=?');
  const all = db.prepare(select+' ORDER BY id');
  const oneStock = db.prepare('SELECT location,quantity FROM ios_inv_stock WHERE item_id=? ORDER BY position');
  const allStock = db.prepare('SELECT s.item_id,s.location,s.quantity FROM ios_inv_stock s JOIN ios_inv_items i ON i.id=s.item_id WHERE i.active=1 ORDER BY s.item_id,s.position');
  const add = db.prepare('INSERT INTO ios_inv_items('+snapshotColumns.join(',')+') VALUES('+snapshotColumns.map(()=>'?').join(',')+')');
  const update = db.prepare('UPDATE ios_inv_items SET '+columns.map(k=>k+'=?').join(',')+',revision=revision+1 WHERE id=?');
  const drop = db.prepare('UPDATE ios_inv_items SET active=0,revision=revision+1 WHERE id=?');
  const putStock = db.prepare('INSERT INTO ios_inv_stock(item_id,position,location,quantity) VALUES(?,?,?,?)');
  const pruneStock = db.prepare('DELETE FROM ios_inv_stock WHERE item_id=?');
  const notes = db.prepare('SELECT category,text FROM ios_inv_notes ORDER BY id');

  function putQuantities(id, stock) {
    stock.forEach((row,position) => putStock.run(id,position,row.location,row.quantity));
  }
  function insert(row, source='') {
    const id = Number(add.run(...columns.map(k=>row[k]),source).lastInsertRowid);
    putQuantities(id,row.stock);
    return id;
  }
  tx('write', () => {
    if (db.prepare("SELECT 1 FROM ios_inv_meta WHERE key='workbook_seed'").get()) return;
    const seed = JSON.parse(fs.readFileSync(seedFile,'utf8'));
    if (!Array.isArray(seed.items) || !seed.items.length || !Array.isArray(seed.sourceNotes))
      throw Error('The onboard inventory reference data is incomplete.');
    const addReference=db.prepare('INSERT INTO ios_inv_reference(item_id,referenceQuantity,referenceUnit,referenceLabel) VALUES(?,?,?,?)');
    for (let n=0;n<seed.items.length;n++) {
      const item=seed.items[n];
      try {
        requireShape(item,[...writable,'source','referenceQuantity','referenceUnit','referenceLabel']);
        const id=insert(checkedItem(item,defaults),str(item.source??'','source',1500,true));
        const quantity=measurement(item.referenceQuantity??null,'reference quantity');
        const unit=str(item.referenceUnit??'','reference unit',100);
        const label=str(item.referenceLabel??'','reference label',600);
        if (quantity!==null && !label) throw problem(400,'A reference quantity needs a source label.');
        if (quantity!==null || label) addReference.run(id,quantity,unit,label);
      } catch(err) { throw Error('Inventory reference row '+(n+1)+' is invalid. '+err.message); }
    }
    const addNote=db.prepare('INSERT INTO ios_inv_notes(category,text) VALUES(?,?)');
    for (const note of seed.sourceNotes) {
      requireShape(note,['category','text']);
      addNote.run(str(note.category,'category',120),str(note.text,'reference note',8000,true));
    }
    db.prepare("INSERT INTO ios_inv_meta(key,value) VALUES('workbook_seed','1')").run();
  });

  function itemAt(id) {
    const row = one.get(id);
    if (!row) throw problem(404,'This inventory item no longer appears in the register.');
    return {...row,stock:oneStock.all(id)};
  }
  function catalogue() {
    return tx('read',() => {
      const items = all.all().map(row=>({...row,stock:[]}));
      const itemMap = new Map(items.map(item=>[item.id,item]));
      const locations = new Set();
      for (const {item_id,location,quantity} of allStock.all()) {
        itemMap.get(item_id).stock.push({location,quantity});
        locations.add(location);
      }
      const sourceNotes=notes.all();
      const categories=[...new Set([...items.map(i=>i.category),...sourceNotes.map(n=>n.category)])];
      return {items,categories,locations:[...locations],sourceNotes};
    });
  }
  function create(body, key) {
    requireShape(body,writable);
    const row = checkedItem(body,defaults);
    const digest=key ? createHash('sha256').update(JSON.stringify(row)).digest('hex') : null;
    return tx('write',() => {
      if (key) {
        const previous = db.prepare('SELECT digest,item_id FROM ios_inv_creates WHERE token=?').get(key);
        if (previous) {
          if (previous.digest !== digest) throw problem(409,'This request key was used for different item details.');
          return {item:itemAt(previous.item_id),created:false};
        }
      }
      const id = insert(row);
      if (key) db.prepare('INSERT INTO ios_inv_creates(token,digest,item_id) VALUES(?,?,?)').run(key,digest,id);
      return {item:itemAt(id),created:true};
    });
  }
  function mutate(id,body,deleting) {
    requireShape(body,deleting?['revision']:['revision',...writable]);
    const expected=revision(body);
    return tx('write',() => {
      const prior=itemAt(id);
      if (prior.revision !== expected)
        throw Object.assign(problem(409,'This item changed on another workstation. Review the latest saved values.'),{current:prior});
      if (deleting) { drop.run(id); return {removed:true}; }
      const changed=checkedItem(body,prior);
      const changedStock=JSON.stringify(changed.stock)!==JSON.stringify(prior.stock);
      if (!changedStock && columns.every(key=>changed[key]===prior[key])) return {item:prior};
      update.run(...columns.map(key=>changed[key]),id);
      if (changedStock) { pruneStock.run(id); putQuantities(id,changed.stock); }
      return {item:itemAt(id)};
    });
  }

  async function handle(req,res,url,{readJson,sendJson}) {
    if (url.pathname === '/api/inventory') {
      if (req.method !== 'GET') {res.setHeader('Allow','GET'); throw problem(405,'Method not allowed.');}
      sendJson(res,200,catalogue()); return true;
    }
    if (url.pathname === '/api/inventory/items') {
      if (req.method !== 'POST') {res.setHeader('Allow','POST'); throw problem(405,'Method not allowed.');}
      const {created,item}=create(await readJson(req),requestKey(req.headers['idempotency-key']));
      sendJson(res,created?201:200,{item}); return true;
    }
    const match=/^\/api\/inventory\/items\/([1-9]\d*)$/.exec(url.pathname);
    if (!match) return false;
    const id=Number(match[1]);
    if (!Number.isSafeInteger(id)) throw problem(404,'Inventory item not found.');
    if (req.method === 'GET') { sendJson(res,200,{item:tx('read',()=>itemAt(id))}); return true; }
    if (req.method !== 'PATCH' && req.method !== 'DELETE') {res.setHeader('Allow','GET, PATCH, DELETE'); throw problem(405,'Method not allowed.');}
    try { sendJson(res,200,mutate(id,await readJson(req),req.method==='DELETE')); }
    catch (err) {
      if (!err.current || err.status!==409) throw err;
      sendJson(res,409,{error:err.message,current:err.current});
    }
    return true;
  }
  return {handle};
}
module.exports = {createInventory};
