'use strict';

const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { dirname } = require('node:path');

const {details,detailFields,description,migrateV1,linkedRecordsExist,listPlanPins} = require('./log-details');

const types = ['todo', 'job'];
const priorities = ['low', 'normal', 'high', 'urgent'];
const progressStates = ['planned', 'in-progress', 'blocked', 'done'];
const entryFields = ['tabId', 'date', 'type', 'title', 'notes', 'priority', 'progress', ...detailFields];

function problem(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function positiveId(value, label = 'ID') {
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < 1) throw problem(400, 'Invalid ' + label + '.');
  return value;
}

function validateObject(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw problem(400, 'Send a JSON object.');
  const extra = Object.keys(body).find(key => !allowed.includes(key));
  if (extra !== undefined) throw problem(400, 'Unknown field: ' + extra + '.');
}

function oneLine(value, label, max) {
  if (typeof value !== 'string') throw problem(400, label + ' is required.');
  const text = value.trim().normalize('NFC');
  if (!text || text.length > max || /[\x00-\x1f\x7f]/.test(text))
    throw problem(400, label + ' must contain 1–' + max + ' characters on one line.');
  return text;
}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000'))
    throw problem(400, 'Enter a date in YYYY-MM-DD format.');
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw problem(400, 'Enter a valid calendar date.');
  return value;
}

function choice(value, options, label) {
  if (!options.includes(value)) throw problem(400, 'Invalid ' + label + '.');
  return value;
}

function entryValues(body, creating) {
  validateObject(body, creating ? entryFields : [...entryFields, 'revision']);
  const fields = {};
  const has = key => creating || Object.hasOwn(body, key);
  if (has('tabId')) fields.tabId = positiveId(body.tabId, 'tab ID');
  if (has('date')) fields.date = calendarDate(body.date);
  if (has('type')) fields.type = choice(body.type, types, 'entry type');
  if (has('title')) fields.title = oneLine(body.title, 'Title', 240);
  if (has('notes')) fields.notes = description(Object.hasOwn(body,'notes') ? body.notes : '', 'Notes');
  if (has('priority')) fields.priority = choice(creating && !Object.hasOwn(body, 'priority') ? 'normal' : body.priority, priorities, 'priority');
  if (has('progress')) fields.progress = choice(creating && !Object.hasOwn(body, 'progress') ? 'planned' : body.progress, progressStates, 'progress');
  return {...fields,...details(body)};
}

function createLogStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);

  // Synchronous transactions keep each revision check and its write together.
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS co_schema(version INTEGER PRIMARY KEY) STRICT;
        INSERT OR IGNORE INTO co_schema(version) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM co_schema);
      `);
      const versions = db.prepare('SELECT version FROM co_schema').all();
      if (versions.length !== 1 || ![1,2].includes(versions[0].version))
        throw new Error('The Chief Officer log database has an unsupported schema version.');
      db.exec(`
        CREATE TABLE IF NOT EXISTS co_workbooks (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS co_tabs (
          id INTEGER PRIMARY KEY, workbook_id INTEGER NOT NULL REFERENCES co_workbooks(id),
          name TEXT NOT NULL, name_key TEXT NOT NULL, UNIQUE(workbook_id, name_key)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS co_entries (
          id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES co_tabs(id), date TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('todo','job')), title TEXT NOT NULL, notes TEXT NOT NULL,
          priority TEXT NOT NULL CHECK(priority IN ('low','normal','high','urgent')),
          progress TEXT NOT NULL CHECK(progress IN ('planned','in-progress','blocked','done')),
          revision INTEGER NOT NULL CHECK(revision>=1), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS co_entries_tab_date ON co_entries(tab_id,date DESC,id DESC);
        -- Old databases use INTEGER PRIMARY KEY without AUTOINCREMENT.
        -- Reserve deleted IDs so stale links and retried requests stay safe.
        CREATE TABLE IF NOT EXISTS co_deleted_ids (id INTEGER PRIMARY KEY) STRICT;
        CREATE TABLE IF NOT EXISTS co_create_requests (
          scope TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, resource_id INTEGER NOT NULL,
          PRIMARY KEY(scope, request_key)
        ) STRICT;
      `);
      if (versions[0].version===1) migrateV1(db);
      if (!db.prepare('SELECT 1 FROM co_workbooks LIMIT 1').get()) {
        const {lastInsertRowid} = db.prepare('INSERT INTO co_workbooks(name,name_key) VALUES(?,?)')
          .run('Deck department', 'deck department');
        db.prepare('INSERT INTO co_tabs(workbook_id,name,name_key) VALUES(?,?,?)').run(lastInsertRowid, 'General', 'general');
      }
    });
  } catch (error) {
    db.close();
    throw error;
  }

  let attachments = null;
  function withAttachments(rows) {
    const byId = attachments && rows.length ? attachments.metadataForEntries(rows.map(row => row.id)) : new Map();
    return rows.map(row => ({...row, checklist:JSON.parse(row.checklist), planPin:row.planPin ? JSON.parse(row.planPin) : null,
      attachments: byId.get(row.id) || []}));
  }

  const entrySelect = `SELECT e.id,e.tab_id AS tabId,t.workbook_id AS workbookId,e.date,e.type,e.title,e.notes,e.priority,e.progress,
      e.extra_description AS extraDescription,e.checklist,e.equipment_id AS equipmentId,e.location_id AS locationId,e.plan_pin AS planPin,
      e.revision,e.created_at AS createdAt,e.updated_at AS updatedAt FROM co_entries e JOIN co_tabs t ON t.id=e.tab_id`;
  const equipmentJobs=db.prepare(`SELECT e.id,e.title,e.date,e.progress,e.priority,t.name AS tab,w.name AS workbook
    FROM co_entries e JOIN co_tabs t ON t.id=e.tab_id JOIN co_workbooks w ON w.id=t.workbook_id
    WHERE e.type='job' AND e.equipment_id=? AND t.archived=0 AND w.archived=0
    ORDER BY e.progress='done',e.date DESC,e.id DESC`);
  const getRawEntry = db.prepare(entrySelect + ' WHERE e.id=?');
  const tabSelect='SELECT id,workbook_id AS workbookId,name,position,archived,revision FROM co_tabs';
  const bookSelect='SELECT id,name,position,archived,revision FROM co_workbooks';
  const tabRow = db.prepare(tabSelect+' WHERE id=?');
  const bookRow = db.prepare(bookSelect+' WHERE id=?');
  const bookTabs = db.prepare(tabSelect+' WHERE workbook_id=? ORDER BY position,id');
  const asGrouping = row => ({...row,archived:Boolean(row.archived)});

  function getEntry(id) {
    const row = getRawEntry.get(id);
    if (!row) throw problem(404, 'This log entry could not be found.');
    return withAttachments([row])[0];
  }
  function getTab(id) {
    const row = tabRow.get(id);
    if (!row) throw problem(404, 'This tab could not be found.');
    return asGrouping(row);
  }
  function getWorkbook(id) {
    const row = bookRow.get(id);
    if (!row) throw problem(404, 'This workbook could not be found.');
    return {...asGrouping(row),tabs:bookTabs.all(id).map(asGrouping)};
  }
  function catalog(includeArchived=false) {
    const where=includeArchived ? '' : ' WHERE archived=0';
    const books = new Map(db.prepare(bookSelect+where+' ORDER BY position,id').all()
      .map(book => [book.id, {...asGrouping(book), tabs: []}]));
    const tabs = db.prepare(tabSelect+where+' ORDER BY position,id').all();
    for (const tab of tabs) books.get(tab.workbookId)?.tabs.push(asGrouping(tab));
    return [...books.values()];
  }
  function activeTab(id) {
    const tab=getTab(id);
    if (tab.archived || bookRow.get(tab.workbookId).archived) throw problem(409,'Restore this workbook or tab before editing its entries.');
  }
  function listEntries(scope, id, includeArchived=false) {
    let rows;
    if (scope === 'tabId') {
      getTab(id);
      rows = db.prepare(entrySelect + ' WHERE e.tab_id=? ORDER BY e.date DESC,e.id DESC').all(id);
    } else {
      if (!bookRow.get(id)) throw problem(404, 'This workbook could not be found.');
      rows = db.prepare(entrySelect + ' WHERE t.workbook_id=?'+(includeArchived?'':' AND t.archived=0')+' ORDER BY e.date DESC,e.id DESC').all(id);
    }
    return withAttachments(rows);
  }

  function createOnce(scope, key, values, insert) {
    if (key !== undefined && (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)))
      throw problem(400, 'Invalid Idempotency-Key header.');
    const fingerprint = key ? createHash('sha256').update(JSON.stringify(values)).digest('hex') : null;
    return transaction(() => {
      if (key) {
        const known = db.prepare('SELECT fingerprint,resource_id AS id FROM co_create_requests WHERE scope=? AND request_key=?').get(scope, key);
        if (known) {
          if (known.fingerprint !== fingerprint) throw problem(409, 'This request key was already used with different content.');
          return {id: known.id, created: false};
        }
      }
      const id = Number(insert());
      if (key) db.prepare('INSERT INTO co_create_requests(scope,request_key,fingerprint,resource_id) VALUES(?,?,?,?)')
        .run(scope, key, fingerprint, id);
      return {id, created: true};
    });
  }

  function assertNameFree(kind, name, workbookId, exceptId=0) {
    const key = name.toLowerCase();
    const exists = kind === 'workbook'
      ? db.prepare('SELECT id FROM co_workbooks WHERE name_key=? AND id<>?').get(key, exceptId)
      : db.prepare('SELECT id FROM co_tabs WHERE workbook_id=? AND name_key=? AND id<>?').get(workbookId, key, exceptId);
    if (exists) throw problem(409, kind === 'workbook' ? 'A workbook already uses this name.' : 'This workbook already has a tab with that name.');
  }
  function createWorkbook(body, key) {
    validateObject(body, ['name']);
    const name = oneLine(body.name, 'Workbook name', 100);
    const result = createOnce('workbooks', key, {name}, () => {
      assertNameFree('workbook', name);
      const id = db.prepare('INSERT INTO co_workbooks(name,name_key,position) SELECT ?,?,COALESCE(MAX(position),0)+1 FROM co_workbooks').run(name, name.toLowerCase()).lastInsertRowid;
      db.prepare('INSERT INTO co_tabs(workbook_id,name,name_key) VALUES(?,?,?)').run(id,'General','general');
      return id;
    });
    return {created: result.created, workbook: getWorkbook(result.id)};
  }
  function createTab(workbookId, body, key) {
    validateObject(body, ['name']);
    const name = oneLine(body.name, 'Tab name', 100);
    const result = createOnce('tabs/' + workbookId, key, {name}, () => {
      if (getWorkbook(workbookId).archived) throw problem(409,'Restore the workbook before adding a tab.');
      assertNameFree('tab', name, workbookId);
      return db.prepare('INSERT INTO co_tabs(workbook_id,name,name_key,position) SELECT ?,?,?,COALESCE(MAX(position),0)+1 FROM co_tabs WHERE workbook_id=?')
        .run(workbookId,name,name.toLowerCase(),workbookId).lastInsertRowid;
    });
    return {created: result.created, tab: getTab(result.id)};
  }
  function rename(kind,id,body) {
    validateObject(body,['name','previousName','revision','archived','move']);
    const legacy = Object.hasOwn(body,'previousName') && !Object.hasOwn(body,'revision');
    if (legacy) validateObject(body,['name','previousName']);
    else {
      positiveId(body.revision,'revision');
      if (!['name','archived','move'].some(k=>Object.hasOwn(body,k))) throw problem(400,'Choose a setting to change.');
      if (Object.hasOwn(body,'archived') && typeof body.archived!=='boolean') throw problem(400,'Choose an archive state.');
      if (Object.hasOwn(body,'move') && !['up','down'].includes(body.move)) throw problem(400,'Choose a move direction.');
    }
    const name = legacy || Object.hasOwn(body,'name') ? oneLine(body.name,'Name',100) : null;
    const previous = legacy ? oneLine(body.previousName,'Previous name',100) : null;
    return transaction(() => {
      const workbook = kind === 'workbook', table = workbook?'co_workbooks':'co_tabs';
      const read = workbook ? getWorkbook : getTab;
      const current = read(id);
      if ((legacy && current.name!==previous) || (!legacy && current.revision!==Number(body.revision)))
        throw problem(409,'Another user changed this '+kind+'. Refresh the list and try again.');
      const siblings = workbook ? catalog() : getWorkbook(current.workbookId).tabs.filter(t=>!t.archived);
      if (!workbook && bookRow.get(current.workbookId).archived) throw problem(409,'Restore the workbook before changing its tabs.');
      const archived = body.archived ?? current.archived;
      if (archived && !current.archived && siblings.length===1) throw problem(409,'Keep at least one active '+kind+'.');
      if (name && name!==current.name) assertNameFree(kind,name,current.workbookId,id);
      let position = current.position;
      if (body.move) {
        if (archived || current.archived) throw problem(400,'Move an active '+kind+'.');
        const at=siblings.findIndex(s=>s.id===id);
        const other=siblings[at+(body.move==='up'?-1:1)];
        if (!other) throw problem(409,'This '+kind+' is already at that end of the list.');
        db.prepare('UPDATE '+table+' SET position=?,revision=revision+1 WHERE id=?').run(position,other.id);
        position=other.position;
      }
      if (position!==current.position || archived!==current.archived || (name && name!==current.name))
        db.prepare('UPDATE '+table+' SET name=?,name_key=?,archived=?,position=?,revision=revision+1 WHERE id=?')
          .run(name??current.name,(name??current.name).toLowerCase(),Number(archived),position,id);
      return read(id);
    });
  }
  function createEntry(body,key) {
    const values = entryValues(body,true);
    // Keep the original request fingerprint when new optional fields use defaults.
    const fingerprint={...values};
    if (!fingerprint.extraDescription) delete fingerprint.extraDescription;
    if (!fingerprint.checklist?.length) delete fingerprint.checklist;
    for (const key of ['locationId','equipmentId','planPin']) if (fingerprint[key]==null) delete fingerprint[key];
    const result = createOnce('entries', key, fingerprint, () => {
      activeTab(values.tabId);
      linkedRecordsExist(db,values);
      const now = new Date().toISOString();
      const nextId = db.prepare(`SELECT max(
        coalesce((SELECT max(id) FROM co_entries),0),
        coalesce((SELECT max(id) FROM co_deleted_ids),0)
      ) + 1 AS id`).get().id;
      return db.prepare(`INSERT INTO co_entries(id,tab_id,date,type,title,notes,priority,progress,revision,created_at,updated_at,
          extra_description,checklist,equipment_id,location_id,plan_pin) VALUES(?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)`)
        .run(nextId,values.tabId,values.date,values.type,values.title,values.notes,values.priority,values.progress,now,now,
          values.extraDescription??'',JSON.stringify(values.checklist??[]),values.equipmentId??null,values.locationId??null,
          values.planPin ? JSON.stringify(values.planPin) : null).lastInsertRowid;
    });
    return {created: result.created, entry: getEntry(result.id)};
  }
  function deleteEntry(id,body) {
    validateObject(body,['revision','attachmentIds']);
    const revision = positiveId(body.revision,'entry revision');
    const ids = body.attachmentIds ?? [];
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw problem(400,'Invalid attachment list.');
    return transaction(() => {
      const current = getEntry(id);
      activeTab(current.tabId);
      // Uploads and removals are separate requests and do not bump revision.
      if (revision !== current.revision || ids.length !== current.attachments.length ||
          current.attachments.some((file,i) => file.id !== ids[i])) {
        const error = problem(409,'This entry or its attachments changed. Review the saved version before deleting.');
        error.current = current;
        throw error;
      }
      db.prepare('INSERT INTO co_deleted_ids(id) VALUES(?)').run(id);
      db.prepare('DELETE FROM co_entries WHERE id=?').run(id); // Cascades to the entry's attachments.
    });
  }
  function updateEntry(id,body) {
    const changed = entryValues(body,false);
    const revision = positiveId(body.revision,'entry revision');
    if (!Object.keys(changed).length) throw problem(400, 'Select an entry field to update.');
    return transaction(() => {
      const entry = getRawEntry.get(id);
      if (!entry) throw problem(404, 'This log entry could not be found.');
      if (entry.revision !== revision) {
        const error = problem(409, 'Another user updated this entry. Review the current entry before saving.');
        error.current = getEntry(id);
        throw error;
      }
      activeTab(entry.tabId);
      if (changed.tabId !== undefined && changed.tabId !== entry.tabId) activeTab(changed.tabId);
      linkedRecordsExist(db,changed);
      if (Object.hasOwn(changed,'checklist')) changed.checklist=JSON.stringify(changed.checklist);
      if (changed.planPin) changed.planPin=JSON.stringify(changed.planPin);
      if (Object.keys(changed).some(key => changed[key] !== entry[key])) {
        const next = {...entry,...changed};
        db.prepare(`UPDATE co_entries SET tab_id=?,date=?,type=?,title=?,notes=?,priority=?,progress=?,extra_description=?,checklist=?,
          equipment_id=?,location_id=?,plan_pin=?,revision=revision+1,updated_at=? WHERE id=?`).run(next.tabId,next.date,next.type,next.title,
          next.notes,next.priority,next.progress,next.extraDescription,next.checklist,next.equipmentId,next.locationId,next.planPin,new Date().toISOString(),id);
      }
      return getEntry(id);
    });
  }

  return {db, close: () => db.close(), setAttachments: a => { attachments = a; }, requireEntry: getEntry, getEntry,
    catalog, listEntries, listEquipmentJobs:id=>equipmentJobs.all(id), listPlanPins:()=>listPlanPins(db), createWorkbook, createTab, rename, createEntry, updateEntry, deleteEntry, transaction};
}

async function routeLog(req,res,url,store,{readJson,sendJson}) {
  const path = url.pathname;
  const key = req.headers['idempotency-key'];
  function methods(allowed) {
    if (!allowed.includes(req.method)) {
      res.setHeader('Allow', allowed.join(', '));
      throw problem(405, 'Method not allowed.');
    }
  }
  function created(result) {
    const {created: inserted,...payload} = result;
    sendJson(res, inserted ? 201 : 200, payload);
  }
  if (path === '/api/workbooks') {
    methods(['GET','POST']);
    if (req.method === 'GET') sendJson(res,200,{workbooks:store.catalog(url.searchParams.get('includeArchived')==='1')});
    else created(store.createWorkbook(await readJson(req), key));
    return true;
  }
  const tabList = /^\/api\/workbooks\/([^/]+)\/tabs$/.exec(path);
  if (tabList) {
    methods(['POST']);
    created(store.createTab(positiveId(tabList[1]),await readJson(req),key));
    return true;
  }
  const grouping = /^\/api\/(workbooks|tabs)\/([^/]+)$/.exec(path);
  if (grouping) {
    methods(['PATCH']);
    const kind = grouping[1] === 'workbooks' ? 'workbook' : 'tab';
    sendJson(res,200,{[kind]:store.rename(kind,positiveId(grouping[2]),await readJson(req))});
    return true;
  }
  if (path === '/api/entries') {
    methods(['GET','POST']);
    if (req.method === 'POST') created(store.createEntry(await readJson(req),key));
    else {
      const scope = ['tabId','workbookId'].filter(k => url.searchParams.has(k));
      if (scope.length !== 1 || url.searchParams.getAll(scope[0]).length !== 1)
        throw problem(400, 'Choose one workbookId or one tabId.');
      sendJson(res,200,{entries:store.listEntries(scope[0], positiveId(url.searchParams.get(scope[0])),url.searchParams.get('includeArchived')==='1')});
    }
    return true;
  }
  const entry = /^\/api\/entries\/([^/]+)$/.exec(path);
  if (entry) {
    methods(['GET','PATCH','DELETE']);
    const id = positiveId(entry[1]);
    if (req.method === 'GET') sendJson(res,200,{entry:store.getEntry(id)});
    else {
      try {
        const body = await readJson(req);
        if (req.method === 'DELETE') {
          store.deleteEntry(id,body);
          res.writeHead(204);
          res.end();
        } else sendJson(res,200,{entry:store.updateEntry(id,body)});
      }
      catch(error) {
        if (!error.current || error.status !== 409) throw error;
        sendJson(res,409,{error:error.message,current:error.current});
      }
    }
    return true;
  }
  return false;
}

module.exports = {createLogStore,routeLog};
