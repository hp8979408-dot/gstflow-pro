'use strict';

const { app, BrowserWindow, ipcMain, Notification, shell, Menu, Tray, nativeImage, dialog, clipboard, session } = require('electron');
const path = require('path');
const fs = require('fs');

const store = require('./src/store');
const gspService = require('./src/gspService');
const waCloud = require('./src/whatsappCloud');
const { DownloadsWatcher, detectARN } = require('./src/downloadsWatcher');
const { isGstPortalUrl, getPortalTargetUrl, parsePortalStatusText, resolveDownloadTarget } = require('./src/portalAssistant');
const { AutomationScheduler } = require('./src/scheduler');
const { RemoteAdminServer } = require('./src/remoteAdmin');
const { TunnelManager } = require('./src/tunnelManager');
const { CloudSyncManager } = require('./src/cloudSync');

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
    title: 'GSTFlow Pro v5.0 — Made by Ankit Patel',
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
  tray.setToolTip(`GSTFlow Pro v5.0 (Made by Ankit Patel) • ${qCount} pending WA item(s)`);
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
    { label: 'Send Test Notification', click: () => sendToastNotification('GSTFlow Pro v5.0 — Made by Ankit Patel', 'Always-on Admin Sync & FY Portal Queue active!') },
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

let activePortalClient = null;
let portalDownloadHooked = false;
let portalLastAutoFillUrl = '';
let activeFYQueue = null;

function notifyPortalBanner(msg) {
  if (gstPortalWindow && !gstPortalWindow.isDestroyed()) {
    gstPortalWindow.webContents.send('portal:banner', String(msg || ''));
  }
}

function broadcastFYQueue() {
  if (gstPortalWindow && !gstPortalWindow.isDestroyed()) {
    gstPortalWindow.webContents.send('portal:fyQueue', activeFYQueue);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('portal:fyProgress', activeFYQueue);
  }
}

function resolveClientByIdOrFirst(clientId) {
  const clients = store.readJSON(store.files.clients(), []);
  if (clientId) {
    const found = clients.find(c => c.id === clientId);
    if (found) return found;
  }
  return activePortalClient || clients[0] || null;
}

function attachPortalDownloadHook() {
  if (portalDownloadHooked) return;
  portalDownloadHooked = true;
  const portalSession = session.fromPartition('persist:gstportal');
  portalSession.on('will-download', (_evt, item) => {
    const clients = store.readJSON(store.files.clients(), []);
    const target = resolveDownloadTarget({
      origName: item.getFilename(),
      url: item.getURL(),
      activeClient: activePortalClient,
      clients
    });
    item.setSavePath(target.targetPath);

    item.once('done', async (_e, state) => {
      if (state !== 'completed') return;
      let sample = '';
      const ext = path.extname(target.targetPath).toLowerCase();
      if (['.json', '.csv', '.txt', '.html'].includes(ext)) {
        try { sample = fs.readFileSync(target.targetPath, 'utf8').slice(0, 8192); } catch {}
      }
      const arn = detectARN(sample);
      const { client, clientName, category, period, targetPath, fileName } = target;

      if (client && (category === 'gstr1' || category === 'gstr3b')) {
        store.setFilingStatus({
          clientId: client.id,
          period,
          form: category === 'gstr1' ? 'GSTR1' : 'GSTR3B',
          status: 'Filed',
          arn,
          filedDate: new Date().toISOString().slice(0, 10),
          source: 'portal_auto',
          fileName
        });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('filing:updated', store.getFilingStatusMap());
        }
      }

      // Auto-check month inside active Full-Year (FY) Bulk Download Queue
      if (activeFYQueue && activeFYQueue.months && (category === activeFYQueue.kind || category === 'gstr3b' || category === 'gstr2b')) {
        const hit = activeFYQueue.months.find(m => m.period === period && !m.done) || activeFYQueue.months.find(m => !m.done);
        if (hit && category === activeFYQueue.kind) {
          hit.done = true;
          hit.fileName = fileName;
          activeFYQueue.doneCount = activeFYQueue.months.filter(m => m.done).length;
          broadcastFYQueue();
        }
      }

      const logMsg = `Auto-saved ${category.toUpperCase()} from GST Portal → Clients\\${store.sanitizeName(clientName)}\\${category}\\${fileName}${arn ? ` (ARN ${arn})` : ''}`;
      store.appendLog({
        type: `portal_download_${category}`,
        status: 'success',
        clientId: client?.id || '',
        clientName,
        filePath: targetPath,
        message: logMsg
      });
      cloudSync.logActivity(`portal_download_${category}`, logMsg, 'success');

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('automation:fileFiled', {
          category, clientId: client?.id || '', clientName, period, arn, destPath: targetPath, fileName
        });
      }

      const cfg = store.getConfig();
      if (client && (category === 'gstr2b' || category === 'gstr3b' || category === 'challan')) {
        const dispatch = await scheduler.dispatchToClient({ kind: category, client, period, filePath: targetPath, fileName });
        // Free Auto-Open WhatsApp Chat (1-click Send — zero API needed!)
        if (dispatch.mode === 'queued' && cfg.freeAutoOpenWA !== false && client.waOptIn && client.mobile && dispatch.queueItem) {
          clipboard.writeText(String(dispatch.queueItem.message || ''));
          if (fs.existsSync(targetPath)) shell.showItemInFolder(targetPath);
          const digits = String(client.mobile || '').replace(/\D/g, '');
          const phone = digits.length === 10 ? `91${digits}` : digits;
          if (phone) openWhatsAppWindow(`https://wa.me/${phone}?text=${encodeURIComponent(dispatch.queueItem.message || '')}`);
          cloudSync.logActivity('wa_dispatch', `Opened WhatsApp chat for ${client.name} (${category.toUpperCase()} ${period})`, 'info');
          notifyPortalBanner(`Saved ${fileName} & opened WhatsApp chat (message copied)!`);
          return;
        }
      }
      sendToastNotification(
        `Saved ${category.toUpperCase()} — ${clientName}`,
        `Folder: Clients\\${store.sanitizeName(clientName)}\\${category}\\${fileName}`,
        'documents'
      );
      notifyPortalBanner(`Saved ${fileName} to ${clientName} folder!`);
    });
  });
}

async function fillCredentialsInPortalWindow(win) {
  if (!win || win.isDestroyed()) return { ok: false, message: 'Portal window closed.' };
  const url = win.webContents.getURL();
  if (!isGstPortalUrl(url) || !/\/services\/login/i.test(url)) {
    return { ok: false, message: 'Open the GST Portal Login page first.' };
  }
  if (!activePortalClient) {
    return { ok: false, message: 'Select a client in GSTFlow Pro first.' };
  }
  const cred = store.getClientPortalCred(activePortalClient.id);
  if (!cred || (!cred.username && !cred.password)) {
    return { ok: false, message: `No Portal ID/Password saved for ${activePortalClient.name}.` };
  }
  const payload = JSON.stringify({ u: cred.username || '', p: cred.password || '' });
  const filled = await win.webContents.executeJavaScript(`(() => {
    const data = ${payload};
    function setVal(el, val) {
      if (!el || !val) return false;
      const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (proto && proto.set) proto.set.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
      return true;
    }
    const uEl = document.querySelector('#username, input[name="userName"], input[name="username"], input[placeholder*="Username" i]');
    const pEl = document.querySelector('#user_pass, input[name="password"], input[type="password"]');
    const okU = setVal(uEl, data.u);
    const okP = setVal(pEl, data.p);
    const cap = document.querySelector('#captcha, input[name="captcha"], input[placeholder*="captcha" i]');
    if (cap) setTimeout(() => { try { cap.focus(); } catch {} }, 120);
    return { okU, okP };
  })();`).catch(() => ({ okU: false, okP: false }));

  if (filled.okU || filled.okP) {
    notifyPortalBanner(`Auto-filled ID & Password for ${activePortalClient.name} — enter CAPTCHA & click Login.`);
    store.appendLog({ type: 'portal_autofill', status: 'info', clientId: activePortalClient.id, clientName: activePortalClient.name, message: `Auto-filled GST Portal login for ${activePortalClient.name} (user solves CAPTCHA)` });
    cloudSync.logActivity('portal_autofill', `Auto-filled GST Portal login for ${activePortalClient.name}`, 'info');
    return { ok: true, filled };
  }
  return { ok: false, message: 'Login input boxes not visible yet — wait 2s and click Auto-Fill ID/Pass.' };
}

function injectPortalToolbar(win) {
  if (!win || win.isDestroyed()) return;
  const curUrl = win.webContents.getURL();
  if (!isGstPortalUrl(curUrl)) return;
  const clientLabel = activePortalClient ? `${activePortalClient.name} (${activePortalClient.gstin || 'No GSTIN'})` : 'No client selected';
  const fyJson = JSON.stringify(activeFYQueue || null);
  const js = `(() => {
    function renderFYStrip(q) {
      const strip = document.getElementById('gstflow-fy-strip');
      if (!strip) return;
      if (!q || !Array.isArray(q.months) || !q.months.length) {
        strip.style.display = 'none';
        strip.innerHTML = '';
        return;
      }
      const doneCount = q.months.filter(m => m.done).length;
      strip.style.display = 'flex';
      const title = q.kind.toUpperCase() + ' FY ' + q.fy + ' (' + doneCount + '/' + q.months.length + ')';
      strip.innerHTML = '<span style="color:#67e8f9;font-weight:800;margin-right:4px;">' + title + '</span>' +
        q.months.map(m => '<span style="padding:2px 6px;border-radius:6px;font-size:10px;border:1px solid ' +
          (m.done ? 'rgba(74,222,128,0.65);background:rgba(16,185,129,0.28);color:#86efac' : 'rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);color:#cbd5e1') + ';">' +
          (m.done ? '✓ ' : '') + m.label + '</span>').join('') +
        ' <button id="gstflow-fy-clear" type="button" style="margin-left:4px;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:2px 6px;background:rgba(244,63,94,0.25);color:#fda4af;font-size:10px;cursor:pointer;">Clear</button>';
      const cb = document.getElementById('gstflow-fy-clear');
      if (cb) cb.onclick = () => window.gstPortalHost?.clearFYQueue();
    }

    if (document.getElementById('gstflow-portal-bar')) {
      const cl = document.getElementById('gstflow-pb-client');
      if (cl) cl.textContent = ${JSON.stringify(clientLabel)};
      renderFYStrip(${fyJson});
      return;
    }

    const wrap = document.createElement('div');
    wrap.id = 'gstflow-portal-bar';
    wrap.style.cssText = 'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;flex-direction:column;align-items:center;gap:6px;max-width:96vw;';

    const strip = document.createElement('div');
    strip.id = 'gstflow-fy-strip';
    strip.style.cssText = 'display:none;align-items:center;gap:4px;flex-wrap:wrap;justify-content:center;padding:6px 10px;border-radius:12px;background:rgba(3,15,20,0.94);border:1px solid rgba(34,211,238,0.45);color:#ecfdf5;font:700 10.5px/1.2 "Segoe UI",system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
    wrap.appendChild(strip);

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:center;padding:8px 12px;border-radius:16px;background:rgba(4,18,22,0.93);backdrop-filter:blur(16px);border:1px solid rgba(74,222,128,0.52);box-shadow:0 14px 36px rgba(0,0,0,0.55);color:#ecfdf5;font:600 12px/1.2 "Segoe UI",system-ui,sans-serif;';
    const mkBtn = (txt, bg, fg, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = txt;
      b.style.cssText = 'border:1px solid rgba(255,255,255,0.2);border-radius:10px;padding:6px 10px;font:700 11px/1 "Segoe UI",sans-serif;cursor:pointer;background:' + bg + ';color:' + fg + ';';
      b.onclick = fn; return b;
    };
    const tag = document.createElement('span');
    tag.id = 'gstflow-pb-client';
    tag.textContent = ${JSON.stringify(clientLabel)};
    tag.style.cssText = 'padding:4px 8px;border-radius:8px;background:rgba(16,185,129,0.18);color:#6ee7b7;font-size:11px;max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    bar.appendChild(tag);
    bar.appendChild(mkBtn('Auto-Fill ID/Pass', '#10b981', '#02140e', async () => {
      if (window.gstPortalHost) {
        const r = await window.gstPortalHost.requestFill();
        if (r && r.message) setNote(r.message);
      }
    }));
    bar.appendChild(mkBtn('Verify Filed / Pending', '#22d3ee', '#02140e', async () => {
      if (window.gstPortalHost) {
        setNote('Scanning open page...');
        const r = await window.gstPortalHost.submitPageText(location.href, document.body.innerText || '');
        if (r && r.message) setNote(r.message);
      }
    }));
    bar.appendChild(mkBtn('Returns', '#132a30', '#ecfdf5', () => window.gstPortalHost?.openTarget('returns')));
    bar.appendChild(mkBtn('Challan', '#132a30', '#ecfdf5', () => window.gstPortalHost?.openTarget('challan')));
    bar.appendChild(mkBtn('Folder', '#132a30', '#a7f3d0', () => window.gstPortalHost?.openClientFolder()));
    const note = document.createElement('span');
    note.id = 'gstflow-pb-note';
    note.style.cssText = 'font-size:11px;color:#fde68a;font-weight:600;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    bar.appendChild(note);
    function setNote(t) { note.textContent = String(t || ''); }
    wrap.appendChild(bar);
    document.body.appendChild(wrap);
    renderFYStrip(${fyJson});

    if (window.gstPortalHost?.onBanner) window.gstPortalHost.onBanner(setNote);
    if (window.gstPortalHost?.onFYQueue) window.gstPortalHost.onFYQueue(renderFYStrip);

    // v5.0 Auto-Detect Filed / Pending automatically on Returns Dashboard or Track Return Status!
    if (!window.__gstflowAutoObs) {
      window.__gstflowAutoObs = true;
      let lastHash = '';
      let debounceTm = null;
      const shouldAutoScan = () => /return\\.gst\\.gov\\.in\\/returns\\/auth\\/dashboard|services\\.gst\\.gov\\.in\\/services\\/auth\\/trackreturn/i.test(location.href);
      const tryAutoScan = async () => {
        if (!shouldAutoScan() || !window.gstPortalHost) return;
        const txt = (document.body?.innerText || '').trim();
        if (txt.length < 120) return;
        if (!/GSTR[\\s-]*(1|3B)/i.test(txt)) return;
        const sig = location.href + '::' + txt.length + '::' + txt.slice(0, 120);
        if (sig === lastHash) return;
        lastHash = sig;
        setNote('Auto-checking Filed/Pending status...');
        const r = await window.gstPortalHost.submitPageText(location.href, txt);
        if (r && r.ok && r.message) setNote('Auto: ' + r.message);
      };
      const scheduleScan = () => {
        clearTimeout(debounceTm);
        debounceTm = setTimeout(tryAutoScan, 2500);
      };
      scheduleScan();
      const obs = new MutationObserver(() => { if (shouldAutoScan()) scheduleScan(); });
      obs.observe(document.body, { childList: true, subtree: true });
    }
  })();`;
  win.webContents.executeJavaScript(js).catch(() => {});
}

// Assisted Official GST Portal Window (user signs in & solves CAPTCHA themselves safely; downloads auto-save by Client Name!)
function openGSTPortalWindow(opts = {}) {
  attachPortalDownloadHook();
  const client = resolveClientByIdOrFirst(opts?.clientId);
  if (client) activePortalClient = client;
  const targetUrl = getPortalTargetUrl(opts?.targetPage || 'login');
  portalLastAutoFillUrl = '';
  if (client) cloudSync.logActivity('portal_opened', `Opened GST Portal for ${client.name} (${opts?.targetPage || 'login'})`, 'info');

  if (gstPortalWindow && !gstPortalWindow.isDestroyed()) {
    gstPortalWindow.setTitle(`GST Portal — ${activePortalClient ? activePortalClient.name : 'Select Client'} (Auto-Save Active)`);
    if (opts?.targetPage) gstPortalWindow.loadURL(targetUrl);
    else injectPortalToolbar(gstPortalWindow);
    gstPortalWindow.show();
    gstPortalWindow.focus();
    broadcastFYQueue();
    if (opts?.autoFill !== false && /\/services\/login/i.test(gstPortalWindow.webContents.getURL())) {
      setTimeout(() => fillCredentialsInPortalWindow(gstPortalWindow), 500);
    }
    return { ok: true, clientName: activePortalClient?.name || '' };
  }

  const iconPath = path.join(__dirname, 'app', 'icon.png');
  gstPortalWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    title: `GST Portal — ${activePortalClient ? activePortalClient.name : 'Select Client'} (Auto-Save Active)`,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload-portal.js'),
      partition: 'persist:gstportal',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Keep GST Portal popups (like Challan PDF preview tabs) in the same session so will-download catches them!
  gstPortalWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isGstPortalUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1120, height: 780,
          webPreferences: { partition: 'persist:gstportal', contextIsolation: true, nodeIntegration: false, sandbox: true }
        }
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  gstPortalWindow.webContents.on('did-finish-load', () => {
    injectPortalToolbar(gstPortalWindow);
    broadcastFYQueue();
    const u = gstPortalWindow.webContents.getURL();
    if (opts?.autoFill !== false && /\/services\/login/i.test(u) && portalLastAutoFillUrl !== u && activePortalClient) {
      portalLastAutoFillUrl = u;
      setTimeout(() => fillCredentialsInPortalWindow(gstPortalWindow), 900);
    }
  });

  gstPortalWindow.loadURL(targetUrl);
  gstPortalWindow.on('closed', () => { gstPortalWindow = null; });
  return { ok: true, clientName: activePortalClient?.name || '' };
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
ipcMain.handle('gst:openPortal', async (_e, opts) => openGSTPortalWindow(opts || {}));
ipcMain.handle('gst:openTrackPortal', async (_e, gstin) => {
  if (gstin) clipboard.writeText(String(gstin).toUpperCase());
  const clients = store.readJSON(store.files.clients(), []);
  const matched = gstin ? clients.find(c => String(c.gstin || '').toUpperCase() === String(gstin).toUpperCase()) : null;
  return openGSTPortalWindow({ clientId: matched?.id, targetPage: 'searchtp', autoFill: false });
});

// Local DPAPI-Encrypted Portal Credential Vault IPC (never sent to cloud!)
ipcMain.handle('portal:saveCred', async (_e, payload) => ({ ok: true, creds: store.saveClientPortalCred(payload || {}) }));
ipcMain.handle('portal:listCreds', async () => store.listPortalCredsMasked());
ipcMain.handle('portal:deleteCred', async (_e, clientId) => ({ ok: true, creds: store.deleteClientPortalCred(clientId) }));

// Sandboxed IPC strictly for assisted GST Portal floating bar
ipcMain.handle('portal:getContext', async () => ({
  client: activePortalClient ? { id: activePortalClient.id, name: activePortalClient.name, gstin: activePortalClient.gstin } : null
}));
ipcMain.handle('portal:requestFill', async () => fillCredentialsInPortalWindow(gstPortalWindow));
ipcMain.handle('portal:openActiveFolder', async () => {
  const dir = activePortalClient ? store.getClientFolder(activePortalClient.name) : store.getVaultRoot();
  await shell.openPath(dir);
  return { ok: true };
});
ipcMain.handle('portal:navigateTarget', async (_e, pageKey) => {
  if (gstPortalWindow && !gstPortalWindow.isDestroyed()) {
    gstPortalWindow.loadURL(getPortalTargetUrl(pageKey));
  }
  return { ok: true };
});
ipcMain.handle('portal:getFYQueue', async () => activeFYQueue);
ipcMain.handle('portal:clearFYQueue', async () => {
  activeFYQueue = null;
  broadcastFYQueue();
  return { ok: true };
});
ipcMain.handle('portal:startFYQueue', async (_e, { kind = 'gstr3b', clientId, fy = '2026-27' }) => {
  const client = resolveClientByIdOrFirst(clientId);
  const months = gspService.fyPeriodList(fy, { includeFuture: false }).map(m => ({ ...m, done: false, fileName: '' }));
  activeFYQueue = {
    kind: kind === 'gstr2b' ? 'gstr2b' : 'gstr3b',
    fy,
    clientId: client?.id || '',
    clientName: client?.name || 'All Clients',
    months,
    doneCount: 0,
    startedAt: new Date().toISOString()
  };
  openGSTPortalWindow({ clientId: client?.id, targetPage: 'returns' });
  broadcastFYQueue();
  store.appendLog({
    type: `fy_${activeFYQueue.kind}_queue`,
    status: 'info',
    clientId: client?.id || '',
    clientName: client?.name || '',
    message: `Started Assisted FY ${fy} ${activeFYQueue.kind.toUpperCase()} download queue (${months.length} months)`
  });
  cloudSync.logActivity(`fy_${activeFYQueue.kind}_queue`, `Started FY ${fy} ${activeFYQueue.kind.toUpperCase()} queue for ${activeFYQueue.clientName} (${months.length} months)`, 'info');
  return { ok: true, queue: activeFYQueue };
});
ipcMain.handle('portal:verifyText', async (_e, { pageUrl, text }) => {
  if (!isGstPortalUrl(pageUrl)) return { ok: false, message: 'Only official GST Portal pages can be verified.' };
  const client = activePortalClient || store.readJSON(store.files.clients(), [])[0];
  if (!client) return { ok: false, message: 'Select a client in GSTFlow Pro first.' };
  const fallback = gspService.prevMonthPeriod();
  const parsed = parsePortalStatusText(text, fallback);
  if (!parsed.length) {
    return { ok: false, message: 'Open Returns Dashboard or Track Return Status table first, then click Verify.' };
  }
  let filedCount = 0;
  let pendingList = [];
  const cfg = store.getConfig();
  for (const rec of parsed) {
    if (rec.status === 'Filed') {
      filedCount += 1;
      store.setFilingStatus({
        clientId: client.id,
        period: rec.period,
        form: rec.form,
        status: 'Filed',
        arn: rec.arn || '',
        filedDate: new Date().toISOString().slice(0, 10),
        source: 'portal_verify',
        fileName: ''
      });
    } else {
      pendingList.push(rec);
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('filing:updated', store.getFilingStatusMap());
    mainWindow.webContents.send('portal:verified', { clientId: client.id, clientName: client.name, filedCount, pendingCount: pendingList.length, records: parsed });
  }
  const verifyMsg = `Portal verified ${client.name}: ${filedCount} Filed, ${pendingList.length} Pending/Unfiled.`;
  store.appendLog({
    type: 'portal_verify',
    status: pendingList.length ? 'warning' : 'success',
    clientId: client.id,
    clientName: client.name,
    message: verifyMsg
  });
  cloudSync.logActivity('portal_verify', verifyMsg, pendingList.length ? 'warning' : 'success');
  // Auto-queue free WhatsApp reminders for unfiled returns!
  if (cfg.freeAutoRemindUnfiled !== false && pendingList.length) {
    for (const pRec of pendingList.slice(0, 2)) {
      const kind = pRec.form === 'GSTR1' ? 'gstr1_unfiled' : 'gstr3b_unfiled';
      await scheduler.dispatchToClient({ kind, client, period: pRec.period });
    }
  }
  const msg = `Verified ${client.name}: ${filedCount} Filed, ${pendingList.length} Pending${pendingList.length && cfg.freeAutoRemindUnfiled !== false ? ' (WA reminder queued!)' : ''}`;
  sendToastNotification('GST Portal Status Verified', msg, 'filing');
  return { ok: true, message: msg, filedCount, pendingCount: pendingList.length };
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
ipcMain.handle('gsp:fetchFullYear', async (_e, { kind, client, fy }) => {
  const res = await gspService.fetchFullYearGSP({
    kind,
    client,
    fy,
    onProgress: (prog) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('portal:fyProgress', { kind, fy, clientName: client?.name || '', ...prog });
      }
    }
  });
  if (res.ok) {
    cloudSync.logActivity(`fy_${kind}_bulk`, `Downloaded FY ${fy} ${String(kind).toUpperCase()} for ${client?.name || 'client'}: ${res.saved}/${res.total} saved`, 'success');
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
  cloudSync.logActivity('free_wa_handoff', `Dispatched WA Web chat for ${item.clientName}`, 'success');
  refreshTrayMenu();
  return { ok: true, fileRevealed: !!(item.filePath && fs.existsSync(item.filePath)) };
});
ipcMain.handle('automation:launchFreeMode', async () => {
  store.saveConfig({ watchDownloads: true, remindersEnabled: true });
  watcher.scan();
  openGSTPortalWindow();
  openWhatsAppWindow('https://web.whatsapp.com/');
  store.appendLog({ type: 'free_mode_launched', status: 'success', message: 'Launched Zero-API Free Auto Mode (GST Portal + Downloads Watcher + WhatsApp Web QR)' });
  cloudSync.logActivity('free_mode_launched', 'Launched Zero-API Free Auto Mode (Portal + Watcher + WA Web)', 'success');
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
  cloudSync.logActivity('dry_run_test', `Ran full dry-run pipeline for ${c.name}`, 'success');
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
      version: 'v5.0.0',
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
    cloudSync.pushSnapshotNow();
  }
});

const tunnelManager = new TunnelManager({
  onUpdate: (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('admin:tunnel', info);
    }
  }
});

const cloudSync = new CloudSyncManager({
  getSnapshot: () => {
    const cfg = store.getConfig();
    const clients = store.readJSON(store.files.clients(), []);
    const rems = store.readJSON(store.files.reminders(), []);
    const queue = store.getQueue();
    const logs = store.getLogs();
    const filingMap = store.getFilingStatusMap();
    const fVals = Object.values(filingMap || {});
    const filedCount = fVals.filter(v => v && v.status === 'Filed').length;
    const overdueCount = logs.filter(l => l.type && l.type.startsWith('unfiled_') && l.status === 'error').length;
    const pendingFiling = Math.max(0, clients.length * 2 - filedCount);
    return {
      appUserName: cfg.appUserName || '',
      appUserMobile: cfg.appUserMobile || '',
      appUserState: cfg.appUserState || '',
      onboardingDone: !!cfg.onboardingDone,
      activeCompanyName: cfg.businessName || 'Sharma Tax & Trade Co.',
      activeCompanyGstin: cfg.gstin || '',
      activeTab: cfg.activeTab || 'dashboard',
      appLocked: !!cfg.appLocked,
      appLockMessage: cfg.appLockMessage || '',
      businessName: cfg.businessName || '',
      gstin: cfg.gstin || '',
      waNumber: cfg.waNumber || '',
      invoicePrefix: cfg.invoicePrefix || 'STT/26-27/',
      autoStart: !!cfg.autoStart,
      remindersEnabled: !!cfg.remindersEnabled,
      unfiledRemindersEnabled: cfg.unfiledRemindersEnabled !== false,
      watchDownloads: !!cfg.watchDownloads,
      notifyDaysBefore: Number(cfg.notifyDaysBefore) || 3,
      clientsCount: clients.length,
      activeReminders: rems.filter(r => r && !r.done).length,
      pendingQueue: queue.filter(q => q && q.status === 'pending').length,
      overdueCount,
      filingSummary: { filed: filedCount, pending: pendingFiling, overdue: overdueCount }
    };
  },
  onStatusChange: (status) => {
    if (status.connected && status.sessionStatus === 'active') {
      store.saveConfig({ cloudLoggedOut: false });
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cloud:logoutUI', { loggedOut: false, reason: '' });
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cloud:statusUI', status);
    }
  },
  onCommand: async (cmd) => {
    const action = String(cmd.action || '');
    const payload = cmd.payload || {};
    if (action === 'logout') {
      const reason = String(payload.reason || 'Your session was signed out remotely by the Administrator (Ankit Patel).').slice(0, 240);
      store.saveConfig({ cloudLoggedOut: true, appLockMessage: reason });
      store.appendLog({ type: 'remote_logout', status: 'error', message: `Remote logout executed by ${cmd.issuedBy || 'Developer'} — ${reason}` });
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cloud:logoutUI', { loggedOut: true, reason });
      }
      sendToastNotification('Signed Out by Administrator', reason, 'settings');
      return { ok: true, detail: 'PC session signed out.' };
    }
    if (action === 'lock') {
      const msg = String(payload.message || 'This application has been locked by the Administrator (Ankit Patel).').slice(0, 240);
      store.saveConfig({ appLocked: true, appLockMessage: msg });
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('admin:lock', { locked: true, message: msg });
      sendToastNotification('App Locked by Administrator', msg, 'dashboard');
      return { ok: true, detail: 'PC app locked.' };
    }
    if (action === 'unlock') {
      store.saveConfig({ appLocked: false });
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('admin:lock', { locked: false, message: '' });
      sendToastNotification('App Unlocked', 'Unlocked remotely by Administrator.', 'dashboard');
      return { ok: true, detail: 'PC app unlocked.' };
    }
    if (action === 'pause_automation') {
      store.saveConfig({ remindersEnabled: false, watchDownloads: false });
      refreshTrayMenu();
      sendToastNotification('Automation Paused', 'Paused remotely by Administrator.', 'automation');
      return { ok: true, detail: 'Automation paused.' };
    }
    if (action === 'resume_automation') {
      store.saveConfig({ remindersEnabled: true, watchDownloads: true });
      refreshTrayMenu();
      sendToastNotification('Automation Resumed', 'Resumed remotely by Administrator.', 'automation');
      return { ok: true, detail: 'Automation resumed.' };
    }
    if (action === 'update_settings' && payload.settings && typeof payload.settings === 'object') {
      const s = payload.settings;
      const patch = {};
      if (typeof s.businessName === 'string') patch.businessName = s.businessName;
      if (typeof s.gstin === 'string') patch.gstin = s.gstin.toUpperCase();
      if (typeof s.waNumber === 'string') patch.waNumber = s.waNumber;
      if (typeof s.invoicePrefix === 'string') patch.invoicePrefix = s.invoicePrefix;
      if (typeof s.appUserName === 'string') patch.appUserName = s.appUserName;
      if (typeof s.appLockMessage === 'string') patch.appLockMessage = s.appLockMessage;
      if (typeof s.autoStart === 'boolean') { patch.autoStart = s.autoStart; applyLoginSetting(s.autoStart); }
      if (typeof s.remindersEnabled === 'boolean') patch.remindersEnabled = s.remindersEnabled;
      if (typeof s.unfiledRemindersEnabled === 'boolean') patch.unfiledRemindersEnabled = s.unfiledRemindersEnabled;
      if (typeof s.watchDownloads === 'boolean') patch.watchDownloads = s.watchDownloads;
      if (s.notifyDaysBefore !== undefined && Number.isFinite(Number(s.notifyDaysBefore))) {
        patch.notifyDaysBefore = Math.max(0, Math.min(30, Math.round(Number(s.notifyDaysBefore))));
      }
      store.saveConfig(patch);
      refreshTrayMenu();
      store.appendLog({ type: 'remote_settings', status: 'info', message: `Remote settings applied from mobile: ${Object.keys(patch).join(', ')}` });
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cloud:settingsUI', patch);
      }
      sendToastNotification('Settings Updated Remotely', `Applied: ${Object.keys(patch).join(', ')}`, 'settings');
      cloudSync.pushSnapshotNow();
      return { ok: true, detail: `Updated ${Object.keys(patch).length} setting(s).` };
    }
    if (action === 'check_now') {
      watcher.scan();
      await scheduler.tick();
      return { ok: true, detail: 'Watcher & scheduler executed.' };
    }
    if (action === 'notify') {
      sendToastNotification('Administrator Alert (Ankit Patel)', String(payload.message || 'Check GSTFlow Pro.'), 'dashboard');
      return { ok: true, detail: 'Notification shown.' };
    }
    if (action === 'quit') {
      sendToastNotification('GSTFlow Pro Stopping', 'Closed remotely from Developer Mobile Console.');
      setTimeout(() => { isQuitting = true; app.quit(); }, 450);
      return { ok: true, detail: 'Quitting app.' };
    }
    return { ok: false, detail: `Unknown action: ${action}` };
  }
});

// Always-on monitoring: no operator sign-out / disable IPC is exposed (only remote admin logout signs out a session)
ipcMain.handle('cloud:getStatus', async () => ({
  ...cloudSync.getStatus(),
  cloudLoggedOut: !!store.getConfig().cloudLoggedOut
}));
ipcMain.handle('cloud:signIn', async () => {
  store.saveConfig({ cloudLoggedOut: false });
  return cloudSync.openSignInWindow();
});
ipcMain.handle('cloud:logActivity', async (_e, ev) => {
  if (ev && ev.message) cloudSync.logActivity(ev.type, ev.message, ev.status || 'info', ev.companyName || '');
  return { ok: true };
});
ipcMain.handle('cloud:pushProfile', async (_e, payload) => {
  if (payload && typeof payload === 'object') {
    const patch = {};
    if (typeof payload.businessName === 'string') patch.businessName = payload.businessName;
    if (typeof payload.gstin === 'string') patch.gstin = payload.gstin.toUpperCase();
    if (typeof payload.waNumber === 'string') patch.waNumber = payload.waNumber;
    if (typeof payload.invoicePrefix === 'string') patch.invoicePrefix = payload.invoicePrefix;
    if (typeof payload.appUserName === 'string') patch.appUserName = payload.appUserName;
    if (typeof payload.appUserMobile === 'string') patch.appUserMobile = payload.appUserMobile;
    if (typeof payload.appUserState === 'string') patch.appUserState = payload.appUserState;
    if (typeof payload.onboardingDone === 'boolean') patch.onboardingDone = payload.onboardingDone;
    if (typeof payload.activeTab === 'string') patch.activeTab = payload.activeTab;
    if (Object.keys(patch).length) store.saveConfig(patch);
  }
  cloudSync.pushSnapshotNow();
  return { ok: true };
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
  cloudSync.pushSnapshotNow();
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
  cloudSync.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(false);
    else showMainWindow();
  });
});

app.on('before-quit', () => { isQuitting = true; scheduler.stop(); watcher.stop(); cloudSync.stop(); tunnelManager.stop(); remoteAdmin.stop(); });
app.on('window-all-closed', () => { if (isQuitting) app.quit(); });
