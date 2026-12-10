import { dtfCost, type Catalog, type Entry } from './pricingWorkbench';

export type PriceTier = { from: number; margin: number };
export type PriceProfile = {
  productId: string; name: string; supplier: string;
  purchaseCost: number | null; labor: number | null; packaging: number | null;
  consumables: number | null; overhead: number | null; inboundFreight: number | null; outboundFreight: number | null;
  setup: number | null; paymentFee: number | null; taxRate: number | null;
};
export type PriceTableConfig = { tiers: PriceTier[]; profiles: PriceProfile[] };
export type QuickPrint = { id: string; width: number | null; height: number | null; perPiece: number };
export type PriceRow = { quantity: number; unitCost: number | null; unitPrice: number | null; total: number | null; margin: number; issues: string[]; progressionIssue: boolean };

// Starting proposal only: no costs are assumed and the owner can edit every tier.
export const DEFAULT_PRICE_TIERS: PriceTier[] = [
  { from: 1, margin: .5 }, { from: 3, margin: .45 }, { from: 6, margin: .4 },
  { from: 11, margin: .35 }, { from: 21, margin: .3 },
];
export const emptyPriceTable = (): PriceTableConfig => ({ tiers: DEFAULT_PRICE_TIERS.map(tier => ({ ...tier })), profiles: [] });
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
  const ids = new Set<string>();
  for (const p of data.profiles) {
    if (!p || typeof p.productId !== 'string' || !/^[a-zA-Z0-9:_-]{1,100}$/.test(p.productId) || ids.has(p.productId) || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 200 || typeof p.supplier !== 'string' || p.supplier.length > 150) throw new Error('Produto da tabela inválido ou duplicado.');
    ids.add(p.productId);
    for (const key of ['purchaseCost','labor','packaging','consumables','overhead','inboundFreight','outboundFreight','setup','paymentFee','taxRate'] as const) if (!validMoney(p[key])) throw new Error(`Custo inválido em ${p.name}: ${key}.`);
    if (p.paymentFee != null && p.paymentFee >= .9 || p.taxRate != null && p.taxRate >= .9) throw new Error('Taxa deve ser menor que 90%.');
    if (p.paymentFee != null && p.taxRate != null && sorted.some(tier => tier.margin + p.paymentFee! + p.taxRate! >= 1)) throw new Error('Margem e taxas somadas precisam ser menores que 100%.');
  }
}

export function priceTableRows(profile: PriceProfile, catalog: Catalog, tiers: PriceTier[], prints: QuickPrint[]): PriceRow[] {
  const sorted = [...tiers].sort((a, b) => a.from - b.from);
  const product = catalog.entries.find(e => e.id === profile.productId && e.kind === 'product');
  let previousPrice: number | null = null;
  return Array.from({ length: 50 }, (_, index) => {
    const quantity = index + 1, issues: string[] = [];
    const margin = [...sorted].reverse().find(t => quantity >= t.from)?.margin ?? 0;
    const quotes = catalog.entries.filter(e => e.active && e.kind === 'price' && product && e.product === product.name && e.supplier === product.supplier && !e.line && !e.color && !e.size && (e.minQty || 1) <= quantity);
    const highest = Math.max(0, ...quotes.map(e => e.minQty || 1));
    const candidates = quotes.filter(e => (e.minQty || 1) === highest);
    const garment = profile.purchaseCost ?? (candidates.length === 1 ? candidates[0].cost : null);
    if (garment == null) issues.push(candidates.length > 1 ? 'Cotações conflitantes' : 'Custo da peça');
    const perUnitFields = ['labor','packaging','consumables','overhead'] as const;
    const perOrderFields = ['inboundFreight','outboundFreight','setup'] as const;
    const labels: Record<string, string> = { labor: 'Mão de obra', packaging: 'Embalagem', consumables: 'Insumos', overhead: 'Despesa operacional', inboundFreight: 'Frete da compra', outboundFreight: 'Frete da entrega', setup: 'Preparação do pedido' };
    for (const key of [...perUnitFields, ...perOrderFields]) if (profile[key] == null) issues.push(labels[key]);
    const fee = profile.paymentFee ?? catalog.rules.fee;
    if (fee == null) issues.push('Taxa de pagamento');
    if (profile.taxRate == null) issues.push('Impostos/taxas fiscais');
    if (fee != null && profile.taxRate != null && fee + profile.taxRate + margin >= 1) issues.push('Margem e taxas incompatíveis');
    const printCosts = prints.map((print, i) => {
      if (!Number.isInteger(print.perPiece) || print.perPiece < 1 || print.perPiece > 100 || !print.width || !print.height || print.width <= 0 || print.height <= 0) { issues.push(`Medidas/quantidade da estampa ${i + 1}`); return null; }
      const fitted = dtfCost(print.width, print.height, catalog.rules);
      if (!fitted) { issues.push(`DTF da estampa ${i + 1}: confira folha, custo e encaixe`); return null; }
      return fitted.unitCost * print.perPiece;
    });
    const unitCost = issues.length ? null : garment! + perUnitFields.reduce((sum, key) => sum + profile[key]!, 0)
      + perOrderFields.reduce((sum, key) => sum + profile[key]!, 0) / quantity
      + printCosts.reduce<number>((sum, cost) => sum + cost!, 0);
    const proposedPrice = unitCost == null ? null : Math.ceil((unitCost / (1 - margin - fee! - profile.taxRate!) - 1e-9) * 100) / 100;
    const progressionIssue = proposedPrice != null && previousPrice != null && proposedPrice > previousPrice;
    if (progressionIssue) issues.push('Preço unitário aumentou: revise a cotação ou as faixas');
    const unitPrice = progressionIssue ? null : proposedPrice;
    if (unitPrice != null) previousPrice = unitPrice;
    return { quantity, unitCost, unitPrice, total: unitPrice == null ? null : Math.round(unitPrice * quantity * 100) / 100, margin, issues, progressionIssue };
  });
}
