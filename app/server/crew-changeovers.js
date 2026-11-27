'use strict';
const draft = require('../web/data/crew-shift-draft');
const validDuty = value => ['home','day','night'].includes(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value, max) => typeof value === 'string' && value.length <= max;
const validHours = hours => Array.isArray(hours) && hours.length === 3 && hours.every(h => string(h,180));
const checkedId = id => /^[\w-]{1,100}$/.test(id) && !['constructor','prototype','__proto__'].includes(id);
const invalid = message => { throw Object.assign(new Error(message),{status:400}); };
const sections = ['Off signers','Changes','On signers','Officers and petty officers'];

function validate(value,date) {
  if (!object(value) || !object(value.plan) || !object(value.patterns)) invalid('Include a plan and working-hour patterns.');
  const {assignments,peopleOverrides,watch} = value.plan;
  if (!object(assignments) || Object.keys(assignments).length !== 4 ||
      !['1','2','3','4'].every(id => validDuty(assignments[id]?.from) && validDuty(assignments[id]?.to)) ||
      !['','DAY','NIGHT'].includes(watch)) invalid('Check the duties for all four shifts and the selected watch.');
  if (!object(peopleOverrides) || Object.keys(peopleOverrides).length > 750) invalid('Check the individual duty changes.');
  for (const [id,entry] of Object.entries(peopleOverrides)) {
    if (!checkedId(id) || !object(entry) || !['from','to'].every(key => entry[key]===undefined || entry[key]==='' || validDuty(entry[key])) ||
        (entry.exclude!==undefined && typeof entry.exclude!=='boolean') || (entry.hours!==undefined && !validHours(entry.hours)))
      invalid('Check the individual duties and working hours.');
  }
  for (const [key,hours] of Object.entries(value.patterns)) {
    if (!/^(day|night|home)>(day|night|home)$/.test(key) || !validHours(hours)) invalid('Check the working-hour patterns.');
  }
  const report = value.report;
  if (report===null) return;
  if (!object(report) || report.date!==date || !['title','dayHours','nightHours'].every(k => string(report[k],180)) ||
      !['','DAY','NIGHT'].includes(report.watch) || !Array.isArray(report.groups) || report.groups.length!==4 ||
      !Array.isArray(report.offsets) || report.offsets.length!==3 || !report.offsets.every(Number.isSafeInteger) ||
      report.offsets[0]>=0 || report.offsets[1]!==0 || report.offsets[2]<=0) invalid('Choose the working sheet for this changeover date.');
  for(const [i,g] of report.groups.entries()) {
    if (!object(g) || sections[i]!==g.name || !Array.isArray(g.rows) || g.rows.length>1600 ||
        !g.rows.every(row => Array.isArray(row) && row.length===7 && row.every(v => string(v,16000)))) invalid('Check the rows in the working sheet.');
  }
  if (report.generation!==undefined && !draft.valid(report.generation,report.groups)) invalid('Check the generated roster details.');
}
function crewChangeovers(db) {
  db.exec('CREATE TABLE IF NOT EXISTS ios_crew_changeovers(date TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL)');
  const get = db.prepare('SELECT revision,payload FROM ios_crew_changeovers WHERE date=?');
  const create = db.prepare('INSERT OR IGNORE INTO ios_crew_changeovers(date,revision,payload) VALUES(?,1,?)');
  const update = db.prepare('UPDATE ios_crew_changeovers SET revision=revision+1,payload=? WHERE date=? AND revision=?');
  function latest(date) {
    const row=get.get(date);
    return row ? {revision:row.revision,changeover:JSON.parse(row.payload)} : {revision:0,changeover:null};
  }
  return async(req,res,url,{readJson,sendJson}) => {
    const match=/^\/api\/crew-changeovers\/(\d{4}-\d\d-\d\d)$/.exec(url.pathname);
    if (!match) return false;
    const date=match[1], time=Date.parse(date+'T00:00:00Z');
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10)!==date) invalid('Invalid changeover date.');
    if (req.method==='GET') sendJson(res,200,latest(date));
    else if (req.method==='PUT') {
      const body=await readJson(req);
      if (!object(body) || !Number.isSafeInteger(body.revision) || body.revision<0) invalid('The changeover revision is missing.');
      validate(body.changeover,date);
      const payload=JSON.stringify(body.changeover), revision=body.revision;
      const result=revision===0 ? create.run(date,payload) : update.run(payload,date,revision);
      if (!result.changes) sendJson(res,409,{error:'Another officer saved this changeover. Open the shared version for this date before saving.',...latest(date)});
      else sendJson(res,200,latest(date));
    } else {
      res.setHeader('Allow','GET, PUT');
      throw Object.assign(new Error('Method not allowed.'),{status:405});
    }
    return true;
  };
}
module.exports={crewChangeovers};
