import assert from 'node:assert/strict';
import { rackColors, rackMedia, rackPhotos, rackSlot } from '../src/lib/virtualRackCatalog';
import type { Product } from '../src/types/product';

const product = {
  id: 'shirt-1', name: 'Camiseta estampada', productType: 'tshirt',
  images: ['https://example.com/preto-frente.jpg'],
  colors: [{ name: 'Preto', hex: '#111111' }, { name: 'Branco', hex: '#ffffff' }],
  colorVariants: [
    { name: 'Preto', hex: '#111111', images: ['https://example.com/preto-frente.jpg'] },
    { name: 'Branco', hex: '#ffffff', images: ['https://example.com/branco-frente.jpg'] },
  ],
  mockups: [
    { id: 'a', url: 'https://example.com/preto-frente.jpg', colorName: 'Preto', type: 'frontal', order: 0 },
    { id: 'b', url: 'https://example.com/preto-costas.jpg', colorName: 'Preto', type: 'traseira', order: 1 },
    { id: 'c', url: 'https://example.com/branco-frente.jpg', colorName: 'Branco', type: 'frontal', order: 0 },
  ],
} as Product;

assert.equal(rackSlot(product), 'top');
assert.deepEqual(rackColors(product).map(color => color.name), ['Preto', 'Branco']);
assert.deepEqual(rackMedia(product, 'Preto'), {
  front: 'https://example.com/preto-frente.jpg', back: 'https://example.com/preto-costas.jpg',
});
assert.deepEqual(rackMedia(product, 'Branco'), {
  front: 'https://example.com/branco-frente.jpg', back: null,
});
assert.deepEqual(rackPhotos(product, 'Branco'), ['https://example.com/branco-frente.jpg']);
assert.ok(rackPhotos(product, 'Preto').includes('https://example.com/preto-costas.jpg'));
assert.equal(rackMedia({ ...product, colorVariants: [], mockups: [], images: ['https://example.com/preto-frente.jpg', 'https://example.com/preto-costas.jpg'] }, 'Branco').front, null);
assert.equal(rackMedia({ ...product, mockups: [], images: ['/product-visuals/oversized-front-v1.webp'] }, '').front, null);
assert.equal(rackSlot({ ...product, productType: 'kit' }), null);
console.log('Virtual rack catalog media and color isolation: OK');
