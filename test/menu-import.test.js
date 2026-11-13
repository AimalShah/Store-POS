import { bootApp } from './helpers.js';

let app;
beforeEach(async () => {
  app = await bootApp();
  await app.client.login();
});
afterEach(async () => {
  await app.close();
  app.cleanup();
});

const importRows = (rows, extra = {}) =>
  app.client.request('/api/inventory/products/import', {
    method: 'POST',
    body: JSON.stringify({ rows, ...extra }),
  });

const products = async () => (await app.client.request('/api/inventory/products')).data;
const sections = async () => (await app.client.request('/api/categories/all')).data;

describe('POST /inventory/products/import', () => {
  test('creates products, sizes and missing Sections; reuses existing Sections case-insensitively', async () => {
    await app.client.request('/api/categories/category', {
      method: 'POST',
      body: JSON.stringify({ name: 'Drinks' }),
    });

    const { status, data } = await importRows([
      { name: 'Cola', price: '120', cost: '60', category: 'drinks' },
      { name: 'Zinger', price: '450', category: 'Burgers', hot: 'yes' },
      { name: 'Pizza', category: 'Pizzas', sizes: 'Small:700:250|Large:1100:450' },
    ]);

    expect(status).toBe(200);
    expect(data).toMatchObject({ created: 3, updated: 0, skipped: 0, sectionsCreated: 2, invalid: 0 });

    const list = await products();
    const cola = list.find((p) => p.name === 'Cola');
    expect(cola.category).toBe('Drinks');
    expect(cola.cost).toBe(60);
    expect(list.find((p) => p.name === 'Zinger').hot).toBe(true);

    const pizza = list.find((p) => p.name === 'Pizza');
    expect(pizza.sizes.map((s) => s.name)).toEqual(['Small', 'Large']);
    expect(pizza.price).toBe(700);

    expect((await sections()).map((s) => s.name).sort()).toEqual(['Burgers', 'Drinks', 'Pizzas']);
  });

  test('skip mode leaves existing products untouched; update mode overwrites price but keeps the photo', async () => {
    await app.createProduct('Cola', 2.5, 'Drinks');
    const before = (await products()).find((p) => p.name === 'Cola');

    const skip = await importRows([{ name: 'cola', price: '9' }], { mode: 'skip' });
    expect(skip.data).toMatchObject({ created: 0, skipped: 1 });
    expect((await products()).find((p) => p.name === 'Cola').price).toBe(2.5);

    const upd = await importRows([{ name: 'cola', price: '9' }], { mode: 'update' });
    expect(upd.data).toMatchObject({ updated: 1, created: 0 });
    const after = (await products()).find((p) => p.name === 'Cola');
    expect(after.id).toBe(before.id);
    expect(after.price).toBe(9);
    // Blank Section on update keeps the current one
    expect(after.category).toBe('Drinks');
  });

  test('dryRun reports counts but writes nothing, including no new Sections', async () => {
    const { data } = await importRows([{ name: 'Zinger', price: '450', category: 'Burgers' }], { dryRun: true });
    expect(data).toMatchObject({ dryRun: true, created: 1, sectionsCreated: 1 });
    expect(await products()).toHaveLength(0);
    expect(await sections()).toHaveLength(0);
  });

  test('imports valid rows and reports invalid ones by line', async () => {
    const { data } = await importRows([
      { line: 2, name: 'Cola', price: '120' },
      { line: 3, name: 'Bad', price: 'x' },
    ]);
    expect(data).toMatchObject({ created: 1, invalid: 1 });
    expect(data.errors[0].line).toBe(3);
  });

  test('rejects empty bodies and cashiers', async () => {
    expect((await importRows([])).status).toBe(400);

    await app.client.request('/api/users/post', {
      method: 'POST',
      body: JSON.stringify({ username: 'cash', password: 'cash1234', fullname: 'Cash', role: 'Cashier' }),
    });
    const cashier = await app.client.login('cash', 'cash1234').catch(() => null);
    if (cashier?.token) {
      expect((await importRows([{ name: 'X', price: '1' }])).status).toBe(403);
    }
  });
});
