// Any app or web page can open a bitcode:// link: only the listed screens open, and expo-router never reads the address.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import * as nativeIntent from '../src/app/+native-intent.ts';
import { createLinkInbox, linkInbox, nextStep, parseDeepLink } from '../src/core/deepLinks.ts';
import { parseQr } from '../src/core/qr.ts';

const qr = JSON.parse(readFileSync(new URL('../../tests/fixtures/mobile/qr.json', import.meta.url), 'utf8')).text;
const pairing = (text) => `bitcode://pair?qr=${Buffer.from(text).toString('base64url')}`;
const changed = (change) => pairing(JSON.stringify({ ...JSON.parse(qr), ...change }));
const reason = (text) => parseDeepLink(text).reason;

test('the listed screens are read exactly', () => {
  const chatId = '2026-12-29T21-32-27-157Z-a1b2c3';
  assert.deepEqual(parseDeepLink(`bitcode://chat/${chatId}`), { ok: true, link: { route: 'chat', chatId } });
  assert.deepEqual(parseDeepLink('bitcode://wallet'), { ok: true, link: { route: 'wallet' } });
  assert.deepEqual(parseDeepLink('BITCODE://wallet/review'), { ok: true, link: { route: 'review' } });
});

test('a pairing link carries the text of the QR code and passes the same checks', () => {
  const { link } = parseDeepLink(pairing(qr));
  assert.deepEqual(link, { route: 'pair', qrText: qr, hosts: ['192.168.1.20'] });
  assert.equal(parseQr(link.qrText).ok, true);
  const fourHosts = parseDeepLink(changed({ h: ['192.168.100.101', '192.168.100.102', '192.168.100.103', '192.168.100.104'] }));
  assert.equal(fourHosts.link.hosts.length, 4);
  assert.equal(reason(changed({ h: ['8.8.8.8'] })), 'INVALID_PAIRING_CODE');
  assert.equal(reason(changed({ p: 80 })), 'INVALID_PAIRING_CODE');
  assert.equal(reason(changed({ v: 2 })), 'UNKNOWN_VERSION');
  assert.equal(reason('bitcode://pair?qr=AAAAA'), 'INVALID_PAIRING_CODE');
  assert.equal(reason('bitcode://pair'), 'ROUTE_NOT_ALLOWED');
  assert.equal(reason(`${pairing(qr)}&host=8.8.8.8`), 'UNEXPECTED_PARAMETERS');
  assert.equal(reason(`bitcode://pair?code=${'a'.repeat(22)}&host=192.168.1.20`), 'UNEXPECTED_PARAMETERS');
});

test('payments, disguised addresses and malformed text are refused', () => {
  const refused = {
    ROUTE_NOT_ALLOWED: ['bitcode://', 'bitcode://chat', 'bitcode://chat/', 'bitcode://chat/a/b', 'bitcode://chat/../wallet', 'bitcode://chat/..%2fwallet', 'bitcode://chat/a%2Fb', 'bitcode://wallet/', 'bitcode://wallet//review',
      'bitcode://wallet/./review', 'bitcode://user@wallet', 'bitcode://wallet:80', 'bitcode:///wallet', 'bitcode://Wallet', 'bitcode://pay/tb1qexample/1000', 'bitcode://wallet/review/approve', `bitcode://chat/${'a'.repeat(81)}`],
    UNEXPECTED_PARAMETERS: ['bitcode://wallet?amount=1', 'bitcode://chat/a?text=hi', 'bitcode://chat/a#send', 'bitcode://wallet/review?approve=1', 'bitcode://wallet#'],
    INVALID_CHARACTERS: ['bitcode://wallet ', ' bitcode://wallet', 'bitcode://wallet\n', 'bitcode://chat/a\0', 'bitcode://chat/\u{202e}a', 'bitcode://w\u{430}llet'],
    UNSUPPORTED_SCHEME: ['bitcoin:tb1qexample?amount=1', 'https://bitcode.example/wallet', 'bitcode:wallet', 'xbitcode://wallet', 'wallet'],
    INVALID_LENGTH: ['', `bitcode://chat/${'a'.repeat(600)}`],
  };
  for (const [expected, links] of Object.entries(refused)) for (const link of links) assert.equal(reason(link), expected, JSON.stringify(link));
});

test('no route file is reachable by its address, except the listed ones', () => {
  const files = readdirSync(new URL('../src/app/', import.meta.url), { recursive: true }).filter((name) => /\.tsx$/.test(name) && !/^[+_]|\/_/.test(name));
  const addresses = files.map((name) => `bitcode://${name.replace(/\.tsx$/, '').replace(/\[\w+\]/g, 'x')}`);
  assert.ok(addresses.includes('bitcode://wallet/send') && addresses.includes('bitcode://wallet/backup') && addresses.includes('bitcode://settings'));
  assert.deepEqual(addresses.filter((address) => parseDeepLink(address).ok), ['bitcode://chat/x']);
});

/** The linking code of expo-router itself, with the native modules it loads replaced. */
function routerLinking(initialUrl) {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const listeners = new Set();
  const stubs = {
    expo: { Platform: { OS: 'android' } },
    'react-native': { Platform: { OS: 'android' }, Linking: { getInitialURL: async () => initialUrl } },
    'expo-linking': { createURL: (path) => `bitcode://${path}`, addEventListener: (_, listener) => { listeners.add(listener); return { remove: () => listeners.delete(listener) }; }, unwrapDevLaunchURL: (url) => url },
  };
  const load = Module._load;
  const previousWindow = globalThis.window;
  const restore = () => {
    Module._load = load;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  };
  Module._load = (name, ...rest) => (Object.hasOwn(stubs, name) ? stubs[name] : load(name, ...rest));
  globalThis.window = globalThis;
  try {
    for (const file of Object.keys(require.cache)) if (file.includes('/expo-router/')) delete require.cache[file];
    const { getLinkingConfig } = require('../node_modules/expo-router/build/getLinkingConfig.js');
    const files = { './+native-intent.ts': nativeIntent };
    const context = Object.assign((key) => files[key], { keys: () => Object.keys(files) });
    const config = getLinkingConfig({ route: '', children: [], dynamic: null, type: 'layout', contextKey: '', loadRoute: () => ({}) }, context, { sitemap: false, notFound: false });
    const opened = [];
    config.subscribe((path) => opened.push(path));
    return { config, opened, restore, arrive: (url) => Promise.all([...listeners].map((listener) => listener({ url }))) };
  } catch (error) {
    restore();
    throw error;
  }
}

test('expo-router starts at home and never follows a link, at a cold start and while running', async () => {
  for (const url of ['bitcode://wallet/send', 'bitcode://wallet/backup', 'bitcode://settings', 'bitcode://chat/abc', null]) {
    linkInbox.clear();
    const { config, opened, arrive, restore } = routerLinking(url);
    try {
      assert.equal(await config.getInitialURL(), '/', String(url));
      assert.deepEqual(linkInbox.waiting(), url && parseDeepLink(url));
      linkInbox.clear();
      await arrive('bitcode://wallet/reserve');
      assert.deepEqual(opened, []);
      assert.deepEqual(linkInbox.waiting(), { ok: false, reason: 'ROUTE_NOT_ALLOWED' });
    } finally {
      restore();
    }
  }
});

test('opening the app without a link leaves the inbox empty, and the last link wins', () => {
  const inbox = createLinkInbox();
  let changes = 0;
  const stop = inbox.subscribe(() => (changes += 1));
  for (const path of ['', '/', 'bitcode://', 'bitcode:///']) inbox.receive(path);
  assert.equal(inbox.waiting(), null);
  assert.equal(changes, 0);
  inbox.receive('bitcode://chat/a');
  inbox.receive('bitcode://wallet');
  assert.deepEqual(inbox.waiting(), { ok: true, link: { route: 'wallet' } });
  stop();
  inbox.clear();
  assert.equal(changes, 2);
});

test('a link only opens what exists and never closes a screen of the wallet or a pairing', () => {
  const place = { path: '/', isLinked: true, canReview: true, knowsChat: (chatId) => chatId === 'known' };
  const step = (link, change) => nextStep(parseDeepLink(link), { ...place, ...change });
  assert.deepEqual(step('bitcode://chat/known'), { kind: 'open_chat', chatId: 'known' });
  assert.deepEqual(step('bitcode://chat/known', { path: '/chat/known' }), { kind: 'stay' });
  assert.deepEqual(step('bitcode://chat/other'), { kind: 'notice', notice: 'chat_missing' });
  assert.deepEqual(step('bitcode://chat/known', { isLinked: false }), { kind: 'notice', notice: 'chat_missing' });
  assert.deepEqual(step('bitcode://wallet', { path: '/settings' }), { kind: 'open_wallet' });
  assert.deepEqual(step('bitcode://wallet', { path: '/wallet/send' }), { kind: 'stay' });
  assert.deepEqual(step('bitcode://wallet/review'), { kind: 'open_review' });
  assert.deepEqual(step('bitcode://wallet/review', { path: '/wallet/proposal' }), { kind: 'stay' });
  assert.deepEqual(step('bitcode://wallet/review', { canReview: false }), { kind: 'open_wallet' });
  assert.deepEqual(step(pairing(qr)), { kind: 'notice', notice: 'already_linked' });
  assert.deepEqual(step(pairing(qr), { isLinked: false }), { kind: 'ask_pairing', qrText: qr, hosts: ['192.168.1.20'] });
  assert.deepEqual(step('bitcode://wallet', { path: '/pairing' }), { kind: 'notice', notice: 'busy' });
  assert.deepEqual(step('bitcode://pay'), { kind: 'notice', notice: 'refused' });
  assert.deepEqual(step(changed({ v: 2 })), { kind: 'notice', notice: 'newer_version' });
});
