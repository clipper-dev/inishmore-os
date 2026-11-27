'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setImmediate } = require('node:timers/promises');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const web = path.join(__dirname, '../app/web/data');
const markup = readFileSync(path.join(web, 'mooring.html'), 'utf8');
const script = readFileSync(path.join(web, 'mooring/mooring.js'), 'utf8');
const inspectionDate = '2026-01-12';

class Element extends EventTarget {
  children = [];
  dataset = {};
  classList = { toggle() {} };
  textContent = '';
  value = '';

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
  scrollIntoView() {}
  click() {
    this.onclick?.();
    this.dispatchEvent(new Event('click'));
  }
}

function setup() {
  const elements = new Map();
  for (const [, id, attributes] of markup.matchAll(/\bid="([^"\n]+)"([^>\n]*)>/g)) {
    const element = new Element();
    element.hidden = /\bhidden\b/.test(attributes);
    elements.set(id, element);
  }
  const get = id => elements.get(id);
  for (const id of ['rope-table', 'diary-table', 'sheet-table']) {
    get(id).tHead = { rows: [new Element()] };
    get(id).tBodies = [new Element()];
  }
  const rope = { id: 'test-rope', name: 'Test rope', revision: 1, status: 'in-service' };
  const sheet = Promise.withResolvers();
  const requests = [];
  let discardConfirmed = false;
  const prompts = [];
  runInNewContext(script, {
    URL,
    crypto: globalThis.crypto,
    Node: Element,
    window: new EventTarget(),
    location: { href: 'http://127.0.0.1:3000/data/mooring.html' },
    document: { createElement: () => new Element(), getElementById: get, querySelectorAll: () => [] },
    confirm(message) { prompts.push(message); return discardConfirmed; },
    async fetch(url) {
      requests.push(url.pathname);
      if (url.pathname === '/api/mooring') return Response.json({ stations: [], ropes: [rope], inspections: [] });
      if (url.pathname === '/api/mooring/ropes/test-rope/history') {
        return Response.json({ events: [{ date: inspectionDate, kind: 'Inspection', inspectionDate }] });
      }
      if (url.pathname === '/api/mooring/inspections/' + inspectionDate) return sheet.promise;
      throw Error('Unexpected request ' + url.pathname);
    }
  });
  return { get, sheet, requests, prompts, confirmDiscard: () => { discardConfirmed = true; } };
}

test('an inspection link preserves a dirty rope diary entry when discard is declined', async () => {
  const { get, requests, prompts, confirmDiscard, sheet } = setup();
  await setImmediate();
  get('rope-table').tBodies[0].children[0].children[0].children[0].click();
  await setImmediate();
  get('open-event').click();
  get('event-note').value = 'Working draft';
  get('event-form').oninput();
  const inspectionLink = get('event-list').children[0].children[3];
  inspectionLink.click();

  assert.deepEqual(prompts, ['Discard the unsaved diary entry?']);
  assert.equal(get('history-dialog').open, true);
  assert.equal(get('event-note').value, 'Working draft');
  assert.equal(requests.length, 2);

  confirmDiscard();
  inspectionLink.click();
  sheet.resolve(Response.json({ sheet: null }));
  await setImmediate();

  assert.equal(get('history-dialog').open, false);
  assert.equal(get('sheet-panel').hidden, false);
});

test('a slow inspection response leaves the user on the rope register after changing views', async () => {
  const { get, sheet } = setup();
  await setImmediate();
  get('go-inspections').click();
  get('new-sheet').click();
  get('open-day').value = inspectionDate;
  get('date-form').onsubmit(new Event('submit', { cancelable: true }));

  assert.match(get('sheet-load-status').textContent, /Opening the inspection sheet/);
  assert.equal(get('sheet-load-status').hidden, false);
  get('go-register').click();
  sheet.resolve(Response.json({ sheet: null }));
  await setImmediate();

  assert.equal(get('register').hidden, false);
  assert.equal(get('inspections').hidden, true);
  assert.equal(get('sheet-panel').hidden, true);
  assert.equal(get('sheet-load-status').hidden, true);
});
