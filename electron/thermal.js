import { invoiceDiscount, discountRate } from '../server/lib/discounts.js';
import { characterSet, printer as ThermalPrinter, types } from 'node-thermal-printer';
import { getDb } from '../server/db.js';
import { PrinterManager } from './printer/PrinterManager.js';
import { winSpoolDriver } from './printer/WinSpoolDriver.js';
import logger from '../server/logger.js';

const printerManager = new PrinterManager(process.platform === 'win32' ? winSpoolDriver : null);
const DEBUG_TAG = '[PRINTER-DEBUG-7f3c]';

const THERMAL_NAME_HINTS = [
  'pos', 'thermal', 'receipt', 'tm-', 'tm ', 'epson tm', 'star', 'xprinter',
  'xp-', 'zjiang', 'gprinter', 'rongta', 'citizen', 'bixolon', 'sewoo',
  '58mm', '80mm', 'ticket', 'kot', 'speedx', 'pos-80', 'pos80',
];

export function isLikelyThermalPrinterName(name) {
  const n = String(name || '').toLowerCase();
  return THERMAL_NAME_HINTS.some((hint) => n.includes(hint));
}

export function listSystemPrinters() {
  const printers = printerManager.getPrinters().map(p => ({
      ...p,
      likelyThermal: isLikelyThermalPrinterName(p.name),
  }));

  console.log(printerManager.getPrinters());

  logger.info({ count: printers.length, printers }, `${DEBUG_TAG} System printers listed`);
  return printers;
}

export function readPrinterConfig() {
  const row = getDb().prepare('SELECT * FROM printer_settings WHERE id = 1').get();
  if (!row) return null;
  return {
    receipt: {
      interface: row.interface || '',
      usbDevice: row.usb_device || '',
      networkHost: row.network_host || '',
      networkPort: row.network_port || 9100,
      ascii: row.receipt_ascii !== 0,
      width: row.width || 58,
    },
    kot: {
      interface: row.kot_interface || '',
      usbDevice: row.kot_usb_device || '',
      networkHost: row.kot_network_host || '',
      networkPort: row.kot_network_port || 9100,
      ascii: row.kot_ascii !== 0,
      width: row.kot_width || 58,
    },
    autoPrintKot: !!row.auto_print_kot,
  };
}

export function autoAssignReceiptPrinterIfEmpty(name) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM printer_settings WHERE id = 1').get();
  const alreadyConfigured = row && row.interface && (row.interface !== 'usb' || row.usb_device);
  if (alreadyConfigured) return false;
  if (row) {
    db.prepare(
      `UPDATE printer_settings SET interface = 'usb', usb_device = ? WHERE id = 1`
    ).run(name);
  } else {
    db.prepare(
      `INSERT INTO printer_settings (id, interface, usb_device) VALUES (1, 'usb', ?)`
    ).run(name);
  }
  return true;
}

export function interfaceUri(conf) {
  if (conf.interface === 'network') {
    return conf.networkHost ? `tcp://${conf.networkHost}:${conf.networkPort || 9100}` : '';
  }
  if (conf.interface === 'usb') {
    if (!conf.usbDevice) return '';
    if (process.platform === 'win32') return `printer:${conf.usbDevice}`;
    return conf.usbDevice;
  }
  return '';
}

export function makePrinter(conf) {
  const uri = interfaceUri(conf);
  if (!uri) {
    logger.warn({ interface: conf?.interface || '', hasUsbDevice: !!conf?.usbDevice, hasNetworkHost: !!conf?.networkHost },
      `${DEBUG_TAG} Printer configuration has no usable interface URI`);
    return null;
  }
  const options = {
    type: types.EPSON,
    interface: uri,
    width: conf.width === 80 ? 48 : 32,
    lineCharacter: '=',
    characterSet: 'PC437_USA',
  };
  if (conf.interface === 'usb' && process.platform === 'win32') {
    options.driver = winSpoolDriver;
  }
  logger.info({ interface: conf.interface, uri, width: options.width, usesWindowsSpooler: !!options.driver },
    `${DEBUG_TAG} Thermal printer client created`);
  const printer = new ThermalPrinter(options);
  if (conf.ascii !== false) {
    // Leave raster images and ESC/POS commands intact. Only transform visible text.
    const plain = value => {
      const text = String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
        .replace(/[─–—]/g,'-').replace(/[┌┐└┘]/g,'+').replace(/│/g,'|')
        .replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/\s/g,' ');
      if (/[^ -~]/.test(text)) throw new Error('Non-ASCII receipt text requires the formatted print path');
      return text;
    };
    const println = printer.println.bind(printer);
    const leftRight = printer.leftRight.bind(printer);
    printer.println = value => println(plain(value));
    printer.leftRight = (left,right) => leftRight(plain(left),plain(right));
  }
  return printer;
}

function money(n, symbol) {
  return `${symbol}${Number(n || 0).toFixed(2)}`;
}

function cap(value) {
  const s = String(value || '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function orderNumber(tx) {
  const m = String(tx.ref_number ?? '').match(/(\d+)\s*$/);
  return m ? m[1].padStart(3, '0') : String(tx.id ?? '');
}

function centered(printer, text) {
  printer.alignCenter();
  printer.println(text);
  printer.alignLeft();
}

// Mirrors src/components/Invoice.tsx (the on-screen bill): same blocks, same
// order, same labels, and the same four thin rules (above the table, under its
// header, above the totals, above the footer). No blank padding lines — raise
// SECTION_GAP to 1 if you ever want a blank line between blocks.
const SECTION_GAP = 0;
const QTY_W = 3;

// Solid single line (CP437 box-drawing char 0xC4 — adjacent cells touch, so it
// prints as one unbroken rule, unlike the '=' / '-' dotted drawLine()).
const RULE_CHAR = '\u2500';

function rule(printer, width) {
  printer.alignLeft();
  printer.println(RULE_CHAR.repeat(width));
}

function gap(printer) {
  for (let i = 0; i < SECTION_GAP; i++) printer.newLine();
}

function signedMoney(delta, symbol) {
  const d = Number(delta) || 0;
  if (d === 0) return '';
  return `${d > 0 ? '+' : '-'}${money(Math.abs(d), symbol)}`;
}

function centerCell(text, width) {
  const s = String(text);
  const left = Math.max(0, Math.floor((width - s.length) / 2));
  return (' '.repeat(left) + s).padEnd(width, ' ');
}

function wrapText(text, width) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (let word of words) {
    while (word.length > width) {
      if (line) {
        lines.push(line);
        line = '';
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

// One table row: Qty (centered) | Item (wrapped) | Amount (right-aligned).
function tableRow(printer, widths, qty, name, amount, indent = 0) {
  const { total, amount: amtW } = widths;
  const nameW = Math.max(4, total - QTY_W - 1 - amtW - 1 - indent);
  const lines = wrapText(name, nameW);
  lines.forEach((text, i) => {
    const qtyCell = i === 0 ? centerCell(qty, QTY_W) : ' '.repeat(QTY_W);
    const amtCell = i === 0 ? String(amount).padStart(amtW, ' ') : ' '.repeat(amtW);
    printer.println(`${qtyCell} ${' '.repeat(indent)}${text.padEnd(nameW, ' ')} ${amtCell}`.trimEnd());
  });
}

export async function writeReceipt(printer, tx, settings, { logoPath, logoBuffer } = {}) {
  const symbol = settings?.symbol || 'Rs';
  const isVoided = Number(tx.status) === 2;
  const items = Array.isArray(tx.items) ? tx.items : [];
  const totalWidth = typeof printer.getWidth === 'function' ? printer.getWidth() : 32;

  const row = (label, value, boldRow = false) => {
    if (boldRow) printer.bold(true);
    printer.leftRight(label, value);
    if (boldRow) printer.bold(false);
  };

  // Header: logo, store, address lines, contact
  if (logoBuffer || logoPath) {
    try {
      printer.alignCenter();
      // logoBuffer is the paper-sized, white-flattened PNG made by electron/logo.js;
      // logoPath is the raw-file fallback (PNG only, printed at native size).
      if (logoBuffer) await printer.printImageBuffer(logoBuffer);
      else await printer.printImage(logoPath);
    } catch (err) {
      logger.warn({ err: err.message, logoPath }, `${DEBUG_TAG} Store logo image skipped`);
    }
  }

  printer.alignCenter();
  printer.bold(true);
  printer.println(settings?.store || 'Store POS');
  printer.bold(false);
  if (settings?.address_one) printer.println(settings.address_one);
  if (settings?.address_two) printer.println(settings.address_two);
  if (settings?.contact) printer.println(settings.contact);

  gap(printer);

  // Order number (+ voided marker, the on-screen watermark equivalent)
  printer.bold(true);
  printer.println(`ORDER #${orderNumber(tx)}`);
  if (tx.ref_number) printer.println(tx.ref_number);
  if (isVoided) printer.println(tx.refunded ? '*** REFUNDED ***' : '*** VOIDED ***');
  printer.bold(false);

  gap(printer);

  // Meta rows: label left, value right
  printer.alignLeft();
  row('Date', new Date(tx.date).toLocaleString('en-GB'));
  row('Cashier', tx.user || '-');
  row('Customer', tx.customer_name || 'Walk-in');

  if (tx.fulfillment) {
    row('Fulfillment', cap(tx.fulfillment));
    if (tx.fulfillment === 'delivery') {
      if (tx.delivery_name) row('Name', tx.delivery_name);
      if (tx.delivery_contact) row('Contact', tx.delivery_contact);
      if (tx.delivery_address) row('Address', tx.delivery_address);
    }
  }

  gap(printer);
  rule(printer, totalWidth);

  // Items table: Qty | Item | Amount
  const lineAmount = (item) => money(Number(item.price) * Number(item.quantity), symbol);
  const amounts = ['Amount'];
  for (const item of items) {
    amounts.push(lineAmount(item));
    for (const v of item.selectedVariants || []) amounts.push(signedMoney(v.priceDelta, symbol));
    for (const m of item.selectedModifiers || []) amounts.push(signedMoney(m.priceDelta, symbol));
    if ((item.components || []).length) amounts.push(money(0, symbol));
  }
  const widths = { total: totalWidth, amount: Math.max(...amounts.map((a) => a.length)) };

  printer.bold(true);
  printer.println(
    `${centerCell('Qty', QTY_W)} ${'Item'.padEnd(totalWidth - QTY_W - 1 - widths.amount - 1, ' ')} ${'Amount'.padStart(widths.amount, ' ')}`
  );
  printer.bold(false);
  rule(printer, totalWidth);

  for (const item of items) {
    tableRow(printer, widths, item.quantity, item.name, lineAmount(item));

    for (const comp of item.components || []) {
      tableRow(printer, widths, Number(comp.quantity) * Number(item.quantity), `-> ${comp.name} x${comp.quantity}`, money(0, symbol), 1);
    }
    for (const v of item.selectedVariants || []) {
      tableRow(printer, widths, '.', v.name, signedMoney(v.priceDelta, symbol), 1);
    }
    for (const m of item.selectedModifiers || []) {
      tableRow(printer, widths, '.', `+ ${m.name}`, signedMoney(m.priceDelta, symbol), 1);
    }
  }

  gap(printer);
  rule(printer, totalWidth);

  // Totals, then payment lines, then change — one continuous block like the UI
  const discount = invoiceDiscount(tx);
  row('Subtotal', money(discount.grossCents / 100, symbol));
  if (discount.discountCents > 0) {
    const amount = `-${money(discount.discountCents / 100, symbol)}`;
    const rate = `${discountRate(discount)}%`;
    const label = `Discount (${rate})`;
    row(label.length + amount.length < totalWidth ? label : `Disc. ${rate}`, amount);
  }
  if (Number(tx.tax) > 0) row(cap(settings?.tax || 'Tax'), money(tx.tax, symbol));
  row('TOTAL', money(tx.total, symbol), true);

  if (tx.payment_breakdown && tx.payment_breakdown.length > 0) {
    for (const pb of tx.payment_breakdown) row(cap(pb.method), money(pb.amount, symbol));
  } else {
    const paid = tx.paid != null ? Number(tx.paid) : Number(tx.total) + Number(tx.change || 0);
    row('Paid', money(paid, symbol));
  }
  row('Change', money(tx.change, symbol));

  gap(printer);
  rule(printer, totalWidth);

  // Footer
  printer.alignCenter();
  const footer = settings?.footer || 'Thank you for your visit!\nHope to serve you again soon.';
  for (const line of footer.split('\n')) printer.println(line);

  printer.cut();
}

export function writeKot(printer, tx) {
  // ── High-visibility Kitchen Token: box-framed, inverted, double width & height ──
  printer.alignCenter();
  printer.setTextSize(2, 2);
  printer.bold(true);
  // Box width tracks the paper: at double size each char spans 2 columns, so
  // the frame is floor(width/2) chars per line (58mm → 16, 80mm → 24) and
  // fills the paper edge to edge. Border glyphs are the same CP437 box family
  // as RULE_CHAR (0xC9/0xBB/0xC8/0xBC/0xBA), so adjacent segments touch.
  const kotWidth = typeof printer.getWidth === 'function' ? printer.getWidth() : 32;
  const boxInner = Math.max(4, Math.floor(kotWidth / 2) - 2);
  printer.println(`\u250C${RULE_CHAR.repeat(boxInner)}\u2510`);
  if (typeof printer.invert === 'function') printer.invert(true);
  printer.println(`\u2502${centerCell('KITCHEN ORDER', boxInner)}\u2502`);
  if (typeof printer.invert === 'function') printer.invert(false);
  printer.println(`\u2514${RULE_CHAR.repeat(boxInner)}\u2518`);
  printer.setTextNormal();
  printer.bold(false);

  printer.drawLine();

  // ── Short ORDER # at double size ──
  printer.alignCenter();
  printer.setTextSize(2, 2);
  printer.bold(true);
  printer.println(`ORDER #${orderNumber(tx)}`);
  printer.setTextNormal();
  printer.bold(false);

  printer.alignLeft();
  centered(printer, new Date(tx.date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
  printer.newLine();
  printer.drawLine();

  // ── Items with bold/prominent formatting ──
  for (const item of tx.items || []) {
    printer.bold(true);
    printer.println(`${item.quantity}x ${item.name}`);
    printer.bold(false);
    if (item.note) printer.println(`   Note: ${item.note}`);
    for (const comp of item.components || []) {
      printer.println(`   - ${comp.name} x${comp.quantity}`);
    }
  }
  printer.newLine();
  printer.cut();
}

export async function printReceiptJob(tx, settings, config, { printKot = false, logoPath = null, logoBuffer = null } = {}) {
  const startedAt = Date.now();
  logger.info({ order: tx.ref_number || tx.id, itemCount: tx.items?.length || 0, receipt: config.receipt, printKot, hasLogo: !!(logoBuffer || logoPath) },
    `${DEBUG_TAG} Receipt print requested`);
  const printer = makePrinter(config.receipt);
  if (!printer) {
    logger.warn({ order: tx.ref_number || tx.id }, `${DEBUG_TAG} Receipt falling back because no printer was created`);
    return { printed: false, fallback: true, kotPrinted: false };
  }
  try {
    await writeReceipt(printer, tx, settings, { logoPath, logoBuffer });
    logger.debug({ order: tx.ref_number || tx.id }, `${DEBUG_TAG} Receipt ESC/POS content generated`);
    await printer.execute();
  } catch (err) {
    logger.error({ order: tx.ref_number || tx.id, err: { message: err.message, stack: err.stack } },
      `${DEBUG_TAG} Thermal receipt print failed`);
    return { printed: false, fallback: true, kotPrinted: false };
  }
  logger.info({ order: tx.ref_number || tx.id, durationMs: Date.now() - startedAt },
    `${DEBUG_TAG} Receipt print completed`);
  let kotPrinted = false;
  if (printKot && config.autoPrintKot && config.kot.interface) {
    const kotPrinter = makePrinter(config.kot);
    if (kotPrinter) {
      try {
        writeKot(kotPrinter, tx);
        logger.debug({ order: tx.ref_number || tx.id }, `${DEBUG_TAG} Kitchen ticket ESC/POS content generated`);
        await kotPrinter.execute();
        kotPrinted = true;
      } catch (err) {
        logger.error({ order: tx.ref_number || tx.id, err: { message: err.message, stack: err.stack } },
          `${DEBUG_TAG} Kitchen ticket print failed`);
      }
    }
  }
  return { printed: true, fallback: false, kotPrinted };
}

export async function printKotJob(tx, config) {
  const startedAt = Date.now();
  logger.info({ order: tx.ref_number || tx.id, itemCount: tx.items?.length || 0, kot: config.kot },
    `${DEBUG_TAG} Kitchen ticket print requested`);
  const printer = makePrinter(config.kot);
  if (!printer) {
    logger.warn({ order: tx.ref_number || tx.id }, `${DEBUG_TAG} Kitchen ticket falling back because no printer was created`);
    return { printed: false, fallback: true };
  }
  try {
    writeKot(printer, tx);
    logger.debug({ order: tx.ref_number || tx.id }, `${DEBUG_TAG} Kitchen ticket ESC/POS content generated`);
    await printer.execute();
    logger.info({ order: tx.ref_number || tx.id, durationMs: Date.now() - startedAt },
      `${DEBUG_TAG} Kitchen ticket print completed`);
    return { printed: true, fallback: false };
  } catch (err) {
    logger.error({ order: tx.ref_number || tx.id, err: { message: err.message, stack: err.stack } },
      `${DEBUG_TAG} Kitchen ticket print failed`);
    return { printed: false, fallback: true };
  }
}
