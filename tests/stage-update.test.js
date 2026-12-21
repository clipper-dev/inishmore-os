const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const stage = require('../app/launcher/stage-update.cjs');

test('stages only app, skips unchanged main and preserves the last good release', t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'portable test '));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const cache = path.join(root, 'cache');
  const git = (...args) => require('node:child_process').execFileSync('git', args, {cwd: root});
  git('init', '-b', 'main');
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'other'), 'ignore');
  function publish(code) {
    fs.writeFileSync(path.join(root, 'app/server.js'), code);
    git('add', 'app', 'other');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'test');
  }
  publish('1');
  const first = stage(cache, '', 'git', root);
  assert.deepEqual(fs.readdirSync(path.join(cache, first)), ['app']);
  assert.equal(stage(cache, first, 'git', root), undefined);
  publish('2');
  const second = stage(cache, first, 'git', root);
  assert.notEqual(first, second);
  publish('invalid {');
  assert.throws(() => stage(cache, second, 'git', root));
  assert.equal(fs.readFileSync(path.join(cache, second, 'app/server.js'), 'utf8'), '2');
});
