import { bootApp } from './helpers.js';
import { getDb } from '../server/db.js';
import { auditDetails } from '../server/lib/audit-description.js';

test('shows before and after values and excludes private fields from audit details', () => {
  const entry = {
    entity_type: 'product',
    action: 'update',
    old_value: JSON.stringify({ name: 'Tea', price: 50 }),
    new_value: JSON.stringify({ name: 'Tea', price: 75, password: 'private' }),
  };
  const details = auditDetails(entry, 'Rs');
  expect(details.changes).toEqual([{ label: 'Selling price', before: 'Rs 50.00', after: 'Rs 75.00' }]);
  expect(JSON.stringify(details)).not.toContain('private');
  expect(auditDetails({ ...entry, old_value: '{' }, 'Rs').changes[0].before).toBe('Not recorded');
  const customer = auditDetails(
    { ...entry, entity_type: 'customer', new_value: '{"phone":"private"}' },
    'Rs',
  );
  expect(JSON.stringify(customer)).not.toContain('"private"');
});

test('only admins can open receipt details and payment breakdowns', async () => {
  const app = await bootApp({ saleTills: [1] });
  try {
    await app.client.login();
    const post = (url, body) => app.client.request(url, { method: 'POST', body: JSON.stringify(body) });
    const result = await post('/api/new', {
      total: 90,
      paid: 90,
      status: 1,
      customer_name: 'Private customer',
      items: [{ name: 'Tea', quantity: 2, price: 45 }],
      payment_breakdown: [
        { method: 'cash', amount: 40, tendered: 50 },
        { method: 'card', amount: 50 },
      ],
    });
    expect(result.status).toBe(200);
    const logs = await app.client.request('/api/audit-log');
    const id = logs.data.logs.find((l) => l.action === 'sale').id;
    const path = '/api/audit-log/' + id;
    const { data } = await app.client.request(path);
    expect(data.items[0]).toMatchObject({ name: 'Tea', quantity: '2', price: 'Rs 45.00' });
    expect(data.payments).toEqual([
      { method: 'Cash', amount: 'Rs 40.00', tendered: 'Rs 50.00' },
      { method: 'Card', amount: 'Rs 50.00' },
    ]);
    expect(data.facts).toContainEqual({ label: 'Drawer balance after', value: 'Rs 140.00' });
    expect(JSON.stringify(data)).not.toContain('Private customer');
    expect((await app.client.request('/api/audit-log/99999')).status).toBe(404);
    await post('/api/users/post', {
      username: 'staff',
      password: 'staff',
      fullname: 'Staff',
      role: 'Cashier',
    });
    await app.client.login('staff', 'staff');
    expect((await app.client.request(path)).status).toBe(403);
  } finally {
    await app.close();
    getDb().close();
    app.cleanup();
  }
});
