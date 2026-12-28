'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');

const github = 'https://github.com/clipper-dev/inishmore-os.git';
const upstream = github;
const bundledGit = path.resolve(__dirname, '../../runtime/git/cmd/git.exe');
const api = 'https://api.github.com/repos/clipper-dev/inishmore-os/git/';
const raw = 'https://raw.githubusercontent.com/clipper-dev/inishmore-os/';
const valid = id => typeof id === 'string' && /^[a-f0-9]{40}$/.test(id);
const issue = reason => Object.assign(Error(reason), {reason});

function classify(error) {
  if (error.reason) return error.reason;
  const code = error.cause?.code || error.code;
  if (code === 'ENOSPC') return 'space';
  if (['EACCES','EPERM','EBUSY','EROFS','ENAMETOOLONG'].includes(code)) return 'folder';
  if (error.name === 'TimeoutError' || /TIMEOUT|ETIMEDOUT/.test(code)) return 'timeout';
  if (/CERT|TLS|SSL/.test(code)) return 'certificate';
  if (/^E(NOTFOUND|AI_AGAIN|CONN|HOST|NET)/.test(code)) return 'network';
  return 'download';
}

async function download(url) {
  const res = await fetch(url, {headers:{'Cache-Control':'no-cache','User-Agent':'Inishmore-OS'},
    signal: AbortSignal.timeout(url.startsWith(api) ? 25000 : 150000)});
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0') throw issue('limit');
    if ([401,403,407].includes(res.status)) throw issue('access');
    throw issue('download');
  }
  return Buffer.from(await res.arrayBuffer());
}

// Pin both the tree and every download to one revision. A typical update
// only needs two small tree responses and the files that actually changed.
async function copyRelease(head, root, pending, get) {
  const tree = async suffix => {
    const data = JSON.parse(await get(api+'trees/'+suffix));
    if (data.truncated || !Array.isArray(data.tree)) throw issue('verification');
    return data.tree;
  };
  const app = (await tree(head)).find(x => x.type === 'tree' && x.path === 'app');
  if (!valid(app?.sha)) throw issue('verification');
  const files = (await tree(app.sha+'?recursive=1')).filter(x => x.type !== 'tree');
  const names = new Set();
  for (const {path:name,type,mode,size,sha} of files) {
    if (type !== 'blob' || !['100644','100755'].includes(mode) || !valid(sha) ||
        !Number.isSafeInteger(size) || size < 0 || typeof name !== 'string' ||
        !/^[a-zA-Z0-9_@+./-]+$/.test(name) || name.split('/').some(s => !s || s.startsWith('.') || s.endsWith('.')) ||
        names.has(name.toLowerCase())) throw issue('verification');
    names.add(name.toLowerCase());
  }
  for (const name of ['server.js','version.json','launcher/stage-update.cjs','web/inishmore-os.html']) {
    if (!names.has(name)) throw issue('verification');
  }
  for (const {path:name,size,sha} of files) {
    const matches = data => data?.length === size &&
      createHash('sha1').update('blob '+size+'\0').update(data).digest('hex') === sha;
    const source = path.join(root,'app',name);
    const dest = path.join(pending,'app',name);
    let bytes;
    try {
      const file = fs.lstatSync(source);
      if (file.isFile() && file.size === size) bytes = fs.readFileSync(source);
    } catch { /* Missing or unreadable local file. Fetch a verified copy. */ }
    if (!matches(bytes)) {
      bytes = await get(raw+head+'/app/'+name);
      if (!matches(bytes)) throw issue('verification');
    }
    fs.mkdirSync(path.dirname(dest), {recursive:true});
    fs.writeFileSync(dest,bytes,{flag:'wx'});
  }
}

function cleanup(file) {
  try { fs.rmSync(file,{recursive:true,force:true,maxRetries:2}); }
  catch { /* A locked obsolete release must not prevent activation. */ }
}

async function stage(cache, current, git = bundledGit, remote = upstream, active = current, get = download) {
  fs.mkdirSync(cache, {recursive:true});
  // Never mix a test or local remote with the production GitHub endpoints.
  const online = remote === github;
  const run = (timeout,...args) => execFileSync(git,
    ['-c','http.sslBackend=schannel','-c','http.version=HTTP/1.1',...args], {
      cwd:cache, windowsHide:true, timeout, encoding:'utf8', stdio:['ignore','pipe','pipe'],
      env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',
        GIT_CONFIG_GLOBAL:process.platform === 'win32' ? 'NUL' : '/dev/null'}
    }).trim();
  let head, gitAvailable = true;
  try {
    head = run(25000,'ls-remote',remote,'refs/heads/main').split(/\s/)[0];
    if (!valid(head)) throw issue('verification');
  } catch (error) {
    if (!online) throw error;
    gitAvailable = false;
    head = JSON.parse(await get(api+'ref/heads/main')).object?.sha;
    if (!valid(head)) throw issue('verification');
  }
  if (head === current) return;
  if (head === active) return head;
  const root = active ? path.join(cache,active) : path.resolve(__dirname,'../..');
  const target = path.join(cache,head);
  const pending = fs.mkdtempSync(path.join(cache,'pending-'));
  try {
    let useGit = !online, failure;
    if (online) {
      try { await copyRelease(head,root,pending,get); }
      catch (error) {
        if (!gitAvailable || ['folder','space'].includes(classify(error))) throw error;
        failure = error;
        useGit = true;
      }
    }
    if (useGit) {
      // If the API or raw file host is blocked, Git can still transfer app/.
      const repo = path.join(pending,'repo');
      try {
        run(60000,'clone','--no-checkout','--depth=1','--filter=blob:none','--branch=main',remote,repo);
        if (run(15000,'-C',repo,'rev-parse','HEAD') !== head) throw issue('changed');
        run(300000,'-C',repo,'checkout','HEAD','--','app');
      } catch (error) {
        if (!failure || error.reason || classify(error) !== 'download') throw error;
        throw failure;
      }
      cleanup(path.join(pending,'app'));
      fs.renameSync(path.join(repo,'app'),path.join(pending,'app'));
      fs.rmSync(repo,{recursive:true,maxRetries:3});
    }
    try {
      execFileSync(process.execPath,['--check',path.join(pending,'app/server.js')],{windowsHide:true,stdio:'ignore',timeout:15000});
    } catch { throw issue('verification'); }
    // Never activate a partially downloaded or previously damaged cache.
    if (fs.existsSync(target)) fs.rmSync(target,{recursive:true,maxRetries:3});
    fs.renameSync(pending,target);
  } finally { cleanup(pending); }
  for (const name of fs.readdirSync(cache)) {
    if (valid(name) && name !== active && name !== head) cleanup(path.join(cache,name));
  }
  return head;
}

function identical(a, b) {
  const files = fs.readdirSync(a, { recursive: true });
  return files.length === fs.readdirSync(b, { recursive: true }).length &&
    files.every(name => {
      const left = path.join(a, name);
      const right = path.join(b, name);
      if (!fs.existsSync(right)) return false;
      if (fs.statSync(left).isDirectory()) return fs.statSync(right).isDirectory();
      return fs.readFileSync(left).equals(fs.readFileSync(right));
    });
}

async function check(cache,current,active) {
  const revision = await stage(cache,current,bundledGit,upstream,active);
  if (!revision) return {head:current,changed:false};
  const root = active ? path.join(cache,active) : path.resolve(__dirname,'../..');
  return {head:revision,changed:!identical(path.join(root,'app'),path.join(cache,revision,'app'))};
}

module.exports = stage;
if (require.main === module) {
  check(process.argv[2],process.argv[3] || '',process.argv[4] || '').then(
    result => console.log(JSON.stringify(result)),
    error => {
      console.log(JSON.stringify({reason:classify(error)}));
      process.exitCode = 1;
    });
}
