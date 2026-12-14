import { collection, onSnapshot, query, orderBy, getDocs } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { authenticatedFetch, getPublicApiUrl, parseApiJson } from '../../lib/api';

export interface PaymentLog {
  id: string;
  amount: number;
  date: any;
  method: string;
  operator?: string;
}

export async function fetchOrdersList(): Promise<any[]> {
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export interface OrderMaintenancePreview {
  totalOrders: number;
  testOrders: number;
  realOrders: number;
  realOrdersToFinalize: number;
  alreadyFinalized: number;
  linkedTestFinancialEvents: number;
  reviewCandidates: Array<{ id: string; customerName: string; reason: string }>;
  previewHash: string;
}

export async function fetchOrderMaintenancePreview(): Promise<OrderMaintenancePreview> {
  const response = await authenticatedFetch(getPublicApiUrl('/api/admin/orders-maintenance/preview'));
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || payload.error || 'Erro ao conferir os pedidos.');
  }
  return payload.preview;
}

export async function executeOrderMaintenance(previewHash: string): Promise<OrderMaintenancePreview> {
  const response = await authenticatedFetch(getPublicApiUrl('/api/admin/orders-maintenance/execute'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      previewHash,
      confirmation: 'FINALIZAR_PEDIDOS_E_EXCLUIR_TESTES'
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || payload.error || 'Erro ao executar o encerramento.');
  }
  return payload.result;
}

export function subscribeToOrders(callback: (orders: any[]) => void) {
  const q = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
  return onSnapshot(q, (snapshot) => {
    const ordersData = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    callback(ordersData);
  });
}

function assertPositiveFiniteAmount(value: number, errorCode: string): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(errorCode);
  }
  return amount;
}

export async function updateProductionStatus(
  orderId: string,
  newStatus: string,
  operator: string = 'Admin',
  note?: string,
  authorizationCode?: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/production-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      newStatus,
      currentStage: newStatus,
      note,
      ...(authorizationCode ? { authorizationCode, confirmOverride: true } : {}),
      operator
    })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao atualizar estágio de produção.');
  }
  return payload;
}

export async function updateProductionPriority(
  orderId: string,
  priority: 'normal' | 'alta' | 'urgente',
  note?: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/production-priority`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ priority, note })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao atualizar prioridade de produção.');
  }
  return payload;
}

export async function updateProductionAssignment(
  orderId: string,
  assignedTo: string,
  note?: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/production-assignment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assignedTo, note })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao atribuir responsável da produção.');
  }
  return payload;
}

export async function updateProductionDueDate(
  orderId: string,
  productionDueDate: string,
  note?: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/production-due-date`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productionDueDate, note })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao definir prazo de produção.');
  }
  return payload;
}

export async function addProductionNote(
  orderId: string,
  note: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/production-notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao adicionar observação de produção.');
  }
  return payload;
}

export async function updateOrderStatusInDb(orderId: string, newStatus: string, extraFields: Record<string, any> = {}) {
  if (!orderId?.trim()) throw new Error('ORDER_ID_REQUIRED');
  if (!newStatus?.trim()) throw new Error('ORDER_STATUS_REQUIRED');

  const isPaymentState = ['pending', 'approved', 'rejected', 'cancelled', 'refunded', 'pago', 'recusado', 'cancelado'].includes(newStatus);
  if (isPaymentState) {
    const mappedPaymentStatus = newStatus === 'pago' ? 'approved' : (newStatus === 'recusado' ? 'rejected' : newStatus);
    const response = await authenticatedFetch(`/api/admin/orders/${orderId}/payment-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newStatus: mappedPaymentStatus,
        reason: extraFields.reason || `Atualização de status via painel`
      })
    });
    const payload = await parseApiJson<any>(response);
    if (!response.ok) {
      const err = payload || {};
      throw new Error(err.message || err.error || 'Erro ao atualizar status de pagamento.');
    }
    return payload;
  } else {
    return updateProductionStatus(orderId, newStatus, 'Admin', extraFields.note);
  }
}

export async function registerManualPayment(
  orderId: string,
  amount: number,
  method: string,
  reason: string,
  idempotencyKey: string,
  paymentDate?: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  if (!idempotencyKey?.trim()) {
    throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  }

  if (!method?.trim()) {
    throw new Error('PAYMENT_METHOD_REQUIRED');
  }

  if (!reason?.trim()) {
    throw new Error('PAYMENT_REASON_REQUIRED');
  }

  const effectiveAmount = assertPositiveFiniteAmount(amount, 'INVALID_PAYMENT_AMOUNT');
  const effectiveKey = idempotencyKey.trim();

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/manual-payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: effectiveAmount,
      method: method.trim(),
      reason: reason.trim(),
      idempotencyKey: effectiveKey,
      paymentDate
    })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao registrar pagamento.');
  }

  return payload;
}

export async function processRefund(
  orderId: string,
  refundAmount: number,
  reason: string,
  idempotencyKey: string
) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  if (!idempotencyKey?.trim()) {
    throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  }

  if (!reason?.trim()) {
    throw new Error('REFUND_REASON_REQUIRED');
  }

  const effectiveAmount = assertPositiveFiniteAmount(refundAmount, 'INVALID_REFUND_AMOUNT');
  const effectiveKey = idempotencyKey.trim();

  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/refund`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      refundAmount: effectiveAmount,
      amount: effectiveAmount,
      reason: reason.trim(),
      idempotencyKey: effectiveKey
    })
  });

  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao processar reembolso.');
  }
  return payload;
}

export async function correctRecordedPayment(orderId: string, input: {
  correctedPaidAmount: number; reason: string; expectedRevision: string; confirmed: boolean; idempotencyKey: string;
}) {
  const response = await authenticatedFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/payment-correction`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  const payload = await parseApiJson<any>(response);
  if (!response.ok) throw new Error(payload.message || 'Não foi possível corrigir o recebimento.');
  return payload;
}

export async function reverseOrderRefund(orderId: string, reason: string, idempotencyKey: string) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');
  if (!reason?.trim()) throw new Error('REFUND_REVERSAL_REASON_REQUIRED');
  if (!idempotencyKey?.trim()) throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/reverse-refund`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason.trim(), idempotencyKey: idempotencyKey.trim() })
  });
  const payload = await parseApiJson<any>(response);
  if (!response.ok) throw new Error(payload?.message || payload?.error || 'Erro ao reverter estorno.');
  return payload;
}

export async function repairRefundReversalBalance(orderId: string, idempotencyKey: string) {
  if (!orderId || !idempotencyKey?.trim()) throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/repair-refund-reversal`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idempotencyKey: idempotencyKey.trim() })
  });
  const payload = await parseApiJson<any>(response);
  if (!response.ok) throw new Error(payload?.message || payload?.error || 'Erro ao reconciliar saldo.');
  return payload;
}

export async function correctRefundReversalOrderTotal(orderId: string, correctedTotal: number, idempotencyKey: string) {
  if (!orderId || !idempotencyKey?.trim()) throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/correct-refund-reversal-total`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ correctedTotal, idempotencyKey: idempotencyKey.trim() })
  });
  const payload = await parseApiJson<any>(response);
  if (!response.ok) throw new Error(payload?.message || payload?.error || 'Erro ao corrigir total do pedido.');
  return payload;
}

export async function getOrderFinancialEvents(orderId: string) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');
  const response = await authenticatedFetch(`/api/admin/orders/${orderId}/financial-events`);
  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao buscar histórico financeiro.');
  }
  return payload;
}

export async function getFinancialLedger(limit: number = 100) {
  const response = await authenticatedFetch(`/api/admin/financial/ledger?limit=${limit}`);
  const payload = await parseApiJson<any>(response);
  if (!response.ok) {
    const err = payload || {};
    throw new Error(err.message || err.error || 'Erro ao buscar ledger financeiro.');
  }
  return payload;
}

export async function registerPartialPayment(
  orderId: string,
  amount: number,
  method: string,
  currentAmountPaid: number,
  currentTotal: number,
  operator: string = 'Admin',
  idempotencyKey: string,
  paymentDate?: string
) {
  return registerManualPayment(
    orderId,
    amount,
    method,
    `Pagamento de R$ ${Number(amount).toFixed(2)} via ${method} por ${operator}`,
    idempotencyKey,
    paymentDate
  );
}

export async function registerPaymentInstallment(
  orderId: string,
  amount: number,
  method: string,
  currentAmountPaid: number,
  currentTotal: number,
  operator: string = 'Admin',
  idempotencyKey: string
) {
  return registerManualPayment(
    orderId,
    amount,
    method,
    `Parcela de R$ ${Number(amount).toFixed(2)} via ${method} por ${operator}`,
    idempotencyKey
  );
}

export async function registerInstallmentPayment(
  orderId: string,
  amount: number,
  method: string,
  operator: string = 'Admin',
  idempotencyKey: string
) {
  return registerManualPayment(
    orderId,
    amount,
    method,
    `Pagamento de R$ ${Number(amount).toFixed(2)} via ${method} por ${operator}`,
    idempotencyKey
  );
}

export async function cancelOrder(orderId: string, reason?: string) {
  if (!orderId) throw new Error('ID do pedido não fornecido.');

  const response = await authenticatedFetch(`/api/orders/${orderId}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message || err.error || 'Erro ao cancelar o pedido.');
  }

  return response.json();
}
