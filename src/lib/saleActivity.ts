import { addPaidDiscount, type DiscountTotals } from '../../server/lib/discounts.js';
export { discountRate, invoiceDiscount } from '../../server/lib/discounts.js';
import type { Transaction } from '../api/client';

export function orderNumber(tx: Transaction) {
  return tx.ref_number?.match(/(\d+)\s*$/)?.[1].padStart(3, '0') ?? String(tx.id);
}

export function tenders(tx: Transaction) {
  return tx.payment_breakdown?.length
    ? tx.payment_breakdown
    : [{ method: ['', 'cash', 'card', 'mobile'][tx.payment_type] || 'cash', amount: tx.total }];
}

export function cashPart(tx: Transaction) {
  return tenders(tx).reduce((sum, p) => sum + (p.method === 'cash' ? Number(p.amount) : 0), 0);
}

export function shopDay(iso: string) {
  const d = new Date(iso);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

// The original receipt is immutable. A later payout belongs to the day and till that paid it.
export function saleActivity(rows: Transaction[]) {
  return rows
    .flatMap((tx) => {
      if (!tx.refunded || !tx.reversed_at) return [tx];
      const payout = {
        ...tx,
        id: -tx.id,
        date: tx.reversed_at,
        payout: true,
        till: tx.reversal_till ?? tx.till,
        user_id: tx.reversed_by ?? tx.user_id,
        user: tx.refund_staff || tx.user,
        total: -tx.total,
        paid: -tx.total,
        subtotal: -tx.subtotal,
        discount: -tx.discount,
        tax: -tx.tax,
        change: 0,
        payment_breakdown: tenders(tx).map((p) => ({ ...p, amount: -p.amount })),
      };
      return [tx, payout];
    })
    .sort(
      (a, b) =>
        shopDay(b.date).localeCompare(shopDay(a.date)) ||
        Number(orderNumber(a)) - Number(orderNumber(b)) ||
        Math.abs(a.id) - Math.abs(b.id) ||
        b.id - a.id,
    );
}

export function paidDiscounts(rows: Transaction[]) {
  const totals = { grossCents: 0, discountCents: 0 };
  for (const tx of rows) addPaidDiscount(totals, tx);
  return totals;
}

export function dailyTotals(rows: Transaction[]) {
  const days = new Map<
    string,
    DiscountTotals & { count: number; net: number; cash: number; card: number; mobile: number; refunds: number }
  >();
  for (const tx of rows) {
    const date = shopDay(tx.date);
    const day = days.get(date) ?? { count: 0, net: 0, cash: 0, card: 0, mobile: 0, refunds: 0, grossCents: 0, discountCents: 0 };
    days.set(date, day);
    addPaidDiscount(day, tx);
    if (tx.status !== 1 && !tx.refunded) continue;
    day.count += tx.payout ? -1 : 1;
    day.net += Math.round(tx.total * 100) / 100;
    if (tx.payout) day.refunds -= tx.total;
    for (const line of tenders(tx)) {
      const method = line.method.toLowerCase();
      if (method === 'cash' || method === 'card' || method === 'mobile') day[method] += Number(line.amount);
    }
  }
  return [...days];
}
