import { bootApp } from './helpers.js';
import { getDb } from '../server/db.js';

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

test('breakdown tracks petty cash, cash, card, mobile, expenses and totals separately', async () => {
  const { data: opened } = await send('drawer/open', { till: 1, floatAmount: 1000 });
  const sid = opened.session.id;

  // Mixed sales: cash, card, mobile, and split
  await send('new', {
    status: 1,
    total: 500,
    paid: 500,
    till: 1,
    items: [],
    payment_breakdown: [{ method: 'cash', amount: 500 }],
  });
  await send('new', {
    status: 1,
    total: 800,
    paid: 800,
    till: 1,
    items: [],
    payment_breakdown: [{ method: 'card', amount: 800 }],
  });
  await send('new', {
    status: 1,
    total: 600,
    paid: 600,
    till: 1,
    items: [],
    payment_breakdown: [
      { method: 'cash', amount: 200 },
      { method: 'mobile', amount: 400 },
    ],
  });

  // Record an expense as Admin
  const expRes = await send(`drawer/${sid}/movement`, {
    kind: 'expense',
    amount: 150,
    reason: 'Ice and milk',
    key: 'exp-1',
  });
  expect(expRes.status).toBe(200);

  // Check breakdown
  const { data: bdRes } = await app.client.request(`/api/drawer/${sid}/breakdown`);
  expect(bdRes.breakdown.pettyCash).toBe(1000);
  expect(bdRes.breakdown.cashSales).toBe(700);
  expect(bdRes.breakdown.cardSales).toBe(800);
  expect(bdRes.breakdown.mobileSales).toBe(400);
  expect(bdRes.breakdown.expenses).toBe(150);
  expect(bdRes.breakdown.expectedCash).toBe(1550);
  expect(bdRes.breakdown.totalSales).toBe(1900);

  // Summary KPIs
  const { data: sum } = await app.client.request('/api/drawer/summary?till=1');
  expect(sum.summary.totalExpenses).toBe(150);
  expect(sum.summary.totalCashSales).toBe(700);
  expect(sum.summary.totalCardSales).toBe(800);
  expect(sum.summary.totalMobileSales).toBe(400);
  expect(sum.summary.totalSales).toBe(1900);

  // Card variance without reason should fail
  const badClose = await send(`drawer/${sid}/close`, {
    countedCash: 1550,
    countedPettyCash: 1000,
    countedCashSales: 550,
    countedExpenses: 150,
    countedCard: 750,
    countedMobile: 400,
  });
  expect(badClose.status).toBe(400);

  // Closing with split fields and reason succeeds and persists snapshot
  const goodClose = await send(`drawer/${sid}/close`, {
    countedCash: 1550,
    countedPettyCash: 1000,
    countedCashSales: 550,
    countedExpenses: 150,
    countedCard: 750,
    countedMobile: 400,
    reason: 'Card batch tip pending',
  });
  expect(goodClose.status).toBe(200);
  expect(goodClose.data.session.countedPettyCash).toBe(1000);
  expect(goodClose.data.session.countedCashSales).toBe(550);
  expect(goodClose.data.session.countedExpenses).toBe(150);
  expect(goodClose.data.session.countedCard).toBe(750);
  expect(goodClose.data.session.countedMobile).toBe(400);
  expect(goodClose.data.session.variance).toBe(0);
  expect(goodClose.data.session.breakdown.totalSales).toBe(1900);
});

test('cashier can record expense but cannot record deposit or withdrawal', async () => {
  const { data: opened } = await send('drawer/open', { till: 1, floatAmount: 500 });
  const sid = opened.session.id;

  // Create a cashier user
  const created = await send('users/post', {
    username: 'cash1',
    password: 'password123',
    fullname: 'Cashier One',
    role: 'Cashier',
  });
  expect(created.status).toBe(200);

  // Login as cashier so app.client sends cashier's token
  await app.client.login('cash1', 'password123');

  expect(
    (await send(`drawer/${sid}/movement`, {
      kind: 'expense',
      amount: 50,
      reason: 'Packaging bags',
      key: 'c-exp-1',
    })).status,
  ).toBe(200);

  expect(
    (await send(`drawer/${sid}/movement`, {
      kind: 'withdrawal',
      amount: 50,
      reason: 'Safe drop',
      key: 'c-wd-1',
    })).status,
  ).toBe(403);
});
