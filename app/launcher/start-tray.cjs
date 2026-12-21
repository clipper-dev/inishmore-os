'use strict';
// Run the existing Windows Forms tray in a process with no console. In
// particular, do not inherit cmd's standard handles or request a new terminal.
const {spawn} = require('node:child_process');
const path = require('node:path');
function startTray(spawnProcess = spawn, env = process.env) {
  const shell = path.join(env.SystemRoot, 'System32','WindowsPowerShell','v1.0','powershell.exe');
  const tray = spawnProcess(shell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy','Bypass',
    '-File', path.join(__dirname, 'Start-Inishmore.ps1')
  ], {windowsHide:true, stdio:'ignore'});
  tray.once('error', error => {
    console.error('Could not start the Inishmore tray:', error.message);
    process.exitCode = 1;
  });
  tray.once('spawn', () => tray.unref());
}
if (require.main === module) startTray();
module.exports = startTray;
