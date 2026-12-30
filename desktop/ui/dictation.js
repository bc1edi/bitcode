// One dictation at a time: the microphone in memory, the end of the turn, then the text of the chosen model.
import { SAMPLE_RATE, createTurnDetector, encodeWav } from '../core/voice-turn.mjs';

const CHUNK_BYTES = 0x8000;

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_BYTES) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_BYTES));
  return btoa(binary);
}

/** Opens the microphone and calls onFrame with mono 16 kHz samples. close() releases the tracks and the audio context. */
export async function openMicrophone({ onFrame, onLost }) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    .catch(error => { throw Object.assign(new Error(error.message), { code: 'MIC_UNAVAILABLE' }); });
  const tracks = stream.getTracks();
  let context = null;
  const close = () => {
    for (const track of tracks) track.stop();
    context?.close();
    context = null;
  };
  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE });
    await context.audioWorklet.addModule('dictation-worklet.js');
    const recorder = new AudioWorkletNode(context, 'dictation-recorder', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    recorder.port.onmessage = ({ data }) => onFrame(data);
    for (const track of tracks) track.onended = onLost;
    context.createMediaStreamSource(stream).connect(recorder);
    await context.resume();
    return { close };
  } catch (error) { close(); throw error; }
}

/** Puts text at the cursor, with a space only where two words would touch. */
export function insertAtCursor(value, cursor, text) {
  const before = value.slice(0, cursor), after = value.slice(cursor);
  const start = `${before}${before && !/\s$/.test(before) ? ' ' : ''}${text}`;
  return { value: `${start}${/^[\p{L}\p{N}]/u.test(after) ? ' ' : ''}${after}`, cursor: start.length };
}

/**
 * state(): idle, opening, listening or transcribing. The microphone closes as soon as the turn ends,
 * before the clip is sent, and on every cancel or error.
 */
export function createDictation({ api, onState, onText, onEmpty, microphone = openMicrophone }) {
  let current = null;

  const move = (turn, state) => { turn.state = state; onState(); };

  function createTurn({ smartTurn, userPauseMs }) {
    const detector = createTurnDetector({ smartTurn, userPauseMs });
    const turn = { id: crypto.randomUUID(), state: 'opening', frames: [], input: null, isEnded: false };
    turn.ended = new Promise(resolve => { turn.end = outcome => { turn.isEnded = true; resolve(outcome); }; });
    turn.hear = frame => {
      if (turn.isEnded) return;
      turn.frames.push(frame);
      const heard = detector.push(frame);
      if (heard !== 'listening') turn.end(heard);
    };
    return turn;
  }

  async function record(turn) {
    turn.input = await microphone({ onFrame: turn.hear, onLost: () => turn.end('commit') });
    if (turn !== current) return;
    move(turn, 'listening');
    const outcome = await turn.ended;
    turn.input.close();
    if (turn !== current) return;
    if (outcome === 'empty' || !turn.frames.length) return onEmpty();
    move(turn, 'transcribing');
    const audio = toBase64(encodeWav(turn.frames));
    turn.frames = [];
    const { text } = await api('audio.transcribe', { requestId: turn.id, audio, mime: 'audio/wav', lang: document.documentElement.lang });
    if (turn !== current) return;
    if (text) onText(text); else onEmpty();
  }

  async function start(options) {
    if (current) return;
    const turn = current = createTurn(options);
    onState();
    try { await record(turn); }
    catch (error) { if (turn === current) throw error; }
    finally {
      turn.input?.close();
      if (turn === current) { current = null; onState(); }
    }
  }

  function cancel() {
    if (!current) return;
    const turn = current;
    current = null;
    turn.input?.close();
    turn.end('empty');
    if (turn.state === 'transcribing') api('audio.cancel', { requestId: turn.id }).catch(() => {});
    onState();
  }

  /** Stop by hand: what was recorded is transcribed, even when no voice was detected. */
  function stop() {
    if (current?.state === 'listening') current.end('commit'); else cancel();
  }

  return { state: () => current?.state || 'idle', start, stop, cancel };
}
