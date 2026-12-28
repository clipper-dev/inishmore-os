'use strict';
const {spawn} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

// libuv puts direct Windows children in a kill-on-exit job. Its job allows
// grandchildren to break away. Use .NET to start the actual supervisor with
// no console and private pipes, then exit this helper on the readiness line.
// Pass the installation path as data, including on shares with spaces or &.
const relay = `
$ErrorActionPreference = 'Stop'
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$info.Arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass '
if ($env:OS -eq 'Windows_NT') { $info.Arguments += '-STA ' }
$info.Arguments += '-File ' + [char]34 + $env:INISHMORE_TRAY_SCRIPT + [char]34
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
$child = [Diagnostics.Process]::Start($info)
try {
    $errors = $child.StandardError.ReadToEndAsync()
    while ($null -ne ($line = $child.StandardOutput.ReadLine())) {
        [Console]::Out.WriteLine($line)
        if ($line -ceq 'INISHMORE_READY') { exit 0 }
    }
    [Console]::Error.Write($errors.GetAwaiter().GetResult())
    exit 1
} finally { $child.Dispose() }
`;

// Keep CMD alive until the supervisor has a running host or has heard back
// from the existing launcher. Never pass the terminal's handles to PowerShell.
function startTray(spawnProcess = spawn, env = process.env, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const shell = path.join(env.SystemRoot, 'System32','WindowsPowerShell','v1.0','powershell.exe');
    const tray = spawnProcess(shell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy','Bypass',
      '-Command', relay
    ], {windowsHide:true, stdio:['ignore','pipe','pipe'],
      env:{...env, INISHMORE_BOOTSTRAP:'1', INISHMORE_TRAY_SCRIPT:path.join(__dirname,'Start-Inishmore.ps1')}});
    let output = '', errors = '', done = false;
    const timer = setTimeout(() => finish(Error('No response from the launcher. Check the tray and the installation folder.')), timeout);
    function finish(error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      tray.stdout?.destroy();
      tray.stderr?.destroy();
      tray.unref();
      if (error) reject(error);
      else resolve();
    }
    tray.once('error', finish);
    tray.once('close', code => finish(Error(errors.trim() || output.trim() ||
      'The launcher closed before confirming startup (exit ' + code + ').')));
    tray.stderr?.on('error', finish).on('data', chunk => { errors = (errors + chunk).slice(-4096); });
    tray.stdout?.on('error', finish).on('data', chunk => {
      output = (output + chunk).slice(-4096);
      if (/(?:^|\n)INISHMORE_READY\r?\n/.test(output)) finish();
    });
  });
}

function reportFailure(error, env = process.env) {
  const message = 'Inishmore OS could not start: ' + error.message;
  console.error(message);
  try {
    const folder = path.join(env.LOCALAPPDATA, 'InishmoreOS');
    const log = path.join(folder, 'startup.log');
    fs.mkdirSync(folder, {recursive:true});
    const reset = fs.existsSync(log) && fs.statSync(log).size > 1024 * 1024;
    fs.writeFileSync(log, new Date().toISOString() + ' ' + message + '\r\n', {flag:reset ? 'w' : 'a'});
    console.error('Startup log:', log);
  } catch { /* The error is still visible in the paused CMD. */ }
  console.error('For diagnostics run Start-Inishmore.cmd --console --skip-update');
}

if (require.main === module) {
  console.log('Starting Inishmore OS...');
  startTray().catch(error => {
    reportFailure(error);
    process.exitCode = 1;
  });
}
module.exports = startTray;
