// Dictation with fake audio and a real loopback server: end of turn, local-only rules, cancel and release of the microphone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { SAMPLE_RATE, createTurnDetector, encodeWav, pauseLimit } from '../core/voice-turn.mjs';
import { MAX_AUDIO_BYTES, assertLoopbackEndpoint, transcribeClip } from '../core/qvac-transcribe.mjs';
import { createDictation, insertAtCursor, openMicrophone } from '../ui/dictation.js';
import { config, setup, until } from './helpers.mjs';

globalThis.document ??= { documentElement: { lang: 'it' } };

const FRAME_MS = 20, FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS / 1000;
const tone = level => Float32Array.from({ length: FRAME_SAMPLES }, (_, i) => level * Math.SQRT2 * Math.sin(2 * Math.PI * i / 32));
const frames = (ms, level) => Array.from({ length: ms / FRAME_MS }, () => tone(level));
const QUIET = 0.002, VOICE = 0.1;
// Syllables with short gaps, on top of the noise of the room.
const speech = (ms, room = QUIET) => Array.from({ length: ms / FRAME_MS }, (_, i) => tone(i % 10 < 8 ? VOICE : room));

/** Feeds the frames until the turn ends; at is the time in ms since the start. */
function listen(detector, ...parts) {
  let at = 0;
  for (const frame of parts.flat()) {
    at += FRAME_MS;
    const heard = detector.push(frame);
    if (heard !== 'listening') return { heard, at };
  }
  return { heard: 'listening', at };
}

test('the pause that ends a turn is 650 ms, 500 without Smart Turn, or the shorter one of the user', () => {
  const pauses = [[{}, 650], [{ smartTurn: false }, 500], [{ userPauseMs: 200 }, 200], [{ smartTurn: false, userPauseMs: 600 }, 500], [{ userPauseMs: 20 }, 150]];
  for (const [options, pauseMs] of pauses) {
    assert.equal(pauseLimit(options), pauseMs);
    const { heard, at } = listen(createTurnDetector(options), frames(400, QUIET), speech(960), frames(3000, QUIET));
    assert.equal(heard, 'commit');
    assert.ok(at - 1360 >= pauseMs && at - 1360 < pauseMs + FRAME_MS, `${at - 1360} ms for ${pauseMs}`);
  }
});

test('a knock is not a turn, and the words after it still are', () => {
  const detector = createTurnDetector();
  assert.equal(listen(detector, frames(400, QUIET), frames(100, VOICE), frames(2000, QUIET)).heard, 'listening');
  assert.equal(listen(detector, speech(960), frames(1000, QUIET)).heard, 'commit');
});

test('a noisy room never records forever', () => {
  const fan = 0.03;
  assert.deepEqual(listen(createTurnDetector(), frames(60_000, fan)), { heard: 'empty', at: 30_000 });
  assert.equal(listen(createTurnDetector(), frames(400, fan), speech(960, fan), frames(1000, fan)).heard, 'commit');
  const started = listen(createTurnDetector(), frames(400, QUIET), speech(960), frames(60_000, fan));
  assert.equal(started.heard, 'commit');
  assert.ok(started.at < 6000, `${started.at} ms`);
  assert.deepEqual(listen(createTurnDetector(), Array.from({ length: 10 }, () => speech(20_000)).flat()), { heard: 'commit', at: 120_000 });
});

test('the clip is mono 16-bit PCM WAV at 16 kHz, clamped', () => {
  const wav = Buffer.from(encodeWav([Float32Array.of(0, 1), Float32Array.of(-2)]));
  assert.equal(wav.length, 50);
  assert.equal(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 16) + wav.toString('latin1', 36, 40), 'RIFFWAVEfmt data');
  assert.deepEqual([wav.readUInt32LE(4), wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt32LE(28), wav.readUInt16LE(34), wav.readUInt32LE(40)], [42, 1, 1, 16_000, 32_000, 16, 6]);
  assert.deepEqual([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)], [0, 32_767, -32_767]);
});

test('the audio thread sends whole frames of 20 ms and loses no sample', () => {
  let Recorder; const sent = [];
  class AudioWorkletProcessor { port = { postMessage: frame => sent.push(frame) }; }
  vm.runInNewContext(readFileSync(new URL('../ui/dictation-worklet.js', import.meta.url), 'utf8'), { AudioWorkletProcessor, registerProcessor: (_, processor) => { Recorder = processor; } });
  const recorder = new Recorder();
  assert.equal(recorder.process([[]]), true);
  for (let block = 0; block < 5; block++) recorder.process([[Float32Array.from({ length: 128 }, (_, i) => block * 128 + i)]]);
  assert.deepEqual(sent.map(frame => frame.length), [320, 320]);
  assert.deepEqual(sent.flatMap(frame => [...frame]), Array.from({ length: 640 }, (_, i) => i));
});

test('local-only accepts loopback addresses and no look-alike', async () => {
  const resolved = (...addresses) => async () => addresses.map(address => ({ address }));
  for (const host of ['127.0.0.1:11435', '127.8.9.1', '[::1]:11435', '0x7f.1']) await assertLoopbackEndpoint(`http://${host}/v1`);
  await assertLoopbackEndpoint('http://localhost:11435/v1', resolved('127.0.0.1', '::1'));
  const refused = ['http://127.0.0.1.evil.com/v1', 'http://127.0.0.1@evil.com/v1', 'http://user:pw@127.0.0.1/v1', 'http://evil.com/127.0.0.1', 'http://0.0.0.0:11435/v1',
    'http://[::]/v1', 'http://192.168.1.5/v1', 'http://localhost.evil.com/v1', 'ftp://127.0.0.1/v1', 'not a url', undefined];
  for (const url of refused) await assert.rejects(assertLoopbackEndpoint(url, resolved('127.0.0.1')), { code: 'LOCAL_ONLY_BLOCKED' }, url);
  await assert.rejects(assertLoopbackEndpoint('http://localhost/v1', resolved('127.0.0.1', '203.0.113.9')), { code: 'LOCAL_ONLY_BLOCKED' });
  await assert.rejects(assertLoopbackEndpoint('http://localhost/v1', async () => { throw new Error('ENOTFOUND'); }), { code: 'LOCAL_ONLY_BLOCKED' });
});

async function serve(t, answer) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    answer(res, req);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { requests, origin: `http://127.0.0.1:${server.address().port}` };
}
const json = (status, body) => res => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

async function controllerFor(t, providers, { model = 'qvac/whisper-it', localOnly = true, ...options } = {}) {
  const { c } = setup({ config: { ...config, providers: { ...config.providers, ...providers } }, ...options });
  t.after(() => c.shutdown());
  await c.invoke('settings.set', { key: 'transcriptionModel', value: model }, 'ui:1');
  await c.invoke('settings.set', { key: 'localOnly', value: localOnly }, 'ui:1');
  return c;
}
const wav = encodeWav(speech(400));
const clip = { audio: Buffer.from(wav).toString('base64'), mime: 'audio/wav', lang: 'it' };

test('QVAC receives the WAV and the configured model, and the text comes back', async t => {
  const qvac = await serve(t, json(200, { text: ' ciao mondo ' }));
  const c = await controllerFor(t, { qvac: { baseURL: `${qvac.origin}/v1/` } });
  assert.deepEqual(await c.invoke('audio.transcribe', clip, 'ui:1'), { text: 'ciao mondo', model: 'qvac/whisper-it', locality: 'local' });
  const [request] = qvac.requests;
  assert.equal(`${request.method} ${request.url}`, 'POST /v1/audio/transcriptions');
  const form = await new Response(request.body, { headers: { 'content-type': request.headers['content-type'] } }).formData();
  assert.deepEqual([form.get('model'), form.get('language'), form.get('file').name, form.get('file').type], ['whisper-it', 'it', 'dictation.wav', 'audio/wav']);
  assert.deepEqual(new Uint8Array(await form.get('file').arrayBuffer()), wav);
});

test('QVAC without an address in the config uses the one of its provider', async t => {
  const urls = [];
  const c = await controllerFor(t, {}, { transcribeFetch: async url => { urls.push(url); return Response.json({ text: 'ok' }); } });
  await c.invoke('audio.transcribe', clip, 'ui:1');
  assert.deepEqual(urls, ['http://127.0.0.1:11435/v1/audio/transcriptions']);
});

test('local-only mode sends nothing to an address outside this computer', async t => {
  let sent = 0;
  const transcribeFetch = async () => { sent++; return Response.json({ text: 'leaked' }); };
  for (const baseURL of ['https://api.example.com/v1', 'http://127.0.0.1.evil.com/v1', 'http://127.0.0.1@evil.com/v1', 'http://0.0.0.0:11435/v1']) {
    const c = await controllerFor(t, { qvac: { baseURL } }, { transcribeFetch });
    await assert.rejects(c.invoke('audio.transcribe', clip, 'ui:1'), { code: 'LOCAL_ONLY_BLOCKED' }, baseURL);
  }
  const labelledCloud = { proxy: { api: 'openai', local: false, baseURL: 'http://127.0.0.1:4000/v1' } };
  const c = await controllerFor(t, labelledCloud, { model: 'proxy/whisper', transcribeFetch });
  await assert.rejects(c.invoke('audio.transcribe', clip, 'ui:1'), { code: 'LOCAL_ONLY_BLOCKED' });
  assert.equal(sent, 0);
});

test('a redirect of the local server is not followed, with or without local-only', async t => {
  const elsewhere = await serve(t, json(200, { text: 'leaked' }));
  for (const status of [301, 307, 308]) {
    const qvac = await serve(t, res => { res.writeHead(status, { location: `${elsewhere.origin}/v1/audio/transcriptions` }); res.end(); });
    for (const [localOnly, code] of [[true, 'LOCAL_ONLY_BLOCKED'], [false, 'NETWORK']]) {
      const c = await controllerFor(t, { qvac: { baseURL: `${qvac.origin}/v1` } }, { localOnly });
      await assert.rejects(c.invoke('audio.transcribe', clip, 'ui:1'), { code });
    }
  }
  assert.equal(elsewhere.requests.length, 0);
});

test('a missing QVAC and a wrong model have their own errors, without the answer of the server', async t => {
  const gone = createServer().listen(0, '127.0.0.1');
  await once(gone, 'listening');
  const { port } = gone.address();
  gone.close();
  await once(gone, 'close');
  const missing = await controllerFor(t, { qvac: { baseURL: `http://127.0.0.1:${port}/v1` } });
  await assert.rejects(missing.invoke('audio.transcribe', clip, 'ui:1'), { code: 'QVAC_UNAVAILABLE' });
  for (const [status, code, expected] of [[404, 'model_not_found', 'TRANSCRIPTION_MODEL'], [400, 'invalid_model_type', 'TRANSCRIPTION_MODEL'], [500, 'private words', 'NETWORK']]) {
    const qvac = await serve(t, json(status, { error: { code, message: 'private words' } }));
    const c = await controllerFor(t, { qvac: { baseURL: `${qvac.origin}/v1` } });
    await assert.rejects(c.invoke('audio.transcribe', clip, 'ui:1'), error => error.code === expected && !error.message.includes('private words'));
  }
});

test('a window cancels its own transcription and not the one of another window', async t => {
  let closed = false;
  const qvac = await serve(t, res => res.on('close', () => { closed = true; }));
  const c = await controllerFor(t, { qvac: { baseURL: `${qvac.origin}/v1` } });
  const refused = assert.rejects(c.invoke('audio.transcribe', { ...clip, requestId: 'one' }, 'ui:1'), { code: 'CANCELLED' });
  await until(() => qvac.requests.length);
  assert.deepEqual(await c.invoke('audio.cancel', { requestId: 'one' }, 'ui:2'), { cancelled: false });
  await assert.rejects(c.invoke('audio.cancel', { requestId: 'one' }, 'worker'), { code: 'FORBIDDEN_ORIGIN' });
  assert.deepEqual(await c.invoke('audio.cancel', { requestId: 'one' }, 'ui:1'), { cancelled: true });
  await refused;
  await until(() => closed);
  assert.deepEqual(await c.invoke('audio.cancel', { requestId: 'one' }, 'ui:1'), { cancelled: false });
});

test('a clip over 10 MiB is refused before it is sent, and a silent server ends in a timeout', async t => {
  const qvac = await serve(t, () => {});
  const target = { providerName: 'qvac', provider: { baseURL: `${qvac.origin}/v1` }, model: 'w', locality: 'local' };
  const send = options => transcribeClip({ target, mime: 'audio/wav', localOnly: true, ...options });
  await assert.rejects(send({ audio: Buffer.alloc(MAX_AUDIO_BYTES + 1) }), { code: 'AUDIO_TOO_LARGE' });
  await assert.rejects(send({ audio: Buffer.alloc(0) }), { code: 'INVALID_PARAMS' });
  assert.equal(qvac.requests.length, 0);
  // AbortSignal.timeout does not keep Node awake; the open server does.
  await assert.rejects(send({ audio: Buffer.from(wav), timeoutMs: 50 }), { code: 'TRANSCRIPTION_TIMEOUT' });
});

test('the voice settings accept only a switch and a pause from 150 to 650 ms', async t => {
  const c = await controllerFor(t, {});
  const { smartTurn, dictationPauseMs } = await c.invoke('settings.get');
  assert.deepEqual({ smartTurn, dictationPauseMs }, { smartTurn: true, dictationPauseMs: null });
  const set = (key, value, origin = 'ui:1') => c.invoke('settings.set', { key, value }, origin);
  for (const value of [150, 650, null]) assert.equal((await set('dictationPauseMs', value)).dictationPauseMs, value);
  for (const value of [149, 651, 300.5, '300', undefined]) await assert.rejects(set('dictationPauseMs', value), { code: 'INVALID_PARAMS' });
  assert.equal((await set('smartTurn', false)).smartTurn, false);
  await assert.rejects(set('smartTurn', 'yes'), { code: 'INVALID_PARAMS' });
  await assert.rejects(set('smartTurn', true, 'device'), { code: 'FORBIDDEN_ORIGIN' });
});

function dictate({ transcribe = async () => ({ text: 'ciao' }), open } = {}) {
  const calls = [], states = [], texts = [], input = { closed: 0 };
  let empty = 0;
  const dictation = createDictation({
    api: (method, params) => { calls.push([method, params]); return method === 'audio.transcribe' ? transcribe(params) : Promise.resolve({}); },
    onState: () => states.push(dictation.state()), onText: text => texts.push(text), onEmpty: () => { empty++; },
    microphone: open || (async handlers => { Object.assign(input, handlers); return { close: () => { input.closed++; } }; }),
  });
  const done = dictation.start({ smartTurn: true, userPauseMs: null });
  const hear = (...parts) => { for (const frame of parts.flat()) input.onFrame(frame); };
  return { dictation, done, hear, input, calls, states, texts, empties: () => empty };
}
const listening = d => until(() => d.dictation.state() === 'listening');

test('a pause ends the turn, closes the microphone and gives back only the text', async () => {
  const d = dictate({ transcribe: async () => { assert.ok(d.input.closed > 0, 'the microphone closes before the clip is sent'); return { text: 'ciao' }; } });
  await listening(d);
  d.hear(frames(400, QUIET), speech(960), frames(2000, QUIET));
  await d.done;
  assert.deepEqual(d.states, ['opening', 'listening', 'transcribing', 'idle']);
  assert.deepEqual(d.texts, ['ciao']);
  assert.deepEqual(d.calls.map(([method]) => method), ['audio.transcribe']);
  const [, sent] = d.calls[0];
  assert.equal(sent.mime, 'audio/wav');
  const heardMs = (Buffer.from(sent.audio, 'base64').length - 44) / 2 / SAMPLE_RATE * 1000;
  assert.ok(heardMs >= 2010 && heardMs <= 2040, `${heardMs} ms`);
});

test('stop by hand sends what was heard, even below the voice level', async () => {
  const d = dictate();
  await listening(d);
  d.hear(frames(200, QUIET));
  d.dictation.stop();
  await d.done;
  assert.deepEqual(d.texts, ['ciao']);
  const silent = dictate();
  await listening(silent);
  silent.dictation.stop();
  await silent.done;
  assert.deepEqual([silent.calls, silent.empties(), silent.input.closed > 0], [[], 1, true]);
});

test('cancel releases the microphone in every state and never inserts a late answer', async () => {
  let grant;
  const opening = dictate({ open: () => new Promise(resolve => { grant = resolve; }) });
  opening.dictation.cancel();
  let closed = 0;
  grant({ close: () => { closed++; } });
  await opening.done;
  assert.ok(closed > 0, 'a permission granted after the cancel');

  const recording = dictate();
  await listening(recording);
  recording.hear(speech(960));
  recording.dictation.cancel();
  assert.ok(recording.input.closed > 0);
  await recording.done;
  assert.deepEqual(recording.calls, []);

  let answer;
  const sending = dictate({ transcribe: () => new Promise(resolve => { answer = resolve; }) });
  await listening(sending);
  sending.hear(speech(960));
  sending.dictation.stop();
  await until(() => sending.dictation.state() === 'transcribing');
  sending.dictation.stop();
  assert.equal(sending.dictation.state(), 'idle');
  answer({ text: 'late' });
  await sending.done;
  assert.deepEqual(sending.texts, []);
  assert.deepEqual(sending.calls[1], ['audio.cancel', { requestId: sending.calls[0][1].requestId }]);
});

test('errors reach the user, release the microphone and leave dictation ready', async () => {
  const failed = dictate({ transcribe: async () => { throw Object.assign(new Error('x'), { code: 'QVAC_UNAVAILABLE' }); } });
  await listening(failed);
  failed.hear(speech(960));
  failed.input.onLost();
  await assert.rejects(failed.done, { code: 'QVAC_UNAVAILABLE' });
  assert.deepEqual([failed.dictation.state(), failed.input.closed > 0], ['idle', true]);
  const denied = dictate({ open: async () => { throw Object.assign(new Error('x'), { code: 'MIC_UNAVAILABLE' }); } });
  await assert.rejects(denied.done, { code: 'MIC_UNAVAILABLE' });
  assert.equal(denied.dictation.state(), 'idle');
});

test('the browser microphone is released when its audio context cannot start', async t => {
  const track = { stopped: 0, stop() { this.stopped++; } };
  let closed = 0;
  const mediaDevices = { getUserMedia: async () => ({ getTracks: () => [track] }) };
  t.mock.getter(globalThis, 'navigator', () => ({ mediaDevices }));
  globalThis.AudioContext = class { audioWorklet = { addModule: async () => { throw new Error('blocked'); } }; close() { closed++; } };
  t.after(() => { delete globalThis.AudioContext; });
  await assert.rejects(openMicrophone({ onFrame() {}, onLost() {} }), /blocked/);
  assert.deepEqual([track.stopped, closed], [1, 1]);
  mediaDevices.getUserMedia = async () => { throw new Error('denied'); };
  await assert.rejects(openMicrophone({ onFrame() {}, onLost() {} }), { code: 'MIC_UNAVAILABLE' });
});

test('dictated words land at the cursor without touching other words', () => {
  assert.deepEqual(insertAtCursor('', 0, 'ciao'), { value: 'ciao', cursor: 4 });
  assert.deepEqual(insertAtCursor('uno tre', 3, 'due'), { value: 'uno due tre', cursor: 7 });
  assert.deepEqual(insertAtCursor('uno tre', 4, 'due'), { value: 'uno due tre', cursor: 7 });
  assert.deepEqual(insertAtCursor('fine.', 4, 'qui'), { value: 'fine qui.', cursor: 8 });
});
