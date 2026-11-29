import assert from 'node:assert/strict';
import { canCreateManualPaymentLink } from '../server/services/manualPaymentLink.service';

const pending = { id: 'MANUAL-123', isManual: true, total: 79, amountPaid: 0, paymentStatus: 'pending', status: 'received' };
assert.equal(canCreateManualPaymentLink(pending), true);
assert.equal(canCreateManualPaymentLink({ ...pending, isManual: false }), false, 'Only saved manual orders can be paid by this link');
assert.equal(canCreateManualPaymentLink({ ...pending, total: 0 }), false, 'Gifts cannot generate a payment');
assert.equal(canCreateManualPaymentLink({ ...pending, amountPaid: 10 }), false, 'Partial prior payments require manual reconciliation');
assert.equal(canCreateManualPaymentLink({ ...pending, paymentStatus: 'approved', amountPaid: 79 }), false, 'Paid orders cannot be charged again');
assert.equal(canCreateManualPaymentLink({ ...pending, status: 'cancelled' }), false, 'Cancelled orders cannot be charged');
console.log('Manual order payment link eligibility passed.');
