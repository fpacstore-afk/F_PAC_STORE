import { safeTrackingUrl } from './trackingInput.js';

export function renderStageTemplate(templateStr: string, orderData: any): string {
  if (!templateStr) return '';
  
  const name = orderData?.customerName || orderData?.name || 'Cliente';
  const firstName = String(name).split(' ')[0].toUpperCase();
  const orderId = orderData?.id || orderData?.orderId || '0000';
  const totalVal = Number(orderData?.total || orderData?.amount || 0);
  const formattedTotal = totalVal > 0 ? `R$ ${totalVal.toFixed(2).replace('.', ',')}` : 'R$ 0,00';
  
  const items = orderData?.items || [];
  const firstItemName = items[0]?.name || items[0]?.title || 'Camiseta F PAC';
  const itemLines = items.map((i: any) => {
    const details = [i.color && `Cor: ${i.color}`, i.size && `Tam.: ${i.size}`, i.stampName && `Estampa: ${i.stampName}`].filter(Boolean);
    return `• ${i.quantity || 1}x ${i.name || i.title || 'Camiseta'}${details.length ? ` (${details.join(' · ')})` : ''}`;
  });
  const itemsSummary = itemLines.join('\n') || `• ${firstItemName}`;
  const firstShortItem = items[0]
    ? `${Number(items[0].quantity) || 1}x ${String(items[0].name || items[0].title || 'Produto').slice(0, 50)}`
    : '';
  const shortItems = firstShortItem
    ? `Item: ${firstShortItem}${items.length > 1 ? ` (+${items.length - 1} no pedido)` : ''}`
    : '';
  const totalQty = items.reduce((acc: number, item: any) => acc + (Number(item.quantity) || 1), 0) || 1;

  const dateStr = orderData?.createdAt
    ? new Date(orderData.createdAt?.seconds ? orderData.createdAt.seconds * 1000 : (typeof orderData.createdAt === 'string' ? orderData.createdAt : Date.now())).toLocaleDateString('pt-BR')
    : new Date().toLocaleDateString('pt-BR');

  const deliveryEstimate = orderData?.deliveryDate || orderData?.previsao || 'Prazo a confirmar com nossa equipe';
  const paymentMethod = orderData?.paymentMethod || orderData?.formaPagamento || 'PIX / Cartão';

  const trackingCode = orderData?.trackingCode || orderData?.shipping?.trackingCode || orderData?.codigoRastreio || 'Em processamento';
  const carrier = orderData?.shippingCompany || orderData?.carrier || orderData?.shipping?.carrier || orderData?.transportadora || (orderData?.cep && String(orderData.cep).startsWith('892') ? 'Entrega Local Joinville' : 'Correios / Transportadora');
  const trackingLink = safeTrackingUrl(orderData?.trackingUrl || orderData?.shipping?.trackingUrl, safeTrackingUrl(orderData?.publicTrackingUrl));
  const publicTrackingUrl = safeTrackingUrl(orderData?.publicTrackingUrl);

  return templateStr
    .replace(/\{\{nome_cliente\}\}/g, firstName)
    .replace(/\{\{numero_pedido\}\}/g, String(orderId))
    .replace(/\{\{valor_pedido\}\}/g, formattedTotal)
    .replace(/\{\{produto\}\}/g, itemsSummary)
    .replace(/\{\{resumo_itens\}\}/g, shortItems)
    .replace(/\{\{quantidade\}\}/g, String(totalQty))
    .replace(/\{\{data\}\}/g, dateStr)
    .replace(/\{\{previsao\}\}/g, deliveryEstimate)
    .replace(/\{\{forma_pagamento\}\}/g, paymentMethod)
    .replace(/\{\{codigo_rastreio\}\}/g, trackingCode)
    .replace(/\{\{transportadora\}\}/g, carrier)
    .replace(/\{\{link_rastreio\}\}/g, trackingLink)
    .replace(/\{\{link_acompanhamento\}\}/g, publicTrackingUrl)
    .replace(/https?:\/\/(?:www\.)?fpacstore\.com\.br\/#\/order\/[^\s]+/g, publicTrackingUrl)
    .replace(/https?:\/\/(?:www\.)?fpacstore\.com\.br\/tracking/g, publicTrackingUrl);
}

