'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const upstream = 'https://github.com/clipper-dev/inishmore-os.git';
const bundledGit = path.resolve(__dirname, '../../runtime/git/cmd/git.exe');

function stage(cache, current, git = bundledGit, remote = upstream, active = current) {
  fs.mkdirSync(cache, { recursive: true });
  const run = (...args) => execFileSync(git, args, {
    cwd: cache, windowsHide: true, timeout: 120000, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' }
  }).trim();
  const head = run('-c', 'http.sslBackend=schannel', 'ls-remote', remote, 'refs/heads/main').split(/\s/)[0];
  if (!/^[a-f0-9]{40}$/.test(head)) throw Error('Missing main');
  if (head === current) return;
  const pending = path.join(cache, 'pending');
  const target = path.join(cache, head);
  if (!fs.existsSync(target)) {
    fs.rmSync(pending, { recursive: true, force: true });
    run('-c', 'http.sslBackend=schannel', 'clone', '--no-checkout', '--depth=1',
      '--filter=blob:none', '--branch=main', remote, 'pending');
    if (run('-C', pending, 'rev-parse', 'HEAD') !== head) throw Error('Branch changed');
    run('-C', pending, '-c', 'http.sslBackend=schannel', 'checkout', 'HEAD', '--', 'app');
    fs.rmSync(path.join(pending, '.git'), { recursive: true });
    execFileSync(process.execPath, ['--check', path.join(pending, 'app/server.js')], { windowsHide: true });
    fs.renameSync(pending, target);
  }
  for (const name of fs.readdirSync(cache)) {
    if (/^[a-f0-9]{40}$/.test(name) && name !== active && name !== head)
      fs.rmSync(path.join(cache, name), { recursive: true, force: true });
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

function check(cache, current, active, git = bundledGit, remote = upstream) {
  const revision = stage(cache, current, git, remote, active);
  if (!revision) return {head: current, changed: false};
  const root = active ? path.join(cache, active) : path.resolve(__dirname, '../..');
  return {head: revision, changed: !identical(path.join(root, 'app'), path.join(cache, revision, 'app'))};
}

module.exports = stage;
if (require.main === module) {
  try {
    console.log(JSON.stringify(check(process.argv[2], process.argv[3] || '', process.argv[4] || '')));
  } catch {
    process.exitCode = 1;
  }
}
