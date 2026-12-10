import { type Catalog, type Entry } from './pricingWorkbench';

// Supplier photos supplied 2026-12-09. Thresholds are inclusive (10+ means 10 pieces).
export type PhotoPrice = { supplier: string; product: string; tier: [number, number][]; file: string; code?: string };
export const PHOTO_PRICES: PhotoPrice[] = [
  { supplier: 'Zimm', product: 'Linha Dry Fit', code: 'DRY-ZIMM-140', file: '1000050747.jpg', tier: [[1,22.90],[10,18.50],[50,16.50],[100,14.90],[500,14.50],[1000,13.90]] },
  { supplier: 'Zimm', product: 'Oversized Suedine', file: '1000050745.jpg', tier: [[1,37.90],[10,32.90],[50,27.90],[100,24.90],[500,24.50],[1000,23.90]] },
  { supplier: 'Zimm', product: 'Camiseta Oversized 30.1', file: '1000050743.jpg', tier: [[1,29.90],[10,24.90],[50,20.90],[100,18.90],[500,18.50],[1000,17.90]] },
  { supplier: 'Zimm', product: 'Camiseta Suedine', file: '1000050741.jpg', tier: [[1,32.90],[10,26.90],[50,24.90],[100,22.90],[500,22.50],[1000,21.90]] },
  { supplier: 'Zimm', product: 'Classic Texturizada', file: '1000050741.jpg', tier: [[1,32.90],[10,26.90],[50,24.90],[100,22.90],[500,22.50],[1000,21.90]] },
  { supplier: 'Zimm', product: 'Camiseta 30.1', code: 'ZIM-001', file: '1000050738.jpg', tier: [[1,22.90],[10,18.50],[50,16.50],[100,14.90],[500,14.50],[1000,13.90]] },
  { supplier: 'Zimm', product: 'Linha Regata', file: '1000050736.jpg', tier: [[1,20.90],[10,17.50],[50,14.50],[100,12.90],[500,12.50],[1000,11.90]] },
  { supplier: 'Tiggas', product: 'Oversized Suedine', file: '1000050735.jpg', tier: [[1,54.90],[10,31.90],[30,29.90],[50,28.90],[100,27.90],[300,26.90],[500,25.90],[1000,24.90]] },
  { supplier: 'Tiggas', product: 'Camiseta Suedine', file: '1000050734.jpg', tier: [[1,55.90],[10,31.90],[30,29.90],[50,28.90],[100,27.90],[300,26.90],[500,25.90],[1000,24.90]] },
  { supplier: 'Tiggas', product: 'Boxy Feminina', file: '1000050733.jpg', tier: [[1,24.90],[10,22.90],[30,19.90],[50,17.90],[100,16.90],[300,15.90],[500,13.90],[1000,12.90]] },
];

export function photoPricePreview(catalog: Catalog) {
  const missing = PHOTO_PRICES.filter(photo => photo.code !== 'DRY-ZIMM-140' && !catalog.entries.some(e => e.kind === 'product' && e.active && e.name === photo.product && e.supplier === photo.supplier && (!photo.code || e.code === photo.code)));
  if (missing.length) throw new Error(`Produto sem correspondência: ${missing.map(p => `${p.product} · ${p.supplier}`).join(', ')}.`);
  const entries = [...catalog.entries];
  let changed = 0, added = 0;
  const photoSource: Entry['source'] = { kind: 'app' };
  for (const photo of PHOTO_PRICES) {
    const variant = photo.code === 'ZIM-001' ? 'Zimm Comfort' : photo.supplier;
    if (photo.code === 'DRY-ZIMM-140' && !entries.some(e => e.kind === 'product' && e.id === photo.code)) {
      entries.push({ id: photo.code, kind: 'product', name: photo.product, supplier: photo.supplier, code: photo.code, category: 'Dry Fit', composition: '100% poliéster · tecido grão de arroz', weight: '140 g/m²', sizes: ['P','M','G','GG'], colors: ['Azul Marinho','Branco','Preto','Chumbo'], active: true, status: 'Conferir disponibilidade', date: '2026-12-09', notes: `Ficha de fornecedor enviada: ${photo.file}.`, source: photoSource }); added++;
    }
    const existing = entries.filter(e => e.kind === 'price' && e.active && e.product === photo.product && e.supplier === variant && !e.line && !e.color && !e.size);
    if (new Set(existing.map(e => e.minQty || 1)).size !== existing.length) throw new Error(`Cotações duplicadas em ${photo.product} · ${variant}. Resolva antes de atualizar.`);
    for (const [from,cost] of photo.tier) {
      const current = existing.find(e => (e.minQty || 1) === from);
      if (current) {
        if (current.cost !== cost) {
          const index = entries.findIndex(e => e.id === current.id);
          entries[index] = { ...current, cost, date: '2026-12-09', status: 'Conferir validade da cotação', source: photoSource, notes: `Preço da imagem enviada: ${photo.file}. ${current.notes || ''}`.trim() };
          changed++;
        }
      } else {
        entries.push({ id: `photo-20261209-${photo.code || `${photo.supplier}-${photo.product}`.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-${from}`, kind: 'price', name: `${photo.product} · ${variant} · ${from}+`, product: photo.product, supplier: variant, minQty: from, cost, active: true, status: 'Conferir validade da cotação', date: '2026-12-09', notes: `Preço da imagem enviada: ${photo.file}.`, source: photoSource });
        added++;
      }
    }
  }
  return { catalog: { ...catalog, entries }, changed, added };
}
