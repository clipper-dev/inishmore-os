'use strict';
const error = (status, message) => Object.assign(new Error(message), {status});
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const validText = (s,max) => typeof s === 'string' && s.length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s);
function validate(r) {
  if (!plain(r) || !Array.isArray(r.shifts) || r.shifts.length!==4 || !Array.isArray(r.crew) || r.crew.length>750)
    throw error(400,'Use four shifts and up to 750 crew records.');
  const shifts=new Set(), ids=new Set();
  for(const s of r.shifts) {
    if (!plain(s) || !/^[1-4]$/.test(s.id) || typeof s.id!=='string' || shifts.has(s.id) ||
        !validText(s.name,80) || !s.name.trim() || !/^#[0-9a-f]{6}$/i.test(s.color)) throw error(400,'Check the shift names and colours.');
    shifts.add(s.id);
  }
  for(const c of r.crew) {
    if (!plain(c) || typeof c.id!=='string' || !/^[\w-]{1,100}$/.test(c.id) || ids.has(c.id) ||
      (!shifts.has(c.shiftId) && c.shiftId!=='') || !validText(c.name,240) || !validText(c.position,160) ||
      !validText(c.note,3000) || typeof c.officer!=='boolean' || (!c.name.trim()&&!c.position.trim()&&!c.note.trim()))
      throw error(400,'Check the crew names, positions and assigned shifts.');
    ids.add(c.id);
  }
}
function crewRoster(db) {
  db.exec('CREATE TABLE IF NOT EXISTS ios_crew_roster(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, payload TEXT NOT NULL)');
  const get=db.prepare('SELECT revision,payload FROM ios_crew_roster WHERE id=1');
  const put=db.prepare('INSERT INTO ios_crew_roster(id,revision,payload) VALUES(1,1,?) ON CONFLICT(id) DO UPDATE SET revision=revision+1,payload=excluded.payload WHERE revision=?');
  function current(){const row=get.get();return row?{revision:row.revision,roster:JSON.parse(row.payload)}:{revision:0,roster:null};}
  return async(req,res,url,{sendJson,readJson})=>{
    if(url.pathname!=='/api/crew-roster')return false;
    if(req.method==='GET')sendJson(res,200,current());
    else if(req.method==='PUT'){
      const body=await readJson(req);
      if(!plain(body)||!Number.isSafeInteger(body.revision)||body.revision<0)throw error(400,'The roster revision is missing.');
      validate(body.roster);
      if ((get.get()?.revision??0)!==body.revision || !put.run(JSON.stringify(body.roster),body.revision).changes){
        sendJson(res,409,{error:'Another officer has saved the roster. Review the latest version before saving.',...current()});
      }else sendJson(res,200,current());
    }else{res.setHeader('Allow','GET, PUT');throw error(405,'Method not allowed.');}
    return true;
  };
}
module.exports={crewRoster};
