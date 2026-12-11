import { EditableNumberInput } from '../EditableNumberInput';
import React, { useEffect, useMemo, useState } from 'react';
import { authenticatedFetch, parseApiJson } from '../../lib/api';
import { type Catalog, type Entry, emptyCatalog, money, normalize, validateCatalog } from '../../../shared/pricingWorkbench';
import { emptyFixedCosts, emptyFulfillment, emptyPriceTable, newPriceProfile, priceTableRows, quoteProductLabel, quoteProductLine, shiftedPriceTiers, supplierQuoteName, updateLegacyPriceTiers, validatePriceTable, type FixedCosts, type PriceProfile, type PriceTableConfig, type QuickPrint } from '../../../shared/priceTable';
import { JOINVILLE_NEIGHBORHOOD_TIERS, DEFAULT_SHIPPING_PRICE } from '../../data/shipping';
import './priceTableCenter.css';

const costFields: { key: keyof PriceProfile; label: string; hint: string }[] = [
  { key: 'purchaseCost', label: 'Compra da peça', hint: 'Por peça; vazio usa a cotação do fornecedor cadastrada' },
  { key: 'labor', label: 'Mão de obra', hint: 'Por peça, incluindo aplicação' },
  { key: 'packaging', label: 'Embalagem total específica', hint: 'Opcional. Vazio usa saco transparente + tag + etiqueta de tamanho + pino abaixo. Se preencher, substitui a soma desses quatro itens.' },
  { key: 'consumables', label: 'Insumos', hint: 'Por peça' },
  { key: 'overhead', label: 'Despesa operacional', hint: 'Rateio de custos fixos por peça' },
  { key: 'inboundFreight', label: 'Frete da compra', hint: 'Por pedido; dividido entre as peças' },
  { key: 'outboundFreight', label: 'Custo real da entrega', hint: 'Por pedido, separado do valor cobrado ao cliente. Vazio = ainda desconhecido.' },
  { key: 'setup', label: 'Preparação', hint: 'Custo fixo por pedido, dividido entre as peças' },
];
const parseMoney = (value: string) => value.trim() === '' ? null : Number(value.replace(',', '.'));
const blankPrint = (): QuickPrint => ({ id: crypto.randomUUID(), width: null, height: null, perPiece: 1 });
const fixedCostFields: { key: keyof FixedCosts; label: string; hint: string }[] = [
  { key: 'labor', label: 'Mão de obra · por peça', hint: 'R$ 5 por produto' },
  { key: 'consumables', label: 'Outros insumos · por peça', hint: 'Não inclui os materiais detalhados abaixo' },
  { key: 'overhead', label: 'Despesas operacionais · por peça', hint: 'Rateio fixo, se houver' },
  { key: 'inboundFreight', label: 'Frete da compra · por pedido', hint: 'Separado do frete cobrado ao cliente' },
  { key: 'setup', label: 'Preparação · por pedido', hint: 'Rateado pela quantidade' },
  { key: 'taxRate', label: 'Impostos/taxas fiscais (%)', hint: 'Percentual informado para esta tabela' },
];

export default function PriceTableCenter({ embedded = false }: { embedded?: boolean }) {
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog());
  const [table, setTable] = useState<PriceTableConfig>(emptyPriceTable());
  const [version, setVersion] = useState(0);
  const [catalogVersion, setCatalogVersion] = useState(0), [catalogDirty, setCatalogDirty] = useState(false);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState(''), [search, setSearch] = useState(''), [supplier, setSupplier] = useState(''), [status, setStatus] = useState('all');
  const [quantity, setQuantity] = useState(1), [prints, setPrints] = useState<QuickPrint[]>([blankPrint()]), [marginShift, setMarginShift] = useState(0), [mode, setMode] = useState<'consult' | 'costs'>('consult');
  const [deliveryChoice, setDeliveryChoice] = useState('manual'), [manualDelivery, setManualDelivery] = useState<number | null>(null);
  const [customName, setCustomName] = useState(''), [customSupplier, setCustomSupplier] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try {
      const [catalogResponse, tableResponse] = await Promise.all([
        authenticatedFetch('/api/admin/pricing-workbench/catalog'),
        authenticatedFetch('/api/admin/pricing-workbench/table'),
      ]);
      const [catalogData, tableData] = await Promise.all([parseApiJson<any>(catalogResponse), parseApiJson<any>(tableResponse)]);
      if (!catalogResponse.ok || !tableResponse.ok) throw new Error(catalogData.error || tableData.error || 'Não foi possível carregar a tabela.');
      setCatalog(catalogData.catalog || emptyCatalog()); setCatalogVersion(catalogData.version || 0); setCatalogDirty(false);
      const saved = tableData.table || emptyPriceTable();
      const tiers = updateLegacyPriceTiers(saved.tiers || emptyPriceTable().tiers);
      const next = { ...emptyPriceTable(), ...saved, tiers, fulfillment: { ...emptyFulfillment(), ...(saved.fulfillment || {}) }, fixedCosts: { ...emptyFixedCosts(), ...(saved.fixedCosts || {}) } };
      let nextVersion = tableData.version || 0;
      if (tiers !== saved.tiers) {
        const migration = await authenticatedFetch('/api/admin/pricing-workbench/table', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ table: next, expectedVersion: nextVersion }) });
        const migrated = await parseApiJson<any>(migration);
        if (!migration.ok) throw new Error(migrated.error || 'A margem mudou em outra sessão. Recarregue a página.');
        nextVersion = migrated.version;
      }
      setTable(next); setVersion(nextVersion); setDirty(false);
    } catch (cause: any) { setError(cause.message || 'Falha ao carregar custos.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const products = useMemo(() => {
    const byId = new Map<string, Pick<Entry, 'id' | 'name' | 'supplier' | 'code'>>();
    catalog.entries.filter(entry => entry.kind === 'product' && entry.active).forEach(entry => byId.set(entry.id, entry));
    table.profiles.forEach(profile => { if (!byId.has(profile.productId)) byId.set(profile.productId, { id: profile.productId, name: profile.name, supplier: profile.supplier }); });
    return [...byId.values()].sort((a, b) => `${a.name} ${a.supplier}`.localeCompare(`${b.name} ${b.supplier}`, 'pt-BR'));
  }, [catalog, table.profiles]);
  useEffect(() => {
    if (!products.length || products.some(product => product.id === selectedId)) return;
    const ready = products.find(product => {
      const item = table.profiles.find(profile => profile.productId === product.id) || newPriceProfile(product);
      return priceTableRows(item, catalog, table.tiers, [], table.fulfillment, 0, false, table.fixedCosts)[0].unitPrice != null;
    });
    setSelectedId((ready || products[0]).id);
  }, [products, selectedId, table, catalog]);
  const selected = products.find(product => product.id === selectedId);
  const profile = selected && (table.profiles.find(item => item.productId === selected.id) || newPriceProfile(selected));
  const activePrints = useMemo(() => prints.filter(print => print.width != null || print.height != null), [prints]);
  const effectiveTiers = useMemo(() => shiftedPriceTiers(table.tiers, marginShift), [table.tiers, marginShift]);
  const currentTier = [...effectiveTiers].sort((a, b) => b.from - a.from).find(tier => quantity >= tier.from);
  const baseTier = [...table.tiers].sort((a, b) => b.from - a.from).find(tier => quantity >= tier.from);
  const deliveryCharge = deliveryChoice === 'pickup' ? 0 : deliveryChoice === 'manual' ? manualDelivery
    : deliveryChoice === 'other-joinville' ? DEFAULT_SHIPPING_PRICE : deliveryChoice ? JOINVILLE_NEIGHBORHOOD_TIERS[deliveryChoice] ?? null : null;
  const rows = useMemo(() => profile ? priceTableRows(profile, catalog, effectiveTiers, activePrints, table.fulfillment, deliveryCharge, deliveryChoice === 'pickup', table.fixedCosts) : [], [profile, catalog, effectiveTiers, table.fulfillment, table.fixedCosts, activePrints, deliveryCharge, deliveryChoice]);
  const chosen = rows[quantity - 1];
  const suppliers = [...new Set(products.map(product => product.supplier || 'Sem fornecedor'))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const filtered = products.filter(product => {
    if (supplier && (product.supplier || 'Sem fornecedor') !== supplier) return false;
    if (!normalize(`${product.name} ${supplierQuoteName(product)} ${product.code || ''}`).includes(normalize(search))) return false;
    if (status === 'all') return true;
    const item = table.profiles.find(profile => profile.productId === product.id) || newPriceProfile(product);
    const ready = priceTableRows(item, catalog, effectiveTiers, activePrints, table.fulfillment, deliveryCharge, deliveryChoice === 'pickup', table.fixedCosts)[0].unitPrice != null;
    return status === 'ready' ? ready : !ready;
  });

  const updateProfile = (change: Partial<PriceProfile>) => {
    if (!profile) return;
    const next = { ...profile, ...change };
    setTable(current => ({ ...current, profiles: [...current.profiles.filter(item => item.productId !== next.productId), next] }));
    setDirty(true); setNotice('');
  };
  const updateFulfillment = (change: Partial<NonNullable<PriceTableConfig['fulfillment']>>) => {
    setTable(current => ({ ...current, fulfillment: { ...emptyFulfillment(), ...current.fulfillment, ...change } }));
    setDirty(true); setNotice('');
  };
  const updateFixedCosts = (change: Partial<FixedCosts>) => {
    setTable(current => ({ ...current, fixedCosts: { ...emptyFixedCosts(), ...current.fixedCosts, ...change } }));
    setDirty(true); setNotice('');
  };
  const save = async () => {
    setError(''); setNotice('');
    try {
      validatePriceTable(table);
      setBusy(true);
      const response = await authenticatedFetch('/api/admin/pricing-workbench/table', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ table, expectedVersion: version }) });
      const result = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar.');
      setVersion(result.version); setDirty(false); setNotice('Custos e faixas salvos para todas as consultas.');
    } catch (cause: any) { setError(cause.message || 'Confira os valores e tente novamente.'); }
    finally { setBusy(false); }
  };
  const addCustom = () => {
    if (!customName.trim()) { setError('Informe o nome do produto.'); return; }
    const product = { id: `custom:${crypto.randomUUID()}`, name: customName.trim(), supplier: customSupplier.trim() };
    const next = newPriceProfile(product);
    setTable(current => ({ ...current, profiles: [...current.profiles, next] }));
    setSelectedId(product.id); setCustomName(''); setCustomSupplier(''); setDirty(true); setMode('costs'); setError('');
  };
  const selectedPrices = selected ? catalog.entries.filter(entry => entry.kind === 'price' && entry.active && entry.product === selected.name && ((entry.supplier === selected.supplier && (entry.line || '') === quoteProductLine(selected)) || (entry.supplier === supplierQuoteName(selected) && !entry.line))).sort((a, b) => (a.minQty || 1) - (b.minQty || 1)) : [];
  const updateCatalogEntry = (id: string, change: Partial<Entry>) => { setCatalog(current => ({ ...current, entries: current.entries.map(entry => entry.id === id ? { ...entry, ...change } : entry) })); setCatalogDirty(true); };
  const updateCatalogRule = (key: keyof Catalog['rules'], value: number | null) => { setCatalog(current => ({ ...current, rules: { ...current.rules, [key]: value } })); setCatalogDirty(true); };
  const saveCatalog = async () => {
    setError(''); setNotice('');
    try {
      validateCatalog(catalog); setBusy(true);
      const response = await authenticatedFetch('/api/admin/pricing-workbench/catalog', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ catalog, expectedVersion: catalogVersion }) });
      const result = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar os custos de fornecedores.');
      setCatalogVersion(result.version); setCatalogDirty(false); setNotice('Cotações e DTF salvos. A consulta já usa os novos custos.');
    } catch (cause: any) { setError(cause.message || 'Confira os custos e tente novamente.'); }
    finally { setBusy(false); }
  };
  return <section className={`ptc${embedded ? ' ptc-embedded' : ''}`} aria-label="Tabela de preços">
    <header className="ptc-hero"><div><span>TABELA DE PREÇOS · CONSULTA INTERNA</span><h1>{embedded ? 'Consulta rápida de preços' : 'Orçamento de 1 a 50 peças'}</h1><p>Escolha o produto, informe a quantidade, as estampas e o frete para ver o valor do cliente.</p></div><div className="ptc-hero-actions"><button type="button" onClick={() => setMode(mode === 'costs' ? 'consult' : 'costs')}>{mode === 'costs' ? 'Voltar à consulta' : 'Custos fixos e ajustes'}</button></div></header>
    {loading && <p role="status" className="ptc-alert">Carregando produtos e custos...</p>}
    {error && <p role="alert" className="ptc-alert ptc-error">{error}</p>}
    {notice && <p role="status" className="ptc-alert">{notice}</p>}
    {(dirty || catalogDirty) && <p role="status" className="ptc-alert">Você tem custos ou faixas ainda não salvos. Os valores abaixo são uma prévia desta edição.</p>}
    {!loading && <>{mode === 'consult' ? <div className="ptc-quick-controls">
      <label>Produto / fornecedor<select value={selectedId} onChange={e => setSelectedId(e.target.value)}>{products.map(product => <option key={product.id} value={product.id}>{quoteProductLabel(product)}</option>)}</select></label>
      <label>Quantidade<EditableNumberInput type="number" min="1" max="50" step="1" value={quantity} onChange={e => setQuantity(Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 1))))} /></label>
      <label>Frete ao cliente (R$)<EditableNumberInput type="number" min="0" step="0.01" inputMode="decimal" value={deliveryChoice === 'pickup' ? 0 : deliveryChoice === 'manual' ? manualDelivery ?? '' : deliveryCharge ?? ''} onChange={e => { setDeliveryChoice('manual'); setManualDelivery(parseMoney(e.target.value)); }} placeholder="Digite 0 para retirada" /></label>
      <label>Margem de lucro (%)<EditableNumberInput type="number" min="0" max="89" step="0.01" inputMode="decimal" value={currentTier ? Math.round(currentTier.margin * 10000) / 100 : ''} onChange={e => { const value = parseMoney(e.target.value); if (value != null && baseTier) setMarginShift(Math.max(0, Math.min(89, value)) / 100 - baseTier.margin); }} /></label>
      <small className="ptc-margin-help">Margem da faixa de {baseTier?.from ?? 1}+ peças. Ao ajustar, a diferença acompanha a pirâmide neste orçamento. <button type="button" disabled={!marginShift} onClick={() => setMarginShift(0)}>Restaurar margem padrão</button></small>
    </div> : <div className="ptc-filters"><label>Pesquisar produto<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Produto ou fornecedor" /></label><label>Fornecedor<select value={supplier} onChange={e => setSupplier(e.target.value)}><option value="">Todos</option>{suppliers.map(name => <option key={name}>{name}</option>)}</select></label><label>Situação<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">Todos</option><option value="ready">Com preço calculado</option><option value="pending">Custos pendentes</option></select></label><span>{filtered.length} produto(s)</span></div>}
      <div className={`ptc-layout${mode === 'consult' ? ' ptc-layout-consult' : ''}`}>{mode === 'costs' && <aside className="ptc-products" aria-label="Produtos para orçamento">{filtered.map(product => <button type="button" key={product.id} aria-current={selectedId === product.id ? 'true' : undefined} onClick={() => setSelectedId(product.id)}><strong>{product.name}</strong><small>{supplierQuoteName(product) || 'Fornecedor não informado'}</small></button>)}{!filtered.length && <p>Nenhum produto encontrado.</p>}</aside>}
        <div className="ptc-main">{selected && profile ? <>{mode === 'costs' && <div className="ptc-heading"><div><small>{supplierQuoteName(selected) || 'Produto cadastrado na tabela'}</small><h2>{profile.name}</h2></div><button type="button" onClick={() => setMode('consult')}>Voltar à consulta</button></div>}
          {mode === 'costs' ? <><div className="ptc-card"><h3>Custos fixos de todos os produtos</h3><p>Os valores aqui valem para todos os produtos. Um valor específico no cadastro do produto substitui o padrão. O frete ao cliente é digitado na consulta rápida.</p><div className="ptc-cost-grid">{fixedCostFields.map(field => <label key={field.key}><span>{field.label}</span><EditableNumberInput type="number" min="0" max={field.key === 'taxRate' ? '89' : undefined} step="0.01" value={field.key === 'taxRate' ? table.fixedCosts?.taxRate == null ? '' : Math.round(table.fixedCosts.taxRate * 10000) / 100 : table.fixedCosts?.[field.key] ?? ''} onChange={e => updateFixedCosts({ [field.key]: field.key === 'taxRate' && parseMoney(e.target.value) != null ? parseMoney(e.target.value)! / 100 : parseMoney(e.target.value) })} placeholder="Informe 0 se não se aplica" /><small>{field.hint}</small></label>)}</div></div><div className="ptc-card"><h3>Custos específicos do produto</h3><p>Preencha apenas para substituir o padrão. O custo da peça usa a cotação do fornecedor quando está vazio.</p><div className="ptc-cost-grid">{costFields.map(field => <label key={field.key}><span>{field.label}</span><EditableNumberInput type="number" min="0" step="0.01" value={profile[field.key] ?? ''} onChange={e => updateProfile({ [field.key]: parseMoney(e.target.value) })} placeholder={field.key === 'purchaseCost' ? 'Cotação cadastrada' : field.key in emptyFixedCosts() && table.fixedCosts?.[field.key as keyof FixedCosts] != null ? `Padrão: ${money(table.fixedCosts[field.key as keyof FixedCosts])}` : 'Preencher'} /><small>{field.hint}</small></label>)}<label><span>Taxa de pagamento (%)</span><EditableNumberInput type="number" min="0" max="89" step="0.01" value={profile.paymentFee == null ? '' : Math.round(profile.paymentFee * 10000) / 100} onChange={e => updateProfile({ paymentFee: parseMoney(e.target.value) == null ? null : parseMoney(e.target.value)! / 100 })} placeholder={catalog.rules.fee == null ? 'Preencher' : `Padrão: ${Math.round(catalog.rules.fee * 100)}%`} /><small>Vazio usa a taxa cadastrada na seção de fornecedores e DTF.</small></label><label><span>Impostos e taxas fiscais (%)</span><EditableNumberInput type="number" min="0" max="89" step="0.01" value={profile.taxRate == null ? '' : Math.round(profile.taxRate * 10000) / 100} onChange={e => updateProfile({ taxRate: parseMoney(e.target.value) == null ? null : parseMoney(e.target.value)! / 100 })} placeholder={table.fixedCosts?.taxRate == null ? 'Padrão não informado' : `Padrão: ${Math.round(table.fixedCosts.taxRate * 100)}%`} /><small>Vazio usa o padrão acima; confirme conforme seu enquadramento.</small></label></div></div>
            <div className="ptc-card"><details><summary>Fornecedores e DTF</summary><p>Atualize os custos das faixas de compra deste produto e o custo da folha DTF usado nos orçamentos. Estes cadastros são separados dos custos fixos.</p>
              <div className="ptc-cost-grid">
                {selectedPrices.map(entry => <div key={entry.id}><label><span>Fornecedor · a partir de quantas peças?</span><EditableNumberInput type="number" min="1" step="1" value={entry.minQty ?? 1} onChange={event => updateCatalogEntry(entry.id, { minQty: Number(event.target.value) })} /></label><label><span>Custo da peça (R$)</span><EditableNumberInput type="number" min="0" step="0.01" value={entry.cost ?? ''} onChange={event => updateCatalogEntry(entry.id, { cost: parseMoney(event.target.value) })} placeholder="Custo a informar" /></label></div>)}
                {([['sheetWidth', 'Largura da folha DTF (cm)'], ['sheetHeight', 'Altura da folha DTF (cm)'], ['sheetCost', 'Custo da folha DTF (R$)'], ['gap', 'Intervalo entre estampas (cm)']] as const).map(([key, label]) => <label key={key}><span>{label}</span><EditableNumberInput type="number" min="0" step="0.01" value={catalog.rules[key] ?? ''} onChange={event => updateCatalogRule(key, parseMoney(event.target.value))} /></label>)}
                <label><span>Taxa de pagamento padrão (%)</span><EditableNumberInput type="number" min="0" max="89" step="0.01" value={catalog.rules.fee == null ? '' : Math.round(catalog.rules.fee * 10000) / 100} onChange={event => { const fee = parseMoney(event.target.value); updateCatalogRule('fee', fee == null ? null : fee / 100); }} /></label>
              </div>
              <button type="button" onClick={() => { if (!selected) return; const entry: Entry = { id: crypto.randomUUID(), kind: 'price', name: selected.name, product: selected.name, supplier: selected.supplier, line: quoteProductLine(selected), minQty: 1, cost: null, status: 'Preencher', active: true, source: { kind: 'app' } }; setCatalog(current => ({ ...current, entries: [...current.entries, entry] })); setCatalogDirty(true); }}>+ Faixa de compra</button>
              <h4>Faixas de custo DTF por metragem</h4>
              <div className="ptc-cost-grid">{(catalog.rules.dtfTiers || []).map((tier, index) => <div key={index}><label><span>A partir de quantos metros?</span><EditableNumberInput type="number" min="1" step="1" value={tier.minMeters} onChange={event => { const tiers = [...(catalog.rules.dtfTiers || [])]; tiers[index] = { ...tier, minMeters: Number(event.target.value) }; setCatalog(current => ({ ...current, rules: { ...current.rules, dtfTiers: tiers } })); setCatalogDirty(true); }} /></label><label><span>Preço por metro (R$)</span><EditableNumberInput type="number" min="0" step="0.01" value={tier.pricePerMeter ?? ''} onChange={event => { const tiers = [...(catalog.rules.dtfTiers || [])]; tiers[index] = { ...tier, pricePerMeter: parseMoney(event.target.value) }; setCatalog(current => ({ ...current, rules: { ...current.rules, dtfTiers: tiers } })); setCatalogDirty(true); }} /></label><button type="button" onClick={() => { setCatalog(current => ({ ...current, rules: { ...current.rules, dtfTiers: (current.rules.dtfTiers || []).filter((_, i) => i !== index) } })); setCatalogDirty(true); }}>Remover faixa</button></div>)}</div>
              <button type="button" onClick={() => { setCatalog(current => ({ ...current, rules: { ...current.rules, dtfTiers: [...(current.rules.dtfTiers || []), { minMeters: 1, pricePerMeter: null }] } })); setCatalogDirty(true); }}>+ Faixa DTF</button>
              <button type="button" className="ptc-primary" disabled={busy || !catalogDirty} onClick={() => void saveCatalog()}>{busy ? 'Salvando...' : 'Salvar fornecedores e DTF'}</button>
            </details></div>
            <div className="ptc-card">
              <h3>Materiais de cada pedido</h3>
              <p>Uma sacola comporta até 3 produtos. Cada produto recebe saco transparente, tag, etiqueta de tamanho, pino, panfleto e adesivo. Uma embalagem específica substitui somente saco + tag + etiqueta + pino.</p>
              <div className="ptc-cost-grid">
                {([['bag','Sacola · por unidade'],['transparentBag','Saco transparente · por produto'],['tag','Tag · por produto'],['sizeLabel','Etiqueta de tamanho · por produto'],['tagPin','Pino da tag · por produto'],['flyer','Panfleto · por produto'],['sticker','Adesivo · por produto']] as const).map(([key,label]) =>
                  <label key={key}><span>{label}</span><EditableNumberInput type="number" min="0" step="0.00001" value={table.fulfillment?.[key] ?? ''} onChange={e => updateFulfillment({ [key]: parseMoney(e.target.value) })} placeholder="Custo a informar" /></label>)}
                <label><span>Capacidade da sacola (produtos)</span><EditableNumberInput type="number" min="1" max="100" step="1" value={table.fulfillment?.bagCapacity ?? 3} onChange={e => updateFulfillment({ bagCapacity: Number(e.target.value) })} /></label>
              </div>
            </div>
            <div className="ptc-card"><h3>Pirâmide de margens</h3><p>Início de cada faixa. A margem é sobre o preço de venda após taxas e impostos. Faixas maiores precisam ter margem igual ou menor.</p><div className="ptc-tiers">{table.tiers.map((tier, index) => <div key={index}><label>De <EditableNumberInput type="number" min="1" max="50" step="1" value={tier.from} onChange={e => { const tiers = [...table.tiers]; tiers[index] = { ...tier, from: Number(e.target.value) }; setTable(current => ({ ...current, tiers })); setDirty(true); }} /> peças</label><label>Margem <EditableNumberInput type="number" min="0" max="89" step="0.01" value={Math.round(tier.margin * 10000) / 100} onChange={e => { const tiers = [...table.tiers]; tiers[index] = { ...tier, margin: Number(e.target.value) / 100 }; setTable(current => ({ ...current, tiers })); setDirty(true); }} />%</label><button type="button" disabled={table.tiers.length === 1} onClick={() => { setTable(current => ({ ...current, tiers: current.tiers.filter((_, i) => i !== index) })); setDirty(true); }}>Remover</button></div>)}</div><button type="button" disabled={table.tiers.some(tier => tier.from === 50)} onClick={() => { setTable(current => ({ ...current, tiers: [...current.tiers, { from: Math.max(...current.tiers.map(tier => tier.from)) + 1, margin: Math.min(...current.tiers.map(tier => tier.margin)) }] })); setDirty(true); }}>+ Faixa</button></div>
            <div className="ptc-card"><h3>Produto fora dos cadastros?</h3><div className="ptc-inline"><input aria-label="Nome do novo produto" placeholder="Nome do produto" value={customName} onChange={e => setCustomName(e.target.value)} /><input aria-label="Fornecedor do novo produto" placeholder="Fornecedor" value={customSupplier} onChange={e => setCustomSupplier(e.target.value)} /><button type="button" onClick={addCustom}>Adicionar</button></div><p>Cadastros de produto e cotações existentes aparecem automaticamente.</p></div><div className="ptc-actions"><button type="button" className="ptc-primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Salvando...' : 'Salvar custos e faixas'}</button><span>{dirty ? 'Alterações ainda não salvas' : `Versão salva ${version}`}</span></div></>
          : <>
            <div className="ptc-card ptc-optional">
              <details><summary>Frete por bairro</summary>
                <label>Entrega<select value={deliveryChoice} onChange={e => setDeliveryChoice(e.target.value)}>
                  <option value="manual">Frete digitado acima</option>
                  <option value="pickup">Retirada · R$ 0,00</option>
                  {Object.keys(JOINVILLE_NEIGHBORHOOD_TIERS).map(name => <option key={name} value={name}>{name} · {money(JOINVILLE_NEIGHBORHOOD_TIERS[name])}</option>)}
                  <option value="other-joinville">Outro bairro de Joinville · {money(DEFAULT_SHIPPING_PRICE)}</option>
                </select></label>
              </details>
            </div>
            <div className="ptc-card ptc-artwork"><div className="ptc-artwork-title"><div><h3>Estampas</h3><small>Deixe as medidas vazias para produto sem estampa. A quantidade é por produto.</small></div><button type="button" onClick={() => setPrints(current => [...current, blankPrint()])}>+ Outra estampa</button></div>
              {prints.map((print, index) => <div className="ptc-print" key={print.id}>
                <strong>Estampa {index + 1}</strong>
                <label>Quantidade por peça<EditableNumberInput type="number" min="1" max="100" step="1" value={print.perPiece} onChange={e => setPrints(current => current.map(p => p.id === print.id ? { ...p, perPiece: Number(e.target.value) } : p))} /></label>
                <label>Largura (cm)<EditableNumberInput type="number" min="0.1" step="0.1" inputMode="decimal" value={print.width ?? ''} onChange={e => setPrints(current => current.map(p => p.id === print.id ? { ...p, width: parseMoney(e.target.value) } : p))} placeholder="cm" /></label>
                <label>Altura (cm)<EditableNumberInput type="number" min="0.1" step="0.1" inputMode="decimal" value={print.height ?? ''} onChange={e => setPrints(current => current.map(p => p.id === print.id ? { ...p, height: parseMoney(e.target.value) } : p))} placeholder="cm" /></label>
                <button type="button" onClick={() => setPrints(current => current.length === 1 ? [blankPrint()] : current.filter(p => p.id !== print.id))} aria-label={'Limpar estampa ' + (index + 1)}>Limpar</button>
              </div>)}
              <small>DTF proporcional à área utilizada. A folha inteira não é cobrada em uma única estampa.</small>
            </div>
            <div className="ptc-summary">
              <div><small>Valor por peça · {quantity} unidade(s)</small><strong>{money(chosen?.unitPrice)}</strong></div>
              <div><small>Frete ao cliente</small><strong>{money(deliveryCharge)}</strong></div>
              <div className="ptc-total"><small>Total para o cliente</small><strong>{money(chosen?.total)}</strong></div>
            </div>
            {activePrints.length > 0 && <p className="ptc-print-cost">DTF proporcional por peça: <strong>{money(chosen?.dtfUnitCost)}</strong></p>}
            <button type="button" className="ptc-copy" disabled={chosen?.total == null} onClick={async () => {
              if (!chosen?.total || !selected) return;
              const stampText = activePrints.length ? ` Estampas: ${activePrints.map(print => `${print.perPiece} de ${print.width} × ${print.height} cm por peça`).join('; ')}.` : '';
              const message = `${quantity} × ${selected.name}: ${money(chosen.unitPrice)} por peça. Produtos: ${money(chosen.productTotal)}. Frete: ${money(deliveryCharge)}. Total: ${money(chosen.total)}.${stampText}`;
              try { await navigator.clipboard.writeText(message); setNotice('Valor copiado para enviar ao cliente.'); }
              catch { setError('Não foi possível copiar automaticamente.'); }
            }}>Copiar valor para o cliente</button>
            {chosen?.issues.length ? <div role="status" className="ptc-alert ptc-error">Confira: {chosen.issues.join(' · ')}. {chosen.progressionIssue && 'A pirâmide precisa de ajuste para manter o preço progressivo.'}</div> : <p className="ptc-alert">Valor calculado para consulta interna; confira disponibilidade, tributos e condições antes de enviar ao cliente.</p>}
            {chosen?.notes.length ? <p className="ptc-alert">{chosen.notes.join(' · ')}.</p> : null}
            <div className="ptc-card">
              <h3>Tabela progressiva · 1 a 50 peças</h3>
              <p>Produto e entrega separados. A cobrança de frete por bairro vale em todas as quantidades desta tabela.</p>
              <div className="ptc-scroll"><table><thead><tr><th>Peças</th><th>Valor / peça</th><th>Produtos</th><th>Total com frete</th></tr></thead><tbody>
                {rows.map(row => <tr key={row.quantity} className={row.quantity === quantity ? 'ptc-selected' : ''} onClick={() => setQuantity(row.quantity)}>
                  <td>{row.quantity}</td><td><strong>{money(row.unitPrice)}</strong></td><td>{money(row.productTotal)}</td><td>{money(row.total)}</td>
                </tr>)}
              </tbody></table></div>
            </div>
          </>
          }</> : <div className="ptc-card"><h2>Cadastre um produto para começar</h2><p>O catálogo de Preços & orçamentos ainda não contém produtos ativos.</p><button type="button" onClick={() => setMode('costs')}>Abrir cadastro de custos</button></div>}</div></div>
      {mode === 'costs' && !selected && <div className="ptc-card"><h3>Adicionar produto</h3><div className="ptc-inline"><input aria-label="Nome do novo produto" value={customName} placeholder="Nome" onChange={e => setCustomName(e.target.value)} /><input aria-label="Fornecedor do novo produto" value={customSupplier} placeholder="Fornecedor" onChange={e => setCustomSupplier(e.target.value)} /><button type="button" onClick={addCustom}>Adicionar</button></div></div>}
    </>}
  </section>;
}
