import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createPhoneWallet } from '../core/phone-wallet.mjs';
import { checkOutcome, checkProposal, checkWalletState } from '../core/phone-wallet-messages.mjs';
import { sessionIn, until } from './helpers.mjs';
import { load, openDesktop, request, walletSchemas } from './phone-wallet-desktop.mjs';

const exchanges = load('wallet-propose/exchanges.json'), invalid = load('wallet-propose/invalid.json'), transitions = load('wallet-propose/transitions.json');
const example = name => exchanges.find(entry => entry.name === name);
const STATE = example('accept proposals').request.body, [OPEN] = example('open proposal').response.body.proposals;
const ARGS = { asset_id: OPEN.assetId, amount: OPEN.amount, destination: OPEN.destination, reason: OPEN.reason };
const CHAT = { chatId: OPEN.chatId, chatName: OPEN.chatName }, HOUR = 3600_000;
const RGB_INVOICE = 'rgb:~/~/~/sb:utxob:2okFKi2-8Ex84DQNt-jzCHrU3HA-vozG9aDut-WEHWZGPnr-xoqAPdh?expiry=1798391400&endpoints=rpc://example.invalid/json-rpc';
const matches = (name, value) => { const validate = walletSchemas.getSchema(`wallet-propose#/definitions/${name}`); assert.ok(validate(value), `${name}: ${walletSchemas.errorsText(validate.errors)}`); };

async function open(t, options) {
  const desktop = await openDesktop(t, options), phone = desktop.linkPhone('Pixel');
  assert.equal((await phone.call('PUT', '/wallet/state', STATE)).status, 200);
  return { ...desktop, phone, wallet: desktop.c.phoneWallet, propose: (args = ARGS, chat = CHAT) => desktop.c.phoneWallet.agentCall('phone_payment_propose', args, chat) };
}
const report = (phone, proposalId, body) => phone.call('POST', `/wallet/proposals/${proposalId}/outcome`, body);

test('every example of part B gets the documented answer', async t => {
  const done = new Set(), desktop = await open(t), { clock, phone, propose } = desktop;
  let proposalId = OPEN.proposalId;
  const check = async name => {
    done.add(name);
    const { request: asked, response } = example(name), swap = (value, from, to) => JSON.parse(JSON.stringify(value).replaceAll(from, to));
    const answer = await phone.example({ request: swap(asked, OPEN.proposalId, proposalId) });
    assert.equal(answer.status, response.status, name);
    assert.deepEqual(swap(answer.body, proposalId, OPEN.proposalId), response.body, name);
  };
  const start = () => { clock.at = OPEN.createdAt; proposalId = propose().proposalId; };
  const claimed = async () => { start(); assert.equal((await report(phone, proposalId, { state: 'signing' })).status, 200); };

  await check('accept proposals'); await check('no open proposal');
  start(); clock.at += 2000; await check('open proposal');
  await check('ask to sign'); await check('ask to sign again after a lost answer');
  clock.at = OPEN.expiresAt; await check('proposal being signed, read after a restart');
  await check('sent'); await check('sent, repeated'); await check('ask to sign after a final outcome');
  start(); await check('refused by the user');
  start(); await check('failed before leaving');
  await claimed(); await check('in doubt'); await report(phone, proposalId, { state: 'failed', code: 'OTHER' });
  start(); await check('outcome with a txid'); await check('proposal of another phone');
  clock.at = OPEN.expiresAt; await check('ask to sign too late');
  const old = await openDesktop(t, { withoutWallet: true });
  done.add('proposals on Desktop 1.3');
  assert.deepEqual((await old.linkPhone().example(example('proposals on Desktop 1.3'))).body, example('proposals on Desktop 1.3').response.body);
  assert.deepEqual(exchanges.map(({ name }) => name).filter(name => !done.has(name)), []);
});

test('every change of state is answered as in the table', async t => {
  const { phone, propose, wallet } = await open(t);
  const reach = { open: [], signing: ['signing'], sent: ['signing', 'sent'], rejected: ['rejected'], expired: ['expired'], failed: ['failed'], uncertain: ['signing', 'uncertain'] };
  const body = state => (state === 'failed' ? { state, code: 'OTHER' } : { state });
  for (const { from, to, answer } of transitions) {
    // The limit of 30 reports per minute belongs to the HTTP layer, so the store is asked directly.
    const { proposalId } = propose();
    const tell = state => { try { return wallet.reportOutcome(phone.deviceId, proposalId, body(state)); } catch (error) { return error.code; } };
    for (const state of reach[from]) tell(state);
    const result = tell(to);
    assert.equal(result.duplicate === true ? 'duplicate' : result.state === to ? 'accepted' : result, answer, `${from} to ${to}`);
    for (const state of ['rejected', 'failed']) tell(state);
  }
});

test('what the contract refuses is refused', () => {
  for (const { name, schema, refusedBy, rule, value } of invalid) {
    if (schema === 'OutcomeRequest') assert.throws(() => checkOutcome(value), { code: 'INVALID_REQUEST' }, name);
    if (schema === 'WalletStateRequest') assert.throws(() => checkWalletState(value), { code: 'INVALID_REQUEST' }, name);
    const isOfAgent = schema === 'Proposal' && (rule === 'plain destination' || (refusedBy === 'schema' && /amount|ticker in place|destination|reason/.test(name)));
    if (isOfAgent) assert.throws(() => checkProposal(value), { code: 'INVALID_PARAMS' }, name);
  }
  assert.throws(() => checkProposal({ assetId: 'btc', amount: '2100000000000001', destination: OPEN.destination, reason: 'x' }), { code: 'INVALID_PARAMS' });
  assert.throws(() => checkProposal({ assetId: 'btc', amount: '1', destination: OPEN.destination, reason: '\u{202e}\u{200b}' }), { code: 'INVALID_PARAMS' });
  assert.throws(() => checkProposal({ assetId: 'btc', amount: '1', destination: RGB_INVOICE, reason: 'x' }), { code: 'INVALID_PARAMS' });
  assert.equal(checkProposal({ assetId: STATE.assets[1].assetId, amount: '1', destination: RGB_INVOICE, reason: 'a\nb\u{202e}' }).reason, 'a b');
});

test('a proposal needs a phone that shares and accepts it, and only one waits at a time', async t => {
  const desktop = await openDesktop(t), wallet = desktop.c.phoneWallet, propose = () => wallet.agentCall('phone_payment_propose', ARGS, CHAT);
  const tools = () => wallet.agentTools({ unattended: false, readOnly: false });
  assert.deepEqual(tools(), []);
  assert.throws(propose, { code: 'PHONE_NOT_SHARED' });
  const phone = desktop.linkPhone(), { acceptsProposals, ...partA } = STATE;
  await phone.call('PUT', '/wallet/state', { ...partA, revision: 1 });
  assert.deepEqual(tools(), ['phone_wallet_status']);
  assert.throws(propose, { code: 'PROPOSALS_OFF' });
  await phone.call('PUT', '/wallet/state', { ...STATE, revision: 2 });
  assert.deepEqual(tools(), ['phone_wallet_status', 'phone_payment_propose']);
  assert.deepEqual(wallet.agentTools({ unattended: false, readOnly: true }), ['phone_wallet_status']);
  assert.deepEqual(wallet.agentTools({ unattended: true, readOnly: false }), []);

  const { proposalId } = propose();
  assert.throws(propose, { code: 'PROPOSAL_PENDING' });
  await phone.call('PUT', '/wallet/state', { sharing: false, revision: 3 });
  assert.equal((await report(phone, proposalId, { state: 'signing' })).code, 'PROPOSAL_CLOSED');
  assert.equal((await desktop.ui('wallet.phoneProposals')).proposals[0].state, 'withdrawn');
});

test('a proposal survives a restart, and expires only while it is open', async t => {
  const desktop = await open(t), { phone, clock, propose, home } = desktop, { proposalId } = propose();
  const restart = () => createPhoneWallet({ home, now: () => clock.at });
  assert.equal(restart().listProposals(phone.deviceId).proposals[0].proposalId, proposalId);
  await report(phone, proposalId, { state: 'signing' });
  clock.at += 24 * HOUR; phone.login();
  assert.throws(propose, { code: 'PROPOSAL_PENDING' });
  const second = restart();
  assert.equal(second.listProposals(phone.deviceId).proposals[0].state, 'signing');
  assert.deepEqual(second.reportOutcome(phone.deviceId, proposalId, { state: 'sent' }), { proposalId, state: 'sent', duplicate: false });
  second.stop();
});

test('the user can close a proposal without an outcome after one hour, and the phone can no longer start to sign it', async t => {
  const { phone, clock, propose, ui } = await open(t), { proposalId } = propose();
  const close = () => ui('wallet.closePhoneProposal', { proposalId, confirmedId: proposalId });
  await assert.rejects(close(), { code: 'PROPOSAL_NOT_CLOSABLE' });
  await report(phone, proposalId, { state: 'signing' });
  await assert.rejects(ui('wallet.withdrawPhoneProposal', { proposalId }), { code: 'PROPOSAL_CLOSED' });
  await assert.rejects(close(), { code: 'PROPOSAL_NOT_CLOSABLE' });
  clock.at += HOUR; phone.login();
  await assert.rejects(ui('wallet.closePhoneProposal', { proposalId }), { code: 'INVALID_PARAMS' });
  await close();
  assert.equal((await phone.call('GET', '/wallet/proposals')).body.proposals.length, 0);
  assert.equal((await report(phone, proposalId, { state: 'signing' })).code, 'PROPOSAL_CLOSED');
  assert.equal((await report(phone, proposalId, { state: 'sent' })).body.state, 'sent');
  assert.equal(propose().state, 'open');
});

test('only the phone of the proposal hears about it, live and after a reconnection', async t => {
  const { phone, linkPhone, propose, ui } = await open(t), other = linkPhone('Other');
  phone.listen(); other.listen();
  const [hello] = phone.events();
  matches('HelloEvent', hello);
  assert.deepEqual(hello.data.features, ['wallet.read', 'wallet.propose']);
  const { id } = phone.events().find(({ event }) => event === 'resync');
  const first = propose();
  await ui('wallet.choosePhone', { deviceId: other.deviceId });
  assert.equal((await phone.call('GET', '/wallet/proposals')).body.proposals[0].proposalId, first.proposalId, 'the choice does not move an open proposal');
  await ui('wallet.withdrawPhoneProposal', { proposalId: first.proposalId });
  const seen = one => one.events().filter(({ event }) => event === 'wallet.proposal');
  assert.deepEqual(seen(phone).map(({ data }) => data), [{ proposalId: first.proposalId, state: 'open' }, { proposalId: first.proposalId, state: 'closed' }]);
  for (const event of seen(phone)) matches('ProposalEvent', event);
  assert.deepEqual(seen(other), []);
  phone.listen(id); other.listen(id);
  assert.equal(seen(phone).length, 2);
  assert.deepEqual(seen(other), []);
});

test('an app 1.3 works as before next to a phone that shares', async t => {
  const { propose, linkPhone, port, ui } = await open(t), old = linkPhone('Old app');
  old.listen(); propose();
  const main = walletSchemas.getSchema('mobile#/definitions/Event');
  const events = old.events().map(event => { const { features, ...data } = event.data; return { ...event, data }; });
  assert.deepEqual(events.map(({ event }) => event), ['hello', 'resync']);
  for (const event of events) assert.ok(main(event), 'apart from `features`, which it ignores, the app reads the events it knows');
  const answer = await request(port, { path: '/api/v1/chats', headers: { 'Bitcode-App': 'android/1.3.0', Authorization: `Bearer ${old.token}` } });
  assert.ok(walletSchemas.getSchema('mobile#/definitions/ChatsResponse')(answer.body));
  await ui('wallet.choosePhone', { deviceId: old.deviceId });
  assert.equal((await ui('wallet.overview')).phone.status, 'not_shared');
  assert.throws(() => propose(), { code: 'PHONE_NOT_SHARED' });
});

async function runIn(desktop, mode, input = { text: 'Pay the invoice' }) {
  const { s } = await sessionIn(desktop.c, desktop.root, mode), count = desktop.workers.length;
  await desktop.c.invoke('chat.submit', { sessionId: s.sessionId, ...input }, 'ui:1');
  await until(() => desktop.workers.length > count);
  const worker = desktop.workers[count], start = worker.sent.find(({ type }) => type === 'start');
  return { sessionId: s.sessionId, worker, start, call: (name, args = {}) => worker.request('phone.call', { name, args }) };
}

test('the agent of a chat reads the shared data as plain facts and follows its proposal', async t => {
  const desktop = await open(t), { phone } = desktop, chat = await runIn(desktop, 'assisted');
  assert.deepEqual(chat.start.phoneTools, ['phone_wallet_status', 'phone_payment_propose']);
  const { result } = await chat.call('phone_wallet_status');
  assert.deepEqual([result.status, result.network, result.acceptsProposals, result.proposals], ['shared', 'mutinynet', true, []]);
  assert.deepEqual(result.assets.map(({ spendable, display, check }) => [spendable, display.spendable, check]), [['152300', '0.001523 BTC', undefined], ['20000000', '20 USDT', 'recognised by bitcode']]);

  const { result: proposal } = await chat.call('phone_payment_propose', ARGS);
  assert.equal(proposal.state, 'open');
  const [shown] = (await phone.call('GET', '/wallet/proposals')).body.proposals;
  matches('Proposal', shown);
  assert.deepEqual([shown.chatId, shown.chatName], [chat.sessionId, desktop.c.deviceRead({ chatId: chat.sessionId }).name]);
  await report(phone, proposal.proposalId, { state: 'rejected' });
  assert.equal((await chat.call('phone_wallet_status')).result.proposals[0].state, 'rejected');

  const second = await chat.call('phone_payment_propose', ARGS);
  chat.worker.stop();
  await desktop.ui('session.delete', { sessionId: chat.sessionId });
  assert.equal((await report(phone, second.result.proposalId, { state: 'signing' })).code, 'PROPOSAL_CLOSED');
});

test('unattended chats and read-only runs are refused, also when the mode changes during the run', async t => {
  const desktop = await open(t), chat = await runIn(desktop, 'assisted');
  for (const name of ['phone_wallet_status', 'phone_payment_propose']) {
    assert.throws(() => desktop.c.phoneWallet.agentCall(name, ARGS, { ...CHAT, unattended: true }), { code: 'FORBIDDEN' });
  }
  assert.throws(() => desktop.c.phoneWallet.agentCall('phone_payment_propose', ARGS, { ...CHAT, readOnly: true }), { code: 'FORBIDDEN' });
  const plan = await runIn(desktop, 'assisted', { text: '/plan Pay the invoice' });
  assert.deepEqual(plan.start.phoneTools, ['phone_wallet_status']);
  assert.match((await plan.call('phone_payment_propose', ARGS)).error, /FORBIDDEN/);
  const git = (...args) => execFileSync('git', ['-C', desktop.root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'first');
  await desktop.ui('mode.set', { sessionId: chat.sessionId, mode: 'unattended' });
  assert.match((await chat.call('phone_wallet_status')).error, /FORBIDDEN/);
  await desktop.ui('run.cancel', { runId: chat.start.runId });
  assert.match((await chat.call('phone_payment_propose', ARGS)).error, /CANCELLED/);
  assert.equal(desktop.c.phoneWallet.methods['wallet.phoneProposals']().proposals.length, 0);
});

test('the agent, its shell, a browser on the network and a phone cannot reach the commands of the user', async t => {
  const desktop = await open(t), { c, phone, propose } = desktop, { proposalId } = propose(), chat = await runIn(desktop, 'assisted');
  const commands = {
    'wallet.choosePhone': { deviceId: null }, 'wallet.deletePhoneCopy': {}, 'wallet.releasePhoneCopies': {},
    'wallet.withdrawPhoneProposal': { proposalId }, 'wallet.closePhoneProposal': { proposalId, confirmedId: proposalId },
  };
  assert.deepEqual(Object.keys(commands).sort(), [...c.phoneWallet.human].sort());
  for (const [method, params] of Object.entries(commands)) {
    for (const origin of [undefined, 'attach', 'remote', 'device', 'agent']) await assert.rejects(c.invoke(method, params, origin), { code: 'FORBIDDEN_ORIGIN' }, `${method} from ${origin}`);
    assert.match((await chat.worker.request(method, params)).error, /FORBIDDEN/);
    assert.match((await chat.call(method, params)).error, /FORBIDDEN/);
  }
  for (const method of ['wallet.phones', 'wallet.phoneProposals']) for (const origin of ['attach', 'remote', 'device']) await assert.rejects(c.invoke(method, {}, origin), { code: 'FORBIDDEN_ORIGIN' });
  assert.equal((await phone.call('GET', '/wallet/proposals')).body.proposals[0].state, 'open');
});

test('revoking the phone withdraws what it has not started to sign and keeps the rest to be checked', async t => {
  const { phone, devices, propose, ui, dir } = await open(t), { proposalId } = propose();
  await report(phone, proposalId, { state: 'signing' });
  devices.revoke(phone.deviceId);
  const [kept] = (await ui('wallet.phoneProposals')).proposals;
  assert.deepEqual([kept.state, kept.phoneName, kept.canWithdraw], ['signing', 'Pixel', false]);
  assert.doesNotMatch(readFileSync(path.join(dir, 'state.json'), 'utf8'), /152300/);
  assert.throws(() => propose(), { code: 'PHONE_NOT_SHARED' });
});

test('a proposed token says what it imitates and whether the user has compared it, without a new proposal', async t => {
  const { phone, propose, ui, clock } = await open(t), assetId = 'rgb:aB3dE5gH-aB3dE5g-hJ7kL9m-pQ2rS4t-uV6wX8y-zA1bC3d';
  const listed = async () => (await ui('wallet.phoneProposals')).proposals[0].token;
  propose();
  assert.equal(await listed(), null, 'bitcoin is not a token');
  clock.at += 11 * 60_000;
  const token = { assetId, ticker: 'COFFEE', name: 'Tether USD', precision: 2, spendable: '5000', incoming: '0', reserved: '0' };
  await phone.call('PUT', '/wallet/state', { ...STATE, revision: STATE.revision + 1, assets: [...STATE.assets, token] });
  const proposal = propose({ ...ARGS, asset_id: assetId, destination: RGB_INVOICE });
  assert.equal('token' in proposal || 'imitates' in proposal, false);
  assert.deepEqual(await listed(), { assetId, ticker: 'COFFEE', source: 'unknown', contract: { imitates: 'USDT' }, verification: null });
  await ui('wallet.verifyToken', { assetId, publishedId: assetId });
  const { contract, verification } = await listed();
  assert.deepEqual([contract.imitates, verification.method], ['USDT', 'compared']);
});

test('the worker offers the model only the tools named by the controller', async () => {
  const offered = phoneTools => new Promise((resolve, reject) => {
    const worker = spawn(process.execPath, [fileURLToPath(new URL('../worker.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'ignore'] });
    worker.on('error', reject);
    createInterface({ input: worker.stdout }).on('line', line => {
      const { method, params, type, message } = JSON.parse(line);
      if (type === 'failure') reject(new Error(message));
      if (method !== 'model.request') return;
      worker.kill();
      resolve(params.tools.map(({ name }) => name).filter(name => name.startsWith('phone_')));
    });
    worker.stdin.write(`${JSON.stringify({ type: 'start', runId: 'r', sessionId: 's', model: 'ollama/test', agents: [], limits: { maxSteps: 1, maxTotalToolCalls: 1 }, messages: [{ role: 'user', content: 'hi' }], phoneTools })}\n`);
  });
  assert.deepEqual(await offered([]), []);
  assert.deepEqual(await offered(['phone_wallet_status']), ['phone_wallet_status']);
});
