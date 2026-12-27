// The examples of the phone wallet (docs/mobile-protocol.md, "Phone wallet") must match their schemas and the document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';

const read = name => readFileSync(new URL(`./fixtures/mobile/${name}`, import.meta.url), 'utf8');
const load = name => JSON.parse(read(name));
const document = readFileSync(new URL('../docs/mobile-protocol.md', import.meta.url), 'utf8');
const ajv = new Ajv({ allErrors: true, strict: true });
const PARTS = ['wallet-read', 'wallet-propose'];
ajv.addSchema(load('schema.json'), 'mobile');
for (const part of PARTS) ajv.addSchema(load(`${part}/schema.json`), part);
const problems = (part, name, value) => {
  const key = name.includes('#') ? name.replace('#', '#/definitions/') : `${part}#/definitions/${name}`, validate = ajv.getSchema(key);
  assert.ok(validate, `no definition ${key}`);
  return validate(value) ? null : ajv.errorsText(validate.errors);
};

for (const part of PARTS) {
  const exchanges = load(`${part}/exchanges.json`), errors = load(`${part}/errors.json`), mainErrors = load('errors.json');

  test(`${part}: requests, answers and headers follow the contract`, () => {
    for (const { name, request, response } of exchanges) {
      if (request.schema) assert.equal(!!problems(part, request.schema, request.body), !!request.invalid, `${name}: request`);
      assert.equal(problems(part, response.schema, response.body), null, `${name}: response`);
      assert.equal(response.headers['Cache-Control'], 'no-store', name);
      const { code, retryAfterMs } = response.body.error || {};
      assert.equal(response.headers['Retry-After'], retryAfterMs ? String(Math.ceil(retryAfterMs / 1000)) : undefined, name);
      if (code) assert.equal(response.status, [...mainErrors, ...errors].find(error => error.code === code).status, name);
    }
  });

  test(`${part}: every error has an example and a row in the document`, () => {
    for (const { code, status, action } of errors) {
      assert.ok(document.includes(`| \`${code}\` | ${status} | \`${action}\` |`), code);
      assert.ok(exchanges.some(({ response }) => response.body.error?.code === code), code);
    }
    const allowed = load(`${part}/schema.json`).definitions.ErrorResponse.oneOf.map(({ properties }) => properties.error.properties.code.const);
    assert.deepEqual(allowed.sort(), errors.map(({ code }) => code).sort());
  });

  test(`${part}: refused values are refused by the schema or marked with the rule they break`, () => {
    for (const { name, schema, refusedBy, rule, value } of load(`${part}/invalid.json`)) {
      assert.equal(!!problems(part, schema, value), refusedBy === 'schema', name);
      assert.equal(refusedBy === 'rule', !!rule, name);
    }
  });

  test(`${part}: events follow the contract`, () => {
    for (const { name, schema, event } of load(`${part}/events.json`)) assert.equal(problems(part, schema, event), null, name);
  });
}

test('the copies in the examples have the hash and the id they declare', () => {
  for (const { name, request, response } of load('wallet-read/exchanges.json').filter(({ request }) => request.schema === 'WalletBackupRequest')) {
    const digest = createHash('sha256').update(Buffer.from(request.body.data, 'base64url')).digest();
    assert.equal(digest.toString('base64url') === request.body.sha256, request.breaksRule !== 'copy hash', name);
    if (response.body.copyId) assert.equal(response.body.copyId, `c_${digest.toString('hex').slice(0, 32)}`, name);
  }
});

test('the table of outcomes covers every pair of states once', () => {
  const pairs = load('wallet-propose/transitions.json').map(({ from, to }) => `${from} ${to}`);
  const states = ['signing', 'sent', 'rejected', 'expired', 'failed', 'uncertain'];
  assert.deepEqual([...pairs].sort(), ['open', ...states].flatMap(from => states.map(to => `${from} ${to}`)).sort());
});
