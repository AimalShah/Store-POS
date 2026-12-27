// Only explicitly listed fields may cross the audit API boundary.
function snapshot(raw) {
  try {
    const object = JSON.parse(raw);
    return object && typeof object === 'object' ? object : {};
  } catch {
    return {};
  }
}

export function describeAudit(row, symbol = 'Rs') {
  const before = snapshot(row.old_value);
  const after = snapshot(row.new_value);
  const data = { ...before, ...after };
  const money = (n) => symbol + ' ' + Number(n).toFixed(2);
  const order = data.ref_number || 'record ' + row.entity_id;
  const suffix = [data.till && 'Till ' + data.till, typeof data.reason === 'string' && data.reason]
    .filter(Boolean)
    .join(' · ');
  if (row.entity_type === 'stock_entry' && data.ingredient) {
    const verb = { restock: 'Restocked', usage: 'Used', wastage: 'Discarded' }[data.type] || 'Recorded';
    return verb + ' ' + data.quantity + ' of ' + data.ingredient;
  }
  if (row.entity_type === 'settings' && data.reset) return 'Reset shop data after backup';
  const cash = data.cash;
  const effect =
    cash == null
      ? ''
      : cash === 0
        ? 'No cash change'
        : (cash > 0 ? '+' : '−') + money(Math.abs(cash)) + ' cash';
  let text;
  switch (row.action) {
    case 'open':
      text = 'Opened drawer with ' + money(cash);
      break;
    case 'close': {
      const delta = data.variance;
      text =
        'Counted ' +
        money(data.counted) +
        ' against ' +
        money(data.balance) +
        ' expected · ' +
        (delta ? money(Math.abs(delta)) + (delta > 0 ? ' short' : ' extra') : 'Exact match');
      break;
    }
    case 'sale':
      text = 'Completed ' + order + ' for ' + money(data.total);
      break;
    case 'refund':
      text = 'Refunded ' + money(data.total) + ' for ' + order;
      break;
    case 'void':
      text = 'Cancelled ' + order + (cash == null ? ' · Cash return unrecorded' : '');
      break;
    case 'deposit':
      text = 'Added cash to drawer';
      break;
    case 'withdrawal':
      text = 'Removed cash from drawer';
      break;
    case 'expense':
      text = 'Recorded drawer expense';
      break;
    default: {
      const item = ['product', 'category', 'ingredient'].includes(row.entity_type) ? data.name : null;
      const subject =
        row.entity_type === 'transaction'
          ? order
          : item || row.entity_type.replaceAll('_', ' ') + ' #' + row.entity_id;
      const verb = { create: 'Added', update: 'Updated', delete: 'Deleted' }[row.action] || 'Changed';
      const changes = [];
      if (row.action === 'update') {
        for (const field of [
          'price',
          'cost',
          'role',
          'quantity',
          'percentage',
          'hot',
          'unit',
          'charge_tax',
        ]) {
          if (after[field] == null || after[field] === before[field]) continue;
          const display = (v) => (['price', 'cost'].includes(field) ? money(v) : String(v));
          const label = field.replaceAll('_', ' ');
          changes.push(
            before[field] == null
              ? label + ' now ' + display(after[field]) + ' (previous value unavailable)'
              : label + ' from ' + display(before[field]) + ' to ' + display(after[field]),
          );
        }
      }
      text = [verb + ' ' + subject, ...changes].join(' · ');
    }
  }
  return [text, suffix, effect].filter(Boolean).join(' · ');
}

const fields = {
  transaction: {
    ref_number: 'Invoice',
    fulfillment: 'Fulfillment',
    subtotal: 'Subtotal',
    discount: 'Discount',
    tax: 'Tax',
    total: 'Order total',
    change: 'Change given',
  },
  drawer_session: { counted: 'Counted cash', variance: 'Difference' },
  product: {
    name: 'Product',
    category: 'Category',
    price: 'Selling price',
    cost: 'Cost',
    hot: 'Featured',
    quantity: 'Quantity',
  },
  ingredient: { name: 'Ingredient', unit: 'Unit', cost_per_unit: 'Cost per unit' },
  stock_entry: {
    ingredient: 'Ingredient',
    type: 'Movement',
    quantity: 'Quantity',
    unit_cost: 'Unit cost',
    note: 'Note',
  },
  category: { name: 'Category' },
  user: { fullname: 'Team member', role: 'Role', locale: 'Language' },
  settings: {
    store: 'Store',
    symbol: 'Currency',
    percentage: 'Tax rate',
    charge_tax: 'Charge tax',
    footer: 'Receipt footer',
    till: 'Till',
  },
};
const currencyFields = new Set([
  'cash',
  'balance',
  'subtotal',
  'discount',
  'tax',
  'total',
  'change',
  'counted',
  'cost',
  'price',
  'cost_per_unit',
  'unit_cost',
]);
function list(raw) {
  try {
    const items = JSON.parse(raw);
    return Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
  } catch {
    return [];
  }
}

export function auditDetails(row, symbol, sale) {
  const before = snapshot(row.old_value);
  const after = snapshot(row.new_value);
  const data = { ...sale, ...before, ...after };
  const money = (n) => (Number.isFinite(Number(n)) ? symbol + ' ' + Number(n).toFixed(2) : 'Unavailable');
  const format = (key, value) => {
    if (value == null || typeof value === 'object') return 'Not recorded';
    if (key === 'variance')
      return value === 0 ? 'Exact match' : money(Math.abs(value)) + (value > 0 ? ' short' : ' extra');
    if (currencyFields.has(key)) return money(value);
    if (['hot', 'charge_tax'].includes(key)) return value ? 'Yes' : 'No';
    if (key === 'percentage') return value + '%';
    return String(value) || 'Empty';
  };
  const labels = { ...fields[row.entity_type] };
  if (['transaction', 'drawer_session'].includes(row.entity_type)) {
    Object.assign(labels, {
      till: 'Till',
      session_id: 'Drawer session',
      cash: 'Cash movement',
      balance: row.action === 'close' ? 'Expected cash' : 'Drawer balance after',
      reason: 'Reason',
    });
  }
  const facts = [];
  const changes = [];
  for (const [key, label] of Object.entries(labels)) {
    if (data[key] == null && before[key] == null) continue;
    if (row.action === 'update' && Object.hasOwn(after, key) && before[key] !== after[key]) {
      changes.push({ label, before: format(key, before[key]), after: format(key, after[key]) });
    } else if (data[key] !== '' && data[key] != null) facts.push({ label, value: format(key, data[key]) });
  }
  if (row.entity_type === 'customer') {
    for (const key of ['name', 'email', 'phone', 'address']) {
      if (before[key] !== after[key]) facts.push({ label: key, value: 'Private details hidden' });
    }
  }
  if (row.entity_type !== 'transaction') return { facts, changes, items: [], payments: [] };
  const items = list(data.items_json).map((item) => ({
    name: typeof item.name === 'string' ? item.name : 'Item',
    quantity: format('quantity', item.quantity),
    price: money(item.price),
    options: [item.selectedVariants, item.selectedModifiers].flatMap((options) =>
      Array.isArray(options) ? options.map((o) => o?.name).filter((n) => typeof n === 'string') : [],
    ),
  }));
  const payments = list(data.payment_breakdown_json).map((p) => ({
    method: { cash: 'Cash', card: 'Card', mobile: 'Mobile' }[p.method] || 'Other',
    amount: money(p.amount),
    tendered: p.tendered != null ? money(p.tendered) : undefined,
  }));
  if (!payments.length && data.payment_type && data.status !== 0 && data.total != null) {
    payments.push({
      method: ['', 'Cash', 'Card', 'Mobile'][data.payment_type] || 'Other',
      amount: money(data.total),
    });
  }
  return { facts, changes, items, payments };
}
