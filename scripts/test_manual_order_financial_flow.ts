import assert from 'node:assert/strict';
import { requireIsolatedTestDb } from './requireIsolatedTestDb';
import {
  deriveManualOrderOperationalState,
  getManualOrderInitialPayment
} from '../src/utils/manualOrderState';

let checks = 0;
function test(name: string, run: () => void) {
  run();
  checks++;
  console.log(`PASS ${name}`);
}

test('manual operational stages never encode payment state', () => {
  assert.deepEqual(deriveManualOrderOperationalState('received'), {
    status: 'received', productionStatus: 'waiting', shippingStatus: 'pending'
  });
  assert.deepEqual(deriveManualOrderOperationalState('production'), {
    status: 'received', productionStatus: 'separacao_corte', shippingStatus: 'pending'
  });
  assert.deepEqual(deriveManualOrderOperationalState('shipped'), {
    status: 'received', productionStatus: 'completed', shippingStatus: 'shipped'
  });
  assert.deepEqual(deriveManualOrderOperationalState('delivered'), {
    status: 'received', productionStatus: 'completed', shippingStatus: 'delivered'
  });
});

test('cancelled manual orders cannot manufacture an initial receipt', () => {
  assert.equal(getManualOrderInitialPayment(100, 'cancelled', true, 100), 0);
  assert.equal(getManualOrderInitialPayment(100, 'received', true, 0), 100);
  assert.equal(getManualOrderInitialPayment(100, 'delivered', false, 40), 40);
  assert.equal(getManualOrderInitialPayment(100, 'delivered', false, 140), 100);
});

async function main() {
  const db = requireIsolatedTestDb();
  const { createManualOrderController, registerManualPaymentController, processOrderRefundController, reverseOrderRefundController, createFinancialExpenseController } = await import('../server/controllers/admin.controller');
  const orderId = 'MANUAL-FLOW-001';
  const order = {
    id: orderId,
    items: [{ id: 'shirt', quantity: 1, price: 100 }],
    total: 100,
    status: 'received',
    productionStatus: 'completed',
    shippingStatus: 'delivered',
    stockControl: 'no_move',
    paymentStatus: 'pending',
    amountPaid: 0,
    balanceDue: 100,
    payment: {
      status: 'pending',
      paidAmount: 0,
      pendingAmount: 100,
      installments: [
        { number: 1, amount: 50, paidAmount: 0, status: 'pending', dueDate: '2026-09-20' },
        { number: 2, amount: 50, paidAmount: 0, status: 'pending', dueDate: '2026-10-20' }
      ]
    },
    installments: [
      { number: 1, amount: 50, paidAmount: 0, status: 'pending', dueDate: '2026-09-20' },
      { number: 2, amount: 50, paidAmount: 0, status: 'pending', dueDate: '2026-10-20' }
    ]
  };

  function responseCapture() {
    const capture: any = { statusCode: 200, body: undefined };
    capture.status = (code: number) => { capture.statusCode = code; return capture; };
    capture.json = (body: any) => { capture.body = body; return capture; };
    return capture;
  }

  const createResponse = responseCapture();
  await createManualOrderController(
    { body: { order }, user: { uid: 'isolated-test', email: 'isolated@example.invalid' }, ip: '127.0.0.1' } as any,
    createResponse
  );
  assert.equal(createResponse.statusCode, 201);

  const pendingHistorical = responseCapture();
  await createManualOrderController({ body: { order: {
    ...order, id: 'MANUAL-PENDING-HISTORICAL', historicalSale: true,
    saleDate: '2026-12-20', garmentsAlreadyMoved: false, stampsAlreadyMoved: false,
    stockControl: 'no_move', stockFulfillment: 'pending_replenishment',
    stockPendingItems: [{ productId: 'shirt', color: 'Azul Marinho', size: 'G', quantity: 1 }],
    items: [{ id: 'shirt', productId: 'shirt', color: 'Azul Marinho', size: 'G', quantity: 1, price: 100 }]
  } }, user: { uid: 'isolated-test' } } as any, pendingHistorical);
  assert.equal(pendingHistorical.statusCode, 201, 'A historical sale awaiting replenishment must save without reserving nonexistent stock');
  const pendingSaved = (await db.collection('orders').doc('MANUAL-PENDING-HISTORICAL').get()).data();
  assert.equal(pendingSaved?.stockControl, 'no_move');
  assert.equal(pendingSaved?.stockFulfillment, 'pending_replenishment');

  async function pay(amount: number, idempotencyKey: string) {
    const response = responseCapture();
    await registerManualPaymentController({
      params: { orderId },
      body: { amount, method: 'PIX', idempotencyKey },
      user: { uid: 'isolated-test', email: 'isolated@example.invalid' },
      ip: '127.0.0.1'
    } as any, response);
    assert.equal(response.statusCode, 200);
    return response.body;
  }

  let result = await pay(40, 'manual-flow-partial');
  assert.equal(result.paymentStatus, 'partially_paid');
  let saved = (await db.collection('orders').doc(orderId).get()).data();
  assert.equal(saved.status, 'received');
  assert.equal(saved.productionStatus, 'completed');
  assert.equal(saved.shippingStatus, 'delivered');
  assert.equal(saved.payment.paidAmount, 40);
  assert.equal(saved.payment.pendingAmount, 60);
  assert.deepEqual(saved.payment.installments.map((entry: any) => entry.paidAmount), [40, 0]);

  result = await pay(60, 'manual-flow-final');
  assert.equal(result.paymentStatus, 'approved');
  saved = (await db.collection('orders').doc(orderId).get()).data();
  assert.equal(saved.status, 'received');
  assert.equal(saved.productionStatus, 'completed');
  assert.equal(saved.shippingStatus, 'delivered');
  assert.equal(saved.payment.paidAmount, 100);
  assert.equal(saved.payment.pendingAmount, 0);
  assert.deepEqual(saved.payment.installments.map((entry: any) => entry.status), ['paid', 'paid']);

  const replay = await pay(60, 'manual-flow-final');
  assert.equal(replay.idempotentReplay, true);
  checks++;
  console.log('PASS delivered manual order remains delivered through partial payment, settlement and replay');

  const refundResponse = responseCapture();
  await processOrderRefundController({
    params: { orderId }, body: { refundAmount: 100, idempotencyKey: 'manual-flow-refund' },
    user: { uid: 'isolated-test', email: 'isolated@example.invalid' }, ip: '127.0.0.1'
  } as any, refundResponse);
  assert.equal(refundResponse.statusCode, 200);
  assert.equal(refundResponse.body.paymentStatus, 'refunded');

  const reversalResponse = responseCapture();
  await reverseOrderRefundController({
    params: { orderId }, body: { reason: 'Estorno lançado por engano', idempotencyKey: 'manual-flow-refund-reversal' },
    user: { uid: 'isolated-test', email: 'isolated@example.invalid' }, ip: '127.0.0.1'
  } as any, reversalResponse);
  assert.equal(reversalResponse.statusCode, 200);
  assert.equal(reversalResponse.body.paymentStatus, 'approved');
  saved = (await db.collection('orders').doc(orderId).get()).data();
  assert.equal(saved.payment.paidAmount, 100);
  assert.equal(saved.payment.refundedAmount, 0);
  assert.equal(saved.payment.pendingAmount, 0);
  assert.equal(saved.payment.status, 'approved');
  assert.equal(saved.status, 'received');
  assert.equal(saved.shippingStatus, 'delivered');
  const reversalEvent = await db.collection('financial_events').doc(reversalResponse.body.eventId).get();
  assert.equal(reversalEvent.data()?.type, 'refund_reversal');
  checks++;
  console.log('PASS refund reversal restores payment while retaining an immutable corrective ledger event');

  // Reproduce the 250.90 total / 250.80 paid / 0.10 remaining case without production writes.
  const centsOrderId = 'MANUAL-CENTS-001';
  await db.collection('orders').doc(centsOrderId).set({
    ...order,
    id: centsOrderId,
    total: 250.90,
    amountPaid: 250.80,
    balanceDue: 250.90 - 250.80,
    payment: {
      status: 'partially_paid', paidAmount: 250.80, pendingAmount: 250.90 - 250.80,
      installments: [{ number: 1, amount: 250.90, paidAmount: 250.80, status: 'pending' }]
    }
  });
  const fullCentsOrderId = 'MANUAL-CENTS-FULL-001';
  await db.collection('orders').doc(fullCentsOrderId).set({ ...(await db.collection('orders').doc(centsOrderId).get()).data(), id: fullCentsOrderId });
  async function payCents(amount: number, key: string, targetOrderId = centsOrderId) {
    const response = responseCapture();
    await registerManualPaymentController({
      params: { orderId: targetOrderId }, body: { amount, method: 'PIX', idempotencyKey: key },
      user: { uid: 'isolated-test', email: 'isolated@example.invalid' }, ip: '127.0.0.1'
    } as any, response);
    return response;
  }
  for (const amount of [0, -1, Infinity, NaN, 0.001, 0.11]) {
    assert.equal((await payCents(amount, `invalid-cents-${amount}`)).statusCode, 400, `invalid or excess payment ${amount} must not change the order`);
  }
  const fullCentsPayment = await payCents(0.10, 'cents-full', fullCentsOrderId);
  assert.equal(fullCentsPayment.statusCode, 200);
  assert.equal(fullCentsPayment.body.paymentStatus, 'approved');
  assert.equal(fullCentsPayment.body.paidAmount, 250.90);
  assert.equal(fullCentsPayment.body.pendingAmount, 0);
  const centPartial = await payCents(0.01, 'cents-partial');
  assert.equal(centPartial.statusCode, 200);
  assert.equal(centPartial.body.pendingAmount, 0.09);
  assert.equal(centPartial.body.paidAmount, 250.81);
  assert.equal(centPartial.body.paymentStatus, 'partially_paid');
  const centFinal = await payCents(0.09, 'cents-final');
  assert.equal(centFinal.statusCode, 200);
  assert.equal(centFinal.body.pendingAmount, 0);
  assert.equal(centFinal.body.paidAmount, 250.90);
  assert.equal(centFinal.body.paymentStatus, 'approved');
  const centsSaved = (await db.collection('orders').doc(centsOrderId).get()).data();
  assert.equal(centsSaved.payment.installments[0].paidAmount, 250.90);
  assert.equal(centsSaved.payment.installments[0].status, 'paid');
  assert.equal((await payCents(0.09, 'cents-final')).body.idempotentReplay, true);
  const centEvent = (await db.collection('financial_events').doc(centFinal.body.eventId).get()).data();
  assert.equal(centEvent.amount, 0.09);
  assert.equal(centEvent.newPendingAmount, 0);
  checks++;
  console.log('PASS cent-sized payments settle orders and installments with no fractional balance or duplicate receipt');

  for (const category of ['Combustível', 'Refeição', 'Testes']) {
    const expenseResponse = responseCapture();
    await createFinancialExpenseController({
      body: { category, description: `Lançamento de ${category}`, amount: 12.50, type: 'out', date: '2026-09-25', idempotencyKey: `category-${category}` },
      user: { uid: 'isolated-test', email: 'isolated@example.invalid' }, ip: '127.0.0.1'
    } as any, expenseResponse);
    assert.equal(expenseResponse.statusCode, 200);
    const savedExpense = (await db.collection('financial_cashflow').doc(expenseResponse.body.entry.id).get()).data();
    assert.equal(savedExpense.category, category.toUpperCase(), 'the chosen category must survive saving, not become DESPESA_FIXA');
    assert.equal(savedExpense.description, `Lançamento de ${category}`);
    assert.equal(savedExpense.amount, 12.50);
    assert.equal(savedExpense.type, 'out');
  }
  checks++;
  console.log('PASS fuel, meal and testing categories persist with their chosen descriptions and amounts');

  const { calculateFinancialDRE } = await import('../src/utils/orderFinancial');
  const { calculateFinancialDRE: serverDRE } = await import('../server/utils/orderFinancial');
  const { processCustomerLoyaltyList } = await import('../src/constants/loyaltyConfig');
  for (const coverage of ['complete', 'estimated', 'unavailable']) {
    // Manual catalog orders now resolve costs on the server, from the private record.
    await db.collection('products').doc('unknown-gift').set({ name: 'Brinde de teste' });
    await db.collection('product_costs').doc('unknown-gift').set({ costPrice: coverage === 'unavailable' ? null : 25, costCalculation: { coverage: coverage === 'estimated' ? 'partial' : 'complete' } });
    const giftId = `MANUAL-GIFT-${coverage}`;
    const gift = { ...order, id: giftId, isGift: true, orderKind: 'gift', shippingStatus: 'pending',
      items: [{ id: 'unknown-gift', quantity: 2, price: 100, unitCostSnapshot: coverage === 'unavailable' ? 0 : 25, costCoverage: coverage }] };
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = responseCapture();
      await createManualOrderController({ body: { order: gift }, user: { uid: 'isolated-test', email: 'isolated@example.invalid' } } as any, response);
      assert.equal(response.statusCode, 201);
    }
    const savedGift = (await db.collection('orders').doc(giftId).get()).data();
    assert.equal(savedGift.total, 0);
    assert.equal(savedGift.amountPaid, 0);
    assert.equal(savedGift.paymentStatus, 'not_applicable');
    assert.equal(savedGift.payment.installments.length, 0);
    assert.equal(savedGift.items[0].price, 0);
    const events = await db.collection('financial_events').where('orderId', '==', giftId).get();
    assert.equal(events.docs.length, 1, 'retry must not create a second cost event');
    const dre = calculateFinancialDRE([savedGift]);
    assert.equal(dre.giftCosts, coverage === 'unavailable' ? 0 : 50);
    assert.equal(dre.giftOrdersCount, 1);
    assert.equal(dre.totalValidOrders, 0, 'gifts are not sales');
    assert.equal(dre.netReceived, 0);
    assert.equal(dre.pendingReceivables, 0);
    assert.equal(dre.netCashFlow, 0, 'recognized gift cost is not another cash expense');
    assert.equal(dre.costCoveragePercent, coverage === 'complete' ? 100 : 0);
    const backend = serverDRE([savedGift]);
    for (const key of ['giftCosts', 'giftUnknownUnits', 'giftOrdersCount', 'netCashFlow', 'netReceived', 'pendingReceivables', 'totalValidOrders', 'costCoveragePercent']) {
      assert.equal(backend[key], dre[key], `server and browser must agree on ${key}`);
    }
    assert.equal(processCustomerLoyaltyList([savedGift]).length, 0);
  }
  checks++;
  console.log('PASS gifts preserve cost coverage without revenue, receivables, loyalty or duplicate cash/event entries');

  // A sale and a complimentary piece share one order, but only the sale is payable.
  await db.collection('products').doc('mixed-sale-shirt').set({ name: 'Camisa vendida' });
  await db.collection('product_costs').doc('mixed-sale-shirt').set({ costPrice: 20, costCalculation: { coverage: 'complete' } });
  await db.collection('products').doc('mixed-gift-sticker').set({ name: 'Adesivo brinde' });
  await db.collection('product_costs').doc('mixed-gift-sticker').set({ costPrice: 5, costCalculation: { coverage: 'complete' } });
  const mixedId = 'MANUAL-MIXED-SALE-GIFT';
  const mixedOrder = { ...order, id: mixedId, isGift: false, orderKind: 'sale', shippingStatus: 'pending', subtotal: 100,
    items: [
      { id: 'mixed-sale-shirt', quantity: 1, price: 100, isGift: false, itemKind: 'sale' },
      { id: 'mixed-gift-sticker', quantity: 1, price: 0, isGift: true, itemKind: 'gift' }
    ] };
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = responseCapture();
    await createManualOrderController({ body: { order: mixedOrder }, user: { uid: 'isolated-test', email: 'isolated@example.invalid' } } as any, response);
    assert.equal(response.statusCode, 201, JSON.stringify(response.body));
  }
  const mixedSaved = (await db.collection('orders').doc(mixedId).get()).data();
  assert.equal(mixedSaved.isGift, false);
  assert.equal(mixedSaved.orderKind, 'sale');
  assert.deepEqual(mixedSaved.items.map((item: any) => [item.isGift, item.price]), [[false, 100], [true, 0]]);
  assert.equal(mixedSaved.total, 100);
  assert.equal(mixedSaved.payment.pendingAmount, 100);
  assert.equal(mixedSaved.giftCost.knownCost, 5);
  assert.equal((await db.collection('financial_events').where('orderId', '==', mixedId).get()).docs.length, 1);
  const mixedDre = calculateFinancialDRE([mixedSaved]);
  assert.equal(mixedDre.cogs, 25, 'the gift cost must be counted exactly once');
  assert.equal(mixedDre.giftCosts, 5);
  assert.equal(mixedDre.giftOrdersCount, 1);
  assert.equal(mixedDre.totalValidOrders, 1);
  assert.equal(serverDRE([mixedSaved]).cogs, 25);
  const { giftReportRows } = await import('../shared/giftReporting');
  const mixedGiftRows = giftReportRows([mixedSaved]);
  assert.equal(mixedGiftRows.length, 1);
  assert.equal(mixedGiftRows[0].units, 1);
  assert.equal(mixedGiftRows[0].merchandiseCost, 5);
  assert.equal(mixedGiftRows[0].shippingCost, 0);
  const paidMixed = { ...mixedSaved, customerPhone: '47997465602', paymentStatus: 'approved', amountPaid: 100, payment: { status: 'approved', paidAmount: 100, pendingAmount: 0 } };
  const loyalty = processCustomerLoyaltyList([paidMixed]);
  assert.equal(loyalty[0]?.orderCount, 1);
  assert.equal(loyalty[0]?.itemsBoughtCount, 1, 'the complimentary item is excluded from purchases');
  const mismatched = responseCapture();
  await createManualOrderController({ body: { order: { ...mixedOrder, id: 'MANUAL-MIXED-INVALID', subtotal: 105 } }, user: { uid: 'isolated-test' } } as any, mismatched);
  assert.equal(mismatched.statusCode, 400, 'a gift cannot be charged as part of the sale subtotal');
  checks++;
  console.log('PASS mixed sale and gift keep separate price, cost, report and one idempotent gift event');

  console.log(`${checks} manual-order financial flow checks passed; isolated database, no production writes.`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
