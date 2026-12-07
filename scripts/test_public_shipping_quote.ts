import assert from 'node:assert/strict';
import { validatePublicShippingQuote } from '../server/services/publicShippingQuote.js';

const item = { id: 'shirt-1', width: 17, height: 5, length: 11, weight: .3, insurance_value: 79.90, quantity: 2 };
const valid = { to: '01001000', items: [item] };
assert.deepEqual(validatePublicShippingQuote(valid), valid);

for (const body of [
  { ...valid, to: '01001-000' },
  { ...valid, items: [] },
  { ...valid, items: Array(21).fill(item) },
  { ...valid, items: [{ ...item, id: '../secret' }] },
  { ...valid, items: [{ ...item, quantity: 100_000 }] },
  { ...valid, items: [{ ...item, quantity: 0 }] },
  { ...valid, items: [{ ...item, weight: 999 }] },
  { ...valid, items: [{ ...item, insurance_value: Infinity }] },
  { ...valid, items: [{ ...item, width: '17' }] },
  { ...valid, items: Array(3).fill({ ...item, quantity: 30 }) },
]) assert.throws(() => validatePublicShippingQuote(body), /INVALID_SHIPPING_QUOTE/);

console.log('Public shipping quotes reject oversized or malformed inputs before calling the provider.');
