import { createHash } from 'node:crypto';
import { loadSales } from '../lib/sales.js';
import { Router } from 'express';
import { getDb, mapTransaction, auditLog } from '../db.js';
import { asyncHandler, requireStaff } from '../auth.js';
import { activeDrawer, cents, check, movement } from '../lib/ledger.js';
import { cashAmount } from '../lib/drawer-balance.js';

const router = Router();

// Delivery completion is strict (CONTEXT.md Fulfillment): a completed delivery
// needs either a chosen Customer or complete one-time contact details.
// Held orders are exempt — they are parked, not sold.
function validateDelivery(body, db) {
  if ((body.fulfillment || 'takeaway') !== 'delivery') return null;
  const completed = body.status === 1 || body.status === '1';
  if (!completed) return null;

  const customerId = String(body.customer ?? '0');
  const hasCustomer =
    customerId !== '0' && db.prepare('SELECT id FROM customers WHERE id = ?').get(parseInt(customerId, 10));
  const hasOneTime =
    String(body.delivery_name || '').trim() &&
    String(body.delivery_contact || '').trim() &&
    String(body.delivery_address || '').trim();

  if (hasCustomer || hasOneTime) return null;
  return {
    error: 'Delivery orders need a chosen customer or complete one-time details (name, phone and address)',
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

// Snapshot cost (COGS) and categoryId onto each line item at sale time so
// historical reports stay accurate even if the product is later edited.
// For sized products the cost rides the size row: the sold variant decides.
function snapshotItems(items, db) {
  return (items || []).map((item) => {
    const id = parseInt(item.id ?? item._id, 10);
    const product = id ? db.prepare('SELECT cost, category FROM products WHERE id = ?').get(id) : null;
    const categoryName = product?.category || '';
    const categoryRow = categoryName
      ? db.prepare('SELECT id FROM categories WHERE name = ?').get(categoryName)
      : null;

    let cost = product ? Number(product.cost) || 0 : Number(item.cost) || 0;
    const sizeVariant = (item.selectedVariants || []).find(
      (v) => (v.group || '').toLowerCase() === 'size' && v.name,
    );
    if (id && sizeVariant) {
      const sizeRow = db
        .prepare('SELECT cost FROM product_sizes WHERE product_id = ? AND name = ?')
        .get(id, sizeVariant.name);
      if (sizeRow) {
        cost = Number(sizeRow.cost) || 0;
      }
    }

    return {
      ...item,
      cost,
      categoryId: categoryRow ? categoryRow.id : 0,
    };
  });
}

// Derive the total paid and change due from a split-payment breakdown.
// Change applies to the cash line only: sum of (tendered - amount) for cash lines.
function derivePayment(body) {
  const breakdown = Array.isArray(body.payment_breakdown) ? body.payment_breakdown : [];
  if (!breakdown.length) {
    return {
      paymentBreakdown: breakdown,
      paid: parseFloat(body.paid) || 0,
      change: parseFloat(body.change) || 0,
    };
  }
  let paid = 0;
  let change = 0;
  for (const line of breakdown) {
    check(line && typeof line === 'object', 'Invalid payment line');
    const amount = Number(line.amount) || 0;
    const tendered = Number(line.tendered) || amount;
    paid += amount;
    if ((line.method || 'cash') === 'cash' && tendered > amount) {
      change += tendered - amount;
    }
  }
  return { paymentBreakdown: breakdown, paid, change };
}

// Transactions store UTC ISO dates; the store's day boundary is local time,
// so the daily invoice counter runs against the sale's local day.
function localDay(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

function nextInvoiceNumber(db, iso) {
  const day = localDay(iso);
  const { last_number } = db
    .prepare(
      `INSERT INTO invoice_sequences VALUES (?,1)
    ON CONFLICT(day) DO UPDATE SET last_number=last_number+1 RETURNING last_number`,
    )
    .get(day);
  return `INV-${day}-${String(last_number).padStart(3, '0')}`;
}

router.get('/all', requireStaff, (_req, res) => {
  const rows = getDb()
    .prepare(
      'SELECT t.*, u.fullname AS refund_staff, r.created_at AS reversed_at, r.refunded, r.staff_id AS reversed_by, r.till AS reversal_till FROM transactions t LEFT JOIN reversals r ON r.sale_id=t.id LEFT JOIN users u ON u.id=r.staff_id ORDER BY t.date DESC,t.id DESC',
    )
    .all();
  res.json(rows.map(mapTransaction));
});

router.get('/on-hold', (_req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT * FROM transactions
       WHERE ref_number != '' AND status = 0
       ORDER BY date DESC`,
    )
    .all();
  res.json(rows.map(mapTransaction));
});

router.get('/customer-orders', (_req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT * FROM transactions
       WHERE customer != '0' AND status = 0 AND (ref_number IS NULL OR ref_number = '')
       ORDER BY date DESC`,
    )
    .all();
  res.json(rows.map(mapTransaction));
});

router.get('/by-date', requireStaff, (req, res) => {
  const startDate = new Date(String(req.query.start || ''));
  const endDate = new Date(String(req.query.end || ''));
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return res.status(400).json({ error: 'Invalid start or end date' });
  }

  const start = startDate.toISOString();
  const end = endDate.toISOString();
  const statusRaw = parseInt(String(req.query.status), 10);
  const status = Number.isFinite(statusRaw) ? statusRaw : 1;
  const userId = parseInt(String(req.query.user), 10) || 0;
  const till = parseInt(String(req.query.till), 10) || 0;

  if (status === 1) {
    const sales = loadSales({ start: startDate, end: endDate, till, userId });
    return res.json(
      sales.reverse().map((row) => {
        const tx = mapTransaction(row);
        if (row.direction < 0) tx.items = tx.items.map((item) => ({ ...item, quantity: -item.quantity }));
        return tx;
      }),
    );
  }

  let sql = `SELECT * FROM transactions WHERE date >= ? AND date <= ? AND status = ?`;
  const params = [start, end, status];

  if (userId) {
    sql += ' AND user_id = ?';
    params.push(userId);
  }
  if (till) {
    sql += ' AND till = ?';
    params.push(till);
  }
  sql += ' ORDER BY date DESC';

  const rows = getDb()
    .prepare(sql)
    .all(...params);
  res.json(rows.map(mapTransaction));
});

function validateItems(items) {
  for (const item of items || []) {
    const itemDiscount = Number(item.discountValue) || 0;
    if (itemDiscount < 0) {
      return 'Item discount cannot be negative';
    }
  }
  return null;
}

function validatePayment(body, total, { paymentBreakdown, paid, change }) {
  const due = cents(total);
  check([1, 2, 3].includes(Number(body.payment_type ?? 1)), 'Invalid payment type');
  check(body.payment_breakdown == null || Array.isArray(body.payment_breakdown), 'Invalid payment lines');
  if (!paymentBreakdown.length) {
    check(cents(body.paid) - cents(body.change ?? 0) === due, 'Payment must match total after change');
    return;
  }
  let applied = 0;
  for (const line of paymentBreakdown) {
    check(['cash', 'card', 'mobile'].includes(line.method), 'Unknown payment method');
    const amount = cents(line.amount);
    const tendered = cents(line.tendered ?? line.amount);
    check(line.method === 'cash' ? tendered >= amount : tendered === amount, 'Invalid amount tendered');
    applied += amount;
  }
  check(applied === due && cents(paid) === due, 'Payment must match total');
  // Change is derived from the tendered cash, never from the client's cached total.
}

const saveOrder = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const db = getDb();
  const existingId = req.params.id ? Number(req.params.id) : null;
  const status = Number(body.status);
  check(status === 0 || status === 1, 'Invalid order status');
  const complete = status === 1;
  const till = Number(body.till ?? 1);
  const total = cents(body.total) / 100;
  check(Number(body.discount || 0) >= 0, 'Discount cannot be negative');
  check(Array.isArray(body.items ?? []), 'Invalid items');
  const itemError = validateItems(body.items || []);
  check(!itemError, itemError);
  const deliveryError = validateDelivery(body, db);
  if (deliveryError) return res.status(400).json(deliveryError);
  const payment = derivePayment(body);
  const { paymentBreakdown, paid, change } = payment;
  if (complete) validatePayment(body, total, payment);
  const result = db
    .transaction(() => {
      const key = body.requestId || null;
      check(
        key === null || (typeof key === 'string' && key.length <= 128),
        'Invalid payment request identifier',
      );
      const payload = createHash('sha256')
        .update(
          JSON.stringify([
            existingId,
            req.user.id,
            till,
            total,
            body.items,
            paymentBreakdown,
            body.payment_type,
            body.customer,
            body.fulfillment,
            body.discount,
            body.tax,
          ]),
        )
        .digest('hex');
      if (complete && key) {
        const prior = db
          .prepare(
            'SELECT i.*, t.date FROM issued_sales i JOIN transactions t ON t.id=i.sale_id WHERE request_id=?',
          )
          .get(key);
        if (prior) {
          check(prior.payload === payload, 'Payment was already submitted with different details');
          return { id: prior.sale_id, ref_number: prior.invoice, date: prior.date };
        }
      }
      if (existingId !== null) {
        const existing = db.prepare('SELECT status FROM transactions WHERE id=?').get(existingId);
        check(existing?.status === 0, 'Only held orders can be edited');
      }
      const session = complete ? activeDrawer(db, till) : null;
      const date = new Date().toISOString();
      const ref = complete ? nextInvoiceNumber(db, date) : body.ref_number || '';
      check(complete || !ref.startsWith('INV-'), 'Held orders cannot reserve an invoice');
      const fields = {
        ref_number: ref,
        customer: String(body.customer ?? '0'),
        customer_name: body.customer_name || '',
        status,
        user_id: req.user.id,
        user_name: req.user.fullname,
        till,
        discount: Number(body.discount || 0),
        subtotal: Number(body.subtotal || 0),
        tax: Number(body.tax || 0),
        total,
        paid,
        change,
        payment_type: Number(body.payment_type || 1),
        payment_breakdown_json: JSON.stringify(paymentBreakdown),
        items_json: JSON.stringify(snapshotItems(body.items || [], db)),
        date,
        fulfillment: body.fulfillment || 'takeaway',
        delivery_name: body.delivery_name || '',
        delivery_contact: body.delivery_contact || '',
        delivery_address: body.delivery_address || '',
        shift_id: parseInt(body.shift_id, 10) || null,
      };
      const names = Object.keys(fields);
      let id = existingId;
      if (id === null) {
        id = db
          .prepare(
            `INSERT INTO transactions (${names.join(',')}) VALUES (${names.map((n) => '@' + n).join(',')})`,
          )
          .run(fields).lastInsertRowid;
      } else {
        db.prepare(`UPDATE transactions SET ${names.map((n) => n + '=@' + n).join(',')} WHERE id=@id`).run({
          ...fields,
          id,
        });
      }
      if (complete) {
        db.prepare('INSERT INTO issued_sales VALUES (?,?,?,?)').run(id, ref, key, key ? payload : null);
        const cash = cents(cashAmount(paymentBreakdown, fields.payment_type, total));
        movement(db, req.user, session, 'sale', cash, { saleId: id, details: { ref_number: ref, total } });
      }
      return { id, ref_number: ref, date };
    })
    .immediate();
  res.json({ ok: true, ...result });
});
router.post('/new', requireStaff, saveOrder);
router.put('/new/:id', requireStaff, saveOrder);

router.post(
  '/delete',
  requireStaff,
  asyncHandler(async (req, res) => {
    const orderId = parseInt(req.body?.orderId ?? req.body?._id, 10);
    const db = getDb();
    const authUser = req.user || {};
    const userId = authUser.id || 0;
    const userName = authUser.fullname || 'Unknown';

    db.transaction(() => {
      const transaction = db.prepare('SELECT * FROM transactions WHERE id = ?').get(orderId);
      check(transaction?.status === 0, 'Only held orders can be deleted');
      auditLog(db, userId, userName, 'delete', 'transaction', orderId, transaction, null);
      db.prepare('DELETE FROM transactions WHERE id = ? AND status=0').run(orderId);
    }).immediate();
    res.sendStatus(200);
  }),
);

router.post(
  '/transactions/:id/void',
  requireStaff,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const found = db
      .transaction(() => {
        const tx = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
        if (!tx) return false;
        check(tx.status !== 2, 'Transaction is already voided');
        check(tx.status === 1, 'Only completed sales can be voided');
        const { action, reason, till } = req.body || {};
        check(
          ['refund', 'void'].includes(action) && typeof reason === 'string' && reason.trim(),
          'Choose refund or cancellation and enter a reason',
        );
        const refund = action === 'refund';
        const payoutTill = refund ? Number(till) : tx.till;
        const details = { ref_number: tx.ref_number, total: tx.total, till: payoutTill, reason, cash: 0 };
        if (refund) {
          const session = activeDrawer(db, payoutTill);
          const lines = JSON.parse(tx.payment_breakdown_json || '[]');
          check(
            Array.isArray(lines) &&
              (!lines.length ||
                (lines.every((l) => ['cash', 'card', 'mobile'].includes(l.method)) &&
                  lines.reduce((sum, l) => sum + cents(l.amount), 0) === cents(tx.total))),
            'Review original payments before refunding',
          );
          const cash = cents(cashAmount(lines, tx.payment_type, tx.total));
          check(
            cents(req.body.cash) === cash && cents(req.body.amount) === cents(tx.total),
            'Confirm original payment amounts',
          );
          movement(db, req.user, session, 'refund', -cash, {
            saleId: id,
            reason,
            details: { ref_number: tx.ref_number, total: tx.total },
          });
        } else {
          auditLog(db, req.user.id, req.user.fullname, 'void', 'transaction', id, null, details);
        }
        db.prepare('INSERT INTO reversals VALUES (?,?,?,?,?,?)').run(
          id,
          Number(refund),
          new Date().toISOString(),
          payoutTill,
          reason,
          req.user.id,
        );
        db.prepare('UPDATE transactions SET status=2 WHERE id=?').run(id);
        return true;
      })
      .immediate();
    if (!found) return res.status(404).json({ error: 'Transaction not found' });
    res.json({ ok: true, id, status: 2 });
  }),
);

router.get(
  '/transaction/:transactionId',
  asyncHandler(async (req, res) => {
    const row = getDb()
      .prepare(
        'SELECT t.*,r.refunded,r.created_at AS reversed_at FROM transactions t LEFT JOIN reversals r ON r.sale_id=t.id WHERE t.id=?',
      )
      .get(parseInt(req.params.transactionId, 10));
    res.json(mapTransaction(row));
  }),
);

export default router;
