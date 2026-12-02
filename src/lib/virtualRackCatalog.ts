import type { Product } from '../types/product';
import { getProductGallery } from './productGallery';
import { getProductVisualKind } from './productPresentation';

export type RackSlot = 'top' | 'shorts' | 'cap';
export type RackCatalogProduct = Product;

const key = (value: unknown) => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isRealPhoto = (url: unknown): url is string => typeof url === 'string' && Boolean(url.trim()) && !/\/product-visuals\/|\/estampas\/logo-fpac/i.test(url);

export function rackPhotos(product: RackCatalogProduct, colorName: string): string[] {
  const specific = rackColors(product).length > 1 && Boolean(colorName);
  const matchingVariant = product.colorVariants?.find(item => key(item.name) === key(colorName));
  const matchingMockups = (product.mockups || []).filter(item => key(item.colorName) === key(colorName));
  const eligible = specific
    ? new Set([...(matchingVariant?.images || []), ...matchingMockups.map(item => item.url)].filter(isRealPhoto))
    : null;
  return [...new Set(getProductGallery(product, colorName).filter(url => isRealPhoto(url) && (!eligible || eligible.has(url))))];
}

export function rackSlot(product: RackCatalogProduct): RackSlot | null {
  const kind = getProductVisualKind(product);
  if (product.productType === 'kit' || product.productType === 'accessory' && kind !== 'cap') return null;
  return kind === 'shorts' ? 'shorts' : kind === 'cap' ? 'cap' : 'top';
}

export function rackColors(product: RackCatalogProduct): Array<{ name: string; hex: string }> {
  const colors = [...(product.colors || []), ...(product.colorVariants || [])]
    .filter(color => color && typeof color.name === 'string' && color.name.trim())
    .map(color => ({ name: color.name, hex: /^#[\da-f]{3,8}$/i.test(color.hex || '') ? color.hex : '#dedbd4' }));
  return colors.filter((color, index) => colors.findIndex(other => key(other.name) === key(color.name)) === index);
}

/** A rear image must be explicitly tagged. A second catalog photo is not necessarily a back view. */
export function rackMedia(product: RackCatalogProduct, colorName: string) {
  const mockups = (product.mockups || []).filter(item => isRealPhoto(item.url));
  const matching = mockups.filter(item => key(item.colorName) === key(colorName));
  const unassigned = mockups.filter(item => !item.colorName);
  const hasMultipleColors = rackColors(product).length > 1;
  const eligible = colorName && hasMultipleColors ? matching : [...matching, ...unassigned];
  const sorted = eligible.sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)) || (a.order || 0) - (b.order || 0));
  const back = sorted.find(item => item.type === 'traseira')?.url || null;
  const explicitFront = sorted.find(item => item.type === 'frontal')?.url;
  const gallery = getProductGallery(product, colorName).filter(isRealPhoto);
  const variant = product.colorVariants?.find(item => key(item.name) === key(colorName));
  const allowedColorPhotos = new Set([...(variant?.images || []), ...matching.map(item => item.url)].filter(isRealPhoto));
  const otherBacks = new Set(mockups.filter(item => item.type === 'traseira').map(item => item.url));
  const front = explicitFront || gallery.find(url => !otherBacks.has(url) &&
    (!colorName || !hasMultipleColors || allowedColorPhotos.has(url))) || null;
  return { front, back };
}
