import { garmentFamily, isDryFitGarment } from './garmentModels';
import { STOCK_FAMILIES, stockFamily } from './stockFamilies';

/** Inventory-only grouping: one physical product belongs to exactly one filter. */
export const INVENTORY_PRODUCT_FAMILIES = [
  ...STOCK_FAMILIES.slice(0, 2),
  { id: 'dry_fit', label: 'Camisa Dry Fit' },
  ...STOCK_FAMILIES.slice(2),
];

export function inventoryProductFamily(product: any): string | null {
  const family = stockFamily(product);
  if (isDryFitGarment(product) && (family === 'tradicional' || (!family && garmentFamily(product) === 'traditional'))) return 'dry_fit';
  return family;
}
