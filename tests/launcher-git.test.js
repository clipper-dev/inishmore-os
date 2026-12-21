'use strict';

const assert = require('node:assert/strict');
const {spawn, spawnSync} = require('node:child_process');
const {appendFileSync, copyFileSync, cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {setTimeout: delay} = require('node:timers/promises');

const windows = process.platform === 'win32';
const systemDirectory = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const powershell = path.join(systemDirectory, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const available = (command, args) => spawnSync(command, args, {windowsHide: true}).status === 0;
const skip = !windows ? 'Requires Windows' :
  !available('git.exe', ['--version']) ? 'Requires Git for Windows' :
    !available(powershell, ['-NoProfile', '-Command', 'exit 0']) ? 'Requires Windows PowerShell' : false;
const updater = path.join(__dirname, '..', 'scripts', 'Launcher-Git.ps1');

function run(command, args, cwd, env) {
  const result = spawnSync(command, args, {cwd, env, encoding: 'utf8', timeout: 30_000, windowsHide: true});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

function git(cwd, ...args) {
  return run('git.exe', args, cwd);
}

function withoutPathGit(extras) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'path'));
  return {...env, ...extras, Path: systemDirectory};
}

function user(root) {
  git(root, 'config', 'user.name', 'Launcher Test');
  git(root, 'config', 'user.email', 'launcher@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
}

function commit(root, file, content) {
  writeFileSync(path.join(root, file), content);
  git(root, 'add', '--', file);
  git(root, 'commit', '-qm', `Update ${file}`);
  return git(root, 'rev-parse', 'HEAD');
}

function fixture(t, {localGit = true} = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'inishmore git test-'));
  const junctions = [];
  t.after(() => {
    for (const junction of junctions) unlinkSync(junction);
    rmSync(directory, {recursive: true, force: true});
  });
  const remote = path.join(directory, 'bare remote.git');
  const publish = path.join(directory, 'publish');
  const checkout = path.join(directory, 'ship host');
  git(directory, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
  git(directory, 'clone', '--quiet', remote, publish);
  user(publish);
  const initial = commit(publish, 'version.txt', 'original');
  git(publish, 'push', '--quiet', 'origin', 'main');
  git(directory, 'clone', '--quiet', remote, checkout);
  user(checkout);
  if (localGit) {
    // Git for Windows' real command wrapper finds its runtime one directory above it.
    // Keep those dependencies outside the host checkout and remove the links explicitly.
    const runtime = path.resolve(git(directory, '--exec-path'), '..', '..');
    const installation = path.dirname(runtime);
    for (const source of [runtime, path.join(installation, 'usr')]) {
      const junction = path.join(directory, path.basename(source));
      symlinkSync(source, junction, 'junction');
      junctions.push(junction);
    }
    copyFileSync(path.join(installation, 'cmd', 'git.exe'), path.join(checkout, 'git.exe'));
    appendFileSync(path.join(checkout, '.git', 'info', 'exclude'), '\n/git.exe\n');
  }

  function next() {
    const tip = commit(publish, 'version.txt', 'new version');
    git(publish, 'push', '--quiet', 'origin', 'main');
    return tip;
  }

  return {directory, publish, checkout, initial, next};
}

function update(root, decision = 'accept', {removeGitFromPath = false} = {}) {
  const program = String.raw`
    $ErrorActionPreference = 'Stop'
    . $env:INISHMORE_TEST_UPDATER
    if ($env:INISHMORE_TEST_NO_GIT_PATH -eq '1' -and (Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue)) {
      throw 'The updater test unexpectedly found Git on PATH.'
    }
    $script:prompts = @()
    $script:progress = @()
    $outcome = @(Invoke-InishmoreGitUpdate -Root $env:INISHMORE_TEST_ROOT -Skip:($env:INISHMORE_TEST_DECISION -eq 'skip') -Progress {
      param($text)
      $script:progress += $text
      'This callback output must stay out of the result.'
    } -Confirm {
      param($branch, $count, $commit)
      $script:prompts += @{branch = $branch; count = $count; commit = $commit}
      if ($env:INISHMORE_TEST_DECISION -eq 'change-during-review') {
        [IO.File]::WriteAllText((Join-Path $env:INISHMORE_TEST_ROOT 'untracked.txt'), 'Created during review')
      }
      return $env:INISHMORE_TEST_DECISION -ne 'decline'
    })
    ConvertTo-Json -Depth 5 -Compress -InputObject @{outcome = $outcome; prompts = $script:prompts; progress = $script:progress}
  `;
  const settings = {INISHMORE_TEST_UPDATER: updater, INISHMORE_TEST_ROOT: root, INISHMORE_TEST_DECISION: decision};
  const env = removeGitFromPath ? withoutPathGit({...settings, INISHMORE_TEST_NO_GIT_PATH: '1'}) : {...process.env, ...settings};
  const report = JSON.parse(run(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', program], root, env));
  assert.equal(report.outcome.length, 1);
  assert.deepEqual(Object.keys(report.outcome[0]).sort(), ['Commit', 'Fatal', 'Message']);
  assert.match(report.outcome[0].Message, /^[^\r\n]+$/);
  return {...report, result: report.outcome[0]};
}

test('beside-the-launcher Git works with Git absent from PATH and applies only on acceptance', {skip}, t => {
  const {checkout, initial, next} = fixture(t);
  git(checkout, 'branch', '-m', 'onboard-main');
  const tip = next();
  const declined = update(checkout, 'decline', {removeGitFromPath: true});
  assert.deepEqual(declined.prompts, [{branch: 'onboard-main', count: 1, commit: tip.slice(0, 8)}]);
  assert.match(declined.result.Message, /declined/i);
  assert.ok(declined.progress.includes('Checking for updates'));
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), initial);

  const accepted = update(checkout, 'accept', {removeGitFromPath: true});
  assert.deepEqual(accepted.prompts, declined.prompts);
  assert.equal(accepted.result.Commit, tip.slice(0, 8));
  assert.equal(accepted.result.Fatal, false);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), tip);
  assert.equal(readFileSync(path.join(checkout, 'version.txt'), 'utf8'), 'new version');
  assert.equal(git(checkout, 'for-each-ref', 'refs/inishmore-update'), '');
});

test('the console launches the installed build after No and the new build after Yes', {skip}, async t => {
  const {directory, publish, checkout} = fixture(t);
  const project = path.join(__dirname, '..');
  cpSync(path.join(project, 'app'), path.join(publish, 'app'), {recursive: true});
  cpSync(path.join(project, 'scripts'), path.join(publish, 'scripts'), {recursive: true});
  copyFileSync(path.join(project, 'Start-Inishmore.cmd'), path.join(publish, 'Start-Inishmore.cmd'));
  git(publish, 'add', 'app', 'scripts', 'Start-Inishmore.cmd');
  git(publish, 'commit', '-qm', 'Publish the launcher and installed build');
  git(publish, 'push', '--quiet', 'origin', 'main');
  git(checkout, 'pull', '--quiet', '--ff-only');
  const installed = git(checkout, 'rev-parse', 'HEAD');
  const oldVersion = JSON.parse(readFileSync(path.join(publish, 'app', 'version.json'), 'utf8')).version;
  const nextVersion = '99.1.0';
  const latest = commit(publish, 'app/version.json', JSON.stringify({version: nextVersion}));
  git(publish, 'push', '--quiet', 'origin', 'main');

  async function launch(answer, expectedVersion, dbName) {
    const child = spawn(powershell, [
      '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', 'app/launcher/Start-Inishmore.ps1', '-ConsoleMode'
    ], {
      cwd: checkout, windowsHide: true, env: withoutPathGit({
        INISHMORE_LAUNCHER_NODE: process.execPath,
        INISHMORE_NO_BROWSER: '1', INISHMORE_SKIP_UPDATE: '0',
        INISHMORE_DB_PATH: path.join(directory, dbName), HOST: '127.0.0.1', PORT: '0'
      })
    });
    let output = '';
    let url;
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { output += chunk.toString(); });
    const exited = new Promise(resolve => child.once('close', resolve));
    child.stdin.end(answer + '\n');
    try {
      for (let attempt = 0; attempt < 150; attempt++) {
        url = output.match(/Open on this PC: (http:\/\/127\.0\.0\.1:\d+\/)/)?.[1];
        if (url || child.exitCode !== null) break;
        await delay(100);
      }
      assert.ok(url, output);
      assert.match(output, /Install the update\? \[y\/N\]/);
      assert.ok(output.includes('v' + expectedVersion), output);
      assert.equal((await fetch(url + 'api/health', {signal: AbortSignal.timeout(2000)})).ok, true);
    } finally {
      child.kill();
      await exited;
      if (url) {
        let stopped = false;
        for (let attempt = 0; attempt < 40; attempt++) {
          try { await fetch(url + 'api/health', {signal: AbortSignal.timeout(250)}); }
          catch { stopped = true; break; }
          await delay(100);
        }
        assert.ok(stopped, 'The test host did not stop.');
      }
    }
  }

  await launch('n', oldVersion, 'first.db');
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), installed);
  await launch('y', nextVersion, 'second.db');
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), latest);
});

test('a missing local git.exe skips updates even when Git is installed on PATH', {skip}, t => {
  const {checkout, initial, next} = fixture(t, {localGit: false});
  next();
  assert.match(git(checkout, '--version'), /^git version /i);

  const missing = update(checkout);
  assert.equal(missing.result.Message, 'Portable git.exe is missing beside Start-Inishmore.cmd. Starting the installed copy.');
  assert.equal(missing.result.Fatal, false);
  assert.deepEqual(missing.prompts, []);
  assert.deepEqual(missing.progress, []);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), initial);
});

test('the updater skips snapshots, enclosing repos and explicit skip requests', {skip}, t => {
  const {checkout, initial, next} = fixture(t);
  const snapshot = path.join(checkout, 'exported copy');
  mkdirSync(snapshot);
  next();
  const portable = update(snapshot);
  assert.match(portable.result.Message, /no Git checkout/i);
  assert.deepEqual(portable.prompts, []);
  assert.deepEqual(portable.progress, []);
  assert.equal(portable.result.Fatal, false);
  assert.deepEqual(update(checkout, 'skip').prompts, []);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), initial);
});

test('tracked and untracked work cause a skip, including changes made during review', {skip}, t => {
  const {checkout, initial, next} = fixture(t);
  next();
  const decided = update(checkout, 'change-during-review');
  assert.equal(decided.prompts.length, 1);
  assert.match(decided.result.Message, /changed while you reviewed/i);
  const untracked = update(checkout);
  assert.deepEqual(untracked.prompts, []);
  assert.deepEqual(untracked.progress, []);
  assert.equal(readFileSync(path.join(checkout, 'untracked.txt'), 'utf8'), 'Created during review');

  rmSync(path.join(checkout, 'untracked.txt'));
  writeFileSync(path.join(checkout, 'version.txt'), 'my local edit');
  git(checkout, 'add', 'version.txt');
  assert.deepEqual(update(checkout).progress, []);
  assert.equal(readFileSync(path.join(checkout, 'version.txt'), 'utf8'), 'my local edit');
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), initial);
});

test('divergent local commits and an unavailable remote both preserve the installed version', {skip}, t => {
  const {directory, checkout, next} = fixture(t);
  const local = commit(checkout, 'local.txt', 'local commit');
  next();
  const divergent = update(checkout);
  assert.match(divergent.result.Message, /different changes/i);
  assert.deepEqual(divergent.prompts, []);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), local);

  git(checkout, 'remote', 'set-url', 'origin', path.join(directory, 'missing.git'));
  const offline = update(checkout);
  assert.match(offline.result.Message, /source is unavailable/i);
  assert.deepEqual(offline.prompts, []);
  assert.equal(offline.result.Fatal, false);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), local);
});

test('a reviewed update cannot overwrite an ignored local file', {skip}, t => {
  const {publish, checkout, initial} = fixture(t);
  const occupied = path.join(checkout, 'local-settings.ini');
  appendFileSync(path.join(checkout, '.git', 'info', 'exclude'), '\n/local-settings.ini\n');
  writeFileSync(occupied, 'existing user settings');
  commit(publish, 'local-settings.ini', 'incoming default');
  git(publish, 'push', '--quiet', 'origin', 'main');

  const collision = update(checkout);
  assert.equal(collision.prompts.length, 1);
  assert.match(collision.result.Message, /could not apply/i);
  assert.equal(collision.result.Fatal, false);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), initial);
  assert.equal(readFileSync(occupied, 'utf8'), 'existing user settings');
  assert.equal(git(checkout, 'for-each-ref', 'refs/inishmore-update'), '');
});

test('a waiting subprocess reports progress and returns by its timeout', {skip}, () => {
  const program = String.raw`
    $ErrorActionPreference = 'Stop'
    . $env:INISHMORE_TEST_UPDATER
    $script:progress = 0
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $powershell = Join-Path $PSHOME 'powershell.exe'
    $response = Invoke-InishmoreGitProcess $powershell (Get-Location) @('-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 20') -TimeoutMs 800 -Progress {
      param($text)
      $script:progress++
    } -Activity 'Waiting'
    ConvertTo-Json -Compress -InputObject @{code = $response.Code; progress = $script:progress; elapsedMs = $timer.ElapsedMilliseconds}
  `;
  const env = {...process.env, INISHMORE_TEST_UPDATER: updater};
  const result = JSON.parse(run(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', program], __dirname, env));
  assert.equal(result.code, -1);
  assert.ok(result.progress > 1);
  assert.ok(result.elapsedMs < 10_000);
});
