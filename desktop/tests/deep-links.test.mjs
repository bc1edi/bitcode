// Any page or program can open a bitcode:// link: it names a screen and can do nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLinkInbox, linkFromArguments, parseLink } from '../core/deep-links.mjs';
import { createLinkOpener } from '../ui/links.js';
import { t } from '../ui/i18n.js';
import { createWalletView } from '../ui/wallet.js';
import { sessionIn, setup } from './helpers.mjs';

const reason = link => parseLink(link).reason;

test('the listed screens are read exactly, with the id of a real chat', async () => {
  const { c, root } = setup(), { s } = await sessionIn(c, root);
  assert.deepEqual(parseLink(`bitcode://chat/${s.sessionId}`), { ok: true, link: { route: 'chat', chatId: s.sessionId } });
  c.shutdown();
  assert.deepEqual(parseLink('bitcode://pair'), { ok: true, link: { route: 'pair' } });
  assert.deepEqual(parseLink('bitcode://wallet'), { ok: true, link: { route: 'wallet' } });
  assert.deepEqual(parseLink('BitCode://wallet/review'), { ok: true, link: { route: 'review' } });
});

test('everything else is refused with a reason', () => {
  const refused = {
    ROUTE_NOT_ALLOWED: ['bitcode://', 'bitcode://chat', 'bitcode://chat/', 'bitcode://chat/a/b', 'bitcode://chat/../wallet', 'bitcode://chat/a%2Fb', 'bitcode://chat/%2e%2e', 'bitcode://wallet/', 'bitcode://wallet/./review', 'bitcode://wallet/send',
      'bitcode://user:pass@wallet', 'bitcode://wallet:80', 'bitcode:///wallet', 'bitcode://WALLET', 'bitcode://pay/tb1qexample/1000', 'bitcode://run/ls', 'bitcode://settings', 'bitcode://__proto__', 'bitcode://constructor', `bitcode://chat/${'a'.repeat(81)}`],
    UNEXPECTED_PARAMETERS: ['bitcode://wallet?amount=1', 'bitcode://chat/a?text=hi', 'bitcode://chat/a#send', 'bitcode://pair?code=abc&host=192.168.1.20', 'bitcode://pair?'],
    INVALID_CHARACTERS: ['bitcode://wallet ', 'bitcode://wallet --quake', 'bitcode://wallet\n', 'bitcode://chat/a\0', 'bitcode://chat/\u{202e}a'],
    UNSUPPORTED_SCHEME: ['bitcoin:tb1qexample?amount=1', 'https://bitcode.example/wallet', 'bitcode:wallet', 'file:///etc/passwd'],
    INVALID_LENGTH: ['', undefined, {}, `bitcode://chat/${'a'.repeat(600)}`]
  };
  for (const [expected, links] of Object.entries(refused)) for (const link of links) assert.equal(reason(link), expected, JSON.stringify(link));
});

test('a launch carries one link at most, and flags and links are never taken for each other', () => {
  assert.equal(linkFromArguments(['/opt/bitcode/bitcode-desktop', '--quake', '--hidden', '.', '--open=bitcode://wallet']), null);
  assert.deepEqual(linkFromArguments(['/usr/bin/bitcode-desktop', '--no-sandbox', 'bitcode://wallet']), { ok: true, link: { route: 'wallet' } });
  assert.deepEqual(linkFromArguments(['app', 'bitcode://wallet', 'bitcode://pair']), { ok: false, reason: 'SEVERAL_LINKS' });
  assert.deepEqual(linkFromArguments(['app', 'bitcode://wallet --quake']), { ok: false, reason: 'INVALID_CHARACTERS' });
  assert.deepEqual(linkFromArguments(['app', 'bitcode:--quake']), { ok: false, reason: 'UNSUPPORTED_SCHEME' });
});

test('the inbox keeps the last link until it is taken once', () => {
  const seen = [], inbox = createLinkInbox({ onReceived: received => seen.push(received.ok) });
  assert.equal(inbox.receive(['app', '--quake']), false);
  assert.equal(inbox.take(), null);
  assert.equal(inbox.receive(['app', 'bitcode://pair']), true);
  assert.equal(inbox.receive(['app', '--hidden', 'bitcode://nothing']), true);
  assert.deepEqual(seen, [true, false]);
  assert.deepEqual(inbox.take(), { ok: false, reason: 'ROUTE_NOT_ALLOWED' });
  assert.equal(inbox.take(), null);
});

function opener({ accepts = false, isDialogOpen = false, chats = ['known'] } = {}) {
  const calls = [], waiting = [];
  const note = name => (...values) => { calls.push([name, ...values]); };
  const links = createLinkOpener({ t, api: async method => { calls.push([method]); return waiting.shift() ?? null; }, toast: note('toast'), confirm: async question => { calls.push(['confirm', question.title]); return accepts; },
    isDialogOpen: () => isDialogOpen, showWallet: note('wallet'), showReview: note('review'), showPhones: note('phones'), hasChat: async id => chats.includes(id), openChat: note('chat') });
  const open = async link => { waiting.push(parseLink(link)); calls.length = 0; await links.open(); return calls.slice(1); };
  return { links, calls, open, waiting };
}

test('the window opens only the screen of the link, and asks before the page of the phones', async () => {
  const { links, calls, open, waiting } = opener();
  waiting.push(parseLink('bitcode://wallet'));
  await links.open();
  assert.deepEqual(calls, [], 'the link waits until the window has loaded its chats');
  await links.start();
  assert.deepEqual(calls, [['link.take'], ['wallet']]);
  assert.deepEqual(await open('bitcode://wallet/review'), [['review']]);
  assert.deepEqual(await open('bitcode://chat/known'), [['chat', 'known']]);
  assert.deepEqual(await open('bitcode://pair'), [['confirm', t('lk_pairTitle')]]);
  const accepting = opener({ accepts: true });
  await accepting.links.start();
  assert.deepEqual(await accepting.open('bitcode://pair'), [['confirm', t('lk_pairTitle')], ['phones']]);
});

test('a refused link, an unknown chat and an open dialog leave the window as it is, without repeating the link', async () => {
  const { links, open } = opener();
  await links.start();
  assert.deepEqual(await open('bitcode://pay/secret'), [['toast', t('lk_refused'), true]]);
  assert.deepEqual(await open('bitcode://chat/secret'), [['toast', t('lk_noChat'), true]]);
  const busy = opener({ isDialogOpen: true });
  await busy.links.start();
  assert.deepEqual(await busy.open('bitcode://wallet'), [['toast', t('lk_busy'), true]]);
});

test('the review link shows the payment that waits, and only reads', async () => {
  const { ready } = JSON.parse(readFileSync(new URL('../../tests/fixtures/wallet/overview.json', import.meta.url), 'utf8'));
  const review = { amount: '1000', assetId: 'btc', to: 'recipient', deliverySats: '0', maxFeeSats: '759', maxTotalSats: '1759', assetLeft: '1', expiresAt: Date.now() + 60_000 };
  const walletWith = openProposal => {
    const calls = [], overview = structuredClone(ready);
    overview.computer.openProposal = openProposal;
    const wallet = createWalletView({ t, api: async method => { calls.push(method); return method === 'wallet.overview' ? overview : []; }, language: () => 'it', showsEuro: () => false, errorText: String, isShown: () => true, rerender: () => {} });
    return { wallet, calls };
  };
  const waiting = walletWith({ id: 'p1', origin: 'agent', review });
  await waiting.wallet.showPendingReview();
  assert.equal(waiting.wallet.state.page, 'review');
  assert.equal(waiting.wallet.state.send.review.proposalId, 'p1');
  assert.deepEqual(waiting.calls.filter(method => /send|cancel|close|prepare/i.test(method)), []);
  const none = walletWith(null);
  await none.wallet.showPendingReview();
  assert.equal(none.wallet.state.page, 'home');
});

test('the packages declare the scheme, and only that one', () => {
  const { build } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(build.protocols, [{ name: 'bitcode', schemes: ['bitcode'] }]);
});
