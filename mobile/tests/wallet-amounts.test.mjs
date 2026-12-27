import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SATS, amountToInput, euroCents, formatAmount, formatEuro, parseAmount } from '../src/wallet/amounts.ts';

const value = (...args) => parseAmount(...args).value;

test('typed text becomes base units with the separator of the language', () => {
  assert.equal(value('0,00012345', 8, 'it'), '12345');
  assert.equal(value(' 0.00012345 ', 8, 'en'), '12345');
  assert.equal(value(',5', 6, 'it'), '500000');
  assert.equal(value('5.', 6, 'en'), '5000000');
  assert.equal(value('007', 0, 'en'), '7');
  assert.equal(value('18446744073709.551615', 6, 'en'), '18446744073709551615');
});

test('hostile or ambiguous input is refused', () => {
  const hostile = ['', ' ', '.', '0', '0.0', '-1', '+1', '1e3', '0x10', 'Infinity', 'NaN', '1 000', '1,000.5', '1.2.3',
    '١', '１', '1\x002', '0.000000001', '9'.repeat(10_000), '184467440737.09551616'];
  for (const text of hostile) assert.equal(parseAmount(text, 8, 'en').code, 'AMOUNT_INVALID', JSON.stringify(text.slice(0, 30)));
  assert.equal(parseAmount('1.000', 8, 'it').code, 'AMOUNT_INVALID');
  assert.equal(parseAmount('1,5', 8, 'en').code, 'AMOUNT_INVALID');
  assert.equal(parseAmount('1.0', 0, 'en').code, 'AMOUNT_INVALID');
  assert.equal(parseAmount('21000000.00000001', 8, 'en', MAX_SATS).code, 'AMOUNT_INVALID');
});

test('formatting is exact and localised, and input text reads back', () => {
  assert.equal(formatAmount('123456789012345', 8, 'it'), '1.234.567,89012345');
  assert.equal(formatAmount('123456789012345', 8, 'en'), '1,234,567.89012345');
  assert.equal(formatAmount('1', 8, 'it'), '0,00000001');
  assert.equal(formatAmount('0', 8, 'en'), '0');
  assert.equal(formatAmount('1000', 0, 'it'), '1.000');
  for (const units of ['1', '100000000', '123456789012345', '18446744073709551615']) {
    for (const language of ['it', 'en']) assert.equal(value(amountToInput(units, 8, language), 8, language), units);
  }
  assert.throws(() => formatAmount('-1', 8, 'en'), RangeError);
  assert.throws(() => formatAmount('1', 19, 'en'), RangeError);
});

test('the euro countervalue uses integers and rounds half up', () => {
  assert.equal(euroCents('100000000', 8, '5812345'), '5812345');
  assert.equal(euroCents('1', 8, '50000000'), '1');
  assert.equal(euroCents('1', 8, '49999999'), '0');
  assert.equal(euroCents('2100000000000000', 8, '10000000'), '210000000000000');
  assert.equal(formatEuro('5', 'it'), '0,05 €');
  assert.equal(formatEuro('123456', 'it'), '1.234,56 €');
  assert.equal(formatEuro('123456', 'en'), '€1,234.56');
});
