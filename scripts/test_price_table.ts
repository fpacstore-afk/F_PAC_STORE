import assert from 'node:assert/strict';
import { emptyCatalog, type Catalog } from '../shared/pricingWorkbench';
import { emptyPriceTable, newPriceProfile, priceTableRows, validatePriceTable } from '../shared/priceTable';

const catalog: Catalog = { ...emptyCatalog(), entries: [
  { id: 'tiggas', kind: 'product', name: 'Oversized Suedine', supplier: 'Tiggas', status: 'Confirmado', active: true, source: { kind: 'app' } },
  { id: 'cost1', kind: 'price', name: 'Oversized Suedine', product: 'Oversized Suedine', supplier: 'Tiggas', minQty: 1, cost: 24.9, status: 'Confirmado', active: true, source: { kind: 'app' } },
  { id: 'cost10', kind: 'price', name: 'Oversized Suedine', product: 'Oversized Suedine', supplier: 'Tiggas', minQty: 10, cost: 22.9, status: 'Confirmado', active: true, source: { kind: 'app' } },
], rules: { ...emptyCatalog().rules, sheetWidth: 59, sheetHeight: 100, sheetCost: 65, gap: 0, fee: .05 } };
const table = emptyPriceTable(), profile = { ...newPriceProfile(catalog.entries[0]), labor: 4, packaging: 2, consumables: 1, overhead: 0, inboundFreight: 10, outboundFreight: 0, setup: 5, paymentFee: .05, taxRate: 0 };
table.profiles.push(profile); validatePriceTable(table);
const rows = priceTableRows(profile, catalog, table.tiers, []);
assert.equal(rows.length, 50);
assert.equal(rows[0].unitCost, 46.9);
assert.equal(rows[0].unitPrice, 104.23);
assert.equal(rows[9].unitCost, 31.4);
assert.ok(rows.every((row, index) => !index || row.unitPrice! <= rows[index - 1].unitPrice!), 'More pieces cannot cost more per unit when source tiers decrease');
assert.equal(rows[9].total, Number((rows[9].unitPrice! * 10).toFixed(2)));
const printed = priceTableRows(profile, catalog, table.tiers, [{ id: 'front', width: 10, height: 10, perPiece: 2 }]);
assert.equal(printed[0].unitCost, rows[0].unitCost! + 65 / 50 * 2);
assert.ok(printed[0].unitPrice! > rows[0].unitPrice!);
assert.equal(priceTableRows(profile, catalog, table.tiers, [{ id: 'front', width: null, height: 10, perPiece: 1 }])[0].unitPrice, null);
assert.equal(priceTableRows({ ...profile, labor: null }, catalog, table.tiers, [])[0].unitPrice, null);
assert.equal(priceTableRows({ ...profile, purchaseCost: 30 }, catalog, table.tiers, [])[9].unitCost, 38.5);
assert.equal(priceTableRows({ ...profile, paymentFee: .6 }, catalog, table.tiers, [])[0].unitPrice, null);
assert.equal(priceTableRows({ ...profile, taxRate: null }, catalog, table.tiers, [])[0].unitPrice, null);
const conflicting = { ...catalog, entries: [...catalog.entries, { ...catalog.entries[1], id: 'duplicate' }] };
assert.equal(priceTableRows(profile, conflicting, table.tiers, [])[0].unitPrice, null);
const increasing = { ...catalog, entries: catalog.entries.map(entry => entry.id === 'cost10' ? { ...entry, cost: 100 } : entry) };
assert.equal(priceTableRows(profile, increasing, table.tiers, [])[9].progressionIssue, true);
assert.equal(priceTableRows(profile, increasing, table.tiers, [])[9].unitPrice, null);
for (const invalid of [
  { ...table, tiers: [{ from: 2, margin: .5 }] },
  { ...table, tiers: [{ from: 1, margin: .2 }, { from: 3, margin: .4 }] },
  { ...table, profiles: [{ ...profile, packaging: -1 }] },
  { ...table, profiles: [profile, profile] },
]) assert.throws(() => validatePriceTable(invalid));
console.log('PASS pricing table: 1–50 pyramid, supplier tiers, per-order spreading, print dimensions, missing costs and validation.');
