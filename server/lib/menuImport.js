// CSV menu import: validation + persistence.
//
// The renderer parses the CSV and posts raw string fields; this module is the
// single source of truth for validating them and writing Products / Sections /
// Variants (product_sizes). A Product carries EITHER a base price OR size
// prices — never both (ADR-0003) — so when sizes are present the base price
// mirrors the cheapest size and the base cost is cleared.

export const MAX_IMPORT_ROWS = 2000;

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'y', 'x']);

function parseMoney(value) {
  const s = String(value ?? '').trim();
  if (s === '') return { empty: true, value: 0 };
  // Tolerate currency symbols and thousands separators: "Rs 1,200.50" -> 1200.50
  const cleaned = s.replace(/[^0-9.\-]/g, '');
  const n = Number(cleaned);
  if (!cleaned || !Number.isFinite(n)) return { invalid: true };
  if (n < 0) return { invalid: true, negative: true };
  return { value: n };
}

// "Small:7:2.5|Large:11:4.5"  (name:price[:cost], separated by | or ;)
export function parseSizes(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { sizes: [] };
  const sizes = [];
  for (const part of text.split(/[|;]/)) {
    const bits = part.split(':').map((b) => b.trim());
    if (bits.every((b) => b === '')) continue;
    const [name, price, cost] = bits;
    if (!name) return { error: `Size "${part.trim()}" has no name` };
    const p = parseMoney(price);
    if (p.empty || p.invalid) return { error: `Size "${name}" needs a valid price (Name:price[:cost])` };
    const c = parseMoney(cost);
    if (c.invalid) return { error: `Size "${name}" has an invalid cost` };
    sizes.push({ name, price: p.value, cost: c.value || 0 });
  }
  const seen = new Set();
  for (const s of sizes) {
    const key = s.name.toLowerCase();
    if (seen.has(key)) return { error: `Duplicate size "${s.name}"` };
    seen.add(key);
  }
  return { sizes };
}

export function normalizeRow(raw, index) {
  const line = Number.isInteger(raw?.line) ? raw.line : index + 2;
  const fail = (message) => ({ error: { line, message } });

  const name = String(raw?.name ?? '').trim();
  if (!name) return fail('Name is required');
  if (name.length > 120) return fail('Name is longer than 120 characters');

  const parsedSizes = parseSizes(raw?.sizes);
  if (parsedSizes.error) return fail(parsedSizes.error);
  const sizes = parsedSizes.sizes;

  const price = parseMoney(raw?.price);
  const cost = parseMoney(raw?.cost);
  if (price.invalid) return fail(price.negative ? 'Price cannot be negative' : 'Price is not a number');
  if (cost.invalid) return fail(cost.negative ? 'Cost cannot be negative' : 'Cost is not a number');
  if (!sizes.length && price.empty) return fail('Price is required (or give sizes)');

  return {
    row: {
      line,
      name,
      price: sizes.length ? Math.min(...sizes.map((s) => s.price)) : price.value,
      cost: sizes.length ? 0 : cost.value,
      category: String(raw?.category ?? '').trim(),
      hot: TRUE_VALUES.has(String(raw?.hot ?? '').trim().toLowerCase()),
      sizes,
    },
  };
}

export function normalizeRows(rawRows) {
  const rows = [];
  const errors = [];
  rawRows.forEach((raw, i) => {
    const out = normalizeRow(raw, i);
    if (out.error) errors.push(out.error);
    else rows.push(out.row);
  });
  return { rows, errors };
}

/**
 * Apply validated rows inside one transaction.
 * mode 'skip'   — a product whose name already exists (case-insensitive) is left alone.
 * mode 'update' — price/cost/section/hot/sizes are overwritten; photo, components
 *                 and modifiers are preserved.
 * dryRun        — same counts, nothing written (the transaction is rolled back).
 */
export function applyMenuImport(db, rows, { mode = 'skip', dryRun = false, user = {}, audit } = {}) {
  const result = { created: 0, updated: 0, skipped: 0, sectionsCreated: 0 };

  const run = db.transaction(() => {
    const sections = new Map(
      db.prepare('SELECT id, name FROM categories').all().map((c) => [c.name.toLowerCase(), c])
    );
    const findProduct = db.prepare('SELECT * FROM products WHERE lower(name) = lower(?) ORDER BY id LIMIT 1');
    const insertSection = db.prepare('INSERT INTO categories (name) VALUES (?)');
    const insertProduct = db.prepare(
      `INSERT INTO products (name, price, cost, category, category_id, quantity, stock, img, variants_json, modifiers_json, hot)
       VALUES (?, ?, ?, ?, ?, 0, 0, '', '[]', '[]', ?)`
    );
    const updateProduct = db.prepare(
      'UPDATE products SET price = ?, cost = ?, category = ?, category_id = ?, hot = ? WHERE id = ?'
    );
    const clearSizes = db.prepare('DELETE FROM product_sizes WHERE product_id = ?');
    const insertSize = db.prepare(
      'INSERT INTO product_sizes (product_id, name, price, cost, position) VALUES (?, ?, ?, ?, ?)'
    );
    const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');

    const resolveSection = (name) => {
      if (!name) return null;
      const key = name.toLowerCase();
      let section = sections.get(key);
      if (!section) {
        const info = insertSection.run(name);
        section = { id: Number(info.lastInsertRowid), name };
        sections.set(key, section);
        result.sectionsCreated += 1;
      }
      return section;
    };

    const writeSizes = (productId, sizes) => {
      clearSizes.run(productId);
      sizes.forEach((s, i) => insertSize.run(productId, s.name, s.price, s.cost, i));
    };

    for (const row of rows) {
      const existing = findProduct.get(row.name);
      if (existing && mode !== 'update') {
        result.skipped += 1;
        continue;
      }
      // Blank Section on an update keeps the product's current Section.
      const section = resolveSection(row.category);
      if (existing) {
        const categoryName = section ? section.name : existing.category;
        const categoryId = section ? section.id : existing.category_id;
        updateProduct.run(row.price, row.cost, categoryName, categoryId, row.hot ? 1 : 0, existing.id);
        writeSizes(existing.id, row.sizes);
        result.updated += 1;
        audit?.(db, user.id || 0, user.fullname || 'Unknown', 'update', 'product', existing.id, existing, getProduct.get(existing.id));
      } else {
        const info = insertProduct.run(
          row.name,
          row.price,
          row.cost,
          section ? section.name : '',
          section ? section.id : null,
          row.hot ? 1 : 0
        );
        const id = Number(info.lastInsertRowid);
        writeSizes(id, row.sizes);
        result.created += 1;
        audit?.(db, user.id || 0, user.fullname || 'Unknown', 'create', 'product', id, null, getProduct.get(id));
      }
    }

    if (dryRun) throw new DryRunRollback();
  });

  try {
    run();
  } catch (err) {
    if (!(err instanceof DryRunRollback)) throw err;
  }
  return result;
}

class DryRunRollback extends Error {}
