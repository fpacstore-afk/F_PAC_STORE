import assert from 'node:assert/strict';
import { emptyCatalog, type Catalog } from '../shared/pricingWorkbench';
import { emptyPriceTable, newPriceProfile, priceTableRows, proportionalDtf, shiftedPriceTiers, updateLegacyPriceTiers, validatePriceTable } from '../shared/priceTable';

const catalog: Catalog = { ...emptyCatalog(), entries: [
  { id: 'tiggas', kind: 'product', name: 'Oversized Suedine', supplier: 'Tiggas', status: 'Confirmado', active: true, source: { kind: 'app' } },
  { id: 'cost1', kind: 'price', name: 'Oversized Suedine', product: 'Oversized Suedine', supplier: 'Tiggas', minQty: 1, cost: 24.9, status: 'Confirmado', active: true, source: { kind: 'app' } },
  { id: 'cost10', kind: 'price', name: 'Oversized Suedine', product: 'Oversized Suedine', supplier: 'Tiggas', minQty: 10, cost: 22.9, status: 'Confirmado', active: true, source: { kind: 'app' } },
], rules: { ...emptyCatalog().rules, sheetWidth: 59, sheetHeight: 100, sheetCost: 65, gap: 0, fee: .05 } };
const table = emptyPriceTable(), profile = { ...newPriceProfile(catalog.entries[0]), labor: 4, packaging: 2, consumables: 1, overhead: 0, inboundFreight: 10, outboundFreight: 0, setup: 5, paymentFee: .05, taxRate: 0 };
table.fulfillment = { bag: 3, flyer: .2, sticker: .1, bagCapacity: 3 };
table.profiles.push(profile); validatePriceTable(table);
const calculate = (p = profile, c = catalog, art = [] as {id:string;width:number|null;height:number|null;perPiece:number}[], freight: number|null = 0) => priceTableRows(p,c,table.tiers,art,table.fulfillment,freight);
const rows = calculate();
const lowerMargin = shiftedPriceTiers(table.tiers, -.1);
assert.deepEqual(lowerMargin.map(tier => tier.margin), [.27,.22,.17,.12,.07]);
assert.ok(priceTableRows(profile,catalog,lowerMargin,[],table.fulfillment)[0].unitPrice! < rows[0].unitPrice!);
assert.ok(priceTableRows(profile,catalog,lowerMargin,[],table.fulfillment).every((row, i, all) => !i || row.unitPrice! <= all[i-1].unitPrice!));
assert.equal(table.tiers[0].margin,.37,'The quote adjustment must not change saved margins');
assert.deepEqual(updateLegacyPriceTiers([{from:1,margin:.5},{from:3,margin:.45},{from:6,margin:.4},{from:11,margin:.35},{from:21,margin:.3}]), table.tiers);
assert.equal(updateLegacyPriceTiers(table.tiers),table.tiers,'An already updated pyramid must not migrate twice');
assert.equal(rows.length, 50);
assert.equal(rows[0].unitCost, 50.2);
assert.equal(rows[0].unitPrice, 86.56);
assert.equal(rows[2].unitCost, 38.2);
assert.equal(rows[3].unitCost, 37.45); // A fourth piece requires a second bag.
assert.ok(Math.abs(rows[9].unitCost! - 32.9) < 1e-9);
assert.ok(rows.every((row, index) => !index || row.unitPrice! <= rows[index - 1].unitPrice!), 'More pieces cannot cost more per unit when source tiers decrease');
assert.equal(rows[9].total, Number((rows[9].unitPrice! * 10).toFixed(2)));
const printed = calculate(profile,catalog,[{ id: 'front', width: 30, height: 30, perPiece: 1 }]);
assert.ok(Math.abs(printed[0].unitCost! - rows[0].unitCost! - 65 * 900 / 5900) < 1e-9);
assert.ok(printed[0].dtfUnitCost! < 65, 'One print cannot charge a whole DTF sheet');
assert.ok(printed[0].unitPrice! > rows[0].unitPrice!);
assert.equal(calculate(profile,catalog,[{ id: 'front', width: null, height: 10, perPiece: 1 }])[0].unitPrice, null);
assert.equal(calculate({ ...profile, labor: null })[0].unitPrice, null);
assert.ok(Math.abs(calculate({ ...profile, purchaseCost: 30 })[9].unitCost! - 40) < 1e-9);
assert.equal(calculate({ ...profile, paymentFee: .7 })[0].unitPrice, null);
assert.equal(calculate({ ...profile, taxRate: null })[0].unitPrice, null);
const withFreight = calculate(profile,catalog,[],11.4);
assert.ok(Math.abs(withFreight[0].total! - withFreight[0].productTotal! - 11.4) < 1e-9);
assert.ok(Math.abs(withFreight[2].total! - withFreight[2].productTotal! - 11.4) < 1e-9, 'Freight is still charged at three pieces');
assert.equal(calculate(profile,catalog,[],null)[0].total,null);
assert.equal(calculate(profile,catalog,[],0)[0].notes.some(note=>note.includes('Custo real')),false);
assert.ok(Math.abs(proportionalDtf([{ id:'a',width:30,height:30,perPiece:1 }],1,catalog)!.unitCost-65*900/5900)<1e-9);
assert.equal(priceTableRows(profile,catalog,table.tiers,[],{bag:null,flyer:.2,sticker:.1,bagCapacity:3})[0].unitPrice,null);
const transparent = { ...table.fulfillment!, transparentBag: .3492, tag: .06715, sizeLabel: .00424, tagPin: .008 };
assert.ok(Math.abs(priceTableRows({ ...profile, packaging: null },catalog,table.tiers,[],transparent)[0].unitCost! - (rows[0].unitCost! - 2 + .42859)) < 1e-9);
assert.equal(priceTableRows(profile,catalog,table.tiers,[],transparent)[0].unitCost,rows[0].unitCost,'Explicit total packaging already includes the transparent bag');
assert.equal(priceTableRows({ ...profile, packaging: null },catalog,table.tiers,[],{ ...transparent, tag: null })[0].unitPrice, null, 'Missing material cannot silently undercharge');
assert.equal(priceTableRows({ ...profile, packaging: null },catalog,table.tiers,[],{ ...transparent, tagPin: null })[0].unitPrice, null, 'Missing tag pin cannot silently undercharge');
const receiptCosts = { ...transparent, bag: 1.6115, flyer: .32495, sticker: 90 / 77 };
const receiptProfile = { ...profile, packaging: null, labor: 5, inboundFreight: 0, setup: 0 };
const receiptRows = priceTableRows(receiptProfile,catalog,table.tiers,[],receiptCosts);
assert.ok(Math.abs(receiptRows[0].unitCost! - (24.9+5+.42859+1+1.6115+.32495+90/77)) < 1e-9);
assert.ok(Math.abs(receiptRows[2].unitCost! - (24.9+5+.42859+1+1.6115/3+.32495+90/77)) < 1e-9);
assert.ok(Math.abs(receiptRows[3].unitCost! - (24.9+5+.42859+1+2*1.6115/4+.32495+90/77)) < 1e-9);
const shared = { labor: 5, consumables: 0, overhead: 0, inboundFreight: 0, setup: 0, taxRate: 0 };
const standard = { ...newPriceProfile(catalog.entries[0]), paymentFee: .05 };
const standardized = priceTableRows(standard,catalog,table.tiers,[],receiptCosts,12,false,shared);
assert.ok(Math.abs(standardized[0].unitCost! - (24.9+5+.42859+1.6115+.32495+90/77)) < 1e-9);
assert.ok(Math.abs(standardized[2].unitCost! - (24.9+5+.42859+1.6115/3+.32495+90/77)) < 1e-9);
assert.ok(Math.abs(standardized[3].unitCost! - (24.9+5+.42859+2*1.6115/4+.32495+90/77)) < 1e-9);
assert.equal(standardized[0].total, Number((standardized[0].productTotal!+12).toFixed(2)));
const overridden = priceTableRows({ ...standard, labor: 8 },catalog,table.tiers,[],receiptCosts,12,false,shared);
assert.ok(Math.abs(overridden[0].unitCost! - standardized[0].unitCost! - 3) < 1e-9);
const zimmCatalog: Catalog = { ...catalog, entries: [
  { ...catalog.entries[0], id: 'comfort', name: 'Camiseta 30.1', supplier: 'Zimm', code: 'ZIM-001' },
  { ...catalog.entries[0], id: 'premium', name: 'Camiseta 30.1', supplier: 'Zimm', code: 'ZIM-005' },
  ...[1,10,50].flatMap((minQty, index) => [
    { ...catalog.entries[1], id: 'comfort'+minQty, name: 'Comfort', product: 'Camiseta 30.1', supplier: 'Zimm', line: 'Comfort', minQty, cost: [22.9,18.5,16.5][index] },
    { ...catalog.entries[1], id: 'premium'+minQty, name: 'Premium', product: 'Camiseta 30.1', supplier: 'Zimm', line: 'Premium', minQty, cost: [29.9,24.9,20.9][index] },
  ]),
] };
const comfort = priceTableRows({ ...standard, productId: 'comfort' },zimmCatalog,table.tiers,[],receiptCosts,0,false,shared);
const premium = priceTableRows({ ...standard, productId: 'premium' },zimmCatalog,table.tiers,[],receiptCosts,0,false,shared);
assert.ok(comfort[0].unitPrice != null && premium[0].unitPrice != null);
assert.ok(Math.abs(premium[0].unitCost! - comfort[0].unitCost! - 7) < 1e-9);
assert.ok(Math.abs(premium[9].unitCost! - comfort[9].unitCost! - 6.4) < 1e-9);
assert.ok(Math.abs(premium[49].unitCost! - comfort[49].unitCost! - 4.4) < 1e-9);
const conflicting = { ...catalog, entries: [...catalog.entries, { ...catalog.entries[1], id: 'duplicate' }] };
assert.equal(calculate(profile, conflicting)[0].unitPrice, null);
const increasing = { ...catalog, entries: catalog.entries.map(entry => entry.id === 'cost10' ? { ...entry, cost: 100 } : entry) };
assert.equal(calculate(profile, increasing)[9].progressionIssue, true);
assert.equal(calculate(profile, increasing)[9].unitPrice, null);
for (const invalid of [
  { ...table, tiers: [{ from: 2, margin: .5 }] },
  { ...table, tiers: [{ from: 1, margin: .2 }, { from: 3, margin: .4 }] },
  { ...table, profiles: [{ ...profile, packaging: -1 }] },
  { ...table, profiles: [profile, profile] },
  { ...table, fulfillment: { ...table.fulfillment, bagCapacity: 0 } },
  { ...table, fulfillment: { ...transparent, tag: -1 } },
  { ...table, fulfillment: { ...transparent, tagPin: -1 } },
  { ...table, fixedCosts: { ...shared, taxRate: .9 } },
]) assert.throws(() => validatePriceTable(invalid));
console.log('PASS pricing table: supplier tiers, bags, flyers, stickers, proportional DTF, separate freight and validation.');
