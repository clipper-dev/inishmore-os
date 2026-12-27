'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {spawnSync} = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');

const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.PWSH;
const filename = 'Fix-Update-Inishmore.cmd';
const script = fs.readFileSync(path.join(__dirname,'..',filename),'ascii');
const command = script.match(/-Command "(.+)"/)[1];

// The test release has no usable executable. Recovery must never run the app,
// installed scripts, Git or Node. Only GitHub's HTTP endpoints are simulated.
const mock = [
  'function Invoke-RestMethod { param($Uri)',
  "  if ($Uri -like '*/git/ref/*') { return @{object=@{sha=('a'*40)}} }",
  "  return ([IO.File]::ReadAllText($env:TEST_TREE) | ConvertFrom-Json)",
  '}',
  'function Invoke-WebRequest { param($Uri,$OutFile,[switch]$UseBasicParsing,$TimeoutSec)',
  "  $name = $Uri -replace '^.*/[0-9a-f]{40}/',''",
  "  if ($env:TEST_FAILURE -eq 'corrupt') { [IO.File]::WriteAllText($OutFile,'invalid'); return }",
  "  if ($env:TEST_FAILURE -eq 'interrupt') { [IO.File]::WriteAllText($env:TEST_OBSTRUCTION,'blocked') }",
  '  [IO.File]::Copy([IO.Path]::Combine($env:TEST_REMOTE,$name),$OutFile)',
  '}'
].join('\n');

test('standalone CMD checks the release, repairs both copies and restores old files on failure',
  {skip:!shell,timeout:60000}, t=>{
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'inishmore repair '));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:5}));
  const root = path.join(temp,'Deck & Share (F)');
  const remote = path.join(temp,'remote');
  const id = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0,16).toUpperCase();
  const cache = path.join(temp,'InishmoreOS','updates',id);
  const target = path.join(cache,'a'.repeat(40));
  const write = (file,data)=>{
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data);
  };
  const names = ['Start-Inishmore.cmd','app/server.js','app/version.json','app/launcher/start-tray.cjs',
    'app/launcher/Start-Inishmore.ps1','app/launcher/Launcher-Tray.ps1','app/web/Inishmore-OS.html',
    'scripts/Launcher-Git.ps1','runtime/node.exe','runtime/git/cmd/git.exe','runtime/npm.cmd'];
  const tree = names.map(name=>{
    const data = name==='app/version.json' ? '{"version":"1.3.1"}' : name;
    write(path.join(remote,name),data);
    write(path.join(root,name),data);
    const sha = createHash('sha1').update('blob '+data.length+'\0'+data).digest('hex');
    return {path:name,type:'blob',mode:'100644',size:data.length,sha};
  });
  const env = {...process.env,LOCALAPPDATA:temp,INISHMORE_REPAIR_FILE:path.join(root,filename),
    TEST_TREE:path.join(temp,'tree.json'),TEST_REMOTE:remote,TEST_OBSTRUCTION:path.join(target,'app')};
  write(env.INISHMORE_REPAIR_FILE,script);
  write(env.TEST_TREE,JSON.stringify({tree,truncated:false}));
  write(path.join(root,'data','records.db'),'untouched');
  write(path.join(cache,'active'),'invalid');
  fs.mkdirSync(target);
  const damaged = path.join(root,'app','server.js');
  const broken = 'x'.repeat('app/server.js'.length);
  write(damaged,broken);
  fs.unlinkSync(path.join(root,'runtime','node.exe'));
  const run = (failure='')=>{
    const result = spawnSync(shell,['-NoProfile','-NonInteractive','-Command',mock+'\n'+command],
      {env:{...env,TEST_FAILURE:failure},cwd:temp,encoding:'utf8',timeout:12000});
    assert.equal(result.status,failure ? 1 : 0,result.stdout+result.stderr);
    assert.equal(fs.readFileSync(path.join(root,'data','records.db'),'utf8'),'untouched');
    if (failure) {
      assert.equal(fs.readFileSync(damaged,'utf8'),broken);
      assert.equal(fs.readFileSync(path.join(cache,'active'),'utf8'),'invalid');
      assert.ok(!fs.existsSync(path.join(root,'runtime','node.exe')));
    }
    return result.stdout;
  };
  assert.match(run('corrupt'),/verification failed/);
  assert.match(run('interrupt'),/Restoring previous files/);
  fs.unlinkSync(env.TEST_OBSTRUCTION);
  assert.match(run(),/PASSED/);
  assert.equal(fs.readFileSync(path.join(cache,'active'),'utf8'),'a'.repeat(40));
  for (const name of names) {
    const expected = fs.readFileSync(path.join(remote,name));
    assert.deepEqual(fs.readFileSync(path.join(root,name)),expected);
    if (name.startsWith('app/')) assert.deepEqual(fs.readFileSync(path.join(target,name)),expected);
  }
  assert.match(run(),/0 files restored or updated/);
});
