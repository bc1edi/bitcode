// End-of-turn detection and WAV encoding for dictation. Pure code on PCM held in memory:
// the renderer bundle runs it and the controller reads the limits from it.

export const SAMPLE_RATE = 16_000;
export const PAUSE_LIMIT_MS = { min: 150, plain: 500, smart: 650 };
const MIN_SPEECH_MS = 280;
const MAX_WAIT_MS = 30_000;
const MAX_RECORDING_MS = 120_000;

const VOICE_ENERGY = 0.015;
const NOISE_WINDOW_MS = 3000;
const VOICE_TO_NOISE = 2.5;
// Above this level the floor is more likely a voice than a room, for example when the user already speaks at the first frame.
const MAX_NOISE_FLOOR = 0.06;

export const isPauseLimit = value => value === null || (Number.isInteger(value) && value >= PAUSE_LIMIT_MS.min && value <= PAUSE_LIMIT_MS.smart);

export function pauseLimit({ smartTurn = true, userPauseMs = null } = {}) {
  const limit = smartTurn ? PAUSE_LIMIT_MS.smart : PAUSE_LIMIT_MS.plain;
  return userPauseMs === null ? limit : Math.min(limit, Math.max(PAUSE_LIMIT_MS.min, userPauseMs));
}

export function frameEnergy(samples) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/** The quietest recent frame is the noise of the room: words leave gaps, a fan does not. */
function createNoiseFloor() {
  let recent = [];
  return (energy, now) => {
    // Some devices send digital zeros while they start, which say nothing about the room.
    if (energy > 0) recent.push({ energy, at: now });
    recent = recent.filter(({ at }) => now - at < NOISE_WINDOW_MS);
    return recent.length ? Math.min(MAX_NOISE_FLOOR, ...recent.map(frame => frame.energy)) : 0;
  };
}

/**
 * push(samples) answers 'listening' while the turn is open, 'commit' when it is over,
 * and 'empty' when the recording ends without speech.
 */
export function createTurnDetector(options) {
  const maxPauseMs = pauseLimit(options), noiseFloor = createNoiseFloor();
  let now = 0, lastVoiceAt = null, speechMs = 0;

  const isLongEnough = () => speechMs >= MIN_SPEECH_MS;

  function push(samples) {
    const energy = frameEnergy(samples), durationMs = samples.length / SAMPLE_RATE * 1000;
    now += durationMs;
    if (energy >= Math.max(VOICE_ENERGY, noiseFloor(energy, now) * VOICE_TO_NOISE)) {
      lastVoiceAt = now;
      speechMs += durationMs;
    }
    if (now >= MAX_RECORDING_MS) return isLongEnough() ? 'commit' : 'empty';
    if (lastVoiceAt !== null && now - lastVoiceAt >= maxPauseMs) {
      if (isLongEnough()) return 'commit';
      lastVoiceAt = null;
      speechMs = 0;
    }
    return lastVoiceAt === null && now >= MAX_WAIT_MS ? 'empty' : 'listening';
  }

  return { push };
}

/** One mono 16-bit PCM WAV file from Float32 frames. */
export function encodeWav(frames) {
  const samples = frames.reduce((count, frame) => count + frame.length, 0), dataBytes = samples * 2;
  const bytes = new Uint8Array(44 + dataBytes), view = new DataView(bytes.buffer);
  const ascii = (offset, text) => { for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true); view.setUint32(28, SAMPLE_RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (const frame of frames) for (const sample of frame) {
    view.setInt16(offset, Math.round(Math.max(-1, Math.min(1, sample)) * 0x7fff), true);
    offset += 2;
  }
  return bytes;
}
