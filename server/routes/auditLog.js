import { auditDetails } from '../lib/audit-description.js';
import { Router } from 'express';
import { getDb, mapAuditLog } from '../db.js';
import { asyncHandler, requireAdmin } from '../auth.js';

const router = Router();

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const userId = req.query.userId ? parseInt(req.query.userId, 10) : null;
    const entityType = req.query.entityType;
    function boundary(value, next) {
      if (!value) return null;
      const d = new Date(value + 'T00:00:00');
      if (!Number.isFinite(d.getTime()))
        throw Object.assign(new Error('Invalid audit date'), { validation: true });
      if (next) d.setDate(d.getDate() + 1);
      return d.toISOString().slice(0, 19).replace('T', ' ');
    }
    const startDate = boundary(req.query.startDate, false);
    const endDate = boundary(req.query.endDate, true);
    const limit = parseInt(req.query.limit, 10) || 100;
    const offset = parseInt(req.query.offset, 10) || 0;

    let sql = `SELECT * FROM audit_log WHERE 1=1`;
    const params = [];

    if (userId) {
      sql += ' AND user_id = ?';
      params.push(userId);
    }
    if (entityType) {
      sql += ' AND entity_type = ?';
      params.push(entityType);
    }
    if (startDate) {
      sql += ' AND created_at >= ?';
      params.push(startDate);
    }
    if (endDate) {
      sql += ' AND created_at < ?';
      params.push(endDate);
    }

    sql += ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const rows = db.prepare(sql).all(...params);

    let countSql = `SELECT COUNT(*) as n FROM audit_log WHERE 1=1`;
    const countParams = [];
    if (userId) {
      countSql += ' AND user_id = ?';
      countParams.push(userId);
    }
    if (entityType) {
      countSql += ' AND entity_type = ?';
      countParams.push(entityType);
    }
    if (startDate) {
      countSql += ' AND created_at >= ?';
      countParams.push(startDate);
    }
    if (endDate) {
      countSql += ' AND created_at < ?';
      countParams.push(endDate);
    }

    const total = db.prepare(countSql).get(...countParams);

    const symbol = db.prepare('SELECT symbol FROM settings WHERE id=1').get()?.symbol || 'Rs';
    res.json({ logs: rows.map((row) => mapAuditLog(row, symbol)), total: total?.n || 0 });
  }),
);

router.get(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const row = db.prepare('SELECT * FROM audit_log WHERE id=?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Audit entry not found' });
    const symbol = db.prepare('SELECT symbol FROM settings WHERE id=1').get()?.symbol || 'Rs';
    // Paid receipts are immutable. Deleted orders use their stored snapshot instead.
    const sale =
      row.entity_type === 'transaction' && ['sale', 'refund', 'void'].includes(row.action)
        ? db
            .prepare(
              `SELECT t.*,e.session_id FROM transactions t LEFT JOIN drawer_events e
        ON e.sale_id=t.id AND e.kind=? WHERE t.id=?`,
            )
            .get(row.action, row.entity_id)
        : null;
    res.json(auditDetails(row, symbol, sale));
  }),
);

export default router;
