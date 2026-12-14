'use strict';

const detailFields = ['extraDescription','checklist','equipmentId','locationId','planPin'];
const checklistId = /^[A-Za-z0-9_-]{1,100}$/;
const sectionIds = new Set(require('../web/data/plans/sections').map(section=>section.id));

function invalid(message) {
  throw Object.assign(new Error(message), {status:400});
}
function description(value, label) {
  if (typeof value !== 'string' || value.length > 40000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    invalid(label + ' may contain up to 40,000 characters.');
  return value.replace(/\r\n?/g, '\n');
}
function objectKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
}
function details(body) {
  const values = {};
  if (Object.hasOwn(body,'extraDescription')) values.extraDescription=description(body.extraDescription,'Description');
  if (Object.hasOwn(body,'checklist')) {
    if (!Array.isArray(body.checklist) || body.checklist.length>400) invalid('Use up to 400 checklist items.');
    const ids = new Set();
    values.checklist=body.checklist.map(item=>{
      if (!objectKeys(item,['id','text','done']) || typeof item.id!=='string' || !checklistId.test(item.id) ||
          ids.has(item.id) || typeof item.done!=='boolean') invalid('Each checklist item needs its own ID, text and completion state.');
      const text=typeof item.text==='string' && item.text.trim().normalize('NFC');
      if (!text || text.length>1000 || /[\x00-\x1f\x7f]/.test(text)) invalid('Checklist text must be 1–1,000 characters on one line.');
      ids.add(item.id);
      return {id:item.id,text,done:item.done};
    });
  }
  for (const field of ['equipmentId','locationId']) {
    if (!Object.hasOwn(body,field)) continue;
    const id=body[field];
    if (id!==null && (!Number.isSafeInteger(id) || id<1)) invalid('Choose an existing '+(field==='equipmentId'?'equipment item.':'location.'));
    values[field]=id;
  }
  if (Object.hasOwn(body,'planPin')) {
    const pin=body.planPin;
    if (pin===null) values.planPin=null;
    else {
      if (!objectKeys(pin,['sectionId','x','y']) || typeof pin.sectionId!=='string' || !sectionIds.has(pin.sectionId) ||
          ![pin.x,pin.y].every(n=>Number.isFinite(n) && n>=0 && n<=1)) invalid('Select a point on a ship plan.');
      values.planPin={sectionId:pin.sectionId,x:pin.x,y:pin.y};
    }
  }
  return values;
}

// Upgrading adds fields in-place so job and attachment identifiers, revision
// numbers, and idempotency records all survive the migration.
function migrateV1(db) {
  db.exec(`
    ALTER TABLE co_entries ADD COLUMN extra_description TEXT NOT NULL DEFAULT '';
    ALTER TABLE co_entries ADD COLUMN checklist TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE co_entries ADD COLUMN equipment_id INTEGER;
    ALTER TABLE co_entries ADD COLUMN location_id INTEGER;
    ALTER TABLE co_entries ADD COLUMN plan_pin TEXT;
    ALTER TABLE co_tabs ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE co_tabs ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));
    ALTER TABLE co_tabs ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE co_workbooks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE co_workbooks ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));
    ALTER TABLE co_workbooks ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    UPDATE co_tabs SET position=id;
    UPDATE co_workbooks SET position=id;
    UPDATE co_schema SET version=2;
  `);
}

function linkedRecordsExist(db,values) {
  for (const [key,table,label] of [['equipmentId','ios_ship_equipment','equipment item'],['locationId','ios_ship_locations','location']]) {
    if (values[key]!=null && !db.prepare('SELECT 1 FROM '+table+' WHERE id=?').get(values[key]))
      invalid('The selected '+label+' could not be found.');
  }
}

function listPlanPins(db) {
  // Each location contributes a whole point. Incomplete named locations must
  // not supply a section while a different source supplies the coordinates.
  const rows=db.prepare(`
    SELECT e.id AS entryId,e.title,t.workbook_id AS workbookId,e.tab_id AS tabId,
      e.location_id AS locationId,e.equipment_id AS equipmentId,e.plan_pin AS planPin,
      l.section_id AS ls,l.x AS lx,l.y AS ly,
      eq.plan_pin AS gearPin,eq.location_id AS gearLocationId,
      eqLocation.section_id AS es,eqLocation.x AS ex,eqLocation.y AS ey
    FROM co_entries e
    JOIN co_tabs t ON t.id=e.tab_id
    JOIN co_workbooks w ON w.id=t.workbook_id
    LEFT JOIN ios_ship_locations l ON l.id=e.location_id
    LEFT JOIN ios_ship_equipment eq ON eq.id=e.equipment_id
    LEFT JOIN ios_ship_locations eqLocation ON eqLocation.id=eq.location_id
    WHERE t.archived=0 AND w.archived=0 AND
      (e.plan_pin IS NOT NULL OR eq.plan_pin IS NOT NULL OR l.x IS NOT NULL OR eqLocation.x IS NOT NULL)
    ORDER BY e.date DESC,e.id DESC
  `).all();
  const pins=[];
  for (const {planPin,gearPin,gearLocationId,ls,lx,ly,es,ex,ey,...entry} of rows) {
    const direct=planPin && JSON.parse(planPin);
    const location=ls && lx!=null && ly!=null ? {sectionId:ls,x:lx,y:ly} : null;
    const equipment=es && ex!=null && ey!=null ? {sectionId:es,x:ex,y:ey} : null;
    // A job may override the item's normal location. Otherwise prefer
    // the precise fitting over its enclosing space.
    const override=entry.locationId!==gearLocationId && location;
    const point=direct || override || (gearPin && JSON.parse(gearPin)) || location || equipment;
    if (point) pins.push({...entry,...point});
  }
  return pins;
}
module.exports={details,detailFields,description,migrateV1,linkedRecordsExist,listPlanPins};
