import assert from 'node:assert/strict';
import test from 'node:test';
import { flush, harness } from './core-fake-link.mjs';

const QR = JSON.stringify({
  t: 'bitcode',
  v: 1,
  h: ['192.168.1.20'],
  p: 7341,
  f: '8tAITw1c8nuk44Xc-Nop5TWJeqMj_-PXGe8fH2S9JNI',
  c: 'd1v5EQVbRlsPNKzb8Sujng',
});

test('a phone removed while JavaScript was not running is unlinked at opening, and says so', async () => {
  const startStatus = { phase: 'blocked', reason: 'not_linked' };
  const h = harness({ startStatus, lock: true, sealed: { list: { chats: [], truncated: false, lastSyncAt: 1 } } });
  await h.start();
  assert.ok(h.calls.some(([name]) => name === 'unlink'));
  assert.equal(h.state().linked, false);
  assert.equal(h.state().locked, false);
  assert.equal(h.state().removedByComputer, true);
});

test('after linking the projects are read once, whatever the stream says meanwhile', async () => {
  const h = harness({ linked: false });
  await h.start();
  await h.actions.pair(QR);
  let release;
  h.computer.answer = (method, url) => (url === '/projects' ? new Promise((resolve) => (release = resolve)) : undefined);
  await h.advance(1000);
  h.event('hello', { desktopVersion: '1.2.0' });
  h.event('resync', {}, 1);
  await flush();
  h.event('hello', { desktopVersion: '1.2.0' });
  await flush();
  release({ ok: true, status: 200, body: JSON.stringify({ projects: [{ projectId: 'p_1', name: 'bitcode' }] }) });
  await flush();
  assert.equal(h.reads('/projects'), 1);
  assert.equal(h.state().projects.length, 1);
});
