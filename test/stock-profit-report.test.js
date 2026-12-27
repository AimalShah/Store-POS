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

test('profit report computes stock cost, wastage, sales revenue, profit, margin, and stock worth', async () => {
  await send('drawer/open', { till: 1, floatAmount: 500 });

  // Create ingredient and restock
  const { data: ing } = await send('stock/ingredients', {
    name: 'Flour',
    unit: 'kg',
    costPerUnit: 200,
  });
  await send('stock/restock', {
    ingredientId: ing.id,
    quantity: 10,
    paid: 2000,
    note: 'Weekly delivery',
  });
  await send('stock/usage', {
    ingredientId: ing.id,
    quantity: 1,
    type: 'wastage',
    note: 'Spilled',
  });

  // Sales (one completed, one refunded)
  await send('new', {
    status: 1,
    total: 5000,
    paid: 5000,
    till: 1,
    items: [],
    payment_breakdown: [{ method: 'cash', amount: 5000 }],
  });
  const { data: refundedSale } = await send('new', {
    status: 1,
    total: 1000,
    paid: 1000,
    till: 1,
    items: [],
    payment_breakdown: [{ method: 'card', amount: 1000 }],
  });
  await send(`transactions/${refundedSale.id}/void`, {
    action: 'refund',
    amount: 1000,
    cash: 0,
    till: 1,
    reason: 'Returned',
  });

  for (const groupBy of ['day', 'week', 'month']) {
    const { status, data } = await app.client.request(`/api/stock/profit-report?groupBy=${groupBy}`);
    expect(status).toBe(200);
    expect(data.groupBy).toBe(groupBy);
    expect(data.summary.stockCost).toBe(2000);
    expect(data.summary.wastageCost).toBe(200);
    expect(data.summary.salesRevenue).toBe(5000);
    expect(data.summary.grossProfit).toBe(3000);
    expect(data.summary.profit).toBe(2800);
    expect(data.summary.marginPercent).toBe(56);
    expect(data.summary.stockWorth).toBe(1800); // 9 kg * 200
    expect(data.periods.length).toBe(1);
    expect(data.periods[0].restockCount).toBe(1);
  }
});
