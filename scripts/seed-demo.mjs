// Intentionally fixed destination. This script has no option to target an existing shop.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, initDatabase } from '../server/db.js';
import { activeDrawer, movement } from '../server/lib/ledger.js';
import { hashPassword } from '../server/auth.js';

const root = fileURLToPath(new URL('../.demo/POS/server/databases/', import.meta.url));
const file = path.join(root, 'pos-v3.sqlite');
fs.mkdirSync(root, { recursive: true });
fs.closeSync(fs.openSync(file, 'wx', 0o600));
await initDatabase(file);
const db = getDb();
const user = { id: 1, fullname: 'Demo Manager' };
db.transaction(() => {
  db.prepare("UPDATE settings SET store='DEMO · Market Kitchen', first_run=0 WHERE id=1").run();
  db.prepare('UPDATE users SET fullname=?, pin=? WHERE id=1').run(user.fullname, hashPassword('1234'));
  const menu = new Map();
  for (const [section, products] of [
    [
      'Meals',
      [
        ['Chicken roll', 650, 320],
        ['Burger meal', 950, 550],
        ['Family deal', 1200, 700],
      ],
    ],
    ['Sides', [['Fries', 400, 150]]],
    ['Drinks', [['Juice', 200, 80]]],
  ]) {
    const categoryId = db.prepare('INSERT INTO categories(name) VALUES(?)').run(section).lastInsertRowid;
    for (const [name, price, cost] of products) {
      const id = db
        .prepare('INSERT INTO products(name,price,cost,category,category_id) VALUES(?,?,?,?,?)')
        .run(name, price, cost, section, categoryId).lastInsertRowid;
      menu.set(name, { id, name, price, cost, categoryId, quantity: 1 });
    }
  }
  for (let ago = 6; ago >= 0; ago--) {
    const day = new Date();
    day.setDate(day.getDate() - ago);
    day.setHours(0, 0, 0, 0);
    const stamp =
      day.getFullYear() +
      String(day.getMonth() + 1).padStart(2, '0') +
      String(day.getDate()).padStart(2, '0');
    const at = (hour) => new Date(day.getTime() + hour * 3600000).toISOString();
    const id = db
      .prepare(
        `INSERT INTO drawer_sessions(user_id,user_name,till,float_amount,running_balance,status,opened_at)
      VALUES(1,?,1,1000,0,'open',?)`,
      )
      .run(user.fullname, at(9)).lastInsertRowid;
    function record(hour, kind, amount, options) {
      movement(db, user, activeDrawer(db, 1), kind, amount * 100, options);
      db.prepare('UPDATE drawer_events SET created_at=? WHERE id=(SELECT MAX(id) FROM drawer_events)').run(
        at(hour),
      );
      db.prepare('UPDATE audit_log SET created_at=datetime(?) WHERE id=(SELECT MAX(id) FROM audit_log)').run(
        at(hour),
      );
    }
    record(9, 'open', 1000);
    const orders = [
      ['Chicken roll', 650, 650],
      ['Fries', 400, 400],
      ['Burger meal', 950, 0],
      ['Family deal', 1200, ago ? 700 : 1200],
    ];
    if (ago % 2) orders.push(['Juice', 200, 0]);
    orders.forEach(([name, total, cash], index) => {
      const ref = 'INV-' + stamp + '-' + String(index + 1).padStart(3, '0');
      const method = name === 'Juice' ? 'mobile' : 'card';
      const lines = [
        { method: 'cash', amount: cash },
        { method, amount: total - cash },
      ].filter((l) => l.amount);
      const saleId = db
        .prepare(
          `INSERT INTO transactions(ref_number,user_id,user_name,subtotal,total,paid,payment_type,payment_breakdown_json,items_json,date)
        VALUES(?,1,?,?,?,?,?,?,?,?)`,
        )
        .run(
          ref,
          user.fullname,
          total,
          total,
          total,
          cash ? 1 : method === 'mobile' ? 3 : 2,
          JSON.stringify(lines),
          JSON.stringify([menu.get(name)]),
          at(10 + index),
        ).lastInsertRowid;
      db.prepare('INSERT INTO issued_sales(sale_id,invoice) VALUES(?,?)').run(saleId, ref);
      const details = { ref_number: ref, total };
      record(10 + index, 'sale', cash, { saleId, details });
      if (index === 1 && ago % 3 === 0) {
        const reason = 'Customer cancelled';
        db.prepare('UPDATE transactions SET status=2 WHERE id=?').run(saleId);
        db.prepare('INSERT INTO reversals VALUES(?,1,?,1,?,1)').run(saleId, at(11.25), reason);
        record(11.25, 'refund', -cash, { saleId, reason, details });
      }
    });
    db.prepare('INSERT INTO invoice_sequences VALUES(?,?)').run(stamp, orders.length);
    if (ago) {
      record(15, 'withdrawal', -200, { reason: 'Cash moved to safe' });
      const variance = ago === 1 ? 50 : ago === 2 ? -20 : 0;
      const counted = activeDrawer(db, 1).running_balance - variance;
      record(18, 'close', 0, {
        reason: variance ? 'Recounted twice, review pending' : '',
        details: { counted, variance },
      });
      db.prepare(
        "UPDATE drawer_sessions SET status='closed',counted_cash=?,variance=?,closed_at=? WHERE id=?",
      ).run(counted, variance, at(18), id);
    }
  }
}).immediate();
db.close();
console.log('Created demo database at', file);
