import { auditLog } from '../db.js';

export function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { validation: true });
}

export function cents(value) {
  check(['number', 'string'].includes(typeof value) && String(value).trim() !== '', 'Enter a cash amount');
  const n = Number(value) * 100;
  check(
    n >= 0 && Number.isSafeInteger(Math.round(n)) && Math.abs(n - Math.round(n)) < 0.00001,
    'Use a non-negative amount with at most two decimal places',
  );
  return Math.round(n);
}

export function migrateLedger(db) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS drawer_events (
        id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES drawer_sessions(id),
        sale_id INTEGER REFERENCES transactions(id), kind TEXT NOT NULL, amount INTEGER NOT NULL,
        staff TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL, request_id TEXT UNIQUE,
        UNIQUE(sale_id, kind)
      );
      CREATE INDEX IF NOT EXISTS drawer_history ON drawer_events(session_id);
      CREATE TABLE IF NOT EXISTS invoice_sequences(day TEXT PRIMARY KEY, last_number INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS issued_sales(
        sale_id INTEGER PRIMARY KEY REFERENCES transactions(id), invoice TEXT UNIQUE,
        request_id TEXT UNIQUE, payload TEXT
      );
      CREATE TABLE IF NOT EXISTS reversals(
        sale_id INTEGER PRIMARY KEY REFERENCES transactions(id), refunded INTEGER NOT NULL,
        created_at TEXT NOT NULL, till INTEGER NOT NULL, reason TEXT NOT NULL, staff_id INTEGER NOT NULL
      );
    `);
    // Add separate closing breakdown columns if missing.
    const sessionCols = db.pragma('table_info(drawer_sessions)').map((c) => c.name);
    for (const [col, def] of [
      ['counted_petty_cash', 'REAL'],
      ['counted_cash_sales', 'REAL'],
      ['counted_expenses', 'REAL'],
      ['counted_card', 'REAL'],
      ['counted_mobile', 'REAL'],
      ['expected_snapshot_json', 'TEXT'],
    ]) {
      if (!sessionCols.includes(col)) {
        db.exec(`ALTER TABLE drawer_sessions ADD COLUMN ${col} ${def}`);
      }
    }
    // Preserve the existing balance as a baseline. Never infer historical payouts.
    db.exec(`INSERT INTO drawer_events(session_id, kind, amount, staff, reason, created_at)
      SELECT id, 'baseline', ROUND(running_balance * 100), user_name, 'Balance before upgrade', strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM drawer_sessions s WHERE status='open' AND NOT EXISTS
      (SELECT 1 FROM drawer_events WHERE session_id=s.id)`);
    if (db.prepare('SELECT 1 FROM invoice_sequences LIMIT 1').get()) return;
    const seed = db.prepare(`INSERT INTO invoice_sequences VALUES (?,?)
      ON CONFLICT(day) DO UPDATE SET last_number=max(last_number,excluded.last_number)`);
    const maximum = new Map();
    function reserve(ref) {
      const match = /^INV-(\d{8})-(\d+)$/.exec(ref);
      if (match) maximum.set(match[1], Math.max(maximum.get(match[1]) || 0, Number(match[2])));
    }
    for (const row of db.prepare('SELECT ref_number FROM transactions').iterate()) reserve(row.ref_number);
    for (const row of db
      .prepare("SELECT old_value FROM audit_log WHERE entity_type='transaction' AND action='delete'")
      .iterate()) {
      try {
        reserve(JSON.parse(row.old_value)?.ref_number);
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
      }
    }
    for (const [day, number] of maximum) seed.run(day, number);
  }).immediate();
}

export function activeDrawer(db, till) {
  check(Number.isInteger(till) && till > 0, 'Invalid till');
  const sessions = db.prepare("SELECT * FROM drawer_sessions WHERE till=? AND status='open'").all(till);
  check(sessions.length === 1, 'Exactly one open drawer session is required for this till');
  return sessions[0];
}

export function movement(
  db,
  user,
  session,
  kind,
  amount,
  { saleId = null, reason = '', key = null, details = {} } = {},
) {
  const staff = user.fullname || user.username || 'Unknown';
  const balance = Math.round(session.running_balance * 100) + amount;
  check(balance >= 0 || kind === 'close', 'Insufficient cash in this drawer');
  const changed = db
    .prepare("UPDATE drawer_sessions SET running_balance=? WHERE id=? AND status='open'")
    .run(balance / 100, session.id);
  check(changed.changes === 1, 'Drawer is closed');
  db.prepare(
    `INSERT INTO drawer_events(session_id,sale_id,kind,amount,staff,reason,created_at,request_id)
    VALUES(?,?,?,?,?,?,?,?)`,
  ).run(session.id, saleId, kind, amount, staff, reason, new Date().toISOString(), key);
  auditLog(db, user.id, staff, kind, saleId ? 'transaction' : 'drawer_session', saleId || session.id, null, {
    till: session.till,
    cash: amount / 100,
    balance: balance / 100,
    reason,
    ...details,
  });
}
