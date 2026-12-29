// The component that opens links, run with a small stand-in for React: what happens while locked, and what a pairing link asks first.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeEach, test } from 'node:test';
import * as deepLinks from '../src/core/deepLinks.ts';

const ts = createRequire(import.meta.url)('typescript');
const source = readFileSync(new URL('../src/ui/LinkRequest.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
const qr = JSON.parse(readFileSync(new URL('../../tests/fixtures/mobile/qr.json', import.meta.url), 'utf8')).text;
const PAIR = `bitcode://pair?qr=${Buffer.from(qr).toString('base64url')}`;
const { linkInbox } = deepLinks;
const settle = () => new Promise((resolve) => setImmediate(resolve));

function miniReact() {
  const cells = [];
  let index = 0;
  let isDirty = false;
  let effects = [];
  const cell = (create) => (cells[index++] ??= create());
  const hooks = {
    useRef: (value) => cell(() => ({ current: value })),
    useState: (initial) => {
      const own = cell(() => ({
        value: initial,
        set(next) {
          if (!Object.is(own.value, next)) isDirty = true;
          own.value = next;
        },
      }));
      return [own.value, own.set];
    },
    useSyncExternalStore: (subscribe, read) => {
      cell(() => subscribe(() => (isDirty = true)));
      return read();
    },
    useEffect: (run, deps) => {
      const own = cell(() => ({ deps: null }));
      if (own.deps && deps.every((dep, at) => Object.is(dep, own.deps[at]))) return;
      own.deps = deps;
      effects.push(run);
    },
  };
  const render = (component, props) => {
    let output;
    do {
      isDirty = false;
      index = 0;
      effects = [];
      output = component(props);
      for (const run of effects) run();
    } while (isDirty);
    return output;
  };
  return { hooks, render };
}

function screen(change = {}) {
  const calls = [];
  const appListeners = new Set();
  const AppState = { currentState: 'active', addEventListener: (_, listener) => ({ remove: () => appListeners.delete(listener), added: appListeners.add(listener) }) };
  let path = '/';
  let state = { ready: true, locked: false, linked: true, chats: [{ chatId: 'known' }], ...change };
  let newChats = [];
  const router = { push: (to) => calls.push(['push', to]), dismissTo: (to) => calls.push(['dismissTo', to]) };
  const actions = {
    pair: async (text) => void calls.push(['pair', text]),
    refresh: async () => {
      calls.push(['refresh']);
      state = { ...state, chats: [...state.chats, ...newChats] };
    },
  };
  const { hooks, render } = miniReact();
  const element = (type, props) => ({ type, props });
  const modules = {
    react: hooks,
    'react/jsx-runtime': { jsx: element, jsxs: element },
    'react-native': { AppState },
    'expo-router': { usePathname: () => path, useRouter: () => router },
    '../core/context': { useBitcode: () => ({ state, actions }) },
    '../core/deepLinks.ts': deepLinks,
    '../i18n': { useText: () => (key, values) => (values ? `${key} ${Object.values(values)}` : key) },
    './Button': { Button: 'Button' },
    './chosenTab': { chooseTab: (tab) => calls.push(['tab', tab]) },
    './Dialog': { Confirm: 'Confirm', Dialog: 'Dialog' },
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputText)((name) => modules[name], module, module.exports);
  return {
    calls,
    draw: () => render(module.exports.LinkRequest, { canReview: true }),
    change: (next) => (state = { ...state, ...next }),
    goTo: (next) => (path = next),
    refreshFinds: (chatId) => (newChats = [{ chatId }]),
    app: (next) => {
      AppState.currentState = next;
      for (const listener of appListeners) listener(next);
    },
  };
}

beforeEach(() => linkInbox.clear());

test('a link waits for the unlock, and nothing is shown or opened before it', () => {
  const app = screen({ ready: false });
  linkInbox.receive('bitcode://chat/known');
  assert.equal(app.draw(), null);
  app.change({ ready: true, locked: true });
  assert.equal(app.draw(), null);
  linkInbox.receive('bitcode://wallet/send');
  assert.equal(app.draw(), null);
  linkInbox.receive('bitcode://chat/known');
  app.draw();
  assert.deepEqual(app.calls, []);
  app.change({ locked: false });
  app.draw();
  assert.deepEqual(app.calls, [['push', { pathname: '/chat/[chatId]', params: { chatId: 'known' } }]]);
  app.draw();
  assert.equal(app.calls.length, 1);
});

test('a link that arrives before the app is in front waits for the lock to be decided', () => {
  const app = screen();
  app.app('background');
  linkInbox.receive('bitcode://wallet/review');
  app.draw();
  app.change({ locked: true });
  app.app('active');
  app.draw();
  assert.deepEqual(app.calls, []);
  app.change({ locked: false });
  app.draw();
  assert.deepEqual(app.calls, [['push', '/wallet/proposal']]);
});

test('a pairing link asks before anything leaves the phone, and a question left open hides with the lock', () => {
  const app = screen({ linked: false });
  linkInbox.receive(PAIR);
  const question = app.draw();
  assert.equal(question.type, 'Confirm');
  assert.match(question.props.body, /192\.168\.1\.20/);
  assert.deepEqual(app.calls, []);
  app.change({ locked: true });
  assert.equal(app.draw(), null);
  app.change({ locked: false });
  app.draw().props.onConfirm();
  assert.deepEqual(app.calls, [['pair', qr], ['push', '/pairing']]);
  assert.equal(app.draw(), null);
  linkInbox.receive(PAIR);
  app.draw().props.onClose();
  assert.equal(app.draw(), null);
  assert.equal(app.calls.length, 2);
});

test('a linked phone is never linked again by a link', () => {
  const app = screen();
  linkInbox.receive(PAIR);
  const shown = app.draw();
  assert.deepEqual([shown.type, shown.props.title], ['Dialog', 'deep_linked']);
  assert.deepEqual(app.calls, []);
});

test('an unknown chat is looked for once, then a short message is shown', async () => {
  const missing = screen();
  linkInbox.receive('bitcode://chat/other');
  assert.equal(missing.draw(), null);
  await settle();
  assert.equal(missing.draw().props.title, 'deep_noChat');
  assert.deepEqual(missing.calls, [['refresh']]);
  const found = screen();
  found.refreshFinds('new');
  linkInbox.receive('bitcode://chat/new');
  found.draw();
  await settle();
  assert.equal(found.draw(), null);
  assert.deepEqual(found.calls, [['refresh'], ['push', { pathname: '/chat/[chatId]', params: { chatId: 'new' } }]]);
});

test('the wallet opens on its tab, and the text of a refused link is not repeated', () => {
  const app = screen();
  app.goTo('/settings');
  linkInbox.receive('bitcode://wallet');
  app.draw();
  assert.deepEqual(app.calls, [['tab', 'wallet'], ['dismissTo', '/']]);
  linkInbox.receive('bitcode://pay/secret');
  const shown = app.draw();
  assert.equal(shown.props.title, 'deep_refused');
  assert.doesNotMatch(JSON.stringify(shown), /secret/);
});
