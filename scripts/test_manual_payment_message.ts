import assert from 'node:assert/strict';
import { formatManualPaymentRequest } from '../shared/manualPaymentMessage';

const link = 'https://fpacstore.com.br/pedido-pagar/MANUAL-123?token=abc';
const message = formatManualPaymentRequest({
  id: 'MANUAL-123', customerName: 'Maria Silva', total: 158.5, deliveryDate: '2026-12-05',
  items: [
    { name: 'Camiseta 30.1', quantity: 2, color: 'Preto', size: 'G' },
    { name: 'Regata', quantity: 1, color: 'Branco', size: 'M' }
  ]
}, link);
assert.match(message.whatsappText, /Olá, \*Maria\*/);
assert.match(message.whatsappText, /2× Camiseta 30\.1 \(Preto · G\)/);
assert.match(message.whatsappText, /1× Regata \(Branco · M\)/);
assert.match(message.whatsappText, /R\$\s*158,50/);
assert.match(message.whatsappText, /05\/12\/2026/);
assert.equal(message.whatsappText.split(link).length, 2, 'Payment link must appear exactly once');
assert.match(message.subject, /MANUAL-123/);
assert.ok(!message.emailBody.includes('*'), 'Email must not contain WhatsApp formatting');
assert.match(message.emailBody, /PAGUE SEU PEDIDO COM PIX PELO SITE/);
console.log('Manual payment message contains the saved order and one payment link for both channels.');
