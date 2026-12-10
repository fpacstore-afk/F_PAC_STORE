import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { authenticatedFetch, parseApiJson } from '../../lib/api';
import { type Catalog, type Entry, emptyCatalog, money, normalize } from '../../../shared/pricingWorkbench';
import { emptyFulfillment, emptyPriceTable, newPriceProfile, priceTableRows, supplierQuoteName, validatePriceTable, type PriceProfile, type PriceTableConfig, type QuickPrint } from '../../../shared/priceTable';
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

export default function PriceTableCenter() {
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog());
  const [table, setTable] = useState<PriceTableConfig>(emptyPriceTable());
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState(''), [search, setSearch] = useState(''), [supplier, setSupplier] = useState(''), [status, setStatus] = useState('all');
  const [quantity, setQuantity] = useState(1), [prints, setPrints] = useState<QuickPrint[]>([]), [mode, setMode] = useState<'consult' | 'costs'>('consult');
  const [deliveryChoice, setDeliveryChoice] = useState(''), [manualDelivery, setManualDelivery] = useState<number | null>(null);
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
      setCatalog(catalogData.catalog || emptyCatalog());
      setTable({ ...emptyPriceTable(), ...(tableData.table || {}), fulfillment: { ...emptyFulfillment(), ...(tableData.table?.fulfillment || {}) } });
      setVersion(tableData.version || 0); setDirty(false);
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
  useEffect(() => { if (products.length && !products.some(product => product.id === selectedId)) setSelectedId(products[0].id); }, [products, selectedId]);
  const selected = products.find(product => product.id === selectedId);
  const profile = selected && (table.profiles.find(item => item.productId === selected.id) || newPriceProfile(selected));
  const deliveryCharge = deliveryChoice === 'pickup' ? 0 : deliveryChoice === 'manual' ? manualDelivery
    : deliveryChoice === 'other-joinville' ? DEFAULT_SHIPPING_PRICE : deliveryChoice ? JOINVILLE_NEIGHBORHOOD_TIERS[deliveryChoice] ?? null : null;
  const rows = useMemo(() => profile ? priceTableRows(profile, catalog, table.tiers, prints, table.fulfillment, deliveryCharge, deliveryChoice === 'pickup') : [], [profile, catalog, table.tiers, table.fulfillment, prints, deliveryCharge, deliveryChoice]);
  const chosen = rows[quantity - 1];
  const suppliers = [...new Set(products.map(product => product.supplier || 'Sem fornecedor'))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const filtered = products.filter(product => {
    if (supplier && (product.supplier || 'Sem fornecedor') !== supplier) return false;
    if (!normalize(`${product.name} ${supplierQuoteName(product)} ${product.code || ''}`).includes(normalize(search))) return false;
    if (status === 'all') return true;
    const item = table.profiles.find(profile => profile.productId === product.id) || newPriceProfile(product);
    const ready = priceTableRows(item, catalog, table.tiers, prints, table.fulfillment, deliveryCharge, deliveryChoice === 'pickup')[0].unitPrice != null;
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
  return <section className="ptc" aria-label="Tabela de preços">
    <header className="ptc-hero"><div><span>TABELA DE PREÇOS · CONSULTA INTERNA</span><h1>Orçamento de 1 a 50 peças</h1><p>Cadastre os custos uma vez. Na consulta, informe só a quantidade e as medidas das estampas.</p></div><div className="ptc-hero-actions"><button type="button" onClick={() => setMode('consult')} aria-pressed={mode === 'consult'}>Consultar preços</button><button type="button" onClick={() => setMode('costs')} aria-pressed={mode === 'costs'}>Custos e pirâmide</button></div></header>
    {loading && <p role="status" className="ptc-alert">Carregando produtos e custos...</p>}
    {error && <p role="alert" className="ptc-alert ptc-error">{error}</p>}
    {notice && <p role="status" className="ptc-alert">{notice}</p>}
    {dirty && <p role="status" className="ptc-alert">Você tem custos ou faixas ainda não salvos. Os valores abaixo são uma prévia desta edição.</p>}
    {!loading && <><div className="ptc-filters"><label>Pesquisa rápida<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Produto ou fornecedor" /></label><label>Fornecedor<select value={supplier} onChange={e => setSupplier(e.target.value)}><option value="">Todos</option>{suppliers.map(name => <option key={name}>{name}</option>)}</select></label><label>Situação<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">Todos</option><option value="ready">Com preço calculado</option><option value="pending">Custos pendentes</option></select></label><span>{filtered.length} produto(s)</span></div>
      <div className="ptc-layout"><aside className="ptc-products" aria-label="Produtos para orçamento">{filtered.map(product => <button type="button" key={product.id} aria-current={selectedId === product.id ? 'true' : undefined} onClick={() => setSelectedId(product.id)}><strong>{product.name}</strong><small>{supplierQuoteName(product) || 'Fornecedor não informado'} {product.code ? `· ${product.code}` : ''}</small></button>)}{!filtered.length && <p>Nenhum produto encontrado.</p>}</aside>
        <div className="ptc-main">{selected && profile ? <><div className="ptc-heading"><div><small>{supplierQuoteName(selected) || 'Produto cadastrado na tabela'} {selected.code ? `· ${selected.code}` : ''}</small><h2>{profile.name}</h2></div><button type="button" onClick={() => setMode(mode === 'costs' ? 'consult' : 'costs')}>{mode === 'costs' ? 'Voltar à consulta' : 'Editar custos'}</button></div>
          {mode === 'costs' ? <><div className="ptc-card"><h3>Custos do produto</h3><p>Campos vazios ficam pendentes. Digite 0 quando o custo não se aplica. A compra da peça pode vir da cotação por quantidade em Preços & orçamentos.</p><div className="ptc-cost-grid">{costFields.map(field => <label key={field.key}><span>{field.label}</span><input type="number" min="0" step="0.01" value={profile[field.key] ?? ''} onChange={e => updateProfile({ [field.key]: parseMoney(e.target.value) })} placeholder={field.key === 'purchaseCost' ? 'Cotação cadastrada' : 'Preencher'} /><small>{field.hint}</small></label>)}<label><span>Taxa de pagamento (%)</span><input type="number" min="0" max="89" step="0.01" value={profile.paymentFee == null ? '' : Math.round(profile.paymentFee * 10000) / 100} onChange={e => updateProfile({ paymentFee: parseMoney(e.target.value) == null ? null : parseMoney(e.target.value)! / 100 })} placeholder={catalog.rules.fee == null ? 'Preencher' : `Padrão: ${Math.round(catalog.rules.fee * 100)}%`} /><small>Vazio usa a taxa cadastrada em Preços & orçamentos.</small></label><label><span>Impostos e taxas fiscais (%)</span><input type="number" min="0" max="89" step="0.01" value={profile.taxRate == null ? '' : Math.round(profile.taxRate * 10000) / 100} onChange={e => updateProfile({ taxRate: parseMoney(e.target.value) == null ? null : parseMoney(e.target.value)! / 100 })} placeholder="Preencher ou 0" /><small>Percentual sobre a venda; confirme conforme seu enquadramento.</small></label></div></div>
            <div className="ptc-card">
              <h3>Materiais de cada pedido</h3>
              <p>Uma sacola comporta até 3 produtos. Cada produto recebe saco transparente, tag, etiqueta de tamanho, pino, panfleto e adesivo. Uma embalagem específica substitui somente saco + tag + etiqueta + pino.</p>
              <div className="ptc-cost-grid">
                {([['bag','Sacola · por unidade'],['transparentBag','Saco transparente · por produto'],['tag','Tag · por produto'],['sizeLabel','Etiqueta de tamanho · por produto'],['tagPin','Pino da tag · por produto'],['flyer','Panfleto · por produto'],['sticker','Adesivo · por produto']] as const).map(([key,label]) =>
                  <label key={key}><span>{label}</span><input type="number" min="0" step="0.00001" value={table.fulfillment?.[key] ?? ''} onChange={e => updateFulfillment({ [key]: parseMoney(e.target.value) })} placeholder="Custo a informar" /></label>)}
                <label><span>Capacidade da sacola (produtos)</span><input type="number" min="1" max="100" step="1" value={table.fulfillment?.bagCapacity ?? 3} onChange={e => updateFulfillment({ bagCapacity: Number(e.target.value) })} /></label>
              </div>
            </div>
            <div className="ptc-card"><h3>Pirâmide de margens</h3><p>Início de cada faixa. A margem é sobre o preço de venda após taxas e impostos. Faixas maiores precisam ter margem igual ou menor.</p><div className="ptc-tiers">{table.tiers.map((tier, index) => <div key={index}><label>De <input type="number" min="1" max="50" step="1" value={tier.from} onChange={e => { const tiers = [...table.tiers]; tiers[index] = { ...tier, from: Number(e.target.value) }; setTable(current => ({ ...current, tiers })); setDirty(true); }} /> peças</label><label>Margem <input type="number" min="0" max="89" step="0.01" value={Math.round(tier.margin * 10000) / 100} onChange={e => { const tiers = [...table.tiers]; tiers[index] = { ...tier, margin: Number(e.target.value) / 100 }; setTable(current => ({ ...current, tiers })); setDirty(true); }} />%</label><button type="button" disabled={table.tiers.length === 1} onClick={() => { setTable(current => ({ ...current, tiers: current.tiers.filter((_, i) => i !== index) })); setDirty(true); }}>Remover</button></div>)}</div><button type="button" onClick={() => { setTable(current => ({ ...current, tiers: [...current.tiers, { from: 50, margin: .25 }] })); setDirty(true); }}>+ Faixa</button></div>
            <div className="ptc-card"><h3>Produto fora dos cadastros?</h3><div className="ptc-inline"><input aria-label="Nome do novo produto" placeholder="Nome do produto" value={customName} onChange={e => setCustomName(e.target.value)} /><input aria-label="Fornecedor do novo produto" placeholder="Fornecedor" value={customSupplier} onChange={e => setCustomSupplier(e.target.value)} /><button type="button" onClick={addCustom}>Adicionar</button></div><p>Cadastros de produto e cotações existentes aparecem automaticamente. <Link to="/gestao?tab=pricing">Revisar cotações e DTF</Link></p></div><div className="ptc-actions"><button type="button" className="ptc-primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Salvando...' : 'Salvar custos e faixas'}</button><span>{dirty ? 'Alterações ainda não salvas' : `Versão salva ${version}`}</span></div></>
          : <>
            <div className="ptc-card">
              <h3>Consulta rápida</h3>
              <div className="ptc-inline">
                <label>Quantidade de peças<input type="number" min="1" max="50" step="1" value={quantity} onChange={e => setQuantity(Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 1))))} /></label>
                <label>Entrega<select value={deliveryChoice} onChange={e => setDeliveryChoice(e.target.value)}>
                  <option value="">Selecione o bairro ou retirada</option>
                  <option value="pickup">Retirada · R$ 0,00</option>
                  {Object.keys(JOINVILLE_NEIGHBORHOOD_TIERS).map(name => <option key={name} value={name}>{name} · {money(JOINVILLE_NEIGHBORHOOD_TIERS[name])}</option>)}
                  <option value="other-joinville">Outro bairro de Joinville · {money(DEFAULT_SHIPPING_PRICE)}</option>
                  <option value="manual">Outro destino · informar frete</option>
                </select></label>
                {deliveryChoice === 'manual' && <label>Frete cobrado do cliente (R$)<input type="number" min="0" step="0.01" value={manualDelivery ?? ''} onChange={e => setManualDelivery(parseMoney(e.target.value))} /></label>}
                <button type="button" onClick={() => setPrints(current => [...current, { id: crypto.randomUUID(), width: null, height: null, perPiece: 1 }])}>+ Estampa</button>
              </div>
              {prints.map((print, index) => <div className="ptc-print" key={print.id}>
                <strong>Estampa {index + 1}</strong>
                <label>Largura (cm)<input type="number" min="0.1" step="0.1" value={print.width ?? ''} onChange={e => setPrints(current => current.map(p => p.id === print.id ? { ...p, width: parseMoney(e.target.value) } : p))} /></label>
                <label>Altura (cm)<input type="number" min="0.1" step="0.1" value={print.height ?? ''} onChange={e => setPrints(current => current.map(p => p.id === print.id ? { ...p, height: parseMoney(e.target.value) } : p))} /></label>
                <label>Por peça<input type="number" min="1" step="1" value={print.perPiece} onChange={e => setPrints(current => current.map(p => p.id === print.id ? { ...p, perPiece: Number(e.target.value) } : p))} /></label>
                <button type="button" onClick={() => setPrints(current => current.filter(p => p.id !== print.id))} aria-label={'Remover estampa ' + (index + 1)}>Remover</button>
              </div>)}
              <small>DTF proporcional à área de cada estampa e à faixa por metragem estimada. A compra da folha inteira não é cobrada em uma única arte. O frete desta tabela é cobrado em qualquer quantidade; a promoção da loja não se aplica.</small>
            </div>
            <div className="ptc-summary">
              <div><small>Produto / peça · {quantity} peça(s)</small><strong>{money(chosen?.unitPrice)}</strong></div>
              <div><small>DTF / peça</small><strong>{money(chosen?.dtfUnitCost)}</strong></div>
              <div><small>Frete cobrado</small><strong>{money(deliveryCharge)}</strong></div>
              <div><small>Total para o cliente</small><strong>{money(chosen?.total)}</strong></div>
            </div>
            {chosen?.issues.length ? <div role="status" className="ptc-alert ptc-error">Confira: {chosen.issues.join(' · ')}. {chosen.progressionIssue && 'A pirâmide precisa de ajuste para manter o preço progressivo.'}</div> : <p className="ptc-alert">Valor calculado para consulta interna; confira disponibilidade, tributos e condições antes de enviar ao cliente.</p>}
            {chosen?.notes.length ? <p className="ptc-alert">{chosen.notes.join(' · ')}.</p> : null}
            <div className="ptc-card">
              <h3>Tabela progressiva · 1 a 50 peças</h3>
              <p>Produto e entrega separados. A cobrança de frete por bairro vale em todas as quantidades desta tabela.</p>
              <div className="ptc-scroll"><table><thead><tr><th>Peças</th><th>Faixa de margem</th><th>Custo / peça</th><th>Venda / peça</th><th>Produtos</th><th>Entrega</th><th>Total cliente</th><th>Situação</th></tr></thead><tbody>
                {rows.map(row => <tr key={row.quantity} className={row.quantity === quantity ? 'ptc-selected' : ''} onClick={() => setQuantity(row.quantity)}>
                  <td>{row.quantity}</td><td>{Math.round(row.margin * 100)}%</td><td>{money(row.unitCost)}</td><td><strong>{money(row.unitPrice)}</strong></td><td>{money(row.productTotal)}</td><td>{money(deliveryCharge)}</td><td>{money(row.total)}</td><td>{row.issues.length ? row.issues.join(', ') : 'Pronto'}</td>
                </tr>)}
              </tbody></table></div>
            </div>
          </>
          }</> : <div className="ptc-card"><h2>Cadastre um produto para começar</h2><p>O catálogo de Preços & orçamentos ainda não contém produtos ativos.</p><button type="button" onClick={() => setMode('costs')}>Abrir cadastro de custos</button></div>}</div></div>
      {mode === 'costs' && !selected && <div className="ptc-card"><h3>Adicionar produto</h3><div className="ptc-inline"><input aria-label="Nome do novo produto" value={customName} placeholder="Nome" onChange={e => setCustomName(e.target.value)} /><input aria-label="Fornecedor do novo produto" value={customSupplier} placeholder="Fornecedor" onChange={e => setCustomSupplier(e.target.value)} /><button type="button" onClick={addCustom}>Adicionar</button></div></div>}
    </>}
  </section>;
}
