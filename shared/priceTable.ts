import { dtfCost, type Catalog, type Entry } from './pricingWorkbench';
import { packDtf } from './dtfPacking';

export type PriceTier = { from: number; margin: number };
export type PriceProfile = {
  productId: string; name: string; supplier: string;
  purchaseCost: number | null; labor: number | null; packaging: number | null;
  consumables: number | null; overhead: number | null; inboundFreight: number | null; outboundFreight: number | null;
  setup: number | null; paymentFee: number | null; taxRate: number | null;
};
export type FulfillmentCosts = { bag: number | null; flyer: number | null; sticker: number | null; transparentBag?: number | null; tag?: number | null; sizeLabel?: number | null; tagPin?: number | null; bagCapacity: number };
export type FixedCosts = Pick<PriceProfile, 'labor' | 'consumables' | 'overhead' | 'inboundFreight' | 'setup' | 'taxRate'>;
export type PriceTableConfig = { tiers: PriceTier[]; profiles: PriceProfile[]; fulfillment?: FulfillmentCosts; fixedCosts?: FixedCosts };
export type QuickPrint = { id: string; width: number | null; height: number | null; perPiece: number };
export type PriceRow = { quantity: number; unitCost: number | null; unitPrice: number | null; productTotal: number | null; total: number | null; margin: number; dtfUnitCost: number | null; issues: string[]; notes: string[]; progressionIssue: boolean };

// Starting proposal only: no costs are assumed and the owner can edit every tier.
export const DEFAULT_PRICE_TIERS: PriceTier[] = [
  { from: 1, margin: .37 }, { from: 3, margin: .32 }, { from: 6, margin: .27 },
  { from: 11, margin: .22 }, { from: 21, margin: .17 },
];
/** Upgrade the original, unchanged 50% pyramid to the owner's 37% baseline. */
export function updateLegacyPriceTiers(tiers: PriceTier[]): PriceTier[] {
  const old = [50, 45, 40, 35, 30];
  if (tiers.length !== old.length || tiers.some((tier, index) => tier.from !== DEFAULT_PRICE_TIERS[index].from || Math.round(tier.margin * 100) !== old[index])) return tiers;
  return DEFAULT_PRICE_TIERS.map(tier => ({ ...tier }));
}
export const emptyFulfillment = (): FulfillmentCosts => ({ bag: null, flyer: null, sticker: null, transparentBag: null, tag: null, sizeLabel: null, tagPin: null, bagCapacity: 3 });
export const emptyFixedCosts = (): FixedCosts => ({ labor: null, consumables: null, overhead: null, inboundFreight: null, setup: null, taxRate: null });
export const emptyPriceTable = (): PriceTableConfig => ({ tiers: DEFAULT_PRICE_TIERS.map(tier => ({ ...tier })), profiles: [], fulfillment: emptyFulfillment(), fixedCosts: emptyFixedCosts() });
/** A quote-only margin change preserves the progressive relationship between tiers. */
export function shiftedPriceTiers(tiers: PriceTier[], shift: number): PriceTier[] {
  return tiers.map(tier => ({ ...tier, margin: Math.round(Math.max(0, Math.min(.89, tier.margin + shift)) * 10000) / 10000 }));
}
export const newPriceProfile = (product: Pick<Entry, 'id' | 'name' | 'supplier'>): PriceProfile => ({
  productId: product.id, name: product.name, supplier: product.supplier || '',
  purchaseCost: null, labor: null, packaging: null, consumables: null, overhead: null,
  inboundFreight: null, outboundFreight: null, setup: null, paymentFee: null, taxRate: null,
});
const validMoney = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000);

export function validatePriceTable(value: unknown): asserts value is PriceTableConfig {
  const data = value as PriceTableConfig;
  if (!data || !Array.isArray(data.tiers) || !Array.isArray(data.profiles) || !data.tiers.length || data.tiers.length > 20 || data.profiles.length > 500) throw new Error('Tabela de preços inválida.');
  const starts = new Set<number>();
  for (const tier of data.tiers) {
    if (!tier || !Number.isInteger(tier.from) || tier.from < 1 || tier.from > 50 || starts.has(tier.from) || typeof tier.margin !== 'number' || !Number.isFinite(tier.margin) || tier.margin < 0 || tier.margin >= .9) throw new Error('Faixas e margens inválidas.');
    starts.add(tier.from);
  }
  const sorted = [...data.tiers].sort((a, b) => a.from - b.from);
  if (sorted[0].from !== 1 || sorted.some((tier, i) => i > 0 && tier.margin > sorted[i - 1].margin)) throw new Error('A pirâmide deve começar em 1 peça e a margem não pode aumentar nas faixas maiores.');
  if (data.fulfillment != null) {
    if (!Number.isInteger(data.fulfillment.bagCapacity) || data.fulfillment.bagCapacity < 1 || data.fulfillment.bagCapacity > 100) throw new Error('Capacidade da sacola inválida.');
    for (const key of ['bag','flyer','sticker'] as const) if (!validMoney(data.fulfillment[key])) throw new Error(`Custo de ${key} inválido.`);
    for (const key of ['transparentBag','tag','sizeLabel','tagPin'] as const) if (data.fulfillment[key] !== undefined && !validMoney(data.fulfillment[key])) throw new Error(`Custo de ${key} inválido.`);
  }
  if (data.fixedCosts != null) {
    for (const key of ['labor','consumables','overhead','inboundFreight','setup','taxRate'] as const) if (!validMoney(data.fixedCosts[key])) throw new Error(`Custo fixo inválido: ${key}.`);
    if (data.fixedCosts.taxRate != null && data.fixedCosts.taxRate >= .9) throw new Error('Impostos devem ser menores que 90%.');
  }
  const ids = new Set<string>();
  for (const p of data.profiles) {
    if (!p || typeof p.productId !== 'string' || !/^[a-zA-Z0-9:_-]{1,100}$/.test(p.productId) || ids.has(p.productId) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 200 || typeof p.supplier !== 'string' || p.supplier.length > 150) throw new Error('Produto da tabela inválido ou duplicado.');
    ids.add(p.productId);
    for (const key of ['purchaseCost','labor','packaging','consumables','overhead','inboundFreight','outboundFreight','setup','paymentFee','taxRate'] as const) if (!validMoney(p[key])) throw new Error(`Custo inválido em ${p.name}: ${key}.`);
    if (p.paymentFee != null && p.paymentFee >= .9 || p.taxRate != null && p.taxRate >= .9) throw new Error('Taxa deve ser menor que 90%.');
    if (p.paymentFee != null && p.taxRate != null && sorted.some(tier => tier.margin + p.paymentFee! + p.taxRate! >= 1)) throw new Error('Margem e taxas somadas precisam ser menores que 100%.');
  }
}

/** The dated imported Zimm catalog has two 30.1 products sharing a display name. */
export function supplierQuoteName(product: Pick<Entry, 'name' | 'supplier' | 'code'>): string {
  if (product.name === 'Camiseta 30.1' && product.supplier === 'Zimm') {
    if (product.code === 'ZIM-001') return 'Zimm Comfort';
    if (product.code === 'ZIM-005') return 'Zimm Premium';
  }
  return product.supplier || '';
}

/** Short customer-facing selection label; keep supplier lines distinct without exposing SKU codes. */
export function quoteProductLabel(product: Pick<Entry, 'name' | 'supplier' | 'code'>): string {
  return `${product.name} · ${supplierQuoteName(product) || 'Fornecedor não informado'}`;
}

export function quoteProductLine(product: Pick<Entry, 'name' | 'supplier' | 'code'>): string {
  if (product.name === 'Camiseta 30.1' && product.supplier === 'Zimm') {
    if (product.code === 'ZIM-001') return 'Comfort';
    if (product.code === 'ZIM-005') return 'Premium';
  }
  return '';
}

export function proportionalDtf(prints: QuickPrint[], quantity: number, catalog: Catalog) {
  if (!prints.length) return { unitCost: 0, meters: 0, rate: null as number | null };
  const rules = catalog.rules, area = (rules.sheetWidth || 0) * (rules.sheetHeight || 0);
  if (!area || rules.sheetCost == null || rules.gap == null) return null;
  const rectangles = [];
  for (const print of prints) {
    if (!Number.isInteger(print.perPiece) || print.perPiece < 1 || print.perPiece > 100 || !dtfCost(print.width, print.height, rules)) return null;
    rectangles.push({ width: print.width!, height: print.height!, quantity: quantity * print.perPiece });
  }
  const packing = packDtf(rectangles, rules.sheetWidth!, rules.sheetHeight!, rules.gap);
  if (!packing) return null;
  const meters = Math.ceil(packing.sheets * rules.sheetHeight! / 100 - 1e-9);
  const baseRate = rules.sheetCost / (rules.sheetHeight! / 100);
  const tier = [...(rules.dtfTiers || [])].filter(t => meters >= t.minMeters).sort((a, b) => b.minMeters - a.minMeters)[0];
  const rate = tier?.pricePerMeter ?? baseRate;
  const sheetRate = rate * rules.sheetHeight! / 100;
  const unitCost = prints.reduce((sum, print) => sum + print.width! * print.height! * print.perPiece / area * sheetRate, 0);
  return { unitCost, meters, rate };
}

export function priceTableRows(input: PriceProfile, catalog: Catalog, tiers: PriceTier[], prints: QuickPrint[], fulfillment: FulfillmentCosts = emptyFulfillment(), deliveryCharge: number | null = 0, pickup = false, fixedCosts: FixedCosts = emptyFixedCosts()): PriceRow[] {
  const profile = { ...input, ...Object.fromEntries((['labor','consumables','overhead','inboundFreight','setup','taxRate'] as const).map(key => [key, input[key] ?? fixedCosts[key]])) } as PriceProfile;
  const sorted = [...tiers].sort((a, b) => a.from - b.from);
  const product = catalog.entries.find(e => e.id === profile.productId && e.kind === 'product');
  let previousPrice: number | null = null;
  return Array.from({ length: 50 }, (_, index) => {
    const quantity = index + 1, issues: string[] = [], notes: string[] = [];
    const margin = [...sorted].reverse().find(t => quantity >= t.from)?.margin ?? 0;
    const available = catalog.entries.filter(e => e.active && e.kind === 'price' && product && e.product === product.name && !e.color && !e.size && (e.minQty || 1) <= quantity);
    // Imported Zimm price lists store Comfort/Premium in `line`, while the product cards share a name.
    const structured = available.filter(e => e.supplier === product?.supplier && (e.line || '') === quoteProductLine(product!));
    const quotes = structured.length ? structured : available.filter(e => e.supplier === supplierQuoteName(product!) && !e.line);
    const highest = Math.max(0, ...quotes.map(e => e.minQty || 1));
    const candidates = quotes.filter(e => (e.minQty || 1) === highest);
    const garment = profile.purchaseCost ?? (candidates.length === 1 ? candidates[0].cost : null);
    if (garment == null) issues.push(candidates.length > 1 ? 'Cotações conflitantes' : 'Custo da peça');
    const perUnitFields = ['labor','packaging','consumables','overhead'] as const;
    const perOrderFields = ['inboundFreight','setup'] as const;
    const labels: Record<string, string> = { labor: 'Mão de obra', packaging: 'Embalagem', consumables: 'Insumos', overhead: 'Despesa operacional', inboundFreight: 'Frete da compra', setup: 'Preparação do pedido' };
    // A product-specific total replaces the four components; it never adds to them.
    const packagingCost = profile.packaging ?? (fulfillment.transparentBag != null && fulfillment.tag != null && fulfillment.sizeLabel != null && fulfillment.tagPin != null
      ? fulfillment.transparentBag + fulfillment.tag + fulfillment.sizeLabel + fulfillment.tagPin : null);
    for (const key of [...perUnitFields, ...perOrderFields]) if ((key === 'packaging' ? packagingCost : profile[key]) == null) issues.push(labels[key]);
    if (profile.packaging == null && packagingCost == null) for (const [key, label] of [['transparentBag','Saco transparente'],['tag','Tag'],['sizeLabel','Etiqueta de tamanho'],['tagPin','Pino da tag']] as const)
      if (fulfillment[key] == null) issues.push(label);
    for (const [key, label] of [['bag','Sacola'],['flyer','Panfleto'],['sticker','Adesivo']] as const) if (fulfillment[key] == null) issues.push(label);
    const fee = profile.paymentFee ?? catalog.rules.fee;
    if (fee == null) issues.push('Taxa de pagamento');
    if (profile.taxRate == null) issues.push('Impostos/taxas fiscais');
    if (fee != null && profile.taxRate != null && fee + profile.taxRate + margin >= 1) issues.push('Margem e taxas incompatíveis');
    const printCosts = proportionalDtf(prints, quantity, catalog);
    if (!printCosts) issues.push('DTF: confira medidas, custo, folha e encaixe');
    if (deliveryCharge == null) notes.push('Selecione a entrega para ver o total do cliente');
    if (deliveryCharge != null && !pickup && profile.outboundFreight == null) notes.push('Custo real da entrega não informado; lucro líquido do pedido pendente');
    const deliveryShortfall = !pickup && deliveryCharge != null && profile.outboundFreight != null && fee != null && profile.taxRate != null
      ? Math.max(0, profile.outboundFreight - deliveryCharge * (1 - fee - profile.taxRate)) : 0;
    const unitCost = issues.length ? null : garment! + perUnitFields.reduce((sum, key) => sum + (key === 'packaging' ? packagingCost! : profile[key]!), 0)
      + perOrderFields.reduce((sum, key) => sum + profile[key]!, 0) / quantity
      + (Math.ceil(quantity / fulfillment.bagCapacity) * fulfillment.bag! + deliveryShortfall) / quantity
      + fulfillment.flyer! + fulfillment.sticker! + printCosts!.unitCost;
    const proposedPrice = unitCost == null ? null : Math.ceil((unitCost / (1 - margin - fee! - profile.taxRate!) - 1e-9) * 100) / 100;
    const progressionIssue = proposedPrice != null && previousPrice != null && proposedPrice > previousPrice;
    const capped = progressionIssue ? previousPrice! : proposedPrice;
    const breakEven = unitCost == null || fee == null || profile.taxRate == null ? null : unitCost / (1 - fee - profile.taxRate);
    if (progressionIssue && breakEven != null && capped! < breakEven) issues.push('Cotação subiu acima do preço progressivo: revise o custo');
    else if (progressionIssue) notes.push('Preço por peça mantido para não aumentar com a quantidade; margem efetiva abaixo da meta desta faixa');
    const unitPrice = issues.length ? null : capped;
    if (unitPrice != null) previousPrice = unitPrice;
    const productTotal = unitPrice == null ? null : Math.round(unitPrice * quantity * 100) / 100;
    return { quantity, unitCost, unitPrice, productTotal, total: productTotal == null || deliveryCharge == null ? null : Math.round((productTotal + deliveryCharge) * 100) / 100, margin, dtfUnitCost: printCosts?.unitCost ?? null, issues, notes, progressionIssue };
  });
}
