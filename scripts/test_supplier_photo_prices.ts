import assert from 'node:assert/strict';
import { emptyCatalog, validateCatalog, type Entry } from '../shared/pricingWorkbench';
import { PHOTO_PRICES, photoPricePreview } from '../shared/supplierPhotoPrices';

const product = (name: string, supplier: string, code?: string): Entry => ({ id: code || `${supplier}-${name}`.replace(/[^a-zA-Z0-9_-]/g,'-'), kind:'product', name, supplier, code, active:true, status:'Confirmado', source:{kind:'app'} });
const catalog = emptyCatalog();
catalog.entries = PHOTO_PRICES.filter(p=>p.code !== 'DRY-ZIMM-140').map(p=>product(p.product,p.supplier,p.code));
catalog.entries.push({id:'old-suedine',kind:'price',name:'Camiseta Suedine Tiggas 1+',product:'Camiseta Suedine',supplier:'Tiggas',minQty:1,cost:39.9,active:true,status:'Confirmado',source:{kind:'sheet'}},
  {id:'restricted',kind:'price',name:'Cor especial',product:'Camiseta Suedine',supplier:'Tiggas',minQty:1,cost:99,active:true,status:'Confirmado',color:'Especial',source:{kind:'sheet'}});
const first = photoPricePreview(catalog);
validateCatalog(first.catalog);
assert.equal(first.catalog.entries.find(e=>e.id==='old-suedine')?.cost,55.9);
assert.equal(first.catalog.entries.find(e=>e.id==='restricted')?.cost,99);
assert.equal(first.catalog.entries.find(e=>e.id==='DRY-ZIMM-140')?.kind,'product');
assert.equal(first.catalog.entries.find(e=>e.kind==='price'&&e.product==='Linha Dry Fit'&&e.minQty===1000)?.cost,13.9);
assert.equal(first.catalog.entries.find(e=>e.kind==='price'&&e.product==='Oversized Suedine'&&e.supplier==='Tiggas'&&e.minQty===300)?.cost,26.9);
assert.equal(first.catalog.entries.find(e=>e.kind==='price'&&e.product==='Camiseta 30.1'&&e.supplier==='Zimm Comfort'&&e.minQty===1)?.cost,22.9);
assert.equal(first.catalog.entries.find(e=>e.kind==='price'&&e.product==='Boxy Feminina'&&e.supplier==='Tiggas'&&e.minQty===1000)?.cost,12.9);
assert.equal(first.catalog.entries.filter(e=>e.kind==='product'&&e.name==='Boxy Feminina'&&e.supplier==='Tiggas').length,1);
assert.equal(photoPricePreview(first.catalog).added,0);
assert.equal(photoPricePreview(first.catalog).changed,0);
console.log('PASS supplier photos: tier reconciliation, Dry Fit, source preservation and idempotency.');
