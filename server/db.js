import { describeAudit } from './lib/audit-description.js';
import { migrateLedger } from './lib/ledger.js';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import logger from './logger.js';

const SCHEMA_VERSION = 1;

let db = null;
let dbPath = null;
let uploadsPath = null;

export function getDb() {
  if (!db) throw new Error('Database not initialized');
  return db;
}

export function getDbPath() {
  return dbPath;
}

export function getUploadsPath() {
  if (!uploadsPath) throw new Error('Uploads path not initialized');
  return uploadsPath;
}

export function setUploadsPath(path) {
  uploadsPath = path;
}

export async function initDatabase(filePath) {
  dbPath = filePath;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  db = new Database(filePath);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='transactions'").get()
      && !db.prepare("SELECT 1 FROM sqlite_master WHERE name='drawer_events'").get()) {
    const backupPath = filePath + '.before-ledger-' + Date.now() + '.sqlite';
    await db.backup(backupPath);
    const snapshot = new Database(backupPath, { readonly: true });
    try {
      if (snapshot.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Backup verification failed');
    } finally { snapshot.close(); }
    logger.info({ backupPath }, 'Verified pre-upgrade backup');
  }
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');

  logger.debug('Starting db.exec() for schema creation');
  
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      pin TEXT NOT NULL DEFAULT '',
      fullname TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'Cashier',
      status TEXT NOT NULL DEFAULT '',
      force_password_change INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      locale TEXT NOT NULL DEFAULT 'en'
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      icon TEXT NOT NULL DEFAULT 'Utensils',
      color TEXT NOT NULL DEFAULT 'gray'
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      category TEXT NOT NULL DEFAULT '',
      category_id INTEGER,
      quantity INTEGER NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      low_stock_threshold INTEGER NOT NULL DEFAULT 10,
      img TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      type TEXT NOT NULL, -- 'sale', 'restock', 'wastage', 'adjustment'
      quantity_change INTEGER NOT NULL, -- negative for deduction, positive for addition
      quantity_after INTEGER NOT NULL,
      reason TEXT,
      reference_id INTEGER, -- transaction id for sales
      reference_type TEXT, -- 'transaction', 'manual'
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at);

    CREATE TABLE IF NOT EXISTS product_components (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_product_id INTEGER NOT NULL,
      component_product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (parent_product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (component_product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_product_components_parent ON product_components(parent_product_id);

    CREATE TABLE IF NOT EXISTS product_sizes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_product_sizes_product ON product_sizes(product_id);

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      app TEXT NOT NULL DEFAULT 'Standalone Point of Sale',
      store TEXT NOT NULL DEFAULT '',
      address_one TEXT NOT NULL DEFAULT '',
      address_two TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      tax TEXT NOT NULL DEFAULT '',
      symbol TEXT NOT NULL DEFAULT 'Rs',
      percentage REAL NOT NULL DEFAULT 0,
      charge_tax INTEGER NOT NULL DEFAULT 0,
      footer TEXT NOT NULL DEFAULT '',
      img TEXT NOT NULL DEFAULT '',
      till INTEGER NOT NULL DEFAULT 1,
      server_ip TEXT NOT NULL DEFAULT '',
      first_run INTEGER NOT NULL DEFAULT 1,
      jwt_secret TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS media_library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL DEFAULT 'upload',
      pexels_id INTEGER,
      photographer TEXT NOT NULL DEFAULT '',
      alt TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS printer_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      interface TEXT NOT NULL DEFAULT '', -- '', 'usb', 'network'
      usb_device TEXT NOT NULL DEFAULT '',
      network_host TEXT NOT NULL DEFAULT '',
      network_port INTEGER NOT NULL DEFAULT 9100,
      width INTEGER NOT NULL DEFAULT 58, -- 58 or 80
      kot_interface TEXT NOT NULL DEFAULT '',
      kot_usb_device TEXT NOT NULL DEFAULT '',
      kot_network_host TEXT NOT NULL DEFAULT '',
      kot_network_port INTEGER NOT NULL DEFAULT 9100,
      kot_width INTEGER NOT NULL DEFAULT 58,
      auto_print_kot INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_number TEXT NOT NULL DEFAULT '',
      customer TEXT NOT NULL DEFAULT '0',
      customer_name TEXT NOT NULL DEFAULT '',
      status INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      till INTEGER NOT NULL DEFAULT 1,
      discount REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      tax REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      paid REAL NOT NULL DEFAULT 0,
      change REAL NOT NULL DEFAULT 0,
      payment_type INTEGER NOT NULL DEFAULT 1,
      payment_breakdown_json TEXT NOT NULL DEFAULT '[]',
      items_json TEXT NOT NULL DEFAULT '[]',
      date TEXT NOT NULL,
      shift_id INTEGER
    );

    CREATE TRIGGER IF NOT EXISTS prevent_sale_deletion
    BEFORE DELETE ON transactions
    WHEN OLD.status IS NOT 0
    BEGIN
      SELECT RAISE(ABORT, 'Only held orders can be deleted');
    END;

    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      till INTEGER NOT NULL DEFAULT 1,
      float_amount REAL NOT NULL DEFAULT 0,
      counted_cash REAL,
      status TEXT NOT NULL DEFAULT 'open', -- 'open', 'closed'
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      x_report_json TEXT,
      z_report_json TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_shifts_user ON shifts(user_id);
    CREATE INDEX IF NOT EXISTS idx_shifts_status ON shifts(status);
    CREATE INDEX IF NOT EXISTS idx_shifts_till ON shifts(till);

    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
    CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_till ON transactions(till);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);

    CREATE TABLE IF NOT EXISTS ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      unit TEXT NOT NULL,
      cost_per_unit REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ingredient_id INTEGER NOT NULL,
      type TEXT NOT NULL, -- 'restock' | 'usage' | 'wastage'
      quantity REAL NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_stock_entries_ingredient ON stock_entries(ingredient_id);
    CREATE INDEX IF NOT EXISTS idx_stock_entries_created ON stock_entries(created_at);

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL, -- 'create', 'update', 'delete', 'void'
      entity_type TEXT NOT NULL, -- 'transaction', 'product', 'customer', 'user', 'settings', 'category', 'shift', 'drawer_session'
      entity_id INTEGER,
      old_value TEXT, -- JSON snapshot before change
      new_value TEXT, -- JSON snapshot after change
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_audit_log_user ON audit_log(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);
  `);

logger.debug('db.exec() completed successfully');
   
  // Migration: add payment_breakdown_json column if it doesn't exist
  try {
    const cols = db.prepare("PRAGMA table_info(transactions)").all();
    if (!cols.some((c) => c.name === 'payment_breakdown_json')) {
      db.prepare("ALTER TABLE transactions ADD COLUMN payment_breakdown_json TEXT NOT NULL DEFAULT '[]'").run();
    }
  } catch {
    /* ignore */
  }

  // Migration: add icon and color columns to categories if they don't exist
  try {
    const cols = db.prepare('PRAGMA table_info(categories)').all();
    if (!cols.some((c) => c.name === 'icon')) {
      db.prepare("ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT 'Utensils'").run();
    }
    if (!cols.some((c) => c.name === 'color')) {
      db.prepare("ALTER TABLE categories ADD COLUMN color TEXT NOT NULL DEFAULT 'gray'").run();
    }
  } catch {
    /* ignore */
  }

  // Migration: add low_stock_threshold column to products if it doesn't exist
  try {
    const cols = db.prepare("PRAGMA table_info(products)").all();
    if (!cols.some((c) => c.name === 'low_stock_threshold')) {
      db.prepare("ALTER TABLE products ADD COLUMN low_stock_threshold INTEGER NOT NULL DEFAULT 10").run();
    }
    if (!cols.some((c) => c.name === 'stock')) {
      db.prepare("ALTER TABLE products ADD COLUMN stock INTEGER NOT NULL DEFAULT 0").run();
    }
    if (!cols.some((c) => c.name === 'cost')) {
      db.prepare("ALTER TABLE products ADD COLUMN cost REAL NOT NULL DEFAULT 0").run();
    }
    if (!cols.some((c) => c.name === 'variants_json')) {
      db.prepare("ALTER TABLE products ADD COLUMN variants_json TEXT NOT NULL DEFAULT '[]'").run();
    }
    if (!cols.some((c) => c.name === 'modifiers_json')) {
      db.prepare("ALTER TABLE products ADD COLUMN modifiers_json TEXT NOT NULL DEFAULT '[]'").run();
    }
    if (!cols.some((c) => c.name === 'hot')) {
      db.prepare("ALTER TABLE products ADD COLUMN hot INTEGER NOT NULL DEFAULT 0").run();
    }
  } catch {
    /* ignore */
  }

  // Migration: add fulfillment + delivery columns to transactions if missing
  try {
    const txCols = db.prepare('PRAGMA table_info(transactions)').all();
    const addTxCol = (name, def) => {
      if (!txCols.some((c) => c.name === name)) {
        db.prepare(`ALTER TABLE transactions ADD COLUMN ${name} ${def}`).run();
      }
    };
    addTxCol('fulfillment', "TEXT NOT NULL DEFAULT 'takeaway'");
    addTxCol('delivery_name', "TEXT NOT NULL DEFAULT ''");
    addTxCol('delivery_contact', "TEXT NOT NULL DEFAULT ''");
    addTxCol('delivery_address', "TEXT NOT NULL DEFAULT ''");
  } catch {
    /* ignore */
  }

  // Migration: create stock_movements table if it doesn't exist
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='stock_movements'").all();
    if (tables.length === 0) {
      db.exec(`
        CREATE TABLE stock_movements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER NOT NULL,
          type TEXT NOT NULL,
          quantity_change INTEGER NOT NULL,
          quantity_after INTEGER NOT NULL,
          reason TEXT,
          reference_id INTEGER,
          reference_type TEXT,
          user_id INTEGER NOT NULL DEFAULT 0,
          user_name TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );
        CREATE INDEX idx_stock_movements_product ON stock_movements(product_id);
        CREATE INDEX idx_stock_movements_created ON stock_movements(created_at);
      `);
    }
  } catch {
    /* ignore */
  }

  // Migration: create shifts table if it doesn't exist
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shifts'").all();
    if (tables.length === 0) {
      db.exec(`
        CREATE TABLE shifts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL DEFAULT 0,
          user_name TEXT NOT NULL DEFAULT '',
          till INTEGER NOT NULL DEFAULT 1,
          float_amount REAL NOT NULL DEFAULT 0,
          running_balance REAL NOT NULL DEFAULT 0,
          counted_cash REAL,
          status TEXT NOT NULL DEFAULT 'open',
          opened_at TEXT NOT NULL,
          closed_at TEXT,
          x_report_json TEXT,
          z_report_json TEXT,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX idx_shifts_user ON shifts(user_id);
        CREATE INDEX idx_shifts_status ON shifts(status);
        CREATE INDEX idx_shifts_till ON shifts(till);
      `);
    }
  } catch {
    /* ignore */
  }

  // Migration: create drawer sessions table if it doesn't exist
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='drawer_sessions'").all();
    if (tables.length === 0) {
      db.exec(`
        CREATE TABLE drawer_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL DEFAULT 0,
          user_name TEXT NOT NULL DEFAULT '',
          till INTEGER NOT NULL DEFAULT 1,
          float_amount REAL NOT NULL DEFAULT 0,
          counted_cash REAL,
          variance REAL,
          status TEXT NOT NULL DEFAULT 'open',
          opened_at TEXT NOT NULL,
          closed_at TEXT
        );
        CREATE INDEX idx_drawer_sessions_till ON drawer_sessions(till);
      `);
    }
  } catch {
    /* ignore */
  }

  // Migration: add user_id and user_name columns to drawer_sessions if missing
  try {
    const cols = db.prepare("PRAGMA table_info(drawer_sessions)").all();
    if (!cols.some((c) => c.name === 'user_id')) {
      db.prepare("ALTER TABLE drawer_sessions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 0").run();
    }
    if (!cols.some((c) => c.name === 'user_name')) {
      db.prepare("ALTER TABLE drawer_sessions ADD COLUMN user_name TEXT NOT NULL DEFAULT ''").run();
    }
    if (!cols.some((c) => c.name === 'running_balance')) {
      db.prepare('ALTER TABLE drawer_sessions ADD COLUMN running_balance REAL NOT NULL DEFAULT 0').run();
      db.prepare('UPDATE drawer_sessions SET running_balance = float_amount').run();
    }
  } catch {
    /* ignore */
  }

  migrateLedger(db);
  const printerColumns = db.pragma('table_info(printer_settings)');
  for (const name of ['receipt_ascii','kot_ascii']) {
    if (!printerColumns.some(c=>c.name===name)) db.exec('ALTER TABLE printer_settings ADD COLUMN '+name+' INTEGER NOT NULL DEFAULT 1');
  }

  // Migration: add cost column to product_sizes if it was created by an older
  // schema without it (per-size cost rides these rows since ADR-0003).
  try {
    const sizeCols = db.prepare('PRAGMA table_info(product_sizes)').all();
    if (sizeCols.length > 0 && !sizeCols.some((c) => c.name === 'cost')) {
      logger.info('Adding cost column to product_sizes table');
      db.exec('ALTER TABLE product_sizes ADD COLUMN cost REAL NOT NULL DEFAULT 0');
    }
  } catch {
    /* ignore */
  }

  // Migration: add shift_id column to transactions if it doesn't exist
  try {
    const cols = db.prepare("PRAGMA table_info(transactions)").all();
    if (!cols.some((c) => c.name === 'shift_id')) {
      db.prepare("ALTER TABLE transactions ADD COLUMN shift_id INTEGER").run();
      db.prepare("CREATE INDEX IF NOT EXISTS idx_transactions_shift ON transactions(shift_id)").run();
    }
  } catch {
    /* ignore */
  }

  // Migration: create ingredient ledger tables if they don't exist (ADR-0005)
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ingredients'").all();
    if (tables.length === 0) {
      db.exec(`
        CREATE TABLE ingredients (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          unit TEXT NOT NULL,
          cost_per_unit REAL NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE stock_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ingredient_id INTEGER NOT NULL,
          type TEXT NOT NULL,
          quantity REAL NOT NULL,
          unit_cost REAL NOT NULL DEFAULT 0,
          note TEXT NOT NULL DEFAULT '',
          user_id INTEGER NOT NULL DEFAULT 0,
          user_name TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE
        );
        CREATE INDEX idx_stock_entries_ingredient ON stock_entries(ingredient_id);
        CREATE INDEX idx_stock_entries_created ON stock_entries(created_at);
      `);
    }
  } catch {
    /* ignore */
  }

  // Migration: create printer_settings table if it doesn't exist
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='printer_settings'").all();
    if (tables.length === 0) {
      db.exec(`
        CREATE TABLE printer_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          interface TEXT NOT NULL DEFAULT '',
          usb_device TEXT NOT NULL DEFAULT '',
          network_host TEXT NOT NULL DEFAULT '',
          network_port INTEGER NOT NULL DEFAULT 9100,
          width INTEGER NOT NULL DEFAULT 58,
          kot_interface TEXT NOT NULL DEFAULT '',
          kot_usb_device TEXT NOT NULL DEFAULT '',
          kot_network_host TEXT NOT NULL DEFAULT '',
          kot_network_port INTEGER NOT NULL DEFAULT 9100,
          kot_width INTEGER NOT NULL DEFAULT 58,
          auto_print_kot INTEGER NOT NULL DEFAULT 0
        );
      `);
    }
  } catch {
    /* ignore */
  }

  // Migration: add category_id column to products and populate from category name
  try {
    const productCols = db.prepare("PRAGMA table_info(products)").all();
    if (!productCols.some((c) => c.name === 'category_id')) {
      db.prepare("ALTER TABLE products ADD COLUMN category_id INTEGER").run();
      db.prepare("CREATE INDEX IF NOT EXISTS idx_products_category_id ON products(category_id)").run();
      
      // Add FK constraint (requires recreating table in SQLite, but we can add index)
      // Populate category_id from existing category name references
      const products = db.prepare("SELECT id, category FROM products WHERE category != ''").all();
      for (const p of products) {
        const cat = db.prepare("SELECT id FROM categories WHERE name = ?").get(p.category);
        if (cat) {
          db.prepare("UPDATE products SET category_id = ? WHERE id = ?").run(cat.id, p.id);
        }
      }
    }
  } catch {
    /* ignore */
  }

  // Migration: add UNIQUE constraint on categories.name if not exists (requires table rebuild in SQLite)
  // SQLite doesn't support ADD CONSTRAINT UNIQUE on existing column easily
  // We handle deduplication at application level
  
  // Migration: deduplicate categories (keep oldest by id, reassign products)
  try {
    const dupNames = db.prepare(
      `SELECT name FROM categories GROUP BY name HAVING COUNT(*) > 1`
    ).all();
    for (const { name } of dupNames) {
      const duplicates = db
        .prepare(`SELECT id FROM categories WHERE name = ? ORDER BY id ASC`)
        .all(name);
      const keepId = duplicates[0].id;
      const removeIds = duplicates.slice(1).map((d) => d.id);
      // Reassign products from duplicates to the kept category
      for (const removeId of removeIds) {
        db.prepare('UPDATE products SET category_id = ? WHERE category_id = ?').run(keepId, removeId);
        // Also update legacy category name field
        db.prepare('UPDATE products SET category = ? WHERE category_id = ?').run(name, keepId);
      }
      // Delete duplicate categories
      for (const removeId of removeIds) {
        db.prepare('DELETE FROM categories WHERE id = ?').run(removeId);
      }
    }
  } catch {
    /* ignore */
  }

  const versionRow = db.prepare('SELECT version FROM schema_version WHERE id = 1').get();
  if (!versionRow) {
    db.prepare('INSERT INTO schema_version (id, version) VALUES (1, ?)').run(SCHEMA_VERSION);
    logger.info({ filePath, schemaVersion: SCHEMA_VERSION }, 'Fresh database created');
  } else if (versionRow.version !== SCHEMA_VERSION) {
    logger.warn(
      { dbVersion: versionRow.version, appVersion: SCHEMA_VERSION },
      'Schema version mismatch'
    );
  }

  const cols = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  if (!cols.includes('force_password_change')) {
    logger.info('Adding force_password_change column to users table');
    db.exec('ALTER TABLE users ADD COLUMN force_password_change INTEGER NOT NULL DEFAULT 0');
  }

  // Migration: money columns for the stock ledger (what you paid / what it is worth)
  try {
    const ingCols = db.prepare('PRAGMA table_info(ingredients)').all();
    if (ingCols.length > 0 && !ingCols.some((c) => c.name === 'cost_per_unit')) {
      logger.info('Adding cost_per_unit column to ingredients table');
      db.exec('ALTER TABLE ingredients ADD COLUMN cost_per_unit REAL NOT NULL DEFAULT 0');
    }
    const seCols = db.prepare('PRAGMA table_info(stock_entries)').all();
    if (seCols.length > 0 && !seCols.some((c) => c.name === 'unit_cost')) {
      logger.info('Adding unit_cost column to stock_entries table');
      db.exec('ALTER TABLE stock_entries ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0');
    }
  } catch {
    /* ignore */
  }

  // Migration: proper last-login data instead of 'Logged In_<timestamp>' in status.
  if (!cols.includes('last_login_at')) {
    logger.info('Adding last_login_at column to users table');
    db.exec('ALTER TABLE users ADD COLUMN last_login_at TEXT');
  }

  if (!cols.includes('locale')) {
    logger.info('Adding locale column to users table');
    db.exec("ALTER TABLE users ADD COLUMN locale TEXT NOT NULL DEFAULT 'en'");
  }

  // Migration: replace flat permission booleans with a single Role (ADR-0006).
  // Existing users migrate sensibly: team/settings managers become Admin,
  // anyone with menu/till access becomes Manager, everyone else Cashier.
  if (!cols.includes('role')) {
    logger.info('Adding role column to users table and migrating permission booleans');
    db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'Cashier'");
    db.prepare("UPDATE users SET role = 'Admin' WHERE id = 1").run();
    db.prepare(
      "UPDATE users SET role = 'Admin' WHERE perm_users = 1 OR perm_settings = 1"
    ).run();
    db.prepare(
      "UPDATE users SET role = 'Manager' WHERE role = 'Cashier' AND (perm_products = 1 OR perm_categories = 1 OR perm_transactions = 1)"
    ).run();
  }

  const settingsCols = db.prepare("PRAGMA table_info(settings)").all().map((c) => c.name);
  if (!settingsCols.includes('jwt_secret')) {
    logger.info('Adding jwt_secret column to settings table');
    db.exec('ALTER TABLE settings ADD COLUMN jwt_secret TEXT NOT NULL DEFAULT ""');
  }

  seedDefaults();
  return db;
}

function seedDefaults() {
  const admin = db.prepare('SELECT id FROM users WHERE id = 1').get();
  if (!admin) {
    const hash = bcrypt.hashSync('admin', 10);
    db.prepare(
      `INSERT INTO users (id, username, password, fullname, role, force_password_change)
       VALUES (1, 'admin', ?, 'Administrator', 'Admin', 1)`
    ).run(hash);
  } else {
    // The default admin account always holds the Admin role.
    db.prepare("UPDATE users SET role = 'Admin' WHERE id = 1").run();
    // Ensure existing admin has force_password_change flag set
    db.prepare("UPDATE users SET force_password_change = 1 WHERE id = 1 AND username = 'admin'").run();
  }

  const settings = db.prepare('SELECT id, jwt_secret FROM settings WHERE id = 1').get();
  if (!settings) {
    db.prepare(
      `INSERT INTO settings (id, app, store, symbol, percentage, charge_tax, till)
       VALUES (1, 'Standalone Point of Sale', 'My Store', 'Rs', 0, 0, 1)`
    ).run();
  }

  // Generate and store JWT secret if not present
  const currentSettings = db.prepare('SELECT jwt_secret FROM settings WHERE id = 1').get();
  if (!currentSettings.jwt_secret) {
    const jwtSecret = crypto.randomBytes(32).toString('hex');
    db.prepare('UPDATE settings SET jwt_secret = ? WHERE id = 1').run(jwtSecret);
    logger.info('Generated new JWT secret');
  }

  // Migrate any legacy '$' currency symbol to PKR (Rs).
  db.prepare(`UPDATE settings SET symbol = 'Rs' WHERE symbol = '$' OR symbol IS NULL`).run();

  const walkIn = db.prepare("SELECT id FROM customers WHERE name = 'Walk-in Customer'").get();
  if (!walkIn) {
    db.prepare(
      `INSERT INTO customers (name, phone, email, address) VALUES ('Walk-in Customer', '', '', '')`
    ).run();
  }

  const printerSettings = db.prepare('SELECT id FROM printer_settings WHERE id = 1').get();
  if (!printerSettings) {
    db.prepare(`INSERT INTO printer_settings (id) VALUES (1)`).run();
  }
}

export function mapUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    username: row.username,
    fullname: row.fullname,
    has_pin: !!row.pin,
    role: row.role || 'Cashier',
    force_password_change: !!row.force_password_change,
    status: row.status,
    lastLoginAt: row.last_login_at || null,
    locale: row.locale || 'en',
  };
}

export function mapProduct(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    price: row.price,
    cost: row.cost || 0,
    category: row.category,
    category_id: row.category_id,
    img: row.img,
    components: [],
  };
}

export function mapCategory(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    icon: row.icon || 'Utensils',
    color: row.color || 'gray',
  };
}

export function mapCustomer(row) {
  if (!row) return null;
  return {
    _id: String(row.id),
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
  };
}

export function mapTransaction(row) {
  if (!row) return null;
  let items = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  let payment_breakdown = [];
  try {
    payment_breakdown = JSON.parse(row.payment_breakdown_json || '[]');
  } catch {
    payment_breakdown = [];
  }
  return {
    _id: row.id,
    id: row.id,
    ref_number: row.ref_number,
    refund_staff: row.refund_staff, reversed_at: row.reversed_at, refunded: row.refunded, reversed_by: row.reversed_by, reversal_till: row.reversal_till,
    customer: row.customer,
    customer_name: row.customer_name,
    status: row.status,
    user_id: row.user_id,
    user: row.user_name,
    till: row.till,
    discount: row.discount,
    subtotal: row.subtotal,
    tax: row.tax,
    total: row.total,
    paid: row.paid,
    change: row.change,
    payment_type: row.payment_type,
    payment_breakdown: Array.isArray(payment_breakdown) ? payment_breakdown.filter(line=>line && typeof line.method==='string') : [],
    items,
    date: row.date,
    shift_id: row.shift_id,
    fulfillment: row.fulfillment,
    delivery_name: row.delivery_name,
    delivery_contact: row.delivery_contact,
    delivery_address: row.delivery_address,
  };
}

export function mapShift(row) {
  if (!row) return null;
  let xReport = null;
  let zReport = null;
  try {
    xReport = row.x_report_json ? JSON.parse(row.x_report_json) : null;
  } catch {
    logger.warn({ shiftId: row.id }, 'Corrupted x_report_json in shift');
  }
  try {
    zReport = row.z_report_json ? JSON.parse(row.z_report_json) : null;
  } catch {
    logger.warn({ shiftId: row.id }, 'Corrupted z_report_json in shift');
  }
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    till: row.till,
    floatAmount: row.float_amount,
    countedCash: row.counted_cash,
    status: row.status,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    xReport,
    zReport,
  };
}

export function mapSettings(row) {
  if (!row) return null;
  return {
    _id: 1,
    settings: {
      app: row.app,
      store: row.store,
      address_one: row.address_one,
      address_two: row.address_two,
      contact: row.contact,
      tax: row.tax,
      symbol: row.symbol,
      percentage: row.percentage,
      charge_tax: !!row.charge_tax,
      footer: row.footer,
      img: row.img,
      till: row.till,
    },
  };
}

export function mapPrinterSettings(row) {
  if (!row) return null;
  return {
    interface: row.interface || '',
    usbDevice: row.usb_device || '',
    networkHost: row.network_host || '',
    networkPort: row.network_port || 9100,
    width: row.width || 58,
    kotInterface: row.kot_interface || '',
    kotUsbDevice: row.kot_usb_device || '',
    kotNetworkHost: row.kot_network_host || '',
    kotNetworkPort: row.kot_network_port || 9100,
    kotWidth: row.kot_width || 58,
    receiptAscii: !!row.receipt_ascii, kotAscii: !!row.kot_ascii,
    autoPrintKot: !!row.auto_print_kot,
  };
}

export function auditLog(db, userId, userName, action, entityType, entityId, oldValue, newValue) {
  db.prepare(
    `INSERT INTO audit_log (user_id, user_name, action, entity_type, entity_id, old_value, new_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  ).run(userId, userName, action, entityType, entityId, 
    oldValue ? JSON.stringify(oldValue) : null, 
    newValue ? JSON.stringify(newValue) : null);
}

export function mapAuditLog(row,symbol) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    description: describeAudit(row,symbol),
    createdAt: row.created_at.includes('T') ? row.created_at : row.created_at.replace(' ','T')+'Z',
  };
}

export function loadJwtSecret() {
  const settings = db.prepare('SELECT jwt_secret FROM settings WHERE id = 1').get();
  if (!settings || !settings.jwt_secret) {
    throw new Error('JWT secret not found in database. Run setup first.');
  }
  return settings.jwt_secret;
}
