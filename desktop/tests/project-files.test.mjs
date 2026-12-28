import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAttachments } from '../core/attachments.mjs';
import { workspacePath } from '../core/primitives.mjs';
import { probeSandbox, spawnWorker } from '../core/sandbox.mjs';
import { sessionIn, setup, until } from './helpers.mjs';

function project(t) {
  const at = setup(), previous = process.env.BITCODE_HOME; process.env.BITCODE_HOME = at.home;
  writeFileSync(path.join(at.home, 'wallet.signet.json'), 'wallet-seed'); mkdirSync(path.join(at.root, '.bitcode'));
  t.after(() => { at.c.shutdown(); if (previous === undefined) delete process.env.BITCODE_HOME; else process.env.BITCODE_HOME = previous; });
  return { ...at, wallet: path.join(at.home, 'wallet.signet.json'), refused: () => at.events.filter(([channel]) => channel === 'refused').map(([, { file }]) => path.relative(at.root, file)) };
}

test('/build, custom commands and the plan list never send a linked wallet to the model', async t => {
  const { c, root, workers, wallet, refused } = project(t);
  for (const name of ['plans', 'commands']) { mkdirSync(path.join(root, '.bitcode', name)); symlinkSync(wallet, path.join(root, '.bitcode', name, 'x.md')); }
  const { p, s } = await sessionIn(c, root), type = text => c.invoke('chat.submit', { sessionId: s.sessionId, text }, 'ui:1');
  await assert.rejects(type('/build'), { code: 'NOT_FOUND' });
  await type('/x').catch(() => {});
  assert.deepEqual(await c.invoke('plans.list', { projectId: p.projectId }), []);
  assert.doesNotMatch(JSON.stringify(workers.map(worker => worker.sent)), /wallet-seed/);
  assert.deepEqual(refused(), ['.bitcode/plans/x.md', '.bitcode/commands/x.md']);
});

test('a plan that cannot be saved is reported and the run still ends', async t => {
  const { c, root, home, workers, events, refused } = project(t);
  symlinkSync(home, path.join(root, '.bitcode', 'plans'));
  const { s } = await sessionIn(c, root);
  await c.invoke('chat.submit', { sessionId: s.sessionId, text: '/plan do it' }, 'ui:1');
  await until(() => workers[0]?.sent.length);
  workers[0].onMessage({ type: 'done', answer: 'steps' });
  await until(() => events.some(([channel, run]) => channel === 'run' && run.state === 'success'));
  assert.deepEqual(refused(), ['.bitcode/plans']);
});

test('attachments stay in the project when their folder is a link', t => {
  const { root, home } = project(t), outside = mkdtempSync(path.join(tmpdir(), 'bitcode-out-'));
  const attachments = createAttachments(root), put = () => attachments.put({ group: 'g', top: 'd', rel: 'd/a.txt', bytes: Buffer.from('x') });
  put(); rmSync(path.join(root, 'allegati'), { recursive: true });
  mkdirSync(path.join(outside, 'd')); symlinkSync(outside, path.join(root, 'allegati'));
  assert.throws(put, { code: 'SYMLINK_ESCAPE' }); assert.throws(() => attachments.remove('d'), { code: 'SYMLINK_ESCAPE' });
  assert.deepEqual([existsSync(path.join(outside, 'd')), existsSync(path.join(outside, 'd', 'a.txt'))], [true, false]);
  assert.equal(readFileSync(path.join(home, 'wallet.signet.json'), 'utf8'), 'wallet-seed');
});

test('files of an Unattended worktree are editable, the rest of the private folder is not', t => {
  const { home } = project(t), worktree = path.join(realpathSync(home), 'desktop', 'worktrees', 'run');
  mkdirSync(worktree, { recursive: true }); symlinkSync('../../../wallet.signet.json', path.join(worktree, 'seed'));
  assert.equal(workspacePath(worktree, 'a.txt', { write: true }), path.join(worktree, 'a.txt'));
  assert.throws(() => workspacePath(worktree, 'seed'), error => ['PATH_DENIED', 'SYMLINK_ESCAPE'].includes(error.code));
});

test('the sandbox of the agent has no private file to hard link', { skip: !probeSandbox().available }, async t => {
  const { root, wallet } = project(t), app = mkdtempSync(path.join(tmpdir(), 'bitcode-app-'));
  writeFileSync(path.join(app, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(app, 'worker.mjs'), `import { linkSync } from 'node:fs'; let code; try { linkSync(${JSON.stringify(wallet)}, 'hard.md'); } catch (error) { code = error.code; } process.stdout.write(JSON.stringify({ code }) + '\\n');`);
  const { code } = await new Promise((resolve, reject) => { let result; spawnWorker({ runtime: process.execPath, appDir: app, root, onMessage: message => { result = message; }, onExit: error => (error ? reject(error) : resolve(result)) }); });
  assert.equal(code, 'ENOENT'); assert.equal(existsSync(path.join(root, 'hard.md')), false);
});
