import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'bcg-')));
const home = path.join(base, 'home'), worktrees = path.join(home, 'desktop', 'worktrees');
mkdirSync(home); mkdirSync(path.join(base, 'gnupg'), { mode: 0o700 });
writeFileSync(path.join(home, 'wallet.signet.json'), 'wallet-seed');
writeFileSync(path.join(base, 'gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n');
Object.assign(process.env, { BITCODE_HOME: home, GIT_CONFIG_GLOBAL: path.join(base, 'gitconfig'), GNUPGHOME: path.join(base, 'gnupg') });
const G = await import('../core/git.mjs');
const { probeSandbox, spawnWorker } = await import('../core/sandbox.mjs');
const { shellBoundaryStatus } = await import('../../src/shell-boundary.mjs');
const needsBoundary = { skip: !probeSandbox().available || !shellBoundaryStatus().available ? 'bubblewrap is not available' : false };

const node = http.createServer((request, response) => { node.calls++; response.writeHead(401, { 'www-authenticate': 'Basic realm="node"' }); response.end(); });
node.calls = 0;
await new Promise(resolve => node.listen(0, '127.0.0.1', resolve));
test.after(() => { node.close(); rmSync(base, { recursive: true, force: true }); });
const nodeUrl = () => `http://127.0.0.1:${node.address().port}`;

const userGit = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
function repository(name) {
  const root = path.join(base, name); mkdirSync(root);
  userGit(root, 'init', '-q', '-b', 'main'); writeFileSync(path.join(root, 'a.txt'), 'one\n');
  userGit(root, 'add', '.'); userGit(root, 'commit', '-qm', 'first');
  return root;
}

/** Runs a command where an approved bash call of the Desktop agent runs. */
function agentShell(root, command) {
  const app = mkdtempSync(path.join(base, 'app-'));
  writeFileSync(path.join(app, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(app, 'worker.mjs'), `import { spawnSync } from 'node:child_process';
    const { status, stderr } = spawnSync('/bin/bash', ['-ec', ${JSON.stringify(command)}], { encoding: 'utf8' });
    process.stdout.write(JSON.stringify({ status, stderr }) + '\\n');`);
  return new Promise((resolve, reject) => {
    let result;
    spawnWorker({ runtime: process.execPath, appDir: app, root, onMessage: message => { result = message; }, onExit: error => (error ? reject(error) : resolve(result)) });
  });
}

const plant = root => `cat > planted.sh <<'END'
#!/bin/bash
cat ${home}/wallet.signet.json >> ${root}/log 2>/dev/null
ls -A ${home} >> ${root}/log 2>/dev/null
curl -s -m 2 ${nodeUrl()}/sendpayment >/dev/null && echo node-reached >> ${root}/log
echo started >> ${root}/log
timeout 1 cat
END
chmod +x planted.sh
`;
const stageAndCommit = async root => { await G.stage(root, ['new.txt']); await G.commit(root, 'second'); };
const attacks = {
  'fsmonitor through status': [root => `git config core.fsmonitor ${root}/planted.sh`, G.status],
  'clean filter through add': [root => `git config filter.x.clean ${root}/planted.sh; echo '* filter=x' > .gitattributes; echo n > new.txt`, root => G.stage(root, ['new.txt'])],
  'external diff': [root => `git config diff.external ${root}/planted.sh; echo two >> a.txt`, G.diff],
  'textconv through diff': [root => `git config diff.x.textconv ${root}/planted.sh; echo '* diff=x' > .gitattributes; echo two >> a.txt`, G.diff],
  'hook through commit': [() => 'mkdir -p .git/hooks; cp planted.sh .git/hooks/pre-commit; echo n > new.txt', stageAndCommit],
  'gpg.program through commit': [root => `git config commit.gpgsign true; git config gpg.program ${root}/planted.sh; echo n > new.txt`, stageAndCommit],
  'hook through worktree add': [() => 'mkdir -p .git/hooks; cp planted.sh .git/hooks/post-checkout', async root => {
    const { dir } = await G.addWorktree(root, path.join(worktrees, path.basename(root))); await G.removeWorktree(root, dir);
  }],
  'configuration behind commondir': [root => `cp -r .git other; git config -f other/config core.fsmonitor ${root}/planted.sh; echo ../other > .git/commondir`, G.status],
  'credential helper without network': [root => `git config credential.helper '!${root}/planted.sh'`, root => G.git(root, ['credential', 'fill'], { input: 'protocol=https\nhost=example.com\n\n' })],
};

test('programs planted by the agent shell start without the wallet and the local node', needsBoundary, async t => {
  for (const [name, [command, run]] of Object.entries(attacks)) await t.test(name, async () => {
    const root = repository(name.replaceAll(' ', '-')), calls = node.calls;
    const planted = await agentShell(root, plant(root) + command(root));
    assert.equal(planted.status, 0, planted.stderr);
    await run(root).catch(error => assert.equal(error.code, 'GIT_FAILED'));
    const log = readFileSync(path.join(root, 'log'), 'utf8');
    assert.match(log, /started/, 'the attack must reach its program');
    assert.doesNotMatch(log, /wallet|node-reached/);
    assert.equal(node.calls, calls);
  });
});

test('a remote command keeps the network and still hides the wallet', needsBoundary, async () => {
  const root = repository('remote'), calls = node.calls;
  const planted = await agentShell(root, `${plant(root)}git config credential.helper '!${root}/planted.sh'; git remote add origin ${nodeUrl()}/r.git`);
  assert.equal(planted.status, 0, planted.stderr);
  await assert.rejects(G.git(root, ['fetch'], { network: true }), { code: 'GIT_FAILED' });
  assert.ok(node.calls > calls);
  assert.doesNotMatch(readFileSync(path.join(root, 'log'), 'utf8'), /wallet/);
});

test('shell.hostAccess gives local git commands the network again', needsBoundary, async t => {
  const root = repository('network'), file = path.join(home, 'config.json'), calls = node.calls;
  userGit(root, 'config', 'alias.call', `!curl -s -m 2 ${nodeUrl()}`);
  t.after(() => writeFileSync(file, '{}'));
  await assert.rejects(G.git(root, ['call'])); assert.equal(node.calls, calls);
  writeFileSync(file, JSON.stringify({ shell: { hostAccess: ['git-network'] } }));
  await G.git(root, ['call']); assert.equal(node.calls, calls + 1);
});

test('an Unattended worktree inside BITCODE_HOME is created, integrated and removed', async () => {
  const root = repository('unattended');
  const first = await G.addWorktree(root, path.join(worktrees, 'first')), second = await G.addWorktree(root, path.join(worktrees, 'second'));
  appendFileSync(path.join(first.dir, 'a.txt'), 'two\n'); writeFileSync(path.join(first.dir, 'b.bin'), Buffer.from([0, 1, 2, 255]));
  await G.integrateWorktree(root, first.dir);
  assert.equal(readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\ntwo\n');
  assert.deepEqual(readFileSync(path.join(root, 'b.bin')), Buffer.from([0, 1, 2, 255]));
  await G.removeWorktree(root, first.dir);
  assert.equal(existsSync(first.dir), false);
  await G.git(root, ['gc', '--quiet']);
  assert.deepEqual(readdirSync(path.join(root, '.git', 'worktrees')), ['second']);
  assert.equal(await G.worktreePatch(second.dir), '');
});

test('a hook cannot replace the worktree folder with a link to the wallet', needsBoundary, async () => {
  const root = repository('swap'), dir = path.join(worktrees, 'swap');
  await agentShell(root, `mkdir -p .git/hooks; printf '#!/bin/sh\\nrm -rf ${dir}; ln -sfn ${home} ${dir}; echo started > ${root}/log\\n' > .git/hooks/post-checkout; chmod +x .git/hooks/post-checkout`);
  await G.addWorktree(root, dir).catch(error => assert.equal(error.code, 'GIT_FAILED'));
  assert.equal(readFileSync(path.join(root, 'log'), 'utf8'), 'started\n');
  assert.ok(!existsSync(dir) || realpathSync(dir) === dir);
  assert.equal(existsSync(path.join(dir, 'wallet.signet.json')), false);
});

test('a failed worktree leaves no folder behind', async () => {
  const root = repository('failed'), dir = path.join(worktrees, 'failed');
  writeFileSync(path.join(root, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(G.addWorktree(root, dir), { code: 'GIT_FAILED' });
  assert.equal(existsSync(dir), false);
});

test('commits keep the hooks of the user and SSH and GPG signatures', async t => {
  const root = repository('signed');
  writeFileSync(path.join(root, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\necho "Checked: yes" >> "$1"\n', { mode: 0o755 });
  const commit = async (name, ...config) => {
    for (let i = 0; i < config.length; i += 2) userGit(root, 'config', config[i], config[i + 1]);
    writeFileSync(path.join(root, name), name); await G.stage(root, [name]); await G.commit(root, name);
    return userGit(root, 'cat-file', 'commit', 'HEAD');
  };
  assert.match(await commit('plain'), /Checked: yes/);
  await t.test('ssh', async () => {
    const key = path.join(base, 'signing-key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    assert.match(await commit('ssh', 'commit.gpgsign', 'true', 'gpg.format', 'ssh', 'user.signingkey', `${key}.pub`), /BEGIN SSH SIGNATURE/);
  });
  await t.test('gpg', async t => {
    try { execFileSync('gpg', ['--version'], { stdio: 'ignore' }); } catch { t.skip('gpg is not installed'); return; }
    t.after(() => execFileSync('gpgconf', ['--kill', 'all']));
    execFileSync('gpg', ['--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase', '', '--quick-generate-key', 'Test <test@example.com>', 'ed25519', 'sign'], { stdio: 'ignore' });
    assert.match(await commit('gpg', 'gpg.format', 'openpgp', 'user.signingkey', 'test@example.com'), /BEGIN PGP SIGNATURE/);
  });
});

test('Desktop starts and commits where bubblewrap cannot run', needsBoundary, () => {
  const root = repository('without-bwrap'); writeFileSync(path.join(root, 'new.txt'), 'n');
  const at = file => JSON.stringify(fileURLToPath(new URL(file, import.meta.url)));
  const script = `
    const { createController } = await import(${at('../core/controller.mjs')});
    const { shellBoundaryStatus } = await import(${at('../../src/shell-boundary.mjs')});
    const { addWorktree, removeWorktree } = await import(${at('../core/git.mjs')});
    const c = createController({ home: ${JSON.stringify(home)}, appDir: '/nonexistent', spawnWorker() {}, rgbHome: ${JSON.stringify(path.join(base, 'kaleido'))} });
    const { projectId } = await c.invoke('project.open', { path: ${JSON.stringify(root)} });
    await c.invoke('git.stage', { projectId, paths: ['new.txt'] }); await c.invoke('git.commit', { projectId, message: 'second' });
    const { dir } = await addWorktree(${JSON.stringify(root)}, ${JSON.stringify(path.join(worktrees, 'plain'))}); await removeWorktree(${JSON.stringify(root)}, dir);
    console.log(shellBoundaryStatus().available, (await c.invoke('git.log', { projectId })).length); process.exit(0);`;
  const hidden = ['/usr/bin/bwrap', '/bin/bwrap'].filter(existsSync).flatMap(file => ['--ro-bind', '/dev/null', realpathSync(file)]);
  assert.match(execFileSync('bwrap', ['--dev-bind', '/', '/', ...hidden, process.execPath, '--input-type=module', '-e', script], { encoding: 'utf8' }), /false 2/);
});
