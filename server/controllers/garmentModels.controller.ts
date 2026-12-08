import { Router } from 'express';
import { getDb } from '../firebase.js';
import { initializeGarmentModels, readGarmentModels, transferGarmentModel, unifyGarmentModel } from '../services/garmentModels.service.js';
import { previewStockRange, applyStockRange } from '../services/stockRange.service.js';
import { previewPendingZimmInventory, applyPendingZimmInventory } from '../services/pendingZimmInventory.service.js';
import { repairInventorySuppliers, previewInventoryReset, applyInventoryReset } from '../services/inventoryMaintenance.service.js';
export function createGarmentModelsRouter(dbProvider = getDb) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });
  const handle = (fn: any) => async (req: any, res: any) => { try { res.json(await fn(req)); } catch (error: any) { res.status(400).json({ error: error.message || 'Não foi possível atualizar os modelos.' }); } };
  router.get('/', handle(() => readGarmentModels(dbProvider())));
  router.post('/repair-suppliers', handle((req: any) => repairInventorySuppliers(dbProvider(), req.user?.uid || 'admin')));
  router.get('/reset-preview', handle(() => previewInventoryReset(dbProvider())));
  router.post('/reset-stock', handle((req: any) => applyInventoryReset(dbProvider(), req.body, req.user?.uid || 'admin')));
  router.get('/pending-zimm', handle(() => previewPendingZimmInventory(dbProvider())));
  router.post('/pending-zimm', handle((req: any) => applyPendingZimmInventory(dbProvider(), req.user?.uid || req.user?.email || 'admin')));
  router.get('/range-preview', handle(() => previewStockRange(dbProvider())));
  router.post('/range-apply', handle((req: any) => applyStockRange(dbProvider(), req.body, req.user?.uid || 'admin')));
  router.post('/initialize', handle((req: any) => initializeGarmentModels(dbProvider(), req.user?.uid || 'admin')));
  router.post('/inventory-navy', handle((req: any) => initializeGarmentModels(dbProvider(), req.user?.uid || 'admin', 'navy')));
  router.post('/transfer', handle((req: any) => transferGarmentModel(dbProvider(), req.body, req.user?.uid || 'admin')));
  router.post('/unify', handle((req: any) => unifyGarmentModel(dbProvider(), req.body, req.user?.uid || 'admin')));
  return router;
}
