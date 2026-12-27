// The till stores subtotal after line discounts and before the order discount and tax.
export function invoiceDiscount(tx) {
  let itemsGross = 0;
  let lineDiscount = 0;
  for (const item of Array.isArray(tx.items) ? tx.items : []) {
    const price = Math.max(0, Number(item.price) * Number(item.quantity) || 0);
    const value = Math.max(0, Number(item.discountValue) || 0);
    itemsGross += price;
    lineDiscount += Math.min(price, item.discountType === 'percent' ? price * value / 100 : value);
  }
  const orderDiscount = Math.max(0, Number(tx.discount) || 0);
  const gross = tx.subtotal > 0
    ? Number(tx.subtotal) + lineDiscount
    : itemsGross || Math.max(0, (tx.total || 0) - (tx.tax || 0) + orderDiscount);
  const grossCents = Math.round(gross * 100);
  const discountCents = Math.min(grossCents, Math.round((lineDiscount + orderDiscount) * 100));
  return { grossCents, discountCents };
}

export function discountRate({ grossCents, discountCents }) {
  return grossCents ? Number((100 * discountCents / grossCents).toFixed(2)) : 0;
}

export function addPaidDiscount(totals, tx) {
  if (tx.status !== 1 || tx.refunded || tx.payout) return;
  const invoice = invoiceDiscount(tx);
  totals.grossCents += invoice.grossCents;
  totals.discountCents += invoice.discountCents;
}
