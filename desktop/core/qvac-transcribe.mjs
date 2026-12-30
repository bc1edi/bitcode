// Sends one dictated clip to an OpenAI-compatible /audio/transcriptions endpoint, QVAC on this computer first of all.
// The clip stays in memory: it is not written to disk, and errors never carry it or the server's answer.
import { lookup } from 'node:dns/promises';
import { fail } from './primitives.mjs';

export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
const MAX_TEXT_LENGTH = 20_000;
const MODEL_ERRORS = ['model_not_found', 'invalid_model_type'];
const EXTENSIONS = { 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/flac': 'flac' };

const isLoopbackAddress = address => address === '::1' || /^127(?:\.\d{1,3}){3}$/.test(address);
const blocked = message => fail('LOCAL_ONLY_BLOCKED', message);

/** Local-only mode: the address itself must be loopback, and localhost must lead only there. */
export async function assertLoopbackEndpoint(endpoint, lookupImpl = lookup) {
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw blocked('Local-only mode needs a plain loopback address');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isLoopbackAddress(host)) return;
  const addresses = host === 'localhost' ? await lookupImpl(host, { all: true }).catch(() => []) : [];
  if (!addresses.length || !addresses.every(({ address }) => isLoopbackAddress(address))) throw blocked('Local-only mode rejects an address outside this computer');
}

function unreachable({ providerName, provider }) {
  return providerName === 'qvac'
    ? fail('QVAC_UNAVAILABLE', `QVAC does not answer at ${provider.baseURL}. Start its server, then try again.`)
    : fail('NETWORK', 'The transcription server does not answer');
}

function clipForm({ audio, mime, model, language }) {
  const type = mime.split(';')[0], form = new FormData();
  form.append('file', new Blob([audio], { type }), `dictation.${EXTENSIONS[type] || 'webm'}`);
  form.append('model', model);
  if (language) form.append('language', language);
  return form;
}

async function readText(res) {
  if (!res.ok) {
    const code = (await res.json().catch(() => null))?.error?.code;
    if (MODEL_ERRORS.includes(code)) throw fail('TRANSCRIPTION_MODEL', 'The server has no transcription model with this name');
    throw fail('NETWORK', `Transcription HTTP ${res.status}`);
  }
  const body = await res.json().catch(() => { throw fail('NETWORK', 'The transcription server sent an unreadable answer'); });
  return String(body?.text || '').trim().slice(0, MAX_TEXT_LENGTH);
}

/** target comes from the controller's model routing: { providerName, provider, model, apiKey, locality }. */
export async function transcribeClip({ target, audio, mime, language, localOnly, signal, fetchImpl = fetch, lookupImpl, timeoutMs = TIMEOUT_MS }) {
  if (!audio.length) throw fail('INVALID_PARAMS', 'The recording is empty');
  if (audio.length > MAX_AUDIO_BYTES) throw fail('AUDIO_TOO_LARGE', 'The recording is larger than 10 MiB');
  const { provider, apiKey } = target, isLocal = target.locality === 'local';
  if (localOnly) {
    if (!isLocal) throw blocked('Local-only mode rejects cloud transcription');
    await assertLoopbackEndpoint(provider.baseURL, lookupImpl);
  }
  const timeout = AbortSignal.timeout(timeoutMs), stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const interruption = () => {
    if (signal?.aborted) return fail('CANCELLED', 'Transcription cancelled');
    return timeout.aborted ? fail('TRANSCRIPTION_TIMEOUT', 'The transcription server took too long') : null;
  };
  let res;
  try {
    stop.throwIfAborted();
    res = await fetchImpl(`${provider.baseURL.replace(/\/+$/, '')}/audio/transcriptions`, {
      method: 'POST', body: clipForm({ audio, mime, model: target.model, language }), signal: stop,
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      // A local server must not pass the voice on to another address.
      redirect: isLocal ? 'manual' : 'follow',
    });
  } catch { throw interruption() || unreachable(target); }
  if (isLocal && res.status >= 300 && res.status < 400) throw fail(localOnly ? 'LOCAL_ONLY_BLOCKED' : 'NETWORK', 'The local transcription server redirects to another address');
  try { return await readText(res); } catch (error) { throw interruption() || error; }
}
