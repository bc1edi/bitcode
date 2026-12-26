// The phone protocol examples are shared by Desktop, the fake server and the app: they must match the schema and the document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';

const read = name => readFileSync(new URL(`./fixtures/mobile/${name}`, import.meta.url), 'utf8');
const load = name => JSON.parse(read(name));
const document = readFileSync(new URL('../docs/mobile-protocol.md', import.meta.url), 'utf8');
const schema = load('schema.json'), exchanges = load('exchanges.json'), streams = load('streams.json'), errors = load('errors.json'), signing = load('signing.json'), qr = load('qr.json');
const ajv = new Ajv({ allErrors: true, strict: true });
ajv.addSchema(schema, 'mobile');
const problems = (name, value) => {
  const validate = ajv.getSchema(`mobile#/definitions/${name}`);
  assert.ok(validate, `schema has no definition ${name}`);
  return validate(value) ? null : ajv.errorsText(validate.errors);
};
const sha256 = value => createHash('sha256').update(value).digest();
const FORBIDDEN_FIELDS = new Set(['digest', 'subject', 'root', 'path', 'worktree', 'shell', 'argv', 'args', 'unifiedDiff', 'diff', 'summary', 'readback', 'amount', 'prompt', 'error', 'baseURL', 'apiKey', 'hasKey']);

test('every request and response example matches its schema', () => {
  for (const { name, request, response } of exchanges) {
    if (request.invalid) assert.ok(problems(request.schema, request.body), `${name}: request should be refused`);
    else if (request.schema) assert.equal(problems(request.schema, request.body), null, `${name}: request`);
    assert.equal(problems(response.schema, response.body), null, `${name}: response`);
  }
});

test('error examples use the listed code and status, and the document names every code', () => {
  const statusOf = new Map(errors.map(e => [e.code, e.status]));
  assert.equal(statusOf.size, errors.length);
  for (const { name, response } of exchanges.filter(e => e.response.schema === 'ErrorResponse')) {
    assert.equal(response.status, statusOf.get(response.body.error.code), name);
  }
  for (const { code, status, action } of errors) {
    assert.ok(document.includes(`| \`${code}\` | ${status} | \`${action}\` |`), `${code} differs from the document`);
    assert.match(document, new RegExp(`^\\| \`${action}\` \\| \\S`, 'm'), `${action} is not explained`);
    assert.ok(exchanges.some(e => e.response.body.error?.code === code), `${code} has no example`);
  }
  const allowed = schema.definitions.ErrorResponse.oneOf.flatMap(o => { const { code } = o.properties.error.properties; return code.enum || [code.const]; });
  assert.deepEqual(allowed.sort(), errors.map(e => e.code).sort());
});

test('every response example has the required headers', () => {
  for (const { name, response } of exchanges) {
    assert.equal(response.headers['Cache-Control'], 'no-store', name);
    assert.equal(response.headers['Bitcode-Protocols'], '1', name);
    const wait = response.body.error?.retryAfterMs;
    assert.equal(response.headers['Retry-After'], wait ? String(Math.ceil(wait / 1000)) : undefined, name);
  }
});

test('a snapshot equals the stream applied up to its cursor', () => {
  const { chat: chatId, events } = streams[0];
  const sent = exchanges.find(e => e.name === 'send message').request.body.text;
  const sequence = id => Number(id.split('.')[1]);
  const start = sequence(events.find(e => e.event === 'resync').id);
  let compared = 0;
  for (const { name, response } of exchanges.filter(e => e.response.schema === 'ChatResponse')) {
    const { cursor, chat, messages, hasOlder, partial } = response.body;
    let state = null, text = '';
    for (const { event, id, data } of events.filter(e => e.id && sequence(e.id) <= sequence(cursor))) {
      if (event === 'chat.updated' && data.chat.chatId === chatId) state = data.chat;
      if (event === 'message.delta') text += data.text;
      if (event === 'messages.changed') text = '';
      assert.equal(id.split('.')[0], cursor.split('.')[0], name);
    }
    if (state) { assert.deepEqual(chat, state, name); compared++; }
    assert.equal(partial?.text ?? '', text, name);
    if (sequence(cursor) > start) assert.deepEqual([messages.at(-1).role, messages.at(-1).text], ['user', sent], name);
    assert.ok(!hasOlder || messages.length === 200, name);
  }
  assert.ok(compared >= 2);
});

test('pairing examples repeat a waiting request and refuse a second phone', () => {
  const pairs = exchanges.filter(e => e.request.path === '/api/v1/pair');
  const first = pairs.find(e => e.name === 'pair');
  for (const { name, request, response } of pairs) {
    const same = request.body.publicKey === first.request.body.publicKey;
    if (response.status === 202) assert.deepEqual([request.body, response.body.pairingId], [first.request.body, first.response.body.pairingId], name);
    if (response.status === 409) assert.equal(same, false, name);
    const { code, publicKey, signature } = request.body;
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
    const text = ['bitcode-mobile-pair', '1', signing.certificateFingerprint, code, publicKey, ''].join('\n');
    assert.equal(verify('sha256', Buffer.from(text), key, Buffer.from(signature, 'base64url')), true, name);
  }
});

test('stream examples match the event schema and never go backwards', () => {
  const covered = new Set();
  for (const { name, events } of streams) {
    let last = -1;
    for (const event of events) {
      assert.equal(problems('Event', event), null, `${name}: ${event.event}`);
      covered.add(event.event);
      if (!event.id) continue;
      const sequence = Number(event.id.split('.')[1]);
      assert.ok(sequence > last, name); last = sequence;
    }
  }
  assert.deepEqual([...covered].sort(), schema.definitions.Event.oneOf.map(o => o.properties.event.const).sort());
});

test('the raw SSE example encodes the first stream', () => {
  const parsed = read('stream.sse').split('\n\n').filter(Boolean).map(block => {
    const fields = Object.fromEntries(block.split('\n').map(line => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]));
    return { ...(fields.id ? { id: fields.id } : {}), event: fields.event, data: JSON.parse(fields.data) };
  });
  assert.deepEqual(parsed, streams[0].events);
});

test('values outside the contract are refused', () => {
  for (const { name, schema: definition, value } of load('invalid.json')) assert.ok(problems(definition, value), name);
});

test('no response or event example has a field that must stay on the computer', () => {
  const visit = (value, where) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) { assert.ok(!FORBIDDEN_FIELDS.has(key), `${where}: ${key}`); visit(child, where); }
  };
  for (const { name, response } of exchanges.filter(e => e.response.schema !== 'ErrorResponse')) visit(response.body, name);
  for (const { name, events } of streams) for (const event of events) visit(event.data, name);
});

test('codes, tokens and signatures never appear in a request path', () => {
  const secrets = [signing.pair.fields.code, signing.session.fields.challenge, signing.pair.signature, signing.session.signature,
    ...exchanges.flatMap(e => [e.response.body.token, e.response.body.pairingId]).filter(Boolean)];
  for (const { name, request } of exchanges) for (const secret of secrets) assert.ok(!request.path.includes(secret), name);
});

test('the QR text is the compact JSON of its fields and points at the test certificate', () => {
  assert.equal(qr.text, JSON.stringify(qr.parsed));
  assert.equal(problems('Qr', qr.parsed), null);
  assert.equal(qr.parsed.f, signing.certificateFingerprint);
  assert.equal(qr.parsed.c, signing.pair.fields.code);
});

test('Node verifies the signing vector and refuses altered data', () => {
  const spki = Buffer.from(signing.publicKey, 'base64url');
  const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
  const statement = (label, fields) => [label, '1', ...fields].map(line => `${line}\n`).join('');
  const { pair, session } = signing;
  assert.equal(spki.length, 91);
  assert.equal(key.asymmetricKeyDetails.namedCurve, 'prime256v1');
  assert.equal(sha256(new X509Certificate(signing.certificatePem).raw).toString('base64url'), signing.certificateFingerprint);
  assert.equal(`d_${sha256(spki).toString('hex').slice(0, 32)}`, signing.deviceId);
  assert.equal(statement('bitcode-mobile-pair', [pair.fields.fingerprint, pair.fields.code, pair.fields.publicKey]), pair.statement);
  assert.equal(statement('bitcode-mobile-session', [session.fields.deviceId, session.fields.fingerprint, session.fields.challenge, session.fields.expiresAt]), session.statement);
  const accepts = (text, signature) => verify('sha256', Buffer.from(text, 'utf8'), key, Buffer.from(signature, 'base64url'));
  for (const part of [pair, session]) {
    assert.equal(Buffer.byteLength(part.statement), part.statementBytes);
    assert.equal(sha256(part.statement).toString('hex'), part.statementSha256);
    assert.equal(accepts(part.statement, part.signature), true);
    assert.equal(accepts(part.statement.slice(0, -1), part.signature), false);
  }
  assert.equal(String(sha256(pair.statement).readUInt32BE(0) % 1_000_000).padStart(6, '0'), pair.verificationNumber);
  assert.equal(accepts(pair.statement, session.signature), false);
  assert.equal(accepts(session.statement, session.rawSignature), false);
  const other = statement('bitcode-mobile-session', [session.fields.deviceId, session.fields.fingerprint, session.fields.challenge, session.fields.expiresAt + 1]);
  assert.equal(accepts(other, session.signature), false);
});

test('the pairing and session examples carry the vector signatures', () => {
  const byName = name => exchanges.find(e => e.name === name);
  assert.deepEqual(
    [byName('pair').request.body.signature, byName('session').request.body.signature, byName('challenge').response.body.expiresAt],
    [signing.pair.signature, signing.session.signature, signing.session.fields.expiresAt],
  );
});
