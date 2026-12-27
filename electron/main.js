import { app, BrowserWindow, dialog, ipcMain, nativeImage, screen, shell } from 'electron';
import { setupUpdater } from './updater.js';
import pkg from 'electron-updater';
const { autoUpdater } = pkg;
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import fs from 'fs';
import {
  printKotJob,
  printReceiptJob,
  readPrinterConfig,
  listSystemPrinters,
  autoAssignReceiptPrinterIfEmpty,
} from './thermal.js';
import { paperDots, prepareLogo } from './logo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;
const demo = isDev && process.argv.includes('--demo');
if (demo) app.setPath('userData', path.resolve(__dirname, '../.demo'));
const PORT = demo ? 8012 : 8001;

let mainWindow = null;
let stopServer = null;
let uploadsPath = null;

function getUserDataPaths() {
  const root = path.join(app.getPath('userData'), 'POS');
  return {
    root,
    dbDir: path.join(root, 'server', 'databases'),
    dbFile: path.join(root, 'server', 'databases', 'pos-v3.sqlite'),
    uploads: path.join(root, 'uploads'),
  };
}

function ensureDirs(paths) {
  fs.mkdirSync(paths.dbDir, { recursive: true });
  fs.mkdirSync(paths.uploads, { recursive: true });
}

async function startApiServer(paths) {
  const { createServer } = await import('../server/index.js');
  const expressApp = await createServer({
    dbPath: paths.dbFile,
    uploadsPath: paths.uploads,
  });

  const httpServer = await new Promise((resolve, reject) => {
    const server = expressApp.listen(PORT, '127.0.0.1', () => {
      console.log(`POS API listening on 127.0.0.1:${PORT}`);
      resolve(server);
    });
    server.on('error', reject);
  });

  return () =>
    new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const iconPath = fs.existsSync(path.join(__dirname, '..', 'build', 'icon.ico'))
    ? path.join(__dirname, '..', 'build', 'icon.ico')
    : path.join(__dirname, '..', 'public', 'favicon.ico');
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev && !demo) {
    // Vite may still be compiling the renderer when the HTTP server starts.
    const win = mainWindow;
    win.loadURL('http://127.0.0.1:5173').then(() => {
      if (win.isDestroyed()) return;
      win.maximize();
      win.show();
    }).catch((error) => {
      if (win.isDestroyed()) return;
      dialog.showErrorBox('Unable to load Store POS', error.message);
      win.close();
    });
  } else {
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('get-api-info', () => {
  return {
    baseUrl: `http://127.0.0.1:${PORT}/api`,
    healthUrl: `http://127.0.0.1:${PORT}/`,
    till: 1,
  };
});

ipcMain.on('app-quit', () => {
  app.quit();
});

ipcMain.handle('print-receipt', async (_event, payload) => {
  const config = readPrinterConfig();
  if (!config || !config.receipt.interface) {
    console.warn('[PRINTER-DEBUG-7f3c] Receipt print IPC skipped: receipt printer is not configured');
    return { printed: false, fallback: true };
  }
  console.log('[PRINTER-DEBUG-7f3c] Receipt print IPC received', {
    order: payload.tx?.ref_number || payload.tx?.id,
    receipt: config.receipt,
    printKot: !!payload.printKot,
  });
  const logoPath =
    uploadsPath && payload.settings?.img ? path.join(uploadsPath, payload.settings.img) : null;
  let logoBuffer = null;
  if (logoPath) {
    try {
      logoBuffer = prepareLogo(nativeImage, logoPath, { maxWidth: paperDots(config.receipt.width) });
    } catch (err) {
      console.warn('[PRINTER-DEBUG-7f3c] Logo preparation failed', err?.message);
    }
  }
  return printReceiptJob(payload.tx, payload.settings, config, {
    printKot: !!payload.printKot,
    logoPath: logoBuffer ? null : logoPath,
    logoBuffer,
  });
});

ipcMain.handle('print-kot', async (_event, payload) => {
  const config = readPrinterConfig();
  if (!config || !config.kot.interface) {
    console.warn('[PRINTER-DEBUG-7f3c] Kitchen ticket IPC skipped: kitchen printer is not configured');
    return { printed: false, fallback: true };
  }
  console.log('[PRINTER-DEBUG-7f3c] Kitchen ticket print IPC received', {
    order: payload.tx?.ref_number || payload.tx?.id,
    kot: config.kot,
  });
  return printKotJob(payload.tx, config);
});

// Manual "Detect printers" button in Settings — lists whatever Windows
// currently has installed as print queues, flagging likely thermal ones.
ipcMain.handle('list-usb-printers', async () => {
  console.log('[PRINTER-DEBUG-7f3c] Printer discovery IPC received');
  return listSystemPrinters();
});

// USB hotplug watcher: Windows auto-creates a spooler queue for most
// plug-and-play receipt printers within a second or two of being plugged
// in, so we poll the queue list and react to new arrivals rather than
// relying on a native USB-attach event. If no receipt printer is
// configured yet, the first newly-seen likely-thermal queue is claimed
// automatically and the renderer is notified so it can toast + refresh.
let knownPrinterNames = new Set(listSystemPrinters().map((p) => p.name));
setInterval(() => {
  if (process.platform !== 'win32') return;
  const current = listSystemPrinters();
  const currentNames = new Set(current.map((p) => p.name));
  for (const p of current) {
    if (!knownPrinterNames.has(p.name) && p.likelyThermal) {
      const autoAssigned = autoAssignReceiptPrinterIfEmpty(p.name);
      if (mainWindow) {
        mainWindow.webContents.send('usb-printer-detected', { name: p.name, autoAssigned });
      }
    }
  }
  knownPrinterNames = currentNames;
}, 2500);

// Hand a generated PDF report (sales report, X/Z shift report, invoice) to the
// system's default PDF viewer. Electron's native `webContents.print` reliably
// SIGTRAPs under Wayland (zxdg_exporter_v2 surface-role crash), so we sidestep
// the print pipeline entirely: the renderer already produced a complete PDF, we
// just persist it and let the OS open it. The user can print or save from there,
// and the app shell never gets involved (or crashes).
ipcMain.handle('print-pdf', async (_event, { data }) => {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const tmp = path.join(os.tmpdir(), `pos-report-${Date.now()}.pdf`);
  try {
    fs.writeFileSync(tmp, buffer);
  } catch (err) {
    console.error('Failed to write report PDF', err);
    return { printed: false };
  }
  try {
    await shell.openPath(tmp);
  } catch (err) {
    console.error('Failed to open report PDF', err);
    return { printed: false };
  }
  return { printed: true };
});

ipcMain.handle('save-file', async (_event, { defaultName, type, data }) => {
  const isXlsx = type === 'xlsx';
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Export',
    defaultPath: defaultName,
    filters: isXlsx
      ? [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
      : [{ name: 'CSV file', extensions: ['csv'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  return { ok: true, filePath };
});

ipcMain.on('app-reload', () => {
  if (mainWindow) mainWindow.reload();
});

// ---------------------------------------------------------------------------
// Auto-updater (electron-updater, GitHub Releases provider)
// ---------------------------------------------------------------------------
app.whenReady().then(async () => {
  const paths = getUserDataPaths();
  ensureDirs(paths);
  uploadsPath = paths.uploads;

  try {
    stopServer = await startApiServer(paths);
  } catch (err) {
    console.error('Failed to start API server', err);
    dialog.showErrorBox('Unable to open Store POS', String(err.message));
    app.quit();
    return;
  }

  createWindow();
  setupUpdater(autoUpdater, ipcMain, !isDev && process.platform === 'win32', (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:state', state);
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

let closing = false;
app.on('before-quit', (event) => {
  if (!stopServer) return;
  event.preventDefault();
  if (closing) return;
  closing = true;
  stopServer().finally(() => {
    stopServer = null;
    app.quit();
  });
});
