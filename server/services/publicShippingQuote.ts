import { shippingParcel } from '../../shared/shippingParcel.js';

/** A public quote is informational; checkout recalculates freight and prices from catalog data. */
export function validatePublicShippingQuote(body: any) {
  if (!body || typeof body.to !== 'string' || !/^\d{8}$/.test(body.to) ||
      !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    throw new Error('INVALID_SHIPPING_QUOTE');
  }
  let totalQuantity = 0;
  const items = body.items.map((item: any) => {
    if (!item || typeof item.id !== 'string' || !/^[\w:-]{1,128}$/.test(item.id) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 30 ||
        !Number.isFinite(item.insurance_value) || item.insurance_value < 0 || item.insurance_value > 100_000 ||
        ![item.width, item.height, item.length].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 200) ||
        typeof item.weight !== 'number' || !Number.isFinite(item.weight) || item.weight < 0.01 || item.weight > 50) {
      throw new Error('INVALID_SHIPPING_QUOTE');
    }
    totalQuantity += item.quantity;
    return shippingParcel({ ...item, price: item.insurance_value });
  });
  if (totalQuantity > 60) throw new Error('INVALID_SHIPPING_QUOTE');
  return { to: body.to, items };
}
