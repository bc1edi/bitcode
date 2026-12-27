// A Desktop for the phone wallet tests: the real controller, device list, event hub and HTTP layer, wired as in main.mjs.
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import Ajv from 'ajv';
import { createDeviceApi } from '../core/lan-api.mjs';
import { createDevices } from '../core/lan-devices.mjs';
import { createEventHub } from '../core/lan-events.mjs';
import { createDeviceHttp } from '../core/lan-http.mjs';
import { WALLET_FEATURES } from '../core/phone-wallet.mjs';
import { setup } from './helpers.mjs';

export const load = name => JSON.parse(readFileSync(new URL(`../../tests/fixtures/mobile/${name}`, import.meta.url), 'utf8'));
export const walletSchemas = new Ajv({ strict: true, allowUnionTypes: true })
  .addSchema(load('schema.json'), 'mobile').addSchema(load('wallet-read/schema.json'), 'wallet-read').addSchema(load('wallet-propose/schema.json'), 'wallet-propose');
export const FINGERPRINT = load('signing.json').certificateFingerprint;
const APP = { 'Bitcode-App': 'android/1.4.0' };

export function request(port, { method = 'GET', path: url, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, res => {
      let text = '';
      res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; }); res.on('error', reject);
      res.on('end', () => { const parsed = JSON.parse(text); resolve({ status: res.statusCode, headers: res.headers, body: parsed, code: parsed.error?.code }); });
    });
    req.on('error', reject); req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

export async function openDesktop(t, { at = 1_798_390_800_000, features = WALLET_FEATURES, withoutWallet = false, ...options } = {}) {
  const clock = { at }, now = () => clock.at;
  const desktop = setup({ now, ...options }), dir = path.join(desktop.home, 'desktop');
  const devices = createDevices({ file: path.join(dir, 'lan-devices.json'), fingerprint: FINGERPRINT, now });
  devices.onRevoke(deviceId => desktop.c.phoneWallet.forget(deviceId));
  const hub = createEventHub({ controller: desktop.c, features, now });
  const api = createDeviceApi({ controller: withoutWallet ? { ...desktop.c, phoneWallet: undefined } : desktop.c, hub });
  const phones = createDeviceHttp({ devices, api, isPrivate: () => true, now });
  const server = http.createServer(phones.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(async () => { await phones.close(); hub.dispose(); server.closeAllConnections(); server.close(); desktop.c.shutdown(); });

  function linkPhone(name = 'Phone') {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    const signed = lines => sign('sha256', Buffer.from(lines.map(line => `${line}\n`).join('')), privateKey).toString('base64url');
    const code = JSON.parse(devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 }).text).c;
    const { pairingId } = devices.pair({ code, publicKey: key, deviceName: name, signature: signed(['bitcode-mobile-pair', '1', FINGERPRINT, code, key]) }, { address: '192.168.1.30' });
    const { deviceId } = devices.resolvePairing(pairingId, true);
    const phone = { deviceId, name, frames: '' };
    phone.login = () => {
      const { challenge, expiresAt } = devices.challenge({ deviceId });
      phone.token = devices.session({ deviceId, challenge, signature: signed(['bitcode-mobile-session', '1', deviceId, FINGERPRINT, challenge, expiresAt]) }).token;
    };
    phone.login();
    phone.call = (method, route, body) => request(port, { method, path: `/api/v1${route}`, body, headers: { ...APP, Authorization: `Bearer ${phone.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    // Sends an example of the contract with the session of this phone.
    phone.example = ({ request: { method, path: url, headers, body } }) => request(port, { method, path: url, body, headers: { ...headers, Authorization: `Bearer ${phone.token}` } });
    phone.listen = lastEventId => {
      phone.frames = '';
      return hub.open({ deviceId, lastEventId, expiresAt: clock.at + 3600_000, write: text => { phone.frames += text; }, end: () => {}, bufferedBytes: () => 0 });
    };
    phone.events = () => phone.frames.split('\n\n').filter(Boolean).map(block => {
      const fields = Object.fromEntries(block.split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
      return { ...(fields.id ? { id: fields.id } : {}), event: fields.event, data: JSON.parse(fields.data) };
    });
    return phone;
  }
  return { ...desktop, clock, dir: path.join(dir, 'phone-wallet'), devices, hub, port, linkPhone, ui: (method, params = {}) => desktop.c.invoke(method, params, 'ui:1') };
}
