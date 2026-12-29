'use strict';

const { app, BrowserWindow, ipcMain, Notification, shell, Menu, Tray, nativeImage, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');

const store = require('./src/store');
const gspService = require('./src/gspService');
const waCloud = require('./src/whatsappCloud');
const { DownloadsWatcher } = require('./src/downloadsWatcher');
const { AutomationScheduler } = require('./src/scheduler');
const { RemoteAdminServer } = require('./src/remoteAdmin');
const { TunnelManager } = require('./src/tunnelManager');

let mainWindow = null;
let waWindow = null;
let gstPortalWindow = null;
let tray = null;
let isQuitting = false;
let shownTrayHint = false;

if (process.platform === 'win32') {
  app.setAppUserModelId('in.gstflow.pro');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); process.exit(0); }
app.on('second-instance', () => showMainWindow());

function showMainWindow(navigateTo) {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(false);
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  if (navigateTo && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('nav:go', navigateTo);
  }
}

function sendToastNotification(title, body, navigateTo = 'automation') {
  if (!Notification.isSupported()) return false;
  const iconPath = path.join(__dirname, 'app', 'icon.png');
  const n = new Notification({
    title: String(title || 'GSTFlow Pro'),
    body: String(body || ''),
    icon: fs.existsSync(iconPath) ? iconPath : undefined
  });
  n.on('click', () => showMainWindow(navigateTo));
  n.show();
  return true;
}

const scheduler = new AutomationScheduler({
  notify: sendToastNotification,
  onQueueUpdated: (item) => {
    refreshTrayMenu();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('automation:updated', item);
  }
});

const watcher = new DownloadsWatcher(async ({ category, client, clientName, period, arn, destPath, fileName }) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('automation:fileFiled', { category, clientId: client?.id || '', clientName, period, arn: arn || '', destPath, fileName });
    if (client && (category === 'gstr1' || category === 'gstr3b')) {
      mainWindow.webContents.send('filing:updated', store.getFilingStatusMap());
    }
  }
  if (client && (category === 'gstr2b' || category === 'gstr3b' || category === 'challan')) {
    const autoSend = category === 'gstr2b' ? (client.auto?.gstr2bAutoSend !== false)
      : category === 'challan' ? (client.auto?.challanAutoSend !== false)
      : !!client.auto?.gstr3bAutoSend;
    if (autoSend) {
      await scheduler.dispatchToClient({ kind: category, client, period, filePath: destPath, fileName });
      return;
    }
  }
  sendToastNotification(
    `Auto-Saved ${category.toUpperCase()} — ${clientName}`,
    `Saved inside Clients\\${store.sanitizeName(clientName)}\\${category}\\${fileName}`,
    'documents'
  );
});

function applyLoginSetting(autoStart) {
  if (app.isPackaged) {
    try { app.setLoginItemSettings({ openAtLogin: !!autoStart, args: ['--hidden'] }); } catch {}
  }
}

function createMainWindow(startHidden = false) {
  const iconPath = path.join(__dirname, 'app', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 940,
    minHeight: 620,
    show: !startHidden,
    title: 'GSTFlow Pro v3.6 — Made by Ankit Patel',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'app', 'index.html'));

  mainWindow.on('close', (evt) => {
    if (!isQuitting) {
      evt.preventDefault();
      mainWindow.hide();
      if (!shownTrayHint) {
        shownTrayHint = true;
        sendToastNotification(
          'GSTFlow Pro running in System Tray',
          'Auto GST reminders & Downloads Watcher stay active in background. Right-click tray icon to Quit.'
        );
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://wa.me/') || url.startsWith('https://web.whatsapp.com/')) {
      openWhatsAppWindow(url);
      return { action: 'deny' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'Open Client Document Vault', click: () => shell.openPath(store.getVaultRoot()) },
        { label: 'Open Automation Logs Folder', click: () => shell.openPath(store.getDataRoot()) },
        { type: 'separator' },
        { label: 'Minimize to Tray', click: () => mainWindow && mainWindow.hide() },
        { label: 'Quit GSTFlow Pro', click: () => { isQuitting = true; app.quit(); } }
      ]
    },
    {
      label: 'GST Automation',
      submenu: [
        { label: 'Open Automation Hub', click: () => showMainWindow('automation') },
        { label: 'Open Official GST Portal (Assisted)', click: () => openGSTPortalWindow() },
        { label: 'Scan Downloads Folder Now', click: () => watcher.scan() },
        { label: 'Run Scheduler Check Now', click: () => scheduler.tick() }
      ]
    },
    {
      label: 'WhatsApp',
      submenu: [
        { label: 'Open WhatsApp Web QR Window', click: () => openWhatsAppWindow('https://web.whatsapp.com/') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }
      ]
    }
  ]));
}

function refreshTrayMenu() {
  if (!tray) return;
  const cfg = store.getConfig();
  const qCount = store.getQueue().filter(x => x.status === 'pending').length;
  tray.setToolTip(`GSTFlow Pro v3.6 (Made by Ankit Patel) • ${qCount} pending WA item(s)`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open GSTFlow Pro', click: () => showMainWindow() },
    { label: `Automation Hub (${qCount} WA pending)`, click: () => showMainWindow('automation') },
    { label: 'Open GST Portal (Assisted Download)', click: () => openGSTPortalWindow() },
    { label: 'WhatsApp Web QR Connect', click: () => openWhatsAppWindow('https://web.whatsapp.com/') },
    { type: 'separator' },
    { label: 'Auto Background Reminders', type: 'checkbox', checked: !!cfg.remindersEnabled, click: (i) => { store.saveConfig({ remindersEnabled: i.checked }); refreshTrayMenu(); } },
    { label: 'Watch Downloads Folder', type: 'checkbox', checked: !!cfg.watchDownloads, click: (i) => { store.saveConfig({ watchDownloads: i.checked }); refreshTrayMenu(); } },
    { label: 'Start with Windows', type: 'checkbox', checked: !!cfg.autoStart, click: (i) => { store.saveConfig({ autoStart: i.checked }); applyLoginSetting(i.checked); refreshTrayMenu(); } },
    { label: 'Open Client Vault Folder', click: () => shell.openPath(store.getVaultRoot()) },
    { label: 'Send Test Notification', click: () => sendToastNotification('GSTFlow Pro v3.6 — Made by Ankit Patel', 'Automatic background alerts & tray watcher are active!') },
    { type: 'separator' },
    { label: 'Quit GSTFlow Pro', click: () => { isQuitting = true; app.quit(); } }
  ]));
}

function createTray() {
  const iconPath = path.join(__dirname, 'app', 'icon.png');
  const img = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  refreshTrayMenu();
}

// Persistent Official WhatsApp Web QR Login Window
function openWhatsAppWindow(targetUrl = 'https://web.whatsapp.com/') {
  if (waWindow && !waWindow.isDestroyed()) {
    if (targetUrl && targetUrl !== 'https://web.whatsapp.com/') waWindow.loadURL(targetUrl);
    waWindow.show(); waWindow.focus(); return;
  }
  const iconPath = path.join(__dirname, 'app', 'icon.png');
  waWindow = new BrowserWindow({
    width: 1120, height: 780, title: 'WhatsApp Web QR Connect — GSTFlow Pro',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: { partition: 'persist:whatsapp', contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  waWindow.webContents.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
  waWindow.loadURL(targetUrl);
  waWindow.on('closed', () => { waWindow = null; });
}

// Assisted Official GST Portal Window (user signs in & solves CAPTCHA themselves safely; downloads are auto-organized by DownloadsWatcher!)
function openGSTPortalWindow() {
  if (gstPortalWindow && !gstPortalWindow.isDestroyed()) { gstPortalWindow.show(); gstPortalWindow.focus(); return; }
  const iconPath = path.join(__dirname, 'app', 'icon.png');
  gstPortalWindow = new BrowserWindow({
    width: 1200, height: 820, title: 'Official GST Portal (Downloads auto-save by Client Name)',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: { partition: 'persist:gstportal', contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  gstPortalWindow.loadURL('https://services.gst.gov.in/services/login');
  gstPortalWindow.on('closed', () => { gstPortalWindow = null; });
}

// ---------------- IPC HANDLERS ----------------
ipcMain.handle('doc:save', async (_e, { clientName, category, fileName, bytes }) => {
  const dir = store.getClientFolder(clientName, category);
  const target = path.join(dir, store.sanitizeName(fileName));
  fs.writeFileSync(target, Buffer.from(bytes));
  return { ok: true, filePath: target };
});
ipcMain.handle('doc:openVault', async (_e, cn) => {
  const dir = cn ? store.getClientFolder(cn) : store.getVaultRoot();
  await shell.openPath(dir);
  return { ok: true, path: dir };
});
ipcMain.handle('doc:reveal', async (_e, fp) => {
  if (fp && fs.existsSync(fp)) { shell.showItemInFolder(fp); return { ok: true }; }
  return { ok: false };
});
ipcMain.handle('vault:path', async () => store.getVaultRoot());
ipcMain.handle('wa:open', async (_e, url) => { openWhatsAppWindow(url || 'https://web.whatsapp.com/'); return { ok: true }; });
ipcMain.handle('gst:openPortal', async () => { openGSTPortalWindow(); return { ok: true }; });
ipcMain.handle('gst:openTrackPortal', async (_e, gstin) => {
  if (gstin) clipboard.writeText(String(gstin).toUpperCase());
  const win = new BrowserWindow({
    width: 1120, height: 780,
    title: 'Verify GST Filing Status (GSTIN copied to clipboard)',
    webPreferences: { partition: 'persist:gstportal', contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.loadURL('https://services.gst.gov.in/services/searchtp');
  return { ok: true };
});
ipcMain.handle('notify', async (_e, { title, body, nav }) => ({ ok: sendToastNotification(title, body, nav) }));

ipcMain.handle('reminders:sync', async (_e, list) => {
  if (Array.isArray(list)) { store.writeJSON(store.files.reminders(), list); refreshTrayMenu(); }
  return { ok: true };
});
ipcMain.handle('clients:sync', async (_e, list) => {
  if (Array.isArray(list)) store.writeJSON(store.files.clients(), list);
  return { ok: true };
});
ipcMain.handle('filing:sync', async (_e, map) => {
  if (map && typeof map === 'object') store.writeJSON(store.files.filingStatus(), map);
  return { ok: true };
});
ipcMain.handle('filing:getAll', async () => store.getFilingStatusMap());
ipcMain.handle('filing:trackGSP', async (_e, { client, fy }) => {
  const res = await gspService.trackFilingStatus({ client, fy });
  if (res.ok && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('filing:updated', store.getFilingStatusMap());
  }
  return res;
});
ipcMain.handle('desktop:getConfig', async () => ({
  ...store.getConfig(),
  secrets: store.getMaskedSecrets(),
  watchDir: watcher.getWatchDir(),
  vaultDir: store.getVaultRoot()
}));
ipcMain.handle('desktop:setConfig', async (_e, patch) => {
  const next = store.saveConfig(patch);
  if ('autoStart' in patch) applyLoginSetting(next.autoStart);
  refreshTrayMenu();
  return { ...next, secrets: store.getMaskedSecrets(), watchDir: watcher.getWatchDir(), vaultDir: store.getVaultRoot() };
});
ipcMain.handle('desktop:saveSecrets', async (_e, secObj) => store.saveSecrets(secObj));
ipcMain.handle('desktop:pickDownloadsDir', async () => {
  const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return { ok: false };
  store.saveConfig({ downloadsPath: res.filePaths[0] });
  return { ok: true, path: res.filePaths[0] };
});
ipcMain.handle('automation:getStatus', async () => ({
  config: store.getConfig(),
  secrets: store.getMaskedSecrets(),
  watchDir: watcher.getWatchDir(),
  vaultDir: store.getVaultRoot(),
  logs: store.getLogs(),
  queue: store.getQueue()
}));
ipcMain.handle('automation:fetchAndSave', async (_e, { kind, client, period, autoSend, demoPayload }) => {
  let res = await gspService.fetchFromGSP({ kind, client, period });
  if (!res.ok && res.needsConfig && demoPayload) {
    res = gspService.saveLocalSummarySlip({ kind, client, period, payload: demoPayload });
    store.appendLog({ type: `${kind}_local_slip`, status: 'success', clientId: client.id, clientName: client.name, filePath: res.filePath, message: `Generated & saved ${kind.toUpperCase()} slip as ${res.fileName}` });
  }
  if (res.ok && autoSend) {
    const dispatch = await scheduler.dispatchToClient({ kind, client, period: res.period, filePath: res.summaryPath || res.filePath, fileName: res.fileName });
    return { ...res, dispatch };
  }
  return res;
});
ipcMain.handle('automation:sendWA', async (_e, payload) => scheduler.dispatchToClient(payload));
ipcMain.handle('automation:markQueueSent', async (_e, id) => {
  const q = store.getQueue().map(item => item.id === id ? { ...item, status: 'sent', sentAt: new Date().toISOString() } : item);
  store.writeJSON(store.files.queue(), q);
  refreshTrayMenu();
  return { ok: true };
});
ipcMain.handle('automation:sendViaFreeWA', async (_e, id) => {
  const queue = store.getQueue();
  const item = queue.find(x => x.id === id);
  if (!item) return { ok: false, message: 'Queue item not found' };
  clipboard.writeText(String(item.message || ''));
  if (item.filePath && fs.existsSync(item.filePath)) {
    shell.showItemInFolder(item.filePath);
  }
  const d = String(item.mobile || '').replace(/\D/g, '');
  const phone = d.length === 10 ? `91${d}` : d;
  const waUrl = phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(item.message || '')}`
    : 'https://web.whatsapp.com/';
  openWhatsAppWindow(waUrl);
  const next = queue.map(x => x.id === id ? { ...x, status: 'sent', sentAt: new Date().toISOString() } : x);
  store.writeJSON(store.files.queue(), next);
  store.appendLog({ type: 'free_wa_handoff', status: 'success', clientId: item.clientId, clientName: item.clientName, filePath: item.filePath || '', message: `Copied message, highlighted file & opened WA Web chat for ${item.clientName}` });
  refreshTrayMenu();
  return { ok: true, fileRevealed: !!(item.filePath && fs.existsSync(item.filePath)) };
});
ipcMain.handle('automation:launchFreeMode', async () => {
  store.saveConfig({ watchDownloads: true, remindersEnabled: true });
  watcher.scan();
  openGSTPortalWindow();
  openWhatsAppWindow('https://web.whatsapp.com/');
  store.appendLog({ type: 'free_mode_launched', status: 'success', message: 'Launched Zero-API Free Auto Mode (GST Portal + Downloads Watcher + WhatsApp Web QR)' });
  refreshTrayMenu();
  return { ok: true, watchDir: watcher.getWatchDir() };
});
ipcMain.handle('automation:runChecksNow', async () => { watcher.scan(); await scheduler.tick(); return { ok: true }; });
ipcMain.handle('automation:testPipeline', async (_e, client) => {
  const c = client || store.readJSON(store.files.clients(), [])[0] || { id: 'C1', name: 'Demo Client', gstin: '27AABCU9603R1ZN', mobile: '9820112233', waOptIn: true };
  const period = gspService.prevMonthPeriod();
  const r2b = gspService.saveLocalSummarySlip({ kind: 'gstr2b', client: c, period, payload: { Note: 'Dry-run test GSTR-2B summary', EligibleITC: '₹23,400.00' } });
  const r3b = gspService.saveLocalSummarySlip({ kind: 'gstr3b', client: c, period, payload: { Note: 'Dry-run test GSTR-3B saved with Client Name', CashPayable: '₹46,989.60' } });
  const rch = gspService.saveLocalSummarySlip({ kind: 'challan', client: c, period, payload: { CPIN: 'TEST2612000192', Total: '₹46,989.60', Mode: 'NEFT/RTGS' } });
  await scheduler.dispatchToClient({ kind: 'gstr1_reminder', client: c, period });
  await scheduler.dispatchToClient({ kind: 'gstr2b', client: c, period, filePath: r2b.filePath, fileName: r2b.fileName });
  await scheduler.dispatchToClient({ kind: 'challan', client: c, period, filePath: rch.filePath, fileName: rch.fileName });
  store.appendLog({ type: 'dry_run_test', status: 'success', clientId: c.id, clientName: c.name, message: `Completed full dry-run test: saved GSTR-2B, GSTR-3B, Challan under ${c.name}` });
  return { ok: true, files: [r2b.filePath, r3b.filePath, rch.filePath] };
});

const remoteAdmin = new RemoteAdminServer({
  getAppSnapshot: () => {
    const cfg = store.getConfig();
    const clients = store.readJSON(store.files.clients(), []);
    const rems = store.readJSON(store.files.reminders(), []);
    const queue = store.getQueue();
    const logs = store.getLogs();
    const overdueCount = logs.filter(l => l.type && l.type.startsWith('unfiled_') && l.status === 'error').length;
    return {
      version: 'v3.6.0',
      appLocked: !!cfg.appLocked,
      appLockMessage: cfg.appLockMessage || '',
      remindersEnabled: !!cfg.remindersEnabled,
      watchDownloads: !!cfg.watchDownloads,
      clientsCount: clients.length,
      activeReminders: rems.filter(r => r && !r.done).length,
      pendingQueue: queue.filter(q => q && q.status === 'pending').length,
      overdueCount,
      logs: logs.slice(0, 40)
    };
  },
  onControl: (action, body) => {
    const cfg = store.getConfig();
    if (action === 'lock' || action === 'unlock') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('admin:lock', { locked: !!cfg.appLocked, message: cfg.appLockMessage });
      }
      sendToastNotification(action === 'lock' ? 'App Locked by Developer' : 'App Unlocked', cfg.appLockMessage || '', 'dashboard');
    } else if (action === 'pause_automation' || action === 'resume_automation') {
      refreshTrayMenu();
      sendToastNotification('Automation Status Changed', action === 'pause_automation' ? 'Paused remotely by Developer.' : 'Resumed remotely by Developer.', 'automation');
    } else if (action === 'check_now') {
      watcher.scan(); scheduler.tick();
    } else if (action === 'notify') {
      sendToastNotification('Developer Alert (Ankit Patel)', String(body.message || 'Check GSTFlow Pro.'), 'dashboard');
    } else if (action === 'quit') {
      sendToastNotification('GSTFlow Pro Stopping', 'Closed remotely from Developer Mobile Console.');
      setTimeout(() => { isQuitting = true; app.quit(); }, 400);
    }
  }
});

const tunnelManager = new TunnelManager({
  onUpdate: (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('admin:tunnel', info);
    }
  }
});

ipcMain.handle('admin:getInfo', async () => ({ ...remoteAdmin.getInfo(), tunnel: tunnelManager.getInfo() }));
ipcMain.handle('admin:setEnabled', async (_e, enabled) => {
  const info = remoteAdmin.setEnabled(enabled);
  if (!enabled) tunnelManager.stop();
  return { ...info, tunnel: tunnelManager.getInfo() };
});
ipcMain.handle('admin:startTunnel', async () => {
  remoteAdmin.setEnabled(true);
  const t = await tunnelManager.start(remoteAdmin.getInfo().port);
  return { ...remoteAdmin.getInfo(), tunnel: t };
});
ipcMain.handle('admin:stopTunnel', async () => {
  const t = tunnelManager.stop();
  return { ...remoteAdmin.getInfo(), tunnel: t };
});
ipcMain.handle('admin:regenPin', async () => ({ ...remoteAdmin.regeneratePin(), tunnel: tunnelManager.getInfo() }));
ipcMain.handle('admin:setLock', async (_e, { locked, message }) => {
  store.saveConfig({ appLocked: !!locked, ...(message ? { appLockMessage: message } : {}) });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('admin:lock', { locked: !!locked, message: store.getConfig().appLockMessage });
  }
  return { ...remoteAdmin.getInfo(), tunnel: tunnelManager.getInfo() };
});

app.whenReady().then(() => {
  const cfg = store.getConfig();
  applyLoginSetting(cfg.autoStart);
  createMainWindow(process.argv.includes('--hidden'));
  createTray();
  scheduler.start();
  watcher.start();
  remoteAdmin.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(false);
    else showMainWindow();
  });
});

app.on('before-quit', () => { isQuitting = true; scheduler.stop(); watcher.stop(); tunnelManager.stop(); remoteAdmin.stop(); });
app.on('window-all-closed', () => { if (isQuitting) app.quit(); });
