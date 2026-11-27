'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const markup = readFileSync(join(__dirname, '../app/web/data/fire-doors.html'), 'utf8');
const dataset = markup.match(/id="dataset">([\s\S]*?)<\/script>/)[1];
const script = markup.match(/<script>\s*\(\(\) => \{[\s\S]*?<\/script>/)[0].slice(8, -9);
const { doors: [door] } = JSON.parse(dataset);

class Element extends EventTarget {
  textContent = '';
  value = '';
  dataset = {};
  hidden = true;

  showModal() { this.open = true; }
  close() {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  }
}

function setup() {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  get('dataset').textContent = dataset;
  const window = new EventTarget();
  let allowDiscard = false;
  window.confirm = () => allowDiscard;
  let stored = null;
  let quotaExceeded = false;
  const localStorage = {
    getItem: () => stored,
    setItem(key, value) {
      if (quotaExceeded) throw new Error('Storage quota reached');
      stored = value;
    }
  };
  runInNewContext(script, {
    document: { addEventListener() {}, getElementById: get },
    location: { pathname: '/data/fire-doors.html' },
    crypto: globalThis.crypto,
    localStorage,
    window,
  });
  return {
    get,
    window,
    allowDiscard: () => { allowDiscard = true; },
    failWrites: value => { quotaExceeded = value; },
    readStorage: () => JSON.parse(stored),
  };
}

function startInspection(get) {
  get('newbtn').onclick();
  get('date').value = '2026-11-24';
  get('inspector').value = 'Test watch';
  get('newForm').dispatchEvent(new Event('submit', { cancelable: true }));
}

function openDoor(get) {
  get('list').onclick({ target: { closest: () => ({ dataset: { door: door.id } }) } });
}

test('a browser storage failure keeps the entry in memory and offers recovery', () => {
  const { get, window, failWrites, readStorage } = setup();
  startInspection(get);
  openDoor(get);
  get('m0').value = 'N/A';
  get('editremark').value = 'Test observation';
  failWrites(true);
  get('doorForm').dispatchEvent(new Event('submit', { cancelable: true }));

  assert.equal(get('storageerror').hidden, false);
  assert.match(get('status').textContent, /session only/);
  assert.match(get('list').innerHTML, /Test observation/);
  assert.equal(get('savebtn').disabled, false);
  assert.equal(window.dispatchEvent(new Event('beforeunload', { cancelable: true })), false);
  assert.equal(readStorage().records[0].entries[door.id], undefined);

  failWrites(false);
  get('record').onchange();
  assert.equal(readStorage().records[0].entries[door.id].r, 'Test observation');
  assert.equal(get('storageerror').hidden, true);
  assert.equal(window.dispatchEvent(new Event('beforeunload', { cancelable: true })), true);
});

test('Escape asks before discarding edits in the door form', () => {
  const { get, allowDiscard } = setup();
  startInspection(get);
  openDoor(get);
  const dialog = get('doorDialog');
  dialog.dispatchEvent(new Event('input'));

  assert.equal(dialog.dispatchEvent(new Event('cancel', { cancelable: true })), false);
  assert.equal(dialog.open, true);

  allowDiscard();
  assert.equal(dialog.dispatchEvent(new Event('cancel', { cancelable: true })), true);
});
