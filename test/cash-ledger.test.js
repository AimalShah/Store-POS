import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { bootApp } from './helpers.js';
import { getDb, initDatabase } from '../server/db.js';
import { computeSalesSummary } from '../server/lib/sales.js';
import { describeAudit } from '../server/lib/audit-description.js';
import { dailyTotals, saleActivity, orderNumber } from '../src/lib/saleActivity';

let app;
beforeEach(async () => {
  app = await bootApp();
  await app.client.login();
});
afterEach(async () => {
  await app.close();
  getDb().close();
  app.cleanup();
});
const send = (route, body, method = 'POST') =>
  app.client.request('/api/' + route, { method, body: JSON.stringify(body) });
const open = (till = 1) => send('drawer/open', { till, floatAmount: 100 });
const sale = (total, extra = {}) => ({ status: 1, total, paid: total, items: [], till: 1, ...extra });
const balance = async (till) =>
  (await app.client.request('/api/drawer/open?till=' + till)).data.session.runningBalance;

test('confirmed cash refund is posted once and never reuses an invoice', async () => {
  await open();
  const first = (await send('new', sale(50, { requestId: 'first' }))).data;
  const retry = await send('new', sale(50, { requestId: 'first' }));
  expect(retry.data).toEqual(first);
  const second = await send('new', sale(70));
  expect(await balance(1)).toBe(220);
  const refund = { action: 'refund', cash: 50, amount: 50, till: 1, reason: 'Customer return' };
  expect((await send('transactions/' + first.id + '/void', refund)).status).toBe(200);
  expect((await send('transactions/' + first.id + '/void', refund)).status).toBe(400);
  expect(await balance(1)).toBe(170);
  expect((await send('new', sale(20))).data.ref_number).toMatch(/-003$/);
  expect((await send('delete', { orderId: second.data.id })).status).toBe(400);
  expect((await send('new/' + second.data.id, sale(1), 'PUT')).status).toBe(400);
  const logs = (await app.client.request('/api/audit-log')).data.logs;
  expect(logs.find((l) => l.action === 'refund').description).toContain('Customer return');
  expect(logs[0]).not.toHaveProperty('newValue');
});

test('only unpaid holds can be deleted, including through direct database writes', async () => {
  await open();
  const db = getDb();
  for (const action of ['paid', 'refund', 'void']) {
    const { id } = (await send('new', sale(50))).data;
    if (action !== 'paid') {
      const reversal = { action, reason: 'Order correction', till: 1, amount: 50, cash: 50 };
      expect((await send('transactions/' + id + '/void', reversal)).status).toBe(200);
    }
    const before = await balance(1);
    expect((await send('delete', { orderId: id })).status).toBe(400);
    expect(() => db.prepare('DELETE FROM transactions WHERE id=?').run(id)).toThrow('Only held orders');
    expect(await balance(1)).toBe(before);
  }
  const hold = await send('new', sale(50, { status: 0, paid: 0, ref_number: 'H-1' }));
  expect((await send('delete', { orderId: hold.data.id })).status).toBe(200);
  expect(db.prepare('SELECT count(*) AS n FROM transactions').get().n).toBe(3);
});

test('held checkout requires an open drawer and balanced tenders', async () => {
  const hold = await send('new', sale(70, { status: 0, ref_number: 'H-5' }));
  const route = 'new/' + hold.data.id;
  expect((await send(route, sale(70), 'PUT')).status).toBe(400);
  await open();
  expect((await send(route, sale(70, { paid: 69 }), 'PUT')).status).toBe(400);
  expect(
    (await send(route, sale(70, { payment_breakdown: [{ method: 'cash', amount: 71 }] }), 'PUT')).status,
  ).toBe(400);
  const body = sale(70, {
    payment_breakdown: [
      { method: 'cash', amount: 30, tendered: 50 },
      { method: 'card', amount: 40 },
    ],
  });
  const results = await Promise.all([send(route, body, 'PUT'), send(route, body, 'PUT')]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  expect(await balance(1)).toBe(130);
  expect((await send('drawer/1/close', { countedCash: 130 })).status).toBe(200);
  await open(2);
  const refund = { action: 'refund', cash: 30, amount: 70, till: 2, reason: 'Returned' };
  expect((await send('transactions/' + hold.data.id + '/void', refund)).status).toBe(200);
  expect(await balance(2)).toBe(70);
  const db = getDb();
  const yesterday = new Date(Date.now() - 86400000);
  db.prepare('UPDATE transactions SET date=?').run(yesterday.toISOString());
  expect(computeSalesSummary({ end: yesterday }).summary.totalSales).toBe(70);
  const today = computeSalesSummary({ start: new Date(yesterday.getTime() + 1) });
  expect(today.summary.totalSales).toBe(-70);
  expect(today.byPaymentMethod.find((p) => p.method === 'cash').amount).toBe(-30);
  const rows = (await app.client.request('/api/all')).data;
  expect(dailyTotals(saleActivity(rows)).map(([, d]) => d.net)).toEqual([-70, 70]);
  expect(db.prepare('SELECT running_balance FROM drawer_sessions WHERE id=1').get().running_balance).toBe(
    130,
  );
});

test('count validation, stale count, withdrawal, deposit and balance checks', async () => {
  await open();
  const close = (body) => send('drawer/1/close', body);
  for (const countedCash of [undefined, '', -1, 0, 50, 0.111, 'abc', null])
    expect((await close({ countedCash })).status).toBe(400);
  for (const [kind, amount] of [
    ['deposit', 10.25],
    ['withdrawal', 4.5],
  ]) {
    expect((await send('drawer/1/movement', { amount, kind, reason: 'Safe', key: kind })).status).toBe(200);
  }
  expect(await balance(1)).toEqual(105.75);
  expect((await close({ countedCash: 100, expectedCash: 100, reason: 'Recounted' })).status).toBe(400);
  expect((await close({ countedCash: 105, reason: 'Recounted' })).data.session.variance).toBe(0.75);
  await open();
  getDb().prepare('UPDATE drawer_sessions SET running_balance=0 WHERE id=2').run();
  expect((await send('drawer/2/close', { countedCash: 0, confirmZero: true })).status).toBe(400);
});

test('pre-upgrade snapshot reopens, preserves closed sessions and reserves deleted and voided numbers', async () => {
  await open();
  const tx = (await send('new', sale(25))).data;
  await send('transactions/' + tx.id + '/void', { action: 'void', reason: 'Incorrect entry' });
  expect(await balance(1)).toBe(125);
  await send('drawer/1/close', { countedCash: 125 });
  const db = getDb();
  db.exec(
    'DROP TABLE drawer_events; DROP TABLE reversals; DROP TABLE invoice_sequences; DROP TABLE issued_sales;',
  );
  db.prepare(
    "INSERT INTO audit_log(user_id,user_name,action,entity_type,entity_id,old_value,created_at) VALUES(1,'Test','delete','transaction',2,?,datetime('now'))",
  ).run(JSON.stringify({ ref_number: tx.ref_number.replace(/001$/, '999') }));
  const original = db.prepare('SELECT * FROM transactions').all();
  const closed = db.prepare('SELECT * FROM drawer_sessions').all();
  db.close();
  await initDatabase(app.dbPath);
  const directory = path.dirname(app.dbPath);
  const file = fs.readdirSync(directory).find((n) => n.includes('before-ledger'));
  const copy = new Database(path.join(directory, file), { readonly: true });
  for (const source of [copy, getDb()]) {
    expect(source.prepare('SELECT * FROM transactions').all()).toEqual(original);
    expect(source.prepare('SELECT * FROM drawer_sessions').all()).toEqual(closed);
  }
  copy.close();
  await open();
  expect(orderNumber((await send('new', sale(5))).data)).toBe('1000');
});

test('audit details tolerate bad snapshots and hide private fields', () => {
  const row = {
    action: 'update',
    entity_type: 'product',
    old_value: '{',
    new_value: JSON.stringify({ name: 'Tea', price: 30, password: 'secret' }),
  };
  expect(describeAudit(row)).toContain('previous value unavailable');
  expect(describeAudit(row)).not.toContain('secret');
});

test('racing checkout and close cannot strand a payment or change closed cash', async () => {
  await open();
  const [close, checkout] = await Promise.all([
    send('drawer/1/close', { expectedCash: 100, countedCash: 100 }),
    send('new', sale(10)),
  ]);
  expect([close.status, checkout.status].sort()).toEqual([200, 400]);
  const db = getDb();
  const row = db.prepare('SELECT * FROM drawer_sessions').get();
  expect(row.running_balance).toBe(close.status === 200 ? 100 : 110);
  expect(db.prepare('SELECT COUNT(*) AS n FROM transactions').get().n).toBe(close.status === 200 ? 0 : 1);
});

test('two tills share the same daily sequence even when holds are paid out of order', async () => {
  await open(1);
  await open(2);
  const hold = (await send('new', sale(10, { status: 0 }))).data;
  const first = await send('new', sale(12, { till: 2, ref_number: 'INV-19990101-123' }));
  const next = await send('new/' + hold.id, sale(10), 'PUT');
  expect(orderNumber(first.data)).toBe('001');
  expect(orderNumber(next.data)).toBe('002');
  const rows = (await app.client.request('/api/all')).data;
  expect(saleActivity(rows).map((r) => r.id)).toEqual([first.data.id, next.data.id]);
});
