'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawn} = require('node:child_process');
const {setTimeout: wait} = require('node:timers/promises');

const win = process.platform === 'win32';
const shell = win ? 'powershell.exe' : process.env.PWSH;
const root = path.resolve(__dirname, '..');

for (const manual of [true,false]) test((manual ? 'Force update' : 'Automatic update')+' verifies main, restarts on a new app, rolls back a broken build and reports failed checks',
  {skip: !shell, timeout: 90000}, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'inishmore check '));
  const remote = path.join(temp, 'remote');
  const app = path.join(temp, 'app');
  const scripts = path.join(app, 'launcher');
  fs.mkdirSync(remote);
  fs.cpSync(path.join(root, 'app'), app, {recursive:true});

  fs.cpSync(path.join(root, 'scripts'), path.join(temp,'scripts'), {recursive:true});
  const git = (...args) => execFileSync('git', args, {cwd:remote, encoding:'utf8'}).trim();
  function commit() {
    git('-c', 'core.autocrlf=false', 'add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'test');
    return git('rev-parse', 'HEAD');
  }
  git('init', '-q', '-b', 'main');

  const edit = (name, transform) => {
    const file = path.join(scripts, name);
    fs.writeFileSync(file, transform(fs.readFileSync(file, 'utf8')));
  };
  // The manual test keeps the full five-minute timer.
  edit('stage-update.cjs', source => source
    .replace(/const upstream = .*;/, 'const upstream = ' + JSON.stringify(remote) + ';')
    .replace(/const bundledGit = .*;/, "const bundledGit = 'git';"));
  edit('Start-Inishmore.ps1', source => {
    source = source.replace(/\$bundledNode = .*/, '$bundledNode = $env:INISHMORE_NODE');
    if (!manual) source = source.replaceAll('AddMinutes(5)', 'AddSeconds(2)');
    if (!win) {
      // Named events and Windows file separators are platform specific.
      source = source.replace(/, 'Local\\InishmoreOS-restored?-' \+ \$lockId/g, '')
        .replaceAll('\\app\\server.js', '/app/server.js')
        .replaceAll('$cache\\$', '$cache/$');
    }
    return source;
  });
  fs.cpSync(app, path.join(remote,'app'), {recursive:true});
  const first = commit();
  let child, exited, output;
  function launch() {
    child = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(scripts, 'Start-Inishmore.ps1'), '-ConsoleMode'], {
      cwd:temp, windowsHide:true, env:{...process.env, HOST:'127.0.0.1', PORT:'0',
        LOCALAPPDATA:temp, INISHMORE_DB_PATH:path.join(temp,'test.db'), INISHMORE_NODE:process.execPath,
        INISHMORE_LAUNCHER_NODE:process.execPath, INISHMORE_SKIP_UPDATE:'0', INISHMORE_NO_BROWSER:'1'}
    });
    output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => {output += data;});
    exited = new Promise(resolve => child.once('close', resolve));
  }
  launch();
  async function stop() {
    const url = currentUrl();
    child.kill();
    await exited;
    for (let i=0; i<60; i++) {
      try { await fetch(url+'api/health', {signal:AbortSignal.timeout(500)}); }
      catch { return; }
      await wait(100);
    }
    assert.fail('Host was still running after closing the launcher');
  }
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(temp, {recursive:true, force:true, maxRetries:8, retryDelay:200});
  });
  const currentUrl = () => [...output.matchAll(/Open on this PC: (http:\/\/127\.0\.0\.1:\d+\/)/g)].at(-1)?.[1];
  async function force() {
    if (!manual) return;
    const url = currentUrl();
    const res = await fetch(url+'api/updates/check', {method:'POST',
      headers:{origin:new URL(url).origin,'x-inishmore-update':'check'}});
    assert.equal(res.status,202);
    assert.deepEqual(await res.json(),{state:'checking'});
  }
  async function until(state, main, previousCheck) {
    for (let i=0; i<160 && child.exitCode === null; i++) {
      const url = currentUrl();
      if (url) {
        try {
          const info = await (await fetch(url+'api/updates', {signal:AbortSignal.timeout(700)})).json();
          if (info.state === state && info.main === main && info.checkedAt !== previousCheck) return info;
        } catch { /* The host briefly goes offline between revisions. */ }
      }
      await wait(100);
    }
    assert.fail('Expected '+state+' at '+main+'\n'+output.slice(-2200));
  }
  const initial = await until('current', first);
  assert.ok(initial.checkedAt);
  assert.equal(initial.canForce,true);
  await force();
  const same = await until('current',first,initial.checkedAt);
  assert.equal(same.startedAt,initial.startedAt);
  assert.equal(initial.appliedAt, null);
  fs.writeFileSync(path.join(remote,'app','version.json'), JSON.stringify({version:'9.0.1'}));
  const second = commit();
  await force();
  const applied = await until('applied', second);
  assert.equal(applied.running, second);
  assert.equal(applied.version, '9.0.1');
  assert.ok(applied.appliedAt);
  assert.notEqual(applied.startedAt, initial.startedAt);
  if (manual) {
    const cache = path.join(temp,'InishmoreOS','updates',fs.readdirSync(path.join(temp,'InishmoreOS','updates'))[0]);
    const entry = path.join(cache,second,'app','server.js');
    const original = fs.readFileSync(entry);
    for (const damaged of [false,true]) {
      await stop();
      assert.equal(fs.readFileSync(path.join(cache,'active'),'utf8'),second);
      if (damaged) fs.writeFileSync(entry, 'throw Error("damaged cache");');
      launch();
      const resumed = await until(damaged ? 'applied' : 'current',second);
      assert.equal(resumed.running,second);
      assert.match(output,/Database: .*test\.db/);
      assert.doesNotMatch(output,/Database created:/);
      assert.deepEqual(fs.readFileSync(entry),original);
    }
    const rejected = fs.readdirSync(cache).find(name=>name.startsWith('rejected-') && !name.endsWith('.active'));
    assert.ok(rejected);
    assert.match(fs.readFileSync(path.join(cache,rejected,'app','server.js'),'utf8'), /damaged cache/);
  }
  fs.writeFileSync(path.join(remote,'app','server.js'), 'throw Error("broken build");');
  const broken = commit();
  await force();
  const restored = await until('rollback', broken);
  assert.equal(restored.running, second);
  fs.renameSync(remote, remote+'-offline');
  await force();
  const failed = await until('failed', broken);
  assert.equal(failed.running, second);
  assert.equal(failed.reason, 'download');
  assert.match(output, /GitHub download failed/);
  const logs = fs.readdirSync(temp,{recursive:true}).filter(name=>name.endsWith('updates.log'));
  assert.equal(logs.length, 1);
  const log = fs.readFileSync(path.join(temp,logs[0]), 'utf8');
  assert.match(log, /"state":"applied"/);
  assert.match(log, /"state":"rollback"/);
  assert.match(log, /"state":"failed"/);
});
