import { EditableNumberInput } from './EditableNumberInput';
import { purchasedQuantity } from '../../shared/customerPurchases';
import { ownBrandSaleItems } from '../../shared/ownBrandPerformance';
import { MonthlyCloseout } from './admin/financial/MonthlyCloseout';
import { FinancialReceiptsView } from './admin/financial/FinancialReceiptsView';
import { FinancialPeriodPicker } from './admin/FinancialPeriodPicker';
import { useSearchParams } from 'react-router-dom';
import { CompanyCashRegister } from './admin/financial/CompanyCashRegister';
import { isAdminIdentity } from '../../shared/adminIdentity';
import { companyMovements, companyExpenses, companyMovementExportId } from '../../shared/companyMovements';
import { isOwnerWithdrawal } from '../../shared/ownerWithdrawals';
import { ProductRow } from './admin/financial/ProductCostRow';
import { APPS_SCRIPT_PROMPT } from '../data/sheetsIntegrationScript';
import { summarizeReceipts, receiptPeriodRange, orderReceiptHistory, receiptMovementsForExport } from '../../shared/financialReceipts';
import { classifyCommercialSale, confirmedSalesAmount, dateMatchesRange, estimateCampaignPerformance } from '../../shared/financialDashboard';
import { financialDateKey, isActiveFinancialRecord, orderSaleDateKey } from '../../shared/cashFlow';
import { isSalesCashFlowEntry, SALES_MOVEMENT_MESSAGE } from '../../shared/financialMovementScope';
import { LegacySalesHistory } from './admin/financial/LegacySalesHistory';
import { MeiRevenueReport } from './admin/financial/MeiRevenueReport';
import { CASH_FLOW_DESCRIPTION_OPTIONS, MANUAL_CASH_FLOW_CATEGORIES } from '../../shared/cashFlowOptions';
import { parseCurrencyInput } from '../../shared/currencyInput';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { 
  collection, query, orderBy, onSnapshot, doc, 
  setDoc, deleteDoc, updateDoc, serverTimestamp, getDocs, deleteField
} from 'firebase/firestore';
import { 
  TrendingUp, TrendingDown, DollarSign, Award, Target, 
  Calendar, Layers, Filter, Plus, Trash2, Download, 
  RefreshCw, CheckCircle2, AlertTriangle, HelpCircle, 
  FileSpreadsheet, PieChart, ShoppingBag, Eye, Percent, ArrowUpRight, CreditCard,
  ClipboardCheck, RotateCcw, ShieldCheck, History, Clock, Receipt, Building2, Truck, FileText, Package, BarChart3
} from 'lucide-react';
import AdminAccountsReceivable from './AdminAccountsReceivable';
import { FinancialLedgerView } from './admin/financial/FinancialLedgerView';
import { ExpenseCenter } from './admin/financial/ExpenseCenter';
import { AccountsPayableManager } from './admin/financial/AccountsPayableManager';
import { SuppliersManager } from './admin/financial/SuppliersManager';
import { CashForecastView } from './admin/financial/CashForecastView';
import { OrderFinancialDrawer } from './admin/financial/OrderFinancialDrawer';
import { FinancialPlan } from './admin/financial/FinancialPlan';
import { FinancialGoalSummary, FinancialGoalsView } from './admin/financial/FinancialGoalsView';
import toast from 'react-hot-toast';
import { getApiUrl, authenticatedFetch } from '../lib/api';
import { cn } from '../lib/utils';
import { useInventory } from '../hooks/useInventory';
import { useProductCostProfiles } from '../hooks/useProductCostProfiles';
import { mergeProductsWithPrivateCosts, usePrivateProductCosts } from '../hooks/usePrivateProductCosts';
import { deletePrivateProductCost, savePrivateProductCost } from '../services/productCostService';
import { useAuth } from '../context/AuthContext';
import { useFinancialPrivacy } from '../context/FinancialPrivacyContext';
import { 
  getOrderPendingAmount, 
  getOrderPaidAmount, 
  getOrderRefundedAmount, 
  isOrderPaymentOverdue, 
  getPaymentBadgeType,
  calculateFinancialDRE,
  calculateProductProfitability,
  calculateOrderFinancials,
  getOrderPaymentStatus,
  getOrderTotal
} from '../utils/orderFinancial';
import { buildAutomaticCostMetadata } from '../../shared/productCostProfiles';

function financialCsvCell(value: unknown): string {
  const text = String(value ?? '');
  const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Definition of types for persistence
interface Investment {
  id: string;
  description: string;
  amount: number;
  category: string;
  date: string;
}

interface CashFlowEntry {
  id: string;
  description: string;
  amount: number;
  type: 'in' | 'out';
  category: string;
  date: string;
  createdAt?: unknown;
  status?: string;
}

interface TrafficCamp {
  id: string;
  campaignName: string;
  amountSpent: number;
  date: string;
  clicks?: number;
  conversions?: number;
}

const PRODUCT_COST_BASE_MODELS = [
  'Oversized Premium 240GSM',
  'Tradicional Suedine',
  'Boxy Masculina',
  'Boxy Feminina',
  'Cropped Oversized Feminino',
  'Moletom Canguru',
  'Moletom Careca',
  'Bermuda Linho Cargo',
  'Bermuda Moletom',
  'Calça',
  'Polo',
  'Regata',
  'Boné',
  'Kit F PAC',
  'Outro / Sem modelo base'
];

export type FinancialSubTab = 
  | 'register'
  | 'dashboard' 
  | 'receivables' 
  | 'ledger' 
  | 'payables'
  | 'suppliers'
  | 'goals'
  | 'cashflow' 
  | 'expenses'
  | 'traffic' 
  | 'products' 
  | 'sheets' 
  | 'orders'
  | 'receipts'
  | 'closeout'
  | 'mei'
  | 'plan';

export interface AdminFinancialProps {
  initialSubTab?: FinancialSubTab;
  selectedOrderId?: string;
  onNavigateOrder?: (orderId: string) => void;
}

export function AdminFinancial({ initialSubTab = 'dashboard', selectedOrderId }: AdminFinancialProps = {}) {
  const { formatMoney, formatPercent, maskFinancial, showFinancialValues } = useFinancialPrivacy();
  const [entryParams] = useSearchParams();
  const requestedEntry = entryParams.get('entry');
  const { user, loading: authLoading } = useAuth();
  const isDevBypass = import.meta.env.DEV && localStorage.getItem('admin_bypass') === 'true';
  const isAdmin = isAdminIdentity(user) || isDevBypass;

  const [activeSubTab, setActiveSubTab] = useState<FinancialSubTab>(initialSubTab || 'dashboard');
  const [selectedOrderForDrawer, setSelectedOrderForDrawer] = useState<any | null>(null);
  const linkedPeriod = entryParams.get('period');
  const [periodFilter, setPeriodFilter] = useState(linkedPeriod || 'all');
  const [confirmedOnly, setConfirmedOnly] = useState(entryParams.get('confirmed') === '1');
  useEffect(() => {
    if (linkedPeriod) setPeriodFilter(linkedPeriod);
    setConfirmedOnly(entryParams.get('confirmed') === '1');
  }, [linkedPeriod, entryParams]);
  const analysisRange = useMemo(() => receiptPeriodRange(periodFilter), [periodFilter]);

  useEffect(() => {
    if (initialSubTab) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab]);
  
  const { inventory } = useInventory({ administrative: true });
  const { resolveForProduct, loading: costProfilesLoading, isUsingFallback: isUsingCostFallback } = useProductCostProfiles();
  const lastNewProductAutomaticCostProfileId = useRef<string | null>(null);
  
  // Data States
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [cashflow, setCashflow] = useState<CashFlowEntry[]>([]);
  const [traffic, setTraffic] = useState<TrafficCamp[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const cashRegisterRevision = useMemo(() => ({}), [orders, cashflow, investments, traffic]);
  const [rawProducts, setRawProducts] = useState<any[]>([]);
  const { costsByProductId, loading: privateCostsLoading, error: privateCostsError } = usePrivateProductCosts();
  const products = useMemo(
    () => mergeProductsWithPrivateCosts(rawProducts, costsByProductId),
    [rawProducts, costsByProductId]
  );
  
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [isFirestore, setIsFirestore] = useState(true);

  // Visible product IDs for the Margin/Products Tab
  const [visibleProductIds, setVisibleProductIds] = useState<string[]>(() => {
    const saved = localStorage.getItem('fpac_financial_visible_product_ids');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (err) {
        return [];
      }
    }
    return [];
  });

  const [productToDelete, setProductToDelete] = useState<any | null>(null);

  // Modal and form states for adding products
  const [showAddProdModal, setShowAddProdModal] = useState(false);
  const [addProdMode, setAddProdMode] = useState<'catalog' | 'new'>('catalog');
  const [selectedCatalogId, setSelectedCatalogId] = useState('');
  const [newProdForm, setNewProdForm] = useState({
    name: '',
    price: '',
    costPrice: '',
    stock: '',
    baseModel: 'Oversized Premium 240GSM',
    productFinish: 'printed' as 'plain' | 'printed',
    collection: 'FORCE'
  });

  const newProductAutomaticCost = useMemo(() => resolveForProduct({
    baseModel: newProdForm.baseModel,
    productFinish: newProdForm.productFinish,
    collection: newProdForm.collection
  }), [resolveForProduct, newProdForm.baseModel, newProdForm.productFinish, newProdForm.collection]);

  useEffect(() => {
    if (!newProductAutomaticCost) {
      if (lastNewProductAutomaticCostProfileId.current) {
        setNewProdForm((previous) => ({ ...previous, costPrice: '' }));
        lastNewProductAutomaticCostProfileId.current = null;
      }
      return;
    }
    const nextCost = newProductAutomaticCost.unitCost.toFixed(2);
    lastNewProductAutomaticCostProfileId.current = newProductAutomaticCost.id;
    setNewProdForm((previous) => previous.costPrice === nextCost
      ? previous
      : { ...previous, costPrice: nextCost });
  }, [newProductAutomaticCost]);

  // Form states for adding items
  const [cfForm, setCfForm] = useState({ description: '', amount: '', type: 'in' as 'in' | 'out', category: 'Outros', date: financialDateKey(new Date()) || '' });
  const [cfDescriptionOption, setCfDescriptionOption] = useState('');
  const [savingCashflow, setSavingCashflow] = useState(false);
  useEffect(() => {
    if (!['withdrawal', 'prolabore'].includes(requestedEntry || '')) return;
    setCfForm({ description: requestedEntry === 'withdrawal' ? 'Retirada pessoal do proprietário' : 'Retirada pró-labore',
      amount: '', type: 'out', category: requestedEntry === 'withdrawal' ? 'Retirada Pessoal' : 'Retirada', date: financialDateKey(new Date()) || '' });
  }, [requestedEntry]);
  const isCreatingOwnerWithdrawal = cfForm.type === 'out' && cfForm.category === 'Retirada Pessoal';
  const [trafficForm, setTrafficForm] = useState({ campaignName: '', amountSpent: '', clicks: '', conversions: '', date: new Date().toISOString().split('T')[0] });

  // Webhook sheet simulator
  const [sheetWebhookUrl, setSheetWebhookUrl] = useState(() => {
    return localStorage.getItem('fpac_sheets_webhook_url') || '';
  });
  const [isSyncingWebhook, setIsSyncingWebhook] = useState(false);

  // Load sheet webhook from Firestore
  useEffect(() => {
    if (authLoading || !isAdmin) return;
    const unsub = onSnapshot(
      doc(db, 'settings', 'sheets'),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data && data.webhookUrl) {
            setSheetWebhookUrl(data.webhookUrl);
          }
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, 'settings/sheets');
      }
    );
    return () => unsub();
  }, [authLoading, isAdmin]);

  // Pack data and memoize its hash to run automatic background sync without loops
  const [lastSyncHash, setLastSyncHash] = useState('');
  
  const currentDataHash = useMemo(() => {
    const prodStr = (products || []).map(p => `${p.id}_${p.stock}_${p.price}_${p.cost}`).join('|');
    const ordStr = (orders || []).map(o => `${o.id}_${o.status || ''}_${o.paymentStatus || o.payment?.status || ''}_${o.productionStatus || o.production?.status || ''}_${o.shippingStatus || o.shipping?.status || o.deliveryStatus || ''}`).join('|');
    const invStr = (investments || []).map(i => `${i.id}_${i.amount}`).join('|');
    const cfStr = (cashflow || []).map(c => `${c.id}_${c.amount}`).join('|');
    const trStr = (traffic || []).map(t => `${t.id}_${t.amountSpent}`).join('|');
    return `${prodStr}::${ordStr}::${invStr}::${cfStr}::${trStr}`;
  }, [products, orders, investments, cashflow, traffic]);

  useEffect(() => {
    if (!sheetWebhookUrl || loading || dataError) return;

    if (!lastSyncHash) {
      setLastSyncHash(currentDataHash);
      return;
    }

    if (currentDataHash === lastSyncHash) return;

    // Debounce: wait 5 seconds of inactivity before auto syncing to avoid sheet rate limits
    const timeout = setTimeout(() => {
      setLastSyncHash(currentDataHash);
      console.log("🔄 [AUTO-SYNC-SHEETS] Syncing database changes automatically with Google Sheets...");
      handleGoogleSheetsSync(true);
    }, 5000);

    return () => clearTimeout(timeout);
  }, [currentDataHash, sheetWebhookUrl, lastSyncHash, loading, dataError]);

  // Load live data from Firestore, fallback to LocalStorage if missing / empty
  useEffect(() => {
    if (authLoading) return;
    setLoading(true);
    setDataError(null);
    const ready = new Set<string>();
    const markReady = (source: string) => {
      ready.add(source);
      if (ready.size === (isAdmin ? 5 : 1)) setLoading(false);
    };
    
    let unsubscribeOrders = () => {};
    let unsubscribeProducts = () => {};
    let unsubscribeInv = () => {};
    let unsubscribeCf = () => {};
    let unsubscribeTr = () => {};

    // 2. Fetch live products
    const reportReadError = (error: unknown, path: string) => {
      handleFirestoreError(error, OperationType.LIST, path);
      setDataError('Não foi possível carregar todos os dados financeiros. Os indicadores estão indisponíveis até a conexão ser restabelecida. Confira a cota de leituras do Firestore.');
      setLoading(false);
    };
    const qProducts = query(collection(db, 'products'));
    unsubscribeProducts = onSnapshot(
      qProducts,
      (snapshot) => {
        const liveProducts = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setRawProducts(liveProducts);
        markReady('products');
      },
      (error) => {
        reportReadError(error, 'products');
      }
    );

    if (isAdmin) {
      // 1. Fetch the complete order history so totals never omit older paid orders.
      const qOrders = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
      unsubscribeOrders = onSnapshot(
        qOrders,
        (snapshot) => {
          const liveOrders = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data(),
            createdAtDate: doc.data().createdAt?.toDate ? doc.data().createdAt.toDate() : new Date(doc.data().createdAt)
          }));
          setOrders(liveOrders);
          markReady('orders');
        },
        (error) => {
          reportReadError(error, 'orders');
        }
      );

      // 3. Fetch investments
      // A Firestore orderBy('date') omits legacy documents without that field.
      // Load the complete source, then sort locally using createdAt as fallback.
      const newestFirst = (a: any, b: any) =>
        (financialDateKey(b.date || b.createdAt) || '').localeCompare(financialDateKey(a.date || a.createdAt) || '');
      const qInv = collection(db, 'financial_investments');
      unsubscribeInv = onSnapshot(qInv, 
        (snapshot) => {
          const dbItems = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Investment));
          setInvestments(dbItems.filter(isActiveFinancialRecord).sort(newestFirst));
          markReady('investments');
        },
        (error) => {
          reportReadError(error, 'financial_investments');
        }
      );

      // 4. Fetch cashflow
      const qCf = collection(db, 'financial_cashflow');
      unsubscribeCf = onSnapshot(qCf, 
        (snapshot) => {
          const dbItems = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as CashFlowEntry));
          setCashflow(dbItems.filter(isActiveFinancialRecord).sort(newestFirst));
          markReady('cashflow');
        },
        (error) => {
          reportReadError(error, 'financial_cashflow');
        }
      );

      // 5. Fetch traffic
      const qTr = collection(db, 'financial_traffic');
      unsubscribeTr = onSnapshot(qTr, 
        (snapshot) => {
          const dbItems = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as TrafficCamp));
          setTraffic(dbItems.filter(t => (t as any).status !== 'voided').sort(newestFirst));
          markReady('traffic');
        },
        (error) => {
          reportReadError(error, 'financial_traffic');
        }
      );
    } else {
      setInvestments([]);
      setCashflow([]);
      setTraffic([]);
    }

    return () => {
      unsubscribeOrders();
      unsubscribeProducts();
      unsubscribeInv();
      unsubscribeCf();
      unsubscribeTr();
    };
  }, [authLoading, isAdmin]);

  // ----------------------------------------------------
  // LOGIC & MATH CALCULATIONS
  // ----------------------------------------------------

  // Canonical order financial adapter. Keeps the legacy view shape while
  // delegating all money math to src/utils/orderFinancial.ts.
  const calculateFeesAndMargins = (order: any) => {
    const fin = calculateOrderFinancials(order, products);
    return {
      gatewayFee: fin.gatewayFee,
      shippingCost: fin.shippingActualCost,
      shippingSubsidy: fin.shippingSubsidy,
      cogs: fin.cogs,
      isCostEstimated: fin.isCostEstimated,
      netProfit: fin.netProfit,
      total: fin.grossTotal,
      netReceived: fin.netReceived,
      pendingAmount: fin.pendingAmount
    };
  };

  const filteredOrders = useMemo(() => orders.filter(order => {
    if (!dateMatchesRange(orderSaleDateKey(order), analysisRange)) return false;
    if (activeSubTab !== 'orders' || !confirmedOnly) return true;
    const sale = classifyCommercialSale(order);
    return Boolean(sale?.valid && sale.confirmed);
  }), [orders, analysisRange, confirmedOnly, activeSubTab]);

  const companyCashflow = useMemo(() => companyMovements(cashflow, investments).filter(isActiveFinancialRecord)
    .sort((a, b) => (financialDateKey(b.date || b.createdAt) || '').localeCompare(financialDateKey(a.date || a.createdAt) || '')), [cashflow, investments]);
  const filteredCashflow = useMemo(() => {
    return companyCashflow.filter(c => dateMatchesRange(c.date || (c as any).createdAt, analysisRange));
  }, [companyCashflow, analysisRange]);
  const legacySales = useMemo(() => cashflow.filter(isSalesCashFlowEntry), [cashflow]);
  const filteredLegacySales = useMemo(() => legacySales.filter(c =>
    dateMatchesRange(c.date || (c as any).createdAt, analysisRange)
  ), [legacySales, analysisRange]);

  const filteredTraffic = useMemo(() => {
    return traffic.filter(t => dateMatchesRange(t.date, analysisRange));
  }, [traffic, analysisRange]);

  const filteredInvestments = useMemo(() => {
    return investments.filter(i => dateMatchesRange(i.date || (i as any).createdAt, analysisRange));
  }, [investments, analysisRange]);

  // Canonical DRE Statement Computation
  const dreStats = useMemo(() => {
    return calculateFinancialDRE(filteredOrders, filteredCashflow, filteredInvestments, filteredTraffic, products);
  }, [filteredOrders, filteredCashflow, filteredInvestments, filteredTraffic, products]);

  const receiptsByDate = useMemo(() => summarizeReceipts(orders, analysisRange), [orders, analysisRange]);

  // Order aggregations (Filtered by Period) — canonical financial engine
  const orderStats = useMemo(() => {
    const paidOrders = filteredOrders.filter(o => getOrderPaidAmount(o) > 0);
    const pendingOrders = filteredOrders.filter(o => getOrderPendingAmount(o) > 0);
    const pendingPix = pendingOrders.filter(o => {
      const method = String(o.payment?.method || o.paymentMethod || '').toLowerCase();
      const methodId = String(o.payment?.methodId || o.paymentMethodId || '').toLowerCase();
      return method.includes('pix') || methodId === 'pix';
    });

    const eligibleCheckoutOrders = filteredOrders.filter(o => {
      const status = getOrderPaymentStatus(o);
      return !['cancelled', 'rejected'].includes(status) || getOrderPaidAmount(o) > 0;
    });

    const checkoutSuccessRate = eligibleCheckoutOrders.length > 0
      ? (paidOrders.length / eligibleCheckoutOrders.length) * 100
      : 0;

    return {
      faturamento: dreStats.netReceived,
      approvedCount: dreStats.paidOrdersCount,
      pendingCount: pendingOrders.length,
      pendingPixCount: pendingPix.length,
      pendingPixValue: pendingPix.reduce((acc, o) => acc + getOrderPendingAmount(o), 0),
      ticketMedio: dreStats.averageTicket,
      cogs: dreStats.cogs,
      gatewayFees: dreStats.gatewayFees,
      shipping: dreStats.shippingSubsidy,
      shippingActualCost: dreStats.shippingActualCost,
      lucroLiquido: dreStats.operatingProfit,
      lucroPedidos: dreStats.orderContributionMargin,
      conversionRate: checkoutSuccessRate,
      rawOrders: paidOrders
    };
  }, [filteredOrders, dreStats]);

  // Cashflow entries mapping
  const cashflowStats = useMemo(() => {
    const manualIn = filteredCashflow.filter(c => c.type === 'in' && (c as any).status !== 'voided').reduce((acc, current) => acc + Number(current.amount || 0), 0);
    const manualOut = filteredCashflow.filter(c => c.type === 'out' && (c as any).status !== 'voided' && !isOwnerWithdrawal(c)).reduce((acc, current) => acc + Number(current.amount || 0), 0);
    const ownerWithdrawals = filteredCashflow.filter(c => c.type === 'out' && isOwnerWithdrawal(c)).reduce((acc, current) => acc + Number(current.amount || 0), 0);
    
    const trafficAdsSpent = dreStats.marketingExpenses;

    const totalEntradas = dreStats.cashIn;
    const totalSaidas = dreStats.cashOut;
    const saldoAtual = dreStats.netCashFlow;

    return {
      entradas: totalEntradas,
      saidas: totalSaidas,
      saldoAtual,
      manualIn,
      manualOut,
      ownerWithdrawals,
      adsSpent: trafficAdsSpent
    };
  }, [filteredCashflow, filteredTraffic, dreStats]);

  // Scenarios based on recorded conversion counts; not verified revenue or profit.
  const trafficStats = useMemo(() => estimateCampaignPerformance(filteredTraffic, orderStats.ticketMedio), [filteredTraffic, orderStats.ticketMedio]);

  // Product analytical stats (best sellers, profitability, margins)
  const productFinancialStats = useMemo(() => {
    const productsMetrics: Record<string, { quantity: number; faturamento: number; totalCost: number; profit: number }> = {};

    // Initialize metrics under canonical p.id only
    products.forEach(p => {
      productsMetrics[p.id] = {
        quantity: 0,
        faturamento: 0,
        totalCost: 0,
        profit: 0
      };
    });

    // Populate using approved orders details
    const approvedOrders = filteredOrders.filter(o => getOrderPaymentStatus(o) === 'approved');

    approvedOrders.forEach(o => {
      ownBrandSaleItems(o).forEach(item => {
        // Robust product matching to consolidate sales stats under the correct canonical product ID
        const prod = products.find(p =>
          p.id === item.id ||
          p.slug === item.id ||
          p.id === item.slug ||
          p.slug === item.slug
        );

        const key = prod ? prod.id : (item.id || item.slug);
        if (!key) return;

        const qty = purchasedQuantity(item);
        const price = Number(item.price) || 0;
        const cost = Number(
          item.unitCostSnapshot ??
          item.costPrice ??
          item.cost ??
          prod?.costPrice ??
          prod?.cost ??
          0
        );

        if (!productsMetrics[key]) {
          productsMetrics[key] = { quantity: 0, faturamento: 0, totalCost: 0, profit: 0 };
        }

        productsMetrics[key].quantity += qty;
        productsMetrics[key].faturamento += price * qty;
        productsMetrics[key].totalCost += cost * qty;
        productsMetrics[key].profit += (price - cost) * qty;
      });
    });

    // Map to list
    const productFinList = products.map(p => {
      // Direct lookup under the consolidated canonical product ID
      const stats = productsMetrics[p.id] || { quantity: 0, faturamento: 0, totalCost: 0, profit: 0 };
      const currentPrice = Number(p.price || 0);
      const currentCost = Number(p.costPrice || p.cost || 0);
      const margemUnitariaValue = currentPrice > 0 ? ((currentPrice - currentCost) / currentPrice) * 100 : 0;

      // Realtime stock from inventory collection
      const dynamicStock = inventory && inventory[p.id] !== undefined
        ? Number(inventory[p.id].stock)
        : Number(p.stock !== undefined ? p.stock : p.globalStock !== undefined ? p.globalStock : p.estoque !== undefined ? p.estoque : p.quantity !== undefined ? p.quantity : p.inventory !== undefined ? p.inventory : p.estoqueGlobal !== undefined ? p.estoqueGlobal : 0);

      return {
        id: p.id,
        name: p.name,
        slug: p.slug,
        price: currentPrice,
        cost: currentCost,
        stock: dynamicStock,
        soldCount: stats.quantity,
        totalFaturamento: stats.faturamento,
        totalProfit: stats.profit,
        unitProfit: currentPrice - currentCost,
        margin: margemUnitariaValue,
        costCalculation: p.costCalculation
      };
    });

    return {
      list: productFinList,
      averageMargin: productFinList.length > 0 ? productFinList.reduce((acc, p) => acc + p.margin, 0) / productFinList.length : 0
    };
  }, [products, filteredOrders, inventory]);

  // Filter products for tab "4. Margem Produtos"
  const filteredProductsList = useMemo(() => {
    if (visibleProductIds.length === 0) {
      return productFinancialStats.list;
    }
    return productFinancialStats.list.filter(p => p.id && visibleProductIds.includes(p.id));
  }, [productFinancialStats.list, visibleProductIds]);

  const filteredAverageMargin = useMemo(() => {
    if (filteredProductsList.length === 0) return 0;
    return filteredProductsList.reduce((acc, p) => acc + p.margin, 0) / filteredProductsList.length;
  }, [filteredProductsList]);


  // ----------------------------------------------------
  // HANDLERS FOR FORMS & VOIDING
  // ----------------------------------------------------

  const handleAddCashFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCashflow) return;
    if (isSalesCashFlowEntry(cfForm)) {
      toast.error(SALES_MOVEMENT_MESSAGE);
      return;
    }
    if (!cfForm.description.trim() || !cfForm.amount) {
      toast.error('Preencha os campos obrigatórios!');
      return;
    }
    const amountVal = parseCurrencyInput(cfForm.amount);
    if (isNaN(amountVal) || amountVal <= 0) {
      toast.error('Informe um valor válido maior que zero.');
      return;
    }

    setSavingCashflow(true);
    try {
      const idempotencyKey = `exp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const res = await authenticatedFetch('/api/admin/financial/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: cfForm.description,
          amount: amountVal,
          type: cfForm.type,
          category: cfForm.category,
          ...(isCreatingOwnerWithdrawal ? { sourceType: 'owner_withdrawal' } : {}),
          date: cfForm.date,
          idempotencyKey
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'Erro ao registrar lançamento financeiro.');
      }

      toast.success(isCreatingOwnerWithdrawal ? 'Retirada pessoal registrada no caixa!' : 'Lançamento inserido no Fluxo de Caixa!');
      setCfForm(previous => isCreatingOwnerWithdrawal ? { ...previous, description: 'Retirada pessoal do proprietário', amount: '', date: financialDateKey(new Date()) || '' } : { description: '', amount: '', type: 'in' as const, category: 'Outros', date: financialDateKey(new Date()) || '' });
      setCfDescriptionOption('');
    } catch (err: any) {
      toast.error(err.message || 'Erro ao registrar despesa.');
    } finally {
      setSavingCashflow(false);
    }
  };

  const handleAddTraffic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trafficForm.campaignName || !trafficForm.amountSpent) {
      toast.error('Preencha os campos de campanha e valor!');
      return;
    }
    const amountVal = Number(trafficForm.amountSpent.replace(/\./g, '').replace(',', '.'));
    if (isNaN(amountVal) || amountVal <= 0) {
      toast.error('Informe um valor investido válido maior que zero.');
      return;
    }

    try {
      const idempotencyKey = `trf_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const res = await authenticatedFetch('/api/admin/financial/traffic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignName: trafficForm.campaignName,
          amountSpent: amountVal,
          clicks: parseInt(trafficForm.clicks) || 0,
          conversions: parseInt(trafficForm.conversions) || 0,
          date: trafficForm.date,
          idempotencyKey
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'Erro ao registrar métricas de tráfego.');
      }

      toast.success('Métricas da campanha registradas com sucesso!');
      setTrafficForm({ campaignName: '', amountSpent: '', clicks: '', conversions: '', date: new Date().toISOString().split('T')[0] });
    } catch (err: any) {
      toast.error(err.message || 'Erro ao registrar tráfego pago.');
    }
  };

  const handleVoidExpense = async (expenseId: string) => {
    if (!window.confirm('Anular esta movimentação? O registro será mantido para auditoria.')) return;
    try {
      const idempotencyKey = `void_exp_${expenseId}_${Date.now()}`;
      const res = await authenticatedFetch('/api/admin/financial/expenses/void', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expenseId,
          reason: 'Anulação solicitada via Painel Financeiro',
          idempotencyKey
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'Erro ao anular lançamento.');
      }

      toast.success('Lançamento anulado com sucesso!');
    } catch (err: any) {
      toast.error(err.message || 'Erro ao anular lançamento.');
    }
  };

  const handleVoidInvestment = async (investmentId: string) => {
    if (!window.confirm('Anular este investimento? O registro será mantido para auditoria.')) return;
    try {
      const idempotencyKey = `void_inv_${investmentId}_${Date.now()}`;
      const res = await authenticatedFetch('/api/admin/financial/investments/void', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          investmentId,
          reason: 'Anulação solicitada via Painel Financeiro',
          idempotencyKey
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'Erro ao anular lançamento.');
      }

      toast.success('Lançamento anulado com sucesso!');
    } catch (err: any) {
      toast.error(err.message || 'Erro ao anular lançamento.');
    }
  };

  const handleVoidTraffic = async (trafficId: string) => {
    if (!window.confirm('Anular esta campanha? O registro será mantido para auditoria.')) return;
    try {
      const idempotencyKey = `void_trf_${trafficId}_${Date.now()}`;
      const res = await authenticatedFetch('/api/admin/financial/traffic/void', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trafficId,
          reason: 'Anulação solicitada via Painel Financeiro',
          idempotencyKey
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.error || 'Erro ao anular registro de tráfego.');
      }

      toast.success('Registro de tráfego anulado com sucesso!');
    } catch (err: any) {
      toast.error(err.message || 'Erro ao anular registro de tráfego.');
    }
  };

  // Bulk Product Costs updates
  const handleUpdateProductCost = async (pId: string, costVal: number, priceVal: number) => {
    if (![costVal, priceVal].every(value => Number.isFinite(value) && value >= 0)) {
      toast.error('Informe custo e preço válidos, sem valores negativos.');
      return;
    }
    try {
      const product = products.find((item) => item.id === pId);
      await Promise.all([
        updateDoc(doc(db, 'products', pId), {
          price: priceVal,
          costPrice: deleteField(),
          cost: deleteField(),
          costCalculation: deleteField(),
          updatedAt: serverTimestamp()
        }),
        savePrivateProductCost({
          productId: pId,
          slug: product?.slug,
          costPrice: costVal,
          costCalculation: product?.costCalculation || {
            mode: 'manual',
            coverage: 'complete',
            calculatedAt: new Date().toISOString()
          }
        })
      ]);
      toast.success('Métricas do Produto Atualizadas!');
    } catch (err) {
      toast.error('Erro de permissão ou rede ao atualizar.');
    }
  };

  // Add an existing catalog product to margins view list
  const handleAddProductToView = (id: string) => {
    setVisibleProductIds(prev => {
      let base = prev;
      if (prev.length === 0) {
        base = products
          .filter(p => {
            const nameUpper = (p.name || '').toUpperCase();
            const slugUpper = (p.slug || '').toUpperCase();
            return ['FORCE', 'MARK', 'PRIME'].some(keyword => 
              nameUpper.includes(keyword) || slugUpper.includes(keyword)
            );
          })
          .map(p => p.id)
          .filter(Boolean);
      }
      if (base.includes(id)) return base;
      const updated = [...base, id];
      localStorage.setItem('fpac_financial_visible_product_ids', JSON.stringify(updated));
      localStorage.setItem('fpac_financial_visible_product_ids_init', 'true');
      return updated;
    });
    toast.success('Produto incluído na visualização.');
  };

  // Create a brand new catalog product and include it in margins view list automatically
  const handleCreateAndAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const { name, price, costPrice, stock, baseModel, productFinish, collection: productCollection } = newProdForm;
    if (!name || !price) {
      toast.error('Preencha pelo menos o Nome e o Preço de Venda!');
      return;
    }

    try {
      const slugVal = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '-').replace(/[^\w-]+/g, '');
      const docRef = doc(collection(db, 'products'));
      const newId = docRef.id;

      const finalVal = {
        id: newId,
        name: name.toUpperCase(),
        slug: slugVal,
        price: parseFloat(price) || 0,
        stock: parseInt(stock) || 0,
        category: 'Camisetas',
        collection: productCollection,
        baseModel,
        productFinish,
        headline: 'STREETWEAR',
        description: 'Cadastrado pelo painel financeiro',
        images: [''],
        isActive: true,
        minStock: 5,
        isNew: false,
        isBestseller: false,
        createdAt: serverTimestamp()
      };

      await setDoc(docRef, finalVal);
      await savePrivateProductCost({
        productId: newId,
        slug: slugVal,
        costPrice: parseFloat(costPrice) || 0,
        costCalculation: newProductAutomaticCost
          ? buildAutomaticCostMetadata(newProductAutomaticCost)
          : { mode: 'manual', coverage: 'complete', calculatedAt: new Date().toISOString() }
      });

      // Now add to view
      setVisibleProductIds(prev => {
        let base = prev;
        if (prev.length === 0) {
          base = products
            .filter(p => {
              const nameUpper = (p.name || '').toUpperCase();
              const slugUpper = (p.slug || '').toUpperCase();
              return ['FORCE', 'MARK', 'PRIME'].some(keyword => 
                nameUpper.includes(keyword) || slugUpper.includes(keyword)
              );
            })
            .map(p => p.id)
            .filter(Boolean);
        }
        const updated = [...base, newId];
        localStorage.setItem('fpac_financial_visible_product_ids', JSON.stringify(updated));
        localStorage.setItem('fpac_financial_visible_product_ids_init', 'true');
        return updated;
      });

      // Clear newProdForm state & Close Modal
      setNewProdForm({
        name: '',
        price: '',
        costPrice: '',
        stock: '',
        baseModel: 'Oversized Premium 240GSM',
        productFinish: 'printed',
        collection: 'FORCE'
      });
      setShowAddProdModal(false);
      toast.success('Produto criado e adicionado com sucesso!');
    } catch (err) {
      console.error(err);
      toast.error('Erro ao salvar produto!');
    }
  };

  // Remove product from margins view or delete from system
  const handleDeleteProductFromView = async (id: string, mode: 'hide' | 'delete') => {
    // Make sure we have the base list computed before removing
    let baseList = visibleProductIds;
    if (visibleProductIds.length === 0) {
      baseList = products
        .filter(p => {
          const nameUpper = (p.name || '').toUpperCase();
          const slugUpper = (p.slug || '').toUpperCase();
          return ['FORCE', 'MARK', 'PRIME'].some(keyword => 
            nameUpper.includes(keyword) || slugUpper.includes(keyword)
          );
        })
        .map(p => p.id)
        .filter(Boolean);
    }

    if (mode === 'hide') {
      const updated = baseList.filter(item => item !== id);
      setVisibleProductIds(updated);
      localStorage.setItem('fpac_financial_visible_product_ids', JSON.stringify(updated));
      localStorage.setItem('fpac_financial_visible_product_ids_init', 'true');
      toast.success('Produto ocultado da visualização.');
    } else {
      if (!window.confirm('Tem certeza que deseja excluir DEFINITIVAMENTE este produto de todo o sistema? Esta ação removerá o produto do catálogo de vendas.')) {
        return;
      }
      try {
        const updated = baseList.filter(item => item !== id);
        setVisibleProductIds(updated);
        localStorage.setItem('fpac_financial_visible_product_ids', JSON.stringify(updated));
        localStorage.setItem('fpac_financial_visible_product_ids_init', 'true');

        await Promise.all([
          deleteDoc(doc(db, 'products', id)),
          deletePrivateProductCost(id)
        ]);
        toast.success('Produto excluído definitivamente do banco de dados!');
      } catch (err) {
        console.error(err);
        toast.error('Erro ao deletar produto do banco!');
      }
    }
  };

  // ----------------------------------------------------
  // GOOGLE SHEETS DYNAMIC WEBHOOK EXPORTER
  // ----------------------------------------------------
  const handleGoogleSheetsSync = async (silent = false) => {
    if (!sheetWebhookUrl) {
      if (!silent) toast.error("Insira a URL do Script Web do Google Sheets para continuar!");
      return;
    }
    
    if (!silent) setIsSyncingWebhook(true);
    try {
      // Package entire data to send
      const dataPayload = {
        meta: {
          storeName: "F PAC STORE",
          timestamp: new Date().toISOString(),
          totals: {
            faturamento: orderStats.faturamento,
            investimentoInicial: dreStats.capexInvestments,
            lucroLiquido: orderStats.lucroLiquido,
            caixaSaldo: cashflowStats.saldoAtual,
            adsSpent: cashflowStats.adsSpent
          }
        },
        investments: [], // Legacy integrations clear the separate tab; all rows are in cashflowEntries.
        ordersList: orders.map(o => {
          const calc = calculateFeesAndMargins(o);
          return {
            id: o.id,
            cliente: o.customerName,
            total: getOrderTotal(o),
            status: o.status,
            metodo: o.paymentMethod,
            data: o.createdAtDate?.toLocaleDateString('pt-BR') || '',
            custo_produto: calc.cogs,
            taxa_mp: calc.gatewayFee,
            frete: calc.shippingCost,
            lucro_liquido: calc.netProfit
          };
        }),
        productsCatalog: productFinancialStats.list,
        cashflowEntries: companyCashflow.map(entry => ({ ...entry, id: companyMovementExportId(entry) })),
        trafficCampaigns: trafficStats.campaigns
      };

      const resp = await fetch(sheetWebhookUrl, {
        method: 'POST',
        mode: 'no-cors', // standard webhook targets
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dataPayload)
      });
      
      if (!silent) toast.success("Dados enviados para sua Planilha Google Sheets! 🎉");
    } catch (err: any) {
      console.error(err);
      if (!silent) toast.error("Falha ao sincronizar. Verifique se o Google Apps Script está publicado!");
    } finally {
      if (!silent) setIsSyncingWebhook(false);
    }
  };

  // Download tabular structure as CSV helper for standard sheets import
  const handleDownloadCSV = async (type: 'orders' | 'receipts' | 'expenses' | 'products' | 'cashflow' | 'legacy_sales' | 'traffic' | 'suppliers') => {
    if (!isAdmin || !showFinancialValues || loading || dataError || privateCostsLoading || privateCostsError) {
      toast.error('Exiba os valores e aguarde o carregamento completo dos dados antes de exportar.');
      return;
    }
    let headers = '';
    let rows = '';

    if (type === 'orders') {
      headers = 'Pedido ID;Data da venda;Cliente;Método;Total (R$);Status;Recebido (R$);Estornado (R$);Taxa calculada (R$);Custo calculado (R$);Custo estimado;Frete calculado (R$);Resultado estimado (R$);Custos históricos dos itens (JSON)\n';
      rows = filteredOrders.map(o => {
        const calc = calculateFeesAndMargins(o);
        const date = orderSaleDateKey(o);
        return [
          ...[o.id, date, o.customerName, o.paymentMethod].map(financialCsvCell),
          getOrderTotal(o).toFixed(2), financialCsvCell(o.status),
          getOrderPaidAmount(o).toFixed(2), getOrderRefundedAmount(o).toFixed(2),
          calc.gatewayFee.toFixed(2), calc.cogs.toFixed(2),
          financialCsvCell(calc.isCostEstimated ? 'Sim / conferir' : 'Não / verificar cobertura'),
          calc.shippingCost.toFixed(2), calc.netProfit.toFixed(2),
          financialCsvCell(JSON.stringify((Array.isArray(o.items) ? o.items : []).map((item: any) => ({
            productId: item.productId || item.id || item.slug, quantity: item.quantity,
            unitCostSnapshot: item.unitCostSnapshot ?? null,
            totalCostSnapshot: item.totalCostSnapshot ?? null,
            costCoverage: item.costCoverage ?? null
          }))))
        ].join(';');
      }).join('\n');
    } else if (type === 'receipts') {
      headers = 'Pedido ID;Data da venda;Recebido no período (R$);Estornado no período (R$);Líquido no período (R$);Recebido sem data (R$);Estornado sem data (R$);Histórico conflitante;Referências de pagamento;Eventos financeiros (JSON);Movimentos efetivos por data (JSON);Base de correção (JSON);Data de pagamento de referência;Data de estorno de referência\n';
      rows = orders.map(o => {
        const receipt = summarizeReceipts([o], analysisRange);
        const history = orderReceiptHistory(o);
        return [o.id, orderSaleDateKey(o), receipt.received.toFixed(2), receipt.refunded.toFixed(2),
          receipt.netReceived.toFixed(2), history.incoming.undated.toFixed(2),
          history.outgoing.undated.toFixed(2), history.conflict ? 'Sim' : 'Não',
          [o.payment?.id, o.payment?.transactionId, o.paymentId, o.mpPaymentId].filter(Boolean).join(' | '),
          JSON.stringify([
            ...(Array.isArray(o.paymentLogs) ? o.paymentLogs : []).map((event: any) => ({
              kind: 'payment', id: event.id || event.eventId || event.ledgerEventId,
              date: financialDateKey(event.date || event.paymentDate || event.paidAt || event.createdAt),
              amount: event.amount, status: event.status
            })),
            ...(Array.isArray(o.refundLogs) ? o.refundLogs : []).map((event: any) => ({
              kind: 'refund', id: event.id || event.eventId || event.ledgerEventId,
              date: financialDateKey(event.date || event.refundedAt || event.createdAt),
              amount: event.amount, status: event.status
            }))
          ]),
          JSON.stringify(receiptMovementsForExport(history)),
          JSON.stringify(o.paymentReceiptBasis ?? null),
          financialDateKey(o.payment?.paidAt || o.paidAt || o.data_pagamento),
          financialDateKey(o.payment?.refundedAt || o.refundedAt)
        ].map(financialCsvCell).join(';');
      }).filter(row => row).join('\n');
    } else if (type === 'expenses') {
      headers = 'ID original;Coleção;Data;Descrição;Categoria;Valor (R$);Referência de origem;Status\n';
      rows = companyExpenses(cashflow, investments, traffic)
        .filter(c => dateMatchesRange(c.date || c.createdAt, analysisRange))
        .map(c => [c.id, c.recordSource, financialDateKey(c.date || c.createdAt), c.description, c.category,
          Number(c.amount).toFixed(2), c.sourceReferenceId, c.status].map(financialCsvCell).join(';')).join('\n');
    } else if (type === 'products') {
      headers = 'ID produto;SKU;Nome;Preço atual (R$);Custo cadastrado (R$);Origem custo;Cobertura custo;Vendas em unidades no período;Receita dos itens no período (R$)\n';
      rows = productFinancialStats.list.map(p => [p.id, p.slug, p.name, p.price.toFixed(2),
        costsByProductId[p.id]?.costPrice ?? p.cost,
        costsByProductId[p.id] ? 'Custo privado' : 'Catálogo / verificar',
        p.costCalculation?.coverage ?? 'Não informado', p.soldCount, p.totalFaturamento.toFixed(2)]
        .map(financialCsvCell).join(';')).join('\n');
    } else if (type === 'cashflow') {
      headers = 'ID original;Coleção;Data;Tipo;Descrição;Categoria;Valor (R$);Referência de origem;Situação\n';
      rows = filteredCashflow.map(c => [c.id, c.recordSource, financialDateKey(c.date || c.createdAt),
        c.type === 'in' ? 'Entrada' : 'Saída', c.description, c.category, Number(c.amount).toFixed(2),
        c.sourceReferenceId, c.status].map(financialCsvCell).join(';')).join('\n');
    } else if (type === 'legacy_sales') {
      headers = 'ID original;Coleção;Data;Descrição;Valor (R$);Situação;Tratamento\n';
      rows = filteredLegacySales.map(c => [c.id, 'financial_cashflow', financialDateKey(c.date || c.createdAt),
        c.description, Number(c.amount).toFixed(2), c.status, 'Histórico: não somar novamente aos pedidos']
        .map(financialCsvCell).join(';')).join('\n');
    } else if (type === 'suppliers') {
      try {
        const response = await authenticatedFetch('/api/admin/financial/suppliers');
        if (!response.ok) throw new Error('Não foi possível acessar os fornecedores.');
        const data = await response.json();
        if (!data.success || !Array.isArray(data.suppliers)) throw new Error('Resposta inválida dos fornecedores.');
        headers = 'ID fornecedor;Nome;Razão social;Documento;Categoria;Ativo;Contato;Email;Telefone\n';
        rows = data.suppliers.map((supplier: any) => [supplier.id, supplier.name, supplier.legalName,
          supplier.document, supplier.category, supplier.active === false ? 'Não' : 'Sim',
          supplier.contactName, supplier.email, supplier.phone].map(financialCsvCell).join(';')).join('\n');
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Falha ao exportar fornecedores.');
        return;
      }
    } else if (type === 'traffic') {
      headers = 'ID;Data;Campanha;Investimento;Cliques;Conversões Informadas;ROAS Estimado;Receita Estimada Menos Anúncios\n';
      rows = trafficStats.campaigns.map(c => [companyMovementExportId(c), c.date, c.campaignName,
        c.amountSpent.toFixed(2), c.clicks, c.conversions, c.roas === null ? '' : c.roas.toFixed(1),
        c.lucro === null ? '' : c.lucro.toFixed(2)].map(financialCsvCell).join(';')).join('\n');
    }

    const csvContent = new Blob(['\uFEFF', headers, rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(csvContent);
    const link = document.createElement("a");
    link.href = url;
    const suffix = ['suppliers', 'products'].includes(type) ? 'cadastro_atual'
      : analysisRange ? `${analysisRange.start}_${analysisRange.end}` : 'todos';
    link.setAttribute("download", `fpac_financeiro_${type}_${suffix}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  if (dataError || loading) return (
    <div role={dataError ? 'alert' : 'status'} className="m-4 border border-amber-300 bg-amber-50 p-6 text-sm text-gray-900">
      <p className="font-bold">{dataError ? 'Dados financeiros indisponíveis' : 'Carregando os registros financeiros…'}</p>
      {dataError && <><p className="mt-2">{dataError}</p><button type="button" onClick={() => window.location.reload()} className="mt-3 font-bold underline">Tentar novamente</button></>}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* 1. HERO HEADER - ESTAMPAS STANDARD PATTERN */}
      <div className="bg-black text-white px-4 md:px-8 py-4 md:py-6 border-b-2 border-[#eab308] relative z-30">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <DollarSign size={200} className="absolute right-0 bottom-0 text-white opacity-10 translate-x-12 translate-y-12" />
        </div>
        
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="bg-[#eab308] text-black px-2 py-0.5 text-[8px] font-black uppercase tracking-widest font-mono">
                SGC v2.4
              </span>
              <span className="text-gray-400 text-[9px] font-bold uppercase tracking-[0.2em] font-sans">
                • GESTÃO FINANCEIRA E RECURSOS
              </span>
            </div>
            
            <h1 className="text-xl md:text-2xl font-black uppercase tracking-tight italic font-sans">
              GESTÃO <span className="text-[#eab308]">FINANCEIRA</span>
            </h1>
          </div>

          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {isAdmin && <details className="relative w-full text-sm sm:w-auto">
              <summary className="flex w-full cursor-pointer list-none items-center gap-2 bg-[#eab308] px-4 py-2 font-bold text-black hover:bg-white sm:w-auto"><Download size={15} /> Exportar dados CSV</summary>
              <div className="relative mt-1 w-full rounded border border-gray-300 bg-white p-2 text-black shadow-xl sm:absolute sm:right-0 sm:top-full sm:z-50 sm:mt-1 sm:max-h-[60vh] sm:w-72 sm:overflow-y-auto">
                {([
                  ['orders', 'Pedidos'], ['receipts', 'Recebimentos e estornos'],
                  ['cashflow', 'Movimentações da empresa'], ['legacy_sales', 'Vendas antigas (conferência)'],
                  ['expenses', 'Despesas e investimentos'], ['products', 'Produtos e custos'],
                  ['suppliers', 'Fornecedores'],
                  ['traffic', 'Tráfego pago']
                ] as const).map(([type, label]) => <button key={type} type="button"
                  disabled={!showFinancialValues || loading || !!dataError || privateCostsLoading || !!privateCostsError}
                  onClick={() => handleDownloadCSV(type)}
                  className="block w-full rounded px-3 py-2 text-left hover:bg-amber-100 disabled:opacity-50">{label}</button>)}
                <p className="border-t p-2 text-xs text-gray-600">Exportação local para conferência. Custos calculados podem ser estimados; não equivale a fechamento bancário.</p>
              </div>
            </details>}
          </div>
        </div>
      </div>

      {/* 2. INDICATOR CARDS (KPIs) - ESTAMPAS STANDARD PATTERN */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 -translate-y-3 relative z-20">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-emerald-600 block font-sans">Recebido líquido no período</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block text-emerald-700">{formatMoney(receiptsByDate.netReceived)}</span>
            </div>
            <span className="text-[8px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Recebimentos</span>
          </div>

          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-amber-500 block font-sans">Resultado operacional</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block text-amber-600">{formatMoney(orderStats.lucroLiquido)}</span>
            </div>
            <span className="text-[8px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Líquido</span>
          </div>

          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-gray-400 block font-sans">Ticket Médio</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block">{formatMoney(orderStats.ticketMedio)}</span>
            </div>
            <span className="text-[8px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Média</span>
          </div>

          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-blue-600 block font-sans">Saldo calculado no período</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block text-blue-700">{formatMoney(cashflowStats.saldoAtual)}</span>
            </div>
            <span className="text-[8px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Caixa</span>
          </div>
        </div>
      </div>

      {legacySales.length > 0 && (
        <div role="status" className="border border-amber-200 bg-amber-50 p-4 text-sm text-gray-800">
          <p>Os recebimentos de vendas vêm dos pedidos. Há {legacySales.length} registros antigos preservados para conferência, sem somá-los novamente ao caixa.</p>
          <button type="button" onClick={() => setActiveSubTab('orders')} className="mt-2 font-bold underline">Conferir em Vendas e pedidos</button>
        </div>
      )}

      {/* Period Selector Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-black/10 p-3 mx-auto w-full">
        <div className="flex items-center gap-2">
          <Calendar size={14} className="text-[#eab308]" />
          <span className="text-[9px] font-black uppercase tracking-wider text-black">Período de Análise:</span>
        </div>
        <FinancialPeriodPicker value={periodFilter} onChange={setPeriodFilter} />
      </div>

      {/* Grid tabs */}
      <div className="flex flex-row overflow-x-auto border-b border-black/10 pb-1 scrollbar-none gap-1 bg-gray-50 p-1">
        {[
          { id: 'register', label: 'Caixa da empresa', icon: <DollarSign size={14} /> },
          { id: 'dashboard', label: '1. Visão Geral', icon: <PieChart size={14} /> },
          { id: 'orders', label: '2. Vendas e pedidos', icon: <ShoppingBag size={14} /> },
          { id: 'receipts', label: 'Recebimentos', icon: <Receipt size={14} /> },
          { id: 'closeout', label: 'Fechamentos', icon: <ClipboardCheck size={14} /> },
          { id: 'expenses', label: '3. Despesas', icon: <Receipt size={14} /> },
          { id: 'cashflow', label: '4. Entradas e saídas', icon: <Clock size={14} /> },
          { id: 'receivables', label: '5. Contas a Receber', icon: <CreditCard size={14} /> },
          { id: 'payables', label: '6. Contas a Pagar', icon: <Building2 size={14} /> },
          { id: 'plan', label: 'Planejamento', icon: <Target size={14} /> },
          { id: 'goals', label: '7. Metas', icon: <Target size={14} /> },
          { id: 'suppliers', label: '8. Fornecedores', icon: <Truck size={14} /> },
          { id: 'ledger', label: '9. Histórico', icon: <FileText size={14} /> },
          { id: 'traffic', label: '10. Tráfego Ads', icon: <BarChart3 size={14} /> },
          { id: 'products', label: '11. Margem por produto', icon: <Package size={14} /> },
          { id: 'sheets', label: '12. Integração Sheets', icon: <FileSpreadsheet size={14} /> },
           { id: 'mei', label: '13. Relatório MEI', icon: <FileText size={14} /> }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveSubTab(tab.id as any)}
            className={cn(
              "px-4 py-3 text-[8.5px] font-black uppercase tracking-widest flex items-center gap-2 transition-all outline-none shrink-0 border cursor-pointer",
              activeSubTab === tab.id 
                ? "bg-black text-[#eab308] border-black shadow-md scale-102"
                : "bg-white text-gray-500 border-black/5 hover:text-black hover:bg-gray-100"
            )}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {activeSubTab === 'plan' && isAdmin && <FinancialPlan />}
      {activeSubTab === 'closeout' && <MonthlyCloseout />}
      {activeSubTab === 'receipts' && <FinancialReceiptsView key={periodFilter} orders={orders} range={analysisRange} onOpenOrder={setSelectedOrderForDrawer} />}
      {activeSubTab === 'register' && <CompanyCashRegister revisionKey={cashRegisterRevision}
        onMovement={() => setActiveSubTab('cashflow')}
        onWithdrawal={() => { setActiveSubTab('cashflow'); setCfForm({ description: 'Retirada pessoal do proprietário', amount: '', type: 'out', category: 'Retirada Pessoal', date: financialDateKey(new Date()) || '' }); }}
        onProLabore={() => { setActiveSubTab('cashflow'); setCfForm({ description: 'Retirada pró-labore', amount: '', type: 'out', category: 'Retirada', date: financialDateKey(new Date()) || '' }); }}
        onPayables={() => setActiveSubTab('payables')}
      />}
      {activeSubTab === 'expenses' && <ExpenseCenter cashflow={cashflow} investments={investments} traffic={traffic} />}
      {activeSubTab === 'mei' && isAdmin && <MeiRevenueReport orders={orders} onOpenOrder={(order) => { if (order) setSelectedOrderForDrawer(order); }} />}

      {/* ----------------------------------------------------
          SUBTAB 1: DASHBOARD
         ---------------------------------------------------- */}
      {activeSubTab === 'dashboard' && (
        <div className="space-y-8 animate-in fade-in duration-300">
          <section aria-label="Resumo financeiro do período" className="rounded-xl border border-black/10 bg-white p-5 space-y-4">
            <h3 className="text-sm font-black uppercase">Resumo financeiro: faturamento, lucro e caixa</h3>
            <button type="button" onClick={() => setActiveSubTab('register')} className="rounded-lg bg-black text-white px-4 py-3 text-sm font-bold">Abrir caixa da empresa</button>
            <p className="text-xs text-gray-600">Selecione o período nos filtros acima. Faturamento e custos seguem os pedidos criados no período, enquanto recebimentos seguem a data do pagamento. Fluxo registrado não é saldo bancário conciliado.</p>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { label: 'Faturamento bruto', value: dreStats.grossRevenue },
                { label: 'Recebimentos líquidos', value: receiptsByDate.netReceived },
                { label: 'Custos das mercadorias', value: dreStats.cogs },
                { label: 'Lucro operacional', value: dreStats.operatingProfit },
                { label: 'Retiradas pessoais', value: cashflowStats.ownerWithdrawals },
                { label: 'Fluxo de caixa registrado', value: cashflowStats.saldoAtual }
              ].map(metric => <div key={metric.label} className="rounded-lg border border-black/10 p-3 min-w-0">
                <p className="text-[10px] font-bold uppercase text-gray-500">{metric.label}</p>
                <p className="text-lg font-black font-mono break-words">{formatMoney(metric.value)}</p>
              </div>)}
            </div>
            {dreStats.isCostEstimated && <p role="status" className="text-xs text-amber-800 font-bold">Há custos de pedidos incompletos: o resultado pode ser estimado. Confira os custos antes de decidir quanto retirar.</p>}
            <p className="text-xs text-gray-500">Retirada pessoal diminui o caixa, não o lucro operacional. Pró-labores antigos não são reclassificados automaticamente.</p>
            <button type="button" onClick={() => { setActiveSubTab('cashflow'); setCfForm({ description: 'Retirada pessoal do proprietário', amount: '', type: 'out', category: 'Retirada Pessoal', date: financialDateKey(new Date()) || '' }); }} className="text-xs font-black underline underline-offset-4">Registrar retirada pessoal</button>
          </section>
          <FinancialGoalSummary orders={orders} onOpenGoals={() => setActiveSubTab('goals')} />
          <CashForecastView />
          <div className="rounded-xl border border-black/10 bg-white p-4 text-xs text-gray-600">
            <p>Recebido no período: {formatMoney(receiptsByDate.received)}. Estornos no período: {formatMoney(receiptsByDate.refunded)}. A apuração usa as datas dos pagamentos e estornos.</p>
            {receiptsByDate.ordersNeedingReview > 0 && <p role="status" className="mt-2 font-bold text-amber-800">{receiptsByDate.ordersNeedingReview} pedido(s) com datas ausentes ou histórico divergente. Esses valores precisam de conferência antes da apuração por mês.</p>}
            <p className="mt-2">Os blocos de rentabilidade abaixo analisam os pedidos criados no período e seus custos acumulados; não representam o saldo bancário conciliado.</p>
          </div>
          
          {/* Operational Alerts & Receivables Health Banner */}
          {(() => {
            const overdueOrders = orders.filter(o => isOrderPaymentOverdue(o));
            const overdueTotal = overdueOrders.reduce((acc, o) => acc + getOrderPendingAmount(o), 0);
            const pendingOrders = orders.filter(o => getOrderPendingAmount(o) > 0);
            const pendingTotal = pendingOrders.reduce((acc, o) => acc + getOrderPendingAmount(o), 0);
            const dueTodayOrders = orders.filter(o => getPaymentBadgeType(o) === 'due_today');
            const refundedOrders = orders.filter(o => getOrderRefundedAmount(o) > 0);
            const refundedTotal = refundedOrders.reduce((acc, o) => acc + getOrderRefundedAmount(o), 0);

            return (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Overdue Card */}
                <div className={`p-4 border transition-all ${overdueOrders.length > 0 ? 'bg-red-50/70 border-red-200 text-red-950' : 'bg-gray-50/50 border-black/5 text-gray-700'}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-[8.5px] font-black uppercase tracking-wider flex items-center gap-1.5">
                      <AlertTriangle size={13} className={overdueOrders.length > 0 ? "text-red-600" : "text-gray-400"} />
                      Inadimplência (Atrasados)
                    </span>
                    <span className={`px-1.5 py-0.5 text-[7.5px] font-black font-mono ${overdueOrders.length > 0 ? 'bg-red-600 text-white' : 'bg-gray-200 text-gray-600'}`}>
                      {overdueOrders.length}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className={`text-xl font-black font-mono ${overdueOrders.length > 0 ? 'text-red-700' : 'text-gray-400'}`}>
                      {formatMoney(overdueTotal)}
                    </span>
                    <button
                      onClick={() => setActiveSubTab('receivables')}
                      className="text-[8px] font-black uppercase tracking-wider text-black hover:text-[#eab308] underline cursor-pointer"
                    >
                      Cobrar ➔
                    </button>
                  </div>
                </div>

                {/* Total Pending Card */}
                <div className="p-4 border bg-amber-50/50 border-amber-200 text-amber-950">
                  <div className="flex items-center justify-between">
                    <span className="text-[8.5px] font-black uppercase tracking-wider flex items-center gap-1.5">
                      <Clock size={13} className="text-amber-600" />
                      Total a Receber (Pendente)
                    </span>
                    <span className="px-1.5 py-0.5 text-[7.5px] font-black font-mono bg-amber-500 text-black">
                      {pendingOrders.length} pedidos
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-xl font-black font-mono text-amber-800">
                      {formatMoney(pendingTotal)}
                    </span>
                    <button
                      onClick={() => setActiveSubTab('receivables')}
                      className="text-[8px] font-black uppercase tracking-wider text-amber-900 hover:underline cursor-pointer"
                    >
                      Ver Todos ➔
                    </button>
                  </div>
                </div>

                {/* Refunded Card */}
                <div className="p-4 border bg-purple-50/50 border-purple-200 text-purple-950">
                  <div className="flex items-center justify-between">
                    <span className="text-[8.5px] font-black uppercase tracking-wider flex items-center gap-1.5">
                      <RotateCcw size={13} className="text-purple-600" />
                      Estornos / Reembolsos
                    </span>
                    <span className="px-1.5 py-0.5 text-[7.5px] font-black font-mono bg-purple-600 text-white">
                      {refundedOrders.length}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-xl font-black font-mono text-purple-800">
                      {formatMoney(refundedTotal)}
                    </span>
                    <span className="text-[8px] font-black uppercase tracking-wider text-purple-900">Consolidado</span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Bento Grid core numeric summary widgets */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            
            {/* KPI 1 : Faturamento Real Approved */}
            <div className="bg-white border p-6 flex flex-col justify-between min-h-[140px] shadow-sm relative overflow-hidden group hover:border-[#eab308] transition-colors">
              <div className="flex items-center justify-between text-gray-400">
                <span className="text-[9px] font-black uppercase tracking-widest">Recebido líquido no período</span>
                <DollarSign size={16} className="text-[#eab308]" />
              </div>
              <div>
                <h3 className="text-3xl font-black italic tracking-tighter text-black">{formatMoney(receiptsByDate.netReceived)}</h3>
                <div className="flex justify-between items-center text-[8px] font-bold uppercase tracking-widest text-emerald-600 mt-2">
                   <span>{receiptsByDate.receivedOrders} pedidos com recebimento</span>
                   <span className="bg-emerald-500/10 px-2 py-0.5 font-sans relative flex items-center gap-1">
                     <ArrowUpRight size={8} /> SITE ATIVO
                   </span>
                </div>
              </div>
            </div>

            {/* KPI 2 : Resultado calculado */}
            <div className="bg-white border p-6 flex flex-col justify-between min-h-[140px] shadow-sm relative overflow-hidden group hover:border-[#eab308] transition-colors">
              <div className="flex items-center justify-between text-gray-400">
                <span className="text-[9px] font-black uppercase tracking-widest">Resultado operacional no período</span>
                <TrendingUp size={16} className="text-emerald-500" />
              </div>
              <div>
                <h3 className="text-3xl font-black italic tracking-tighter text-black">{formatMoney(orderStats.lucroLiquido)}</h3>{dreStats.isCostEstimated && <p className="mt-2 text-xs text-amber-800">Resultado provisório: há custos ausentes ou estimados.</p>}
                <div className="flex justify-between items-center text-[8px] font-bold uppercase tracking-widest text-black/50 mt-2">
                   <span>Margem Média: {formatPercent(productFinancialStats.averageMargin)}</span>
                   <span>COGS: {formatMoney(orderStats.cogs)}</span>
                </div>
              </div>
            </div>

            {/* KPI 3 : Ticket Médio & ROI */}
            <div className="bg-white border p-6 flex flex-col justify-between min-h-[140px] shadow-sm relative overflow-hidden group hover:border-[#eab308] transition-colors">
              <div className="flex items-center justify-between text-gray-400">
                <span className="text-[9px] font-black uppercase tracking-widest">Ticket médio dos pedidos</span>
                <Award size={16} className="text-blue-500" />
              </div>
              <div>
                <h3 className="text-3xl font-black italic tracking-tighter text-black">{formatMoney(orderStats.ticketMedio)}</h3>
                <div className="flex justify-between items-center text-[8px] font-bold uppercase tracking-widest text-blue-600 mt-2">
                   <span>Sucesso Checkout: {formatPercent(orderStats.conversionRate)}</span>
                   <span>Conversor Ativo</span>
                </div>
              </div>
            </div>

          </div>

          {/* Secondary Stats Row (PIX and Pending balances) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-amber-500/5 border border-amber-500/10 p-6 flex items-center justify-between">
              <div>
                <span className="text-[8px] font-extrabold text-amber-600 uppercase tracking-widest">PEDIDOS AGUARDANDO PIX</span>
                <h4 className="text-xl font-black text-black mt-1">{orderStats.pendingPixCount} Pedidos</h4>
              </div>
              <div className="text-right">
                <span className="text-[8px] font-extrabold text-amber-600 uppercase tracking-widest">VALOR EM JOGO</span>
                <h4 className="text-xl font-black text-black mt-1">{formatMoney(orderStats.pendingPixValue)}</h4>
              </div>
            </div>

            <div className="bg-blue-500/5 border border-blue-500/10 p-6 flex items-center justify-between">
              <div>
                <span className="text-[8px] font-extrabold text-blue-600 uppercase tracking-widest">SALDO CALCULADO PELOS REGISTROS</span>
                <h4 className="text-xl font-black text-black mt-1">{formatMoney(cashflowStats.saldoAtual)}</h4>
              </div>
              <div className="text-right">
                <span className="text-[8px] font-extrabold text-blue-600 uppercase tracking-widest">TRÁFEGO ADS</span>
                <h4 className="text-xl font-black text-black mt-1">{formatMoney(cashflowStats.adsSpent)}</h4>
              </div>
            </div>
          </div>

          {/* Canonical DRE Statement (Recebimentos e custos dos pedidos) */}
          <div className="bg-white border p-6 md:p-8 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-black/10 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="bg-black text-[#eab308] px-2 py-0.5 text-[8px] font-black uppercase tracking-widest font-mono">
                    RESULTADO GERENCIAL
                  </span>
                  <span className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">
                    Recebimentos e custos dos pedidos
                  </span>
                </div>
                <h3 className="text-xl font-black uppercase italic tracking-tight mt-1 text-black">
                  Receitas e custos dos pedidos selecionados
                </h3>
              </div>
              <div className="flex items-center gap-3">
                <span className={cn(
                  "px-2.5 py-1 text-[8px] font-black uppercase tracking-wider border",
                  dreStats.isCostEstimated 
                    ? "bg-amber-50 text-amber-800 border-amber-200" 
                    : "bg-emerald-50 text-emerald-800 border-emerald-200"
                )}>
                  {dreStats.isCostEstimated 
                    ? `Estimativa (${dreStats.costCoveragePercent}% Snapshot)` 
                    : '100% Custo Real (Snapshot)'}
                </span>
                <span className="text-[9px] font-mono font-bold text-gray-500">
                  {dreStats.totalValidOrders} Pedidos Válidos
                </span>
              </div>
            </div>

            <p className="px-4 pt-3 text-xs text-gray-600">A análise combina valores recebidos e custos dos pedidos selecionados pela data da venda. O caixa considera as datas de pagamento.</p>
            {(dreStats.ordersWithEstimatedFees > 0 || dreStats.ordersWithoutShippingCost > 0) && <p className="px-4 pt-2 text-xs text-amber-900">
              {dreStats.ordersWithEstimatedFees} pedido(s) com taxa estimada · {dreStats.ordersWithoutShippingCost} com frete cobrado e custo sem confirmação.
            </p>}

            {/* DRE Waterfall Visual Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 bg-gray-50/80 border border-black/5 space-y-1">
                <span className="text-[8px] font-black uppercase tracking-widest text-gray-400">1. Faturamento Bruto</span>
                <div className="text-xl font-black font-mono text-black">{formatMoney(dreStats.grossRevenue)}</div>
                <div className="text-[7.5px] text-gray-500 font-bold uppercase">Volume total vendido</div>
              </div>

              <div className="p-4 bg-blue-50/50 border border-blue-100 space-y-1">
                <span className="text-[8px] font-black uppercase tracking-widest text-blue-600">2. Receita Líquida Recebida</span>
                <div className="text-xl font-black font-mono text-blue-900">{formatMoney(dreStats.netReceived)}</div>
                <div className="text-[7.5px] text-blue-700 font-bold uppercase">
                  Recebido {formatMoney(dreStats.totalPaid)} - Estornos {formatMoney(dreStats.totalRefunded)}
                </div>
              </div>

              <div className="p-4 bg-amber-50/50 border border-amber-100 space-y-1">
                <span className="text-[8px] font-black uppercase tracking-widest text-amber-700">3. Lucro Bruto (Margem)</span>
                <div className="text-xl font-black font-mono text-amber-900">{formatMoney(dreStats.grossProfit)}</div>
                <div className="text-[7.5px] text-amber-800 font-bold uppercase">
                  Margem Bruta: {formatPercent(dreStats.grossMarginPercent)} (COGS: {formatMoney(dreStats.cogs)})
                </div>
              </div>

              <div className={cn(
                "p-4 border space-y-1",
                dreStats.operatingProfit >= 0 ? "bg-emerald-50/60 border-emerald-200" : "bg-rose-50/60 border-rose-200"
              )}>
                <span className={cn(
                  "text-[8px] font-black uppercase tracking-widest",
                  dreStats.operatingProfit >= 0 ? "text-emerald-700" : "text-rose-700"
                )}>4. Lucro Operacional Líquido</span>
                <div className={cn(
                  "text-xl font-black font-mono",
                  dreStats.operatingProfit >= 0 ? "text-emerald-900" : "text-rose-900"
                )}>{formatMoney(dreStats.operatingProfit)}</div>
                <div className={cn(
                  "text-[7.5px] font-bold uppercase",
                  dreStats.operatingProfit >= 0 ? "text-emerald-800" : "text-rose-800"
                )}>
                  Margem Operacional: {formatPercent(dreStats.operatingMarginPercent)}
                </div>
              </div>
            </div>

            {dreStats.giftOrdersCount > 0 && (
              <div className="border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-black uppercase tracking-wider text-amber-900">🎁 Brindes no período: {dreStats.giftOrdersCount}</span>
                <span className="font-mono font-bold text-amber-900">Custo reconhecido: {formatMoney(dreStats.giftCosts)}</span>
                {dreStats.giftUnknownUnits > 0 && <span className="text-[10px] font-bold text-amber-800">Revisar custo de {dreStats.giftUnknownUnits} unidade(s).</span>}
              </div>
            )}

            {/* DRE Detailed Table Breakdown */}
            <div className="border border-black/10 overflow-hidden">
              <div className="bg-gray-100/80 px-4 py-2.5 border-b border-black/10 flex justify-between items-center text-[8.5px] font-black uppercase tracking-widest text-gray-600 font-sans">
                <span>Demonstração Linha a Linha (Plano de Contas)</span>
                <span>Valor (R$) / % Receita</span>
              </div>
              <div className="divide-y divide-black/5 text-xs font-sans">
                
                {/* 1. Receita */}
                <div className="px-4 py-3 flex justify-between items-center bg-gray-50/30">
                  <div className="font-bold text-gray-900 flex items-center gap-2">
                    <span className="w-6 font-mono text-[10px] text-gray-400">1.0</span>
                    <span>(+) Faturamento Bruto (Pedidos)</span>
                  </div>
                  <div className="font-mono font-black text-black">{formatMoney(dreStats.grossRevenue)}</div>
                </div>

                <div className="px-4 py-2 flex justify-between items-center text-gray-600 bg-white pl-10">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="w-6 font-mono text-[9px] text-gray-400">1.1</span>
                    <span>(-) Estornos e Devoluções (Refunds)</span>
                  </div>
                  <div className="font-mono font-bold text-rose-600">-{formatMoney(dreStats.totalRefunded)}</div>
                </div>

                <div className="px-4 py-2.5 flex justify-between items-center bg-blue-50/30 font-extrabold text-blue-950">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[10px] text-blue-500">(=)</span>
                    <span>RECEITA LÍQUIDA REAL RECEBIDA</span>
                  </div>
                  <div className="font-mono font-black text-blue-900">{formatMoney(dreStats.netReceived)} (100%)</div>
                </div>

                {/* 2. CPV / COGS */}
                <div className="px-4 py-2.5 flex justify-between items-center text-gray-700 bg-white pl-10">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[9px] text-gray-400">2.0</span>
                    <span>(-) Custo dos Produtos Vendidos (COGS / Fabricação)</span>
                    {dreStats.isCostEstimated && (
                      <span className="text-[7.5px] px-1.5 py-0.2 bg-amber-100 text-amber-800 font-bold uppercase rounded-xs">
                        Estimado ({dreStats.costCoveragePercent}%)
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-bold text-rose-700">-{formatMoney(Math.max(0, dreStats.cogs - dreStats.giftCosts))}</div>
                </div>

                {dreStats.giftOrdersCount > 0 && (
                  <div className="px-4 py-2 flex justify-between items-center text-amber-800 bg-amber-50/40 pl-10">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="w-6 font-mono text-[9px] text-amber-600">2.1</span>
                      <span>(-) Brindes entregues ({dreStats.giftOrdersCount})</span>
                      {dreStats.giftUnknownUnits > 0 && <span className="text-[7.5px] px-1.5 py-0.5 bg-amber-100 font-bold uppercase">{dreStats.giftUnknownUnits} un. sem custo</span>}
                    </div>
                    <div className="font-mono font-bold text-rose-700">-{formatMoney(dreStats.giftCosts)}</div>
                  </div>
                )}

                {/* 3. Lucro Bruto */}
                <div className="px-4 py-2.5 flex justify-between items-center bg-amber-50/40 font-extrabold text-amber-950">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[10px] text-amber-600">(=)</span>
                    <span>LUCRO BRUTO OPERACIONAL</span>
                  </div>
                  <div className="font-mono font-black text-amber-900">
                    {formatMoney(dreStats.grossProfit)} ({formatPercent(dreStats.grossMarginPercent)})
                  </div>
                </div>

                {/* 4. Despesas Operacionais e Variáveis */}
                <div className="px-4 py-2 flex justify-between items-center text-gray-600 bg-white pl-10">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[9px] text-gray-400">3.1</span>
                    <span>(-) Taxas de Gateway (Mercado Pago / Taxa Transação)</span>
                  </div>
                  <div className="font-mono font-medium text-gray-800">-{formatMoney(dreStats.gatewayFees)}</div>
                </div>

                <div className="px-4 py-2 flex justify-between items-center text-gray-600 bg-white pl-10">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[9px] text-gray-400">3.2</span>
                    <span>(-) Frete Real & Subsídio de Frete</span>
                  </div>
                  <div className="font-mono font-medium text-gray-800">
                    -{formatMoney(dreStats.shippingSubsidy)} <span className="text-[9px] text-gray-400">(Real: {formatMoney(dreStats.shippingActualCost)})</span>
                  </div>
                </div>

                <div className="px-4 py-2 flex justify-between items-center text-gray-600 bg-white pl-10">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[9px] text-gray-400">3.3</span>
                    <span>(-) Tráfego Pago / Marketing (Meta & Google Ads)</span>
                  </div>
                  <div className="font-mono font-medium text-gray-800">-{formatMoney(dreStats.marketingExpenses)}</div>
                </div>

                <div className="px-4 py-2 flex justify-between items-center text-gray-600 bg-white pl-10">
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[9px] text-gray-400">3.4</span>
                    <span>(-) Despesas Fixas (Domínio, Hospedagem, Software)</span>
                  </div>
                  <div className="font-mono font-medium text-gray-800">-{formatMoney(dreStats.fixedExpenses)}</div>
                </div>

                {dreStats.variableExpenses > 0 && (
                  <div className="px-4 py-2 flex justify-between items-center text-gray-600 bg-white pl-10">
                    <div className="flex items-center gap-2">
                      <span className="w-6 font-mono text-[9px] text-gray-400">3.5</span>
                      <span>(-) Outras Despesas Variáveis Lançadas</span>
                    </div>
                    <div className="font-mono font-medium text-gray-800">-{formatMoney(dreStats.variableExpenses)}</div>
                  </div>
                )}

                {dreStats.otherExpenses !== 0 && <div className="flex justify-between gap-3 bg-white px-4 py-2 pl-10 text-gray-700">
                  <span>(-) Outras despesas operacionais</span><span className="font-mono">-{formatMoney(dreStats.otherExpenses)}</span>
                </div>}
                {dreStats.inventoryPurchases > 0 && <p className="px-4 py-2 text-xs text-gray-600">
                  Compras para estoque: {formatMoney(dreStats.inventoryPurchases)} de saída de caixa. O valor dos produtos vendidos aparece no custo de mercadorias.
                </p>}

                {/* 5. Lucro Operacional Líquido */}
                <div className={cn(
                  "px-4 py-3.5 flex justify-between items-center font-black text-sm",
                  dreStats.operatingProfit >= 0 ? "bg-emerald-100/60 text-emerald-950" : "bg-rose-100/60 text-rose-950"
                )}>
                  <div className="flex items-center gap-2">
                    <span className="w-6 font-mono text-[10px]">(=)</span>
                    <span>LUCRO OPERACIONAL LÍQUIDO (RESULTADO DO EXERCÍCIO)</span>
                  </div>
                  <div className="font-mono text-base">
                    {formatMoney(dreStats.operatingProfit)} ({formatPercent(dreStats.operatingMarginPercent)})
                  </div>
                </div>

              </div>
            </div>

            {/* Cash Flow vs CAPEX Summary Footnote */}
            <div className="grid grid-cols-1 gap-4 pt-2">
              <div className="p-4 bg-gray-50 border border-black/10 flex items-center justify-between">
                <div>
                  <span className="text-[8px] font-black uppercase tracking-widest text-gray-500">Saldo Líquido de Caixa no Período</span>
                  <div className="text-lg font-black font-mono text-black mt-0.5">{formatMoney(dreStats.netCashFlow)}</div>
                  <div className="text-[7.5px] text-gray-400 font-bold uppercase">Entradas: {formatMoney(dreStats.cashIn)} | Saídas: {formatMoney(dreStats.cashOut)}</div>
                </div>
                <div className="text-right">
                  <span className="text-[8px] font-black uppercase tracking-widest text-blue-600">Contas a Receber</span>
                  <div className="text-lg font-black font-mono text-blue-800 mt-0.5">{formatMoney(dreStats.pendingReceivables)}</div>
                </div>
              </div>

            </div>

          </div>

          {/* Custom SVG Charts panel (Highly responsive and stylish) */}
          <div className="bg-white border p-8 space-y-6">
             <div className="flex items-center justify-between">
                <div>
                  <span className="text-[9px] font-black uppercase tracking-widest text-[#eab308]">Gráficos de Performance</span>
                  <h3 className="text-lg font-black uppercase italic mt-0.5">Resultado dos pedidos selecionados</h3>
                </div>
                <div className="flex items-center gap-4 text-[9px] font-bold uppercase tracking-widest text-gray-400">
                   <div className="flex items-center gap-1.5"><div className="w-2.5 h-2.5 bg-[#eab308]" /> Faturamento</div>
                   <div className="flex items-center gap-1.5"><div className="w-2.5 h-2.5 bg-rose-500" /> Custos</div>
                </div>
             </div>

             {/* Render a custom elegant bar representation of the store's current health */}
             <div className="pt-8 h-48 flex items-end gap-10 border-b border-black/10 pb-2 px-6">
                {/* Total Faturamento */}
                <div className="flex-1 flex flex-col items-center gap-3">
                   <div className="w-full bg-[#eab308] border border-black max-w-[80px] transition-all group-hover:bg-black" style={{ height: `${Math.max(10, Math.min(100, (orderStats.faturamento / (orderStats.faturamento || 1)) * 100))}%` }} />
                   <span className="text-[9px] font-black text-black">{formatMoney(orderStats.faturamento)}</span>
                   <span className="text-[8px] text-gray-400 uppercase tracking-widest">FATURAMENTO</span>
                </div>

                {/* Operational Costs */}
                <div className="flex-1 flex flex-col items-center gap-3">
                   <div className="w-full bg-rose-500 max-w-[80px]" style={{ height: `${Math.max(10, Math.min(100, (((orderStats.cogs + orderStats.gatewayFees + orderStats.shipping) / (orderStats.faturamento || 1)) * 100)))}%` }} />
                   <span className="text-[9px] font-black text-rose-600">{formatMoney(orderStats.cogs + orderStats.gatewayFees + orderStats.shipping)}</span>
                   <span className="text-[8px] text-gray-400 uppercase tracking-widest">CUSTOS VARIÁVEIS</span>
                </div>

                {/* Real Lucro */}
                <div className="flex-1 flex flex-col items-center gap-3">
                   <div className="w-full bg-emerald-500 max-w-[80px]" style={{ height: `${Math.max(10, Math.min(100, (orderStats.lucroLiquido / (orderStats.faturamento || 1)) * 100))}%` }} />
                   <span className="text-[9px] font-black text-emerald-600">{formatMoney(orderStats.lucroLiquido)}</span>
                   <span className="text-[8px] text-gray-400 uppercase tracking-widest">LUCRO NET</span>
                </div>
             </div>
          </div>

        </div>
      )}

      {/* ----------------------------------------------------
          SUBTAB 3: PEDIDOS (RECEITA)
         ---------------------------------------------------- */}
      {activeSubTab === 'orders' && (
        <div className="space-y-8 animate-in fade-in duration-300">
           <div className="p-6 bg-white border flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div>
                <h3 className="text-lg font-black uppercase italic">Vendas e pedidos</h3>
                <label className="mt-2 flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={confirmedOnly} onChange={event => setConfirmedOnly(event.target.checked)} /> Somente vendas confirmadas</label>
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">Pedidos do site e pedidos manuais, com pagamentos, taxas e custos registrados. Vendas não são lançadas novamente nas entradas manuais.</p>
              </div>
              <div className="flex gap-4">
                <div className="text-right border-r border-black/10 pr-6">
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest">{confirmedOnly ? 'VENDAS CONFIRMADAS LÍQUIDAS' : 'FATURAMENTO'}</span>
                   <h4 className="text-xl font-black text-black">{formatMoney(confirmedOnly ? confirmedSalesAmount(filteredOrders) : orderStats.faturamento)}</h4>
                </div>
                <div className="text-right">
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest">RESULTADO DOS PEDIDOS</span>
                   <h4 className="text-xl font-black text-emerald-600">{formatMoney(orderStats.lucroPedidos)}</h4>
                </div>
              </div>
           </div>

           <LegacySalesHistory entries={filteredLegacySales} />

           <div className="bg-white border">
              <div className="p-5 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-4 font-bold text-xs uppercase bg-gray-50/50">
                 <span>Histórico de pedidos e seus custos</span>
                 <div className="flex items-center gap-4">
                    <span className="text-[9px] text-[#eab308] font-black">{filteredOrders.length} PEDIDOS NO PERÍODO</span>
                 </div>
              </div>

              {filteredOrders.length === 0 ? (
                <div className="p-32 text-center text-xs font-bold uppercase tracking-widest text-gray-400">Sem pedidos registrados na base do site.</div>
              ) : (
                <div className="overflow-x-auto lg:overflow-visible">
                   <table className="w-full text-left text-xs border-collapse block lg:table">
                      <thead className="hidden lg:table-header-group">
                        <tr className="border-b border-black/10 bg-gray-100 text-[8px] uppercase tracking-widest text-gray-400 font-black">
                          <th className="p-4">Nº Pedido / Cliente</th>
                          <th className="p-4">Data</th>
                          <th className="p-4">Método</th>
                          <th className="p-4">Faturamento Bruto (R$)</th>
                          <th className="p-4">Custos de Fabricação</th>
                          <th className="p-4">Taxa Mercado Pago</th>
                          <th className="p-4">Custo Envio (Frete)</th>
                          <th className="p-4">Resultado calculado</th>
                          <th className="p-4">Status Transação</th>
                        </tr>
                      </thead>
                      <tbody className="block lg:table-row-group divide-y divide-black/5 lg:divide-none">
                        {filteredOrders.map(order => {
                          const calc = calculateFeesAndMargins(order);
                          const isApproved = getOrderPaymentStatus(order) === 'approved' || getOrderPaidAmount(order) > 0;
                          
                          return (
                            <tr key={order.id} className={cn("block lg:table-row border-b border-black/[0.03] hover:bg-black/[0.01] transition-colors uppercase p-4 lg:p-0 space-y-2.5 lg:space-y-0", !isApproved && "opacity-50 bg-gray-50/40")}>
                              <td className="block lg:table-cell p-0 lg:p-4">
                                <button type="button" onClick={() => setSelectedOrderForDrawer(order)} className="break-all text-left text-xs font-extrabold text-black underline underline-offset-2">#{order.id}</button>
                                <div className="text-[8.5px] text-gray-400 font-black tracking-widest mt-0.5">{order.customerName}</div>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell text-xs font-bold text-gray-500 whitespace-nowrap">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Data</span>
                                <span>{orderSaleDateKey(order)?.split('-').reverse().join('/') || '—'}</span>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell font-black tracking-wider text-[10px]">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Método</span>
                                <span>{order.paymentMethod || 'Cartão'}</span>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell font-black">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Faturamento Bruto</span>
                                <span>{formatMoney(getOrderTotal(order))}</span>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell font-bold text-gray-600">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Custos de Fabricação</span>
                                <span>{formatMoney(calc.cogs)}</span>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell text-gray-500">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Taxa Mercado Pago</span>
                                <span>{formatMoney(calc.gatewayFee)}</span>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell text-gray-500">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Custo Envio</span>
                                <span>{formatMoney(calc.shippingCost)}</span>
                              </td>
                              <td className={cn("block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell font-black italic", isApproved ? "text-emerald-600" : "text-gray-400")}>
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Resultado calculado</span>
                                <span>{formatMoney(isApproved ? calc.netProfit : 0)}{calc.isCostEstimated && <small className="block text-[10px] font-normal text-amber-800">Custo incompleto ou estimado</small>}</span>
                              </td>
                              <td className="block lg:table-cell p-0 lg:p-4 flex justify-between items-center lg:table-cell">
                                <span className="inline-block lg:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Status Transação</span>
                                <span className={cn(
                                  "px-2 py-0.5 text-[7px] font-black uppercase tracking-widest border shrink-0",
                                  isApproved ? "bg-emerald-50 text-emerald-700 border-emerald-100" : "bg-yellow-50 text-yellow-700 border-yellow-100"
                                )}>
                                  {order.status}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                   </table>
                </div>
              )}
           </div>
        </div>
      )}

      {/* ----------------------------------------------------
          SUBTAB 4: MARGEM PRODUTOS
         ---------------------------------------------------- */}
      {activeSubTab === 'products' && (
        <div className="space-y-8 animate-in fade-in duration-300">
           <div className="p-6 bg-white border flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div>
                <h3 className="text-lg font-black uppercase italic">Painel de Custos de Produção e Markup</h3>
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">Gerencie os custos de confecção ou compra unitária de cada item para habilitar cálculos de ROI.</p>
              </div>
              <div className="text-right">
                 <span className="text-[8px] font-extrabold text-[#eab308] uppercase tracking-widest">MARGEM MÉDIA</span>
                 <h4 className="text-2xl font-black text-black">{formatPercent(filteredAverageMargin)}</h4>
              </div>
           </div>

           <div className="bg-white border">
              <div className="p-5 border-b border-black/[0.06] flex items-center justify-between font-bold text-xs uppercase bg-gray-50/50">
                  <div className="flex flex-col gap-0.5">
                     <span>Catálogo Ativo & Variáveis Financeiras</span>
                     <span className="text-[9px] text-gray-400 tracking-wider">Apenas as mudanças salvas em atualizar impactam o site real-time</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                     <button
                       onClick={() => {
                         setAddProdMode('catalog');
                         setShowAddProdModal(true);
                       }}
                       className="bg-[#eab308] hover:bg-black text-black hover:text-white px-3 py-1.5 text-[9px] font-black tracking-wider uppercase transition-all flex items-center gap-1.5 cursor-pointer"
                     >
                       <Plus size={10} strokeWidth={3} /> Incluir do Catálogo
                     </button>
                     <button
                       onClick={() => {
                         setAddProdMode('new');
                         setShowAddProdModal(true);
                       }}
                       className="border border-black text-black hover:bg-black hover:text-white px-3 py-1.5 text-[9px] font-black tracking-wider uppercase transition-all flex items-center gap-1.5 cursor-pointer"
                     >
                       <Plus size={10} strokeWidth={3} /> Criar Novo Produto
                     </button>
                  </div>
               </div>

               {/* Modal for adding product */}
               {showAddProdModal && (
                 <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200 text-black">
                   <div className="bg-white border text-left max-w-md w-full relative p-6 space-y-6">
                     <div className="flex justify-between items-center border-b pb-3 border-black/5">
                       <h3 className="text-sm font-black uppercase italic tracking-wider">Adicionar Produto ao Painel</h3>
                       <button 
                         onClick={() => setShowAddProdModal(false)}
                         className="text-gray-400 hover:text-black text-xs font-bold uppercase transition-all cursor-pointer"
                       >
                         [Fechar]
                       </button>
                     </div>

                     <div className="flex border-b border-black/10">
                       <button
                         type="button"
                         onClick={() => setAddProdMode('catalog')}
                         className={cn(
                           "flex-1 pb-2.5 text-center text-[10px] font-black uppercase tracking-wider border-b-2 transition-all cursor-pointer",
                           addProdMode === 'catalog' ? "border-[#eab308] text-black" : "border-transparent text-gray-400 hover:text-black"
                         )}
                       >
                         Do Catálogo Geral ({products.filter(p => p.id && !visibleProductIds.includes(p.id)).length})
                       </button>
                       <button
                         type="button"
                         onClick={() => setAddProdMode('new')}
                         className={cn(
                           "flex-1 pb-2.5 text-center text-[10px] font-black uppercase tracking-wider border-b-2 transition-all cursor-pointer",
                           addProdMode === 'new' ? "border-[#eab308] text-black" : "border-transparent text-gray-400 hover:text-black"
                         )}
                       >
                         Cadastrar Novo
                       </button>
                     </div>

                     {addProdMode === 'catalog' ? (
                       <div className="space-y-4">
                         <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest leading-relaxed">
                           Selecione um produto que já esteja cadastrado no banco do site para exibi-lo nesta visualização de margens:
                         </p>
                         <div className="space-y-1">
                           <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Selecione o Item</label>
                           <select 
                             value={selectedCatalogId} 
                             onChange={e => setSelectedCatalogId(e.target.value)}
                             className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs uppercase font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]"
                           >
                             <option value="">-- Escolha um Produto --</option>
                             {products
                               .filter(p => p.id && !visibleProductIds.includes(p.id))
                               .map(p => (
                                 <option key={p.id} value={p.id}>
                                   {p.name} ({formatMoney(Number(p.price || 0))})
                                 </option>
                               ))
                             }
                           </select>
                         </div>
                         <button
                           type="button"
                           onClick={() => {
                             if (!selectedCatalogId) {
                               toast.error("Selecione um produto do catálogo!");
                               return;
                             }
                             handleAddProductToView(selectedCatalogId);
                             setSelectedCatalogId('');
                             setShowAddProdModal(false);
                           }}
                           className="w-full bg-black hover:bg-[#eab308] text-white hover:text-black py-3 text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer"
                         >
                           Exibir Produto no Painel
                         </button>
                       </div>
                     ) : (
                       <form onSubmit={handleCreateAndAddProduct} className="space-y-4">
                         <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest leading-relaxed">
                           Crie um novo produto no banco. Ele será cadastrado no catálogo geral do site e adicionado a esta lista:
                         </p>
                         <div className="space-y-1">
                           <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Nome do Produto</label>
                           <input 
                             required 
                             type="text" 
                             value={newProdForm.name} 
                             onChange={e => setNewProdForm({...newProdForm, name: e.target.value})} 
                             className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs uppercase font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" 
                             placeholder="EX: CAMISETA OVERSIZED VIBE" 
                           />
                         </div>

                         <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                           <div className="space-y-1 sm:col-span-3">
                             <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Modelo base do custo</label>
                             <select
                               value={newProdForm.baseModel}
                               onChange={e => setNewProdForm({...newProdForm, baseModel: e.target.value})}
                               className="w-full bg-[#fcfcfc] border border-black/10 px-3 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]"
                             >
                               {PRODUCT_COST_BASE_MODELS.map(model => <option key={model} value={model}>{model}</option>)}
                             </select>
                           </div>
                           <div className="space-y-1">
                             <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Linha</label>
                             <select
                               value={newProdForm.collection}
                               onChange={e => setNewProdForm({...newProdForm, collection: e.target.value})}
                               className="w-full bg-[#fcfcfc] border border-black/10 px-3 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]"
                             >
                               {['TODOS', 'FORCE', 'MARK', 'PRIME'].map(line => <option key={line} value={line}>{line}</option>)}
                             </select>
                           </div>
                           <div className="space-y-1 sm:col-span-2">
                             <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Acabamento</label>
                             <select
                               value={newProdForm.productFinish}
                               onChange={e => setNewProdForm({...newProdForm, productFinish: e.target.value as 'plain' | 'printed'})}
                               className="w-full bg-[#fcfcfc] border border-black/10 px-3 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]"
                             >
                               <option value="plain">Produto liso / base</option>
                               <option value="printed">Produto estampado</option>
                             </select>
                           </div>
                           <div className="space-y-1 col-span-1">
                             <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Venda (R$)</label>
                             <EditableNumberInput
                               required 
                               type="number" 
                               step="0.01" 
                               value={newProdForm.price} 
                               onChange={e => setNewProdForm({...newProdForm, price: e.target.value})} 
                               className="w-full bg-[#fcfcfc] border border-black/10 px-3 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" 
                               placeholder="0.00" 
                             />
                           </div>
                           <div className="space-y-1 col-span-1">
                             <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Custo COGS (R$)</label>
                             <EditableNumberInput
                               type="number" 
                               step="0.01" 
                               readOnly={!!newProductAutomaticCost}
                               value={newProdForm.costPrice} 
                               onChange={e => {
                                 if (!newProductAutomaticCost) setNewProdForm({...newProdForm, costPrice: e.target.value});
                               }}
                               className={`w-full bg-[#fcfcfc] border px-3 py-3 text-xs font-bold focus:outline-none ${newProductAutomaticCost ? 'border-emerald-400 bg-emerald-50 cursor-not-allowed' : 'border-black/10 focus:ring-1 focus:ring-[#eab308]'}`}
                               placeholder="0.00" 
                             />
                           </div>
                           <div className="space-y-1 col-span-1">
                             <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Estoque Inicial</label>
                             <EditableNumberInput
                               type="number" 
                               value={newProdForm.stock} 
                               onChange={e => setNewProdForm({...newProdForm, stock: e.target.value})} 
                               className="w-full bg-[#fcfcfc] border border-black/15 px-3 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" 
                               placeholder="0" 
                             />
                           </div>
                         </div>

                         <p className={`text-[9px] leading-relaxed ${newProductAutomaticCost?.coverage === 'partial' ? 'text-amber-700' : 'text-gray-500'}`}>
                           {costProfilesLoading
                             ? 'Consultando a fonte central de custos…'
                             : newProductAutomaticCost
                               ? `Custo automático pela planilha · ${newProductAutomaticCost.coverage === 'complete' ? 'completo' : 'estimativa parcial'}${isUsingCostFallback && !newProductAutomaticCost.method ? ' · base auditada local' : ''}`
                               : 'Sem perfil compatível na planilha; o custo fica disponível para preenchimento manual.'}
                         </p>

                         <button
                           type="submit"
                           className="w-full bg-black hover:bg-[#eab308] text-white hover:text-black py-3 text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer"
                         >
                           Criar e Exibir Produto
                         </button>
                      </form>
                     )}
                   </div>
                 </div>
               )}
               <div className="p-5 border-b border-black/[0.06] flex items-center justify-between font-bold text-xs uppercase bg-gray-50/50">
                 <div className="flex flex-col gap-0.5">


                 </div>


              </div>

              {filteredProductsList.length === 0 ? (
                <div className="p-20 text-center text-xs font-bold uppercase tracking-widest text-gray-400">Carregando catálogo...</div>
              ) : (
                <div className="overflow-x-auto lg:overflow-visible">
                   <table className="w-full text-left text-xs border-collapse block lg:table">
                      <thead className="hidden lg:table-header-group">
                        <tr className="border-b border-black/10 bg-gray-100 text-[8px] uppercase tracking-widest text-gray-400 font-black">
                          <th className="p-4">SKU / Modelo</th>
                          <th className="p-4">Estoque Atual</th>
                          <th className="p-4">Preço de Venda (R$)</th>
                          <th className="p-4">Custo Fabricação (COGS Unitário)</th>
                          <th className="p-4">Lucros Unitários Estimado</th>
                          <th className="p-4">Margem de Lucro Bruta</th>
                          <th className="p-4 text-center">Registrado Vendido (Unidades)</th>
                          <th className="p-4 text-center">Faturamento Total</th>
                          <th className="p-5 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="block lg:table-row-group divide-y divide-black/5 lg:divide-none">
                        {filteredProductsList.map(prod => {
                          return (
                            <ProductRow key={prod.id} prod={prod} onUpdate={handleUpdateProductCost} onDelete={setProductToDelete} />
                          );
                        })}
                      </tbody>
                   </table>
                </div>
              )}
           </div>
        </div>
      )}

      {/* ----------------------------------------------------
          SUBTAB 5: FLUXO DE CAIXA
         ---------------------------------------------------- */}
      {activeSubTab === 'cashflow' && (
        <div className="space-y-8 animate-in cubic-bezier duration-300">
           <div className="p-6 bg-white border flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div>
                <h3 className="text-lg font-black uppercase italic">Entradas e saídas da empresa</h3>
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">Movimentações da empresa e retiradas pessoais. A retirada reduz o caixa, mas não o resultado operacional. Vendas e recebimentos ficam na aba Vendas e pedidos.</p>
              </div>
              <div className="flex flex-wrap gap-6 text-right">
                <div>
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest font-sans">SAÍDAS DA EMPRESA (SEM RETIRADAS)</span>
                   <h4 className="text-xl font-black text-rose-600">{formatMoney(cashflowStats.manualOut)}</h4>
                </div>
                <div>
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest font-sans">RETIRADAS PESSOAIS NO PERÍODO</span>
                   <h4 className="text-xl font-black text-black">{formatMoney(cashflowStats.ownerWithdrawals)}</h4>
                </div>
                <div>
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest font-sans">ENTRADAS SEM VENDAS NO PERÍODO</span>
                   <h4 className="text-xl font-black text-black">{formatMoney(cashflowStats.manualIn)}</h4>
                </div>
              </div>
           </div>

           <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Insert Form */}
              <div className="bg-white border p-8 space-y-6 h-fit relative">
                 <div className="absolute top-0 left-0 w-1.5 h-full bg-[#eab308]" />
                 <h4 className="text-xs font-black uppercase tracking-widest italic border-b border-black/5 pb-3">{isCreatingOwnerWithdrawal ? "Registrar retirada pessoal" : "Entrada da empresa"}</h4>
                 <button type="button" onClick={() => setActiveSubTab('expenses')} className="text-xs font-bold text-amber-700 underline">Para registrar despesas, abra a Central de Despesas.</button>
                 
                 <p className="text-xs text-gray-600">Retire conforme necessário, sem valor fixo. Registre cada transferência pessoal e confira se ainda há caixa para fornecedores e outras obrigações.</p>
                 <div className="space-y-1">
                   <label htmlFor="cashflow-kind" className="text-[9px] font-black uppercase text-gray-500">O que deseja registrar?</label>
                   <select id="cashflow-kind" value={isCreatingOwnerWithdrawal ? 'personal' : 'company-in'}
                     onChange={e => {
                       if (e.target.value === 'personal') {
                         setCfForm(previous => ({ ...previous, type: 'out' as const, category: 'Retirada Pessoal', description: 'Retirada pessoal do proprietário' }));
                         setCfDescriptionOption('');
                       } else {
                         setCfForm(previous => ({ ...previous, type: 'in' as const, category: 'Outros', description: '' }));
                         setCfDescriptionOption('');
                       }
                     }}
                     className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs font-bold">
                     <option value="company-in">Entrada da empresa (não é venda)</option>
                     <option value="personal">Retirada pessoal do proprietário</option>
                   </select>
                 </div>
                 <form onSubmit={handleAddCashFlow} className="space-y-4">
                     <div className="space-y-1">
                        <label htmlFor="cashflow-description" className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Descrição do Lançamento</label>
                        {isCreatingOwnerWithdrawal ? (
                          <input id="cashflow-description" required type="text" value={cfForm.description}
                            onChange={e => setCfForm(previous => ({ ...previous, description: e.target.value }))}
                            className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs font-bold"
                            placeholder="Ex.: retirada para despesa pessoal" />
                        ) : <select
                          id="cashflow-description"
                          required
                          value={cfDescriptionOption}
                          onChange={e => {
                            const choice = e.target.value;
                            setCfDescriptionOption(choice);
                            setCfForm(previous => ({ ...previous, description: choice === 'custom' ? '' : choice }));
                          }}
                          className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs uppercase font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308] cursor-pointer"
                        >
                          <option value="" disabled>Selecione a descrição</option>
                          {CASH_FLOW_DESCRIPTION_OPTIONS.map(description => <option key={description} value={description}>{description}</option>)}
                          <option value="custom">Outra descrição — escrever</option>
                        </select>}
                        {!isCreatingOwnerWithdrawal && cfDescriptionOption === 'custom' && (
                          <input required type="text" aria-label="Outra descrição do lançamento" value={cfForm.description} onChange={e => setCfForm({...cfForm, description: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" placeholder="Escreva a descrição" />
                        )}
                     </div>

                     <div className="grid grid-cols-2 gap-3">
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Valor do Lançamento (R$)</label>
                          <input required type="text" inputMode="decimal" aria-label="Valor do lançamento em reais" value={cfForm.amount} onChange={e => setCfForm({...cfForm, amount: e.target.value.replace(/[^0-9,.]/g, '')})} onBlur={e => { const value=parseCurrencyInput(e.target.value); if (Number.isFinite(value) && value > 0) setCfForm(previous => ({...previous, amount: value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})); }} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-sm font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" placeholder="0,00" />
                       </div>
                       
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Data</label>
                          <input required type="date" value={cfForm.date} onChange={e => setCfForm({...cfForm, date: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs focus:outline-none focus:ring-1 focus:ring-[#eab308]" />
                       </div>
                     </div>

                     <div className="grid grid-cols-2 gap-3">
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Tipo Fluxo</label>
                          <select value={cfForm.type} onChange={e => setCfForm({...cfForm, type: e.target.value as any})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs uppercase font-extrabold focus:outline-none focus:ring-1 focus:ring-[#eab308] cursor-pointer">
                             {isCreatingOwnerWithdrawal ? <option value="out">Saída pessoal (-)</option> : <option value="in">Entrada (Não é venda)</option>}
                          </select>
                       </div>

                       <div className="space-y-1">
                          <label htmlFor="cashflow-category" className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Categoria</label>
                          <select id="cashflow-category" value={cfForm.category} disabled={isCreatingOwnerWithdrawal} onChange={e => setCfForm({...cfForm, category: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs uppercase font-extrabold focus:outline-none focus:ring-1 focus:ring-[#eab308] cursor-pointer disabled:bg-gray-100">
                             {(isCreatingOwnerWithdrawal ? MANUAL_CASH_FLOW_CATEGORIES.filter(c => c.value === 'Retirada Pessoal') : MANUAL_CASH_FLOW_CATEGORIES.filter(c => c.value !== 'Retirada Pessoal' && c.value !== 'Retirada')).map(category => <option key={category.value} value={category.value}>{category.label}</option>)}
                          </select>
                       </div>
                     </div>

                     <button type="submit" disabled={savingCashflow} className="w-full bg-black text-white hover:bg-[#eab308] hover:text-black py-4 text-[9px] font-black uppercase tracking-[0.2em] transition-all disabled:opacity-50">
                        {savingCashflow ? 'SALVANDO…' : isCreatingOwnerWithdrawal ? 'REGISTRAR RETIRADA' : 'REGISTRAR MOVIMENTAÇÃO'}
                     </button>
                 </form>
              </div>

              {/* Data Table */}
              <div className="bg-white border lg:col-span-2">
                 <div className="p-5 border-b border-black/[0.06] flex items-center justify-between font-bold text-xs uppercase bg-gray-50/50">
                    <span>Histórico de entradas e saídas</span>
                    <span className="text-[9px] text-gray-400 font-black tracking-widest">HISTÓRICO</span>
                 </div>

                 {filteredCashflow.length === 0 ? (
                   <div className="p-20 text-center text-xs font-bold uppercase tracking-widest text-gray-400">Nenhuma movimentação da empresa neste período.</div>
                 ) : (
                   <div className="overflow-x-auto lg:overflow-visible max-h-[440px] scrollbar-thin">
                      <table className="w-full text-left text-xs border-collapse block md:table">
                        <thead className="hidden md:table-header-group">
                          <tr className="border-b border-black/10 bg-gray-100 text-[8px] uppercase tracking-widest text-gray-400 font-black">
                            <th className="p-4">Descrição</th>
                            <th className="p-4">Tipo</th>
                            <th className="p-4">Categoria</th>
                            <th className="p-4">Data Registro</th>
                            <th className="p-4">Valor (R$)</th>
                            <th className="p-4 text-center">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="block md:table-row-group divide-y divide-black/5 md:divide-none">
                          {filteredCashflow.map(cf => (
                            <tr key={`${cf.recordSource}:${cf.id}`} className="block md:table-row border-b border-black/[0.03] hover:bg-black/[0.01] transition-colors uppercase p-4 md:p-0 space-y-2.5 md:space-y-0">
                              <td className="block md:table-cell p-0 md:p-4 font-extrabold text-black text-xs">
                                {cf.description}
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Tipo</span>
                                <span className={cn(
                                  "px-2 py-0.5 text-[8px] font-black uppercase tracking-widest border font-sans",
                                  cf.type === 'in' ? "bg-emerald-50 text-emerald-700 border-emerald-100" : "bg-red-50 text-rose-700 border-red-100"
                                )}>
                                  {cf.type === 'in' ? 'Entrada (+)' : 'Saída (-)'}
                                </span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Categoria</span>
                                <span className="bg-black/5 text-[9px] px-2 py-0.5 font-bold">{cf.category}</span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-xs font-bold text-gray-500">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Data Registro</span>
                                <span>{financialDateKey(cf.date || cf.createdAt)?.split('-').reverse().join('/') || 'Data não informada'}</span>
                              </td>
                              <td className={cn("block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell font-black italic", cf.type === 'in' ? "text-emerald-600" : "text-[#121212]")}>
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Valor</span>
                                <span>{cf.type === 'in' ? '+' : '-'} {formatMoney(Number(cf.amount || 0))}</span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-center">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Ações</span>
                                <button onClick={() => cf.recordSource === 'financial_investments' ? handleVoidInvestment(cf.id) : handleVoidExpense(cf.id)} title="Anular Lançamento" className="text-red-500 hover:text-black hover:bg-red-50 p-2 border border-transparent hover:border-red-100 transition-all rounded-sm">
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                   </div>
                 )}
              </div>
           </div>
        </div>
      )}

      {/* ----------------------------------------------------
          SUBTAB 6: TRÁFEGO ADS
         ---------------------------------------------------- */}
      {activeSubTab === 'traffic' && (
        <div className="space-y-8 animate-in fade-in duration-300">
           <div className="p-6 bg-white border flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div>
                <h3 className="text-lg font-black uppercase italic">Tráfego Pago e Estimativas</h3>
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">Os cenários multiplicam as conversões informadas pelo recebimento médio dos pedidos. Não confirmam receita atribuída, lucro ou retorno real. Os custos de produto, taxas e frete não estão descontados.</p>
              </div>
              <div className="flex gap-4 text-right">
                <div>
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest">GASTO REGISTRADO EM CAMPANHAS</span>
                   <h4 className="text-xl font-black text-black">{formatMoney(trafficStats.totalInvestido)}</h4>
                </div>
                <div>
                   <span className="text-[8px] font-extrabold text-gray-400 uppercase tracking-widest text-[#eab308]">ROAS ESTIMADO</span>
                   <h4 className="text-xl font-black text-black">{trafficStats.roas === null ? '—' : maskFinancial(`${trafficStats.roas.toFixed(1)}x`)}</h4>
                </div>
              </div>
           </div>

           <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Insert Form */}
              <div className="bg-white border p-8 space-y-6 h-fit relative">
                 <div className="absolute top-0 left-0 w-1.5 h-full bg-[#eab308]" />
                 <h4 className="text-xs font-black uppercase tracking-widest italic border-b border-black/5 pb-3">Lançamento de Campanha Diária</h4>
                 
                 <form onSubmit={handleAddTraffic} className="space-y-4">
                     <div className="space-y-1">
                        <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Nome da Campanha / Criativa</label>
                        <input required type="text" value={trafficForm.campaignName} onChange={e => setTrafficForm({...trafficForm, campaignName: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs uppercase font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" placeholder="Ex: META STORY AD - OVERSIZED" />
                     </div>

                     <div className="grid grid-cols-2 gap-3">
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Investimento (R$) diário</label>
                          <input required type="text" inputMode="decimal" value={trafficForm.amountSpent} onChange={e => setTrafficForm({...trafficForm, amountSpent: e.target.value.replace(/[^0-9,.]/g, '')})} onBlur={e => { const value=Number(e.target.value.replace(/\./g, '').replace(',', '.')); if (Number.isFinite(value) && value > 0) setTrafficForm({...trafficForm, amountSpent: value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}); }} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-sm font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" placeholder="0,00" />
                       </div>
                       
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Data do Registro</label>
                          <input required type="date" value={trafficForm.date} onChange={e => setTrafficForm({...trafficForm, date: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs focus:outline-none focus:ring-1 focus:ring-[#eab308]" />
                       </div>
                     </div>

                     <div className="grid grid-cols-2 gap-3">
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Cliques Estimados</label>
                          <EditableNumberInput type="number" value={trafficForm.clicks} onChange={e => setTrafficForm({...trafficForm, clicks: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" placeholder="0" />
                       </div>
                       
                       <div className="space-y-1">
                          <label className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Vendas Convertidas</label>
                          <EditableNumberInput type="number" value={trafficForm.conversions} onChange={e => setTrafficForm({...trafficForm, conversions: e.target.value})} className="w-full bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-[#eab308]" placeholder="0" />
                       </div>
                     </div>

                     <button type="submit" className="w-full bg-black text-white hover:bg-[#eab308] hover:text-black py-4 text-[9px] font-black uppercase tracking-[0.2em] transition-all">
                        PUBLICAR MÉTRICA CAMPANHA
                     </button>
                 </form>
              </div>

              {/* Data Table */}
              <div className="bg-white border lg:col-span-2">
                 <div className="p-5 border-b border-black/[0.06] flex items-center justify-between font-bold text-xs uppercase bg-gray-50/50">
                    <span>Lista Geral Campanhas Mapeadas</span>
                    <span className="text-[9px] text-[#eab308] font-black tracking-widest">RENDIMENTO GERAL</span>
                 </div>

                 {trafficStats.campaigns.length === 0 ? (
                   <div className="p-20 text-center text-xs font-bold uppercase tracking-widest text-gray-400">Nenhuma campanha ativa cadastrada.</div>
                 ) : (
                   <div className="overflow-x-auto lg:overflow-visible max-h-[440px] scrollbar-thin">
                      <table className="w-full text-left text-xs border-collapse block md:table">
                        <thead className="hidden md:table-header-group">
                          <tr className="border-b border-black/10 bg-gray-100 text-[8px] uppercase tracking-widest text-gray-400 font-black">
                            <th className="p-4">Nome Campanha</th>
                            <th className="p-4">Investimento (R$)</th>
                            <th className="p-4 text-center">Cliques</th>
                            <th className="p-4 text-center">Vendas Convertidas</th>
                            <th className="p-4 text-center">ROAS estimado</th>
                            <th className="p-4 text-center">Receita estimada menos anúncios</th>
                            <th className="p-4 text-center">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="block md:table-row-group divide-y divide-black/5 md:divide-none">
                          {trafficStats.campaigns.map(camp => (
                            <tr key={camp.id} className="block md:table-row border-b border-black/[0.03] hover:bg-black/[0.01] transition-colors uppercase p-4 md:p-0 space-y-2.5 md:space-y-0">
                              <td className="block md:table-cell p-0 md:p-4 font-extrabold text-black text-xs">
                                {camp.campaignName}
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell font-black">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Investimento</span>
                                <span>{formatMoney(Number(camp.amountSpent || 0))}</span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-center">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Cliques</span>
                                <span>{camp.clicks || 0}</span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-center font-extrabold text-[#eab308]">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Vendas</span>
                                <span>{camp.conversions || 0}</span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-center font-black">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">ROAS</span>
                                <span>{camp.roas === null ? '—' : maskFinancial(`${camp.roas.toFixed(1)}x`)}</span>
                              </td>
                              <td className={cn("block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-center font-extrabold", camp.lucro !== null && camp.lucro >= 0 ? "text-emerald-600" : "text-rose-600")}>
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Receita estimada menos anúncios</span>
                                <span>{camp.lucro === null ? '—' : formatMoney(camp.lucro)}</span>
                              </td>
                              <td className="block md:table-cell p-0 md:p-4 flex justify-between items-center md:table-cell text-center">
                                <span className="inline-block md:hidden font-extrabold text-gray-400 text-[8px] uppercase tracking-widest mr-2">Ações</span>
                                <button onClick={() => handleVoidTraffic(camp.id)} title="Anular Tráfego" className="text-red-500 hover:text-black hover:bg-red-50 p-2 border border-transparent hover:border-red-100 transition-all rounded-sm">
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                   </div>
                 )}
              </div>
           </div>
        </div>
      )}

      {activeSubTab === 'sheets' && (
        <div className="space-y-10 animate-in fade-in duration-300">
           
           <div className="bg-white p-8 border space-y-4">
              <div className="flex items-center gap-3">
                 <FileSpreadsheet className="text-[#eab308]" size={24} />
                 <h3 className="text-xl font-black uppercase italic">Como Integrar de Graça com o Google Sheets</h3>
              </div>
              <p className="text-xs text-gray-500 leading-relaxed font-bold uppercase tracking-widest max-w-4xl">
                 Com o Google Apps Script (100% gratuito), você pode fazer sua Planilha Google Sheets receber suas vendas, estoque e movimentações da empresa diretamente do site e enviar de volta alterações em tempo real via Webhook! Siga as etapas abaixo.
              </p>
           </div>

           <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Instructions steps */}
              <div className="bg-white border p-8 space-y-6">
                 <h4 className="text-sm font-black uppercase italic tracking-widest text-[#eab308] border-b border-black/5 pb-3">Etapas de Configuração</h4>
                 
                 <ol className="space-y-6 text-xs font-bold uppercase tracking-widest text-black/70 list-decimal pl-5 leading-relaxed">
                   <li>
                      <span className="text-black font-extrabold">Abra a planilha de custos</span>: use a versão Google Sheets de <span className="font-mono normal-case">F_PAC_Custos_e_Conferencia.xlsx</span>. Se necessário, importe o arquivo no <a href="https://sheets.new" target="_blank" rel="noreferrer" className="text-[#eab308] underline">Google Sheets</a> preservando as abas e fórmulas.
                   </li>
                   <li>
                      <span className="text-black font-extrabold">Acesse o Apps Script</span>: No menu superior, vá em <span className="bg-black/5 px-1 font-mono text-[10px]">Extensões &gt; Apps Script</span>.
                   </li>
                   <li>
                      <span className="text-black font-extrabold">Cole o Código, configure a chave e salve</span>: cole o bloco ao lado e substitua <span className="bg-black/5 px-1 font-mono text-[10px] normal-case">COLE_AQUI_O_SHEETS_SYNC_SECRET</span> pela chave de integração configurada no servidor. Em seguida, salve.
                   </li>
                   <li>
                      <span className="text-black font-extrabold">Implante como App da Web</span>: 
                      Clique no botão azul <span className="text-[#eab308]">Implantar &gt; Nova Implantação</span>. 
                      Selecione o tipo <span className="text-black">"App da Web"</span>. 
                      Configure para rodar como "Eu mesmo" e no campo "Quem tem acesso" escolha <span className="text-emerald-600 font-extrabold">"Qualquer pessoa" (fundamental para receber webhooks!)</span>.
                   </li>
                   <li>
                      <span className="text-black font-extrabold">Copie a URL do Webhook</span>: Conclua a implantação, autorize as permissões de gravação se solicitado, e copie a URL do App da Web gerada pelo Google.
                   </li>
                   <li>
                      <span className="text-black font-extrabold">Cole Aqui e Sincronize</span>: Cole essa URL no painel abaixo e clique em Sincronizar! Seus dados se propagam na planilha do Google na mesma hora.
                   </li>
                   <li>
                      <span className="text-[#eab308] font-black font-extrabold">Custos automáticos (Planilha ➜ Site)</span>: a primeira sincronização cria a aba <span className="font-mono">CUSTOS PRODUTO</span> sem apagá-la nas próximas execuções. O cadastro usa o resultado da coluna “Custo Produto / COGS”, por modelo, acabamento e linha. Configure um acionador do Apps Script para executar <span className="font-mono normal-case">syncToWebsite</span> em “Ao editar” ou “Ao alterar”; assim mudanças na fonte atualizam o cadastro e os produtos vinculados automaticamente.
                   </li>
                 </ol>

                 {/* Sync Form simulator */}
                 <div className="pt-6 border-t border-black/5 space-y-4">
                     <span className="text-[9px] font-black uppercase tracking-widest text-[#eab308]">Link do Webhook de Automação do Sheets</span>
                     <div className="flex gap-2">
                        <input 
                          type="url" 
                          value={sheetWebhookUrl} 
                          onChange={e => {
                            const val = e.target.value;
                            setSheetWebhookUrl(val);
                            localStorage.setItem('fpac_sheets_webhook_url', val);
                            setDoc(doc(db, 'settings', 'sheets'), { webhookUrl: val, updatedAt: new Date() }, { merge: true }).catch(err => {
                              handleFirestoreError(err, OperationType.WRITE, 'settings/sheets');
                            });
                          }} 
                          placeholder="https://script.google.com/macros/s/.../exec" 
                          className="flex-1 bg-[#fcfcfc] border border-black/10 px-4 py-3 text-xs focus:outline-none focus:ring-1 focus:ring-[#eab308]"
                        />
                        <button 
                          onClick={() => handleGoogleSheetsSync(false)}
                          disabled={isSyncingWebhook}
                          className="bg-black text-white hover:bg-[#eab308] hover:text-black px-6 text-[10px] font-black uppercase tracking-widest flex items-center gap-2"
                        >
                          {isSyncingWebhook ? 'Enviando...' : 'Sincronizar Planilha'}
                        </button>
                     </div>
                 </div>
              </div>

              {/* Apps Script Code copy paste block */}
              <div className="bg-black text-[#5dd39e] p-6 font-mono border rounded-sm flex flex-col justify-between max-h-[640px] overflow-hidden">
                 <div className="flex justify-between items-center border-b border-white/10 pb-3 mb-4 shrink-0">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[#5dd39e]">Apps Script Copiável (Gratuito)</span>
                    <button 
                      onClick={() => {
                        const computedScript = APPS_SCRIPT_PROMPT.replace("<<WEBSITE_URL>>", window.location.origin);
                        navigator.clipboard.writeText(computedScript);
                        toast.success("Código Copiado com sucesso!");
                      }}
                      className="text-white hover:text-[#eab308] text-[9px] font-black uppercase border border-white/20 hover:border-[#eab308] px-3 py-1.5 transition-all"
                    >
                      Copiar Código
                    </button>
                 </div>
                 
                 <div className="flex-grow overflow-y-auto text-xs leading-relaxed max-h-[480px] scrollbar-thin text-white/90">
                     <pre className="text-[10px] whitespace-pre font-mono p-2 bg-white/5">
                        {APPS_SCRIPT_PROMPT.replace("<<WEBSITE_URL>>", window.location.origin)}
                     </pre>
                  </div>
              </div>

           </div>
        </div>
      )}

      {activeSubTab === 'receivables' && (
        <AdminAccountsReceivable confirmedOnly={entryParams.get('confirmed') === '1'} onNavigateOrder={(ordId) => {
          const matched = orders.find(o => String(o.id) === String(ordId));
          if (matched) setSelectedOrderForDrawer(matched);
          else setSelectedOrderForDrawer({ id: ordId, name: `Pedido #${ordId}` });
        }} />
      )}

      {activeSubTab === 'payables' && (
        <AccountsPayableManager />
      )}

      {activeSubTab === 'suppliers' && (
        <SuppliersManager />
      )}

      {activeSubTab === 'goals' && (
        <FinancialGoalsView orders={orders} />
      )}


      {activeSubTab === 'ledger' && (
        <FinancialLedgerView 
          orders={orders} 
          onOpenOrderDrawer={(ord) => setSelectedOrderForDrawer(ord)} 
        />
      )}

      {/* Dynamic Product Deletion Confirmation Dialog */}
      {productToDelete && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white border-2 border-black max-w-sm w-full relative p-6 space-y-6 shadow-2xl uppercase font-bold text-black animate-in zoom-in-95 duration-150">
            <div className="flex justify-between items-center border-b pb-3 border-black/10">
              <span className="text-[10px] font-black tracking-widest text-[#eab308]">OPÇÕES DE EXCLUSÃO</span>
              <button 
                onClick={() => setProductToDelete(null)}
                className="text-gray-400 hover:text-black text-[9px] font-black tracking-wider transition-all cursor-pointer"
              >
                [Fechar]
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="bg-gray-50 border border-black/5 p-3.5 space-y-1 text-left">
                <span className="text-[8px] text-gray-400 font-black tracking-widest block">PRODUTO SELECIONADO:</span>
                <span className="text-sm font-black italic text-black tracking-wider block">{productToDelete.name}</span>
                {productToDelete.slug && (
                  <span className="text-[8px] block text-gray-400 font-mono tracking-wider mt-0.5 font-bold">SKU: {productToDelete.slug}</span>
                )}
              </div>

              <div className="space-y-3">
                {/* Opção 1: Ocultar da aba */}
                <button
                  type="button"
                  onClick={async () => {
                    await handleDeleteProductFromView(productToDelete.id, 'hide');
                    setProductToDelete(null);
                  }}
                  className="w-full text-left bg-[#fcfcfc] hover:bg-yellow-50/40 hover:border-yellow-500/40 border border-black/15 p-4 transition-all flex flex-col gap-1 cursor-pointer group"
                >
                  <span className="text-[10px] font-black uppercase tracking-wider text-black group-hover:text-[#eab308] transition-colors flex items-center gap-1.5">
                    👉 1. OCULTAR DESTA PLANILHA
                  </span>
                  <span className="text-[9px] text-gray-400 lowercase font-medium tracking-normal normal-case leading-relaxed font-bold">
                    Apenas esconde o produto da visualização desta tabela financeira. O produto continuará ATIVO no catálogo de vendas do site e disponível para os clientes.
                  </span>
                </button>

                {/* Opção 2: Excluir do site todo */}
                <button
                  type="button"
                  onClick={async () => {
                    if (window.confirm(`⚠️ EXCLUSÃO TOTAL: Tem certeza absoluta que deseja apagar DEFINITIVAMENTE o produto "${productToDelete.name}" de todo o sistema? Esta ação é irreversível e removerá o item do catálogo público de vendas.`)) {
                      await handleDeleteProductFromView(productToDelete.id, 'delete');
                      setProductToDelete(null);
                    }
                  }}
                  className="w-full text-left bg-rose-50/30 hover:bg-rose-50 border border-red-200/60 hover:border-red-500 p-4 transition-all flex flex-col gap-1 cursor-pointer group"
                >
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-750 flex items-center gap-1.5 font-black">
                    🚨 2. APAGAR DO SITE COMPLETO
                  </span>
                  <span className="text-[9px] text-red-500/90 lowercase font-medium tracking-normal normal-case leading-relaxed font-bold">
                    Exclui o produto por completo do banco de dados (Firestore) e do estoque. Ação permanente e irreversível.
                  </span>
                </button>
              </div>
            </div>

            <div className="text-right pt-2 border-t border-black/5">
              <button 
                type="button"
                onClick={() => setProductToDelete(null)}
                className="bg-black hover:bg-gray-800 text-white text-[9px] font-black px-4 py-2.5 transition-all tracking-widest cursor-pointer"
              >
                CANCELAR MUDANÇA
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Order Financial Drawer */}
      <OrderFinancialDrawer
        order={selectedOrderForDrawer}
        isOpen={!!selectedOrderForDrawer}
        onClose={() => setSelectedOrderForDrawer(null)}
        onOrderUpdated={(updatedOrder) => {
          if (updatedOrder && typeof updatedOrder === 'object') {
            const ordId = updatedOrder.id || selectedOrderForDrawer?.id;
            if (ordId) {
              setOrders(prev => prev.map(o => o.id === ordId ? { ...o, ...updatedOrder } : o));
              setSelectedOrderForDrawer((prev: any) => prev ? { ...prev, ...updatedOrder } : updatedOrder);
            }
          }
        }}
      />

    </div>
  );
}
