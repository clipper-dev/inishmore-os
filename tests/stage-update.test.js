const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const stage = require('../app/launcher/stage-update.cjs');

test('stages only app, skips unchanged main and preserves the last good release', async t => {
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
  const first = await stage(cache, '', 'git', root);
  assert.deepEqual(fs.readdirSync(path.join(cache, first)), ['app']);
  assert.equal(await stage(cache, first, 'git', root), undefined);
  publish('2');
  const second = await stage(cache, first, 'git', root);
  assert.notEqual(first, second);
  publish('invalid {');
  await assert.rejects(() => stage(cache, second, 'git', root));
  assert.equal(fs.readFileSync(path.join(cache, second, 'app/server.js'), 'utf8'), '2');
});

test('blocked Git falls back to HTTPS, reuses only verified files and rejects incomplete downloads', async t => {
  const {createHash} = require('node:crypto');
  const cache = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'shared drive '));
  t.after(() => fs.rmSync(cache, {recursive:true, force:true}));
  const active = 'a'.repeat(40), head = 'b'.repeat(40), treeId = 'c'.repeat(40);
  const old = path.join(cache,active,'app');
  fs.mkdirSync(old,{recursive:true});
  fs.writeFileSync(path.join(old,'server.js'),'1');
  fs.writeFileSync(path.join(old,'version.json'),'bad');
  const files = {'server.js':'1','version.json':'123','launcher/stage-update.cjs':'2','web/Inishmore-OS.html':'Hello'};
  const tree = Object.entries(files).map(([name,data])=>({
    type:'blob',mode:'100644',path:name,size:data.length,
    sha:createHash('sha1').update('blob '+data.length+'\0'+data).digest('hex')
  }));
  let bad = true;
  const downloaded = [];
  const get = async url => {
    if (url.endsWith('ref/heads/main')) return JSON.stringify({object:{sha:head}});
    if (url.endsWith('trees/'+head)) return JSON.stringify({tree:[{type:'tree',path:'app',sha:treeId}]});
    if (url.endsWith('trees/'+treeId+'?recursive=1')) return JSON.stringify({tree});
    assert.ok(url.startsWith('https://raw.githubusercontent.com/clipper-dev/inishmore-os/'+head+'/app/'));
    const name = url.split('/app/')[1];
    downloaded.push(name);
    return Buffer.from(bad ? 'xyz' : files[name]);
  };
  const run = () => stage(cache,active,path.join(cache,'no-git'),undefined,active,get);
  await assert.rejects(run(),{reason:'verification'});
  assert.deepEqual(fs.readdirSync(cache),[active]);
  tree.push({...tree[0],path:'../other'});
  await assert.rejects(run(),{reason:'verification'});
  tree.pop();
  bad = false;
  downloaded.length = 0;
  fs.mkdirSync(path.join(cache,head));
  assert.equal(await run(),head);
  assert.deepEqual(downloaded,['version.json','launcher/stage-update.cjs','web/Inishmore-OS.html']);
  assert.equal(fs.readFileSync(path.join(old,'version.json'),'utf8'),'bad');
  for (const [name,text] of Object.entries(files)) {
    assert.equal(fs.readFileSync(path.join(cache,head,'app',name),'utf8'),text);
  }
});
