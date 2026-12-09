import assert from 'node:assert/strict';
import { requireIsolatedTestDb } from './requireIsolatedTestDb.js';
import { createZeroInventoryControllers } from '../server/controllers/zeroInventory.controller.js';

const db = requireIsolatedTestDb();
const { preview, execute } = createZeroInventoryControllers(() => db);
const respond = () => ({ statusCode: 200, body: {} as any, setHeader() { return this; },
  status(code: number) { this.statusCode = code; return this; }, json(value: any) { this.body = value; return this; } });
const readPreview = async () => { const res = respond(); await preview({} as any, res as any); assert.equal(res.statusCode, 200); return res.body; };
const zero = async (fingerprint: string) => { const res = respond(); await execute({ body: { fingerprint }, user: { email: 'admin@example.invalid' } } as any, res as any); return res; };

await db.collection('products').doc('shirt').set({ name: 'Camiseta', price: 79.90 });
await db.collection('product_costs').doc('shirt').set({ cost: 25 });
await db.collection('orders').doc('order1').set({ status: 'pending' });
await db.collection('inventory_counts').doc('previous').set({ reference: '2026-11' });
await db.collection('inventory').doc('shirt').set({ stock: 4, totalPhysicalStock: 4, variants: {
  Preto_M: { physicalQuantity: 4, stock: 4, reservedQuantity: 0, availableQuantity: 4, physicalCountVerified: true },
  Branco_G: { physicalQuantity: 0, reservedQuantity: 0, physicalCountVerified: true }
} });
await db.collection('inventory').doc('legacy').set({ stock: 2 });
await db.collection('inventory').doc('large-grade').set({ variants: Object.fromEntries(
  Array.from({ length: 181 }, (_, index) => [`Cor_${index}`, { physicalQuantity: 0, physicalCountVerified: true }])
) });

const stale = await readPreview();
assert.equal(stale.pieces, 6);
await db.collection('inventory').doc('shirt').update({ 'variants.Preto_M.physicalQuantity': 5 });
assert.equal((await zero(stale.fingerprint)).statusCode, 409, 'a stale preview cannot zero a newly changed balance');
assert.equal((await db.collection('inventory').doc('shirt').get()).data().variants.Preto_M.physicalQuantity, 5);

await db.collection('inventory').doc('shirt').update({ 'variants.Preto_M.reservedQuantity': 1 });
const withReservation = await readPreview();
assert.equal(withReservation.reserved, 1);
assert.equal((await zero(withReservation.fingerprint)).statusCode, 409, 'active reservations block the entire operation');
assert.equal((await db.collection('inventory').doc('legacy').get()).data().stock, 2);

await db.collection('inventory').doc('shirt').update({ 'variants.Preto_M.reservedQuantity': 0 });
const ready = await readPreview();
const result = await zero(ready.fingerprint);
assert.equal(result.statusCode, 200);
assert.equal(result.body.pieces, 7);
assert.equal((await readPreview()).pieces, 0);
const shirt = (await db.collection('inventory').doc('shirt').get()).data();
assert.equal(shirt.variants.Preto_M.physicalQuantity, 0);
assert.equal(shirt.variants.Preto_M.physicalCountVerified, false);
assert.equal(shirt.variants.Branco_G.physicalCountVerified, false);
assert.equal(shirt.totalAvailableStock, 0);
assert.equal((await db.collection('inventory').doc('legacy').get()).data().stock, 0);
assert.ok(Object.values((await db.collection('inventory').doc('large-grade').get()).data().variants).every((variant: any) => variant.physicalCountVerified === false));
assert.equal((await db.collection('stock_movements').get()).docs.length, 2);
for (const collection of ['products', 'product_costs', 'orders', 'inventory_counts']) {
  assert.equal((await db.collection(collection).get()).docs.length, 1, `${collection} is preserved`);
}
assert.equal((await zero(ready.fingerprint)).statusCode, 409, 'replaying a stale confirmation cannot touch a later balance');
console.log('PASS whole-inventory zeroing rejects stale previews and reservations, preserves catalog/history, and records adjustments.');
