'use strict';

const path = require('node:path');
const { createInterface } = require('node:readline');
const { version } = require('../version.json');

const states = new Set(['checking', 'current', 'restarting', 'applied', 'failed', 'rollback', 'manual']);
const reasons = new Set(['network','timeout','certificate','access','limit','space','folder','verification','changed','download','worker']);
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value : null;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;

// Keep the health contract unchanged. Only the local supervisor can publish
// status. Never return local paths, command output or diagnostic text to LAN clients.
function updateStatus(input) {
  const running = revision(path.basename(path.resolve(__dirname, '../..')));
  const status = { version, startedAt: new Date().toISOString(), running,
    state: input ? 'unreported' : 'manual', main: null, checkedAt: null, appliedAt: null };
  if (input) {
    createInterface({input, terminal: false}).on('line', line => {
      let event;
      try { event = JSON.parse(line.trim()); } catch { return; }
      if (!states.has(event?.state)) return;
      const main = revision(event.main);
      const checkedAt = date(event.checkedAt);
      const appliedAt = date(event.appliedAt);
      if (['current', 'applied', 'restarting'].includes(event.state) && !(main && checkedAt)) return;
      if (event.state === 'applied' && (running !== main || !appliedAt)) return;
      Object.assign(status, { state: event.state, main, checkedAt, appliedAt,
        reason: event.state === 'failed' && reasons.has(event.reason) ? event.reason : undefined,
        canForce: event.canForce === true && event.state !== 'manual' });
    });
  }
  return status;
}
module.exports = updateStatus;
