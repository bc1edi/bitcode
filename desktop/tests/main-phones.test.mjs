// main.mjs needs Electron, so linkedPhones() is taken from its source and run with real modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureCertificate } from '../core/lan.mjs';
import { createDevices } from '../core/lan-devices.mjs';
import { createRequestLog } from '../core/lan-requests.mjs';
import { createPairingAlert } from '../core/shell.mjs';

const source = readFileSync(new URL('../main.mjs', import.meta.url), 'utf8');
const linkedPhonesSource = /^function linkedPhones\(\) \{$[\s\S]*?^\}$/m.exec(source)[0];

test('a certificate created again while Desktop is open reaches the next QR code', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'bitcode-main-')), lan = { server: null, api: null };
  const dependencies = { path, home, lan, ensureCertificate, createDevices, createRequestLog, createPairingAlert, send: () => {}, notify: () => {}, words: () => ({}), controller: {} };
  const linkedPhones = new Function(...Object.keys(dependencies), `let phones = null;\n${linkedPhonesSource}\nreturn linkedPhones;`)(...Object.values(dependencies));
  const scanned = () => JSON.parse(linkedPhones().devices.openPairing({ hosts: ['192.168.1.20'], port: 7341 }).text).f;
  const onDisk = () => Buffer.from(ensureCertificate(path.join(home, 'desktop')).fingerprint.replaceAll(':', ''), 'hex').toString('base64url');

  assert.equal(scanned(), onDisk());
  const { requests } = linkedPhones(), first = onDisk();
  renameSync(path.join(home, 'desktop', 'lan-cert.pem'), path.join(home, 'desktop', 'old-cert.pem'));
  assert.notEqual(onDisk(), first);

  lan.server = {};
  assert.equal(scanned(), first, 'a running server still presents the certificate it started with');
  lan.server = null;
  assert.equal(scanned(), onDisk());
  assert.equal(linkedPhones().requests, requests, 'one request journal per process');
});
