'use strict';
// The v1.1 ZIP updater only stages app/. Its original CMD passes the install
// paths to the supervised server. Migrate just the stock launcher on that host.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const legacy = new Set([
  'aaa1eb3a0bd16ee2132862d5f216555a34ceb26f52615e04b2c0508258885b1e',
  'b51f5c6c8aab3fe6396e41829c372149889269f749e3255980d998a4f3b1d12b'
]);
const assets = ['start-tray.cjs','Start-Inishmore.ps1','Launcher-Tray.ps1',
  'stage-update.cjs','Vessel.png','Inishmore.ico'];
const source = path.join(__dirname,'..','launcher');
const digest = text => createHash('sha256').update(text).digest('hex');

function rewrite(text) {
  const clean = text.replace(/\r\n/g,'\n');
  if (!legacy.has(digest(clean))) return null;
  const updated = clean
    .replace('SCRIPTS_DIR=%~dp0scripts','SCRIPTS_DIR=%~dp0app\\launcher')
    .replace('%SCRIPTS_DIR%\\Launcher-Git.ps1','%~dp0scripts\\Launcher-Git.ps1')
    .replace(/^(?:start "" )?"%PS_EXE%".*"%PS_SCRIPT%"(?: -StartTray)?$/m,
      'if not exist "%INISHMORE_LAUNCHER_NODE%" goto missing_scripts\n' +
      '"%INISHMORE_LAUNCHER_NODE%" "%SCRIPTS_DIR%\\start-tray.cjs"');
  return text.includes('\r\n') ? updated.replace(/\n/g,'\r\n') : updated;
}

function install(root) {
  const entry = path.join(root,'Start-Inishmore.cmd');
  const app = path.join(root,'app');
  const folder = path.join(app,'launcher');
  const backup = entry+'.before-tray.bak';
  const read = file => fs.readFileSync(file,'utf8');
  if (fs.existsSync(path.join(root,'.git')) || !fs.lstatSync(entry).isFile() ||
      !fs.lstatSync(app).isDirectory()) return 'custom';
  const original = read(entry);
  const updated = rewrite(original);
  if (!updated) {
    return fs.existsSync(backup) && rewrite(read(backup)) === original ? 'restart' : 'custom';
  }
  if (fs.existsSync(backup) && read(backup) !== original) return 'custom';

  // Do not touch the live supervisor. Prepare the replacement beside the
  // original first, and swap the CMD only after every asset has been checked.
  const temp = fs.mkdtempSync(path.join(root,'.inishmore-tray-'));
  try {
    if (!fs.existsSync(folder)) {
      const stage = path.join(temp,'launcher');
      fs.mkdirSync(stage);
      for (const name of assets) fs.copyFileSync(path.join(source,name),path.join(stage,name));
      fs.renameSync(stage,folder);
    }
    if (!fs.lstatSync(folder).isDirectory() || !assets.every(name =>
      fs.readFileSync(path.join(folder,name)).equals(fs.readFileSync(path.join(source,name))))) return 'custom';
    const candidate = path.join(temp,'Start-Inishmore.cmd');
    fs.writeFileSync(candidate,updated);
    if (!fs.existsSync(backup)) fs.writeFileSync(backup,original,{flag:'wx'});
    if (read(entry) !== original) return 'custom';
    fs.renameSync(candidate,entry);
    return 'restart';
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
}

function migrate(env, appDir) {
  if (!env.PS_SCRIPT || !env.LOCALAPPDATA || !env.INISHMORE_LAUNCHER_NODE ||
      env.INISHMORE_SKIP_UPDATE === '1') return;
  const root = path.dirname(path.dirname(env.PS_SCRIPT));
  const matches = (file,expected) => path.resolve(file).toLowerCase() === path.resolve(expected).toLowerCase();
  if (!matches(env.PS_SCRIPT,path.join(root,'scripts','Start-Inishmore.ps1')) ||
      !matches(env.INISHMORE_LAUNCHER_NODE,path.join(root,'runtime','node.exe'))) return;
  const id = digest(root.toLowerCase()).slice(0,16).toUpperCase();
  const sha = path.basename(path.dirname(appDir));
  if (!/^[0-9a-f]{40}$/.test(sha) ||
      !matches(appDir,path.join(env.LOCALAPPDATA,'InishmoreOS','updates',id,sha,'app'))) return;
  try { return install(root); }
  catch { return 'unavailable'; }
}

module.exports = { migrate, rewrite };
