import { getDb } from '../firebase.js';
import { mpService } from './mp.service.js';
import { processPaymentUpdate } from './payment.service.js';
import { verifyTrackingToken } from './tracking.service.js';
import { getOrderPaidAmount, getOrderPaymentStatus, getOrderTotal, normalizePaymentStatus } from '../utils/orderFinancial.js';

function paymentOrder(order: any, token: string) {
  const hashes = [order?.trackingAccessTokenHash, ...(Array.isArray(order?.trackingAccessTokenHashes) ? order.trackingAccessTokenHashes : [])].filter(Boolean);
  if (!order?.isManual || !hashes.some((hash: string) => verifyTrackingToken(token, hash))) throw new Error('Link inválido ou indisponível.');
  return order;
}

function state(order: any) {
  const total = getOrderTotal(order);
  const paid = getOrderPaidAmount(order);
  const blockedStatuses = ['approved', 'partially_paid', 'partially_refunded', 'refunded', 'cancelled', 'rejected', 'not_applicable'];
  const blockedPayment = [getOrderPaymentStatus(order), normalizePaymentStatus(order?.payment?.status || order?.paymentStatus)]
    .some(status => blockedStatuses.includes(status));
  const cancelledOrder = ['cancelled', 'canceled', 'cancelado'].includes(String(order?.status || '').toLowerCase());
  return { total, paid, payable: !blockedPayment && !cancelledOrder && Number.isFinite(total) && total > 0 && paid === 0 };
}

export function canCreateManualPaymentLink(order: any) { return order?.isManual === true && state(order).payable; }

export async function manualPaymentSummary(orderId: string, token: string) {
  if (!/^MANUAL-[a-zA-Z0-9_-]{1,150}$/.test(orderId) || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Link inválido.');
  const snap = await getDb().collection('orders').doc(orderId).get();
  const order = paymentOrder(snap.data(), token);
  const payment = state(order);
  return {
    orderId, customerName: String(order.customerName || 'Cliente'),
    items: (Array.isArray(order.items) ? order.items : []).map((item: any) => ({ name: String(item.name || item.displayName || 'Produto'), quantity: Number(item.quantity) || 1, color: String(item.color || ''), size: String(item.size || '') })),
    total: payment.total, paid: payment.paid, payable: payment.payable,
    email: String(order.customerEmail || ''), pix: order.manualPixPayment?.status === 'pending' ? order.manualPixPayment : null
  };
}

export async function startManualPixPayment(orderId: string, token: string, payerEmail: string, payerCpf = '') {
  const summary = await manualPaymentSummary(orderId, token);
  if (!summary.payable) throw new Error('Este pedido já foi pago, cancelado ou não possui valor a pagar.');
  const email = String(payerEmail || summary.email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Informe um e-mail válido para receber o comprovante.');
  const cpf = String(payerCpf).replace(/\D/g, '');
  if (cpf && cpf.length !== 11) throw new Error('Confira o CPF informado.');
  const orderRef = getDb().collection('orders').doc(orderId);
  const existing = await mpService.findPaymentByOrder(orderId);
  if (existing && existing.payment_method_id !== 'pix') throw new Error('Existe outro pagamento para este pedido. Consulte a loja.');
  const payment: any = existing || await mpService.createPayment({
    transaction_amount: summary.total,
    description: `Pedido ${orderId} - F PAC STORE`,
    payment_method_id: 'pix',
    external_reference: orderId,
    notification_url: process.env.MERCADO_PAGO_WEBHOOK_URL || 'https://fpac-store62.web.app/api/webhook/mercadopago',
    payer: {
      email,
      first_name: summary.customerName.split(' ')[0].slice(0, 40),
      last_name: summary.customerName.split(' ').slice(1).join(' ').slice(0, 40) || 'F PAC',
      ...(cpf ? { identification: { type: 'CPF', number: cpf } } : {})
    }
  }, `manual_pix_${orderId}`);
  if (!payment?.id) throw new Error('Pagamento não confirmado pelo provedor. Tente consultar novamente.');
  await processPaymentUpdate(orderId, payment);
  const transaction = payment.point_of_interaction?.transaction_data || {};
  const pix = {
    id: String(payment.id), status: String(payment.status || 'pending'),
    qrCode: String(transaction.qr_code || ''), qrCodeBase64: String(transaction.qr_code_base64 || ''),
    ticketUrl: String(transaction.ticket_url || '')
  };
  if (pix.status === 'pending' && !pix.qrCode) throw new Error('O Pix ainda não está disponível. Tente novamente em instantes.');
  await orderRef.update({ manualPixPayment: pix });
  return { ...pix, orderId, total: summary.total };
}
