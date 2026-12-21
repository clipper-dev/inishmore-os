'use strict';

const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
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
    '-File', path.join(root, 'scripts', 'Start-Inishmore.ps1'), '-ConsoleMode'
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
  assert.match(supervisor.output(), /Database created:/);
  assert.match(supervisor.output(), /Node\.js v/);
  assert.equal((await readFile(db)).subarray(0, 15).toString(), 'SQLite format 3');

  const options = { cwd: root, env, windowsHide: true, timeout: 8000 };
  const duplicate = await run(process.env.ComSpec, ['/d', '/c', 'Start-Inishmore.cmd', '--console', '--skip-update'], options);
  assert.match(duplicate.stdout, /already starting or running/);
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

test('the shipped launcher is a graphical Windows EXE and the normal CMD path bypasses PowerShell', async () => {
  const exe = await readFile(path.join(root, 'Inishmore OS.exe'));
  const pe = exe.readUInt32LE(60);
  assert.equal(exe.toString('ascii',pe,pe+2),'PE');
  assert.equal(exe.readUInt16LE(pe+24+68), 2, 'Expected WINDOWS_GUI subsystem');
  assert.ok(exe.includes(Buffer.from('Inishmore.ico')));
  assert.ok(exe.includes(Buffer.from('Vessel.png')));
  const cmd = await readFile(path.join(root, 'Start-Inishmore.cmd'), 'utf8');
  const normal = cmd.split(/\r?\n:run\r?\n/)[1].split(/\r?\n:console/)[0];
  assert.match(normal,/start "" "%~dp0Inishmore OS\.exe"/);
  assert.doesNotMatch(normal,/powershell|PS_EXE|\.ps1/i);
});
