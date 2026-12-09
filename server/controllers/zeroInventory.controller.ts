import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { getDb } from '../firebase.js';
import { getVariantStats } from '../services/store.service.js';

function inventorySummary(snapshot: any) {
  const rows: unknown[] = [];
  let variants = 0, pieces = 0, reserved = 0;
  for (const doc of [...snapshot.docs].sort((a: any, b: any) => a.id.localeCompare(b.id))) {
    const data = doc.data() || {};
    const entries = Object.entries(data.variants || {}).sort(([a], [b]) => a.localeCompare(b));
    const values = entries.map(([key, value]) => {
      const stats = getVariantStats(value, doc.id, key);
      if (!Number.isSafeInteger(stats.physicalQuantity) || stats.physicalQuantity < 0 ||
          !Number.isSafeInteger(stats.reservedQuantity) || stats.reservedQuantity < 0) throw new Error('INVALID_STOCK');
      variants++;
      pieces += stats.physicalQuantity;
      reserved += stats.reservedQuantity;
      return [key, stats.physicalQuantity, stats.reservedQuantity, (value as any)?.physicalCountVerified === true];
    });
    if (!entries.length) {
      const legacy = Number(data.stock ?? data.totalPhysicalStock ?? 0);
      if (!Number.isSafeInteger(legacy) || legacy < 0) throw new Error('INVALID_STOCK');
      pieces += legacy;
      reserved += Number(data.totalReservedStock || 0);
    } else {
      reserved += Math.max(0, Number(data.totalReservedStock || 0) - values.reduce((sum, value) => sum + Number(value[2]), 0));
    }
    rows.push([doc.id, values, entries.length ? null : Number(data.stock ?? data.totalPhysicalStock ?? 0)]);
  }
  return { documents: snapshot.docs.length, variants, pieces, reserved,
    fingerprint: crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex') };
}

export function createZeroInventoryControllers(database = getDb) {
  const preview = async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try { return res.json(inventorySummary(await database().collection('inventory').get())); }
    catch { return res.status(503).json({ error: 'Não foi possível conferir os saldos. Tente novamente.' }); }
  };

  const execute = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const fingerprint = req.body?.fingerprint;
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) return res.status(400).json({ error: 'Atualize a prévia antes de zerar o estoque.' });
    const databaseInstance = database();
    let changed = 0, completed = 0, totalDocuments = 0;
    try {
      const snapshot = await databaseInstance.collection('inventory').get();
      const summary = inventorySummary(snapshot);
      totalDocuments = summary.documents;
      if (summary.fingerprint !== fingerprint) return res.status(409).json({ error: 'Os saldos mudaram. Atualize a prévia e confira novamente.' });
      if (summary.reserved > 0) return res.status(409).json({ error: `Há ${summary.reserved} peça(s) reservada(s) para pedidos. Resolva as reservas antes de zerar o estoque.` });

      for (const doc of snapshot.docs) {
        const initialKeys = Object.keys(doc.data()?.variants || {});
        const initialVariants = doc.data()?.variants || {};
        const initialLegacy = Number(doc.data()?.stock ?? doc.data()?.totalPhysicalStock ?? 0);
        // Keep each transaction well below Firestore's write limit. Every
        // adjustment and its audit movement commit together for that group.
        const chunks = initialKeys.length ? Array.from({ length: Math.ceil(initialKeys.length / 180) }, (_, index) => initialKeys.slice(index * 180, (index + 1) * 180)) : [[]];
        for (const keys of chunks) {
          changed += await databaseInstance.runTransaction(async (tx: any) => {
            const current = await tx.get(doc.ref);
            if (!current.exists) throw new Error('STOCK_CHANGED');
            const data = current.data() || {};
            const variants = { ...(data.variants || {}) };
            if (Object.keys(variants).length !== initialKeys.length || initialKeys.some(key => !Object.hasOwn(variants, key))) throw new Error('STOCK_CHANGED');
            if (Object.values(variants).some((value: any) => getVariantStats(value).reservedQuantity > 0) || Number(data.totalReservedStock || 0) > 0) throw new Error('RESERVATIONS_FOUND');
            if (!initialKeys.length && Number(data.stock ?? data.totalPhysicalStock ?? 0) !== initialLegacy) throw new Error('STOCK_CHANGED');
            const now = new Date().toISOString();
            let adjustments = 0;
            for (const key of keys) {
              if (!Object.hasOwn(variants, key)) throw new Error('STOCK_CHANGED');
              const previous = variants[key];
              const stats = getVariantStats(previous, doc.id, key);
              const expected = getVariantStats(initialVariants[key], doc.id, key);
              if (stats.physicalQuantity !== expected.physicalQuantity || stats.reservedQuantity !== expected.reservedQuantity ||
                  (previous.physicalCountVerified === true) !== (initialVariants[key].physicalCountVerified === true)) throw new Error('STOCK_CHANGED');
              if (!Number.isSafeInteger(stats.physicalQuantity) || stats.physicalQuantity < 0) throw new Error('INVALID_STOCK');
              variants[key] = { ...previous, physicalQuantity: 0, stock: 0, availableQuantity: 0,
                available: false, physicalCountVerified: false, updatedAt: now };
              if (stats.physicalQuantity <= 0) continue;
              const ref = databaseInstance.collection('stock_movements').doc();
              tx.set(ref, { id: ref.id, productId: doc.id, productSlug: doc.id, variantKey: key,
                sku: stats.sku, type: 'adjust', quantity: 0, previousPhysicalQuantity: stats.physicalQuantity,
                newPhysicalQuantity: 0, previousReservedQuantity: 0, newReservedQuantity: 0,
                previousAvailableQuantity: stats.availableQuantity, newAvailableQuantity: 0,
                previousStock: stats.physicalQuantity, newStock: 0,
                reason: 'Zeragem geral para novo inventário físico',
                operator: (req as any).user?.email || 'Admin', performedBy: (req as any).user?.email || 'Admin',
                timestamp: now, createdAt: now });
              adjustments++;
            }
            if (!initialKeys.length && initialLegacy > 0) {
              const ref = databaseInstance.collection('stock_movements').doc();
              tx.set(ref, { id: ref.id, productId: doc.id, productSlug: doc.id, variantKey: '_legacy',
                type: 'adjust', quantity: 0, previousPhysicalQuantity: initialLegacy, newPhysicalQuantity: 0,
                previousStock: initialLegacy, newStock: 0, reason: 'Zeragem geral para novo inventário físico',
                operator: (req as any).user?.email || 'Admin', performedBy: (req as any).user?.email || 'Admin', timestamp: now, createdAt: now });
              adjustments++;
            }
            const physical: number = initialKeys.length ? Object.values(variants).reduce<number>((sum, value) => sum + getVariantStats(value).physicalQuantity, 0) : 0;
            tx.update(doc.ref, { variants, stock: physical, totalPhysicalStock: physical,
              totalReservedStock: 0, totalAvailableStock: physical, available: data.active !== false && physical > 0,
              updatedAt: FieldValue.serverTimestamp(), lastUpdated: now });
            return adjustments;
          });
        }
        completed++;
      }
      const remaining = inventorySummary(await databaseInstance.collection('inventory').get());
      if (remaining.pieces > 0 || remaining.reserved > 0) return res.status(409).json({
        error: `Alguns saldos mudaram durante a zeragem. ${remaining.pieces} peça(s) ainda constam no estoque; atualize a prévia antes de tentar novamente.`, partial: true });
      return res.json({ success: true, documents: completed, variants: summary.variants, pieces: summary.pieces, movements: changed });
    } catch (error: any) {
      const partial = completed > 0 || changed > 0;
      return res.status(409).json({ error: partial
        ? `A zeragem foi parcial (${completed} de ${totalDocuments} cadastros processados). Atualize a prévia e confira os saldos antes de tentar novamente.`
        : error.message === 'RESERVATIONS_FOUND' ? 'Há reservas vinculadas a pedidos. Confira os pedidos antes de zerar o estoque.'
        : 'O estoque mudou ou não pôde ser atualizado. Atualize a prévia e tente novamente.', partial });
    }
  };
  return { preview, execute };
}
