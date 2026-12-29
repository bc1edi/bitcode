// Event stream of linked phones (docs/mobile-protocol.md, "Event stream"): one
// numbered buffer shared by all phones and at most one stream per phone. Events
// are built from the controller's read method, never from controller payloads.
import { randomBytes } from 'node:crypto';
import { VERSION } from '../../src/version.mjs';
import { fail } from './primitives.mjs';
import { truncateText } from './controller/constants.mjs';

export const STREAM_LIMITS = {
  pingMs: 25_000, deltaDelayMs: 100, deltaLength: 16_384,
  keptEvents: 2000, keptBytes: 2 * 1024 * 1024, waitingBytes: 1024 * 1024,
};
const REPLAY_HEADROOM = 1024;
const EVENT_ID = /^([0-9a-f]{16})\.(0|[1-9][0-9]{0,15})$/;

const frame = (event, data, id) => `${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** `features` names the optional parts of the protocol this Desktop supports, for the app to find out. */
export function createEventHub({ controller, features = [], now = Date.now, epoch = randomBytes(8).toString('hex') }) {
  const streams = new Map(); // deviceId -> stream
  const kept = [], deltas = new Map(), publishedChats = new Map();
  let sequence = 0, droppedSequence = 0, keptBytes = 0;

  const eventId = seq => `${epoch}.${seq}`;

  const detach = stream => {
    if (stream.closed) return;
    stream.closed = true;
    clearInterval(stream.pingTimer); clearTimeout(stream.expiryTimer);
    if (streams.get(stream.deviceId) === stream) streams.delete(stream.deviceId);
  };

  const hangUp = stream => {
    detach(stream);
    try { stream.end(); } catch {}
  };

  const send = (stream, text) => {
    if (stream.closed) return;
    try {
      stream.write(text);
      if (stream.bufferedBytes() > STREAM_LIMITS.waitingBytes) hangUp(stream);
    } catch { hangUp(stream); }
  };

  // A connection starts with no digest: it gets every chat once, whatever the other phones have already received.
  const deliver = (stream, { text, chat }) => {
    if (chat?.state && stream.sentChats.get(chat.chatId) === chat.state) return;
    send(stream, text);
    if (!chat) return;
    if (chat.state) stream.sentChats.set(chat.chatId, chat.state);
    else stream.sentChats.delete(chat.chatId);
  };

  const close = (stream, reason) => {
    send(stream, frame('closing', { reason }));
    if (!stream.closed) hangUp(stream);
  };

  const isFor = ({ onlyChat, onlyDevice }, { chatId, deviceId }) => (!onlyChat || onlyChat === chatId) && (!onlyDevice || onlyDevice === deviceId);
  const publish = (event, data, { onlyChat = null, onlyDevice = null, chat = null } = {}) => {
    sequence += 1;
    const text = frame(event, data, eventId(sequence)), bytes = Buffer.byteLength(text);
    const entry = { sequence, text, bytes, onlyChat, onlyDevice, chat };
    kept.push(entry); keptBytes += bytes;
    while (kept.length > STREAM_LIMITS.keptEvents || keptBytes > STREAM_LIMITS.keptBytes) {
      const dropped = kept.shift(); keptBytes -= dropped.bytes; droppedSequence = dropped.sequence;
    }
    for (const stream of [...streams.values()]) if (isFor(entry, stream)) deliver(stream, entry);
  };

  const flushChat = chatId => {
    const pending = deltas.get(chatId);
    if (!pending) return;
    deltas.delete(chatId); clearTimeout(pending.timer);
    let rest = pending.text;
    while (rest) {
      const text = truncateText(rest, STREAM_LIMITS.deltaLength);
      publish('message.delta', { chatId, runId: pending.runId, text }, { onlyChat: chatId });
      rest = rest.slice(text.length);
    }
  };
  const flush = () => { for (const chatId of [...deltas.keys()]) flushChat(chatId); };

  const dropDelta = chatId => { clearTimeout(deltas.get(chatId)?.timer); deltas.delete(chatId); };

  // A run goes on after its chat is archived: the text must stop with the chat.
  const addDelta = ({ chatId, runId, text }) => {
    if (!controller.deviceRead({ visible: chatId })) return;
    if (deltas.get(chatId)?.runId !== runId) flushChat(chatId);
    let pending = deltas.get(chatId);
    if (!pending) {
      pending = { runId, text: '', timer: setTimeout(() => flushChat(chatId), STREAM_LIMITS.deltaDelayMs) };
      pending.timer.unref?.();
      deltas.set(chatId, pending);
    }
    pending.text += text;
    if (pending.text.length >= STREAM_LIMITS.deltaLength) flushChat(chatId);
  };

  const handlers = {
    delta: addDelta,
    messages: ({ chatId }) => {
      if (!controller.deviceRead({ chatId })) return;
      flushChat(chatId); publish('messages.changed', { chatId });
    },
    removed: ({ chatId }) => {
      dropDelta(chatId); publishedChats.delete(chatId); publish('chat.removed', { chatId }, { chat: { chatId, state: null } });
    },
    updated: ({ chatId }) => {
      const chat = controller.deviceRead({ chatId });
      if (!chat) return;
      const state = JSON.stringify(chat);
      const hasIt = publishedChats.get(chatId) === state && [...streams.values()].every(stream => stream.sentChats.get(chatId) === state);
      if (hasIt) return;
      flushChat(chatId); publishedChats.set(chatId, state); publish('chat.updated', { chat }, { chat: { chatId, state } });
    },
    proposal: ({ deviceId, proposalId, state }) => publish('wallet.proposal', { proposalId, state }, { onlyDevice: deviceId }),
  };
  const unsubscribe = controller.onChatSignal(signal => handlers[signal.type](signal));

  const cursor = () => { flush(); return eventId(sequence); };

  // Events after lastEventId that this stream wants, or null when the phone must read everything again.
  const missed = (lastEventId, stream) => {
    const [, lastEpoch, number] = EVENT_ID.exec(lastEventId || '') || [];
    const last = Number(number);
    if (lastEpoch !== epoch || last > sequence || last < droppedSequence) return null;
    const events = kept.filter(e => e.sequence > last && isFor(e, stream));
    // A replay over the write limit would close the connection every time: send resync instead.
    return events.reduce((total, e) => total + e.bytes, 0) <= STREAM_LIMITS.waitingBytes - REPLAY_HEADROOM ? events : null;
  };

  const open = ({ deviceId, chatId = null, lastEventId = null, expiresAt, write, end, bufferedBytes }) => {
    if (chatId !== null && !controller.deviceRead({ chatId })) throw fail('CHAT_NOT_FOUND', 'Unknown chat');
    flush();
    const previous = streams.get(deviceId);
    if (previous) close(previous, 'replaced');
    const stream = { deviceId, chatId, write, end, bufferedBytes, closed: false, sentChats: new Map() };
    send(stream, frame('hello', { protocol: 1, desktopVersion: VERSION, pingMs: STREAM_LIMITS.pingMs, ...(features.length ? { features } : {}) }));
    const events = missed(lastEventId, stream);
    if (events) for (const event of events) deliver(stream, event);
    else send(stream, frame('resync', {}, eventId(sequence)));
    if (!stream.closed) {
      streams.set(deviceId, stream);
      stream.pingTimer = setInterval(() => send(stream, frame('ping', {})), STREAM_LIMITS.pingMs);
      stream.expiryTimer = setTimeout(() => close(stream, 'token_expired'), Math.max(0, expiresAt - now()));
      stream.pingTimer.unref?.(); stream.expiryTimer.unref?.();
    }
    return () => detach(stream);
  };

  const closeDevice = (deviceId, reason) => {
    const stream = streams.get(deviceId);
    if (stream) close(stream, reason);
  };
  const closeAll = reason => { for (const stream of [...streams.values()]) close(stream, reason); };

  /** Stop following the controller; a restarted LAN server makes a new hub with a new epoch. */
  const dispose = () => {
    closeAll('shutdown'); unsubscribe();
    for (const pending of deltas.values()) clearTimeout(pending.timer);
    deltas.clear();
  };

  return { cursor, open, closeDevice, closeAll, dispose };
}
