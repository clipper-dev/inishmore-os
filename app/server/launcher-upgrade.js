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

// The app runs from the per-user cache. Windows loads its tray scripts from
// the original ZIP folder on the next launch. Replace only known stock files.
const previous = {
  'Launcher-Tray.ps1': [
    '8aff6c03736da11eb2de0ca8db02f41f61d0d4a173bd48e1c71df28ffdf08607',
    'a6176d9b746c6caf9c29b680209c15aa601011f8e64ae1b9c195b05d8d895aaf'
  ],
  'stage-update.cjs': [
    '5814c2ad34186ad2b01562b51d1ae111c26ec87a4000ea92af086096e5da504a'
  ],
  'Start-Inishmore.ps1': [
    '948b0e2eca0c90fd3821f498f4d641cbbdf1b560cf8b9681b3a3b214c6c13cfc',
    '7732a649d26cdd0a5d7488d95fc3f26d96d305e4e04b85797a19050024716ca7',
    '2559677bd90cdc2127f19f205563f797785ccc57c391cae4da3ecf78d12c9d9a'
  ],
  'start-tray.cjs': [
    'dae95e1b3991e3623ef14a3ad0ae5ff94955ab905c53fe4b100c5c1b4ca1f12a',
    '025d4368ce2562beeb351d8a21f36c33a3f7818f612493d76080b58765a230df'
  ]
};
function refreshTray(root) {
  const entry = path.join(root,'Start-Inishmore.cmd');
  const app = path.join(root,'app');
  const folder = path.join(app,'launcher');
  const hash = file => digest(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n'));
  if (fs.existsSync(path.join(root,'.git')) || !fs.lstatSync(entry).isFile() ||
      hash(entry) !== '3fb71e8c3840076ab7dca63647134e6c6a71aad3c0dac4ea45c7d616455e08a5' ||
      !fs.lstatSync(app).isDirectory() || !fs.lstatSync(folder).isDirectory()) return 'custom';

  const pending = [];
  for (const [name,old] of Object.entries(previous)) {
    const file = path.join(folder,name);
    const next = path.join(source,name);
    if (!fs.lstatSync(file).isFile()) return 'custom';
    const current = hash(file);
    if (current === hash(next)) continue;
    if (!old.includes(current)) return 'custom';
    pending.push({name,old:current,file,next});
  }
  if (!pending.length) return;
  // Install the supervisor before the bootstrap that waits for its signal.
  // The next launch can finish a copy interrupted by a share disconnect.
  const backup = fs.mkdtempSync(path.join(root,'Before-tray-update-'));
  for (const {name,old,file,next} of pending) {
    const staged = path.join(backup,name+'.new');
    fs.copyFileSync(file,path.join(backup,name));
    fs.copyFileSync(next,staged);
    if (hash(file) !== old || hash(staged) !== hash(next)) return 'custom';
    fs.renameSync(staged,file);
  }
  return 'restart';
}

function migrate(env, appDir) {
  if (!env.PS_SCRIPT || !env.LOCALAPPDATA || !env.INISHMORE_LAUNCHER_NODE ||
      env.INISHMORE_SKIP_UPDATE === '1') return;
  const parent = path.dirname(path.dirname(env.PS_SCRIPT));
  const modern = path.basename(parent).toLowerCase() === 'app' &&
    path.basename(path.dirname(env.PS_SCRIPT)).toLowerCase() === 'launcher';
  const root = modern ? path.dirname(parent) : parent;
  const matches = (file,expected) => path.resolve(file).toLowerCase() === path.resolve(expected).toLowerCase();
  const scripts = modern ? path.join(root,'app','launcher') : path.join(root,'scripts');
  if (!matches(env.PS_SCRIPT,path.join(scripts,'Start-Inishmore.ps1')) ||
      !matches(env.INISHMORE_LAUNCHER_NODE,path.join(root,'runtime','node.exe'))) return;
  const id = digest(root.toLowerCase()).slice(0,16).toUpperCase();
  const sha = path.basename(path.dirname(appDir));
  if (!/^[0-9a-f]{40}$/.test(sha) ||
      !matches(appDir,path.join(env.LOCALAPPDATA,'InishmoreOS','updates',id,sha,'app'))) return;
  try {
    if (modern) return refreshTray(root);
    const result = install(root);
    // A v1.1 process may have migrated its CMD already without being closed.
    if (result === 'restart') return refreshTray(root) || result;
    return result;
  }
  catch { return 'unavailable'; }
}

module.exports = { migrate, rewrite };
