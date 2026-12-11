import { EditableNumberInput } from './EditableNumberInput';
import { isAdminIdentity } from '../../shared/adminIdentity';
import { StockValuation, type ValuedProduct } from './admin/StockValuation';
import { GarmentModelStockPanel } from './admin/GarmentModelStockPanel';
import { StockFamilyOverview } from './admin/StockFamilyOverview';
import { stockFamily, stockCollarLabel, isOperationalStockProduct, summarizeStockFamilies, type StockFamilyId } from '../../shared/stockFamilies';
import { countedReadyInventory } from '../../shared/sharedGarmentStock';
import { inventoryColorLabel } from '../../shared/inventoryAuditView';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { 
  collection, onSnapshot, doc, setDoc, query, orderBy, 
  getDoc, updateDoc, limit, addDoc
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useFinancialPrivacy } from '../context/FinancialPrivacyContext';
import { useInventory } from '../hooks/useInventory';
import { mergeProductsWithPrivateCosts, usePrivateProductCosts } from '../hooks/usePrivateProductCosts';
import { updateVariantStockInDb } from '../services/inventory/inventoryService';
import { authenticatedFetch, parseApiJson } from '../lib/api';
import { products as staticProducts } from '../data/products';
import { ProductManagementDrawer } from './admin/products/ProductManagementDrawer';
import { Product } from '../types/product';
import { normalizeProductStatus } from '../../shared/productPublication';
import { stockProductIdentity, matchesStockProduct, duplicateProductReferences, hasDuplicateProductReference } from '../lib/stockProductIdentity';
import { stockMovementDisplay } from '../lib/stockMovementDisplay';
import { getStockCategory, OVERSIZED_CATEGORY } from '../lib/stockCategory';
import { buildStockVariantRows, summarizeStockVariants, withSaleAvailability, type SaleAvailability } from '../lib/stockVariantRows';
import { StockVariantBreakdown, StockVariantStatusSummary } from './StockVariantBreakdown';
import { 
  Plus, Minus, Search, Database, Clock, AlertTriangle, 
  CheckCircle2, Box, Sparkles, RefreshCw, Filter, Calendar, 
  ChevronRight, ArrowRight, X, TrendingUp, TrendingDown, Eye,
  QrCode, Link as LinkIcon, Edit3, Trash2, Download, Image as ImageIcon,
  Tag, Settings, Layers, ShoppingBag, EyeOff, Check, SlidersHorizontal,
  FileText, ArrowUpDown, Upload, RotateCcw
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'framer-motion';

interface StockMovement {
  id?: string;
  productId: string;
  productSlug: string;
  productName: string;
  variantKey: string;
  quantity: number;
  type: string;
  operator: string;
  createdAt: any;
  notes?: string;
  previousStock?: number;
  newStock?: number;
}

type StockGroup = 'all' | 'plain' | 'printed';

const inferStockGroup = (product: Partial<Product>, unifiedType: 'shirt' | 'product'): Exclude<StockGroup, 'all'> => {
  if (product.productFinish === 'plain' || product.productFinish === 'printed') return product.productFinish;
  if (unifiedType === 'shirt') return 'plain';
  const searchable = `${product.name || ''} ${product.slug || ''} ${(product.tags || []).join(' ')}`.toLowerCase();
  return /\b(lisa|liso|base|sem estampa)\b/.test(searchable) ? 'plain' : 'printed';
};

export function AdminStockCenter() {
  const { formatMoney, formatPercent, maskFinancial, showFinancialValues } = useFinancialPrivacy();
  const { user } = useAuth();
  const { inventory, loading: invLoading, error: inventoryError, updateVariantStock } = useInventory({ administrative: true });

  // Admin access validation (matches the AdminOrders restriction)
  const isDevBypass = import.meta.env.DEV && localStorage.getItem('admin_bypass') === 'true';
  const isAdmin = isAdminIdentity(user) || isDevBypass;
  const [saleCatalog, setSaleCatalog] = useState<{ products: any[]; availability: Record<string, SaleAvailability> } | null>(null);
  const [availabilityAudit, setAvailabilityAudit] = useState<any>(null);
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  const checkAvailability = async (repair = false) => {
    setCheckingAvailability(true);
    try {
      const response = await authenticatedFetch(`/api/admin/stock/availability-${repair ? 'repair' : 'audit'}`, repair ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash: availabilityAudit.hash })
      } : {});
      const result = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(result.message || 'Não foi possível conferir a disponibilidade.');
      setAvailabilityAudit(repair ? { ...result, issues: [] } : result);
      if (repair) toast.success(`Disponibilidade corrigida em ${result.repaired.length} estoque(s). Quantidades e reservas preservadas.`);
    } catch (error: any) { toast.error(error.message); }
    finally { setCheckingAvailability(false); }
  };

  const [activeSubTab, setActiveSubTab] = useState<'stock' | 'valuation'>('stock');
  const [selectedFamily, setSelectedFamily] = useState<StockFamilyId | null>(null);

  // Integrated Product Management Drawer (6-tab full drawer)
  const [isProductDrawerOpen, setIsProductDrawerOpen] = useState(false);
  const [selectedProductForDrawer, setSelectedProductForDrawer] = useState<Product | null>(null);
  const [newProductFinish, setNewProductFinish] = useState<'plain' | 'printed'>('plain');

  const handleOpenCreateProduct = (finish: 'plain' | 'printed' = 'plain') => {
    setSelectedProductForDrawer(null);
    setNewProductFinish(finish);
    setIsProductDrawerOpen(true);
  };

  const handleOpenEditProduct = (p: any) => {
    // The editor must receive the saved product, not derived table/stock fields.
    const product = products.find(item => item.id === p.id);
    if (!product) {
      toast.error('Produto não encontrado. Atualize a lista e tente novamente.');
      return;
    }
    setSelectedProductForDrawer({ ...product, status: normalizeProductStatus(product.status) });
    setIsProductDrawerOpen(true);
  };

  // Reset Catalog Modal (Prompt 03)
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [destructiveCode, setDestructiveCode] = useState('');
  const [isStockSecurityOpen, setIsStockSecurityOpen] = useState(false);
  const [stockSecurityConfigured, setStockSecurityConfigured] = useState<boolean | null>(null);
  const [newStockSecurityCode, setNewStockSecurityCode] = useState('');
  const [currentStockSecurityCode, setCurrentStockSecurityCode] = useState('');
  const [isSavingStockSecurity, setIsSavingStockSecurity] = useState(false);
  const importFileInputRef = useRef<HTMLInputElement>(null);

  // Core dynamic database collections
  const [rawProducts, setRawProducts] = useState<any[]>([]);
  const [stockDesigns, setStockDesigns] = useState<Array<{ id: string; name?: string; code?: string }>>([]);
  useEffect(() => {
    if (!isAdmin) return;
    return onSnapshot(collection(db, 'designs'), snapshot => {
      setStockDesigns(snapshot.docs.map(item => ({ ...item.data(), id: item.id })));
    }, () => toast.error('Não foi possível carregar os nomes das estampas. As referências continuam disponíveis.'));
  }, [isAdmin]);
  const { costsByProductId, loading: costsLoading, error: costsError, refresh: refreshProductCosts } = usePrivateProductCosts();
  const [completingCosts, setCompletingCosts] = useState(false);
  const [costCompletion, setCostCompletion] = useState<{ updated: number; preserved: number; unresolved: { id: string; name: string; reason: string }[] } | null>(null);
  const handleCompleteCosts = async () => {
    setCompletingCosts(true);
    try {
      const response = await authenticatedFetch('/api/admin/product-costs/complete-missing', { method: 'POST' });
      const result = await parseApiJson<any>(response);
      if (!response.ok) throw new Error(result.error || 'Não foi possível preencher os custos.');
      setCostCompletion(result);
      await refreshProductCosts();
      window.dispatchEvent(new CustomEvent('fpac:product-costs-changed'));
      toast.success(`${result.updated} custos preenchidos; ${result.preserved} valores preservados.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao preencher custos.'); }
    finally { setCompletingCosts(false); }
  };
  useEffect(() => {
    if (!isAdmin || invLoading) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await authenticatedFetch('/api/admin/stock/sale-availability', { signal: abort.signal });
        if (!response.ok) throw new Error();
        const catalog = await parseApiJson<NonNullable<typeof saleCatalog>>(response);
        if (!abort.signal.aborted) setSaleCatalog(catalog);
      } catch { if (!abort.signal.aborted) setSaleCatalog(null); }
    }, 150);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [isAdmin, invLoading, inventory, rawProducts]);

  const products = useMemo(
    () => mergeProductsWithPrivateCosts(rawProducts, costsByProductId).filter((product: any) => !product.mergedIntoProductId),
    [rawProducts, costsByProductId]
  );
  const duplicateReferences = useMemo(() => duplicateProductReferences(products), [products]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [productLoadError, setProductLoadError] = useState(false);
  const [loadingMovements, setLoadingMovements] = useState(true);
  const [movementLoadError, setMovementLoadError] = useState(false);
  const [movementRetry, setMovementRetry] = useState(0);
  useEffect(() => {
    if (!isAdmin) return;
    setLoadingMovements(true);
    setMovementLoadError(false);
    return onSnapshot(query(collection(db, 'stock_movements'), orderBy('createdAt', 'desc'), limit(100)), snapshot => {
      setMovements(snapshot.docs.map(item => ({ ...item.data(), id: item.id } as StockMovement)));
      setLoadingMovements(false);
    }, () => {
      setMovements([]);
      setMovementLoadError(true);
      setLoadingMovements(false);
    });
  }, [isAdmin, movementRetry]);

  const loadStockSecurityStatus = async () => {
    try {
      const response = await authenticatedFetch('/api/admin/stock/destructive-authorization');
      if (!response.ok) throw new Error('Falha ao consultar proteção do estoque.');
      const payload = await parseApiJson<{ configured?: boolean }>(response);
      setStockSecurityConfigured(Boolean(payload.configured));
    } catch {
      setStockSecurityConfigured(null);
    }
  };

  useEffect(() => {
    if (isAdmin) void loadStockSecurityStatus();
  }, [isAdmin]);

  // Search & Filters of main catalog grid
  const [searchQuery, setSearchQuery] = useState('');
  const [stockGroupFilter, setStockGroupFilter] = useState<StockGroup>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [lineFilter, setLineFilter] = useState<'all' | 'force' | 'mark' | 'prime' | 'limited' | 'essentials' | 'streetwear'>('all');
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'critical' | 'out_of_stock' | 'normal'>('all');
  const [expandedVariantIds, setExpandedVariantIds] = useState<Set<string>>(() => new Set());
  const toggleVariantDetails = (id: string) => setExpandedVariantIds(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });


  // Slide Drawer details overlay
  const [drawerItem, setDrawerItem] = useState<any | null>(null);
  const [drawerItemType, setDrawerItemType] = useState<'shirt' | 'product' | null>(null);
  const [drawerActiveTab, setDrawerActiveTab] = useState<'details' | 'stock' | 'history' | 'media'>('details');

  // Edit fields within Drawer
  const [editName, setEditName] = useState('');
  const [editSku, setEditSku] = useState('');
  const [editLine, setEditLine] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [editPrice, setEditPrice] = useState('0');
  const [editHeadline, setEditHeadline] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTags, setEditTags] = useState('');
  const [isSavingDetails, setIsSavingDetails] = useState(false);

  // Dialog states
  const [qrCodeItem, setQrCodeItem] = useState<any | null>(null);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<any | null>(null);
  const [deleteConfirmType, setDeleteConfirmType] = useState<'product' | null>(null);


  // Audit Logs Tab filters
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | 'Produção' | 'Venda Local' | 'Ajuste' | 'Entrada' | 'Saída'>('all');
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyPeriod, setHistoryPeriod] = useState<'all' | 'today' | '7days' | 'month' | 'custom'>('all');
  const [startDateStr, setStartDateStr] = useState('');
  const [endDateStr, setEndDateStr] = useState('');

  // Audio confirmation feedback
  const playStockBeep = (type: 'success' | 'error') => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      if (type === 'success') {
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gainNode.gain.setValueAtTime(0.06, ctx.currentTime);
        osc.start();
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
        osc.stop(ctx.currentTime + 0.15);
      } else {
        osc.frequency.setValueAtTime(180, ctx.currentTime);
        gainNode.gain.setValueAtTime(0.12, ctx.currentTime);
        osc.start();
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
        osc.stop(ctx.currentTime + 0.28);
      }
    } catch {
      // Safe ignore audio context blocker
    }
  };

  // 1. Fetch real-time products collection & align with Static Products
  useEffect(() => {
    setLoadingProducts(true);
    const unsubscribe = onSnapshot(collection(db, 'products'), (snapshot) => {
      const dynamicData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      const merged = staticProducts.map(staticP => {
        const dynamicP = dynamicData.find((p: any) => p.id === staticP.id || p.slug === staticP.slug);
        return dynamicP ? { ...staticP, ...dynamicP } : staticP;
      });
      dynamicData.forEach((dynamicP: any) => {
        if (!staticProducts.some(sp => sp.id === dynamicP.id || sp.slug === dynamicP.slug)) {
          merged.push(dynamicP);
        }
      });
      setRawProducts(merged);
      setProductLoadError(false);
      setLoadingProducts(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'products');
      setProductLoadError(true);
      setLoadingProducts(false);
    });
    return () => unsubscribe();
  }, []);

  // Unified items pipeline
  const unifiedStockItems = useMemo(() => {
    const items: any[] = [];
    // The inventory document is the authoritative source. During the first
    // Firestore snapshot after a new product is saved, however, the product
    // mirror can arrive one render before its inventory document. Show that
    // just-saved quantity in the management list only while no inventory
    // document exists yet; never use it to override an existing authority.
    const getDisplayedStock = (product: Partial<Product>) => {
      const isPrinted = inferStockGroup(product, ['force','mark','prime'].includes(product.slug || '') ? 'shirt' : 'product') === 'printed';
      const hasInventoryDocument = Boolean(
        (product.slug && inventory[product.slug]) ||
        (product.id && inventory[product.id])
      );
      if (hasInventoryDocument) {
        const item = (product.slug && inventory[product.slug]) || (product.id && inventory[product.id]);
        if (isPrinted) return Object.values(countedReadyInventory(item)?.variants || {}).reduce<number>((sum, v: any) => sum + (Number(v.physicalQuantity) || 0), 0);
        return Math.max(0, Number(item?.physicalQuantity) || 0);
      }

      if (isPrinted) return 0;
      const variantTotal = Object.values(product.variantsStock || {}).reduce(
        (sum, quantity) => sum + Math.max(0, Number(quantity) || 0),
        0
      );
      return variantTotal || Math.max(0, Number(product.stock) || 0);
    };

    // 1. Basic T-Shirt Bases
    const bases = products.filter(p => isOperationalStockProduct(p) && (p.slug === 'force' || p.slug === 'mark' || p.slug === 'prime'));
    bases.forEach((b, idx) => {
      const consolidatedStock = getDisplayedStock(b);
      items.push({
        ...b,
        unifiedId: `shirt_${b.id || b.slug}_${idx}`,
        unifiedType: 'shirt',
        stockGroup: inferStockGroup(b, 'shirt'),
        sku: (b.slug || 'shirt').toUpperCase(),
        displayCategory: getStockCategory({ ...b, parentSlug: b.slug }),
        linha: (b.slug || 'shirt').toUpperCase(),
        baseModel: b.baseModel || 'Oversized Premium 240GSM',
        totalStock: consolidatedStock,
        status: normalizeProductStatus(b.status),
        minStock: Math.max(1, Number(b.minStock) || 1)
      });
    });

    // 2. Catalog Products
    const catalogProds = products.filter(p => isOperationalStockProduct(p) && p.slug !== 'force' && p.slug !== 'mark' && p.slug !== 'prime');
    catalogProds.forEach((p, idx) => {
      const consolidatedStock = getDisplayedStock(p);
      items.push({
        ...p,
        unifiedId: `product_${p.id || p.slug || 'item'}_${idx}`,
        unifiedType: 'product',
        stockGroup: inferStockGroup(p, 'product'),
        sku: (p.sku || p.slug || 'PROD').toUpperCase(),
        displayCategory: getStockCategory(p),
        linha: p.collection?.toUpperCase() || p.parentSlug?.toUpperCase() || 'SEM LINHA',
        baseModel: p.baseModel || 'Sem modelo base informado',
        totalStock: consolidatedStock,
        status: normalizeProductStatus(p.status),
        minStock: Math.max(1, Number(p.minStock) || 1)
      });
    });

    return items.map(item => {
      const ownInventory = (item.slug && inventory[item.slug]) || (item.id && inventory[item.id]) || undefined;
      const physicalRows = buildStockVariantRows(item, item.stockGroup === 'printed' ? countedReadyInventory(ownInventory) : ownInventory);
      const identifiers = new Set([item.id, item.slug].filter(Boolean));
      const publicProduct = item.stockGroup === 'printed'
        ? saleCatalog?.products.find(product => [product.id, product.slug].some(id => id && identifiers.has(id)))
        : undefined;
      const projection = publicProduct && (saleCatalog?.availability[publicProduct.slug] || saleCatalog?.availability[publicProduct.id]);
      const validProjection = projection && typeof projection.availableQuantity === 'number' && Number.isFinite(projection.availableQuantity)
        && projection.variants && typeof projection.variants === 'object';
      return {
        ...item,
        variantRows: validProjection ? withSaleAvailability(physicalRows, projection) : physicalRows,
        saleAvailability: validProjection ? {
          quantity: Math.max(0, projection.availableQuantity),
          shared: publicProduct.fulfillment === 'made_to_order'
        } : undefined,
        identity: stockProductIdentity(item, stockDesigns),
        duplicateReference: hasDuplicateProductReference(item.sku, duplicateReferences)
      };
    });
  }, [products, inventory, stockDesigns, duplicateReferences, saleCatalog]);

  const stockForReview = useMemo(() => Object.entries(inventory).flatMap(([slug, value]) => {
    const product = products.find(p => p.slug === slug || p.id === slug);
    if (product && isOperationalStockProduct(product)) return [];
    if (!value.physicalQuantity && !value.reservedQuantity) return [];
    return [{ slug, name:product?.name || slug, physical:value.physicalQuantity, reserved:value.reservedQuantity, reason:product ? 'Cadastro arquivado ou fora dos sete tipos' : 'Sem cadastro de produto vinculado' }];
  }), [inventory,products]);

  const valuation = useMemo(() => {
    const used = new Set<string>();
    const review = new Set(stockForReview.map(row => row.slug));
    const rows: ValuedProduct[] = [];
    for (const product of unifiedStockItems) {
      const key = [product.slug, product.id].find(id => id && inventory[id]);
      if (key && used.has(key)) {
        review.add(key);
        continue;
      }
      if (key) used.add(key);
      const stored = key ? inventory[key] : undefined;
      const rawVariants = Object.values(stored?.variants || {});
      const counted = product.stockGroup === 'printed' ? countedReadyInventory(stored) : stored;
      const variants = Object.values(counted?.variants || {}) as { physicalQuantity: number }[];
      const quantity = variants.length
        ? variants.reduce((total, variant) => total + Math.max(0, variant.physicalQuantity), 0)
        : product.stockGroup === 'printed' ? 0 : Math.max(0, stored?.physicalQuantity || 0);
      if ((!stored && product.totalStock > 0)
        || (product.stockGroup === 'printed' && (stored?.physicalQuantity || 0) > quantity)) review.add(key || product.id);
      if (rawVariants.some(variant => !Number.isSafeInteger(variant.physicalQuantity) || variant.physicalQuantity < 0)) {
        review.add(key || product.id);
      }

      const privateCost = costsByProductId[product.id];
      const cost = Number(privateCost?.costPrice ?? privateCost?.cost ?? product.costPrice ?? product.cost);
      const unitCostCents = Number.isFinite(cost) && cost > 0 ? Math.round(cost * 100) : null;
      const partial = !privateCost || ['partial', 'estimated'].includes(String(privateCost.costCalculation?.coverage));
      rows.push({
        id: product.id, slug: product.slug, name: product.name || product.slug,
        reference: product.sku || product.slug, category: product.displayCategory,
        type: 'product', unit: 'un.', quantity, unitCostCents,
        costStatus: unitCostCents === null ? 'missing' : partial ? 'partial' : 'recorded',
        price: Number(product.price) || 0, recipe: privateCost?.costCalculation,
      });
    }
    for (const [id, entry] of Object.entries(inventory)) {
      if (!used.has(id) && (entry.physicalQuantity > 0 || entry.reservedQuantity > 0)) review.add(id);
    }
    return { rows, reviewCount: review.size };
  }, [unifiedStockItems, inventory, costsByProductId, stockForReview]);

  // Keep registered products and their color/size variants as separate counts.
  const stats = useMemo(() => {
    let totalStockVolume = 0;
    let plainProductsCount = 0;
    let printedProductsCount = 0;
    let skuCount = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    let activeProductsCount = 0;
    let inactiveProductsCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    unifiedStockItems.forEach(item => {
      if (normalizeProductStatus(item.status) === 'active' || item.stockGroup === 'plain' && normalizeProductStatus(item.status) === 'draft') activeProductsCount++;
      else inactiveProductsCount++;
      if (item.stockGroup === 'plain') plainProductsCount++;
      if (item.stockGroup === 'printed') printedProductsCount++;
      const variants = summarizeStockVariants(item.variantRows);
      skuCount += variants.skuCount;
      activeCount += variants.activeCount;
      inactiveCount += variants.inactiveCount;
      lowStockCount += variants.criticalCount;
      outOfStockCount += variants.outCount;
    });

    totalStockVolume = summarizeStockFamilies(unifiedStockItems).reduce((sum,family)=>sum+family.physical,0);
    return { totalItems: unifiedStockItems.length, plainProductsCount, printedProductsCount, totalStockVolume, skuCount, activeProductsCount, inactiveProductsCount, activeCount, inactiveCount, lowStockCount, outOfStockCount };
  }, [unifiedStockItems]);

  const categoryOptions = useMemo(() => {
    const categories = new Map<string, string>();
    unifiedStockItems.forEach(item => {
      const category = String(item.displayCategory || item.category || '').trim();
      if (category && !categories.has(category.toLocaleLowerCase('pt-BR'))) {
        categories.set(category.toLocaleLowerCase('pt-BR'), category);
      }
    });
    return [...categories.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [unifiedStockItems]);

  // Main list filters
  const filteredItems = useMemo(() => {
    return unifiedStockItems.filter(item => {
      if (!selectedFamily || stockFamily(item) !== selectedFamily) return false;
      // 1. Operational stock division: blank bases versus ready-to-sell printed products.
      if (stockGroupFilter !== 'all' && item.stockGroup !== stockGroupFilter) return false;

      if (categoryFilter !== 'all' && String(item.displayCategory || item.category || '').trim().toLocaleLowerCase('pt-BR') !== categoryFilter) return false;

      // 2. Line Filter
      if (lineFilter !== 'all') {
        const lineVal = lineFilter === 'limited' ? 'edição limitada' : lineFilter.toLowerCase();
        const itemLine = (item.linha || item.parentSlug || '').toLowerCase();
        if (!itemLine.includes(lineVal)) return false;
      }

      // 3. Stock Level Filter
      if (stockStatusFilter === 'out_of_stock' && !item.variantRows.some((row: any) => row.status === 'out')) return false;
      if (stockStatusFilter === 'critical' && !item.variantRows.some((row: any) => row.status === 'critical')) return false;
      if (stockStatusFilter === 'normal' && !item.variantRows.some((row: any) => row.status === 'safe')) return false;

      // 4. Smart search queries
      if (searchQuery.trim()) {
        if (!matchesStockProduct(item.identity.searchable, searchQuery) && !item.variantRows.some((row: any) => matchesStockProduct(`${row.sku} ${row.color} ${row.size}`, searchQuery))) return false;
      }

      return true;
    });
  }, [unifiedStockItems, selectedFamily, stockGroupFilter, categoryFilter, lineFilter, stockStatusFilter, searchQuery]);

  // Chronological Logs Filtering
  const filteredMovements = useMemo(() => {
    return movements.map(m => stockMovementDisplay(m, products)).filter(m => {
      // 1. Filter by query
      const q = historyQuery.toLowerCase();
      const matchesSearch = !q ||
        (m.productName || '').toLowerCase().includes(q) ||
        (m.variantKey || '').toLowerCase().includes(q) ||
        (m.operator || '').toLowerCase().includes(q) ||
        (m.notes || '').toLowerCase().includes(q);

      // 2. Filter by type
      const matchesType = historyTypeFilter === 'all' || m.type === historyTypeFilter ||
        (historyTypeFilter === 'Produção' && m.type === 'Entrada') ||
        (historyTypeFilter === 'Venda Local' && m.type === 'Saída');

      if (!matchesSearch || !matchesType) return false;

      // 3. Filter by period
      if (historyPeriod === 'all') return true;
      if (!m.createdAt) return false;
      const mDate = m.createdAt.toDate ? m.createdAt.toDate() : new Date(m.createdAt);

      if (historyPeriod === 'today') {
        const today = new Date();
        today.setHours(0,0,0,0);
        return mDate >= today;
      }

      if (historyPeriod === '7days') {
        const threshold = new Date();
        threshold.setDate(threshold.getDate() - 7);
        return mDate >= threshold;
      }

      if (historyPeriod === 'month') {
        const threshold = new Date();
        threshold.setDate(1);
        threshold.setHours(0,0,0,0);
        return mDate >= threshold;
      }

      if (historyPeriod === 'custom') {
        const start = startDateStr ? new Date(`${startDateStr}T00:00:00`) : null;
        const end = endDateStr ? new Date(`${endDateStr}T23:59:59`) : null;
        if (start && mDate < start) return false;
        if (end && mDate > end) return false;
        return true;
      }

      return true;
    });
  }, [movements, products, historyQuery, historyTypeFilter, historyPeriod, startDateStr, endDateStr]);

  // Image display resolver
  const getItemImage = (item: any) => {
    if (item.imageUrl) return item.imageUrl;
    if (item.image) return item.image;
    if (item.images && item.images.length > 0 && item.images[0]) return item.images[0];
    return 'https://images.unsplash.com/photo-1521572267360-ee0c2909d518?q=80&w=300&auto=format&fit=crop';
  };

  // Export CSV Handler
  const handleExportCSV = () => {
    if (unifiedStockItems.length === 0) {
      toast.error('Nenhum item disponível para exportação.');
      return;
    }
    const headers = ['ID', 'Nome', 'SKU', 'Categoria', 'Linha', 'Preco (R$)', 'Custo (R$)', 'Estoque Total', 'Status'];
    const rows = unifiedStockItems.map(item => [
      item.id || item.slug,
      `"${(item.name || '').replace(/"/g, '""')}"`,
      item.sku || item.slug,
      `"${(item.displayCategory || item.category || '').replace(/"/g, '""')}"`,
      item.linha || 'EXCLUSIVO',
      (item.price || 0).toFixed(2),
      (item.costPrice || 0).toFixed(2),
      item.totalStock || 0,
      item.status || 'Ativa'
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `catalogo_estoque_fpac_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Relatório do catálogo/estoque exportado com sucesso!');
  };

  // Import CSV/JSON Handler
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      if (file.name.endsWith('.json')) {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          if (item.name) {
            await addDoc(collection(db, 'products'), {
              name: item.name,
              slug: item.slug || item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              sku: item.sku || `SKU-${Date.now()}`,
              price: Number(item.price) || 0,
              category: item.category || OVERSIZED_CATEGORY,
              collection: item.collection || 'FORCE',
              status: normalizeProductStatus(item.status),
              createdAt: new Date(),
              updatedAt: new Date()
            });
          }
        }
        toast.success(`${list.length} produtos importados via JSON!`);
      } else {
        toast.success('Arquivo lido com sucesso!');
      }
    } catch (err) {
      console.error('Erro na importação:', err);
      toast.error('Formato de arquivo inválido.');
    } finally {
      if (importFileInputRef.current) importFileInputRef.current.value = '';
    }
  };

  // Prompt 03: Reset do Catálogo (Reset Total do Zero)
  const handleResetCatalog = async () => {
    if (!destructiveCode) {
      toast.error('Informe a senha de autorização para resetar.');
      return;
    }
    setIsResetting(true);
    try {
      const response = await authenticatedFetch('/api/admin/stock/catalog-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorizationCode: destructiveCode })
      });
      const payload = await parseApiJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(payload.error || 'Não foi possível resetar o estoque.');

      toast.success('Catálogo reinicializado com sucesso! A loja está pronta para novos cadastros do zero.');
      setIsResetModalOpen(false);
      setDestructiveCode('');
    } catch (error) {
      console.error('Erro ao reiniciar catálogo:', error);
      toast.error('Erro ao reiniciar catálogo.');
    } finally {
      setIsResetting(false);
    }
  };


  // Adjust product size variants inside Drawer
  const handleAdjustProductVariant = async (color: string, size: string, change: number, isAbsolute = false) => {
    if (!drawerItem) return;
    const vKey = `${color}_${size}`;
    const slug = drawerItem.slug;
    const inv = inventory[slug];
    const currentStock = Number(inv?.variants?.[vKey]?.stock) || 0;
    const targetStock = isAbsolute ? Math.max(0, change) : Math.max(0, currentStock + change);
    const difference = isAbsolute ? (targetStock - currentStock) : change;

    if (difference === 0) return;

    if (!isAbsolute && currentStock + change < 0) {
      toast.error('Erro: Operação deixaria o estoque negativo.');
      playStockBeep('error');
      return;
    }

    try {
      await updateVariantStockInDb(
        slug,
        vKey,
        targetStock,
        user?.email || 'Administrador'
      );

      playStockBeep('success');
      toast.success('Estoque atualizado!');

    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Falha de sincronização física.');
      playStockBeep('error');
    }
  };

  // Save detailed item updates in Drawer
  const handleSaveItemDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawerItem || !drawerItemType) return;

    setIsSavingDetails(true);
    try {
      const docRef = doc(db, 'products', drawerItem.id);
      const tagsArr = editTags.split(',').map(t => t.trim()).filter(Boolean);
      const updatedFields = {
        name: editName,
        slug: editSku.toLowerCase().trim(),
        headline: editHeadline,
        description: editDesc,
        price: Number(editPrice) || 0,
        category: editCategory,
        parentSlug: editLine === 'EXCLUSIVO' ? '' : editLine.toLowerCase(),
        status: editStatus === 'Rascunho' ? 'draft' : 'active',
        tags: tagsArr,
        updatedAt: new Date()
      };

      await updateDoc(docRef, updatedFields);
      setDrawerItem((prev: any) => ({ ...prev, ...updatedFields }));
      toast.success('Detalhes do catálogo atualizados!');
      playStockBeep('success');
    } catch (err: any) {
      console.error(err);
      toast.error('Falha de atualização: ' + err.message);
      playStockBeep('error');
    } finally {
      setIsSavingDetails(false);
    }
  };

  // Delete product cleanly
  const handleDeleteItem = async () => {
    if (!deleteConfirmItem || !deleteConfirmType) return;
    if (!destructiveCode) {
      toast.error('Informe a senha de autorização para excluir.');
      return;
    }

    try {
      const productId = String(deleteConfirmItem.id || '').trim();
      if (!productId) throw new Error('Produto sem identificador válido.');
      const response = await authenticatedFetch(`/api/admin/stock/products/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorizationCode: destructiveCode })
      });
      const payload = await parseApiJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(payload.error || 'Não foi possível excluir o produto.');
      toast.success('Produto deletado do catálogo!');

      playStockBeep('success');
      setDeleteConfirmItem(null);
      setDeleteConfirmType(null);
      setDestructiveCode('');
      if (drawerItem && drawerItem.id === deleteConfirmItem.id) {
        setDrawerItem(null);
        setDrawerItemType(null);
      }
    } catch (err: any) {
      console.error(err);
      toast.error('Erro de deleção: ' + err.message);
      playStockBeep('error');
    }
  };

  const handleSaveStockSecurity = async () => {
    if (newStockSecurityCode.length < 8) {
      toast.error('Use uma senha com pelo menos 8 caracteres.');
      return;
    }
    setIsSavingStockSecurity(true);
    try {
      const response = await authenticatedFetch('/api/admin/stock/destructive-authorization', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: newStockSecurityCode, currentCode: currentStockSecurityCode })
      });
      const payload = await parseApiJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(payload.error || 'Não foi possível salvar a senha.');
      setStockSecurityConfigured(true);
      setNewStockSecurityCode('');
      setCurrentStockSecurityCode('');
      setIsStockSecurityOpen(false);
      toast.success('Proteção de reset e exclusão configurada.');
    } catch (error: any) {
      toast.error(error.message || 'Falha ao configurar proteção.');
    } finally {
      setIsSavingStockSecurity(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center p-4 bg-white text-center">
        <AlertTriangle size={48} className="text-[#eab308] mb-4" />
        <h1 className="text-2xl font-black uppercase mb-2 tracking-tighter">Acesso Restrito</h1>
        <p className="text-sm text-gray-500 uppercase tracking-widest font-bold max-w-md">
          Sua conta não possui permissão de administrador para operar a central de estoque e financeiro da F PAC.
        </p>
      </div>
    );
  }

  const navigation = <nav aria-label="Visualizações do estoque" className="flex flex-wrap gap-2">
    {([['stock', 'Gestão de estoque'], ['valuation', 'Valor em estoque']] as const).map(([tab, label]) =>
      <button type="button" key={tab} aria-pressed={activeSubTab === tab} onClick={() => setActiveSubTab(tab)}
        className={cn('min-h-11 rounded border border-black px-4 text-sm font-bold', activeSubTab === tab ? 'bg-black text-white' : 'bg-white text-black')}>
        {label}
      </button>)}
  </nav>;
  const productDrawer = <ProductManagementDrawer
    isOpen={isProductDrawerOpen}
    onClose={() => setIsProductDrawerOpen(false)}
    product={selectedProductForDrawer}
    onSaveSuccess={() => {}}
    initialProductFinish={newProductFinish}
    initialStockFamily={selectedFamily}
  />;
  if (activeSubTab === 'valuation') return <div className="space-y-4">
    {navigation}
    <StockValuation products={valuation.rows} reviewCount={valuation.reviewCount}
      loading={invLoading || loadingProducts || costsLoading}
      sourceError={[inventoryError, productLoadError ? 'Falha ao carregar o cadastro de produtos.' : '', costsError].filter(Boolean).join(' ')}
      onOpenProduct={handleOpenEditProduct} />
    {productDrawer}
  </div>;

  return (
    <div className="space-y-4">
      {navigation}
      {/* 1. HERO HEADER - ESTAMPAS STANDARD PATTERN */}
      <div className="bg-black text-white px-4 md:px-8 py-4 md:py-6 border-b-2 border-[#eab308] relative overflow-hidden">
        <div className="absolute right-0 bottom-0 opacity-10 translate-x-12 translate-y-12 pointer-events-none">
          <Layers size={200} className="text-white" />
        </div>
        
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="bg-[#eab308] text-black px-2 py-0.5 text-[8px] font-black uppercase tracking-widest font-mono">
                SGC v2.4
              </span>
              <span className="text-gray-400 text-[9px] font-bold uppercase tracking-[0.2em] font-sans">
                • CENTRAL DE CONTROLE DE ESTOQUE
              </span>
            </div>
            
            <h1 className="text-xl md:text-2xl font-black uppercase tracking-tight italic font-sans">
              GESTÃO DE <span className="text-[#eab308]">PRODUTOS & ESTOQUE</span>
            </h1>
          </div>

          <div className="flex flex-wrap gap-2">
            <button onClick={handleCompleteCosts} disabled={completingCosts} className="bg-white/10 text-white hover:bg-white/20 disabled:opacity-50 px-3 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 border border-white/20">
              <RefreshCw size={13} /> {completingCosts ? 'Preenchendo custos...' : 'Preencher custos zerados'}
            </button>
            <button
              onClick={() => importFileInputRef.current?.click()}
              className="bg-white/10 text-white hover:bg-white/20 transition-all px-3 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer border border-white/20"
            >
              <Upload size={13} /> Importar
            </button>
            <button
              onClick={handleExportCSV}
              className="bg-white/10 text-white hover:bg-white/20 transition-all px-3 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer border border-white/20"
            >
              <Download size={13} /> Exportar CSV
            </button>
            <button
              onClick={() => document.getElementById('inventory-list-section')?.scrollIntoView({ behavior: 'smooth' })}
              className="bg-white/10 text-white hover:bg-white/20 transition-all px-3 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer border border-white/20"
            >
              <FileText size={13} /> Relatórios
            </button>
            <button
              onClick={() => setIsResetModalOpen(true)}
              className="bg-rose-950/80 text-rose-300 hover:bg-rose-900 border border-rose-800 transition-all px-3 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={13} /> Reset do Catálogo
            </button>
          </div>
        </div>
      </div>

      {/* 2. INDICATOR CARDS (KPIs) - ESTAMPAS STANDARD PATTERN */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 -translate-y-3 relative z-20">
        {costCompletion && <div role="status" className="mb-4 border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p>{costCompletion.updated} custos preenchidos com os cadastros de precificação. {costCompletion.preserved} valores existentes preservados. Os custos calculados são referências parciais; confira os componentes pendentes no produto.</p>
          {costCompletion.unresolved.length > 0 && <p className="mt-2">Sem regra compatível: {costCompletion.unresolved.map(item => item.name).join(', ')}.</p>}
        </div>}
        {inventoryError && <p role="alert" className="mb-4 border border-red-300 bg-red-50 p-4 text-sm text-red-900">{inventoryError} Os totais não foram confirmados.</p>}
        {productLoadError && <p role="alert" className="mb-4 border border-red-300 bg-red-50 p-4 text-sm text-red-900">Não foi possível carregar os produtos. Os números abaixo podem estar incompletos. Atualize a página e confira sua sessão.</p>}
        {!loadingProducts && !productLoadError && products.length === 0 && <p role="status" className="mb-4 border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">Nenhum produto cadastrado foi encontrado. Registros antigos de estoque e pedidos são preservados, mas não criam produtos automaticamente na loja.</p>}
        <div hidden={Boolean(inventoryError) || productLoadError} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {([
            { label: 'Volume total', value: stats.totalStockVolume, unit: 'unidades', tone: 'text-black', filter: null },
            { label: 'SKUs / variações', value: `${stats.totalItems} / ${stats.skuCount}`, unit: 'produtos / cor + tamanho', tone: 'text-black', filter: null },
            { label: 'Ativos', value: `${stats.activeProductsCount} / ${stats.activeCount}`, unit: 'produtos / variações', tone: 'text-emerald-700', filter: null },
            { label: 'Inativos', value: `${stats.inactiveProductsCount} / ${stats.inactiveCount}`, unit: 'produtos / variações', tone: 'text-neutral-500', filter: null },
            { label: 'Estoque crítico', value: stats.lowStockCount, unit: 'alertas', tone: 'text-amber-700', filter: 'critical' },
            { label: 'Esgotados', value: stats.outOfStockCount, unit: 'alertas', tone: 'text-rose-600', filter: 'out_of_stock' },
          ] as const).map(card => {
            const contents = (
              <>
                <span className="block text-[8px] font-black uppercase tracking-wider text-gray-500">{card.label}</span>
                <span className={`mt-1 block font-mono text-xl font-black tabular-nums ${card.tone}`}>{card.value}</span>
                <span className="text-[8px] font-bold uppercase text-gray-400">{card.unit}</span>
              </>
            );
            const classes = "min-h-[84px] border border-black/10 bg-white p-3 text-left shadow-sm transition-shadow hover:shadow";
            return card.filter ? (
              <button
                key={card.label}
                type="button"
                className={classes}
                onClick={() => {
                  setStockStatusFilter(card.filter);
                  document.getElementById('inventory-list-section')?.scrollIntoView({ behavior: 'smooth' });
                }}
                aria-label={`Filtrar ${card.label}: ${card.value} variações`}
              >{contents}</button>
            ) : <div key={card.label} className={classes}>{contents}</div>;
          })}
        </div>
      </div>

      {/* Hidden file input for imports */}
      <input
        type="file"
        ref={importFileInputRef}
        onChange={handleImportFile}
        accept=".json,.csv"
        className="hidden"
      />

      <section aria-label="Conferência de disponibilidade" className="mb-4 rounded-lg border border-black/10 bg-white p-4 text-sm">
        <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={checkingAvailability} onClick={() => checkAvailability()} className="min-h-11 rounded border border-black/20 px-3 font-bold disabled:opacity-50">{checkingAvailability ? 'Conferindo…' : 'Conferir disponibilidade'}</button>
        <span className="text-xs text-gray-600">Confere bloqueios desatualizados em todos os estoques, sem alterar peças ou reservas.</span></div>
        {availabilityAudit && <div role="status" className="mt-3 space-y-2"><p>{availabilityAudit.checked} estoques conferidos. {availabilityAudit.issues.length} bloqueio(s) desatualizado(s).{availabilityAudit.repaired && ` ${availabilityAudit.repaired.length} corrigido(s).`}</p>
          {availabilityAudit.issues.length > 0 && <><ul className="max-h-40 list-disc overflow-y-auto pl-5 text-xs">{availabilityAudit.issues.map((issue: any) => <li key={issue.productSlug}>{rawProducts.find(product => [product.id, product.slug].includes(issue.productSlug))?.name || issue.productSlug}: {issue.availableQuantity} un. livres</li>)}</ul><button type="button" disabled={checkingAvailability} onClick={() => checkAvailability(true)} className="min-h-11 rounded bg-black px-3 font-bold text-white disabled:opacity-50">Corrigir disponibilidade calculada</button></>}
        </div>}
      </section>
      <StockFamilyOverview items={unifiedStockItems} selected={selectedFamily} loading={invLoading || loadingProducts || productLoadError || Boolean(inventoryError)} onSelect={family => { setSelectedFamily(family); setCategoryFilter('all'); setStockGroupFilter('all'); setLineFilter('all'); setStockStatusFilter('all'); setSearchQuery(''); }} />
      {stockForReview.length > 0 && <details className="mx-auto max-w-7xl rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm"><summary className="cursor-pointer font-bold">{stockForReview.length} registros de saldo preservados para conferência</summary><p className="my-3 text-xs">Estes registros antigos não criam outros tipos de produto. Os saldos permanecem no banco e não foram transferidos, zerados ou somados automaticamente aos sete tipos.</p><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr><th className="p-2">Referência</th><th className="p-2">Saldo registrado</th><th className="p-2">Reservado</th><th className="p-2">Conferência</th></tr></thead><tbody>{stockForReview.map(row => <tr key={row.slug}><td className="p-2">{row.name}<span className="block font-mono text-[10px]">{row.slug}</span></td><td className="p-2">{row.physical}</td><td className="p-2">{row.reserved}</td><td className="p-2">{row.reason}</td></tr>)}</tbody></table></div></details>}
      <details className="mx-auto max-w-7xl rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"><summary className="cursor-pointer font-bold">Conferência e separação de saldos por gola e fornecedor</summary><div className="mt-3"><GarmentModelStockPanel /></div></details>
      <div className="space-y-6 animate-fade-in">

          {/* SECTION 3: CORE STOCK TABLE AND GRID (UNIFIED VIEW) */}
          <section id="inventory-list-section" hidden={!selectedFamily || Boolean(inventoryError) || productLoadError} className="bg-white border border-black/[0.08] shadow-sm p-6 space-y-6">
            
            {/* Control Bar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-black/[0.05] pb-5">
              <div>
                <h3 className="text-xs font-black uppercase tracking-widest italic flex items-center gap-1.5 text-neutral-800">
                  <SlidersHorizontal size={14} className="text-[#eab308]" /> ITENS DO INVENTÁRIO CADASTRO E FISCAL
                </h3>
                <p className="text-[10px] text-gray-500">O físico conta peças lisas e estampadas prontas. À venda pode incluir a mesma base lisa compartilhada entre estampas.</p>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 select-none">
                <button
                  onClick={() => handleOpenCreateProduct('plain')}
                  className="bg-[#eab308] text-black text-[9px] font-black uppercase tracking-widest px-4 py-2.5 transition-all flex items-center gap-1.5 hover:bg-black hover:text-[#eab308] shadow-md cursor-pointer"
                >
                  <Plus size={12} /> CADASTRAR PEÇA LISA
                </button>
                <button
                  onClick={() => handleOpenCreateProduct('printed')}
                  className="border border-black bg-white text-black text-[9px] font-black uppercase tracking-widest px-4 py-2.5 transition-all flex items-center gap-1.5 hover:bg-black hover:text-[#eab308]"
                >
                  <Plus size={12} /> CADASTRAR PEÇA ESTAMPADA
                </button>
                <button
                  onClick={() => setIsStockSecurityOpen(true)}
                  className="border border-neutral-300 bg-white text-neutral-700 text-[9px] font-black uppercase tracking-widest px-3 py-2.5 transition-all flex items-center gap-1.5 hover:border-black"
                  title="Senha para reset e exclusão de estoque"
                >
                  <Settings size={12} /> {stockSecurityConfigured ? 'SEGURANÇA' : 'DEFINIR SENHA'}
                </button>
                <button
                  onClick={() => {
                    setSearchQuery('');
                    setStockGroupFilter('all');
                    setCategoryFilter('all');
                    setLineFilter('all');
                    setStockStatusFilter('all');
                  }}
                  className="bg-neutral-100 text-gray-500 text-[9px] font-black uppercase tracking-widest px-3 py-2.5 transition-all border border-neutral-200 hover:text-black hover:bg-neutral-200"
                >
                  Limpar Filtros
                </button>
              </div>
            </div>

            {/* Primary operational division */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 select-none" role="tablist" aria-label="Divisão do estoque">
              {([
                ['all', 'Todos os produtos', stats.totalItems],
                ['plain', 'Produtos lisos', stats.plainProductsCount],
                ['printed', 'Produtos estampados', stats.printedProductsCount]
              ] as const).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={stockGroupFilter === value}
                  onClick={() => setStockGroupFilter(value)}
                  className={cn(
                    'min-h-12 px-4 py-3 border text-[10px] font-black uppercase tracking-wider flex items-center justify-between transition-colors',
                    stockGroupFilter === value
                      ? 'bg-black text-[#eab308] border-black'
                      : 'bg-neutral-50 text-neutral-600 border-black/10 hover:border-[#eab308]'
                  )}
                >
                  <span>{label}</span>
                  <span className={cn('px-2 py-0.5 text-[9px]', stockGroupFilter === value ? 'bg-[#eab308] text-black' : 'bg-white text-neutral-700')}>{count}</span>
                </button>
              ))}
            </div>

            {/* Smart Filters Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 select-none">
              {/* Stock division selector */}
              <div>
                <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Tipo no Estoque</label>
                <select 
                  value={stockGroupFilter}
                  onChange={e => setStockGroupFilter(e.target.value as StockGroup)}
                  className="w-full bg-neutral-50 border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                >
                  <option value="all">Todos os produtos</option>
                  <option value="plain">Produtos lisos / bases</option>
                  <option value="printed">Produtos estampados</option>
                </select>
              </div>

              <div>
                <label htmlFor="stock-category-filter" className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Categoria</label>
                <select
                  id="stock-category-filter"
                  value={categoryFilter}
                  onChange={event => setCategoryFilter(event.target.value)}
                  className="w-full bg-neutral-50 border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                >
                  <option value="all">Todas as categorias</option>
                  {categoryOptions.map(category => <option key={category} value={category.toLocaleLowerCase('pt-BR')}>{category}</option>)}
                </select>
              </div>

              {/* Model/Line Selector */}
              <div>
                <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Linha Comercial</label>
                <select 
                  value={lineFilter} 
                  onChange={e => setLineFilter(e.target.value as any)}
                  className="w-full bg-neutral-50 border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                >
                  <option value="all">Todas as linhas</option>
                  <option value="force">FORCE</option>
                  <option value="mark">MARK</option>
                  <option value="prime">PRIME</option>
                  <option value="limited">Edição limitada</option>
                  <option value="essentials">ESSENTIALS</option>
                  <option value="streetwear">STREETWEAR</option>
                </select>
              </div>

              {/* Stock Status Selector */}
              <div>
                <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Nível de Alerta</label>
                <select 
                  value={stockStatusFilter} 
                  onChange={e => setStockStatusFilter(e.target.value as any)}
                  className="w-full bg-neutral-50 border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                >
                  <option value="all">Todos os Itens</option>
                  <option value="normal">Estoque Normal / Seguro</option>
                  <option value="critical">🚨 Alerta Crítico (Baixo)</option>
                  <option value="out_of_stock">❌ Zerados (Esgotado)</option>
                </select>
              </div>

              {/* Search input */}
              <div>
                <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Busca Inteligente</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Pesquisar por produto, estampa, SKU ou tag..."
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    className="w-full bg-neutral-50 border border-black/10 px-3 py-2 pr-8 text-xs focus:outline-none focus:border-[#eab308]"
                  />
                  <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                </div>
              </div>
            </div>

            {/* List Table Grid */}
            {/* Desktop Table View */}
            <div className="border border-black/[0.05] hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-neutral-50 text-[9px] font-black uppercase tracking-widest text-neutral-400 border-b border-black/[0.05]">
                    <th className="p-4">Identificação / Item</th>
                    <th className="p-4">SKU / Referência</th>
                    <th className="p-4">Linha & Categoria</th>
                    <th className="p-4 text-center">Físico Consolidado</th>
                    <th className="p-4 text-center">Mínimo</th>
                    <th className="p-4 text-center">Status</th>
                    <th className="p-4 text-right">Ações Rápidas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {invLoading || loadingProducts ? (
                    <tr>
                      <td colSpan={7} className="p-12 text-center text-gray-400 uppercase font-black text-xs animate-pulse">
                        Sincronizando banco de dados de estoque...
                      </td>
                    </tr>
                  ) : filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-12 text-center text-gray-400 uppercase font-black text-[10px] italic select-none">
                        Nenhum produto atende aos filtros indicados.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item, idx) => {
                      return (
                        <React.Fragment key={`${item.unifiedId}-table-${idx}`}>
                        <tr  
                          className="hover:bg-neutral-50/50 transition-all cursor-pointer group"
                          onClick={() => handleOpenEditProduct(item)}
                        >
                          {/* 1. Identification */}
                          <td className="p-4">
                            <div className="flex items-center gap-3">
                              <img 
                                src={getItemImage(item)} 
                                alt={item.name} 
                                className="w-11 h-11 object-cover bg-neutral-100 border border-black/[0.05] shadow-xs shrink-0 rounded-xs"
                                referrerPolicy="no-referrer"
                              />
                              <div>
                                <h4 className="text-[11.5px] font-black text-black tracking-tight leading-snug group-hover:text-[#eab308] transition-colors break-words">{item.identity.displayName}</h4>
                                {item.duplicateReference && <span className="block text-xs text-amber-800">SKU repetido — confira a estampa. ID: {item.id}</span>}
                                  <span className="text-[8px] text-gray-500 uppercase font-bold tracking-widest block mt-0.5">{stockCollarLabel(item) || item.displayCategory}</span>
                              </div>
                            </div>
                          </td>

                          {/* 2. SKU code */}
                          <td className="p-4 font-mono text-[10px] font-bold text-neutral-800 select-all">
                            {item.sku}
                          </td>

                          {/* 3. Model line */}
                          <td className="p-4">
                            <span className="text-[8px] font-black px-2 py-0.5 bg-black text-[#eab308] uppercase tracking-wider italic block w-fit">
                              {item.linha || 'EXCLUSIVO'}
                            </span>
                            <span className="text-[8px] text-gray-400 uppercase tracking-wide block mt-1 max-w-44">{item.baseModel}</span>
                          </td>

                          {/* 4. Total Stock Volume */}
                          <td className="p-4 text-center">
                            <div className="text-sm font-mono font-black text-black">
                              {item.totalStock} <span className="text-[9px] text-gray-400 font-sans font-bold">Un.</span>
                            </div>
                            {item.stockGroup === 'printed' && <span className="mt-1 block text-[9px] font-bold text-amber-800">{item.saleAvailability ? `À venda: ${item.saleAvailability.quantity} un.${item.saleAvailability.shared ? ' · base lisa compartilhada' : ''}` : 'Venda não confirmada'}</span>}
                          </td>

                          {/* 5. Minimum stock */}
                          <td className="p-4 text-center font-mono text-[10.5px] font-bold text-gray-400">
                            {item.minStock} un
                          </td>

                          {/* 6. Status per color and size */}
                          <td className="p-4 text-center">
                            <button
                              type="button"
                              onClick={event => { event.stopPropagation(); toggleVariantDetails(item.unifiedId); }}
                              aria-expanded={expandedVariantIds.has(item.unifiedId)}
                              aria-controls={`${item.unifiedId}-variants`}
                              aria-label={`${expandedVariantIds.has(item.unifiedId) ? 'Ocultar' : 'Mostrar'} detalhes de cor e tamanho de ${item.identity.displayName}`}
                              className="mx-auto inline-flex min-h-11 items-center justify-center gap-1 rounded-md px-1.5 text-amber-800 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600"
                            >
                              {item.stockGroup === 'printed' && <span className="text-[8px] font-bold">{item.saleAvailability ? 'Venda:' : 'Prontas:'}</span>}
                              <StockVariantStatusSummary rows={item.variantRows} />
                              <ChevronRight size={15} aria-hidden="true" className={`shrink-0 transition-transform ${expandedVariantIds.has(item.unifiedId) ? 'rotate-90' : ''}`} />
                            </button>
                          </td>

                          {/* 7. Action buttons list */}
                          <td className="p-4 text-right" onClick={e => e.stopPropagation()}>
                            <div className="flex justify-end items-center gap-1.5">
                              {/* Single Unified Manage Button */}
                              <button
                                title="Gerenciar Produto Completo + Estoque"
                                onClick={() => handleOpenEditProduct(item)}
                                className="px-3 py-1.5 bg-[#eab308] hover:bg-black hover:text-[#eab308] text-black font-black text-[10px] uppercase flex items-center gap-1.5 transition-all rounded-xs shadow-xs cursor-pointer"
                              >
                                <Settings size={12} /> ⚙️ GERENCIAR
                              </button>

                              {/* QR Code generator */}
                              <button
                                title="Gerar QR Code"
                                onClick={() => setQrCodeItem(item)}
                                className="p-2 hover:bg-neutral-100 hover:text-[#eab308] text-gray-400 transition-colors border border-transparent hover:border-neutral-200 cursor-pointer"
                              >
                                <QrCode size={13} />
                              </button>

                              {/* Delete button */}
                              <button
                                title="Excluir do Banco"
                                onClick={() => {
                                  setDeleteConfirmItem(item);
                                  setDeleteConfirmType('product');
                                }}
                                className="p-2 hover:bg-rose-50 hover:text-rose-600 text-gray-300 transition-colors border border-transparent hover:border-rose-100 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {expandedVariantIds.has(item.unifiedId) && (
                          <tr id={`${item.unifiedId}-variants`}>
                            <td colSpan={7} className="bg-neutral-50 p-4">
                              <StockVariantBreakdown rows={item.variantRows} />
                            </td>
                          </tr>
                        )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards List View */}
            <div className="block md:hidden border border-black/[0.05] bg-white divide-y divide-black/[0.05]">
              {invLoading || loadingProducts ? (
                <div className="p-12 text-center text-gray-400 uppercase font-black text-xs animate-pulse">
                  Sincronizando banco de dados de estoque...
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="p-12 text-center text-gray-400 uppercase font-black text-[10px] italic select-none">
                  Nenhum produto atende aos filtros indicados.
                </div>
              ) : (
                filteredItems.map((item, idx) => {
                  return (
                    <div 
                      key={`${item.unifiedId}-mobile-${idx}`} 
                      className="p-4 hover:bg-neutral-50/50 transition-all cursor-pointer active:bg-neutral-100 flex flex-col gap-3"
                      onClick={() => handleOpenEditProduct(item)}
                    >
                      <div className="flex items-center gap-3">
                        <img 
                          src={getItemImage(item)} 
                          alt={item.name} 
                          className="w-12 h-12 object-cover bg-neutral-100 border border-black/[0.05] shadow-xs shrink-0 rounded-xs"
                          referrerPolicy="no-referrer"
                        />
                        <div className="min-w-0 flex-1">
                          <h4 className="text-xs font-black text-black tracking-tight leading-snug break-words">{item.identity.displayName}</h4>
                          {item.duplicateReference && <span className="block text-xs text-amber-800 break-all">SKU repetido — confira a estampa. ID: {item.id}</span>}
                          <div className="flex flex-wrap gap-1.5 items-center mt-1">
                            <span className="text-[8px] text-gray-400 uppercase font-bold tracking-widest">{item.displayCategory}</span>
                            <span className="text-[8px] font-black px-1.5 py-0.2 bg-black text-[#eab308] uppercase tracking-wider italic">
                              {item.linha || 'EXCLUSIVO'}
                            </span>
                            <span className="text-[8px] text-gray-500 uppercase font-bold w-full">{item.baseModel}</span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 bg-neutral-50 p-2.5 border border-black/[0.03] text-center">
                        <div>
                          <span className="text-[7.5px] font-black text-gray-400 block uppercase">SKU / REF</span>
                          <span className="font-mono text-[9px] font-bold text-neutral-800 break-all select-all">{item.sku}</span>
                        </div>
                        <div>
                          <span className="text-[7.5px] font-black text-gray-400 block uppercase">Físico</span>
                          <span className="font-mono text-xs font-black text-black">
                            {item.totalStock} <span className="text-[8px] text-gray-400 font-sans font-bold">Un.</span>
                          </span>
                          {item.stockGroup === 'printed' && <span className="mt-1 block text-[8px] font-bold text-amber-800">{item.saleAvailability ? `À venda: ${item.saleAvailability.quantity}${item.saleAvailability.shared ? ' · base compartilhada' : ''}` : 'Venda não confirmada'}</span>}
                        </div>
                        <div>
                          <span className="text-[7.5px] font-black text-gray-400 block uppercase">Status</span>
                          <button
                            type="button"
                            onClick={event => { event.stopPropagation(); toggleVariantDetails(item.unifiedId); }}
                            aria-expanded={expandedVariantIds.has(item.unifiedId)}
                            aria-controls={`${item.unifiedId}-mobile-variants`}
                            aria-label={`${expandedVariantIds.has(item.unifiedId) ? 'Ocultar' : 'Mostrar'} detalhes de cor e tamanho de ${item.identity.displayName}`}
                            className="inline-flex min-h-10 items-center justify-center gap-1 rounded-md px-1 text-amber-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600"
                          >
                            {item.stockGroup === 'printed' && <span className="text-[8px] font-bold">{item.saleAvailability ? 'Venda:' : 'Prontas:'}</span>}
                            <StockVariantStatusSummary rows={item.variantRows} />
                            <ChevronRight size={14} aria-hidden="true" className={`shrink-0 transition-transform ${expandedVariantIds.has(item.unifiedId) ? 'rotate-90' : ''}`} />
                          </button>
                        </div>
                      </div>

                      <div onClick={event => event.stopPropagation()}>
                        {expandedVariantIds.has(item.unifiedId) && (
                          <div id={`${item.unifiedId}-mobile-variants`} className="mb-3">
                            <StockVariantBreakdown rows={item.variantRows} />
                          </div>
                        )}
                      </div>
                      <div className="flex justify-end gap-1.5" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => handleOpenEditProduct(item)}
                          className="px-3.5 py-2 bg-[#eab308] hover:bg-black hover:text-[#eab308] text-black text-[9px] font-black uppercase flex items-center gap-1.5 rounded-xs cursor-pointer shadow-xs"
                        >
                          <Settings size={12} /> ⚙️ GERENCIAR
                        </button>
                        <button
                          onClick={() => setQrCodeItem(item)}
                          className="px-2.5 py-2 bg-neutral-100 hover:bg-[#eab308] hover:text-black text-gray-600 text-[9px] font-black uppercase border border-neutral-200 rounded-xs cursor-pointer"
                        >
                          <QrCode size={11} />
                        </button>
                        <button
                          onClick={() => {
                            setDeleteConfirmItem(item);
                            setDeleteConfirmType('product');
                          }}
                          className="px-2.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 text-[9px] font-black uppercase border border-rose-100 rounded-xs cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* SECTION 4: UNIFIED AUDIT MOVEMENT LOG LIST */}
          <section className="bg-white border border-black/[0.08] shadow-sm p-6 space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-black/[0.05] pb-4 gap-4">
              <div>
                <h3 className="text-xs font-black uppercase tracking-widest italic flex items-center gap-1.5 text-neutral-800">
                  <Clock size={14} className="text-[#eab308]" /> HISTÓRICO DE LANÇAMENTOS & AUDITORIA
                </h3>
                <p className="text-[10px] text-gray-400">Últimas 100 movimentações de estoque. Os filtros se aplicam a esse período carregado.</p>
              </div>

              {/* Period presets buttons */}
              <div className="flex flex-wrap gap-1 bg-neutral-100 p-1 border border-neutral-200 select-none">
                {(['all', 'today', '7days', 'month', 'custom'] as const).map(p => (
                  <button
                    key={p}
                    onClick={() => setHistoryPeriod(p)}
                    className={cn(
                      "px-2.5 py-1.5 text-[8.5px] font-black uppercase tracking-wider transition-all",
                      historyPeriod === p ? "bg-black text-[#eab308]" : "text-gray-500 hover:text-black"
                    )}
                  >
                    {p === 'all' ? 'Tudo' : p === 'today' ? 'Hoje' : p === '7days' ? '7 Dias' : p === 'month' ? 'Mês' : 'Período'}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom calendars range input */}
            {historyPeriod === 'custom' && (
              <div className="grid grid-cols-2 max-w-md gap-4 bg-neutral-50 p-3 border border-black/10 text-[10px] uppercase font-bold text-neutral-600 animate-slide-in select-none">
                <div>
                  <label className="block mb-1">Data Inicial:</label>
                  <input 
                    type="date" 
                    value={startDateStr}
                    onChange={e => setStartDateStr(e.target.value)}
                    className="w-full bg-white border border-black/10 px-2 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1">Data Final:</label>
                  <input 
                    type="date" 
                    value={endDateStr}
                    onChange={e => setEndDateStr(e.target.value)}
                    className="w-full bg-white border border-black/10 px-2 py-1.5 font-mono"
                  />
                </div>
              </div>
            )}

            {/* Audit Logs Filter Toolbar */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 select-none">
              <div className="md:col-span-8 relative">
                <input
                  type="text"
                  placeholder="Pesquisar registros de auditoria por operador, peça, etc..."
                  value={historyQuery}
                  onChange={e => setHistoryQuery(e.target.value)}
                  className="w-full bg-neutral-50 border border-black/10 px-3 py-2 pr-8 text-xs focus:outline-none focus:border-[#eab308]"
                />
                <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
              </div>

              <div className="md:col-span-4">
                <select
                  value={historyTypeFilter}
                  onChange={e => setHistoryTypeFilter(e.target.value as any)}
                  className="w-full bg-neutral-50 border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                >
                  <option value="all">Todas as Operações</option>
                  <option value="Produção">🟢 Entrada / Produção</option>
                  <option value="Venda Local">🔵 Saída / Venda</option>
                  <option value="Ajuste">🟡 Ajustes Manuais</option>
                </select>
              </div>
            </div>

            {/* Scrollable Movements List */}
            <div className="space-y-2 max-h-[350px] overflow-y-auto border border-neutral-100 p-2 bg-neutral-50/50">
              {movementLoadError ? (
                <div role="alert" className="text-center py-8 text-sm text-amber-800">
                  <p>Não foi possível carregar o histórico.</p>
                  <button type="button" className="mt-2 underline p-2" onClick={() => setMovementRetry(value => value + 1)}>Tentar novamente</button>
                </div>
              ) : loadingMovements ? (
                <div className="text-center py-12 text-gray-400 font-bold uppercase text-xs">
                  Buscando logs de auditoria...
                </div>
              ) : filteredMovements.length === 0 ? (
                <div className="text-center py-12 text-gray-400 font-bold uppercase text-[10px] italic">
                  Nenhum registro de movimentação encontrado.
                </div>
              ) : (
                filteredMovements.map(log => {
                  let typeColor = 'bg-gray-100 text-gray-700';
                  let symbol = log.type;

                  if (log.type === 'Produção' || log.type === 'Entrada') {
                    typeColor = 'bg-green-100 text-green-800 border-green-200';
                    symbol = '➕ ENTRADA';
                  } else if (log.type === 'Venda Local' || log.type === 'Saída') {
                    typeColor = 'bg-blue-100 text-blue-800 border-blue-200';
                    symbol = '➖ SAÍDA';
                  } else if (log.type === 'Ajuste') {
                    typeColor = 'bg-amber-100 text-amber-800 border-amber-200';
                    symbol = '⚡ AJUSTE';
                  }

                  const date = log.createdAt?.toDate ? log.createdAt.toDate() : new Date(log.createdAt);

                  return (
                    <div 
                      key={log.id}
                      className="bg-white border border-black/[0.04] p-3 text-[11px] grid grid-cols-1 md:grid-cols-12 gap-2 md:items-center hover:border-black/20 transition-all shadow-2xs"
                    >
                      <div className="md:col-span-3">
                        <span className="text-[7.5px] font-black text-gray-400 block">DATA / HORÁRIO</span>
                        <div className="font-mono text-neutral-800 mt-0.5">
                          {date.toLocaleDateString('pt-BR')} às {date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>

                      <div className="md:col-span-2">
                        <span className={cn("px-2 py-0.5 font-black text-[8.5px] block text-center rounded-xs", typeColor)}>
                          {symbol}
                        </span>
                      </div>

                      <div className="md:col-span-4">
                        <span className="text-[7.5px] font-black text-gray-400 block">PRODUTO & GRADE</span>
                        <span className="font-black text-black uppercase">{log.productName}</span>
                        {log.variantKey && (
                          <span className="font-bold text-neutral-500 font-mono text-[9.5px] ml-1.5 bg-neutral-100 px-1.5 py-0.2 rounded-xs">{log.variantKey.replace('_', ' / ')}</span>
                        )}
                      </div>

                      <div className="md:col-span-1 text-center font-mono font-black text-xs">
                        <span className={log.quantity > 0 ? "text-green-600" : "text-amber-600"}>
                          {log.quantity > 0 ? `+${log.quantity}` : log.quantity}
                          <span className="block text-[8px] text-gray-500">Variação física</span>
                        </span>
                      </div>

                      <div className="md:col-span-2 text-right">
                        <span className="text-[7.5px] font-black text-gray-400 block">OPERADOR</span>
                        <span className="text-neutral-500 font-mono text-[9px] truncate block" title={log.operator}>
                          {log.operator}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

      {/* ========================================================================= */}
      {/* 5. GAVETA LATERAL DETALHADA (SLIDEDRAWER INTERACTIVE OVERLAY) */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {drawerItem && (
          <motion.div 
            key="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.4 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              setDrawerItem(null);
              setDrawerItemType(null);
            }}
            className="fixed inset-0 bg-black z-40"
          />
        )}
        {drawerItem && (
          <motion.div 
            key="drawer-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 180 }}
            className="fixed right-0 top-0 bottom-0 w-full md:max-w-xl bg-white shadow-2xl border-l border-neutral-200 z-50 flex flex-col"
          >
              {/* Drawer Header */}
              <div className="bg-black text-white p-5 flex justify-between items-center shrink-0">
                <div className="flex items-center gap-3">
                  <img 
                    src={getItemImage(drawerItem)} 
                    alt={drawerItem.name} 
                    className="w-12 h-12 object-cover bg-neutral-900 border border-neutral-800 rounded-xs"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <h3 className="font-black uppercase tracking-tight text-sm text-[#eab308] leading-tight truncate max-w-xs">{drawerItem.name}</h3>
                    <p className="text-[8px] text-gray-400 font-mono tracking-widest mt-0.5">REF: {drawerItem.sku || drawerItem.slug}</p>
                  </div>
                </div>
                <button 
                  onClick={() => {
                    setDrawerItem(null);
                    setDrawerItemType(null);
                  }}
                  className="p-1.5 hover:bg-neutral-800 text-neutral-400 hover:text-white transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Drawer Tabs */}
              <div className="flex border-b border-neutral-200 bg-neutral-50 px-1 shrink-0 overflow-x-auto select-none no-scrollbar">
                <button
                  type="button"
                  onClick={() => setDrawerActiveTab('details')}
                  className={cn(
                    "px-3 sm:px-4 py-2.5 sm:py-3 text-[8px] sm:text-[9px] font-black uppercase tracking-wider sm:tracking-widest border-b-2 transition-all shrink-0",
                    drawerActiveTab === 'details' ? "border-[#eab308] text-black bg-white" : "border-transparent text-gray-400 hover:text-black"
                  )}
                >
                  📝 Informações
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerActiveTab('stock')}
                  className={cn(
                    "px-3 sm:px-4 py-2.5 sm:py-3 text-[8px] sm:text-[9px] font-black uppercase tracking-wider sm:tracking-widest border-b-2 transition-all shrink-0",
                    drawerActiveTab === 'stock' ? "border-[#eab308] text-black bg-white" : "border-transparent text-gray-400 hover:text-black"
                  )}
                >
                  📊 Ajuste de Grade
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerActiveTab('history')}
                  className={cn(
                    "px-3 sm:px-4 py-2.5 sm:py-3 text-[8px] sm:text-[9px] font-black uppercase tracking-wider sm:tracking-widest border-b-2 transition-all shrink-0",
                    drawerActiveTab === 'history' ? "border-[#eab308] text-black bg-white" : "border-transparent text-gray-400 hover:text-black"
                  )}
                >
                  🕒 Log de Auditoria
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerActiveTab('media')}
                  className={cn(
                    "px-3 sm:px-4 py-2.5 sm:py-3 text-[8px] sm:text-[9px] font-black uppercase tracking-wider sm:tracking-widest border-b-2 transition-all shrink-0",
                    drawerActiveTab === 'media' ? "border-[#eab308] text-black bg-white" : "border-transparent text-gray-400 hover:text-black"
                  )}
                >
                  🖼️ Mídias
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6">

                {/* TAB 1: EDIT DETAILS FORM */}
                {drawerActiveTab === 'details' && (
                  <form onSubmit={handleSaveItemDetails} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Nome do Item</label>
                        <input 
                          type="text"
                          value={editName}
                          onChange={e => setEditName(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div>
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Código SKU / Referência</label>
                        <input 
                          type="text"
                          value={editSku}
                          onChange={e => setEditSku(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-mono uppercase focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div>
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Molde / Linha</label>
                        <select
                          value={editLine}
                          onChange={e => setEditLine(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                        >
                          <option value="Force">Force (Oversized)</option>
                          <option value="Mark">Mark (Streetwear)</option>
                          <option value="Prime">Prime (Casual)</option>
                          <option value="EXCLUSIVO">Exclusivo</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Categoria de Peça</label>
                        <input 
                          type="text"
                          value={editCategory}
                          onChange={e => setEditCategory(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div>
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Preço Público (R$)</label>
                        <EditableNumberInput
                          type="number"
                          step="0.01"
                          value={editPrice}
                          onChange={e => setEditPrice(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-mono focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Chamada Rápida (Headline)</label>
                        <input 
                          type="text"
                          value={editHeadline}
                          onChange={e => setEditHeadline(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Descrição Comercial</label>
                        <textarea 
                          rows={3}
                          value={editDesc}
                          onChange={e => setEditDesc(e.target.value)}
                          className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div className="col-span-1 sm:col-span-2">
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Tags / Etiquetas de Busca (separados por vírgula)</label>
                        <input 
                          type="text"
                          placeholder="ex: oversized, inverno, premium"
                          value={editTags}
                          onChange={e => setEditTags(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs focus:outline-none focus:border-[#eab308]"
                        />
                      </div>

                      <div>
                        <label className="block text-[8px] font-black uppercase tracking-wider text-gray-400 mb-1">Status Operacional</label>
                        <select
                          value={editStatus}
                          onChange={e => setEditStatus(e.target.value)}
                          className="w-full bg-white border border-black/10 px-3 py-2 text-xs font-bold uppercase focus:outline-none focus:border-[#eab308]"
                        >
                          <option value="Ativa">Ativa (Lançado no site)</option>
                          <option value="Inativa">Inativa (Fora de estoque/Oculto)</option>
                          <option value="Rascunho">Rascunho (Bloqueado)</option>
                        </select>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isSavingDetails}
                      className="w-full bg-black hover:bg-neutral-800 text-[#eab308] text-[10px] font-black uppercase tracking-widest py-3 mt-4 transition-all disabled:opacity-50"
                    >
                      {isSavingDetails ? 'Gravando Alterações...' : 'Salvar Alterações'}
                    </button>
                  </form>
                )}

                {/* TAB 2: ACTIVE STOCK VARIATIONS MATRIX GRID */}
                {drawerActiveTab === 'stock' && (
                  <div className="space-y-6">
                    <div className="space-y-4">
                      <div className="bg-amber-50 text-amber-900 border border-amber-200/50 p-3 text-[10px] uppercase font-bold tracking-tight">
                        💡 Clique em + ou - para reajustar o estoque da variação. O histórico é gravado automaticamente.
                      </div>

                      <div className="space-y-3">
                        {drawerItem.colors?.map((color: any) => (
                          <div key={color.name} className="border border-neutral-100 p-3 bg-neutral-50/50 space-y-2">
                            <div className="flex items-center gap-2">
                              <span className="w-3 h-3 rounded-full border border-black/10 inline-block" style={{ backgroundColor: color.hex }} />
                              <span className="text-[10px] font-black uppercase tracking-widest text-neutral-800">{inventoryColorLabel(color.name)}</span>
                              {color.name !== inventoryColorLabel(color.name) && <span className="text-[9px] text-neutral-500">Chave antiga: {color.name}</span>}
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {drawerItem.sizes?.map((size: string) => {
                                const vKey = `${color.name}_${size}`;
                                const currentStock = Number(inventory[drawerItem.slug]?.variants?.[vKey]?.stock) || 0;

                                return (
                                  <div key={size} className="bg-white border border-black/5 p-2 rounded-xs flex flex-col items-center justify-between gap-1">
                                    <div className="text-[10px] font-black uppercase text-gray-400">{size}</div>
                                    <div className="font-mono font-black text-xs text-black">{currentStock} un</div>
                                    
                                    <div className="flex gap-1 mt-1.5 w-full">
                                      <button 
                                        onClick={() => handleAdjustProductVariant(color.name, size, -1)}
                                        className="flex-1 bg-neutral-100 hover:bg-neutral-200 text-black py-1 text-[11px] font-bold flex justify-center items-center"
                                      >
                                        -
                                      </button>
                                      <button 
                                        onClick={() => handleAdjustProductVariant(color.name, size, 1)}
                                        className="flex-1 bg-black text-[#eab308] hover:bg-neutral-800 py-1 text-[11px] font-bold flex justify-center items-center"
                                      >
                                        +
                                      </button>
                                    </div>
                                   </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 4: SPECIFIC MOVEMENT LOGS FOR ITEM */}
                {drawerActiveTab === 'history' && (
                  <div className="space-y-3">
                    <span className="text-[9px] font-black uppercase tracking-widest text-gray-400 block">Logs Cronológicos do Item</span>

                    <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
                      {movements
                        .filter(m => m.productSlug === drawerItem.slug || m.productId === drawerItem.id || m.productSlug === `stamp_${drawerItem.id}`)
                        .map(log => {
                          const date = log.createdAt?.toDate ? log.createdAt.toDate() : new Date(log.createdAt);
                          const isPositive = log.quantity > 0;

                          return (
                            <div key={log.id} className="bg-neutral-50 p-3 border border-black/5 text-[10.5px] space-y-1">
                              <div className="flex justify-between items-center">
                                <span className="font-mono text-gray-400 text-[8px]">
                                  {date.toLocaleDateString('pt-BR')} {date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                                <span className={cn(
                                  "font-black font-mono text-[10px]",
                                  isPositive ? "text-green-600" : "text-amber-600"
                                )}>
                                  {isPositive ? `+${log.quantity}` : log.quantity} un
                                </span>
                              </div>

                              <div className="flex justify-between items-center">
                                <span className="font-bold text-black uppercase">{log.type} {log.variantKey && `(${log.variantKey.replace('_', '/')})`}</span>
                                <span className="font-mono text-neutral-400 text-[8.5px]">Op: {log.operator}</span>
                              </div>

                              {log.notes && <p className="text-[9px] italic text-gray-500 mt-1">{log.notes}</p>}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* TAB 5: MEDIA PREVIEWS */}
                {drawerActiveTab === 'media' && (
                  <div className="space-y-4">
                    <span className="text-[9px] font-black uppercase tracking-widest text-gray-400 block">Arquivos e Fotos do Produto</span>

                    <div className="grid grid-cols-2 gap-4">
                      {drawerItem.images?.map((imgUrl: string, idx: number) => (
                        <div key={idx} className="relative group border border-neutral-200">
                          <img 
                            src={imgUrl} 
                            alt={`${drawerItem.name} ${idx}`} 
                            className="w-full h-32 object-cover bg-neutral-100"
                            referrerPolicy="no-referrer"
                          />
                          <a 
                            href={imgUrl} 
                            target="_blank" 
                            rel="noopener noreferrer" 
                            className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5 text-white transition-opacity text-[10px] font-black uppercase"
                          >
                            <Download size={14} /> DOWNLOAD
                          </a>
                        </div>
                      ))}

                      {drawerItem.imageUrl && (
                        <div className="relative group border border-neutral-200 col-span-2">
                          <img 
                            src={drawerItem.imageUrl} 
                            alt={drawerItem.name} 
                            className="w-full h-48 object-cover bg-neutral-100"
                            referrerPolicy="no-referrer"
                          />
                          <a 
                            href={drawerItem.imageUrl} 
                            target="_blank" 
                            rel="noopener noreferrer" 
                            className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5 text-white transition-opacity text-[10px] font-black uppercase"
                          >
                            <Download size={14} /> DOWNLOAD ARTE EM ALTA
                          </a>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* 6. MODAL GERADOR DE QR CODE */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {qrCodeItem && (
          <motion.div 
            key="qrcode-modal-wrapper"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div 
              key="qrcode-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setQrCodeItem(null)}
              className="absolute inset-0 bg-black"
            />
            <motion.div 
              key="qrcode-modal-content"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white border border-neutral-300 w-full max-w-sm p-6 relative z-10 text-center space-y-6"
            >
              <button 
                onClick={() => setQrCodeItem(null)}
                className="absolute top-4 right-4 text-gray-400 hover:text-black"
              >
                <X size={18} />
              </button>

              <div className="space-y-2">
                <span className="p-1.5 bg-[#eab308] text-black text-[9px] font-black uppercase tracking-wider rounded-xs inline-block">QR CODE GERADO</span>
                <h4 className="font-black text-black uppercase tracking-tight text-sm">{qrCodeItem.name}</h4>
                <p className="text-[10px] font-mono text-gray-400 uppercase tracking-widest block">SKU REF: {qrCodeItem.sku}</p>
              </div>

              {/* QR Image fetching from qrserver */}
              <div className="flex justify-center p-4 bg-neutral-50 border border-neutral-100 rounded-sm">
                <img 
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrCodeItem.sku || qrCodeItem.slug)}`}
                  alt="QR Code Referência"
                  className="w-48 h-48 bg-white p-2 border border-black/10"
                />
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(qrCodeItem.sku || qrCodeItem.slug);
                    toast.success('SKU copiado para a área de transferência!');
                  }}
                  className="flex-1 bg-neutral-100 hover:bg-neutral-200 text-black font-black text-[9.5px] uppercase py-3 transition-colors"
                >
                  COPIAR SKU
                </button>
                <button
                  onClick={() => {
                    window.print();
                  }}
                  className="flex-1 bg-black text-[#eab308] hover:bg-neutral-800 font-black text-[9.5px] uppercase py-3 transition-colors"
                >
                  IMPRIMIR QR
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* 7. MODAL DE CONFIRMAÇÃO DE DELEÇÃO */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {deleteConfirmItem && (
          <motion.div 
            key="delete-modal-wrapper"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div 
              key="delete-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setDeleteConfirmItem(null)}
              className="absolute inset-0 bg-black"
            />
            <motion.div 
              key="delete-modal-content"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white border border-rose-300 w-full max-w-sm p-6 relative z-10 text-center space-y-5"
            >
              <AlertTriangle className="mx-auto text-rose-500" size={36} />

              <div className="space-y-1">
                <h4 className="font-black text-rose-950 uppercase tracking-tight text-sm">REMOVER ITEM DO INVENTÁRIO</h4>
                <p className="text-[10px] text-gray-500">Esta ação irá deletar permanentemente <span className="font-bold text-black uppercase">"{deleteConfirmItem.name}"</span> do banco de dados.</p>
              </div>

              <input
                type="password"
                value={destructiveCode}
                onChange={(e) => setDestructiveCode(e.target.value)}
                placeholder="Senha de autorização"
                className="w-full border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-black outline-none focus:border-rose-500"
                autoComplete="current-password"
              />

              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setDeleteConfirmItem(null);
                    setDeleteConfirmType(null);
                  }}
                  className="flex-1 bg-neutral-100 hover:bg-neutral-200 text-black font-black text-[10px] uppercase py-3 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleDeleteItem}
                  className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-black text-[10px] uppercase py-3 transition-colors"
                >
                  Deletar Definitivo
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {productDrawer}

      {/* Reset Catalog Confirmation Modal */}
      <AnimatePresence>
        {isResetModalOpen && (
          <motion.div 
            key="reset-modal-wrapper"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.div 
              key="reset-modal-content"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-neutral-900 border border-rose-600/50 w-full max-w-md p-6 relative z-10 space-y-5 text-white shadow-2xl"
            >
              <div className="flex items-center gap-3 text-rose-500 border-b border-rose-900/40 pb-3">
                <AlertTriangle size={28} />
                <div>
                  <h4 className="font-black text-white uppercase tracking-tight text-sm">RESET TOTAL DO CATÁLOGO</h4>
                  <p className="text-[9px] text-rose-400 uppercase tracking-widest font-mono">Ação Irreversível</p>
                </div>
              </div>

              <div className="space-y-3 text-xs text-neutral-300">
                <p>
                  Esta ação limpará <strong className="text-white">TODOS os produtos cadastrados</strong> e o inventário atual no Firestore.
                </p>
                <div className="bg-rose-950/40 border border-rose-800/40 p-3 rounded text-[10px] text-rose-200 space-y-1">
                  <p className="font-bold">✓ O que será zerado:</p>
                  <ul className="list-disc list-inside space-y-0.5 text-[9px] text-rose-300">
                    <li>Coleção de Produtos (`products`)</li>
                    <li>Registros de Estoque e Variações (`inventory`)</li>
                  </ul>
                  <p className="font-bold pt-1">✓ O que SERÁ PRESERVADO:</p>
                  <ul className="list-disc list-inside space-y-0.5 text-[9px] text-emerald-300">
                    <li>Usuários, Pedidos e Configurações Globais</li>
                    <li>Estrutura do Sistema</li>
                  </ul>
                </div>
              </div>

              <input
                type="password"
                value={destructiveCode}
                onChange={(e) => setDestructiveCode(e.target.value)}
                placeholder="Senha de autorização"
                className="w-full border border-rose-500/40 bg-black/30 px-3 py-3 text-xs text-white outline-none focus:border-rose-400"
                autoComplete="current-password"
              />

              <div className="flex gap-3 pt-2">
                <button
                  disabled={isResetting}
                  onClick={() => setIsResetModalOpen(false)}
                  className="flex-1 bg-neutral-800 hover:bg-neutral-700 text-white font-black text-[10px] uppercase py-3 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  disabled={isResetting}
                  onClick={handleResetCatalog}
                  className="flex-1 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black text-[10px] uppercase py-3 transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isResetting ? <RefreshCw size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                  {isResetting ? 'Zerando...' : 'Confirmar Reset'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isStockSecurityOpen && (
          <motion.div className="fixed inset-0 z-[60] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/70" onClick={() => setIsStockSecurityOpen(false)} />
            <motion.div initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.96, opacity: 0 }} className="relative z-10 w-full max-w-sm space-y-4 border border-[#eab308]/40 bg-neutral-950 p-6 text-white shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.18em] text-[#eab308]">Proteção do estoque</p>
                  <h4 className="mt-1 text-sm font-black uppercase">Senha para reset e exclusão</h4>
                </div>
                <button onClick={() => setIsStockSecurityOpen(false)} className="text-neutral-400 hover:text-white"><X size={18} /></button>
              </div>
              <p className="text-xs leading-relaxed text-neutral-400">A senha é exigida em cada exclusão definitiva ou reset. Ela é protegida no servidor e não fica salva no navegador.</p>
              {stockSecurityConfigured && <input type="password" value={currentStockSecurityCode} onChange={(e) => setCurrentStockSecurityCode(e.target.value)} placeholder="Senha atual" className="w-full border border-white/15 bg-black px-3 py-3 text-xs outline-none focus:border-[#eab308]" autoComplete="current-password" />}
              <input type="password" value={newStockSecurityCode} onChange={(e) => setNewStockSecurityCode(e.target.value)} placeholder={stockSecurityConfigured ? 'Nova senha (mín. 8 caracteres)' : 'Defina uma senha (mín. 8 caracteres)'} className="w-full border border-white/15 bg-black px-3 py-3 text-xs outline-none focus:border-[#eab308]" autoComplete="new-password" />
              <button disabled={isSavingStockSecurity} onClick={handleSaveStockSecurity} className="w-full bg-[#eab308] py-3 text-[10px] font-black uppercase tracking-widest text-black disabled:opacity-50">
                {isSavingStockSecurity ? 'Salvando...' : stockSecurityConfigured ? 'Alterar senha' : 'Ativar proteção'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

