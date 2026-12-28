// The payments the agent proposes, against the real code of Desktop: signed once, whatever breaks on the way.
import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../../desktop/tests/phone-wallet-desktop.mjs';
import { FAILURE_CODES, parseProposal } from '../src/wallet/share/proposalRecords.ts';
import { nextShown } from '../src/ui/wallet/shownProposal.ts';
import { ADDRESS, OTHER_ADDRESS, openShare, usdt } from './wallet-share-desktop.mjs';

const isOutcome = (state) => (method, path, body) => method === 'POST' && body.state === state;

async function accepting(t, options) {
  const world = await openShare(t, options);
  await world.shareEverything();
  return world;
}
const signatures = (world) => world.wallet.calls.filter(({ name }) => name === 'confirmSend').length;
const proposal = (world) => world.state().proposal;
async function reviewed(world, args) {
  const proposalId = await world.propose(args);
  await world.share.actions.prepareProposal();
  assert.equal(proposal(world).step, 'review');
  return proposalId;
}
async function confirm(world) {
  await world.share.actions.confirmProposal();
  await world.settle();
}

test('the examples of the contract are read, and what it refuses is not', () => {
  const [example] = load('wallet-propose/exchanges.json').find(({ name }) => name === 'open proposal').response.body.proposals;
  const parsed = parseProposal(example);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.proposal.expiresInMs, example.expiresInMs);
  // Fields the phone does not know are ignored and never reach the wallet.
  const ignored = ['fee chosen by the agent', 'ticker chosen by Desktop', 'verification decided by Desktop', 'confirmation decided by Desktop', 'same id with another amount'];
  for (const { name, schema, value } of load('wallet-propose/invalid.json')) {
    if (schema !== 'Proposal') continue;
    const result = parseProposal(value);
    assert.equal(result.ok, ignored.includes(name), name);
    if (result.ok) assert.deepEqual(Object.keys(result.proposal.payment).sort(), ['amount', 'assetId', 'chatId', 'destination', 'reason']);
    else assert.ok(FAILURE_CODES.includes(result.code) && result.proposalId === value.proposalId, name);
  }
  assert.deepEqual([...FAILURE_CODES], load('wallet-propose/schema.json').definitions.OutcomeRequest.oneOf[1].properties.code.enum);
});

test('the texts of the agent hold nothing invisible, on one line and within their length', () => {
  const [example] = load('wallet-propose/exchanges.json').find(({ name }) => name === 'open proposal').response.body.proposals;
  const read = (reason, chatName = 'Chat') => parseProposal({ ...example, reason, chatName });
  const unseen = [0xad, 0x115f, 0x200b, 0x202e, 0x2066, 0x2800, 0x3164, 0xfe0f, 0xe0041].map((code) => String.fromCodePoint(code));
  for (const character of unseen) {
    const { proposal } = read(`Pay${character}ment`, `Ch${character}at`);
    assert.deepEqual([proposal.payment.reason, proposal.chatName], ['Payment', 'Chat'], character.codePointAt(0).toString(16));
    assert.deepEqual(read(character), { ok: false, proposalId: example.proposalId, code: 'OTHER' });
  }
  assert.equal(read('  two\n\tlines ').proposal.payment.reason, 'two lines');
  const long = read('r'.repeat(281), 'c'.repeat(81)).proposal;
  assert.deepEqual([long.payment.reason.length, long.chatName.length], [280, 80]);
  assert.equal(long.payment.reason.at(-1), String.fromCodePoint(0x2026));
});

test('a proposal is shown, prepared by the wallet, allowed by the computer and signed once', async (t) => {
  const world = await accepting(t);
  const proposalId = await world.propose();
  const { step, chatName, reason, amount, destination, asset, isNewRecipient, repeatsPayment } = proposal(world);
  assert.deepEqual([step, chatName, reason, amount, destination, asset.id, isNewRecipient, repeatsPayment],
    ['open', 'Pay the test invoice', 'Test invoice 12', '25000', ADDRESS, 'btc', true, false]);
  await world.share.actions.prepareProposal('fast');
  assert.equal(proposal(world).review.feeSats, '600');
  let onDesktop = null;
  const { confirmSend } = world.wallet.engine;
  world.wallet.engine.confirmSend = async (id) => {
    onDesktop = await world.onDesktop(proposalId);
    assert.equal(world.wallet.records().proposals[0].phase, 'handed');
    return confirmSend(id);
  };
  await Promise.all([world.share.actions.confirmProposal(), world.share.actions.confirmProposal()]);
  await world.settle();
  assert.equal(onDesktop, 'signing');
  assert.equal(signatures(world), 1);
  assert.deepEqual([proposal(world).step, proposal(world).outcome.state], ['closed', 'sent']);
  assert.equal(await world.onDesktop(proposalId), 'sent');
  assert.equal(world.controller.getState().send.step, 'idle');
  await confirm(world);
  assert.equal(signatures(world), 1);
  world.share.actions.dismissProposal();
  assert.equal(proposal(world), null);
});

test('without a 200 on signing nothing is signed, and the same report can be repeated', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  world.losesRequest = isOutcome('signing');
  await confirm(world);
  assert.deepEqual([signatures(world), proposal(world).failure, proposal(world).step], [0, 'UNREACHABLE', 'review']);
  world.losesRequest = () => false;
  world.losesAnswer = isOutcome('signing');
  await confirm(world);
  assert.equal(signatures(world), 0);
  assert.equal(await world.onDesktop(proposalId), 'signing');
  world.losesAnswer = () => false;
  await confirm(world);
  assert.equal(signatures(world), 1);
  assert.equal(await world.onDesktop(proposalId), 'sent');
});

test('a proposal withdrawn on the computer is not signed', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  await world.desktop.ui('wallet.withdrawPhoneProposal', { proposalId });
  // The event has not arrived: only the answer to signing says it.
  await world.share.actions.confirmProposal();
  assert.equal(signatures(world), 0);
  assert.deepEqual([proposal(world).step, proposal(world).outcome], ['closed', null]);
  const second = await reviewed(world);
  await world.desktop.ui('wallet.withdrawPhoneProposal', { proposalId: second });
  await world.settle();
  assert.deepEqual([proposal(world).step, proposal(world).outcome], ['closed', null]);
});

test('a note that cannot be saved stops the signature at every step', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  world.wallet.failNext('writeRecords', 'STORAGE_FAILED');
  await confirm(world);
  assert.deepEqual([signatures(world), proposal(world).failure, await world.onDesktop(proposalId)], [0, 'STORAGE_FAILED', 'open']);
  const { report } = { report: world.h.computer.answer };
  world.h.computer.answer = async (method, path, body) => {
    const answer = await report(method, path, body);
    if (body?.state === 'signing') world.wallet.failNext('writeRecords', 'STORAGE_FAILED');
    return answer;
  };
  await confirm(world);
  assert.deepEqual([signatures(world), proposal(world).failure, proposal(world).step], [0, 'STORAGE_FAILED', 'review']);
  assert.equal(world.wallet.records().payments.length, 0);
  world.h.computer.answer = report;
  await confirm(world);
  assert.equal(signatures(world), 1);
});

test('a cancelled fingerprint is a refusal, and a code of the wallet is a failure', async (t) => {
  const world = await accepting(t);
  for (const [code, expected] of [['AUTH_CANCELLED', 'rejected'], ['SERVER_UNREACHABLE', 'failed SERVER_UNREACHABLE'], ['WALLET_BUSY', 'failed WALLET_UNAVAILABLE'], ['REVIEW_MISMATCH', 'failed OTHER']]) {
    const proposalId = await reviewed(world);
    world.wallet.failNext('confirmSend', code);
    await confirm(world);
    assert.equal(await world.onDesktop(proposalId), expected, code);
    assert.equal(proposal(world).failure, code);
    assert.equal(world.wallet.records().payments.length, 0);
    assert.equal(world.controller.getState().send.step, 'idle');
  }
});

test('the app closes at every step: the payment leaves once or not at all, and the computer learns how it ended', async (t) => {
  await t.test('before Confirm', async (s) => {
    const world = await accepting(s);
    const proposalId = await reviewed(world);
    await world.boot();
    assert.deepEqual([proposal(world).proposalId, proposal(world).step], [proposalId, 'open']);
    await world.share.actions.prepareProposal();
    await confirm(world);
    assert.equal(signatures(world), 1);
  });
  await t.test('while asking the computer', async (s) => {
    const world = await accepting(s);
    const proposalId = await reviewed(world);
    world.losesAnswer = isOutcome('signing');
    await confirm(world);
    world.losesAnswer = () => false;
    await world.boot();
    assert.equal(signatures(world), 0);
    assert.equal(await world.onDesktop(proposalId), 'failed INTERRUPTED');
  });
  await t.test('after the wallet has it, with the send written', async (s) => {
    const world = await accepting(s);
    const proposalId = await reviewed(world);
    world.losesRequest = isOutcome('sent');
    const release = world.wallet.hold('history');
    void world.share.actions.confirmProposal();
    await world.settle();
    assert.equal(world.wallet.records().proposals[0].phase, 'handed');
    release();
    world.losesRequest = () => false;
    await world.boot();
    assert.equal(signatures(world), 1);
    assert.equal(await world.onDesktop(proposalId), 'sent');
  });
  await t.test('after the wallet has it, before anything is written', async (s) => {
    const world = await accepting(s);
    const proposalId = await reviewed(world);
    world.wallet.hold('confirmSend');
    void world.share.actions.confirmProposal();
    await world.settle();
    assert.equal(world.wallet.records().proposals[0].phase, 'handed');
    await world.boot();
    assert.equal(await world.onDesktop(proposalId), 'uncertain');
    // Only a refresh long after that still shows nothing proves that it never left.
    await world.wallet.engine.refresh();
    await world.settle();
    assert.equal(await world.onDesktop(proposalId), 'uncertain');
    await world.advance(6 * 60_000);
    await world.wallet.engine.refresh();
    await world.settle();
    assert.equal(await world.onDesktop(proposalId), 'failed INTERRUPTED');
  });
  await t.test('after the wallet has it, with a clock that jumps ahead', async (s) => {
    const world = await accepting(s);
    const proposalId = await reviewed(world);
    world.wallet.hold('confirmSend');
    void world.share.actions.confirmProposal();
    await world.settle();
    await world.boot();
    const refreshWithClockAhead = async () => {
      world.wallet.setState({ refreshedAt: world.now() + 3_600_000 });
      await world.settle();
    };
    await refreshWithClockAhead();
    assert.equal(await world.onDesktop(proposalId), 'uncertain');
    // Time alone proves nothing: the last refresh is still the early one.
    await world.advance(6 * 60_000);
    world.wallet.setState({});
    await world.settle();
    assert.equal(await world.onDesktop(proposalId), 'uncertain');
    await world.wallet.engine.refresh();
    await world.settle();
    assert.equal(await world.onDesktop(proposalId), 'failed INTERRUPTED');
  });
  await t.test('with the result saved and not delivered', async (s) => {
    const world = await accepting(s);
    const proposalId = await reviewed(world);
    world.losesRequest = isOutcome('sent');
    await confirm(world);
    assert.equal(await world.onDesktop(proposalId), 'signing');
    world.losesRequest = () => false;
    await world.boot();
    assert.equal(await world.onDesktop(proposalId), 'sent');
    assert.equal(signatures(world), 1);
    const reports = world.sent('POST', '/wallet/proposals').length;
    await world.boot();
    assert.equal(world.sent('POST', '/wallet/proposals').length, reports);
  });
});

test('a payment in doubt is told, and its end corrects it', async (t) => {
  const world = await accepting(t);
  for (const [state, expected] of [['pending', 'sent'], ['failed', 'failed OTHER']]) {
    const proposalId = await reviewed(world);
    world.wallet.nextOutcome('uncertain');
    await confirm(world);
    assert.equal(await world.onDesktop(proposalId), 'uncertain');
    world.wallet.setMovements((movements) => movements.map((movement) => (movement.state === 'uncertain' ? { ...movement, state } : movement)));
    await world.settle();
    assert.equal(await world.onDesktop(proposalId), expected);
  }
});

test('the same id with another payment is refused, before and after the signature', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  const { answer } = world.h.computer;
  const changing = (change) => async (method, path, body) => {
    const result = await answer(method, path, body);
    if (path !== '/wallet/proposals') return result;
    const [listed] = JSON.parse(result.body).proposals;
    return { ...result, body: JSON.stringify({ proposals: [{ ...changing.item, ...listed, ...change }] }) };
  };
  changing.item = { proposalId, chatId: 'chat-9', chatName: 'x', assetId: 'btc', amount: '25000', destination: ADDRESS, reason: 'Test invoice 12', state: 'open', createdAt: 1, expiresAt: 2, expiresInMs: 1000 };
  world.h.computer.answer = changing({ amount: '90000' });
  world.h.event('wallet.proposal', { proposalId, state: 'open' });
  await world.settle();
  assert.equal(await world.onDesktop(proposalId), 'failed PROPOSAL_CHANGED');
  assert.deepEqual([proposal(world).step, proposal(world).amount], ['closed', '25000']);
  await confirm(world);
  assert.equal(signatures(world), 0);

  world.h.computer.answer = answer;
  const paid = await reviewed(world);
  await confirm(world);
  changing.item.proposalId = paid;
  world.h.computer.answer = changing({ destination: OTHER_ADDRESS });
  world.h.event('wallet.proposal', { proposalId: paid, state: 'open' });
  await world.settle();
  await world.share.actions.prepareProposal();
  await confirm(world);
  assert.equal(signatures(world), 1);
  assert.equal(await world.onDesktop(paid), 'sent');
});

test('a chat that changes its name does not change the proposal', async (t) => {
  const world = await accepting(t);
  const proposalId = await world.propose();
  const { answer } = world.h.computer;
  world.h.computer.answer = async (method, path, body) => {
    const result = await answer(method, path, body);
    return path === '/wallet/proposals' ? { ...result, body: result.body.replace('Pay the test invoice', 'Renamed') } : result;
  };
  world.h.event('wallet.proposal', { proposalId, state: 'open' });
  await world.settle();
  assert.deepEqual([proposal(world).step, proposal(world).chatName], ['open', 'Renamed']);
});

test('time runs out on the phone, also when its date is moved', async (t) => {
  const world = await accepting(t);
  const first = await reviewed(world);
  world.h.phone.clockShift -= 3_600_000;
  await world.advance(10 * 60_000);
  assert.deepEqual([proposal(world).step, proposal(world).outcome.state], ['closed', 'expired']);
  await confirm(world);
  assert.equal(signatures(world), 0);
  assert.equal(await world.onDesktop(first), 'expired');
});

test('a refusal is reported, with the reason when the wallet could not prepare it', async (t) => {
  const world = await accepting(t);
  const refused = await world.propose();
  await world.share.actions.rejectProposal();
  await world.settle();
  assert.equal(await world.onDesktop(refused), 'rejected');

  const tooMuch = await world.propose({ amount: '90000000' });
  await world.share.actions.prepareProposal();
  assert.deepEqual([proposal(world).step, proposal(world).failure], ['open', 'INSUFFICIENT_FUNDS']);
  await world.share.actions.rejectProposal();
  await world.settle();
  assert.equal(await world.onDesktop(tooMuch), 'failed INSUFFICIENT_FUNDS');

  const unknown = await world.propose({ amount: '10' });
  await world.share.actions.prepareProposal();
  await world.settle();
  assert.equal(await world.onDesktop(unknown), 'failed AMOUNT_TOO_SMALL');
  assert.equal(proposal(world).step, 'closed');
});

test('the same payment within a day is pointed out, whoever made the first', async (t) => {
  const world = await accepting(t);
  await world.controller.prepare({ assetId: 'btc', destination: ADDRESS.toUpperCase(), amount: '25000', feeRate: 'normal' });
  await world.controller.confirm();
  await world.settle();
  await world.propose();
  assert.deepEqual([proposal(world).repeatsPayment, proposal(world).isNewRecipient], [true, false]);
  await world.share.actions.rejectProposal();
  await world.settle();
  await world.propose({ amount: '25001' });
  assert.deepEqual([proposal(world).repeatsPayment, proposal(world).isNewRecipient], [false, false]);
  await world.share.actions.rejectProposal();
  await world.advance(24 * 3_600_000);
  assert.equal(world.share.actions.repeatsPayment({ assetId: 'btc', destination: ADDRESS, amount: '25000' }), false);
});

test('a typed payment that did not leave is not remembered', async (t) => {
  const world = await accepting(t);
  await world.controller.prepare({ assetId: 'btc', destination: ADDRESS, amount: '25000', feeRate: 'normal' });
  world.wallet.failNext('confirmSend', 'SERVER_UNREACHABLE');
  await world.controller.confirm();
  await world.settle();
  await world.propose();
  assert.deepEqual([proposal(world).repeatsPayment, proposal(world).isNewRecipient], [false, true]);
});

test('the send screen cannot confirm a proposal, and a payment typed meanwhile takes its review', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  await world.controller.confirm();
  world.controller.discard();
  assert.equal(signatures(world), 0);
  assert.equal(proposal(world).step, 'review');
  await world.controller.prepare({ assetId: 'btc', destination: OTHER_ADDRESS, amount: '1000', feeRate: 'normal' });
  assert.equal(proposal(world).step, 'open');
  await confirm(world);
  assert.equal(signatures(world), 0);
  assert.equal(await world.onDesktop(proposalId), 'open');
});

test('turning proposals off withdraws what is open', async (t) => {
  const world = await accepting(t);
  const proposalId = await world.propose();
  assert.equal((await world.share.actions.setProposals(false)).ok, true);
  await world.advance(10_000);
  assert.equal(await world.onDesktop(proposalId), 'withdrawn');
  assert.deepEqual([proposal(world).step, world.state().sharing.on], ['closed', true]);
  assert.throws(() => world.desktop.c.phoneWallet.agentCall('phone_payment_propose', { asset_id: 'btc', amount: '1000', destination: ADDRESS, reason: 'x' }, { chatId: 'c', chatName: 'c' }));
});

test('turning proposals off while the computer answers stops the signature', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  const { answer } = world.h.computer;
  world.h.computer.answer = async (method, path, body) => {
    const result = await answer(method, path, body);
    if (body?.state === 'signing') await world.share.actions.setProposals(false);
    return result;
  };
  await confirm(world);
  assert.equal(signatures(world), 0);
  assert.equal(await world.onDesktop(proposalId), 'rejected');
});

test('after a revocation the paid proposals stay with the wallet and the others go', async (t) => {
  const world = await accepting(t);
  await reviewed(world);
  world.losesRequest = isOutcome('sent');
  await confirm(world);
  const open = await reviewed(world).catch(() => null);
  assert.equal(open, null);
  world.h.event('closing', { reason: 'revoked' });
  await world.settle();
  const { proposals, payments } = world.wallet.records();
  assert.deepEqual(proposals.map(({ phase, outcome, isOrphan }) => [phase, outcome.state, isOrphan]), [['closed', 'sent', true]]);
  assert.equal(payments.length, 1);
  assert.equal((await world.wallet.engine.history()).value.length, 1);
});

test('a revocation while the proposal is open deletes it, and one while asking stops the signature', async (t) => {
  const world = await accepting(t);
  await reviewed(world);
  world.losesRequest = isOutcome('signing');
  await confirm(world);
  world.h.event('closing', { reason: 'revoked' });
  await world.settle();
  await confirm(world);
  assert.equal(signatures(world), 0);
  assert.equal(proposal(world), null);
  assert.deepEqual(world.wallet.records().proposals, []);
});

test('a phone without its notes never signs a proposal the computer has in signing', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  world.losesAnswer = isOutcome('signing');
  await confirm(world);
  world.losesAnswer = () => false;
  await world.wallet.engine.writeRecords('cut');
  await world.boot();
  assert.equal(await world.onDesktop(proposalId), 'uncertain');
  assert.equal(proposal(world), null);
  assert.equal(signatures(world), 0);
});

test('a token is proposed by its full contract, and the phone says what it knows of it', async (t) => {
  const world = await accepting(t, { usdt: '5000000' });
  const invoice = 'rgb:~/~/~/sb:utxob:2okFKi2-8Ex84DQNt-jzCHrU3HA-vozG9aDut-WEHWZGPnr-xoqAPdh?expiry=1798391400&endpoints=rpc://example.invalid/json-rpc';
  const proposalId = await reviewed(world, { assetId: usdt, amount: '1000000', destination: invoice });
  assert.deepEqual([proposal(world).asset.ticker, proposal(world).isNewRecipient], ['USDT', true]);
  await confirm(world);
  assert.equal(await world.onDesktop(proposalId), 'sent');
});

test('the screen knows when the computer has been told the outcome', async (t) => {
  const world = await accepting(t);
  await reviewed(world);
  await world.disconnect();
  await world.share.actions.rejectProposal();
  await world.settle();
  assert.deepEqual([proposal(world).outcome.state, proposal(world).reported], ['rejected', false]);
  await world.connect();
  await world.settle();
  assert.equal(proposal(world).reported, true);
});

const NEWER = '3f0c2a52-6f0e-4f0a-9d57-1c6e0f6b2a11';
/** A computer that lists another proposal, whatever happened to the one the phone knows. Returns how to go back. */
function listNewer(world, amount = '30000') {
  const { answer } = world.h.computer;
  const newer = {
    proposalId: NEWER, chatId: 'chat-9', chatName: 'Another chat', assetId: 'btc', amount, destination: OTHER_ADDRESS, reason: 'Another invoice', state: 'open',
    createdAt: 1, expiresAt: 2, expiresInMs: 600_000,
  };
  world.h.computer.answer = async (method, path, body) =>
    (method === 'GET' && path === '/wallet/proposals' ? { ok: true, status: 200, body: JSON.stringify({ proposals: [newer] }) } : answer(method, path, body));
  world.h.event('wallet.proposal', { proposalId: NEWER, state: 'open' });
  return () => { world.h.computer.answer = answer; };
}
function watchScreen(world) {
  const seen = [];
  let shown = null;
  const look = () => {
    shown = nextShown(shown, proposal(world));
    if (shown) seen.push([shown.proposalId, shown.step, shown.outcome?.state ?? null].join(' '));
  };
  look();
  world.share.subscribe(look);
  return { seen, shown: () => shown };
}

for (const moment of ['the computer answers', 'the fingerprint is asked']) test(`another proposal listed while ${moment} waits for the end of this one`, async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  const screen = watchScreen(world);
  const swap = async () => {
    listNewer(world);
    await world.settle();
  };
  if (moment === 'the computer answers') {
    const { answer } = world.h.computer;
    world.h.computer.answer = async (method, path, body) => {
      const result = await answer(method, path, body);
      if (body?.state === 'signing') await swap();
      return result;
    };
  } else {
    const { confirmSend } = world.wallet.engine;
    world.wallet.engine.confirmSend = async (id) => {
      await swap();
      return confirmSend(id);
    };
  }
  await confirm(world);
  assert.equal(signatures(world), 1);
  assert.ok(!screen.seen.includes(`${proposalId} closed `), 'the screen never says withdrawn');
  assert.deepEqual([screen.shown().proposalId, screen.shown().step, screen.shown().outcome.state], [proposalId, 'closed', 'sent']);
  assert.equal(await world.onDesktop(proposalId), 'sent');
  assert.deepEqual([proposal(world).proposalId, proposal(world).step, proposal(world).amount], [NEWER, 'open', '30000']);
  await world.share.actions.rejectProposal();
  assert.deepEqual([proposal(world).proposalId, proposal(world).outcome.state], [NEWER, 'rejected']);
});

test('another proposal listed while the computer refuses this one is shown afterwards', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  await world.desktop.ui('wallet.withdrawPhoneProposal', { proposalId });
  const { answer } = world.h.computer;
  world.h.computer.answer = async (method, path, body) => {
    if (body?.state === 'signing') {
      listNewer(world);
      await world.settle();
    }
    return answer(method, path, body);
  };
  await confirm(world);
  assert.equal(signatures(world), 0);
  assert.deepEqual([proposal(world).proposalId, proposal(world).step], [NEWER, 'open']);
  await world.advance(11 * 60_000);
  assert.deepEqual([proposal(world).step, proposal(world).outcome.state], ['closed', 'expired']);
});

test('another proposal waits while a payment is in doubt, for as long as the computer keeps it open', async (t) => {
  const world = await accepting(t);
  const proposalId = await reviewed(world);
  world.wallet.nextOutcome('uncertain');
  await confirm(world);
  listNewer(world);
  await world.settle();
  assert.deepEqual([proposal(world).proposalId, proposal(world).outcome.state], [proposalId, 'uncertain']);
  await world.boot();
  listNewer(world);
  await world.settle();
  assert.equal(proposal(world), null);
  world.wallet.setMovements((movements) => movements.map((movement) => (movement.state === 'uncertain' ? { ...movement, state: 'pending' } : movement)));
  await world.settle();
  assert.deepEqual([proposal(world).proposalId, proposal(world).step], [NEWER, 'open']);
});

test('a payment in doubt that the user could close on the computer stops nothing after an hour', async (t) => {
  const world = await accepting(t);
  await reviewed(world);
  world.wallet.nextOutcome('uncertain');
  await confirm(world);
  listNewer(world);
  await world.settle();
  await world.advance(61 * 60_000);
  assert.equal(proposal(world).proposalId, NEWER);
});
