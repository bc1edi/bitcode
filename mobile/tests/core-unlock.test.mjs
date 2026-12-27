import assert from 'node:assert/strict';
import test from 'node:test';
import { flush, harness } from './core-fake-link.mjs';

/** A locked app whose unlock requests stay open until they are answered by hand. */
async function locked() {
  const h = harness({ lock: true });
  await h.start();
  h.phone.prompts = [];
  return h;
}

async function recreate(h) {
  h.engine.stop();
  await h.engine.start();
}

test('a request that is never answered does not block the next one', async () => {
  const h = await locked();
  const lost = h.actions.unlock();
  await flush();
  const next = h.actions.unlock();
  await flush();
  assert.equal(await lost, false);
  assert.equal(h.phone.prompts.length, 2);
  await h.advance(2000);
  h.phone.prompts[1](true);
  assert.equal(await next, true);
  assert.equal(h.state().locked, false);
});

test('a new activity gives up the open request and cancels it', async () => {
  const h = await locked();
  const lost = h.actions.unlock();
  await flush();
  const cancels = h.phone.cancels;
  await recreate(h);
  assert.equal(await lost, false);
  assert.ok(h.phone.cancels > cancels);
});

test('an answer that arrives after the request was given up does not unlock', async () => {
  const h = await locked();
  const lost = h.actions.unlock();
  await flush();
  await recreate(h);
  h.phone.prompts[0](true);
  assert.equal(await lost, false);
  await flush();
  assert.equal(h.state().locked, true);
});

test('a request given up before the prompt opened never opens it', async () => {
  const h = await locked();
  const first = h.actions.unlock();
  const second = h.actions.unlock();
  await flush();
  assert.equal(await first, false);
  assert.equal(h.phone.prompts.length, 1);
  await h.advance(2000);
  h.phone.prompts[0](true);
  assert.equal(await second, true);
});

test('turning off the app lock survives a request that is never answered', async () => {
  const h = harness({ lock: true });
  await h.start();
  await h.actions.unlock();
  h.phone.prompts = [];
  const lost = h.actions.updateSettings({ appLock: false });
  await flush();
  await recreate(h);
  assert.equal((await lost).ok, false);
  h.phone.prompts[0](true);
  await flush();
  assert.equal(h.state().settings.appLock, true);
  const next = h.actions.updateSettings({ appLock: false });
  await h.advance(2000);
  h.phone.prompts[1](true);
  assert.equal((await next).ok, true);
  assert.equal(h.state().settings.appLock, false);
});

test('a leftover refusal of a lost request is dropped and asked again', async () => {
  const h = await locked();
  h.actions.unlock();
  await flush();
  await recreate(h);
  const next = h.actions.unlock();
  await flush();
  h.phone.prompts[1](false);
  await flush();
  assert.equal(h.state().locked, true);
  assert.equal(h.phone.prompts.length, 3);
  await h.advance(2000);
  h.phone.prompts[2](true);
  assert.equal(await next, true);
});

test('a leftover success of a lost request is dropped and asked again', async () => {
  const h = await locked();
  h.actions.unlock();
  await flush();
  await recreate(h);
  const next = h.actions.unlock();
  await flush();
  h.phone.prompts[1](true);
  await flush();
  assert.equal(h.state().locked, true);
  assert.equal(h.phone.prompts.length, 3);
  await h.advance(2000);
  h.phone.prompts[2](true);
  assert.equal(await next, true);
});

test('a quick answer counts when no request was lost', async () => {
  const h = await locked();
  const only = h.actions.unlock();
  await flush();
  h.phone.prompts[0](false);
  assert.equal(await only, false);
  assert.equal(h.phone.prompts.length, 1);
});

test('a wallet is locked with the app also without a linked computer', async () => {
  const h = harness({ linked: false, lock: true, wallet: true });
  await h.start();
  assert.equal(h.state().locked, true);
  assert.equal(await h.actions.unlock(), true);
  await h.engine.appState(false);
  await h.advance(10 * 60_000);
  await h.engine.appState(true);
  assert.equal(h.state().locked, true);
  assert.equal(h.computer.requests.length, 0);
});

test('without a computer or a wallet there is nothing to lock, until a wallet appears', async () => {
  const h = harness({ linked: false, lock: true });
  await h.start();
  assert.equal(h.state().locked, false);
  h.actions.setHasWallet(true);
  await h.engine.appState(false);
  await h.advance(10 * 60_000);
  await h.engine.appState(true);
  assert.equal(h.state().locked, true);
});

test('unlinking leaves the wallet locked and its preferences saved', async () => {
  const h = harness({ lock: true, wallet: true });
  await h.start();
  const wallet = { unit: 'sat', showEuro: false, backupDismissedAt: null };
  await h.actions.updateSettings({ wallet });
  h.status({ phase: 'blocked', reason: 'not_linked' });
  await flush();
  assert.deepEqual([h.state().linked, h.state().locked], [false, true]);
  assert.deepEqual(JSON.parse(h.files.get('settings')).settings.wallet, wallet);
});
