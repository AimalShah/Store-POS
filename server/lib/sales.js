import { addPaidDiscount } from './discounts.js';
import { getDb } from '../db.js';

const METHOD_BY_TYPE = { 1: 'cash', 2: 'card', 3: 'mobile' };

export function parseJson(raw, fallback) {
  try {
    return JSON.parse(raw || '[]');
  } catch {
    return fallback;
  }
}

export function itemLineTotal(item) {
  const base = Number(item.price) * Number(item.quantity);
  if (!item.discountValue || item.discountValue <= 0) return base;
  if (item.discountType === 'percent') {
    return Math.max(0, base * (1 - Number(item.discountValue) / 100));
  }
  return Math.max(0, base - Number(item.discountValue));
}

// A refund belongs to the payout window, even if the original drawer is closed.
export function loadSales({ start, end, till, userId } = {}) {
  const db = getDb();
  const params = {
    start: start?.toISOString() ?? null,
    end: end ? new Date(end.getTime() + 1).toISOString() : null,
    till: till || null,
    user: userId || null,
  };
  const rows = db
    .prepare(
      `
    SELECT * FROM (
      SELECT t.*, 1 AS direction, t.date AS occurred, t.till AS register, t.user_id AS operator
      FROM transactions t LEFT JOIN reversals r ON t.id=r.sale_id
      WHERE t.status=1 OR r.refunded=1
      UNION ALL
      SELECT t.*, -1, r.created_at, r.till, r.staff_id
      FROM reversals r JOIN transactions t ON t.id=r.sale_id WHERE r.refunded=1
    ) WHERE (@start IS NULL OR occurred>=@start) AND (@end IS NULL OR occurred<@end)
      AND (@till IS NULL OR register=@till) AND (@user IS NULL OR operator=@user)
    ORDER BY occurred,id`,
    )
    .all(params);
  // Cancel matching pairs within one reporting period. Keep the full history in Sales.
  const net = new Map();
  for (const row of rows) {
    if (row.direction === 1) {
      net.set(row.id, row);
      continue;
    }
    if (net.delete(row.id)) continue;
    const payout = { ...row, date: row.occurred, till: row.register, user_id: row.operator };
    for (const name of ['subtotal', 'tax', 'discount', 'total', 'paid']) payout[name] = -row[name];
    payout.payment_breakdown_json = JSON.stringify(
      parseJson(row.payment_breakdown_json, []).map((p) => ({ ...p, amount: -p.amount })),
    );
    net.set(row.id, payout);
  }
  return [...net.values()];
}

export function computeBestSellers({ start, end, till, limit } = {}) {
  const db = getDb();
  const rows = loadSales({ start, end, till });
  const bestSellers = new Map();

  for (const row of rows) {
    const items = parseJson(row.items_json, []);
    for (const item of items) {
      const qty = row.direction * (Number(item.quantity) || 0);
      const productId = parseInt(item.id ?? item._id, 10);
      const key = productId || item.name || 'Unknown';
      const current = bestSellers.get(key) || {
        id: productId || null,
        name: item.name || 'Unknown',
        quantity: 0,
        revenue: 0,
      };
      current.quantity += qty;
      current.revenue += row.direction * itemLineTotal(item);
      bestSellers.set(key, current);
    }
  }

  const ranked = [...bestSellers.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue);
  return typeof limit === 'number' ? ranked.slice(0, limit) : ranked;
}

export function computeSalesSummary({ start, end, till } = {}) {
  const db = getDb();
  const rows = loadSales({ start, end, till });

  const productCats = new Map(
    db
      .prepare('SELECT id, category FROM products')
      .all()
      .map((p) => [p.id, p.category]),
  );

  let saleCount = 0;
  let itemsSold = 0;
  let subtotal = 0;
  let discount = 0;
  let tax = 0;
  let totalSales = 0;

  const daily = new Map();
  const byCategory = new Map();
  const byPayment = new Map();
  const bestSellers = new Map();

  for (const row of rows) {
    saleCount += row.direction;
    subtotal += row.subtotal || 0;
    discount += row.discount || 0;
    tax += row.tax || 0;
    totalSales += row.total || 0;

    let breakdown = parseJson(row.payment_breakdown_json, []);
    if (!breakdown.length) {
      breakdown = [{ method: METHOD_BY_TYPE[row.payment_type] || 'cash', amount: row.total || 0 }];
    }
    for (const pb of breakdown) {
      const method = pb.method || METHOD_BY_TYPE[row.payment_type] || 'cash';
      const current = byPayment.get(method) || { method, count: 0, amount: 0 };
      current.count += row.direction;
      current.amount += Number(pb.amount) || 0;
      byPayment.set(method, current);
    }

    const items = parseJson(row.items_json, []);
    if (row.status === 1) {
      const date = new Date(row.date);
      const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
      const totals = daily.get(day) ?? { day, grossCents: 0, discountCents: 0 };
      addPaidDiscount(totals, { ...row, items });
      daily.set(day, totals);
    }
    for (const item of items) {
      const lineTotal = row.direction * itemLineTotal(item);
      const qty = row.direction * (Number(item.quantity) || 0);
      itemsSold += qty;

      const productId = parseInt(item.id ?? item._id, 10);
      const category = (productId && productCats.get(productId)) || 'Uncategorized';
      const catCurrent = byCategory.get(category) || { category, count: 0, revenue: 0 };
      catCurrent.count += qty;
      catCurrent.revenue += lineTotal;
      byCategory.set(category, catCurrent);

      const sellerKey = productId || item.name || 'Unknown';
      const sellerCurrent = bestSellers.get(sellerKey) || {
        id: productId || null,
        name: item.name || 'Unknown',
        quantity: 0,
        revenue: 0,
      };
      sellerCurrent.quantity += qty;
      sellerCurrent.revenue += lineTotal;
      bestSellers.set(sellerKey, sellerCurrent);
    }
  }

  return {
    dailyDiscounts: [...daily.values()].reverse(),
    summary: { saleCount, itemsSold, subtotal, discount, tax, totalSales },
    byCategory: [...byCategory.values()].sort((a, b) => b.revenue - a.revenue),
    byPaymentMethod: [...byPayment.values()].sort((a, b) => b.amount - a.amount),
    bestSellers: [...bestSellers.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue),
  };
}
