const METHOD_BY_TYPE = { 1: 'cash', 2: 'card', 3: 'mobile' };

export function cashAmount(paymentBreakdown, paymentType, total) {
  const payments = Array.isArray(paymentBreakdown) && paymentBreakdown.length > 0
    ? paymentBreakdown
    : [{ method: METHOD_BY_TYPE[paymentType] || 'cash', amount: total }];

  return payments.reduce((cash, payment) => (
    String(payment.method || '').toLowerCase() === 'cash'
      ? cash + (Number(payment.amount) || 0)
      : cash
  ), 0);
}

function parsePayments(raw, paymentType, total) {
  let list = [];
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }
  if (list.length > 0) return list;
  return [{ method: METHOD_BY_TYPE[paymentType] || 'cash', amount: Number(total) || 0 }];
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function computeSessionBreakdown(db, session) {
  if (!session) return null;

  const eventRows = db
    .prepare('SELECT kind, COALESCE(SUM(amount), 0) AS total FROM drawer_events WHERE session_id = ? GROUP BY kind')
    .all(session.id);

  const byKind = {};
  for (const row of eventRows) {
    byKind[row.kind] = Number(row.total) || 0;
  }

  const openingFloat = round2(session.float_amount || 0);
  const baseline = round2((byKind.baseline || 0) / 100);
  const cashSales = round2((byKind.sale || 0) / 100);
  const cashRefunds = round2(Math.abs(byKind.refund || 0) / 100);
  const deposits = round2((byKind.deposit || 0) / 100);
  const expenses = round2(Math.abs(byKind.expense || 0) / 100);
  const withdrawals = round2(Math.abs(byKind.withdrawal || 0) / 100);

  // Non-cash sales (card & mobile) within this session's window for this till
  const txParams = {
    till: session.till,
    start: session.opened_at,
    end: session.closed_at || null,
  };
  const txRows = db
    .prepare(
      `SELECT t.payment_breakdown_json, t.payment_type, t.total, 1 AS direction
       FROM transactions t
       LEFT JOIN reversals r ON t.id = r.sale_id
       WHERE t.till = @till
         AND (t.status = 1 OR r.refunded = 1)
         AND t.date >= @start
         AND (@end IS NULL OR t.date <= @end)
       UNION ALL
       SELECT t.payment_breakdown_json, t.payment_type, t.total, -1 AS direction
       FROM reversals r
       JOIN transactions t ON t.id = r.sale_id
       WHERE r.refunded = 1
         AND r.till = @till
         AND r.created_at >= @start
         AND (@end IS NULL OR r.created_at <= @end)`,
    )
    .all(txParams);

  let cardSales = 0;
  let mobileSales = 0;
  for (const row of txRows) {
    const payments = parsePayments(row.payment_breakdown_json, row.payment_type, row.total);
    for (const p of payments) {
      const m = String(p?.method || '').toLowerCase();
      const amt = (Number(p?.amount) || 0) * row.direction;
      if (m === 'card') cardSales += amt;
      else if (m === 'mobile') mobileSales += amt;
    }
  }
  cardSales = round2(cardSales);
  mobileSales = round2(mobileSales);

  const pettyCash = round2(openingFloat + baseline);
  const expectedCash = round2(session.running_balance || 0);
  const netCashSales = round2(cashSales - cashRefunds);
  const totalSales = round2(netCashSales + cardSales + mobileSales);
  const expectedTotal = round2(expectedCash + cardSales + mobileSales);

  return {
    pettyCash,
    openingFloat,
    baseline,
    cashSales,
    cashRefunds,
    netCashSales,
    deposits,
    expenses,
    withdrawals,
    cardSales,
    mobileSales,
    expectedCash,
    totalSales,
    expectedTotal,
  };
}
