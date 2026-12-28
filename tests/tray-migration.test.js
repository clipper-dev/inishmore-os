'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {EventEmitter} = require('node:events');
const {createHash} = require('node:crypto');
const {migrate} = require('../app/server/launcher-upgrade');
const start = require('../app/launcher/start-tray.cjs');
const cmd = fs.readFileSync(path.join(__dirname,'..','Start-Inishmore.cmd'),'utf8').replace(/\r\n/g,'\n');
const old = cmd.replace('app\\launcher"', 'scripts"')
  .replace('%~dp0scripts\\Launcher-Git.ps1','%SCRIPTS_DIR%\\Launcher-Git.ps1')
  .replace(/if not exist "%INISHMORE_LAUNCHER_NODE%" goto missing_scripts\n.*start-tray.cjs"/,
    'start "" "%PS_EXE%" -NoLogo -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "%PS_SCRIPT%"');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'Deck Share '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const env = {LOCALAPPDATA:path.join(root,'local'), PS_SCRIPT:path.join(root,'scripts','Start-Inishmore.ps1'),
    INISHMORE_LAUNCHER_NODE:path.join(root,'runtime','node.exe')};
  const key = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0,16).toUpperCase();
  const staged = path.join(env.LOCALAPPDATA,'InishmoreOS','updates',key,'7'.repeat(40),'app');
  const entry = path.join(root,'Start-Inishmore.cmd');
  fs.mkdirSync(path.join(root,'app'));
  fs.writeFileSync(entry,old);
  return {root,entry,env,staged};
}

test('migrate the old stock CMD once, preserving its original bytes and the old app', t=>{
  const {root,entry,env,staged} = fixture(t);
  const original = old.replace(/\n/g,'\r\n');
  fs.writeFileSync(entry,original);
  fs.writeFileSync(path.join(root,'app','server.js'),'old app');
  assert.equal(migrate(env,staged),'restart');
  assert.equal(fs.readFileSync(entry,'utf8'),cmd.replace(/\n/g,'\r\n'));
  assert.equal(fs.readFileSync(entry+'.before-tray.bak','utf8'),original);
  assert.equal(fs.readFileSync(path.join(root,'app','server.js'),'utf8'),'old app');
  assert.ok(fs.existsSync(path.join(root,'app','launcher','start-tray.cjs')));
  assert.equal(migrate(env,staged),'restart');
  env.PS_SCRIPT = path.join(root,'app','launcher','Start-Inishmore.ps1');
  assert.equal(migrate(env,staged),undefined);
});

test('leave other launchers, worktrees, modified files and existing assets alone',t=>{
  const {root,entry,env,staged} = fixture(t);
  assert.equal(migrate(env,path.join(root,'app')),undefined);
  assert.equal(migrate({...env, INISHMORE_SKIP_UPDATE:'1'},staged),undefined);
  fs.writeFileSync(entry,old+'rem custom');
  assert.equal(migrate(env,staged),'custom');
  assert.equal(fs.readFileSync(entry,'utf8'),old+'rem custom');
  fs.writeFileSync(entry,old);
  fs.mkdirSync(path.join(root,'app','launcher'));
  fs.writeFileSync(path.join(root,'app','launcher','start-tray.cjs'),'custom');
  assert.equal(migrate(env,staged),'custom');
  assert.equal(fs.readFileSync(entry,'utf8'),old);
  fs.mkdirSync(path.join(root,'.git'));
  assert.equal(migrate(env,staged),'custom');
  assert.ok(!fs.existsSync(entry+'.before-tray.bak'));
});

function fakeTray() {
  const {PassThrough} = require('node:stream');
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.unref = () => {child.released=true;};
  return child;
}
const env = {SystemRoot:'C:\\Windows'};
test('CMD waits for a complete ready signal before closing its pipes',async ()=>{
  const child = fakeTray();
  const result = start((file,args,options)=>{
    assert.match(file,/powershell\.exe$/i);
    assert.equal(options.windowsHide,true);
    assert.ok(args.at(-1).includes("CreateNoWindow = $true"));
    assert.deepEqual(options.stdio,['ignore','pipe','pipe']);
    assert.equal(options.env.INISHMORE_BOOTSTRAP,'1');
    assert.match(options.env.INISHMORE_TRAY_SCRIPT,/Start-Inishmore\.ps1$/);
    assert.ok(!args.includes('-ConsoleMode'));
    return child;
  },env);
  child.emit('spawn');
  child.stdout.write('INISHMORE_RE');
  assert.ok(!child.released);
  child.stdout.write('ADY\r\n');
  await result;
  assert.ok(child.released && child.stdout.destroyed && child.stderr.destroyed);
});

test('early exits, launcher errors and hangs keep CMD open for diagnostics', async ()=>{
  for (const code of [0,1]) {
    const child = fakeTray();
    const result = start(()=>child,env);
    if (code) child.stderr.write('Cannot open the database');
    child.emit('close',code);
    await assert.rejects(result, code ? /Cannot open the database/ : /before confirming startup/);
  }
  const child = fakeTray();
  const result = start(()=>child,env);
  child.emit('error',Error('PowerShell unavailable'));
  await assert.rejects(result,/PowerShell unavailable/);
  await assert.rejects(start(fakeTray,env,10),/No response/);
});

for (const [version,revision] of [['1.7.0','79877051f6e6ae0d8d14218e822c9eae1e662fb9'],['1.2.2','68f752288e82241bfeea287917f7f465be939767'],['1.3.0','d2e6f4d1f475f5ed7e626e91d4421ffe10f3a061'],['1.3.1','4487d458d6deb6452081a72a010dec2cb8ee043b'],['1.3.2','dd40c1af367d3434984cd84be39cf1c24a6fb2ef']])
test('refresh only stock '+version+' tray scripts and preserve backups across retries', t=>{
  const {root,entry,env,staged} = fixture(t);
  fs.writeFileSync(entry,cmd);
  const tray = path.join(root,'app','launcher');
  fs.mkdirSync(tray);
  env.PS_SCRIPT = path.join(tray,'Start-Inishmore.ps1');
  const files = ['Launcher-Tray.ps1','Start-Inishmore.ps1','start-tray.cjs','stage-update.cjs'];
  // The release fixtures are read from history only in a repository checkout.
  let previous;
  try {
    previous = files.map(name=>require('node:child_process').execFileSync('git',
      ['show',revision+':app/launcher/'+name],
      {cwd:path.resolve(__dirname,'..'),encoding:'utf8',stdio:['ignore','pipe','ignore']}).replace(/\n/g,'\r\n'));
  } catch { return t.skip('Requires '+version+' in Git history'); }
  files.forEach((name,i)=>fs.writeFileSync(path.join(tray,name),previous[i]));
  fs.appendFileSync(env.PS_SCRIPT,'# custom');
  assert.equal(migrate(env,staged),'custom');
  assert.equal(fs.readFileSync(path.join(tray,files[0]),'utf8'),previous[0]);
  fs.writeFileSync(env.PS_SCRIPT,previous[1]);
  assert.equal(migrate(env,staged),'restart');
  const backup = fs.readdirSync(root).find(n=>n.startsWith('Before-tray-update-'));
  files.forEach((name,i)=>{
    const installed = fs.readFileSync(path.join(tray,name),'utf8').replace(/\r\n/g,'\n');
    if (installed === previous[i].replace(/\r\n/g,'\n')) {
      assert.ok(!fs.existsSync(path.join(root,backup,name)));
      return;
    }
    assert.equal(fs.readFileSync(path.join(root,backup,name),'utf8'),previous[i]);
    assert.deepEqual(fs.readFileSync(path.join(tray,name)),fs.readFileSync(path.join(__dirname,'../app/launcher',name)));
  });
  assert.equal(migrate(env,staged),undefined);
});
