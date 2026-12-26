import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateServers } from '../src/wallet/servers.ts';

const own = { kind: 'own', esploraUrl: 'https://node.example/api', rgbProxyUrl: 'rpcs://proxy.example:3000/json-rpc' };
const esplora = (esploraUrl) => validateServers({ ...own, esploraUrl });

test('addresses are normalised', () => {
  assert.deepEqual(validateServers(own).value, own);
  assert.equal(esplora('  HTTPS://Node.Example:443/api/  ').value.esploraUrl, 'https://node.example/api');
  assert.equal(esplora('https://192.168.1.4:8443').value.esploraUrl, 'https://192.168.1.4:8443');
  assert.equal(esplora('https://[::1]:3000/').value.esploraUrl, 'https://[::1]:3000');
});

test('only encrypted schemes pass', () => {
  for (const url of ['', 'node.example', 'http://node.example', 'rpcs://node.example', 'https:node.example', 'javascript:alert(1)']) {
    assert.equal(esplora(url).code, 'SERVER_NOT_HTTPS', url);
  }
  assert.equal(validateServers({ ...own, rgbProxyUrl: 'rpc://proxy.example' }).code, 'SERVER_NOT_HTTPS');
});

test('credentials and malformed addresses are refused without echoing them', () => {
  const secret = esplora('https://user:hunter2@node.example');
  assert.deepEqual(secret, { ok: false, code: 'SERVER_URL_INVALID', detail: 'credentials in address' });
  assert.equal(validateServers({ ...own, rgbProxyUrl: 'rpcs://token@proxy.example' }).code, 'SERVER_URL_INVALID');
  const bad = ['https://', 'https:///api', 'https://node.example?key=1', 'https://node.example#x', 'https://no de.example',
    'https://node.example\\@evil', 'https://node..example', 'https://-node.example', 'https://node.example:0',
    'https://node.example:65536', 'https://node.example/a/../b', 'https://300.1.1.1', 'https://127.1',
    'https://nodé.example', 'https://node.example%2f@evil', 'https://' + 'a'.repeat(600) + '.example'];
  for (const url of bad) assert.equal(esplora(url).code, 'SERVER_URL_INVALID', url);
});
