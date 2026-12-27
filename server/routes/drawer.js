import { Router } from 'express';
import { getDb } from '../db.js';
import { asyncHandler, requireManager, requireStaff } from '../auth.js';

import { activeDrawer, cents, check, movement } from '../lib/ledger.js';
import { computeSessionBreakdown } from '../lib/drawer-balance.js';

const router = Router();

// Get open drawer session for a till
router.get(
  '/open',
  asyncHandler(async (req, res) => {
    const till = parseInt(req.query.till, 10) || 1;
    const db = getDb();

    const session = db
      .prepare(
        `SELECT * FROM drawer_sessions WHERE till = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1`,
      )
      .get(till);

    res.json({ session: mapSession(session, db) });
  }),
);

// Get all drawer sessions with filters (Staff+)
router.get(
  '/',
  requireStaff,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const status = req.query.status;
    const till = parseInt(req.query.till, 10) || 0;

    let sql = `SELECT * FROM drawer_sessions WHERE 1=1`;
    const params = [];

    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    if (till) {
      sql += ' AND till = ?';
      params.push(till);
    }

    sql += " ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, COALESCE(closed_at, opened_at) DESC, id DESC";
    const rows = db.prepare(sql).all(...params);
    res.json(rows.map((row) => mapSession(row, db)));
  }),
);

router.post(
  '/open',
  requireStaff,
  asyncHandler(async (req, res) => {
    const float = cents(req.body.floatAmount);
    const till = Number(req.body.till ?? 1);
    check(Number.isInteger(till) && till > 0, 'Invalid till');
    const db = getDb();
    const session = db
      .transaction(() => {
        check(
          !db.prepare("SELECT id FROM drawer_sessions WHERE till=? AND status='open'").get(till),
          'A drawer is already open for this till',
        );
        db.prepare(
          `INSERT INTO drawer_sessions(user_id,user_name,till,float_amount,running_balance,status,opened_at)
      VALUES (?,?,?,?,0,'open',?)`,
        ).run(req.user.id, req.user.fullname, till, float / 100, new Date().toISOString());
        movement(db, req.user, activeDrawer(db, till), 'open', float);
        return activeDrawer(db, till);
      })
      .immediate();
    res.json({ session: mapSession(session, db) });
  }),
);

router.get(
  '/:id/breakdown',
  requireStaff,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const session = db.prepare('SELECT * FROM drawer_sessions WHERE id=?').get(req.params.id);
    if (!session) return res.status(404).json({ error: 'Drawer session not found' });
    const mapped = mapSession(session, db);
    res.json({ session: mapped, breakdown: mapped.breakdown });
  }),
);

router.get(
  '/:id/events',
  requireStaff,
  asyncHandler(async (req, res) => {
    res.json(
      getDb()
        .prepare(
          `SELECT e.id,e.kind,e.amount,e.reason,e.staff,e.created_at,t.ref_number
    FROM drawer_events e LEFT JOIN transactions t ON t.id=e.sale_id
    WHERE session_id=? ORDER BY e.id DESC`,
        )
        .all(req.params.id),
    );
  }),
);

router.post(
  '/:id/movement',
  requireStaff,
  asyncHandler(async (req, res) => {
    const { kind, amount, reason, key } = req.body;
    check(
      ['deposit', 'withdrawal', 'expense'].includes(kind) &&
        cents(amount) > 0 &&
        typeof key === 'string' &&
        key.length > 0,
      'Enter a valid expense, deposit, or withdrawal',
    );
    if (kind !== 'expense' && !['Admin', 'Manager'].includes(req.role)) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    check(typeof reason === 'string' && reason.trim(), 'Enter a reason');
    const db = getDb();
    db.transaction(() => {
      const session = db
        .prepare("SELECT * FROM drawer_sessions WHERE id=? AND status='open'")
        .get(req.params.id);
      check(session, 'Drawer is closed');
      movement(db, req.user, session, kind, cents(amount) * (kind === 'deposit' ? 1 : -1), {
        reason: reason.trim(),
        key,
      });
    }).immediate();
    res.json({ ok: true });
  }),
);

router.post(
  '/:sessionId/close',
  requireStaff,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const id = Number(req.params.sessionId);
    const hasSplit =
      req.body.countedPettyCash !== undefined || req.body.countedCashSales !== undefined;
    const countedPettyCents =
      req.body.countedPettyCash != null && req.body.countedPettyCash !== ''
        ? cents(req.body.countedPettyCash)
        : null;
    const countedCashSalesCents =
      req.body.countedCashSales != null && req.body.countedCashSales !== ''
        ? cents(req.body.countedCashSales)
        : null;
    const countedExpensesCents =
      req.body.countedExpenses != null && req.body.countedExpenses !== ''
        ? cents(req.body.countedExpenses)
        : null;
    const countedCardCents =
      req.body.countedCard != null && req.body.countedCard !== ''
        ? cents(req.body.countedCard)
        : null;
    const countedMobileCents =
      req.body.countedMobile != null && req.body.countedMobile !== ''
        ? cents(req.body.countedMobile)
        : null;

    const counted =
      req.body.countedCash !== undefined
        ? cents(req.body.countedCash)
        : hasSplit
          ? (countedPettyCents ?? 0) + (countedCashSalesCents ?? 0)
          : cents(req.body.countedCash);
    const reason = String(req.body.reason || '').trim();
    check(counted || req.body.confirmZero === true, 'Confirm that the drawer is empty');
    const closed = db
      .transaction(() => {
        const session = db.prepare('SELECT * FROM drawer_sessions WHERE id=?').get(id);
        if (!session) return null;
        check(session.status === 'open', 'Drawer is already closed');
        const currentEventsSum = db
          .prepare('SELECT COALESCE(SUM(amount),0) AS n FROM drawer_events WHERE session_id=?')
          .get(id).n;
        check(
          currentEventsSum === cents(session.running_balance),
          'Drawer history differs from balance. Review before closing.',
        );
        check(
          req.body.expectedCash == null || cents(req.body.expectedCash) === currentEventsSum,
          'Drawer changed. Reopen this dialog and recount.',
        );
        const loggedExpenseCents = Math.abs(
          db
            .prepare("SELECT COALESCE(SUM(amount),0) AS n FROM drawer_events WHERE session_id=? AND kind='expense'")
            .get(id).n,
        );
        const extraExpenseCents =
          countedExpensesCents != null && countedExpensesCents > loggedExpenseCents
            ? countedExpensesCents - loggedExpenseCents
            : 0;
        if (extraExpenseCents > 0) {
          movement(db, req.user, session, 'expense', -extraExpenseCents, {
            reason: reason || 'Expense entered at close',
          });
        }
        const freshSession = db.prepare('SELECT * FROM drawer_sessions WHERE id=?').get(id);
        const expected = db
          .prepare('SELECT COALESCE(SUM(amount),0) AS n FROM drawer_events WHERE session_id=?')
          .get(id).n;
        const closedAt = new Date().toISOString();
        const snapshot = computeSessionBreakdown(db, { ...freshSession, closed_at: closedAt });
        const variance = expected - counted;
        const cardVariance =
          countedCardCents != null ? Math.round(snapshot.cardSales * 100) - countedCardCents : 0;
        const mobileVariance =
          countedMobileCents != null
            ? Math.round(snapshot.mobileSales * 100) - countedMobileCents
            : 0;
        check(
          (!variance && !cardVariance && !mobileVariance) || reason,
          'Explain the difference before closing',
        );
        movement(db, req.user, freshSession, 'close', 0, {
          reason,
          details: {
            counted: counted / 100,
            variance: variance / 100,
            ...(countedPettyCents != null ? { countedPettyCash: countedPettyCents / 100 } : {}),
            ...(countedCashSalesCents != null
              ? { countedCashSales: countedCashSalesCents / 100 }
              : {}),
            ...(countedExpensesCents != null
              ? { countedExpenses: countedExpensesCents / 100 }
              : {}),
            ...(countedCardCents != null ? { countedCard: countedCardCents / 100 } : {}),
            ...(countedMobileCents != null ? { countedMobile: countedMobileCents / 100 } : {}),
          },
        });
        db.prepare(
          `UPDATE drawer_sessions
           SET counted_cash=?,status='closed',closed_at=?,variance=?,
               counted_petty_cash=?,counted_cash_sales=?,counted_expenses=?,
               counted_card=?,counted_mobile=?,expected_snapshot_json=?
           WHERE id=?`,
        ).run(
          counted / 100,
          closedAt,
          variance / 100,
          countedPettyCents != null ? countedPettyCents / 100 : null,
          countedCashSalesCents != null ? countedCashSalesCents / 100 : null,
          countedExpensesCents != null ? countedExpensesCents / 100 : null,
          countedCardCents != null ? countedCardCents / 100 : null,
          countedMobileCents != null ? countedMobileCents / 100 : null,
          JSON.stringify(snapshot),
          id,
        );
        return db.prepare('SELECT * FROM drawer_sessions WHERE id=?').get(id);
      })
      .immediate();
    if (!closed) return res.status(404).json({ error: 'Drawer session not found' });
    res.json({ session: mapSession(closed, db) });
  }),
);

function mapSession(row, db = null) {
  if (!row) return null;
  let expectedSnapshot = null;
  if (row.expected_snapshot_json) {
    try {
      expectedSnapshot = JSON.parse(row.expected_snapshot_json);
    } catch {
      expectedSnapshot = null;
    }
  }
  const breakdown = expectedSnapshot || (db ? computeSessionBreakdown(db, row) : null);
  return {
    id: row.id,
    till: row.till,
    floatAmount: row.float_amount,
    runningBalance: row.running_balance,
    countedCash: row.counted_cash,
    countedPettyCash: row.counted_petty_cash ?? null,
    countedCashSales: row.counted_cash_sales ?? null,
    countedExpenses: row.counted_expenses ?? null,
    countedCard: row.counted_card ?? null,
    countedMobile: row.counted_mobile ?? null,
    variance: row.variance,
    status: row.status,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    userId: row.user_id,
    userName: row.user_name,
    breakdown,
  };
}

// Get reconciliation summary for a till
router.get(
  '/summary',
  requireStaff,
  asyncHandler(async (req, res) => {
    const till = parseInt(req.query.till, 10) || 1;
    const db = getDb();

    const openSession = db
      .prepare(`SELECT * FROM drawer_sessions WHERE till = ? AND status = 'open'`)
      .get(till);
    const closedSessions = db
      .prepare(`SELECT * FROM drawer_sessions WHERE till = ? AND status = 'closed' ORDER BY opened_at DESC`)
      .all(till);

    const mappedOpen = mapSession(openSession, db);
    const mappedClosed = closedSessions.map((s) => mapSession(s, db));

    let totalFloat = 0;
    let totalClose = 0;
    let totalVar = 0;
    let totalExpenses = 0;
    let totalCashSales = 0;
    let totalCardSales = 0;
    let totalMobileSales = 0;
    let totalSales = 0;

    for (const session of [...(mappedOpen ? [mappedOpen] : []), ...mappedClosed]) {
      const b = session.breakdown;
      if (!b) continue;
      totalExpenses += Math.max(b.expenses || 0, session.countedExpenses || 0) + (b.withdrawals || 0);
      totalCashSales += b.netCashSales ?? b.cashSales ?? 0;
      totalCardSales += b.cardSales || 0;
      totalMobileSales += b.mobileSales || 0;
      totalSales += b.totalSales || 0;
    }

    for (const session of closedSessions) {
      totalFloat += session.float_amount;
      totalClose += session.counted_cash || 0;
      totalVar += session.variance || 0;
    }

    // The running balance is updated in the same transaction that completes a
    // Sale, so this read remains correct even after historical records change.
    let live = null;
    if (mappedOpen && mappedOpen.breakdown) {
      live = {
        ...mappedOpen.breakdown,
        cashSales:
          db
            .prepare(
              "SELECT COALESCE(SUM(amount),0) AS n FROM drawer_events WHERE session_id=? AND kind IN ('sale','refund')",
            )
            .get(openSession.id).n / 100,
        expectedCash: Number(openSession.running_balance) || 0,
      };
    }

    const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

    res.json({
      till,
      openSession: mappedOpen,
      closedSessions: mappedClosed,
      live,
      summary: {
        totalSessions: closedSessions.length,
        totalFloat: round2(totalFloat),
        totalClose: round2(totalClose),
        totalVariance: round2(totalVar),
        totalExpenses: round2(totalExpenses),
        totalCashSales: round2(totalCashSales),
        totalCardSales: round2(totalCardSales),
        totalMobileSales: round2(totalMobileSales),
        totalSales: round2(totalSales),
      },
    });
  }),
);

export default router;
