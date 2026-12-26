import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ERROR_ACTIONS } from '../src/core/errors.ts';
import { en } from '../src/i18n/en.ts';
import { it } from '../src/i18n/it.ts';
import { failureText, modeText, pendingText, statusText, translator } from '../src/i18n/text.ts';
import { countdown, shortMoment } from '../src/i18n/time.ts';

const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort();

test('Italian and English have the same keys and values to fill in', () => {
  assert.deepEqual(Object.keys(en), Object.keys(it));
  for (const key of Object.keys(it)) assert.deepEqual(placeholders(en[key]), placeholders(it[key]), key);
});

test('every text is used', () => {
  const source = new URL('../src/', import.meta.url);
  const files = readdirSync(source, { recursive: true }).filter((name) => /\.tsx?$/.test(name) && !/i18n\/(it|en)\.ts$/.test(name));
  const code = files.map((name) => readFileSync(new URL(name, source), 'utf8')).join('\n');
  const isBuilt = (key) => /^(fail|pending|queue|outcome)_/.test(key);
  assert.deepEqual(Object.keys(it).filter((key) => !isBuilt(key) && !code.includes(`'${key}'`)), ['unattended'].filter((key) => !code.includes(`'${key}'`)));
});

test('every failure has a sentence, and an unknown one shows its code', () => {
  const t = translator('it');
  const codes = [...Object.keys(ERROR_ACTIONS), 'UNREACHABLE', 'CERTIFICATE_CHANGED', 'NOT_LINKED', 'QUEUE_FULL', 'STORAGE_FAILED', 'UNLINK_FAILED', 'ERASE_INCOMPLETE', 'AUTH_REQUIRED', 'APP_LOCK_UNAVAILABLE'];
  for (const code of codes) assert.doesNotMatch(failureText(t, { code, retryAfterMs: null }), /[{}]|undefined/, code);
  assert.match(failureText(t, { code: 'RATE_LIMITED', retryAfterMs: 12_000 }), /12 secondi/);
  assert.match(failureText(t, { code: 'SOMETHING_NEW', retryAfterMs: null }), /SOMETHING_NEW/);
});

test('times are short and relative to today', () => {
  const now = new Date(2026, 11, 23, 9, 5).getTime();
  const at = (...date) => shortMoment(new Date(...date).getTime(), now, 'it', 'ieri');
  assert.equal(at(2026, 11, 23, 8, 4), '08:04');
  assert.equal(at(2026, 11, 22, 23, 59), 'ieri');
  assert.equal(at(2026, 11, 20, 12), 'domenica');
  assert.equal(at(2026, 10, 2, 12), '2 nov');
  assert.equal(at(2025, 10, 2, 12), '2 nov 2025');
  assert.equal(shortMoment(new Date(2026, 11, 22, 7, 30).getTime(), now, 'en', 'yesterday', true), 'yesterday, 07:30');
  assert.equal(countdown(119_001), '2:00');
  assert.equal(countdown(-5), '0:00');
});

test('values of a newer Desktop still have a text', () => {
  const t = translator('it');
  assert.equal(pendingText(t, [{ kind: 'command', count: 2 }, { kind: 'teleport', count: 1 }]), `${t('pending_command_other', { n: 2 })}, ${t('pending_other_one', { n: 1 })}`);
  assert.equal(statusText(t, { state: 'thinking', lastRun: null }), t('state_running'));
  assert.equal(statusText(t, { state: 'idle', lastRun: { outcome: 'paused' } }), null);
  assert.equal(modeText(t, 'manual'), t('manual'));
  assert.equal(modeText(t, 'back'), null);
  for (const time of [undefined, NaN, 1e20]) assert.equal(shortMoment(time, Date.now(), 'it', 'ieri'), '');
});
