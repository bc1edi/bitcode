// A fake bitcode Desktop for developing the phone app: the real LAN server modules of desktop/core,
// a controller with invented chats and scenarios for the things that go wrong. See scripts/mobile/README.md.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createDeviceApi } from '../../desktop/core/lan-api.mjs';
import { createDevices, isPrivateIPv4 } from '../../desktop/core/lan-devices.mjs';
import { createEventHub } from '../../desktop/core/lan-events.mjs';
import { createRequestLog } from '../../desktop/core/lan-requests.mjs';
import { ensureCertificate, startLanServer } from '../../desktop/core/lan.mjs';
import { createFakeController } from './fake-controller.mjs';
import { qrPng, qrTerminal } from './qr-image.mjs';

export const EMULATOR_HOST = '10.0.2.2';
const LOOPBACK = '127.0.0.1';
const TOO_NEW_APP_VERSION = '999.0.0';

const base64url = fingerprint => Buffer.from(fingerprint.replaceAll(':', ''), 'hex').toString('base64url');

/**
 * Starts the server and returns the controls of the scenarios. `confirm` is 'auto' to link every phone,
 * or 'manual' to wait for resolve(). With port 0 the system picks one, which restarts keep.
 */
export async function startFakeDesktop({
  host = LOOPBACK, port = 0, qrHost = host, isPrivate = isPrivateIPv4, home, confirm = 'auto',
  autoAnswer = true, chunkMs = 250, stopMs, delayMs = 0, onPending = () => {},
}) {
  const controller = createFakeController({ autoAnswer, chunkMs, stopMs });
  const certificate = ensureCertificate(path.join(home, 'desktop'));
  let otherCertificate = null;
  const fingerprint = base64url(certificate.fingerprint);
  const state = { port, delayMs, tls: certificate, minAppVersion: undefined, loseAnswer: false };
  const streams = new Set();
  let devices, requests, hub, lan = null, queue = Promise.resolve(), offlineTimer = null;

  function loadDevices() {
    devices = createDevices({
      file: path.join(home, 'desktop', 'lan-devices.json'), fingerprint,
      onChange: () => setImmediate(() => {
        const pending = devices.pending();
        if (!pending) return;
        if (confirm === 'auto') devices.resolvePairing(pending.pairingId, true);
        else onPending(pending);
      }),
    });
    requests = createRequestLog({ file: path.join(home, 'desktop', 'lan-requests.jsonl') });
    devices.onRevoke(deviceId => { hub?.closeDevice(deviceId, 'revoked'); requests.forget(deviceId); });
  }

  function instrument(server) {
    const [serve] = server.listeners('request');
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      if (req.url.startsWith('/api/v1/events')) {
        streams.add(req.socket);
        req.socket.once('close', () => streams.delete(req.socket));
      }
      if (state.loseAnswer && req.method === 'POST' && req.url.endsWith('/messages')) {
        state.loseAnswer = false;
        res.writeHead = () => { req.socket.destroy(); return res; };
        res.end = () => res;
      }
      if (state.delayMs) setTimeout(() => serve(req, res), state.delayMs);
      else serve(req, res);
    });
  }

  async function open() {
    hub = createEventHub({ controller });
    const api = createDeviceApi({ controller, requests, hub });
    lan = await startLanServer({
      host, port: state.port, tls: state.tls, devices, deviceApi: api, isPrivate, minAppVersion: state.minAppVersion,
      invoke: controller.invoke, passwordHash: null, page: '', script: '',
    });
    state.port = lan.server.address().port;
    instrument(lan.server);
  }

  async function close() {
    if (!lan) return;
    hub.dispose();
    const closing = lan;
    lan = null;
    await closing.close();
  }

  // Restarts come from several commands: they run one after the other.
  const inOrder = task => (queue = queue.then(task, task));
  const restart = change => inOrder(async () => { await close(); change?.(); await open(); });

  loadDevices();
  await open();

  const openPairing = () => devices.openPairing({ hosts: [qrHost], port: state.port }).text;

  return {
    controller,
    get port() { return state.port; },
    get fingerprint() { return fingerprint; },
    qrText: openPairing,
    pending: () => devices.pending(),
    resolve: approve => {
      const pending = devices.pending();
      if (pending) devices.resolvePairing(pending.pairingId, approve);
      return !!pending;
    },
    phones: () => devices.list(),
    delay: ms => { state.delayMs = ms; },
    dropStreams: () => { for (const socket of streams) socket.destroy(); },
    /** Without a duration the server stays off until online(). */
    offline: ms => inOrder(async () => {
      clearTimeout(offlineTimer);
      await close();
      if (ms) offlineTimer = setTimeout(() => void inOrder(async () => { if (!lan) await open(); }), ms);
    }),
    online: () => inOrder(async () => { clearTimeout(offlineTimer); if (!lan) await open(); }),
    /** As when Desktop is closed and opened again: new event numbering, sessions and pairing requests lost. */
    restart: () => restart(loadDevices),
    revoke: deviceId => {
      for (const phone of devices.list()) if (!deviceId || phone.deviceId === deviceId) devices.revoke(phone.deviceId);
    },
    appTooOld: on => restart(() => { state.minAppVersion = on ? TOO_NEW_APP_VERSION : undefined; }),
    /** The same address answering with another certificate, as a different computer would. */
    changeCertificate: changed => restart(() => {
      if (changed) otherCertificate ??= ensureCertificate(path.join(home, 'other-certificate'));
      state.tls = changed ? otherCertificate : certificate;
    }),
    busyNext: () => controller.failNextMessage('busy'),
    unknownNext: () => controller.failNextMessage('saveFailure'),
    loseNext: () => { state.loseAnswer = true; },
    close: () => inOrder(async () => { clearTimeout(offlineTimer); await close(); controller.stop(); }),
  };
}

export function firstPrivateAddress(interfaces = networkInterfaces()) {
  return Object.values(interfaces).flat().find(entry => entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address))?.address;
}

const HELP = `Commands:
  qr                new pairing code (also printed at start)
  y | n             confirm or refuse the phone that is waiting
  chats             list the chats
  ask ID [kind]     open a request that waits on the computer
  say ID text       append text to the answer being written
  finish ID [outcome]   success, error, cancelled or interrupted
  remove ID         delete a chat
  delay MS          answer every request late
  drop              cut the event streams
  offline [SECONDS] stop the server; online starts it again
  restart           restart as Desktop would
  revoke            unlink every phone
  old on|off        require a newer app
  cert new|original answer with another certificate
  busy              the next message gets CHAT_BUSY
  unknown           the next message gets INTERNAL, then OUTCOME_UNKNOWN
  lose              run the next message but lose the answer
  quit`;

export async function runCommand(desktop, line, print) {
  const [command, first, ...rest] = line.trim().split(/\s+/);
  const { controller } = desktop;
  const commands = {
    '': () => {},
    help: () => print(HELP),
    y: () => print(desktop.resolve(true) ? 'Linked.' : 'No phone is waiting.'),
    n: () => print(desktop.resolve(false) ? 'Refused.' : 'No phone is waiting.'),
    chats: () => print(controller.chats().map(chat => `${chat.chatId}  [${chat.mode}${chat.active ? ', active' : ''}] ${chat.name}`).join('\n')),
    ask: () => controller.ask(first, rest[0]),
    say: () => print(controller.say(first, `${rest.join(' ')} `) ? 'Sent.' : 'No active run in that chat.'),
    finish: () => controller.finish(first, rest[0]),
    remove: () => controller.remove(first),
    delay: () => desktop.delay(Number(first) || 0),
    drop: () => desktop.dropStreams(),
    offline: () => desktop.offline(first ? Number(first) * 1000 : undefined),
    online: () => desktop.online(),
    restart: () => desktop.restart(),
    revoke: () => desktop.revoke(),
    old: () => desktop.appTooOld(first === 'on'),
    cert: () => desktop.changeCertificate(first === 'new'),
    busy: () => desktop.busyNext(),
    unknown: () => desktop.unknownNext(),
    lose: () => desktop.loseNext(),
  };
  if (!Object.hasOwn(commands, command ?? '')) return print(`Unknown command: ${command}. Type help.`);
  try { await commands[command](); } catch (error) { print(`Failed: ${error.code || error.message}`); }
}

export function parseOptions(argv, interfaces) {
  const { values } = parseArgs({
    args: argv,
    options: {
      host: { type: 'string' }, emulator: { type: 'boolean' }, port: { type: 'string', default: '7341' },
      home: { type: 'string' }, confirm: { type: 'string', default: 'auto' }, 'chunk-ms': { type: 'string', default: '250' },
      delay: { type: 'string', default: '0' }, 'qr-png': { type: 'string' }, 'qr-text': { type: 'string' }, help: { type: 'boolean' },
    },
  });
  if (!['auto', 'keyboard'].includes(values.confirm)) throw new Error('--confirm is auto or keyboard');
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port must be between 1024 and 65535');
  if (values.home) {
    const real = path.join(homedir(), '.bitcode'), inside = path.relative(real, path.resolve(values.home));
    if (!inside.startsWith('..')) throw new Error('--home must not be inside ~/.bitcode');
  }
  // The emulator reaches the loopback of this computer at 10.0.2.2.
  const host = values.emulator ? LOOPBACK : values.host ?? firstPrivateAddress(interfaces);
  if (!values.emulator && !(host && isPrivateIPv4(host))) throw new Error('Pass --host with a private IPv4 address, or --emulator');
  return {
    help: values.help, host, port, home: values.home, confirm: values.confirm === 'auto' ? 'auto' : 'manual',
    qrHost: values.emulator ? EMULATOR_HOST : host,
    isPrivate: values.emulator ? address => address === LOOPBACK : isPrivateIPv4,
    chunkMs: Number(values['chunk-ms']), delayMs: Number(values.delay), qrPng: values['qr-png'], qrTextFile: values['qr-text'],
  };
}

async function printQr(desktop, { qrPng: image, qrTextFile }) {
  const text = desktop.qrText();
  const terminal = await qrTerminal(text);
  if (terminal) console.log(terminal);
  else console.log('Run npm --prefix desktop ci to draw the QR code.');
  console.log(text);
  if (qrTextFile) writeFileSync(qrTextFile, text, { mode: 0o600 });
  if (image && terminal) { writeFileSync(image, await qrPng(text)); console.log(`QR image: ${path.resolve(image)}`); }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log(`node scripts/mobile/fake-desktop.mjs [--host IP | --emulator] [--port 7341] [--home DIR]
  [--confirm auto|keyboard] [--chunk-ms 250] [--delay 0] [--qr-png FILE] [--qr-text FILE]\n\n${HELP}`);
    return;
  }
  const own = options.home ? null : mkdtempSync(path.join(tmpdir(), 'bitcode-fake-desktop-'));
  const home = options.home ?? own;
  process.env.BITCODE_HOME = home;
  const desktop = await startFakeDesktop({
    ...options, home,
    onPending: phone => console.log(`\n"${phone.name}" (${phone.address}) asks to be linked. Number ${phone.number}. Confirm with y, refuse with n.`),
  });
  console.log(`Fake Desktop on ${options.host}:${desktop.port}, the phone connects to ${options.qrHost}. Data in ${home}`);
  await printQr(desktop, options);
  console.log('Type help for the scenarios.');

  const input = createInterface({ input: process.stdin });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    input.close();
    await desktop.close();
    if (own) rmSync(own, { recursive: true, force: true });
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  input.on('line', async line => {
    if (line.trim() === 'quit') return stop();
    if (line.trim() === 'qr') return printQr(desktop, options).catch(error => console.log(`Failed: ${error.message}`));
    await runCommand(desktop, line, text => console.log(text));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
