// Images attached to a chat, from the line the composer writes to the request the model gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { attachedImages, createAttachments, withAttachedImages } from '../core/attachments.mjs';
import { config, sessionIn, setup, until } from './helpers.mjs';
import { png } from './png.mjs';

const question = 'what is this?\n\n📎 allegati/schermata.png · Immagine · 1 KB';

test('the four most recent attached images reach the model, the others are named', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'bitcode-screen-')), store = createAttachments(root);
  const put = (rel, bytes = png(24, 24)) => store.put({ group: rel, rel, bytes }).rel;
  const attached = ['a (2).png', 'b.png', 'c.png', 'd · e.png', 'f.png', 'fake.png', 'gone.png'].map(name => `allegati/${name}`);
  const line = rel => ({ role: 'user', content: `look\n\n📎 ${rel} · Image · 1 KB` });
  const messages = ['a (2).png', 'b.png', 'c.png', 'd · e.png', 'f.png'].map(name => line(put(name)));
  const sent = withAttachedImages(messages, { root, attached });
  assert.match(sent[0].content, /a \(2\)\.png: image not included, only the 4 most recent/);
  assert.deepEqual(sent.slice(1).map(({ content }) => content.map(({ type }) => type)), Array(4).fill(['text', 'image']));
  const [text] = withAttachedImages([line(put('fake.png', Buffer.from('plain text')))], { root, attached });
  assert.match(text.content, /not a PNG/);
  assert.match(withAttachedImages([line('allegati/gone.png')], { root, attached })[0].content, /file not available/);
  const plain = [{ role: 'user', content: '📎 ../secret.png · x' }, { role: 'assistant', content: line('allegati/b.png').content }, { role: 'user', content: 'no files' }];
  assert.deepEqual(withAttachedImages(plain, { root, attached }), plain);
  assert.deepEqual(withAttachedImages([line('allegati/b.png')], { root, attached: [] }), [line('allegati/b.png')]);
  assert.deepEqual(attachedImages(['allegati/b.png', 'allegati/d · e.png', '../b.png', 'allegati/a/b.png', 'allegati/b.pdf', 7]), ['allegati/b.png', 'allegati/d · e.png']);
});

async function askWith(model, { images = ['allegati/schermata.png'], refuses = () => false } = {}) {
  const bodies = [], server = createServer((request, response) => {
    if (request.method !== 'POST') return response.writeHead(404).end();
    let body = ''; request.on('data', part => { body += part; });
    request.on('end', () => { bodies.push(JSON.parse(body)); if (refuses(body)) return response.writeHead(400).end('{"error":"bad image"}'); response.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: {"choices":[{"delta":{"content":"a chart"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  const { c, root, workers } = setup({ config: { ...config, model, providers: { ...config.providers, ollama: { ...config.providers.ollama, baseURL } } } });
  try {
    const { p, s } = await sessionIn(c, root);
    createAttachments(root).put({ group: 'g', rel: 'schermata.png', bytes: png(40, 30) });
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: question, images }, 'ui:1');
    await until(() => workers[0]?.sent.length);
    const { messages } = workers[0].sent[0];
    const reply = await workers[0].request('model.request', { agent: 'bitcode', system: '', messages, tools: [] });
    const { messages: shown } = await c.invoke('session.open', { sessionId: s.sessionId });
    return { bodies, reply, shown, described: await c.invoke('model.describe', { spec: model }), projectId: p.projectId };
  } finally { c.shutdown(); server.closeAllConnections(); server.close(); }
}

test('a local vision model receives the pixels of the crop; the chat keeps only its name', async () => {
  const { bodies, reply, shown, described } = await askWith('ollama/llava');
  assert.equal(reply.result.text, 'a chart');
  assert.deepEqual(bodies[0].messages.at(-1).content, [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from(png(40, 30)).toString('base64')}` } }]);
  assert.equal(shown[0].content, question);
  assert.equal(described.acceptsImages, true);
});

test('a model without image input is told that the image is missing', async () => {
  const { bodies, described } = await askWith('ollama/test');
  assert.equal(bodies[0].messages.at(-1).content, `${question}\n[allegati/schermata.png: image not included, the model does not accept images]`);
  assert.equal(described.acceptsImages, false);
});

test('local-only mode refuses a chat with a screen crop on a cloud model before any request', async () => {
  let calls = 0;
  const { c, root } = setup({ callModelImpl: async () => { calls++; return { text: 'x' }; } });
  try {
    const { s } = await sessionIn(c, root);
    createAttachments(root).put({ group: 'g', rel: 'schermata.png', bytes: png(40, 30) });
    await c.invoke('session.update', { sessionId: s.sessionId, model: 'cloud/big' }, 'ui:1');
    await c.invoke('settings.set', { key: 'localOnly', value: true }, 'ui:1');
    await assert.rejects(c.invoke('chat.submit', { sessionId: s.sessionId, text: question }, 'ui:1'), { code: 'LOCAL_ONLY' });
    assert.equal(calls, 0);
  } finally { c.shutdown(); }
});

test('a line that looks like an attachment does not send a file the user did not attach', async () => {
  const { bodies } = await askWith('ollama/llava', { images: [] });
  assert.equal(bodies[0].messages.at(-1).content, question);
});

test('an image refused by the provider is left out, so the chat goes on', async () => {
  const { bodies, reply } = await askWith('ollama/llava', { refuses: body => body.includes('image_url') });
  assert.equal(reply.result.text, 'a chart');
  assert.match(bodies.at(-1).messages.at(-1).content, /schermata\.png: image not included, the provider refused/);
});
