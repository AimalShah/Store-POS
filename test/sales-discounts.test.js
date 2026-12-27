import { discountRate, invoiceDiscount, paidDiscounts } from '../src/lib/saleActivity';

const sale = {
  status: 1, subtotal: 175, discount: 15, tax: 16, total: 176,
  items: [
    { price: 50, quantity: 2, discountType: 'percent', discountValue: 20 },
    { price: 100, quantity: 1, discountType: 'flat', discountValue: 5 },
  ],
};

test('discount combines item and order reductions before tax', () => {
  const discount = invoiceDiscount(sale);
  expect(discount).toEqual({ grossCents: 20000, discountCents: 4000 });
  expect(discountRate(discount)).toBe(20);
});

test('paid summary weights by original price and excludes holds, reversals and payouts', () => {
  const discounts = paidDiscounts([
    sale, { status: 1, subtotal: 600, total: 600, discount: 0 },
    { ...sale, status: 0 }, { ...sale, status: 2 },
    { ...sale, refunded: 1 }, { ...sale, payout: true },
  ]);
  expect(discounts).toEqual({ grossCents: 80000, discountCents: 4000 });
  expect(discountRate(discounts)).toBe(5);
  expect(discountRate(paidDiscounts([]))).toBe(0);
});

test('discount is capped at the original price and supports older sales without a subtotal', () => {
  expect(invoiceDiscount({ ...sale, discount: 500 }).discountCents).toBe(20000);
  expect(invoiceDiscount({ total: 99, tax: 9, discount: 10, subtotal: 0 }))
    .toEqual({ grossCents: 10000, discountCents: 1000 });
});

import { dailyTotals } from '../src/lib/saleActivity';
test('daily rates are weighted per shop day and omit refund movements', () => {
  const first = { ...sale, date: '2026-01-01T14:00:00' };
  const second = { ...sale, date: '2026-01-02T14:00:00' };
  const days = new Map(dailyTotals([
    first, { ...first, subtotal: 600, total: 600, discount: 0, items: [] },
    second, { ...second, refunded: 1, status: 2, payout: true, total: -176 },
  ]));
  expect(days.get('2026-01-01').discountCents).toBe(4000);
  expect(discountRate(days.get('2026-01-01'))).toBe(5);
  expect(discountRate(days.get('2026-01-02'))).toBe(20);
});
