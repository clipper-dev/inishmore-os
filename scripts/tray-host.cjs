'use strict';
// Own the server while the graphical launcher holds stdin open. All processes
// in the normal ZIP launch path use pipes and run without a Windows console.
const {execFile, spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {createInterface} = require('node:readline');
const {once} = require('node:events');
const {promisify} = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(__dirname);
const auto = process.env.INISHMORE_SKIP_UPDATE !== '1' && !fs.existsSync(path.join(root,'.git'));
const key = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0,16).toUpperCase();
const cache = path.join(process.env.LOCALAPPDATA || root, 'InishmoreOS','updates',key);
const history = path.join(cache,'updates.log');
const pointer = path.join(cache,'active');
const sha = /^[a-f0-9]{40}$/;
const status = {running:'',main:'',checkedAt:'',appliedAt:''};
let host, ready, verified = '', timer, checking = false, closing = false, worker;
const now = () => new Date().toISOString();
const appPath = id => path.join(id ? path.join(cache,id) : root, 'app');

function report(state, message) {
  Object.assign(status, {state, message, time:now()});
  const data = JSON.stringify(status)+'\n';
  if (host?.stdin.writable) host.stdin.write(data);
  if (auto && state !== 'checking') {
    try {
      if (fs.statSync(history,{throwIfNoEntry:false})?.size > 1048576) fs.truncateSync(history);
      fs.appendFileSync(history,data);
    } catch { /* An unavailable log should not prevent startup. */ }
  }
  process.stdout.write(JSON.stringify({...status, ...ready, auto,
    history:auto ? history : '', canCheck:auto && !['checking','restarting','error','existing'].includes(state)})+'\n');
}

async function stop() {
  const child = host;
  host = null;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child,'close').catch(()=>{});
  const timeout = setTimeout(()=>child.kill(),5000);
  child.stdin.end();
  await exited;
  clearTimeout(timeout);
}

async function start(id) {
  const folder = appPath(id);
  const {version} = JSON.parse(fs.readFileSync(path.join(folder,'version.json'),'utf8'));
  const child = host = spawn(process.execPath,[path.join(folder,'server.js'),'--supervised'],
    {windowsHide:true,stdio:'pipe',cwd:root});
  child.stdin.on('error',()=>{});
  let error = '';
  child.stderr.on('data',data=>{error = (error+data).slice(-600);});
  const lines = createInterface({input:child.stdout});
  let started = false;
  const record = await new Promise((resolve,reject)=>{
    const deadline = setTimeout(()=>child.kill(),45000);
    child.once('error',reject);
    child.once('close',()=>{
      clearTimeout(deadline);
      const failure = new Error(error.trim() || 'The host stopped unexpectedly.');
      if (!started) reject(failure);
      else if (host === child && !closing) fatal(failure);
    });
    lines.on('line',line=>{
      if (started) return;
      let info;
      try { info = JSON.parse(line); } catch { return; }
      if (!['running','existing'].includes(info.state)) return;
      clearTimeout(deadline);
      started = true;
      resolve(info);
    });
  });
  if (closing) return false;
  ready = {version, url:record.url, lan:(record.lan||[]).join('   '), database:record.database};
  if (record.state === 'existing') {
    host = null;
    report('existing','Another launcher already owns this host.');
    return false;
  }
  if (id) fs.writeFileSync(pointer,id);
  status.running = verified = id;
  return true;
}

// An extracted release can be newer than the upstream branch. Keep checking
// main and apply same-version fixes, but do not replace it with an older ZIP.
function version(id) {
  const text = JSON.parse(fs.readFileSync(path.join(appPath(id),'version.json'),'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(text)) throw Error('Invalid application version');
  return text;
}
function older(id) {
  return version(id).localeCompare(version(''), 'en', {numeric:true}) < 0;
}

async function install(id) {
  const previous = status.running;
  report('restarting','Restarting with '+id.slice(0,8)+'…');
  await stop();
  if (closing) return;
  try {
    if (!await start(id)) return;
  } catch {
    await stop();
    if (closing || !await start(previous)) return;
    report('rollback','Update failed to start. Previous app restored.');
    return;
  }
  status.appliedAt = now();
  report('applied','Installed '+id.slice(0,8)+' and restarted the host.');
}

async function check() {
  if (closing || !auto || checking || !ready || !host) return;
  clearTimeout(timer);
  checking = true;
  report('checking','Checking GitHub main…');
  try {
    let result;
    try {
      const job = promisify(execFile)(process.execPath,
        [path.join(__dirname,'stage-update.cjs'),cache,verified,status.running], {windowsHide:true});
      worker = job.child;
      result = JSON.parse((await job).stdout);
      if (!sha.test(result.head) || typeof result.changed !== 'boolean') throw Error();
    } catch {
      status.checkedAt = now();
      if (!closing) report('failed','Check failed. Retrying in five minutes.');
      return;
    } finally { worker = null; }
    if (closing) return;
    status.checkedAt = now();
    status.main = result.head;
    if (result.changed && older(result.head)) {
      report('ahead','Main '+result.head.slice(0,8)+' is older than this installation.');
    } else if (result.changed) await install(result.head);
    else {
      verified = result.head;
      report('current','App matches main '+verified.slice(0,8)+'.');
    }
  } catch (error) {
    if (host) report('failed','Cannot verify the release. Retrying in five minutes.');
    else await fatal(error);
  }
  finally {
    checking = false;
    if (!closing && host) timer = setTimeout(check,300000);
  }
}

async function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  worker?.kill();
  await stop();
  process.exit();
}
async function fatal(error) {
  if (closing) return;
  report('error',error.message);
  await shutdown();
}

async function launch() {
  let id = '';
  if (auto) {
    fs.mkdirSync(cache,{recursive:true});
    if (fs.existsSync(pointer)) {
      const saved = fs.readFileSync(pointer,'utf8').trim();
      if (sha.test(saved) && fs.existsSync(path.join(appPath(saved),'server.js')) && !older(saved)) id = saved;
    }
  }
  if (!await start(id)) return;
  if (auto) await check();
  else report('manual','Automatic updates off for this launch.');
}
const commands = createInterface({input:process.stdin});
commands.on('line',line=>{
  if (line === 'check') check();
  if (line === 'stop') shutdown();
});
commands.on('close',shutdown);
process.stdout.on('error',shutdown);
process.stdin.on('error',shutdown);
launch().catch(fatal);
