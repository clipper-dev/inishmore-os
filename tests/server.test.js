'use strict';

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const {once} = require('node:events');
const {access, mkdtemp, rm, writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {promisify} = require('node:util');
const {createApp, backup} = require('../app/server');
const {layout} = require('../app/server/lsa-workbook');
const sections = require('../app/web/data/plans/sections');

async function start(options = {}) {
  const app = createApp({dbPath: ':memory:', ...options});
  app.server.listen(0, '127.0.0.1');
  try {
    await once(app.server, 'listening');
  } catch (error) {
    await app.close();
    throw error;
  }
  const address = `http://127.0.0.1:${app.server.address().port}`;

  async function request(route, expected, options) {
    const response = await fetch(address + route, options);
    if (response.status !== expected) {
      assert.equal(response.status, expected, `${options?.method ?? 'GET'} ${route}: ${await response.text()}`);
    }
    return response;
  }

  async function json(route, expected, {method = 'GET', body, headers} = {}) {
    const response = await request(route, expected, {
      method,
      headers: body === undefined ? headers : {'Content-Type': 'application/json', ...headers},
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return response.json();
  }

  return {request, json, close: app.close, port: app.server.address().port};
}

test('relaunch reuses the running host and a port collision leaves other database paths untouched', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'inishmore-launch-test-'));
  const dbPath = path.join(directory, 'running.db');
  const otherDb = path.join(directory, 'other.db');
  let running;
  t.after(async () => {
    await running?.close();
    await rm(directory, {recursive: true, force: true});
  });
  running = await start({dbPath});
  const launch = db => promisify(execFile)(process.execPath, [path.resolve(__dirname, '../app/server.js'), '--open'], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(running.port),
      INISHMORE_DB_PATH: db, INISHMORE_NO_BROWSER: '1'
    },
    timeout: 5000
  });

  assert.match((await launch(dbPath)).stdout, /Inishmore OS is already running/);
  await assert.rejects(launch(otherDb), {code: 1, stderr: /Port \d+ is already in use/});
  await assert.rejects(access(otherDb), {code: 'ENOENT'});
});

test('the host serves the health check, all tool pages and bundled resources', async t => {
  const {request, json, close} = await start();
  t.after(close);
  assert.deepEqual(await json('/api/health', 200), {status: 'ok', app: 'inishmore-os'});

  const updates = await json('/api/updates', 200);
  assert.equal(updates.version, require('../app/version.json').version);
  assert.equal(updates.state, 'manual');
  assert.equal(updates.checkedAt, null);
  assert.deepEqual(updates.lan, [], 'Loopback binding must not advertise LAN access');
  await request('/api/updates', 405, {method:'POST'});

  const pages = ['/', '/index.html', '/Inishmore-OS.html', ...[
    'chief-log', 'changeover', 'Inishmore-LSA-Planner', 'fire-doors', 'inventory', 'mooring', 'ship-plans', 'car-deck-fans', 'drencher'
  ].map(name => `/data/${name}.html`)];
  const assets = new Set(sections.map(section => '/data/' + section.src));
  for (const page of pages) {
    const response = await request(page, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    const html = await response.text();
    assert.match(html, /<title>[^<]+<\/title>/);
    for (const [, reference] of html.matchAll(/<(?:a|script|link|img)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)) {
      const url = new URL(reference, 'http://localhost' + page);
      if (url.origin === 'http://localhost') assets.add(url.pathname);
    }
  }
  for (const asset of assets) {
    const response = await request(asset, 200, {method: 'HEAD'});
    assert.ok(Number(response.headers.get('content-length')) > 0, asset);
  }
  await request('/api/unknown', 404);
  await request('/server.js', 404);
});

test('deleting a task checks edits and files, removes its pin and never reuses the task ID', async t => {
  const {request,json,close} = await start();
  t.after(close);
  const {workbooks} = await json('/api/workbooks',200);
  const body = {
    tabId:workbooks[0].tabs[0].id, date:'2026-06-15', type:'job', title:'Check line',
    planPin:{sectionId:'deck-5',x:0.4,y:0.5},
    checklist:[{id:'one',text:'Inspect',done:false}]
  };
  const create = {method:'POST',headers:{'Idempotency-Key':'new-test-entry'},body};
  const {entry} = await json('/api/entries',201,create);
  const route = '/api/entries/'+entry.id;
  const hasPin = async () => (await json('/api/ship/pins',200)).pins.some(p=>p.entryId===entry.id);
  assert.ok(await hasPin());
  await json(route,400,{method:'DELETE',body:{}});
  const edited = await json(route,200,{method:'PATCH',body:{revision:entry.revision,title:'New title'}});
  const stale = await json(route,409,{method:'DELETE',body:{revision:entry.revision}});
  assert.equal(stale.current.title,'New title');
  const revision = edited.entry.revision;
  const file = await (await request(route+'/attachments?name=notes.txt',201,{
    method:'POST',body:Buffer.from('abc')
  })).json();
  await json(route,409,{method:'DELETE',body:{revision}});
  await request(file.downloadUrl,200);
  await request(route,204,{method:'DELETE',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision,attachmentIds:[file.id]})});
  await request(route,404);
  await request(file.downloadUrl,404);
  assert.equal(await hasPin(),false);
  const next = await json('/api/entries',201,{method:'POST',body:{...body,type:'todo',planPin:null}});
  assert.ok(next.entry.id > entry.id);
  await json('/api/entries',404,create);
  await request(route,404);
});

test('log entries, attachments and legacy settings survive an online backup and reopen', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'inishmore-test-'));
  const dbPath = path.join(directory, 'working.db');
  const backupPath = path.join(directory, 'backup.db');
  let running;
  let restored;
  t.after(async () => {
    await restored?.close();
    await running?.close();
    await rm(directory, {recursive: true, force: true});
  });

  await writeFile(path.join(directory, 'legacy-test.html'), '<title>Legacy tool</title>');
  running = await start({dbPath, publicDir: directory});
  const {json, request} = running;
  const legacyPage = await request('/legacy-test.html', 200);
  assert.match(await legacyPage.text(), /Legacy tool/);
  await request('/working.db', 404);

  const shares = await json('/api/workbooks', 200);
  const tabId = shares.workbooks[0].tabs[0].id;
  const logBody = {
    tabId, date: '2026-06-15', type: 'job', title: 'Review test log',
    checklist: [{id: 'test-step', text: 'Read the sheet', done: false}]
  };
  const logOptions = {method: 'POST', body: logBody, headers: {'Idempotency-Key': 'log-test-create'}};
  const {entry} = await json('/api/entries', 201, logOptions);
  assert.equal((await json('/api/entries', 200, logOptions)).entry.id, entry.id);

  const logUrl = `/api/entries/${entry.id}`;
  const updated = await json(logUrl, 200, {method: 'PATCH', body: {
    revision: entry.revision, checklist: [{...entry.checklist[0], done: true}]
  }});
  const conflict = await json(logUrl, 409, {method: 'PATCH', body: {revision: entry.revision, title: 'Stale title'}});
  assert.deepEqual(conflict.current, updated.entry);

  const attachment = Buffer.from('Temporary inspection notes\n');
  const uploadOptions = {method: 'POST', body: attachment, headers: {'Idempotency-Key': 'test-attachment'}};
  const attachUrl = `${logUrl}/attachments?name=inspection-notes.txt`;
  const file = await (await request(attachUrl, 201, uploadOptions)).json();
  assert.equal((await (await request(attachUrl, 200, uploadOptions)).json()).id, file.id);

  const legacy = {selectedTool: 'log'};
  await json('/api/data/test-preferences', 200, {method: 'PUT', body: legacy});
  backup(dbPath, backupPath);
  assert.throws(() => backup(dbPath, backupPath), /already exists/i);

  restored = await start({dbPath: backupPath});
  const afterBackup = await restored.json(logUrl, 200);
  assert.equal(afterBackup.entry.checklist[0].done, true);
  assert.equal(afterBackup.entry.attachments[0].id, file.id);
  const downloaded = await restored.request(file.downloadUrl, 200);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), attachment);
  assert.deepEqual(await restored.json('/api/data/test-preferences', 200), legacy);
});

test('inventory keeps zero counts and rejects stale changes', async t => {
  const {json, close} = await start();
  t.after(close);
  const seed = await json('/api/inventory', 200);
  assert.equal(seed.items.length, 88);
  const body = {name: 'Test spare', stock: [{location: 'Locker A', quantity: 0}, {location: 'Locker B', quantity: null}]};
  const {item} = await json('/api/inventory/items', 201, {method: 'POST', body});
  assert.deepEqual(item.stock, body.stock);
  const route = `/api/inventory/items/${item.id}`;
  const changed = await json(route, 200, {method: 'PATCH', body: {revision: item.revision, name: 'Updated spare'}});
  const conflict = await json(route, 409, {method: 'PATCH', body: {revision: item.revision, name: 'Stale spare'}});
  assert.deepEqual(conflict.current, changed.item);
  assert.deepEqual((await json(route, 200)).item.stock, body.stock);
});

test('mooring inspections retain assignments and ropes can link to job pins', async t => {
  const {json, close} = await start();
  t.after(close);
  const {stations} = await json('/api/mooring', 200);
  const stationId = stations[0].id;
  const date = '2026-06-15';
  const rope = {
    name: 'Test rope', tag: 'R-1', status: 'in-service', stationId, location: '', brand: '', material: '',
    diameter: null, length: null, inService: '', endForEnd: '', notes: ''
  };
  const ropeUrl = '/api/mooring/ropes/test-rope';
  const created = await json(ropeUrl, 201, {method: 'PUT', body: {revision: 0, rope, eventDate: date}});
  await json('/api/mooring/ropes/test-rope-duplicate', 409, {method: 'PUT', body: {revision: 0, rope, eventDate: date}});

  const catalog = await json('/api/ship/catalog', 200);
  const equipment = catalog.equipment.find(item => item.category === 'Mooring ropes' && item.name.includes(rope.name));
  assert.ok(equipment?.locationId);
  const pin = {sectionId: 'deck-1', x: 0.4, y: 0.5};
  const {location} = await json('/api/ship/locations', 201, {method: 'POST', body: {name: 'Test point', ...pin}});
  const {workbooks} = await json('/api/workbooks', 200);
  const {entry} = await json('/api/entries', 201, {method: 'POST', body: {
    tabId: workbooks[0].tabs[0].id, date, title: 'Inspect test rope', type: 'job', equipmentId: equipment.id, locationId: location.id
  }});
  const {pins} = await json('/api/ship/pins', 200);
  const jobPin = pins.find(record => record.entryId === entry.id);
  assert.deepEqual({sectionId: jobPin.sectionId, x: jobPin.x, y: jobPin.y}, pin);

  const rows = stations.map(({id}) => ({
    stationId: id, ropeId: '', name: '', tag: '', state: 'Not in use', eye: '', line: '', endToEnd: '', remarks: ''
  }));
  Object.assign(rows[0], {ropeId: created.id, name: rope.name, tag: rope.tag, state: 'Inspected', eye: 'Sound', line: 'Sound'});
  const sheet = {status: 'recorded', bosun: 'Test bosun', spares: 0, work: '', rows};
  const sheetUrl = `/api/mooring/inspections/${date}`;
  await json(sheetUrl, 200, {method: 'PUT', body: {revision: 0, sheet}});
  await json(ropeUrl, 200, {method: 'PUT', body: {revision: created.revision, rope: {...rope, stationId: ''}, eventDate: date}});
  assert.deepEqual((await json(sheetUrl, 200)).sheet.rows[0], rows[0]);
  assert.equal((await json('/api/mooring', 200)).ropes[0].lastInspection, date);
  const {events} = await json(`${ropeUrl}/history`, 200);
  assert.ok(events.some(event => event.kind === 'Weekly inspection' && event.inspectionDate === date));
});

test('crew and LSA shared records enforce their saved revisions', async t => {
  const {request, json, close} = await start();
  t.after(close);
  const roster = {
    shifts: ['1', '2', '3', '4'].map(id => ({id, name: `Shift ${id}`, color: '#336699'})),
    crew: [{id: 'test-deckhand', shiftId: '1', name: 'Test Deckhand', position: 'Deckhand', note: '', officer: false}]
  };
  const rosterOptions = {method: 'PUT', body: {revision: 0, roster}};
  const savedRoster = await json('/api/crew-roster', 200, rosterOptions);
  assert.equal(savedRoster.revision, 1);
  assert.deepEqual((await json('/api/crew-roster', 409, rosterOptions)).roster, roster);

  const route = '/api/crew-changeovers/2026-06-15';
  const assignments = Object.fromEntries(roster.shifts.map(({id}) => [id, {from: 'home', to: 'day'}]));
  const changeover = {plan: {assignments, peopleOverrides: {}, watch: 'DAY'}, patterns: {}, report: null};
  const changeOptions = {method: 'PUT', body: {revision: 0, changeover}};
  const savedChange = await json(route, 200, changeOptions);
  assert.equal(savedChange.revision, 1);
  assert.deepEqual((await json(route, 409, changeOptions)).changeover, changeover);
  assert.deepEqual((await json(route, 200)).changeover, changeover);

  const lsa = '/api/lsa/workbook';
  const seed = await json(lsa, 200);
  assert.equal(seed.confirmed, false);
  const seedData = Buffer.from(await (await request(`${lsa}/download`, 200)).arrayBuffer());
  const original = await layout(seedData);
  const confirm = {method: 'PATCH', headers: {'If-Match': `"${seed.revision}"`}, body: {action: 'confirm'}};
  const shared = await json(lsa, 200, confirm);
  assert.equal(shared.confirmed, true);
  assert.equal(shared.revision, seed.revision + 1);
  await json(lsa, 409, confirm);
  const date = new Date();
  const today = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  const recorded = await json(lsa, 200, {
    method: 'PATCH', headers: {'If-Match': `"${shared.revision}"`},
    body: {action: 'record', boat: 'LB5', kind: 'launch', date: today, swing: true, companion: true}
  });
  const download = await request(`${lsa}/download`, 200);
  assert.equal(download.headers.get('x-lsa-revision'), String(recorded.revision));
  const workbook = await layout(Buffer.from(await download.arrayBuffer()));
  const base = workbook.use1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const serial = String((Date.parse(`${today}T00:00:00Z`) - base) / 86_400_000);
  assert.equal(workbook.mapped.LB5.cells.get(workbook.launchCol).text, serial);
  assert.equal(workbook.mapped.LB5.cells.get(workbook.swingCol).text, serial);
  assert.equal(workbook.mapped.RC.cells.get(workbook.launchCol).text, serial);
  assert.equal(workbook.mapped.FRC.cells.get(workbook.launchCol).text, original.mapped.FRC.cells.get(original.launchCol).text);
});

test('the 11 registered fire views are standalone SVGs with the source sheet included',async t=>{
  const {request,close}=await start();
  t.after(close);
  const framesText=await (await request('/data/plans/fire-frames.js',200)).text();
  const frames=JSON.parse(framesText.split(' = ')[1].split(';')[0]);
  for(const s of sections.filter(s=>s.kind==='deck')){
    const box=frames[s.id];
    assert.ok(box[0]<=0 && box[1]<=0 && box[0]+box[2]>=s.width && box[1]+box[3]>=s.height);
    const svg=await (await request('/data/'+s.src.replace('/deck-','/fire-'),200)).text();
    assert.ok(svg.includes('viewBox="'+box.join(' ')+'"'));
    assert.match(svg,/id="fire-control"/);
    assert.match(svg,/id="imo-signs"/);
    for(const [,id] of svg.matchAll(/<use href="#(imo-[a-z0-9]+)"/g))
      assert.ok(svg.includes('<symbol id="'+id+'"'),id);
    if(s.id==='deck-7'){
      assert.match(svg,/id="imo-bl" data-source="A.1116/);
      assert.match(svg,/id="imo-hose" data-source="A.952/);
    }
    assert.match(svg,/data-layer="ink-2"/);
    assert.doesNotMatch(svg,/<(?:image|script|foreignObject)\b|data:image/i);
  }
  assert.match((await request('/data/plans/assets/fire-control.pdf',200,{method:'HEAD'})).headers.get('content-type'),/^application\/pdf/);
});

test('fire symbols have unique, persistent equipment and independent log histories', async t=>{
  const symbols=require('../app/web/data/plans/fire-symbols');
  const dir=await mkdtemp(path.join(tmpdir(),'inis-fire-'));
  const dbPath=path.join(dir,'host.db');
  let host=await start({dbPath});
  t.after(async()=>{await host.close();await rm(dir,{recursive:true,force:true});});
  const get=key=>host.json('/api/ship/schematic/'+key,200);
  const framesText=await (await host.request('/data/plans/fire-frames.js',200)).text();
  const frames=JSON.parse(framesText.split(' = ')[1].split(';')[0]);
  const {equipment}=await host.json('/api/ship/catalog',200);
  const registered=equipment.filter(e=>e.fireCode);
  assert.equal(registered.length,symbols.length);
  assert.equal(new Set(symbols.map(s=>s.sectionId)).size,11);
  assert.equal(new Set(symbols.map(s=>s.code)).size,symbols.length);
  assert.equal(new Set(symbols.map(s=>s.key)).size,symbols.length);
  for(const s of symbols){
    const [,,width,height]=frames[s.sectionId];
    assert.ok(s.name && s.width>0 && s.height>0);
    assert.ok(s.x>0 && s.x<width && s.y>0 && s.y<height,s.code);
    const row=registered.find(e=>e.fireCode===s.code);
    assert.ok(row,s.code);
    if(s.key.startsWith('fire-')){
      assert.equal(row.planPin,null);
      assert.equal(row.category,s.category);
    }
  }
  assert.equal((await get('lsa-lb1')).equipment.name,'Lifeboat 1');
  await host.request('/api/ship/schematic/fire-D1-999',404);
  const {workbooks}=await host.json('/api/workbooks',200);
  const records=[];
  for(const key of ['fire-D7-091','fire-D7-093','lsa-lb1']){
    const {equipment:e}=await get(key);
    await host.json('/api/ship/equipment/'+e.id,200,{method:'PATCH',body:{
      name:'Revised '+key,revision:e.revision,notes:'Note '+key
    }});
    const {entry}=await host.json('/api/entries',201,{method:'POST',body:{
      tabId:workbooks[0].tabs[0].id,type:'job',date:'2026-03-01',title:'Inspect '+key,equipmentId:e.id
    }});
    records.push({key,id:e.id,entryId:entry.id});
  }
  await host.close();
  host=await start({dbPath});
  for(const {key,id,entryId} of records){
    const {equipment:e,jobs}=await get(key);
    assert.equal(e.id,id);
    assert.equal(e.notes,'Note '+key);
    assert.equal(e.name,'Revised '+key);
    assert.deepEqual(jobs.map(j=>j.id),[entryId]);
  }
});

test('schematics count active jobs and nonempty notes, without leaking contents',async t=>{
  const host=await start();
  t.after(host.close);
  const status=async()=> (await host.json('/api/ship/work-status',200)).items;
  const get=async key=>(await host.json('/api/ship/schematic/'+key,200)).equipment;
  const fan=await get('fan-E19'),drum=await get('winch-8'),section=await get('fire-D5-055');
  assert.match(section.name,/Drencher section 4/);
  const symbols=require('../app/web/data/plans/fire-symbols');
  for(const deck of [3,4,5,6]){
    const sections=symbols.filter(s=>s.sectionId==='deck-'+deck && s.section);
    assert.deepEqual(sections.map(s=>s.section),deck<5?[13,12,11,10,9,8,7]:[6,5,4,3,2,1]);
    assert.ok(sections.every(s=>s.type==='dc'));
  }
  const save=(gear,notes)=>host.json('/api/ship/equipment/'+gear.id,200,{method:'PATCH',
    body:{revision:gear.revision,notes}});
  await save(fan,'Private text');
  await save(section,'Check section');
  const book=(await host.json('/api/workbooks',200)).workbooks[0];
  const {tab}=await host.json('/api/workbooks/'+book.id+'/tabs',201,{method:'POST',body:{name:'Rounds'}});
  const create=async (gear,progress)=>(await host.json('/api/entries',201,{method:'POST',body:{
    tabId:tab.id,type:'job',date:'2026-03-01',title:'Private job',equipmentId:gear.id,progress
  }})).entry;
  const change=(e,fields)=>host.json('/api/entries/'+e.id,200,{method:'PATCH',body:{revision:e.revision,...fields}});
  const a=await create(fan,'planned'),b=await create(fan,'blocked');
  await create(drum,'done');
  const c=await create(section,'in-progress');
  assert.deepEqual(await status(),{'fan-E19':{jobs:2,note:true},'fire-D5-055':{jobs:1,note:true}});
  await change(a,{equipmentId:drum.id});
  await change(b,{progress:'done'});
  await save(await get('fan-E19'),'   ');
  await host.request('/api/entries/'+c.id,204,{method:'DELETE',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision:c.revision})});
  assert.deepEqual(await status(),{'winch-8':{jobs:1,note:false},'fire-D5-055':{jobs:0,note:true}});
  const archive=(revision,archived)=>host.json('/api/tabs/'+tab.id,200,{method:'PATCH',body:{revision,archived}});
  const changed=await archive(tab.revision,true);
  assert.deepEqual(await status(),{'fire-D5-055':{jobs:0,note:true}});
  await archive(changed.tab.revision,false);
  assert.equal((await status())['winch-8'].jobs,1);
});

test('each schematic item has a stable record with shared notes and live log jobs',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'inis-schematic-'));
  const dbPath=path.join(dir,'host.db');
  let host=await start({dbPath});
  t.after(async()=>{await host.close();await rm(dir,{recursive:true,force:true});});
  const get=key=>host.json('/api/ship/schematic/'+key,200);
  const ids=new Set();
  for(const file of ['car-deck-fans','mooring']){
    const html=await (await host.request('/data/'+file+'.html',200)).text();
    for(const [,kind,value] of html.matchAll(/data-(fan|station)="([^"]+)"/g)){
      const key=kind==='fan'?'fan-'+value.replace('?',''):'winch-'+value;
      const {equipment}=await get(key);
      if(kind==='fan')assert.ok(equipment.name.includes(value));
      assert.ok(equipment.locationId);
      ids.add(equipment.id);
    }
  }
  assert.equal(ids.size,27);
  await host.request('/api/ship/schematic/fan-E99',404);
  const {equipment}=await get('winch-8');
  const route='/api/ship/equipment/'+equipment.id;
  const patch=notes=>({method:'PATCH',body:{revision:equipment.revision,name:'Aft drum',notes}});
  await host.json(route,200,patch('Check lining'));
  await host.json(route,409,patch('Old copy'));
  const {workbooks}=await host.json('/api/workbooks',200);
  const tabId=workbooks[0].tabs[0].id;
  const {entry}=await host.json('/api/entries',201,{method:'POST',body:{
    tabId,type:'job',date:'2026-03-01',title:'Inspect brake',equipmentId:equipment.id
  }});
  await host.close();
  host=await start({dbPath});
  const drum=await get('winch-8');
  assert.equal(drum.equipment.id,equipment.id);
  assert.equal(drum.equipment.name,'Aft drum');
  assert.equal(drum.equipment.notes,'Check lining');
  assert.deepEqual(drum.jobs.map(j=>j.id),[entry.id]);
  assert.deepEqual((await get('winch-7')).jobs,[]);
  await host.json('/api/entries/'+entry.id,200,{method:'PATCH',body:{
    revision:entry.revision,equipmentId:(await get('fan-E19')).equipment.id,progress:'done'
  }});
  assert.deepEqual((await get('winch-8')).jobs,[]);
  assert.equal((await get('fan-E19')).jobs[0].progress,'done');
});

test('all 15 GA views are local vector drawings in the legacy pin coordinate frames', async t => {
  const {request,close}=await start();
  t.after(close);
  assert.deepEqual(sections.filter(s=>s.kind==='deck').map(s=>s.id),Array.from({length:11},(_,i)=>'deck-'+(i+1)));
  assert.equal(sections.length,15);
  for(const s of sections){
    assert.equal(s.src,'plans/assets/'+s.id+'.svg');
    const response=await request('/data/'+s.src,200);
    assert.match(response.headers.get('content-type'),/^image\/svg\+xml/);
    const svg=await response.text();
    assert.ok(svg.includes('viewBox="0 0 '+s.width+' '+s.height+'"'),s.id);
    assert.match(svg,/<path data-layer=/);
    assert.doesNotMatch(svg,/<(?:image|script|foreignObject)\b|data:image|\.webp/i);
  }
});

test('shared equipment notes and independent pins survive restart and move linked jobs only',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'inishmore-plans-'));
  const dbPath=path.join(dir,'plans.db');
  let host=await start({dbPath});
  t.after(async()=>{await host.close();await rm(dir,{recursive:true,force:true});});
  const api=(...args)=>host.json(...args);
  const catalog=await api('/api/ship/catalog',200);
  const room=catalog.locations.find(l=>l.name==='Pump room · Deck 1');
  const pin={sectionId:'deck-7',x:0.21,y:0.57};
  const moved={sectionId:'deck-8',x:0,y:1};
  const {equipment}=await api('/api/ship/equipment',201,{method:'POST',body:{
    name:'Test fitting',locationId:room.id,planPin:pin,notes:'First line\r\nNext line'
  }});
  const pathEq='/api/ship/equipment/'+equipment.id;
  const patch=(status,fields)=>api(pathEq,status,{method:'PATCH',body:{revision:1,...fields}});
  const {workbooks}=await api('/api/workbooks',200);
  const create=async(title,planPin)=> (await api('/api/entries',201,{method:'POST',body:{
    tabId:workbooks[0].tabs[0].id,date:'2026-01-15',title,type:'job',
    equipmentId:equipment.id,locationId:room.id,planPin
  }})).entry.id;
  const follows=await create('Inspect',null);
  const fixed=await create('Stationary',pin);
  const jobPoint=async id=>{
    const {sectionId,x,y}=(await api('/api/ship/pins',200)).pins.find(p=>p.entryId===id);
    return {sectionId,x,y};
  };
  assert.deepEqual(await jobPoint(follows),pin);
  await patch(400,{planPin:{...pin,x:1.1}});
  await patch(400,{planPin:{...pin,sectionId:'deck-12'}});
  await patch(400,{notes:123});
  await patch(200,{planPin:moved});
  await patch(409,{notes:'stale'});
  await host.close();
  host=await start({dbPath});
  const after=await api('/api/ship/catalog',200);
  const saved=after.equipment.find(e=>e.id===equipment.id);
  assert.equal(saved.notes,'First line\nNext line');
  assert.deepEqual(saved.planPin,moved);
  assert.deepEqual(after.locations.find(l=>l.id===room.id),room);
  assert.deepEqual(await jobPoint(follows),moved);
  assert.deepEqual(await jobPoint(fixed),pin);
  await patch(200,{revision:saved.revision,planPin:null});
  assert.deepEqual(await jobPoint(follows),{sectionId:room.sectionId,x:room.x,y:room.y});
  await api('/api/ship/locations/'+room.id,200,{method:'PATCH',body:{revision:room.revision,x:null,y:null,notes:'Cleared by crew'}});
  await host.close();
  host=await start({dbPath});
  const cleared=(await api('/api/ship/catalog',200)).locations.find(l=>l.id===room.id);
  assert.equal(cleared.x,null);
  assert.equal(cleared.notes,'Cleared by crew');
});

test('legacy catalogues keep crew positions and gain editable GA references',()=>{
  const {DatabaseSync}=require('node:sqlite');
  const {createShipCatalog}=require('../app/server/ship-catalog');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`
      CREATE TABLE ios_ship_locations(id INTEGER PRIMARY KEY, source_key TEXT UNIQUE,
        name TEXT NOT NULL,section_id TEXT,x REAL,y REAL,revision INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE ios_ship_equipment(id INTEGER PRIMARY KEY, source_key TEXT UNIQUE,
        name TEXT NOT NULL,category TEXT NOT NULL,location_id INTEGER,revision INTEGER NOT NULL DEFAULT 1,
        active INTEGER NOT NULL DEFAULT 1,source_state TEXT);
      INSERT INTO ios_ship_locations VALUES(41,'ga-1-pump-room','Pump room · Deck 1','deck-1',NULL,NULL,1);
      INSERT INTO ios_ship_locations VALUES(42,'ga-1-aft-engine-room','Crew label','deck-1',0.3,0.6,2);
      INSERT INTO ios_ship_equipment VALUES(43,NULL,'Custom fitting','Other',42,3,1,NULL);
    `);
    createShipCatalog(db);
    const reference=db.prepare('SELECT * FROM ios_ship_locations WHERE id=41').get();
    assert.ok(reference.x>0 && reference.x<1 && reference.y>0 && reference.y<1);
    assert.equal(reference.revision,2);
    const local=db.prepare('SELECT * FROM ios_ship_locations WHERE id=42').get();
    assert.deepEqual([local.name,local.x,local.y,local.revision],['Crew label',0.3,0.6,2]);
    const item=db.prepare('SELECT * FROM ios_ship_equipment WHERE id=43').get();
    assert.deepEqual([item.location_id,item.plan_pin,item.notes,item.revision],[42,null,'',3]);
  }finally{db.close();}
});

test('only a same-origin local dashboard can ask the supervisor for a check', async t => {
  let checks = 0;
  const updates = {state:'current',canForce:false};
  const {request,port,close} = await start({updates,requestUpdate:()=>{ checks++; }});
  t.after(close);
  const route = '/api/updates/check';
  const headers = {origin:'http://127.0.0.1:'+port, 'x-inishmore-update':'check'};
  const post = (expected,values=headers) => request(route,expected,{method:'POST',headers:values});
  await request(route,405);
  await post(409);
  updates.canForce = true;
  await post(403,{origin:headers.origin});
  await post(403,{'x-inishmore-update':'check'});
  await post(403,{...headers,origin:'http://example.invalid'});
  await post(403,{...headers,'sec-fetch-site':'cross-site'});
  assert.equal(checks,0);
  await post(202);
  await post(409);
  assert.equal(checks,1);
});
