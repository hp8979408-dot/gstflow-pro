'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
let BrowserWindow = null;
let ipcMain = null;
try {
  const electron = require('electron');
  BrowserWindow = electron.BrowserWindow;
  ipcMain = electron.ipcMain;
} catch {}
const store = require('./store');

let cloudConfig = { defaultCloudUrl: '' };
try {
  cloudConfig = require('./cloudConfig');
} catch {}

function getSafeOsUsername() {
  try {
    return os.userInfo().username || process.env.USERNAME || process.env.USER || 'Windows User';
  } catch {
    return process.env.USERNAME || process.env.USER || 'Windows User';
  }
}

function generateDeviceId() {
  const hostSlug = String(os.hostname() || 'PC').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14) || 'PC';
  const rand = crypto.randomBytes(6).toString('hex');
  return `PC-${hostSlug}-${rand}`;
}

class CloudSyncManager {
  constructor({ getSnapshot, onCommand, onStatusChange }) {
    this.getSnapshot = getSnapshot;
    this.onCommand = onCommand;
    this.onStatusChange = onStatusChange;
    this.bridgeWin = null;
    this.authWin = null;
    this.ipcBound = false;
    this.status = {
      connected: false,
      sessionStatus: 'signed_out',
      email: '',
      displayName: '',
      uid: '',
      lastSyncAt: null,
      error: ''
    };
    this.sessionStartedAt = new Date().toISOString();
    this.activityBuffer = [];
  }

  ensureDevice() {
    const cfg = store.getConfig();
    if (!cfg.cloudDeviceId) {
      const id = generateDeviceId();
      store.saveConfig({ cloudDeviceId: id });
      return id;
    }
    return cfg.cloudDeviceId;
  }

  getCloudUrl() {
    const cfg = store.getConfig();
    const override = String(cfg.cloudUrlOverride || '').trim().replace(/\/+$/, '');
    const def = String(cloudConfig.defaultCloudUrl || '').trim().replace(/\/+$/, '');
    return override || def;
  }

  getStatus() {
    const cfg = store.getConfig();
    return {
      defaultCloudUrl: String(cloudConfig.defaultCloudUrl || '').trim().replace(/\/+$/, ''),
      cloudUrl: this.getCloudUrl(),
      deviceId: this.ensureDevice(),
      osUsername: getSafeOsUsername(),
      hostname: os.hostname(),
      appUserName: cfg.appUserName || this.status.displayName || getSafeOsUsername(),
      businessName: cfg.businessName || '',
      gstin: cfg.gstin || '',
      onboardingDone: !!cfg.onboardingDone,
      ...this.status
    };
  }

  buildSnapshot() {
    const base = this.getSnapshot ? this.getSnapshot() : {};
    return {
      deviceId: this.ensureDevice(),
      osUsername: getSafeOsUsername(),
      hostname: os.hostname(),
      platform: process.platform,
      appVersion: '5.0.0',
      sessionStartedAt: this.sessionStartedAt,
      ...base
    };
  }

  bindIPC() {
    if (this.ipcBound) return;
    this.ipcBound = true;

    ipcMain.handle('cloud:getSnapshot', async () => this.buildSnapshot());

    ipcMain.on('cloud:status', (_evt, next) => {
      if (!next || typeof next !== 'object') return;
      this.status = {
        ...this.status,
        connected: !!next.connected,
        sessionStatus: next.sessionStatus || (next.connected ? 'active' : this.status.sessionStatus),
        email: typeof next.email === 'string' ? next.email : this.status.email,
        displayName: typeof next.displayName === 'string' ? next.displayName : this.status.displayName,
        uid: typeof next.uid === 'string' ? next.uid : this.status.uid,
        lastSyncAt: next.lastSyncAt || this.status.lastSyncAt,
        error: typeof next.error === 'string' ? next.error : ''
      };
      if (this.status.connected && this.activityBuffer.length) {
        this.flushActivityBuffer();
      }
      if (this.onStatusChange) this.onStatusChange(this.getStatus());
    });

    ipcMain.handle('cloud:command', async (_evt, cmd) => {
      if (!cmd || !cmd.action) return { ok: false, detail: 'Empty command' };
      try {
        const res = this.onCommand ? await this.onCommand(cmd) : { ok: true };
        return res || { ok: true };
      } catch (err) {
        return { ok: false, detail: err.message };
      }
    });

    ipcMain.on('cloud:closeAuth', () => {
      if (this.authWin && !this.authWin.isDestroyed()) {
        this.authWin.close();
      }
      this.authWin = null;
      this.pushSnapshotNow();
      this.flushActivityBuffer();
    });
  }

  flushActivityBuffer() {
    if (!this.bridgeWin || this.bridgeWin.isDestroyed()) return;
    while (this.activityBuffer.length) {
      const ev = this.activityBuffer.shift();
      try {
        this.bridgeWin.webContents.send('cloud:pushActivity', ev);
      } catch {
        this.activityBuffer.unshift(ev);
        break;
      }
    }
  }

  logActivity(type, message, status = 'info', companyName = '') {
    const cfg = store.getConfig();
    const ev = {
      type: String(type || 'activity').slice(0, 64),
      status: ['info', 'success', 'warning', 'error'].includes(status) ? status : 'info',
      message: String(message || '').trim().slice(0, 480),
      companyName: String(companyName || cfg.businessName || '').slice(0, 160),
      osUsername: getSafeOsUsername()
    };
    if (!ev.message) return;
    if (this.bridgeWin && !this.bridgeWin.isDestroyed() && this.status.connected) {
      try {
        this.bridgeWin.webContents.send('cloud:pushActivity', ev);
        return;
      } catch {}
    }
    this.activityBuffer.push(ev);
    if (this.activityBuffer.length > 40) this.activityBuffer.shift();
  }

  start() {
    this.ensureDevice();
    this.bindIPC();
    const url = this.getCloudUrl();
    if (!url || !/^https?:\/\//.test(url)) return;
    if (this.bridgeWin && !this.bridgeWin.isDestroyed()) return;

    this.bridgeWin = new BrowserWindow({
      show: false,
      width: 400,
      height: 400,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload-cloud.js'),
        partition: 'persist:gstcloud',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    this.bridgeWin.loadURL(`${url}/pc-auth.html?mode=bridge`).catch(() => {});
    this.bridgeWin.on('closed', () => { this.bridgeWin = null; });
  }

  openSignInWindow() {
    this.bindIPC();
    const url = this.getCloudUrl();
    if (!url || !/^https?:\/\//.test(url)) {
      return { ok: false, message: 'Cloud Hub URL is not configured.' };
    }
    if (this.authWin && !this.authWin.isDestroyed()) {
      this.authWin.show();
      this.authWin.focus();
      return { ok: true };
    }
    const iconPath = path.join(__dirname, '..', 'app', 'icon.png');
    this.authWin = new BrowserWindow({
      width: 500,
      height: 680,
      title: 'Sign in with Google — GSTFlow Pro v5.0 Cloud Link',
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload-cloud.js'),
        partition: 'persist:gstcloud',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    // Allow Firebase Google Sign-In OAuth popup window inside the same session partition
    this.authWin.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
      if (/^https:\/\/(accounts\.google\.com|[^/]+\.firebaseapp\.com|apis\.google\.com)\//.test(popupUrl)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 500,
            height: 640,
            webPreferences: {
              partition: 'persist:gstcloud',
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      }
      return { action: 'deny' };
    });
    this.authWin.loadURL(`${url}/pc-auth.html`).catch(() => {});
    this.authWin.on('closed', () => {
      this.authWin = null;
      if (!this.bridgeWin || this.bridgeWin.isDestroyed()) this.start();
    });
    return { ok: true };
  }

  pushSnapshotNow() {
    if (this.bridgeWin && !this.bridgeWin.isDestroyed()) {
      try {
        this.bridgeWin.webContents.send('cloud:pushSnapshot', this.buildSnapshot());
      } catch {}
    }
  }

  signOutLocal() {
    if (this.bridgeWin && !this.bridgeWin.isDestroyed()) {
      try {
        this.bridgeWin.webContents.send('cloud:requestSignOut');
      } catch {}
    }
    this.status = {
      ...this.status,
      connected: false,
      sessionStatus: 'signed_out',
      email: '',
      displayName: '',
      uid: ''
    };
    if (this.onStatusChange) this.onStatusChange(this.getStatus());
  }

  stop() {
    if (this.authWin && !this.authWin.isDestroyed()) {
      this.authWin.close();
      this.authWin = null;
    }
    if (this.bridgeWin && !this.bridgeWin.isDestroyed()) {
      this.bridgeWin.close();
      this.bridgeWin = null;
    }
  }
}

module.exports = { CloudSyncManager, getSafeOsUsername, generateDeviceId };
