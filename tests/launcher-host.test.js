'use strict';

const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { cp, mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { promisify } = require('node:util');

const root = path.join(__dirname, '..');
const run = promisify(execFile);
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function start(command, args, env) {
  const child = spawn(command, args, { cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  return { child, output: () => stdout, diagnostics: () => stdout + stderr, exited };
}

async function waitFor(check, message) {
  for (let attempt = 0; attempt < 75; attempt++) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  assert.fail(typeof message === 'function' ? message() : message);
}

async function healthy(url) {
  try {
    return (await fetch(url + 'api/health', { signal: AbortSignal.timeout(350) })).ok;
  } catch {
    return false;
  }
}

test('the Windows launcher creates a database, reports the build, prevents duplicate hosts and stops cleanly', {
  skip: process.platform !== 'win32'
}, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'inishmore-host-'));
  const db = path.join(directory, 'working file.db');
  const copy = path.join(directory, 'backup file.db');
  const env = {
    ...process.env, PATH: path.join(process.env.SystemRoot, 'System32'),
    HOST: '127.0.0.1', PORT: '0', INISHMORE_DB_PATH: db,
    INISHMORE_NO_BROWSER: '1', INISHMORE_LAUNCHER_NODE: process.execPath, INISHMORE_NODE: process.execPath
  };
  const supervisor = start(powershell, [
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(root, 'app','launcher', 'Start-Inishmore.ps1'), '-ConsoleMode'
  ], env);
  let url;
  t.after(async () => {
    if (supervisor.child.exitCode === null && supervisor.child.signalCode === null) supervisor.child.kill();
    await supervisor.exited;
    if (url) await waitFor(async () => !(await healthy(url)), 'The server stayed up after the supervisor exited.');
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  url = await waitFor(() => supervisor.output().match(/Open on this PC: (http:\/\/127\.0\.0\.1:\d+\/)/)?.[1],
    supervisor.diagnostics);
  assert.equal(await healthy(url), true);
  assert.match(supervisor.output(), /INISHMORE OS\s+\|\s+v\d+\.\d+\.\d+/);
  await waitFor(() => /Node\.js v/.test(supervisor.output()), supervisor.diagnostics);
  assert.match(supervisor.output(), /Database created:/);
  assert.match(supervisor.output(), /Node\.js v/);
  assert.equal((await readFile(db)).subarray(0, 15).toString(), 'SQLite format 3');

  const options = { cwd: root, env, windowsHide: true, timeout: 8000 };
  const duplicate = await run(process.env.ComSpec, ['/d', '/c', 'Start-Inishmore.cmd', '--console', '--skip-update'], options);
  assert.match(duplicate.stdout, /already starting or running/);
  // The actual tray bootstrap must receive a reply from the console host.
  await run(process.env.ComSpec, ['/d', '/c', 'Start-Inishmore.cmd', '--skip-update'], options);
  assert.equal(await healthy(url),true);
  const backup = await run(process.env.ComSpec, ['/d', '/c', 'Start-Inishmore.cmd', '--backup', copy], options);
  assert.match(backup.stdout, /SQLite backup saved/);
  assert.equal((await readFile(copy)).subarray(0, 15).toString(), 'SQLite format 3');

  // Force-close only the PowerShell supervisor, as Task Manager would.
  supervisor.child.kill();
  await supervisor.exited;
  await waitFor(async () => !(await healthy(url)), 'The node.exe child became orphaned.');
});

test('the supervised server exits cleanly when the launcher closes its control pipe', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'inishmore-pipe-'));
  const db = path.join(directory, 'pipe.db');
  const child = start(process.execPath, [path.join(root, 'app', 'server.js'), '--supervised'], {
    ...process.env, HOST: '127.0.0.1', PORT: '0', INISHMORE_DB_PATH: db
  });
  t.after(async () => {
    if (child.child.exitCode === null && child.child.signalCode === null) child.child.kill();
    await child.exited;
    await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const ready = await waitFor(() => {
    const line = child.output().split('\n')[0];
    return child.output().includes('\n') && JSON.parse(line);
  }, child.diagnostics);
  assert.equal(ready.state, 'running');
  assert.equal(ready.database, db);
  assert.equal(ready.databaseCreated, true);
  assert.equal(await healthy(ready.url), true);
  child.child.stdin.end();
  await waitFor(() => child.child.exitCode !== null, 'Host did not stop when stdin closed.');
  assert.equal((await child.exited).code, 0);
  assert.equal(await healthy(ready.url), false);
});

test('the tray window animates and its menu restores and stops a minimized host', {
  skip: process.platform !== 'win32'
}, async () => {
  const program = String.raw`
    $ErrorActionPreference = 'Stop'
    . (Join-Path (Get-Location).Path 'app\launcher\Launcher-Tray.ps1')
    $tray = New-InishmoreTray
    try {
      if ($tray.ShipImage.Width -ne 1993 -or $tray.ShipImage.Height -ne 399) { throw 'Expected the original vessel photo in the tray.' }
      $tray.Presented = $true
      $tray.Window.Opacity = 0
      $tray.Window.ShowInTaskbar = $false
      $tray.Window.Show()
      Show-InishmoreTrayStatus -Tray $tray -Phase Running -Version 'v1.1.0' -Message 'Running' -Url 'http://localhost:3000/'
      $first = $tray.StatusLabel.Text
      Show-InishmoreTrayStatus -Tray $tray -Phase Running -Version 'v1.1.0' -Message 'Running' -Url 'http://localhost:3000/'
      if ($first -eq $tray.StatusLabel.Text -or -not $tray.OpenButton.Enabled) { throw 'Animation or address did not render.' }
      $tray.Window.WindowState = [Windows.Forms.FormWindowState]::Minimized
      [Windows.Forms.Application]::DoEvents()
      if ($tray.Window.Visible) { throw 'Minimize did not hide the form.' }
      $tray.Menu.Items[1].PerformClick()
      [Windows.Forms.Application]::DoEvents()
      if (-not $tray.Window.Visible -or $tray.Window.WindowState -ne [Windows.Forms.FormWindowState]::Normal) {
        throw 'The tray restore action did not restore the form.'
      }
      $tray.Window.Close()
      [Windows.Forms.Application]::DoEvents()
      if ($tray.Window.Visible -or $tray.StopRequested) { throw 'Close should hide the host window without stopping.' }
      $tray.MenuCheck.Enabled = $true
      $tray.MenuCheck.PerformClick()
      if (-not $tray.CheckRequested -or -not $tray.Window.Visible) { throw 'Manual update check not requested.' }
      $tray.CheckRequested = $false
      $tray.MenuCheck.Enabled = $true
      Show-InishmoreTrayStatus -Tray $tray -Phase Running -Version 'v1.2.3' -Message 'Running'
      if (-not $tray.CheckButton.Visible -or $tray.CheckButton.Text -ne 'Force update') { throw 'Missing Force update button.' }
      $tray.CheckButton.PerformClick()
      if (-not $tray.CheckRequested -or $tray.CheckButton.Enabled -or $tray.MenuCheck.Enabled) { throw 'Force update failed.' }
      $tray.MenuStop.PerformClick()
      if (-not $tray.StopRequested) { throw 'The tray stop action did not request host shutdown.' }
    } finally {
      Close-InishmoreTray -Tray $tray
    }
  `;
  await run(powershell, [
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(program, 'utf16le').toString('base64')
  ], { cwd: root, windowsHide: true, timeout: 8000 });
});

test('double-click mode creates the tray process without a Windows console', {
  skip: process.platform !== 'win32'
}, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'inishmore tray '));
  t.after(() => rm(temp, {recursive:true, force:true, maxRetries:5, retryDelay:200}));
  const scripts = path.join(temp, 'app','launcher');
  await mkdir(scripts, {recursive:true});
  await mkdir(path.join(temp,'scripts'));
  await cp(path.join(root, 'Start-Inishmore.cmd'), path.join(temp, 'Start-Inishmore.cmd'));
  await cp(path.join(root, 'app','launcher','start-tray.cjs'), path.join(scripts,'start-tray.cjs'));
  await writeFile(path.join(temp,'scripts','Launcher-Git.ps1'), '');
  await writeFile(path.join(scripts,'Launcher-Tray.ps1'), '');
  // Probe the process launched by the actual CMD without opening a GUI.
  const probe = `Add-Type -Name ConsoleProbe -Namespace Test -MemberDefinition '[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow();'
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'console.txt'), [Test.ConsoleProbe]::GetConsoleWindow().ToString())
[Console]::Out.WriteLine('INISHMORE_READY')
exit 0
`;
  await writeFile(path.join(scripts,'Start-Inishmore.ps1'), probe);
  await run(process.env.ComSpec, ['/d','/c','Start-Inishmore.cmd'],
    {cwd:temp, timeout:15000, env:{...process.env, INISHMORE_NODE:process.execPath}});
  const handle = await waitFor(async () => readFile(path.join(scripts, 'console.txt'), 'utf8').catch(()=>null),
    'Tray bootstrap did not report a console handle');
  assert.equal(handle,'0');
});

test('the bootstrap exits while the host stays reachable, relaunches, and logs startup failures', {
  skip: process.platform !== 'win32' && !process.env.PWSH, timeout:45000
}, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'inishmore relaunch '));
  const launcher = path.join(temp,'app','launcher');
  await cp(path.join(root,'app'),path.join(temp,'app'),{recursive:true});
  await cp(path.join(root,'scripts'),path.join(temp,'scripts'),{recursive:true});
  const env = {...process.env, HOST:'127.0.0.1', PORT:'0', LOCALAPPDATA:temp,
    INISHMORE_NO_BROWSER:'1', INISHMORE_SKIP_UPDATE:'1', INISHMORE_LAUNCHER_NODE:process.execPath,
    INISHMORE_DB_PATH:path.join(temp,'test.db')};
  if (process.platform !== 'win32') {
    // Use PowerShell Core without STA or Windows named events on Linux.
    const ps = path.join(launcher,'Start-Inishmore.ps1');
    const js = path.join(launcher,'start-tray.cjs');
    await writeFile(ps,(await readFile(ps,'utf8')).replace(/, 'Local\\InishmoreOS-restored?-' \+ \$lockId/g,''));
    await writeFile(js,(await readFile(js,'utf8')).replace(/const shell = .+;/,'const shell = env.PWSH;').replace("'-STA',",''));
  }
  // Stand in for the desktop only. The supervisor, server and pipes are real.
  await writeFile(path.join(launcher,'Launcher-Tray.ps1'),String.raw`
function New-InishmoreTray { return @{MenuCheck=@{}; StopRequested=$false} }
function Show-InishmoreTrayStatus {
    param($Tray,$Phase,$Version,$Message,$Details,$Url)
    $address = Join-Path $root 'address'
    if ($Phase -eq 'Running' -and -not [IO.File]::Exists($address)) {
        [IO.File]::WriteAllText($address,$Url)
    }
    $Tray.StopRequested = [IO.File]::Exists((Join-Path $root 'stop'))
}
function Close-InishmoreTray {}
`);
  const stop = path.join(temp,'stop');
  const address = path.join(temp,'address');
  t.after(async ()=>{
    await writeFile(stop,'');
    await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  });
  const launch = () => run(process.execPath,[path.join(launcher,'start-tray.cjs')],{cwd:temp,env,timeout:12000});
  for (let i=0; i<2; i++) {
    await launch();
    const url = await readFile(address,'utf8');
    // A non-detached Windows supervisor can die just after CMD exits.
    await sleep(1000);
    assert.ok(await healthy(url));
    await writeFile(stop,'');
    await waitFor(async ()=>!(await healthy(url)), 'Server did not stop');
    await rm(stop);
    await rm(address);
  }
  env.PORT = 'invalid';
  await assert.rejects(launch(), error => error.code===1 && /PORT must be/.test(error.stderr));
  assert.match(await readFile(path.join(temp,'InishmoreOS','startup.log'),'utf8'),/PORT must be/);
});
