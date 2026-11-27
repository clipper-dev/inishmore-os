'use strict';

const { createHash } = require('node:crypto');

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_BUFFERED_BYTES = 100 * 1024 * 1024;
const META = 'id, entry_id AS entryId, name, size, mime, created_at AS createdAt';
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function httpError(status, message) {
  return Object.assign(new Error(message), { status, statusCode: status });
}

function recognisedImage(data) {
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG)) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 6 && /^GIF8[79]a$/.test(data.toString('ascii', 0, 6))) return 'image/gif';
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return 'application/octet-stream';
}

function descriptor(row) {
  const { id, entryId, name, size, mime, createdAt } = row;
  const isImage = mime.startsWith('image/');
  const downloadUrl = '/api/attachments/' + id;
  return { id, entryId, name, size, mime, createdAt, isImage, downloadUrl, previewUrl: isImage ? downloadUrl + '/preview' : null };
}

function checkedId(text) {
  const id = Number(text);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(404, 'Attachment or entry not found.');
  return id;
}

function checkedName(value) {
  if (typeof value !== 'string' || !value.trim() || value === '.' || value === '..' ||
      Array.from(value).length > 255 || /[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw httpError(400, 'Choose a file with a valid filename of up to 255 characters.');
  }
  return value;
}

function disposition(mode, name) {
  const fallback = name.normalize('NFKD').replace(/[^a-zA-Z0-9 ._()-]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return mode + '; filename="' + fallback + '"; filename*=UTF-8\'\'' + encoded;
}

function initAttachmentStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS co_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES co_entries(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      size INTEGER NOT NULL CHECK (size BETWEEN 0 AND 26214400),
      mime TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      request_key TEXT,
      digest TEXT,
      content BLOB NOT NULL CHECK (length(content) = size),
      UNIQUE(entry_id, request_key)
    );
    CREATE INDEX IF NOT EXISTS co_attachments_by_entry ON co_attachments(entry_id, id);
  `);
  // The attachment store can also be used with a standalone entries table.
  const scoped = db.prepare("SELECT 1 FROM pragma_table_info('co_tabs') WHERE name='archived'").get();
  const activeEntry = scoped ? `SELECT e.id FROM co_entries e JOIN co_tabs t ON e.tab_id=t.id
    JOIN co_workbooks w ON t.workbook_id=w.id WHERE t.archived=0 AND w.archived=0` : 'SELECT id FROM co_entries';
  const parent = db.prepare('SELECT id FROM co_entries WHERE id = ?');
  const writable = db.prepare('SELECT id FROM ('+activeEntry+') WHERE id = ?');
  function checkWritable(entryId) {
    if (!parent.get(entryId)) throw httpError(404,'The entry no longer exists.');
    if (!writable.get(entryId)) throw httpError(409,'Restore this workbook or tab before changing its attachments.');
  }
  const lookup = db.prepare('SELECT ' + META + ' FROM co_attachments WHERE id = ?');
  const matching = db.prepare('SELECT ' + META + ', digest FROM co_attachments WHERE entry_id = ? AND request_key = ?');
  const contents = db.prepare('SELECT content FROM co_attachments WHERE id = ?');
  const list = db.prepare('SELECT ' + META + ' FROM co_attachments WHERE entry_id IN (SELECT value FROM json_each(?)) ORDER BY entry_id, id');
  const insert = db.prepare(`
    INSERT INTO co_attachments(entry_id, name, size, mime, request_key, digest, content)
    SELECT id, ?, ?, ?, ?, ?, ? FROM (${activeEntry}) WHERE id = ?
    ON CONFLICT(entry_id, request_key) DO NOTHING
    RETURNING ${META}
  `);
  const remove = db.prepare('DELETE FROM co_attachments WHERE id = ? AND entry_id IN ('+activeEntry+')');
  let reservedBytes = 0;

  function metadataForEntries(ids) {
    const result = new Map(ids.map(id => [id, []]));
    if (ids.length) {
      for (const row of list.iterate(JSON.stringify(ids))) result.get(row.entryId).push(descriptor(row));
    }
    return result;
  }

  // Reserve before reading. A slow or chunked sender cannot push the process
  // over the shared upload budget. Disconnects never create partial DB rows.
  async function withBody(req, consume) {
    const announced = req.headers['content-length'];
    const reservation = announced === undefined ? MAX_ATTACHMENT_BYTES : Number(announced);
    if (!Number.isSafeInteger(reservation) || reservation < 0) throw httpError(400, 'Invalid attachment size.');
    if (reservation > MAX_ATTACHMENT_BYTES) throw httpError(413, 'Each attachment can be up to 25 MiB.');
    if (reservedBytes + reservation > MAX_BUFFERED_BYTES) {
      throw httpError(503, 'Other files are uploading. Retry this file in a moment.');
    }
    reservedBytes += reservation;
    try {
      const data = await new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        function cleanup() {
          req.removeListener('data', onData);
          req.removeListener('end', onEnd);
          req.removeListener('error', onError);
          req.removeListener('aborted', onError);
        }
        function fail(error) {
          cleanup();
          req.resume();
          reject(error);
        }
        function onData(chunk) {
          size += chunk.length;
          if (size > reservation) return fail(httpError(413, 'Each attachment can be up to 25 MiB.'));
          chunks.push(chunk);
        }
        function onEnd() {
          cleanup();
          if (announced !== undefined && size !== reservation) {
            reject(httpError(400, 'The upload ended before the file arrived.'));
          } else {
            resolve(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size));
          }
        }
        function onError() {
          fail(httpError(400, 'The upload was interrupted.'));
        }
        if (req.aborted || req.destroyed) return onError();
        req.on('data', onData);
        req.once('end', onEnd);
        req.once('error', onError);
        req.once('aborted', onError);
      });
      return consume(data);
    } finally {
      reservedBytes -= reservation;
    }
  }

  // Publish the rejection immediately, and let the incoming stream finish
  // before closing. A browser still sending its buffer can then read the 413.
  function rejectOversize(req, res, error) {
    const body = JSON.stringify({ error: error.message });
    res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
    res.write(body);
    let timer;
    function finish() {
      clearTimeout(timer);
      req.removeListener('end', finish);
      req.removeListener('close', finish);
      if (!res.writableEnded) res.end();
    }
    if (req.readableEnded || req.destroyed) { finish(); return; }
    req.once('end', finish);
    req.once('close', finish);
    timer = setTimeout(finish, 5000);
    timer.unref();
    req.resume();
  }

  async function upload(req, res, url, entryId) {
    checkWritable(entryId);
    const name = checkedName(url.searchParams.get('name'));
    const requestKey = req.headers['idempotency-key'] ?? null;
    if (requestKey !== null && (typeof requestKey !== 'string' || !/^[a-zA-Z0-9.:_-]{1,128}$/.test(requestKey))) {
      throw httpError(400, 'Invalid upload retry key.');
    }
    const { row, created } = await withBody(req, data => {
      const digest = requestKey === null ? null : createHash('sha256').update(data).digest('hex');
      const added = insert.get(name, data.length, recognisedImage(data), requestKey, digest, data, entryId);
      if (added) return { row: added, created: true };
      const existing = requestKey === null ? null : matching.get(entryId, requestKey);
      if (!existing) { checkWritable(entryId); throw httpError(404,'The entry no longer exists.'); }
      if (existing.name !== name || existing.digest !== digest) throw httpError(409, 'This upload retry key belongs to another file.');
      return { row: existing, created: false };
    });
    const file = descriptor(row);
    const body = JSON.stringify(file);
    res.writeHead(created ? 201 : 200, { 'Content-Type': 'application/json; charset=utf-8', 'Location': file.downloadUrl,
      'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }

  async function handle(req, res, url) {
    const entryRoute = /^\/api\/entries\/(\d+)\/attachments$/.exec(url.pathname);
    const fileRoute = /^\/api\/attachments\/(\d+)(\/preview)?$/.exec(url.pathname);
    if (!entryRoute && !fileRoute) return false;
    if (entryRoute) {
      const entryId = checkedId(entryRoute[1]);
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        throw httpError(405, 'Use POST to attach a file.');
      }
      try {
        await upload(req, res, url, entryId);
      } catch (error) {
        if (error.status === 413) {
          rejectOversize(req, res, error);
          return true;
        }
        if (!req.complete) req.resume();
        throw error;
      }
      return true;
    }

    const id = checkedId(fileRoute[1]), preview = Boolean(fileRoute[2]);
    if (req.method === 'DELETE' && !preview) {
      if (!remove.run(id).changes) {
        const retained=lookup.get(id);
        if (retained) checkWritable(retained.entryId);
        throw httpError(404, 'The attachment no longer exists.');
      }
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', preview ? 'GET, HEAD' : 'GET, HEAD, DELETE');
      throw httpError(405, 'This method is unavailable for this attachment.');
    }
    const row = lookup.get(id);
    if (!row) throw httpError(404, 'The attachment no longer exists.');
    if (preview && !row.mime.startsWith('image/')) throw httpError(415, 'Open this attachment as a download.');
    const bytes = req.method === 'HEAD' ? null : contents.get(id);
    if (req.method === 'GET' && !bytes) throw httpError(404, 'The attachment no longer exists.');
    res.writeHead(200, { 'Content-Type': preview ? row.mime : 'application/octet-stream',
      'Content-Length': row.size, 'Content-Disposition': disposition(preview ? 'inline' : 'attachment', row.name),
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.end(bytes?.content);
    return true;
  }

  return { handle, metadataForEntries };
}

module.exports = { initAttachmentStore, MAX_ATTACHMENT_BYTES };
