import { compareInventorySizes, inventoryColorLabel, hasInventoryCount, selectInventoryRows, type InventoryAuditFilters } from '../../shared/inventoryAuditView';
import { STOCK_FAMILIES, stockFamily, stockCollar, stockCollarLabel, stockFamilyDefinition } from '../../shared/stockFamilies';
import { authenticatedFetch, parseApiJson } from '../lib/api';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { ClipboardCheck, RefreshCw, Save, AlertTriangle, CheckCircle2, TrendingDown, TrendingUp, PackageSearch, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useFinancialPrivacy } from '../context/FinancialPrivacyContext';
import { usePrivateProductCosts } from '../hooks/usePrivateProductCosts';
import { db } from '../lib/firebase';
import { useInventory } from '../hooks/useInventory';
import { updateVariantStockInDb } from '../services/inventory/inventoryService';

type InventoryRow = {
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
  availableQuantity: number;
  unitCostCents: number | null;
  active: boolean;
  outsideColorChart: boolean;
  minimumQuantity: number;
  stockType: 'plain' | 'printed';
  stockFamily?: string;
  collar?: string;
  supplier?: string;
};

type StockMovement = { id: string; productSlug?: string; variantKey?: string; type?: string; quantity?: number; createdAt?: unknown; timestamp?: unknown; reason?: string; };

const numberOrZero = (value: string) => Math.max(0, Math.trunc(Number(value) || 0));

/** Monthly physical count. Adjustments use the canonical stock-movement API,
 * so every difference remains traceable in the inventory audit trail. */
export function InventoryAuditCenter({ operator = 'Administrador' }: { operator?: string }) {
  const { inventory, products, loading, error: inventoryError } = useInventory({ administrative: true });
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [reference, setReference] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()));
  const [filters, setFilters] = useState<InventoryAuditFilters>({ stockType: 'plain', search: '', productSlug: '', baseModel: '', color: '', size: '', situation: 'all', sortBy: 'product' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  useEffect(() => { setPage(1); }, [filters, pageSize]);
  const { stockType } = filters;
  const setStockType = (value: InventoryAuditFilters['stockType']) => setFilters(current => ({ ...current, stockType: value, productSlug: '', color: '', size: '', baseModel: '', stockFamily: '', collar: '', supplier: '' }));
  const [production, setProduction] = useState<any[]>([]);
  const [overviewError, setOverviewError] = useState('');
  const [latestCount, setLatestCount] = useState<any>(null);
  const [savingCount, setSavingCount] = useState(false);
  const [zeroOpen, setZeroOpen] = useState(false);
  const [zeroing, setZeroing] = useState(false);
  const [zeroLoading, setZeroLoading] = useState(false);
  const [zeroPreview, setZeroPreview] = useState<{ documents: number; variants: number; pieces: number; reserved: number; fingerprint: string } | null>(null);
  const [zeroError, setZeroError] = useState('');
  const [zeroCode, setZeroCode] = useState('');
  const [zeroConfirmation, setZeroConfirmation] = useState('');
  const [zeroPasswordConfigured, setZeroPasswordConfigured] = useState(true);
  const busy = useRef(false);
  const edits = useRef(new Map<string, { expectedPhysicalQuantity: number; idempotencyKey: string }>());
  const countRequest = useRef<{ signature: string; id: string } | null>(null);
  const { formatMoney } = useFinancialPrivacy();
  const { costsByProductId, loading: loadingCosts, error: costError } = usePrivateProductCosts();
  const [gradeError, setGradeError] = useState('');
  const [gradeAttempt, setGradeAttempt] = useState(0);
  const [preparingModels, setPreparingModels] = useState(false);
  const [pendingZimm, setPendingZimm] = useState<any>(null);
  const [pendingZimmError, setPendingZimmError] = useState('');
  const [applyingZimm, setApplyingZimm] = useState(false);
  useEffect(() => {
    let active = true;
    authenticatedFetch('/api/admin/garment-models/pending-zimm').then(async response => {
      const data = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(data.error || 'Prévia indisponível.');
      if (active) { setPendingZimm(data); setPendingZimmError(''); }
    }).catch(error => { if (active) setPendingZimmError(error.message || 'Prévia indisponível.'); });
    return () => { active = false; };
  }, [inventory]);

  const applyZimmCount = async () => {
    if (!pendingZimm || pendingZimm.conflicts.length || pendingZimm.alreadyApplied || applyingZimm) return;
    if (!window.confirm('Confirmar 14 peças como saldos físicos FINAIS nas bases Básica Comfort e Dry Fit Zimm? Histórico e outros produtos serão preservados.')) return;
    setApplyingZimm(true);
    try {
      const response = await authenticatedFetch('/api/admin/garment-models/pending-zimm', { method: 'POST' });
      const data = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a contagem.');
      setPendingZimm({ ...pendingZimm, ...data, alreadyApplied: true });
      toast.success(`${data.countedTotal} peças vinculadas em ${data.changedVariants} variações; movimentos registrados.`);
    } catch (error: any) { toast.error(error.message || 'Revise as bases e tente novamente.'); }
    finally { setApplyingZimm(false); }
  };
  const [movements, setMovements] = useState<StockMovement[]>([]);

  useEffect(() => onSnapshot(collection(db, 'stock_movements'), snapshot => {
    setMovements(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as StockMovement)));
  }, () => setMovements([])), []);

  useEffect(() => {
    let active = true;
    authenticatedFetch(`/api/admin/stock/inventory-overview?reference=${encodeURIComponent(reference)}`).then(async response => {
      const data = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(data.message || data.error);
      if (active) { setProduction(data.production || []); setLatestCount(data.latestCount); setOverviewError(''); }
    }).catch(error => { if (active) setOverviewError(error.message || 'Inventário de produção indisponível.'); });
    return () => { active = false; };
  }, [reference, inventory]);

  const rows = useMemo<InventoryRow[]>(() => {
    const knownProducts = new Map<string, any>();
    products.forEach((product: any) => {
      if (product.id) knownProducts.set(String(product.id), product);
      if (product.slug) knownProducts.set(String(product.slug), product);
    });
    const entries: InventoryRow[] = [];
    const added = new Set<string>();

    const addRow = (productSlug: string, product: any, variantKey: string, quantity: unknown, variant?: any) => {
      const systemQuantity = Math.max(0, Number(quantity) || 0);
      // A zero is countable when the model setup explicitly prepared that
      // color/size row. Empty legacy placeholders are not recreated here.
      if (!product) return;
      if ((product.rangeArchived || product.status === 'archived' || product.mergedIntoProductId) && systemQuantity === 0 && !Number(variant?.reservedQuantity || 0)) return;
      const key = `${productSlug}:${variantKey}`;
      if (added.has(key)) return;
      added.add(key);
      const cost = costsByProductId[product.id];
      const unitCost = Number(cost?.costPrice ?? cost?.cost ?? product.costPrice ?? product.cost);
      const color = inventoryColorLabel(String(variant?.color || variantKey.split('_')[0] || 'Sem cor'));
      const colors: any[] = product.sourceColors?.length ? product.sourceColors : product.colors || [];
      entries.push({
        color,
        outsideColorChart: colors.length > 0 && !colors.some(entry => inventoryColorLabel(String(entry?.name || entry)) === color),
        unitCostCents: Number.isFinite(unitCost) && unitCost > 0 ? Math.round(unitCost * 100) : null,
        active: variant?.active !== false && !product.rangeArchived && !['archived', 'inactive'].includes(product.status),
        productSlug,
        productName: [product?.name || productSlug, stockCollarLabel(product), product?.supplierName].filter(Boolean).join(' · '),
        stockFamily: stockFamily(product) || '',
        collar: stockCollar(product),
        supplier: String(product?.supplierName || '').trim(),
        // The name is intentionally human-readable, while this second line
        // exposes the real catalogue identity when many variants share it.
        productCode: String(product?.sku || product?.reference || product?.slug || product?.id || productSlug),
        baseModel: String(product?.baseModel || product?.category || 'Sem modelo'),
        variantKey,
        size: String(variant?.size || variantKey.split('_').slice(1).join('_') || 'Único'),
        systemQuantity,
        countVerified: variant?.physicalCountVerified === false ? false : product?.productFinish === 'plain' || /\b(lisa|liso|base|sem estampa)\b/i.test(`${product?.name || ''} ${(product?.tags || []).join(' ')}`) || variant?.physicalCountVerified === true,
        reservedQuantity: Math.max(0, Number(variant?.reservedQuantity) || 0),
        availableQuantity: Math.max(0, systemQuantity - (Number(variant?.reservedQuantity) || 0)),
        minimumQuantity: Math.max(0, Number(variant?.minimumStock ?? variant?.minStock ?? product?.minStock ?? 1)),
        stockType: product?.productFinish === 'plain' || /\b(lisa|liso|base|sem estampa)\b/i.test(`${product?.name || ''} ${(product?.tags || []).join(' ')}`) ? 'plain' : 'printed',
      });
    };

    Object.entries(inventory).forEach(([productSlug, item]: [string, any]) => {
      const product = knownProducts.get(productSlug);
      const variants = item?.variants || {};
      Object.entries(variants).forEach(([variantKey, variant]: [string, any]) => {
        addRow(productSlug, product, variantKey, variant?.physicalQuantity ?? variant?.stock ?? 0, variant);
      });
    });

    // Physical counts use only authoritative inventory, never duplicated catalog capacity.
    return entries;
  }, [inventory, products, costsByProductId]);

  const hasProducts = products.length > 0;
  const navyProduct = products.find(p => p.productFinish === 'plain' && p.garmentModelId === 'ZIM-009' && !p.rangeArchived && !['inactive','archived'].includes(p.status));
  const navySizes = new Set(rows.filter(row => navyProduct && [navyProduct.slug, navyProduct.id].includes(row.productSlug) && row.color === 'Azul-marinho').map(row => row.size));
  const navyReady = ['P', 'M', 'G', 'GG'].every(size => navySizes.has(size));
  useEffect(() => {
    if (loading || inventoryError || !hasProducts || navyReady) { setGradeError(''); return; }
    let active = true;
    authenticatedFetch('/api/admin/garment-models/inventory-navy', { method: 'POST' }).then(async response => {
      const data = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(data.error || 'Não foi possível preparar a grade azul-marinho.');
      if (active) setGradeError('');
    }).catch(error => { if (active) setGradeError(error.message); });
    return () => { active = false; };
  }, [loading, inventoryError, hasProducts, navyReady, gradeAttempt]);

  const visibleRows = useMemo(() => selectInventoryRows(rows, filters, counts), [rows, filters, counts]);
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visibleRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const filterOptions = useMemo(() => {
    const typedRows = rows.filter(row => (stockType === 'all' || row.stockType === stockType) && (!filters.stockFamily || row.stockFamily === filters.stockFamily) && (!filters.collar || row.collar === filters.collar));
    const supplierRows = typedRows.filter(row => !filters.supplier || row.supplier === filters.supplier);
    const productRows = supplierRows.filter(row => !filters.baseModel || row.baseModel === filters.baseModel);
    const productsBySlug = new Map(productRows.map(row => [row.productSlug, row]));
    const alphabetical = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
    return {
      products: [...productsBySlug.values()].sort((a, b) => `${a.productName} ${a.productCode}`.localeCompare(`${b.productName} ${b.productCode}`, 'pt-BR')),
      suppliers: alphabetical(typedRows.map(row => row.supplier || '').filter(Boolean)),
      models: alphabetical(supplierRows.map(row => row.baseModel)),
      colors: alphabetical(productRows.filter(row => !filters.productSlug || row.productSlug === filters.productSlug).map(row => row.color)),
      sizes: [...new Set(productRows.filter(row => (!filters.productSlug || row.productSlug === filters.productSlug) && (!filters.color || row.color === filters.color)).map(row => row.size))].sort(compareInventorySizes),
    };
  }, [rows, stockType, filters.baseModel, filters.stockFamily, filters.collar, filters.supplier, filters.productSlug, filters.color]);
  const periodTotals = useMemo(() => {
    const now = Date.now();
    const periods = [7, 30, 90, 365];
    const timeOf = (movement: StockMovement) => {
      const raw: any = movement.createdAt || movement.timestamp;
      if (typeof raw === 'string') return Date.parse(raw) || 0;
      if (raw?.toDate) return raw.toDate().getTime();
      if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
      return 0;
    };
    const isOutbound = (movement: StockMovement) => ['sale', 'subtract', 'production_consumption', 'consume', 'shipped', 'reservation_consumption'].includes(String(movement.type || '').toLowerCase());
    const visibleKeys = new Set(visibleRows.map(row => `${row.productSlug}:${row.variantKey}`));
    const scopedMovements = movements.filter(movement => visibleKeys.has(`${movement.productSlug}:${movement.variantKey}`));
    const matching = scopedMovements.filter(isOutbound);
    const totals = Object.fromEntries(periods.map(days => [days, matching.filter(movement => timeOf(movement) >= now - days * 86_400_000).reduce((sum, movement) => sum + Math.max(0, Number(movement.quantity) || 0), 0)]));
    const top = matching
      .filter(movement => timeOf(movement) >= now - 30 * 86_400_000)
      .reduce<Record<string, number>>((acc, movement) => {
        const key = `${movement.productSlug}:${movement.variantKey}`;
        acc[key] = (acc[key] || 0) + Math.max(0, Number(movement.quantity) || 0);
        return acc;
      }, {});
    const topKey = Object.entries(top).sort(([, a], [, b]) => b - a)[0]?.[0];
    return { totals, topRow: visibleRows.find(row => `${row.productSlug}:${row.variantKey}` === topKey) || null, recent: [...scopedMovements].sort((a, b) => timeOf(b) - timeOf(a)).slice(0, 12) };
  }, [movements, visibleRows]);

  const allCountedRows = rows.filter(row => hasInventoryCount(row, counts));
  const countedRows = visibleRows.filter(row => hasInventoryCount(row, counts));
  const differences = countedRows.filter(row => numberOrZero(counts[`${row.productSlug}:${row.variantKey}`]) !== row.systemQuantity);

  const locked = savingCount || savingKey !== null || zeroing;
  const confirmedRows = visibleRows.filter(row => row.countVerified || row.stockType === 'plain');
  const physical = confirmedRows.reduce((sum, row) => sum + row.systemQuantity, 0);
  const reserved = confirmedRows.reduce((sum, row) => sum + row.reservedQuantity, 0);
  const available = confirmedRows.reduce((sum, row) => sum + row.availableQuantity, 0);
  const valueCents = confirmedRows.reduce((sum, row) => sum + row.systemQuantity * (row.unitCostCents ?? 0), 0);
  const missingCost = confirmedRows.some(row => row.systemQuantity > 0 && row.unitCostCents === null);
  const alerts = confirmedRows.filter(row => row.active && row.availableQuantity <= row.minimumQuantity).length;
  const colorSizes = useMemo(() => {
    const seen = new Set<string>(), duplicates = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify([row.productSlug, row.color, row.size]);
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
    return duplicates;
  }, [rows]);

  const resetCount = () => {
    if (busy.current || !window.confirm('Limpar toda a contagem em andamento, inclusive os campos ocultos pelos filtros? Os saldos e as contagens já salvas serão preservados.')) return;
    setCounts({});
    edits.current.clear();
    countRequest.current = null;
    toast.success('Contagem limpa para começar novamente.');
  };

  const saveMonthlyCount = async () => {
    if (busy.current) return;
    busy.current = true;
    setSavingCount(true);
    try {
      const lines = allCountedRows.map(row => ({ productSlug: row.productSlug, variantKey: row.variantKey, counted: Number(counts[`${row.productSlug}:${row.variantKey}`]) }));
      const signature = JSON.stringify([reference, lines.slice().sort((a,b) => a.productSlug.localeCompare(b.productSlug) || a.variantKey.localeCompare(b.variantKey))]);
      if (countRequest.current?.signature !== signature) countRequest.current = { signature, id: crypto.randomUUID() };
      const response = await authenticatedFetch('/api/admin/stock/inventory-counts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference, counts: lines, requestId: countRequest.current.id }) });
      const data = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(data.message);
      setLatestCount(data); toast.success('Contagem mensal salva com histórico.');
    } catch (error: any) { toast.error(error.message || 'Falha ao salvar a contagem.'); }
    finally { busy.current = false; setSavingCount(false); }
  };

  const setSystemAsCount = () => {
    const eligible = visibleRows.filter(row => row.countVerified && !hasInventoryCount(row, counts));
    if (!eligible.length || !window.confirm(`Preencher ${eligible.length} variações sem contagem com o saldo do sistema? Faça isso somente se já conferiu fisicamente essas peças. Contagens digitadas serão preservadas.`)) return;
    const next: Record<string, string> = { ...counts };
    eligible.forEach(row => {
      const key = `${row.productSlug}:${row.variantKey}`;
      next[key] = String(row.systemQuantity);
      edits.current.set(key, { expectedPhysicalQuantity: row.systemQuantity, idempotencyKey: crypto.randomUUID() });
    });
    setCounts(next);
  };

  const prepareGarmentModels = async () => {
    setPreparingModels(true);
    try {
      const response = await authenticatedFetch('/api/admin/garment-models/initialize', { method: 'POST' });
      const data = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(data.error || data.message || 'Não foi possível preparar os modelos.');
      toast.success(`${data.prepared || 0} bases preparadas · ${data.variantsAdded || 0} variações adicionadas para contagem.`);
    } catch (error: any) {
      toast.error(error.message || 'Não foi possível preparar os modelos para o inventário.');
    } finally { setPreparingModels(false); }
  };

  const saveRow = async (row: InventoryRow) => {
    const key = `${row.productSlug}:${row.variantKey}`;
    const counted = numberOrZero(counts[key]);
    if (counted === row.systemQuantity) {
      toast.success('Contagem confere com o sistema.');
      return;
    }
    const confirmation = edits.current.get(key);
    if (!confirmation || busy.current) return;
    if (confirmation.expectedPhysicalQuantity !== row.systemQuantity) {
      toast.error('O saldo mudou desde a contagem. Confira a peça e informe a quantidade novamente.');
      return;
    }
    busy.current = true;
    setSavingKey(key);
    try {
      await updateVariantStockInDb(
        row.productSlug,
        row.variantKey,
        counted,
        operator,
        `Inventário físico mensal — referência ${reference || 'não informada'}`, confirmation
      );
      toast.success('Ajuste de inventário registrado no histórico.');
    } catch (error: any) {
      toast.error(error?.message || 'Não foi possível registrar o ajuste.');
    } finally {
      busy.current = false;
      setSavingKey(null);
    }
  };

  const openZeroStock = async () => {
    if (locked || busy.current) return;
    setZeroOpen(true); setZeroPreview(null); setZeroError(''); setZeroCode(''); setZeroConfirmation(''); setZeroLoading(true);
    try {
      const [previewResponse, passwordResponse] = await Promise.all([
        authenticatedFetch('/api/admin/stock/zero-all/preview'),
        authenticatedFetch('/api/admin/stock/destructive-authorization')
      ]);
      const [preview, password] = await Promise.all([parseApiJson<any>(previewResponse), parseApiJson<any>(passwordResponse)]);
      if (!previewResponse.ok || !passwordResponse.ok) throw new Error(preview.error || password.error || 'Não foi possível conferir o estoque.');
      setZeroPreview(preview); setZeroPasswordConfigured(password.configured === true);
    } catch (error: any) { setZeroError(error.message || 'Não foi possível conferir os saldos.'); }
    finally { setZeroLoading(false); }
  };

  const confirmZeroStock = async () => {
    if (!zeroPreview || zeroing || zeroPreview.reserved || zeroConfirmation !== 'ZERAR ESTOQUE' || !zeroCode.trim()) return;
    busy.current = true; setZeroing(true); setZeroError('');
    try {
      const response = await authenticatedFetch('/api/admin/stock/zero-all', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: zeroPreview.fingerprint, authorizationCode: zeroCode })
      });
      const result = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(result.error || 'Não foi possível zerar o estoque.');
      setCounts({}); edits.current.clear(); countRequest.current = null;
      setFilters({ stockType: 'all', search: '', productSlug: '', baseModel: '', color: '', size: '', situation: 'all', sortBy: 'product' });
      setZeroOpen(false); setZeroCode(''); setZeroConfirmation('');
      toast.success(`${result.variants} variações conferidas; saldos físicos zerados. Produtos, custos e pedidos preservados.`);
    } catch (error: any) { setZeroError(error.message || 'Não foi possível zerar o estoque.'); setZeroPreview(null); }
    finally { busy.current = false; setZeroing(false); }
  };

  return (
    <section className="min-w-0 max-w-full space-y-5">
      <header className="bg-black text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-sm font-black uppercase"><ClipboardCheck size={17} className="text-[#eab308]" /> Inventário físico</h1>
        </div>
        <div className="flex flex-wrap items-end gap-2">
        <button type="button" onClick={openZeroStock} disabled={locked || loading || Boolean(inventoryError)} className="inline-flex min-h-10 items-center gap-2 border border-rose-400/70 px-3 text-xs font-black uppercase text-rose-200 hover:bg-rose-900/40 disabled:opacity-40"><RotateCcw size={15} /> Zerar estoque</button>
        <label className="text-[10px] font-black uppercase tracking-wider text-white/70">Referência
          <input aria-label="Referência do inventário" type="month" disabled={locked} value={reference} onChange={event => { if (allCountedRows.length && !window.confirm('Trocar de mês e limpar a contagem em andamento?')) return; setReference(event.target.value); setCounts({}); edits.current.clear(); countRequest.current = null; setLatestCount(null); }} className="block max-w-full bg-white text-black px-2 py-1 text-xs font-mono" />
        </label>
        </div>
      </header>

      {zeroOpen && <div role="presentation" className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="zero-inventory-title" className="w-full max-w-lg space-y-4 rounded bg-white p-5 text-black shadow-2xl">
          <div><h2 id="zero-inventory-title" className="text-xl font-black uppercase">Zerar estoque de todos os produtos</h2><p className="mt-2 text-sm">Esta ação zera os saldos físicos de todas as variações, inclusive as ocultas pelos filtros. Produtos, preços, custos, pedidos e histórico permanecem cadastrados.</p></div>
          {zeroLoading ? <p role="status" className="text-sm">Conferindo os saldos...</p> : zeroPreview && <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm"><strong>{zeroPreview.pieces} peças</strong> em {zeroPreview.variants} variações · {zeroPreview.documents} cadastros de estoque.<br />{zeroPreview.reserved ? <strong className="text-red-800">Há {zeroPreview.reserved} peças reservadas. Resolva os pedidos antes de zerar.</strong> : 'Nenhuma peça reservada. A operação será registrada no histórico.'}</div>}
          {zeroError && <p role="alert" className="text-sm font-bold text-red-700">{zeroError} <button type="button" className="underline" onClick={openZeroStock}>Atualizar prévia</button></p>}
          {!zeroPasswordConfigured && <p className="text-sm text-red-700">Configure a senha de proteção na <a className="font-bold underline" href="/gestao?tab=stock_center">aba Estoque</a> antes de continuar.</p>}
          {zeroPreview && zeroPasswordConfigured && zeroPreview.reserved === 0 && <div className="space-y-3">
            <label className="block text-sm font-bold">Digite ZERAR ESTOQUE para confirmar<input value={zeroConfirmation} onChange={event => setZeroConfirmation(event.target.value)} autoComplete="off" className="mt-1 min-h-11 w-full rounded border border-black/30 px-3 font-normal" /></label>
            <label className="block text-sm font-bold">Senha de proteção do estoque<input type="password" value={zeroCode} onChange={event => setZeroCode(event.target.value)} autoComplete="off" className="mt-1 min-h-11 w-full rounded border border-black/30 px-3 font-normal" /></label>
          </div>}
          <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={zeroing} onClick={() => setZeroOpen(false)} className="min-h-11 rounded border border-black/25 px-4 text-sm font-bold">Cancelar</button><button type="button" disabled={zeroing || !zeroPreview || zeroPreview.reserved > 0 || !zeroPasswordConfigured || zeroConfirmation !== 'ZERAR ESTOQUE' || !zeroCode.trim()} onClick={confirmZeroStock} className="min-h-11 rounded bg-rose-800 px-4 text-sm font-black uppercase text-white disabled:opacity-40">{zeroing ? 'Zerando saldos...' : 'Confirmar zeragem'}</button></div>
        </div>
      </div>}

      <section aria-label="Filtros do inventário" className="min-w-0 rounded border border-black/10 bg-white p-2 sm:p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Tipo de estoque">
            <FilterButton active={stockType === 'plain'} onClick={() => setStockType('plain')}>Lisas</FilterButton>
            <FilterButton active={stockType === 'printed'} onClick={() => setStockType('printed')}>Estampadas</FilterButton>
            <FilterButton active={stockType === 'all'} onClick={() => setStockType('all')}>Todas</FilterButton>
          </div>
          <button type="button" onClick={() => setFilters({ stockType: 'plain', search: '', productSlug: '', baseModel: '', color: '', size: '', situation: 'all', sortBy: 'product' })} className="min-h-10 px-2 text-xs font-bold underline">Limpar filtros</button>
        </div>
        <label className="sr-only" htmlFor="inventory-quick-search">Buscar produto, SKU ou cor</label>
        <input id="inventory-quick-search" type="search" value={filters.search} onChange={event => setFilters(current => ({ ...current, search: event.target.value }))} placeholder="Buscar produto, SKU, cor, tamanho..." className="block min-h-11 w-full rounded border border-black/20 px-3 py-2 text-base" />
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
          <label className="min-w-0 text-xs font-bold">Tipo de produto<select value={filters.stockFamily || ''} onChange={event => setFilters(current => ({ ...current, stockFamily:event.target.value, collar:'', supplier:'', productSlug:'', baseModel:'', color:'', size:'' }))} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-black/20 px-2 py-1.5 text-sm font-normal"><option value="">Todos os tipos</option>{STOCK_FAMILIES.map(family => <option key={family.id} value={family.id}>{family.label}</option>)}</select></label>
          <label className="min-w-0 text-xs font-bold">Cor<select value={filters.color} onChange={event => setFilters(current => ({ ...current, color: event.target.value, size: '' }))} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-black/20 px-2 py-1.5 text-sm font-normal"><option value="">Todas as cores</option>{filterOptions.colors.map(color => <option key={color} value={color}>{color}</option>)}</select></label>
          <label className="min-w-0 text-xs font-bold">Tamanho<select value={filters.size} onChange={event => setFilters(current => ({ ...current, size: event.target.value }))} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-black/20 px-2 py-1.5 text-sm font-normal"><option value="">Todos os tamanhos</option>{filterOptions.sizes.map(size => <option key={size} value={size}>{size}</option>)}</select></label>
          <label className="min-w-0 text-xs font-bold">Situação<select value={filters.situation} onChange={event => setFilters(current => ({ ...current, situation: event.target.value as InventoryAuditFilters['situation'] }))} className="mt-1 block min-h-10 w-full rounded border border-black/20 px-2 text-sm font-normal"><option value="all">Todas</option><option value="uncounted">Faltam contar</option><option value="counted">Já contadas</option><option value="difference">Divergências</option><option value="positive">Com saldo</option><option value="zero">Sem saldo</option><option value="reserved">Com reserva</option><option value="unverified">Pronta entrega a conferir</option></select></label>
          <label className="min-w-0 text-xs font-bold">Ordenar por<select value={filters.sortBy} onChange={event => setFilters(current => ({ ...current, sortBy: event.target.value as InventoryAuditFilters['sortBy'] }))} className="mt-1 block min-h-10 w-full rounded border border-black/20 px-2 text-sm font-normal"><option value="product">Produto A–Z</option><option value="product-desc">Produto Z–A</option><option value="size">Tamanho (P, M, G...)</option><option value="color">Cor A–Z</option><option value="stock-asc">Menor saldo</option><option value="stock-desc">Maior saldo</option><option value="difference">Maior divergência</option><option value="uncounted">Pendentes primeiro</option></select></label>
        </div>
        <details className="border-t border-black/10 pt-2"><summary className="cursor-pointer text-xs font-black">Mais filtros: fornecedor, gola, modelo e produto{(filters.supplier || filters.collar || filters.baseModel || filters.productSlug) ? ' · ativos' : ''}</summary>
          <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <label className="min-w-0 text-xs font-bold">Fornecedor<select value={filters.supplier || ''} onChange={event => setFilters(current => ({ ...current, supplier: event.target.value, baseModel: '', productSlug: '', color: '', size: '' }))} className="mt-1 block min-h-10 w-full rounded border border-black/20 px-2 text-sm font-normal"><option value="">Todos</option>{filterOptions.suppliers.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
            <label className="min-w-0 text-xs font-bold">Gola<select value={filters.collar || ''} onChange={event => setFilters(current => ({ ...current, collar:event.target.value, supplier:'', productSlug:'', baseModel:'', color:'', size:'' }))} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-black/20 px-2 py-1.5 text-sm font-normal"><option value="">Todas / não se aplica</option><option value="classic_open">Gola tradicional</option><option value="high_closed">Gola alta</option><option value="unclassified">Gola a conferir</option></select></label>
            <label className="min-w-0 text-xs font-bold">Modelo<select value={filters.baseModel} onChange={event => setFilters(current => ({ ...current, baseModel: event.target.value, productSlug: '', color: '', size: '' }))} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-black/20 px-2 py-1.5 text-sm font-normal"><option value="">Todos os modelos</option>{filterOptions.models.map(model => <option key={model} value={model}>{model}</option>)}</select></label>
            <label className="min-w-0 text-xs font-bold">Produto<select value={filters.productSlug} onChange={event => setFilters(current => ({ ...current, productSlug: event.target.value, color: '', size: '' }))} className="mt-1 block min-h-10 w-full min-w-0 rounded border border-black/20 px-2 py-1.5 text-sm font-normal"><option value="">Todos os produtos</option>{filterOptions.products.map(row => <option key={row.productSlug} value={row.productSlug}>{row.productName} · {row.productCode}</option>)}</select></label>
          </div>
        </details>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span><strong>{visibleRows.length}</strong> resultados · {countedRows.length} contados · {differences.length} divergências</span>
          <span className="font-bold">{allCountedRows.length}/{rows.length} no mês</span>
        </div>
        <progress aria-label="Progresso mensal" value={allCountedRows.length} max={Math.max(1, rows.length)} className="block h-2 w-full accent-[#a17a00]" />
      </section>
      {inventoryError && <p role="alert" className="text-red-700 text-sm">{inventoryError}</p>}
      {overviewError && <p role="alert" className="text-red-700 text-sm">{overviewError}</p>}
      {visibleRows.length === 0 && !loading ? (
        <div className="border-2 border-dashed border-amber-400 bg-amber-50 p-4 text-center">
          <AlertTriangle className="mx-auto text-amber-700 mb-2" />
          <p className="font-black uppercase text-sm">{rows.length ? 'Nenhuma variação encontrada' : 'Cadastre os produtos e as variações primeiro'}</p>
          <p className="text-xs text-amber-900 mt-1">{rows.length ? 'Ajuste a busca ou limpe os filtros. As contagens já preenchidas continuam guardadas nesta tela.' : 'Depois, esta tela vira a rotina mensal de conferência física.'}</p>
        </div>
      ) : (
        <div className="min-w-0 bg-white border border-black/10 rounded">
          <div className="p-2 border-b border-black/10 flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-bold">{loading ? "Carregando estoque..." : "Informe a quantidade real · zero é uma contagem"}</span>
            <button disabled={locked} onClick={setSystemAsCount} className="inline-flex items-center gap-2 border border-black px-3 py-2 text-[10px] font-black uppercase hover:bg-black hover:text-white"><RefreshCw size={14} /> Preencher saldos já conferidos</button>
          </div>
          <div className="min-w-0 lg:overflow-x-auto"><table className="block w-full text-left lg:table lg:min-w-[720px]">
            <thead className="hidden bg-black text-white text-[10px] uppercase tracking-wider lg:table-header-group"><tr><th className="p-3">Produto</th><th className="p-3">Cor</th><th className="p-3">Tam.</th><th className="p-3">Físico</th><th className="p-3">Reservado</th><th className="p-3">Disponível</th><th className="p-3">Contagem física</th><th className="p-3">Diferença</th><th className="p-3">Ação</th></tr></thead>
            <tbody className="block divide-y divide-black/10 text-sm lg:table-row-group">
              {pageRows.map(row => {
                const key = `${row.productSlug}:${row.variantKey}`;
                const hasCount = hasInventoryCount(row, counts);
                const counted = hasCount ? numberOrZero(counts[key]) : null;
                const difference = counted === null ? null : counted - row.systemQuantity;
                return <tr key={key} className={`grid grid-cols-2 items-center gap-x-2 gap-y-1 px-3 py-3 lg:table-row lg:p-0 ${difference === null || difference === 0 ? '' : 'bg-amber-50'}`}>
                  <td className="col-span-2 min-w-0 break-words lg:p-3"><span className="block font-black">{row.productName.split(" · ")[0]}</span><span className="block text-xs text-gray-600">{row.productName.split(" · ").slice(1).join(" · ")}</span><span className="mt-0.5 block font-mono text-[10px] text-gray-500">{row.productCode}</span></td><td className="min-w-0 lg:p-3"><span className="lg:hidden text-xs text-gray-500">Cor: </span><strong>{row.color}</strong>{row.outsideColorChart && <small className="block text-amber-800">Cor fora da ficha · conferir</small>}{colorSizes.has(JSON.stringify([row.productSlug, row.color, row.size])) && <small className="block">Cadastro original · {row.variantKey}</small>}</td><td className="lg:p-3"><span className="lg:hidden text-xs text-gray-500">Tamanho: </span><strong>{row.size}</strong></td><td className="font-mono lg:p-3"><span className="lg:hidden text-xs font-sans text-gray-500">Sistema: </span>{row.systemQuantity}{!row.countVerified && <span className="block text-[9px] text-amber-700">Pronta entrega a conferir</span>}</td><td className="font-mono lg:p-3"><span className="lg:hidden text-xs font-sans text-gray-500">Reservado: </span>{row.reservedQuantity}</td><td className="font-mono lg:p-3"><span className="lg:hidden text-xs font-sans text-gray-500">Disponível: </span>{row.availableQuantity}</td>
                  <td className="row-span-2 lg:p-3"><span className="block text-xs font-bold lg:hidden">Contagem física</span><input aria-label={`Contagem física ${row.productName} ${row.productCode} ${row.color} ${row.size}`} disabled={locked} inputMode="numeric" min="0" type="number" value={counts[key] ?? ''} onChange={event => {
                    const value = event.target.value;
                    if (value !== '' && (!/^\d+$/.test(value) || Number(value) > 100000)) return;
                    edits.current.set(key, { expectedPhysicalQuantity: row.systemQuantity, idempotencyKey: crypto.randomUUID() });
                    setCounts(current => ({ ...current, [key]: value }));
                  }} placeholder="—" className="min-h-11 w-full max-w-28 rounded border-2 border-black/25 px-2 py-1.5 text-base font-mono lg:w-24" /></td>
                  <td className="font-mono font-black lg:p-3"><span className="lg:hidden text-xs font-sans font-normal text-gray-500">Diferença: </span>{difference === null ? '—' : difference === 0 ? <span className="text-emerald-700">Confere</span> : `${difference > 0 ? '+' : ''}${difference}`}</td>
                  <td className="lg:p-3"><button disabled={locked || !hasCount || difference === 0 || savingKey === key} onClick={() => saveRow(row)} className="inline-flex min-h-10 items-center gap-1 rounded bg-black text-[#eab308] disabled:opacity-40 px-3 py-2 text-xs font-black uppercase"><Save size={13} /> {savingKey === key ? 'Salvando' : 'Ajustar'}</button></td>
                </tr>;
              })}
            </tbody>
          </table></div>
          <nav aria-label="Paginação do inventário" className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 p-2 text-xs">
            <span>{visibleRows.length ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, visibleRows.length)} de {visibleRows.length}</span>
            <label>Por página <select className="border rounded p-2" value={pageSize} onChange={event => setPageSize(Number(event.target.value))}>{[15,30,60,100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
            <div className="flex items-center gap-2"><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="min-h-10 rounded border px-3 disabled:opacity-40">Anterior</button><span>{currentPage}/{pageCount}</span><button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className="min-h-10 rounded border px-3 disabled:opacity-40">Próxima</button></div>
          </nav>
        </div>
      )}
      <div className="sticky bottom-0 z-10 border border-black/10 bg-white p-2 space-y-1 shadow-sm"><button disabled={locked || allCountedRows.length === 0 || Boolean(overviewError)} onClick={saveMonthlyCount} className="w-full sm:w-auto bg-black text-[#eab308] px-4 py-3 text-xs font-black uppercase disabled:opacity-40">{savingCount ? 'Salvando contagem...' : 'Salvar contagem mensal'}</button><p className="text-xs text-gray-500">Salva as {allCountedRows.length} variações preenchidas, inclusive as ocultas pelos filtros, e as peças em produção. O saldo físico só muda quando você usa “Ajustar”.</p>{latestCount && <p className="text-xs">Última contagem salva: {formatMovementDate(latestCount.capturedAt)} · {latestCount.countedVariants ?? latestCount.lines?.length ?? 0} variações · {latestCount.differenceCount} diferenças.</p>}</div>

      <details className="rounded border border-black/10 bg-white p-3"><summary className="cursor-pointer font-black text-sm">Indicadores e peças vinculadas aos pedidos</summary><div className="mt-3 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Metric label="Variações cadastradas" value={visibleRows.length} />
        <Metric label="Variações contadas" value={countedRows.length} />
        <Metric label="Divergências" value={differences.length} danger={differences.length > 0} />
      </div>

      <section className="border border-black/10 bg-white p-4 space-y-3">
        <h2 className="font-black uppercase text-sm">Peças personalizadas vinculadas aos pedidos</h2>
        <div className="grid gap-3 sm:grid-cols-3">{[['in_production', 'Em produção'], ['ready', 'Prontas aguardando envio'], ['cancelled', 'Personalizadas de pedidos cancelados']].map(([status, label]) => <Metric key={status} label={label} value={production.filter(item => item.status === status).reduce((sum, item) => sum + item.items.reduce((total: number, line: any) => total + Number(line.quantity || 0), 0), 0)} />)}</div>
        {production.map(item => <p className="text-xs" key={item.id}>Pedido #{item.orderId}: {item.items.map((line: any) => `${line.quantity} × ${line.name} · ${line.color} ${line.size}`).join('; ')} · {item.status === 'ready' ? 'Pronto' : item.status === 'cancelled' ? 'Cancelado — peça preservada' : 'Em produção'}</p>)}
      </section>
      <section className="border border-black/10 bg-white p-4 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="text-[10px] font-black uppercase tracking-widest text-[#a17a00]">Consulta operacional</p><h2 className="text-base font-black uppercase">Saldo, reposição e giro</h2><p className="mt-1 text-xs text-gray-600">Indicadores das peças incluídas nos filtros atuais.</p></div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="Saldo físico" value={physical} />
          <Metric label="Reservado" value={reserved} />
          <Metric label="Disponível" value={available} />
          <Metric label="Valor em estoque" value={loadingCosts || costError ? '—' : formatMoney(valueCents / 100)} />
          <Metric label="Repor agora" value={alerts} danger={alerts > 0} />
          <Metric label="Saídas · 7 dias" value={periodTotals.totals[7] || 0} />
          <Metric label="Saídas · 30 dias" value={periodTotals.totals[30] || 0} />
        </div>
        {costError ? <p role="alert" className="text-xs">{costError}</p> : missingCost && <p className="text-xs">Valor parcial. Há peças com saldo e sem custo cadastrado.</p>}
        <div className="grid gap-3 text-xs sm:grid-cols-3"><Insight icon={<TrendingDown size={16} />} label="Repor" text={`${alerts} variação(ões) no mínimo ou abaixo.`} /><Insight icon={<TrendingUp size={16} />} label="Mais saiu em 30 dias" text={periodTotals.topRow ? `${periodTotals.topRow.productName} · ${periodTotals.topRow.color} ${periodTotals.topRow.size}` : 'Ainda não há saídas registradas no período.'} /><Insight icon={<PackageSearch size={16} />} label="Visão anual" text={`${periodTotals.totals[90] || 0} saídas em 90 dias · ${periodTotals.totals[365] || 0} em 1 ano.`} /></div>
      </section>


      </div></details>
      <details className="rounded border border-black/10 bg-white p-3"><summary className="cursor-pointer font-black text-sm">Ferramentas, pendências e instruções do inventário</summary><div className="mt-3 space-y-3">
      <div className="border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">Conte as lisas uma única vez por modelo, cor e tamanho. A capacidade compartilhada dos desenhos não entra na soma física. Peças enviadas à estamparia aparecem em produção, separadamente. Quantidades antigas de estampadas ficam fora do saldo físico confirmado até a contagem; informe zero quando não existir peça pronta.</div>
      <details className="border border-[#eab308] bg-white p-4 text-sm" aria-label="Pendências Zimm da contagem">
        <summary className="cursor-pointer font-black">Concluir 14 peças da contagem · Zimm</summary>
        <p className="mt-1 text-xs">Básica Comfort (algodão 30.1): 6; Dry Fit (poliéster 140 g/m²): 8. XG da Básica permanece XG, separado de G1; a ficha fotografada só informa medidas até GG. Esta operação substitui apenas os saldos dessas variações, sem entrada adicional.</p>
        {pendingZimmError && <p role="alert" className="mt-2 text-red-700">{pendingZimmError}</p>}
        {pendingZimm && <>
          <p className="mt-2 font-bold">Prévia: {pendingZimm.previousTotal} no sistema → {pendingZimm.countedTotal} contadas; {pendingZimm.lines.filter((line: any) => line.difference !== 0).length} variações com diferença.</p>
          {pendingZimm.conflicts.length > 0 && <ul className="mt-2 list-disc pl-5 text-red-700">{pendingZimm.conflicts.map((item: string) => <li key={item}>{item}</li>)}</ul>}
          {pendingZimm.advisories?.length > 0 && <ul className="mt-2 list-disc pl-5 text-amber-800">{pendingZimm.advisories.map((item: string) => <li key={item}>{item}</li>)}</ul>}
          {pendingZimm.alreadyApplied && pendingZimm.differences && <p className="mt-2 font-bold text-green-800" role="status">Concluído: {pendingZimm.changedVariants} variações ajustadas, 14 peças físicas finais. Histórico preservado.</p>}
          <details className="mt-2"><summary className="cursor-pointer font-bold">Ver quantidades por SKU</summary><ul className="mt-2 max-h-44 overflow-auto text-xs">{pendingZimm.lines.map((line: any) => <li key={line.sku}>{line.sku}: {line.previousPhysical} → {line.counted} {line.reserved ? `(${line.reserved} reservado)` : ''}</li>)}</ul></details>
          <button type="button" disabled={applyingZimm || pendingZimm.alreadyApplied || pendingZimm.conflicts.length > 0 || pendingZimm.countedTotal !== 14} onClick={applyZimmCount} className="mt-3 min-h-11 bg-black px-4 font-bold text-[#eab308] disabled:opacity-50">{pendingZimm.alreadyApplied ? 'Contagem já aplicada' : applyingZimm ? 'Conferindo...' : 'Confirmar saldos finais das 14 peças'}</button>
        </>}
      </details>
      <section className="border border-black/10 bg-white p-4 space-y-2">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="text-sm font-black uppercase">Modelos e golas no inventário</h2><p className="mt-1 text-xs text-gray-600">Prepara as grades separadas por fornecedor, modelagem e gola, incluindo as variações zeradas para a contagem. Os saldos atuais não são copiados.</p></div>
          <button type="button" disabled={preparingModels || loading} onClick={prepareGarmentModels} className="shrink-0 bg-black px-4 py-3 text-xs font-black uppercase text-[#eab308] disabled:opacity-50">{preparingModels ? 'Preparando grades...' : 'Preparar modelos para contagem'}</button>
        </div>
        <p className="text-[11px] text-amber-800">Se há peças em um cadastro misto, transfira somente as unidades conferidas fisicamente para o modelo correto. Esta ação não duplica nem classifica saldos existentes.</p>
      </section>
      {gradeError && <div role="alert" className="border border-amber-300 p-3 text-sm">{gradeError} <button type="button" className="underline" onClick={() => setGradeAttempt(n => n + 1)}>Tentar carregar a grade azul-marinho novamente</button></div>}
      <div className="flex flex-wrap items-center gap-3 border border-black/10 bg-white p-4">
        <button type="button" disabled={locked || !allCountedRows.length} onClick={resetCount} className="border border-black px-4 py-3 text-xs font-black uppercase disabled:opacity-40">Zerar contagem</button>
        <p className="text-xs text-gray-600">Limpa os campos desta conferência, inclusive os que estão ocultos pelos filtros.</p>
      </div>
      <details className="border border-black/10 bg-white p-4 text-xs leading-relaxed">
        <summary className="cursor-pointer font-black uppercase">Como contar e o que acontece com o cadastro anterior</summary>
        <ol className="mt-3 list-decimal pl-5 space-y-2">
          <li><strong>Conte primeiro as lisas.</strong> Informe a quantidade real uma única vez por modelo, cor e tamanho. As diferentes estampas compartilham essa base.</li>
          <li><strong>Conte as peças já estampadas separadamente.</strong> “Pronta entrega a conferir” é uma variação ainda sem conferência física confirmada. Informe zero apenas depois de verificar que não existe peça pronta dessa variação. Salvar a contagem confirma os saldos iguais; divergências precisam do ajuste.</li>
          <li><strong>Preserve os pedidos antigos.</strong> Eles continuam no histórico e mantêm suas movimentações originais; não precisam ser recriados. Separe na conferência as peças destinadas a pedidos. Registros antigos sem produto vinculado permanecem fora do catálogo até regularização.</li>
          <li><strong>Feche cada mês.</strong> Preencha a contagem real, salve a contagem mensal e aplique os ajustes necessários. Na próxima conferência, compare os saldos sem zerar tudo novamente.</li>
        </ol>
      </details>

      </div></details>
      <section className="border border-black/10 bg-white overflow-x-auto">
        <div className="border-b border-black/10 p-4"><h2 className="text-sm font-black uppercase">Histórico recente de estoque</h2><p className="text-[10px] text-gray-500">Últimos lançamentos oficiais: entradas, reservas, consumo, saídas e ajustes.</p></div>
        <table className="w-full min-w-[650px] text-left text-xs"><thead className="bg-black text-white text-[9px] uppercase"><tr><th className="p-3">Data</th><th className="p-3">Produto / variação</th><th className="p-3">Movimento</th><th className="p-3">Qtd.</th><th className="p-3">Motivo</th></tr></thead><tbody className="divide-y divide-black/10">{periodTotals.recent.map(movement => <tr key={movement.id}><td className="p-3">{formatMovementDate(movement.createdAt || movement.timestamp)}</td><td className="p-3 font-bold">{movement.productSlug || '—'} · {movement.variantKey || '—'}</td><td className="p-3 uppercase">{String(movement.type || 'ajuste').replace(/_/g, ' ')}</td><td className="p-3 font-mono">{Number(movement.quantity || 0)}</td><td className="p-3 text-gray-500">{movement.reason || '—'}</td></tr>)}</tbody></table>
      </section>
      <p className="text-[10px] text-gray-500">Cada ajuste é registrado como inventário físico de {reference || 'referência não informada'} no histórico de estoque.</p>
    </section>
  );
}

function FilterButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) { return <button type="button" aria-pressed={active} onClick={onClick} className={`min-h-10 rounded px-3 py-2 text-xs font-black uppercase ${active ? 'bg-black text-[#eab308]' : 'border border-black/10 text-gray-600'}`}>{children}</button>; }
function Insight({ icon, label, text }: { icon: React.ReactNode; label: string; text: string }) { return <div className="flex gap-2 border border-black/10 p-3"><span className="text-[#a17a00]">{icon}</span><div><p className="text-[9px] font-black uppercase">{label}</p><p className="mt-1 text-gray-600">{text}</p></div></div>; }
function formatMovementDate(value: unknown) { const raw: any = value; const date = typeof raw === 'string' ? new Date(raw) : raw?.toDate ? raw.toDate() : typeof raw?.seconds === 'number' ? new Date(raw.seconds * 1000) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleString('pt-BR') : '—'; }

function Metric({ label, value, danger = false }: { label: string; value: number | string; danger?: boolean }) {
  return <div className={`border p-4 ${danger ? 'border-amber-400 bg-amber-50' : 'border-black/10 bg-white'}`}><span className="text-[9px] font-black uppercase tracking-wider text-gray-500">{label}</span><strong className="block break-words text-lg sm:text-2xl font-mono mt-1">{value}</strong></div>;
}
