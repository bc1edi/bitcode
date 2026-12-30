import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelName, providerName, searchModels, usedModel } from '../src/core/models.ts';
import { CHAT, chat, error, flush, harness, MODEL, running } from './core-fake-link.mjs';

async function started() {
  const h = harness();
  await h.start();
  return h;
}

test('the models of the computer are read when asked, and malformed ones are left out', async () => {
  const h = await started();
  assert.equal(h.state().models, null);
  h.computer.models = { ...h.computer.models, models: [null, { id: 4, place: 'cloud' }, { id: 'x/y', place: 'moon' }, { ...MODEL, baseURL: 'http://127.0.0.1' }] };
  const [first, second] = await Promise.all([h.actions.loadModels(), h.actions.loadModels()]);
  assert.deepEqual([first.ok, second.ok], [true, true]);
  assert.equal(h.computer.requests.filter(({ path }) => path === '/models').length, 1);
  assert.deepEqual(h.state().models, { default: MODEL, satDefaults: { node: MODEL, script: MODEL, hash: null, merkle: MODEL }, models: [MODEL], truncated: false });
});

test('who answers is shown at once in the chat and in the list', async () => {
  const h = await started();
  await h.open();
  assert.equal((await h.actions.setChatOptions(CHAT, { sat: 'hash', model: MODEL.id })).ok, true);
  const { openChat, chats } = h.state();
  assert.deepEqual([openChat.chat.sat, openChat.chat.model, chats[0].sat, chats[0].model], ['hash', MODEL.id, 'hash', MODEL.id]);
});

test('an answer that arrives after an event does not hide what the event said', async () => {
  const h = await started();
  await h.open();
  let release;
  h.computer.answer = async (method, path) => {
    if (!path.endsWith('/options')) return undefined;
    await new Promise((resolve) => (release = resolve));
    return { ok: true, status: 200, body: JSON.stringify({ chat: chat({ sat: 'hash' }) }) };
  };
  const chosen = h.actions.setChatOptions(CHAT, { sat: 'hash', model: null });
  await flush();
  h.computer.chat = { ...running('run-1'), sat: 'hash' };
  h.event('chat.updated', { chat: h.computer.chat }, 2);
  release();
  assert.equal((await chosen).ok, true);
  assert.equal(h.state().openChat.chat.state, 'running');
  assert.equal(h.state().chats[0].state, 'running');
});

test('the Sat of a shared chat can change while the chat is working', async () => {
  const h = await started();
  h.computer.chat = { ...running('run-1'), sat: 'merkle', shared: true };
  await h.open();
  assert.equal((await h.actions.setChatOptions(CHAT, { sat: 'hash', model: null })).ok, true);
  const { chat: shown } = h.state().openChat;
  assert.deepEqual([shown.sat, shown.shared, shown.state], ['hash', true, 'running']);
});

test('a refused model reads the models again, a busy chat reads the chat again', async () => {
  const h = await started();
  await h.open();
  const refuse = (code, status) => (h.computer.answer = (method) => (method === 'POST' ? error(code, status) : undefined));
  refuse('MODEL_NOT_ALLOWED', 403);
  assert.equal((await h.actions.setChatOptions(CHAT, { sat: null, model: 'openai/x' })).failure.code, 'MODEL_NOT_ALLOWED');
  assert.equal(h.computer.requests.at(-1).path, '/models');
  refuse('CHAT_BUSY', 409);
  h.computer.chat = running('run-1');
  await h.actions.setChatOptions(CHAT, { sat: null, model: null });
  await flush();
  assert.equal(h.state().openChat.chat.state, 'running');
});

test('unlinking forgets the model for new chats, which belongs to that computer, and keeps the Sat', async () => {
  const h = await started();
  await h.actions.updateSettings({ newChatSat: 'script', newChatModel: MODEL.id });
  await h.actions.unlink();
  const { newChatSat, newChatModel } = h.state().settings;
  assert.deepEqual([newChatSat, newChatModel, h.state().models], ['script', null, null]);
});

test('chats saved by an older version open without a model', async () => {
  const { model, ...old } = chat();
  const h = harness({ sealed: { list: { chats: [old], truncated: false, lastSyncAt: 1 } } });
  h.computer.answer = () => error('UNREACHABLE', 0);
  await h.start();
  assert.equal(model, null);
  assert.equal(h.state().chats[0].model, null);
});

test('the model in use is the chosen one, or the one the computer has for that Sat', () => {
  const cloud = { id: 'anthropic/claude', place: 'cloud' };
  const list = { default: MODEL, satDefaults: { node: MODEL, script: MODEL, hash: cloud, merkle: null }, models: [MODEL, cloud], truncated: false };
  assert.deepEqual(usedModel(list, { sat: null, model: null }), MODEL);
  assert.deepEqual(usedModel(list, { sat: 'hash', model: null }), cloud);
  assert.equal(usedModel(list, { sat: 'merkle', model: null }), null);
  assert.deepEqual(usedModel(list, { sat: 'hash', model: MODEL.id }), MODEL);
  assert.deepEqual(usedModel(null, { sat: null, model: 'groq/x' }), { id: 'groq/x', place: null });
});

test('names come from the id, and a search looks in both', () => {
  assert.deepEqual([modelName('openrouter/vendor/a:free'), providerName('openrouter/vendor/a:free')], ['vendor/a:free', 'OpenRouter']);
  assert.equal(providerName('constructor/x'), 'constructor');
  const models = ['ollama/qwen3-coder:30b', 'lmstudio/qwen3:4b', 'openrouter/x/qwen'].map((id) => ({ id, place: 'cloud' }));
  assert.deepEqual(searchModels(models, ' QWEN  studio').map(({ id }) => id), ['lmstudio/qwen3:4b']);
  assert.equal(searchModels(models, '').length, 3);
});
