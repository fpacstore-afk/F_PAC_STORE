import { createHash } from 'node:crypto';
import { canonicalInventorySupplier } from '../../shared/inventoryAuditView.js';
import { getVariantStats } from './store.service.js';

export async function repairInventorySuppliers(db: any, actor: string) {
  return db.runTransaction(async (tx: any) => {
    const configRef = db.collection('pricing_workbench').doc('catalog');
    const [products, config] = await Promise.all([tx.get(db.collection('products')), tx.get(configRef)]);
    const changes = products.docs.flatMap((doc: any) => {
      const previous = doc.data().supplierName;
      const supplierName = canonicalInventorySupplier(previous);
      return supplierName && previous !== supplierName ? [{ doc, previous, supplierName }] : [];
    });
    const catalog = config.data()?.catalog;
    const entries = Array.isArray(catalog?.entries) ? catalog.entries : [];
    let sourceChanges = 0;
    const nextEntries = entries.map((entry: any) => {
      const supplier = canonicalInventorySupplier(entry.supplier);
      if (entry.kind !== 'product' || !supplier || supplier === entry.supplier) return entry;
      sourceChanges++;
      return { ...entry, supplier };
    });
    if (changes.length > 440) throw new Error('Muitos cadastros para corrigir de uma vez.');
    const now = new Date().toISOString();
    for (const change of changes) tx.update(change.doc.ref, { supplierName: change.supplierName, updatedAt: now });
    if (sourceChanges) tx.update(configRef, { catalog: { ...catalog, entries: nextEntries }, version: (config.data()?.version || 0) + 1, updatedAt: now });
    if (changes.length || sourceChanges) tx.set(db.collection('garment_model_events').doc(), {
      type: 'supplier_alias_repair', actor, createdAt: now, sourceChanges,
      products: changes.map((c: any) => ({ id: c.doc.id, previous: c.previous, supplierName: c.supplierName }))
    });
    return { corrected: changes.length, sourceChanges, unknown: products.docs.filter((doc: any) => doc.data().supplierName && !canonicalInventorySupplier(doc.data().supplierName)).length };
  });
}

export function planInventoryReset(docs: any[], activeReservations: any[] = []) {
  const lines: any[] = [];
  const blockers: string[] = activeReservations.map(doc => 'Reserva ativa: ' + doc.id);
  for (const doc of docs) {
    const data = doc.data();
    const variants = Object.entries(data.variants || {});
    if (!variants.length && [data.stock, data.totalPhysicalStock, data.physicalQuantity, data.totalReservedStock, data.reservedQuantity].some(v => Number(v) > 0)) blockers.push(doc.id + ': saldo sem grade identificada');
    for (const [variantKey, raw] of variants) {
      const stats = getVariantStats(raw as any, doc.id, variantKey);
      if (!Number.isSafeInteger(stats.physicalQuantity) || stats.physicalQuantity < 0 || !Number.isSafeInteger(stats.reservedQuantity) || stats.reservedQuantity < 0) blockers.push(doc.id + ' / ' + variantKey + ': saldo inválido');
      if (stats.reservedQuantity > 0) blockers.push(doc.id + ' / ' + variantKey + ': ' + stats.reservedQuantity + ' reservadas');
      if (stats.physicalQuantity > 0) lines.push({ productSlug: doc.id, variantKey, physical: stats.physicalQuantity, reserved: stats.reservedQuantity });
    }
  }
  lines.sort((a,b) => a.productSlug.localeCompare(b.productSlug) || a.variantKey.localeCompare(b.variantKey));
  blockers.sort();
  const products = new Set(lines.map(line => line.productSlug)).size;
  if (lines.length + products + 1 > 450) blockers.push('Quantidade de alterações superior ao limite seguro de uma operação atômica.');
  const token = createHash('sha256').update(JSON.stringify([lines, blockers])).digest('hex');
  return { lines, blockers, token, products, variants: lines.length, units: lines.reduce((n,l) => n + l.physical, 0) };
}
export async function previewInventoryReset(db: any) {
  const [snapshot, reservations] = await Promise.all([db.collection('inventory').get(), db.collection('stock_reservations').where('status', '==', 'active').get()]);
  const { lines, ...preview } = planInventoryReset(snapshot.docs, reservations.docs);
  return preview;
}
export async function applyInventoryReset(db: any, input: any, actor: string) {
  if (input?.confirmation !== 'ZERAR ESTOQUE' || typeof input?.token !== 'string' || !/^[a-f0-9]{64}$/.test(input.token)) throw new Error('Confirme a prévia e digite ZERAR ESTOQUE.');
  return db.runTransaction(async (tx: any) => {
    const [snapshot, reservations] = await Promise.all([tx.get(db.collection('inventory')), tx.get(db.collection('stock_reservations').where('status', '==', 'active'))]);
    const plan = planInventoryReset(snapshot.docs, reservations.docs);
    if (plan.token !== input.token) throw new Error('O estoque mudou. Gere uma nova prévia.');
    if (plan.blockers.length) throw new Error('Zeragem bloqueada: ' + plan.blockers.join('; '));
    if (!plan.lines.length) return { products: 0, variants: 0, units: 0 };
    const now = new Date().toISOString();
    const eventRef = db.collection('garment_model_events').doc();
    for (const doc of snapshot.docs) {
      const lines = plan.lines.filter(l => l.productSlug === doc.id);
      if (!lines.length) continue;
      const data = doc.data();
      const variants = { ...data.variants };
      for (const line of lines) {
        const previous = variants[line.variantKey];
        const stats = getVariantStats(previous, doc.id, line.variantKey);
        variants[line.variantKey] = { ...previous, physicalQuantity: 0, stock: 0, availableQuantity: 0, available: false, physicalCountVerified: false, updatedAt: now };
        const ref = db.collection('stock_movements').doc();
        tx.set(ref, { id: ref.id, productId: doc.id, productSlug: doc.id, variantKey: line.variantKey, sku: stats.sku, type: 'adjust', quantity: 0, previousPhysicalQuantity: line.physical, newPhysicalQuantity: 0, previousReservedQuantity: 0, newReservedQuantity: 0, previousAvailableQuantity: stats.availableQuantity, newAvailableQuantity: 0, previousStock: line.physical, newStock: 0, reason: 'Zeragem geral para inventário físico', operator: actor, performedBy: actor, timestamp: now, createdAt: now, resetId: eventRef.id });
      }
      tx.update(doc.ref, { variants, stock: 0, totalPhysicalStock: 0, totalReservedStock: 0, totalAvailableStock: 0, available: false, updatedAt: now, lastUpdated: now });
    }
    tx.set(eventRef, { type: 'inventory_reset', actor, createdAt: now, units: plan.units, variants: plan.variants, products: plan.products, token: plan.token });
    return { products: plan.products, variants: plan.variants, units: plan.units };
  });
}
