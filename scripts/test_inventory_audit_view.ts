import assert from 'node:assert/strict';
import { compareInventorySizes, hasInventoryCount, inventoryCountKey, inventoryColorLabel, uniqueNavyInventoryVariants, uniqueNavyProductColors, selectInventoryRows, type InventoryAuditFilters, type InventoryAuditRow } from '../shared/inventoryAuditView';
import { INVENTORY_PRODUCT_FAMILIES, inventoryProductFamily } from '../shared/inventoryProductFamily';
import { stockCollar } from '../shared/stockFamilies';

const filters: InventoryAuditFilters = { stockType: 'all', search: '', productSlug: '', baseModel: '', color: '', size: '', situation: 'all', sortBy: 'product' };
for (const alias of ['Azul', 'Marinho', 'Azul Marinho', 'Azul-marinho']) assert.equal(inventoryColorLabel(alias), 'Azul Marinho');
assert.equal(inventoryColorLabel('Azul Claro'), 'Azul claro', 'Distinct blue shades retain their identity');
const navyVariants = {
  Azul_G: { color: 'Azul', size: 'G', physicalQuantity: 0, reservedQuantity: 0 },
  'Azul Marinho_G': { color: 'Azul Marinho', size: 'G', physicalQuantity: 2, reservedQuantity: 0 },
  Marinho_M: { color: 'Marinho', size: 'M', physicalQuantity: 1, reservedQuantity: 0 },
  'Azul Marinho_M': { color: 'Azul Marinho', size: 'M', physicalQuantity: 0, reservedQuantity: 0 },
};
assert.deepEqual(uniqueNavyInventoryVariants(navyVariants).map(([key]) => key), ['Azul Marinho_G', 'Marinho_M']);
assert.equal(Object.values(navyVariants).reduce((total, variant) => total + variant.physicalQuantity, 0), 3, 'Underlying balances are untouched');
assert.deepEqual(uniqueNavyInventoryVariants({ Azul_G: { stock: 2 }, 'Azul Marinho_G': { stock: 3 } }).map(([key]) => key), ['Azul_G', 'Azul Marinho_G'], 'Two stocked buckets must not be hidden or merged');
assert.deepEqual(uniqueNavyInventoryVariants({ Azul_G: { stock: 0, reserved: 1 }, 'Azul Marinho_G': { stock: 0 } }).map(([key]) => key), ['Azul_G'], 'A reserved alias remains visible');
assert.deepEqual(uniqueNavyInventoryVariants({ Azul_G: { stock: 0 }, 'Azul Marinho_G': { stock: 0 } }, key => key === 'Azul_G').map(([key]) => key), ['Azul_G', 'Azul Marinho_G'], 'A pending count on the old key cannot disappear');
assert.deepEqual(uniqueNavyProductColors([{ name: 'Azul' }, { name: 'Azul Marinho' }, { name: 'Azul Claro' }], name => name === 'Azul' ? 1 : 0).map(color => color.name), ['Azul', 'Azul Claro'], 'Keep the technical key with stock while showing its canonical label');
assert.deepEqual(uniqueNavyProductColors([{ name: 'Azul' }, { name: 'Azul Marinho' }], () => 0).map(color => color.name), ['Azul Marinho']);
const row = (slug: string, size: string, overrides: Partial<InventoryAuditRow> = {}): InventoryAuditRow => ({ productSlug: slug, productName: 'Camiseta F PAC', productCode: slug, baseModel: 'Tradicional Suedine', variantKey: `Preto_${size}`, color: 'Preto', size, systemQuantity: 0, reservedQuantity: 0, countVerified: false, stockType: 'printed', ...overrides });
const mixed = ['G', 'GG', 'M', 'P'].flatMap(size => [row('ARTE-B', size), row('ARTE-A', size)]);
const ordered = selectInventoryRows(mixed, filters, {});
assert.deepEqual(ordered.map(item => `${item.productCode}:${item.size}`), ['ARTE-A:P', 'ARTE-A:M', 'ARTE-A:G', 'ARTE-A:GG', 'ARTE-B:P', 'ARTE-B:M', 'ARTE-B:G', 'ARTE-B:GG'], 'same product names cannot interleave separate SKUs or sort G/GG before P/M');
assert.deepEqual(selectInventoryRows(mixed, { ...filters, sortBy: 'size' }, {}).map(item => item.size), ['P', 'P', 'M', 'M', 'G', 'G', 'GG', 'GG']);
assert.deepEqual(['12', '2', '10', '4', '6'].sort(compareInventorySizes), ['2', '4', '6', '10', '12']);
const plain = row('LISA', 'M', { productName: 'Camiseta Águia', stockType: 'plain', countVerified: true, color: 'Azul Marinho', systemQuantity: 3 });
const necklineRows = [
  row('TRAD-ALTA', 'M', { stockType: 'plain', stockFamily: 'tradicional', collar: 'high_closed' }),
  row('TRAD-CLASSICA', 'M', { stockType: 'plain', stockFamily: 'tradicional', collar: 'classic_open' }),
  row('OVER-ALTA', 'M', { stockType: 'plain', stockFamily: 'oversized', collar: 'high_closed' }),
  row('OVER-CLASSICA', 'M', { stockType: 'plain', stockFamily: 'oversized', collar: 'classic_open' }),
];
const dryFit = { id: 'dry-fit-zimm', name: 'Camisa Tradicional', baseModel: 'Tradicional Dry Fit', stockFamily: 'tradicional', garmentModelId: 'ZIM-DRYFIT-140' };
const suede = { id: 'tradicional-zimm', name: 'Camisa Tradicional', baseModel: 'Tradicional Suedine', stockFamily: 'tradicional' };
assert.equal(INVENTORY_PRODUCT_FAMILIES.filter(family => family.id === 'dry_fit').length, 1);
assert.equal(inventoryProductFamily(dryFit), 'dry_fit');
assert.equal(stockCollar(dryFit), 'none', 'Dry Fit should not inherit the traditional shirt collar filter');
assert.equal(inventoryProductFamily(suede), 'tradicional');
assert.equal(inventoryProductFamily({ name: 'Camisa Dry Fit' }), 'dry_fit', 'Legacy Dry Fit without a saved family remains countable');
const physicalRows = [
  row(dryFit.id, 'M', { stockType: 'plain', stockFamily: inventoryProductFamily(dryFit) || '', systemQuantity: 2 }),
  row(suede.id, 'M', { stockType: 'plain', stockFamily: inventoryProductFamily(suede) || '', systemQuantity: 3 }),
];
assert.deepEqual(selectInventoryRows(physicalRows, { ...filters, stockType: 'plain', stockFamily: 'dry_fit' }, {}).map(item => item.productSlug), [dryFit.id]);
assert.deepEqual(selectInventoryRows(physicalRows, { ...filters, stockType: 'plain', stockFamily: 'tradicional' }, {}).map(item => item.productSlug), [suede.id]);
assert.equal(selectInventoryRows(physicalRows, { ...filters, stockType: 'plain' }, {}).reduce((sum, item) => sum + item.systemQuantity, 0), 5, 'Separating filters never duplicates physical stock');
assert.equal(dryFit.stockFamily, 'tradicional', 'Filter classification never rewrites product records');
assert.deepEqual(selectInventoryRows(necklineRows, { ...filters, stockType: 'plain', stockFamily: 'tradicional', collar: 'high_closed' }, {}).map(item => item.productSlug), ['TRAD-ALTA']);
assert.deepEqual(selectInventoryRows(necklineRows, { ...filters, stockType: 'plain', stockFamily: 'oversized', collar: 'classic_open' }, {}).map(item => item.productSlug), ['OVER-CLASSICA']);
const data = [...mixed, plain, ...necklineRows, row('CROPPED', 'P', { baseModel: 'Cropped Oversized Feminino', color: 'Branco', systemQuantity: 2, reservedQuantity: 1 })];
assert.deepEqual(selectInventoryRows(data, { ...filters, stockType: 'plain', baseModel: 'Tradicional Suedine', productSlug: 'LISA', color: 'Azul Marinho', size: 'M', search: 'AGUIA azul', situation: 'positive' }, {}), [plain]);
assert.equal(selectInventoryRows(data, { ...filters, stockType: 'plain', color: 'Branco' }, {}).length, 0);
assert.equal(selectInventoryRows(data, { ...filters, situation: 'reserved' }, {}).length, 1);
assert.equal(selectInventoryRows(data, { ...filters, situation: 'unverified' }, {}).some(item => item.productSlug === 'LISA'), false);
const counts = { [inventoryCountKey(plain)]: '0', [inventoryCountKey(mixed[0])]: '' };
assert.equal(hasInventoryCount(plain, counts), true, 'explicit zero is a physical count');
assert.equal(hasInventoryCount(mixed[0], counts), false, 'clearing an input never manufactures a zero count');
assert.deepEqual(selectInventoryRows(data, { ...filters, situation: 'difference' }, counts), [plain]);
assert.deepEqual(selectInventoryRows(data, { ...filters, situation: 'counted' }, counts), [plain]);
selectInventoryRows(data, { ...filters, stockType: 'printed' }, counts);
assert.equal(counts[inventoryCountKey(plain)], '0', 'changing filters preserves counts outside the view');
assert.deepEqual(mixed.map(item => item.size).slice(0, 4), ['G', 'G', 'GG', 'GG'], 'sorting never mutates authoritative input');
console.log('PASS inventory filters combine model, product, color, size, stock and search; grades follow P/M/G/GG, SKUs stay grouped and hidden/zero counts are preserved.');

const operationalRows = [
  row('ZIMM-01', 'XG', { productName: 'Tradicional', supplier: 'Zimm', color: 'Preto', systemQuantity: 9, variantKey: 'zimm_preto_xg' }),
  row('TIG-02', 'P', { productName: 'Oversized', supplier: 'Tiggas', color: 'Branco', systemQuantity: 2, variantKey: 'tig_branco_p' }),
  row('ZIMM-03', 'M', { productName: 'Básica', supplier: 'Zimm', color: 'Azul-marinho', systemQuantity: 0 }),
];
const ids = (sortBy: InventoryAuditFilters['sortBy'], physicalCounts: Record<string, string> = {}) =>
  selectInventoryRows(operationalRows, { ...filters, sortBy }, physicalCounts).map(item => item.productSlug);
assert.deepEqual(ids('product-desc'), ['ZIMM-01', 'TIG-02', 'ZIMM-03']);
assert.deepEqual(ids('stock-asc'), ['ZIMM-03', 'TIG-02', 'ZIMM-01']);
assert.deepEqual(ids('stock-desc'), ['ZIMM-01', 'TIG-02', 'ZIMM-03']);
assert.deepEqual(ids('color'), ['ZIMM-03', 'TIG-02', 'ZIMM-01']);
assert.deepEqual(ids('size'), ['TIG-02', 'ZIMM-03', 'ZIMM-01']);
const draftCounts = { [inventoryCountKey(operationalRows[0])]: '0', [inventoryCountKey(operationalRows[1])]: '4' };
assert.deepEqual(ids('difference', draftCounts), ['ZIMM-01', 'TIG-02', 'ZIMM-03']);
assert.equal(ids('uncounted', draftCounts)[0], 'ZIMM-03');
assert.deepEqual(selectInventoryRows(operationalRows, { ...filters, supplier: 'Zimm', search: 'preto XG' }, draftCounts), [operationalRows[0]]);
assert.deepEqual(selectInventoryRows(operationalRows, { ...filters, search: 'tig_branco_p' }, draftCounts), [operationalRows[1]]);
assert.equal(draftCounts[inventoryCountKey(operationalRows[0])], '0');
assert.deepEqual(operationalRows.map(item => item.systemQuantity), [9, 2, 0]);
console.log('PASS operational sorting, supplier/SKU search and count preservation.');
