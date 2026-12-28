'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const webRoot = path.join(__dirname, 'web');
const updateStatus = require('./server/update-status');
const health = { status: 'ok', app: 'inishmore-os' };
const allowedFiles = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}));
const jsonLimit = 1024 * 1024;
function fail(status, message) { return Object.assign(new Error(message), {status}); }
function sendJson(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value));
}
async function readJson(req) {
  if (+req.headers['content-length'] > jsonLimit) { req.resume(); throw fail(413, 'Data too large'); }
  // Drain an oversized chunked request without retaining extra bytes.
  const chunks = []; let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total <= jsonLimit) chunks.push(chunk);
  }
  if (total > jsonLimit) throw fail(413, 'Data too large');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw fail(400, 'Invalid request'); }
}
function guardWrite(req) {
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return;
  if (req.headers['sec-fetch-site'] === 'cross-site') throw fail(403,'Open Inishmore OS on its own server to make changes.');
  if (req.headers.origin) {
    let origin;
    try { origin = new URL(req.headers.origin); } catch { throw fail(403,'Invalid request origin.'); }
    if (!['http:','https:'].includes(origin.protocol) || origin.host.toLowerCase() !== req.headers.host?.toLowerCase())
      throw fail(403,'Open Inishmore OS on its own server to make changes.');
  }
}
function localDashboard(req) {
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '');
}
function defaultDbPath() {
  if (process.env.INISHMORE_DB_PATH) return path.resolve(process.env.INISHMORE_DB_PATH);
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const localDb = path.join(localAppData, 'InishmoreOS', 'data', 'inishmore.db');
    const previousDb = 'C:\\InishmoreOS\\data\\inishmore.db';
    return !fs.existsSync(localDb) && fs.existsSync(previousDb) ? previousDb : localDb;
  }
  return path.join(os.homedir(), '.local', 'share', 'InishmoreOS', 'inishmore.db');
}
function instanceId(rootDir, dbPath) {
  return createHash('sha256').update(JSON.stringify([rootDir, dbPath])).digest('hex');
}
function within(folder, filename) {
  const rel = path.relative(folder, filename);
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep);
}
function legacyData(db) {
  db.exec('CREATE TABLE IF NOT EXISTS app_data (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  const get = db.prepare('SELECT value FROM app_data WHERE key=?');
  const set = db.prepare('INSERT INTO app_data(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP');
  return async (req,res,url) => {
    if (!url.pathname.startsWith('/api/data/')) return false;
    let key;
    try { key = decodeURIComponent(url.pathname.slice(10)); } catch { throw fail(400,'Invalid key'); }
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(key)) throw fail(400,'Invalid key');
    if (req.method === 'GET') {
      const row = get.get(key);
      sendJson(res,200,row ? JSON.parse(row.value) : null);
    } else if (req.method === 'PUT') {
      const value = await readJson(req);
      set.run(key, JSON.stringify(value)); sendJson(res,200,{success:true});
    } else { res.setHeader('Allow','GET, PUT'); throw fail(405,'Method not allowed'); }
    return true;
  };
}
function staticFiles(root, extraPublic) {
  const roots = [path.resolve(root), ...new Set([extraPublic,path.join(root,'public')].filter(Boolean).map(s=>path.resolve(s)))];
  return async function serve(req,res,pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow','GET, HEAD'); throw fail(405,'Method not allowed');
    }
    let relative;
    try { relative = decodeURIComponent(pathname).replace(/^\//,''); } catch { throw fail(400,'Invalid file name.'); }
    if (relative === '' || relative === 'index.html') relative = 'Inishmore-OS.html';
    if (relative.includes('\\') || relative.includes(':') || relative.split('/').some(p=>!p || p[0]==='.' || /[\u0000-\u001f\u007f]/.test(p)))
      throw fail(404,'File not found.');
    const mime = allowedFiles.get(path.extname(relative).toLowerCase());
    if (!mime) throw fail(404,'File not found.');
    for (const [i,folder] of roots.entries()) {
      if (i===0 && relative!=='Inishmore-OS.html' && !relative.startsWith('data/')) continue;
      const resolved = path.resolve(folder, relative);
      let absolute, info;
      try {
        const boundary = await fs.promises.realpath(folder);
        absolute = await fs.promises.realpath(resolved);
        if (!within(boundary, absolute)) continue;
        info = await fs.promises.stat(absolute);
      } catch (err) {
        if (['ENOENT','ENOTDIR'].includes(err.code)) continue;
        throw err;
      }
      if (!info.isFile()) continue;
      res.writeHead(200,{'Content-Type':mime,'Content-Length':info.size,'Cache-Control':'no-cache'});
      if (req.method==='HEAD') res.end();
      else await pipeline(fs.createReadStream(absolute),res);
      return;
    }
    throw fail(404,'File not found.');
  };
}
function createApp({
  dbPath = defaultDbPath(), rootDir = webRoot, publicDir = process.env.INISHMORE_PUBLIC_DIR,
  server = http.createServer(), updates = updateStatus(), requestUpdate
} = {}) {
  const {createLogStore,routeLog} = require('./server/log-db');
  const {initAttachmentStore} = require('./server/log-files');
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath),{recursive:true});
  const store = createLogStore(dbPath);
  try {
    const attachments = initAttachmentStore(store.db);
    store.setAttachments(attachments);
    const services = {readJson, sendJson};
    const {createMooring, STATIONS} = require('./server/mooring');
    const ship = require('./server/ship-catalog').createShipCatalog(store.db,{
      stations:STATIONS, listEquipmentJobs:store.listEquipmentJobs, listPlanPins:()=>store.listPlanPins()
    });
    const mooring = createMooring(store.db,{syncEquipment:ship.syncEquipment});
    const inventory = require('./server/inventory').createInventory(store.db);
    const changeovers = require('./server/crew-changeovers').crewChangeovers(store.db);
    const roster = require('./server/crew-roster').crewRoster(store.db);
    const workbook = require('./server/lsa-workbook').lsaWorkbook(store.db,
      path.join(webRoot, 'data', 'lsa', 'IOI-D-039-LSA-Launching-Dates.xlsx'));
    const legacy = legacyData(store.db), serve = staticFiles(rootDir,publicDir);
    const instance = instanceId(rootDir, dbPath);
    server.on('request', async (req,res)=>{
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','same-origin');
      try {
        const url = new URL(req.url,'http://localhost');
        if (url.pathname.startsWith('/api/')) {
          res.setHeader('Cache-Control','no-store'); guardWrite(req);
          if (url.pathname === '/api/updates/check') {
            if (req.method !== 'POST') {
              res.setHeader('Allow', 'POST');
              throw fail(405,'Method not allowed');
            }
            if (!localDashboard(req) || req.headers.origin !== 'http://'+req.headers.host ||
                req.headers['x-inishmore-update'] !== 'check') {
              throw fail(403,'Open Overview on the host PC using localhost.');
            }
            if (!updates.canForce || !requestUpdate) throw fail(409,'Restart the tray launcher to enable updates.');
            if (['checking','restarting'].includes(updates.state)) throw fail(409,'Update already in progress.');
            requestUpdate();
            updates.state = 'checking';
            sendJson(res,202,{state:'checking'});
            return;
          }
          if (url.pathname === '/api/health' || url.pathname === '/api/updates') {
            if (req.method !== 'GET' && req.method !== 'HEAD') {
              res.setHeader('Allow', 'GET, HEAD');
              throw fail(405, 'Method not allowed');
            }
            res.setHeader('X-Inishmore-Instance', instance);
            const local = localDashboard(req);
            sendJson(res, 200, url.pathname === '/api/health' ? health : {
              ...updates, local, canForce: Boolean(local && requestUpdate && updates.canForce),
              lan: local ? onboardAddresses(server.address()) : undefined
            });
            return;
          }
          if (await ship.handle(req,res,url,services)) return;
          if (await mooring(req,res,url,services)) return;
          if (await inventory.handle(req,res,url,services)) return;
          if (await roster(req,res,url,services)) return;
          if (await changeovers(req,res,url,services)) return;
          if (await workbook(req,res,url,services)) return;
          if (await legacy(req,res,url)) return;
          if (await attachments.handle(req,res,url)) return;
          if (await routeLog(req,res,url,store,{readJson,sendJson})) return;
          throw fail(404,'API route not found.');
        }
        await serve(req,res,url.pathname);
      } catch (err) {
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) { res.destroy(); return; }
        const status = Number(err.status || err.statusCode) || 500;
        if(status >= 500) console.error('Request failed:', err.message);
        sendJson(res,status,{error:status>=500?'The server could not finish the request. Check the host window.':err.message});
      }
    });
  } catch (err) { store.close(); throw err; }
  let closed=false;
  function closeDB() { if(!closed){closed=true;store.close();} }
  server.once('close', closeDB);
  return {server, close(){return new Promise((resolve,reject)=>{
    if (!server.listening) {closeDB();resolve();return;}
    server.close(err=>err?reject(err):resolve());
  });}};
}
function backup(dbPath, destination) {
  const {DatabaseSync} = require('node:sqlite');
  if (!fs.existsSync(dbPath)) throw Error('The database has not been created at '+dbPath);
  if (fs.existsSync(destination)) throw Error('Choose a new backup filename. This file already exists.');
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  const db = new DatabaseSync(dbPath,{readOnly:true});
  try { db.exec('PRAGMA busy_timeout=5000'); db.prepare('VACUUM INTO ?').run(destination); }
  finally { db.close(); }
  console.log('SQLite backup saved to '+destination);
}
function hostUrl(host, port) {
  const display = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  return 'http://' + (display.includes(':') ? '[' + display + ']' : display) + ':' + port + '/';
}

// Offer the same addresses in the Windows tray and the host's Overview.
// Only advertise interfaces the server actually listens on.
function onboardAddresses({address, port}) {
  if (address !== '0.0.0.0' && address !== '::') return [];
  let interfaces;
  try { interfaces = os.networkInterfaces(); }
  catch { return []; } // Address discovery must never stop the host.
  return [...new Set(Object.values(interfaces).flat()
    .filter(item => item?.family === 'IPv4' && !item.internal)
    .map(item => hostUrl(item.address, port)))];
}

function openBrowser(url) {
  if (process.platform !== 'win32' || process.env.INISHMORE_NO_BROWSER === '1') return;
  const powerShell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFile(powerShell, ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:INISHMORE_LAUNCH_URL'],
    { windowsHide: true, env: { ...process.env, INISHMORE_LAUNCH_URL: url } },
    err => { if (err) console.log('Open this address in your browser: ' + url); });
}

async function alreadyRunning(url, dbPath) {
  try {
    const response = await fetch(new URL('api/health', url), {
      method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(2000)
    });
    return response.ok && response.headers.get('x-inishmore-instance') === instanceId(webRoot, dbPath);
  } catch {
    return false;
  }
}

async function main() {
  const dbPath = defaultDbPath();
  if (process.argv[2]==='--backup') {
    if (!process.argv[3] || process.argv[4]) throw Error('Usage: node server.js --backup "path-to-new-backup.db"');
    backup(dbPath,path.resolve(process.argv[3])); return;
  }
  const launch = process.argv[2] === '--open' && process.argv.length === 3;
  const supervised = process.argv[2] === '--supervised' && process.argv.length === 3;
  if (process.argv.length > 2 && !launch && !supervised) throw Error('Start with Start-Inishmore.cmd or pass --backup "new-backup.db".');
  const configuredPort = process.env.PORT?.trim() || '3000';
  const port = Number(configuredPort), host = process.env.HOST || '0.0.0.0';
  if (!/^\d{1,5}$/.test(configuredPort) || port > 65535) throw Error('PORT must be an integer from 0 to 65535.');
  if (!fs.existsSync(path.join(webRoot, 'Inishmore-OS.html'))) {
    throw Error('The dashboard file is missing. Extract the whole Inishmore OS folder and try again.');
  }
  const server = http.createServer();
  // Reserve the port before opening or migrating a database.
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    const url = hostUrl(host, port);
    if ((launch || supervised) && await alreadyRunning(url, dbPath)) {
      if (supervised) console.log(JSON.stringify({ state: 'existing', url, port, database: dbPath, node: process.version }));
      else {
        console.log('Inishmore OS is already running at ' + url);
        openBrowser(url);
      }
      return;
    }
    throw Error('Port ' + port + ' is already in use. Stop the other server or set PORT to an available port.');
  }
  let app;
  const databaseCreated = !fs.existsSync(dbPath);
  const updates = updateStatus(supervised ? process.stdin : null);
  try {
    const requestUpdate = supervised ? () => process.stdout.write('INISHMORE_CHECK_NOW\n') : null;
    app = createApp({dbPath, server, updates, requestUpdate});
  } catch (err) {
    server.close();
    if (err.code === 'MODULE_NOT_FOUND') throw Error('An app file is missing. Extract the whole Inishmore OS folder and try again.', {cause: err});
    // SQLite extended result codes keep the primary code in their low byte.
    const cannotWrite = err.code === 'ERR_SQLITE_ERROR' && [8, 14].includes(err.errcode & 0xff);
    if (cannotWrite || ['EACCES', 'EPERM', 'ENOTDIR', 'EEXIST'].includes(err.code)) {
      throw Error('Cannot open the database at ' + dbPath + '. Check that this is a file in a writable folder.', {cause: err});
    }
    throw err;
  }
  const actual = server.address().port;
  const address = hostUrl(host, actual);
  const lan = onboardAddresses(server.address());

  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    if (supervised) process.stdin.pause();
    const deadline = setTimeout(() => server.closeAllConnections(), 2500);
    deadline.unref();
    app.close().catch(err => {
      console.error(err.message);
      process.exitCode = 1;
    }).finally(() => clearTimeout(deadline));
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (supervised) {
    if (process.platform === 'win32') {
      setImmediate(() => {
        updates.launcher = require('./server/launcher-upgrade').migrate(process.env, __dirname);
      });
    }
    // Losing the launcher's input pipe also stops the host when the window is killed.
    process.stdin.once('end', stop);
    process.stdin.once('error', stop);
    process.stdin.resume();
    console.log(JSON.stringify({
      state: 'running', url: address, port: actual, lan, database: dbPath, databaseCreated, node: process.version
    }));
  } else {
    console.log('Open on this PC: ' + address);
    for (const url of lan) console.log('Onboard LAN: ' + url);
    console.log('Database: ' + dbPath + '\nKeep this window open. Press Ctrl+C to stop.');
    if (launch) openBrowser(address);
  }
}
module.exports={createApp,defaultDbPath,backup};
if (require.main===module) {
  main().catch(err => {
    console.error(err.code === 'ERR_UNKNOWN_BUILTIN_MODULE'
      ? 'This app needs Node with built-in SQLite. Use runtime\\node.exe from the Inishmore OS folder.'
      : err.message);
    process.exitCode = 1;
  });
}
