export type InventoryAuditRow = {
  productSlug: string;
  productName: string;
  productCode: string;
  baseModel: string;
  variantKey: string;
  color: string;
  size: string;
  systemQuantity: number;
  countVerified: boolean;
  reservedQuantity: number;
  stockType: 'plain' | 'printed';
  stockFamily?: string;
  collar?: string;
  supplier?: string;
};

export type InventoryAuditFilters = {
  stockType: 'all' | 'plain' | 'printed';
  search: string;
  productSlug: string;
  baseModel: string;
  color: string;
  size: string;
  situation: 'all' | 'positive' | 'zero' | 'reserved' | 'unverified' | 'counted' | 'uncounted' | 'difference';
  sortBy: 'product' | 'product-desc' | 'size' | 'color' | 'stock-asc' | 'stock-desc' | 'difference' | 'uncounted';
  supplier?: string;
  stockFamily?: string;
  collar?: string;
};

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const letterSizes = ['RN', 'PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'G1', 'G2', 'G3', 'G4', 'G5'];
const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-‐‑–]+/g, ' ').replace(/\s+/g, ' ').trim();
export function inventoryColorLabel(value: string) {
  const key = normalized(value);
  if (['azul', 'marinho', 'azul marinho', 'azulmarinho'].includes(key)) return 'Azul Marinho';
  if (key === 'off white' || key === 'offwhite') return 'Off-white';
  if (key === 'verde' || key === 'verde militar') return 'Verde militar';
  if (key === 'marrom' || key === 'marrom cafe') return 'Marrom café';
  if (key === 'preta') return 'Preto';
  if (key === 'branca') return 'Branco';
  const name = value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  return name ? name[0].toLocaleUpperCase('pt-BR') + name.slice(1) : 'Sem cor';
}

/** Hide only empty duplicate navy rows. Stock-bearing aliases always remain countable. */
export function uniqueNavyInventoryVariants<T extends { color?: string; size?: string; physicalQuantity?: number; stock?: number; reservedQuantity?: number; reserved?: number }>(variants: Record<string, T>, preserveKey: (key: string) => boolean = () => false): Array<[string, T]> {
  const entries = Object.entries(variants);
  const groups = new Map<string, Array<[string, T]>>();
  for (const [key, value] of entries) {
    const split = key.lastIndexOf('_');
    const color = value?.color || (split >= 0 ? key.slice(0, split) : key);
    if (inventoryColorLabel(color) !== 'Azul Marinho') continue;
    const size = String(value?.size || (split >= 0 ? key.slice(split + 1) : '')).trim().toUpperCase();
    const group = groups.get(size) || [];
    group.push([key, value]);
    groups.set(size, group);
  }
  const hidden = new Set<string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const stockBearing = group.filter(([, value]) => {
      const physical = Number(value.physicalQuantity ?? value.stock ?? 0), reserved = Number(value.reservedQuantity ?? value.reserved ?? 0);
      return !Number.isFinite(physical) || !Number.isFinite(reserved) || physical !== 0 || reserved !== 0;
    });
    // Two nonzero buckets may represent distinct pieces; never collapse them silently.
    const preferred = stockBearing[0] || [...group].sort(([left], [right]) => {
      const rank = (key: string) => /^Azul Marinho_/i.test(key) ? 0 : /^Azul-marinho_/i.test(key) ? 1 : /^Marinho_/i.test(key) ? 2 : 3;
      return rank(left) - rank(right);
    })[0];
    for (const [key] of group) {
      if (key === preferred[0] || preserveKey(key) || stockBearing.some(([stockKey]) => stockKey === key)) continue;
      hidden.add(key);
    }
  }
  return entries.filter(([key]) => !hidden.has(key));
}

/** Preserve each technical stock key while showing one navy choice when aliases are empty. */
export function uniqueNavyProductColors<T extends { name: string }>(colors: T[], availableByColor: (name: string) => number): T[] {
  const result: T[] = [];
  let navyIndex = -1;
  for (const color of colors) {
    if (inventoryColorLabel(color.name) !== 'Azul Marinho') { result.push(color); continue; }
    if (navyIndex < 0) { navyIndex = result.push(color) - 1; continue; }
    const current = result[navyIndex];
    const previousStock = availableByColor(current.name), nextStock = availableByColor(color.name);
    if (previousStock > 0 && nextStock > 0) { result.push(color); continue; }
    if (nextStock > previousStock || (nextStock === previousStock && color.name === 'Azul Marinho' && current.name !== 'Azul Marinho')) result[navyIndex] = color;
  }
  return result;
}

export const inventoryCountKey = (row: Pick<InventoryAuditRow, 'productSlug' | 'variantKey'>) => `${row.productSlug}:${row.variantKey}`;
export const hasInventoryCount = (row: InventoryAuditRow, counts: Record<string, string>) => (counts[inventoryCountKey(row)] ?? '').trim() !== '';

export function compareInventorySizes(left: string, right: string): number {
  const a = left.trim().toUpperCase();
  const b = right.trim().toUpperCase();
  const aIndex = letterSizes.indexOf(a);
  const bIndex = letterSizes.indexOf(b);
  if (aIndex >= 0 && bIndex >= 0) return aIndex - bIndex;
  if (aIndex >= 0) return -1;
  if (bIndex >= 0) return 1;
  return collator.compare(a, b);
}

export function selectInventoryRows<T extends InventoryAuditRow>(rows: T[], filters: InventoryAuditFilters, counts: Record<string, string>): T[] {
  const words = normalized(filters.search).split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (filters.stockFamily && row.stockFamily !== filters.stockFamily) return false;
    if (filters.supplier && row.supplier !== filters.supplier) return false;
    if (filters.collar && row.collar !== filters.collar) return false;
    if (filters.stockType !== 'all' && row.stockType !== filters.stockType) return false;
    if (filters.productSlug && row.productSlug !== filters.productSlug) return false;
    if (filters.baseModel && row.baseModel !== filters.baseModel) return false;
    if (filters.color && row.color !== filters.color) return false;
    if (filters.size && row.size !== filters.size) return false;
    if (words.length && !words.every(word => normalized([row.productName, row.productCode, row.baseModel, row.color, row.size, row.supplier || '', row.variantKey, row.productSlug].join(' ')).includes(word))) return false;
    const counted = hasInventoryCount(row, counts);
    switch (filters.situation) {
      case 'positive': return row.systemQuantity > 0;
      case 'zero': return row.systemQuantity === 0;
      case 'reserved': return row.reservedQuantity > 0;
      case 'unverified': return !row.countVerified;
      case 'counted': return counted;
      case 'uncounted': return !counted;
      case 'difference': return counted && Number(counts[inventoryCountKey(row)]) !== row.systemQuantity;
      default: return true;
    }
  }).sort((a, b) => {
    if (filters.sortBy === 'size') {
      const sizeDifference = compareInventorySizes(a.size, b.size);
      if (sizeDifference) return sizeDifference;
    }
    if (filters.sortBy === 'color') { const delta = collator.compare(a.color, b.color); if (delta) return delta; }
    if (filters.sortBy === 'stock-asc' || filters.sortBy === 'stock-desc') { const delta = a.systemQuantity - b.systemQuantity; if (delta) return filters.sortBy === 'stock-asc' ? delta : -delta; }
    if (filters.sortBy === 'uncounted') { const delta = Number(hasInventoryCount(a, counts)) - Number(hasInventoryCount(b, counts)); if (delta) return delta; }
    if (filters.sortBy === 'difference') {
      const magnitude = (row: T) => hasInventoryCount(row, counts) ? Math.abs(Number(counts[inventoryCountKey(row)]) - row.systemQuantity) : -1;
      const delta = magnitude(b) - magnitude(a); if (delta) return delta;
    }
    const byProduct = collator.compare(a.productName, b.productName);
    return (filters.sortBy === 'product-desc' ? -byProduct : byProduct)
      || collator.compare(a.productCode, b.productCode)
      || collator.compare(a.productSlug, b.productSlug)
      || collator.compare(a.color, b.color)
      || compareInventorySizes(a.size, b.size)
      || collator.compare(a.variantKey, b.variantKey);
  });
}
