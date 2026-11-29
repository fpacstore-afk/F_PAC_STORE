type PaymentItem = { name?: string; displayName?: string; quantity?: number; color?: string; size?: string };
type PaymentOrder = {
  id?: string; customerName?: string; total?: number; deliveryDate?: string;
  items?: PaymentItem[];
};

const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatManualPaymentRequest(order: PaymentOrder, url: string) {
  const orderId = String(order.id || '').trim();
  const customer = String(order.customerName || 'cliente').trim().split(/\s+/)[0];
  const items = (order.items || []).map(item => {
    const details = [item.color, item.size].filter(Boolean).join(' · ');
    return `• ${Number(item.quantity) || 1}× ${item.name || item.displayName || 'Produto F PAC'}${details ? ` (${details})` : ''}`;
  }).join('\n');
  const delivery = /^\d{4}-\d{2}-\d{2}$/.test(String(order.deliveryDate || ''))
    ? `\n📅 Entrega combinada: ${String(order.deliveryDate).split('-').reverse().join('/')}\n` : '';
  const whatsappText = `F PAC STORE • NÃO É SÓ ROUPA. É IDENTIDADE!
━━━━━━━━━━━━━━━━━

Olá, *${customer}*! 👋

🧾 *SEU PEDIDO #${orderId}*
${items}

💰 *Total: ${money(Number(order.total))}*${delivery}
💳 *PAGUE SEU PEDIDO COM PIX PELO SITE:*
${url}

O link abre o pedido já registrado. Após o pagamento, você poderá acompanhar a confirmação por aqui.

Se precisar de ajuda, responda esta mensagem.
F PAC STORE · @f_pac_store`;
  return {
    subject: `Pedido #${orderId} · Link de pagamento | F PAC STORE`,
    whatsappText,
    emailBody: whatsappText.replace(/\*/g, '')
  };
}
