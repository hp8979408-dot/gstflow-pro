'use strict';

const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const DEFAULT_PORT = 4877;

function generatePin() {
  return String(crypto.randomInt(100000, 999999));
}

function getLocalIPv4s() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) ips.push(ni.address);
    }
  }
  return ips;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

class RemoteAdminServer {
  constructor({ getAppSnapshot, onControl }) {
    this.getAppSnapshot = getAppSnapshot;
    this.onControl = onControl;
    this.server = null;
    this.sessions = new Map(); // token -> createdAt
    this.failedAttempts = new Map(); // ip -> { count, lockedUntil }
    this.startedAt = new Date().toISOString();
    this.lastMobileSeen = null;
  }

  ensureConfig() {
    const cfg = store.getConfig();
    let changed = false;
    const patch = {};
    if (cfg.remoteAdminEnabled === undefined) { patch.remoteAdminEnabled = false; changed = true; }
    if (!cfg.remoteAdminPort) { patch.remoteAdminPort = DEFAULT_PORT; changed = true; }
    if (!cfg.remoteAdminPin) { patch.remoteAdminPin = generatePin(); changed = true; }
    if (cfg.appLocked === undefined) { patch.appLocked = false; changed = true; }
    if (cfg.appLockMessage === undefined) {
      patch.appLockMessage = 'This application has been temporarily paused by the Developer (Ankit Patel).';
      changed = true;
    }
    return changed ? store.saveConfig(patch) : cfg;
  }

  getInfo() {
    const cfg = this.ensureConfig();
    const ips = getLocalIPv4s();
    const port = Number(cfg.remoteAdminPort) || DEFAULT_PORT;
    return {
      enabled: !!cfg.remoteAdminEnabled,
      running: !!this.server,
      port,
      pin: cfg.remoteAdminPin,
      urls: ips.map(ip => `http://${ip}:${port}`),
      localUrl: `http://127.0.0.1:${port}`,
      appLocked: !!cfg.appLocked,
      appLockMessage: cfg.appLockMessage,
      lastMobileSeen: this.lastMobileSeen
    };
  }

  regeneratePin() {
    this.sessions.clear();
    store.saveConfig({ remoteAdminPin: generatePin() });
    store.appendLog({ type: 'admin_pin_reset', status: 'info', message: 'Developer Remote Admin PIN regenerated (all mobile sessions signed out).' });
    return this.getInfo();
  }

  setEnabled(enabled) {
    store.saveConfig({ remoteAdminEnabled: !!enabled });
    if (enabled) this.start();
    else this.stop();
    return this.getInfo();
  }

  isAuthorized(req) {
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token || !this.sessions.has(token)) return false;
    const age = Date.now() - this.sessions.get(token);
    if (age > 24 * 3600 * 1000) { this.sessions.delete(token); return false; }
    this.lastMobileSeen = new Date().toISOString();
    return true;
  }

  readBody(req) {
    return new Promise((resolve) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 65536) { req.destroy(); resolve({}); }
      });
      req.on('end', () => {
        try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
      });
      req.on('error', () => resolve({}));
    });
  }

  sendJSON(res, code, data) {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(data));
  }

  start() {
    const cfg = this.ensureConfig();
    if (!cfg.remoteAdminEnabled || this.server) return;
    const port = Number(cfg.remoteAdminPort) || DEFAULT_PORT;

    this.server = http.createServer(async (req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const ip = req.socket?.remoteAddress || 'unknown';

      // Serve mobile-first Developer Admin PWA
      if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html')) {
        const htmlPath = path.join(__dirname, '..', 'app', 'admin-mobile.html');
        if (fs.existsSync(htmlPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          fs.createReadStream(htmlPath).pipe(res);
          return;
        }
        res.writeHead(404); res.end('admin-mobile.html missing'); return;
      }

      if (req.method === 'GET' && urlPath === '/api/ping') {
        return this.sendJSON(res, 200, { ok: true, app: 'GSTFlow Pro Developer Admin', author: 'Ankit Patel' });
      }

      // Authenticate with 6-digit Pairing PIN (rate-limited: 5 attempts -> 5 min lockout)
      if (req.method === 'POST' && urlPath === '/api/auth') {
        const att = this.failedAttempts.get(ip) || { count: 0, lockedUntil: 0 };
        if (Date.now() < att.lockedUntil) {
          const waitSec = Math.ceil((att.lockedUntil - Date.now()) / 1000);
          return this.sendJSON(res, 429, { ok: false, message: `Too many wrong attempts. Try again in ${waitSec}s.` });
        }
        const body = await this.readBody(req);
        const curPin = store.getConfig().remoteAdminPin;
        if (!safeEqual(String(body.pin || '').trim(), String(curPin))) {
          att.count += 1;
          if (att.count >= 5) { att.lockedUntil = Date.now() + 5 * 60 * 1000; att.count = 0; }
          this.failedAttempts.set(ip, att);
          return this.sendJSON(res, 401, { ok: false, message: 'Invalid Pairing PIN.' });
        }
        this.failedAttempts.delete(ip);
        const token = crypto.randomBytes(24).toString('hex');
        this.sessions.set(token, Date.now());
        this.lastMobileSeen = new Date().toISOString();
        store.appendLog({ type: 'admin_login', status: 'info', message: `Developer mobile connected from ${ip}` });
        return this.sendJSON(res, 200, { ok: true, token });
      }

      if (urlPath === '/api/logout' && req.method === 'POST') {
        const auth = String(req.headers.authorization || '');
        if (auth.startsWith('Bearer ')) this.sessions.delete(auth.slice(7).trim());
        return this.sendJSON(res, 200, { ok: true });
      }

      // Protected Developer Endpoints
      if (!this.isAuthorized(req)) {
        return this.sendJSON(res, 401, { ok: false, message: 'Unauthorized. Please enter Pairing PIN.' });
      }

      if (req.method === 'GET' && urlPath === '/api/status') {
        const snap = this.getAppSnapshot ? this.getAppSnapshot() : {};
        return this.sendJSON(res, 200, {
          ok: true,
          host: os.hostname(),
          platform: process.platform,
          uptimeSec: Math.floor(process.uptime()),
          startedAt: this.startedAt,
          serverTime: new Date().toISOString(),
          lastMobileSeen: this.lastMobileSeen,
          ...snap
        });
      }

      if (req.method === 'POST' && urlPath === '/api/control') {
        const body = await this.readBody(req);
        const action = String(body.action || '');
        const allowed = new Set(['lock', 'unlock', 'pause_automation', 'resume_automation', 'check_now', 'notify', 'quit']);
        if (!allowed.has(action)) {
          return this.sendJSON(res, 400, { ok: false, message: `Unsupported action: ${action}` });
        }
        if (action === 'lock') {
          store.saveConfig({
            appLocked: true,
            appLockMessage: String(body.message || 'This app has been temporarily locked by the Developer (Ankit Patel).').slice(0, 240)
          });
        } else if (action === 'unlock') {
          store.saveConfig({ appLocked: false });
        } else if (action === 'pause_automation') {
          store.saveConfig({ remindersEnabled: false, watchDownloads: false });
        } else if (action === 'resume_automation') {
          store.saveConfig({ remindersEnabled: true, watchDownloads: true });
        }
        store.appendLog({
          type: `remote_${action}`,
          status: action === 'lock' || action === 'quit' ? 'error' : 'info',
          message: `Developer remote command executed: ${action}${body.message ? ` — "${String(body.message).slice(0, 80)}"` : ''}`
        });
        if (this.onControl) this.onControl(action, body);
        return this.sendJSON(res, 200, { ok: true, action, appLocked: !!store.getConfig().appLocked });
      }

      return this.sendJSON(res, 404, { ok: false, message: 'Not found' });
    });

    this.server.on('error', (err) => {
      store.appendLog({ type: 'admin_server_error', status: 'error', message: `Remote Admin port ${port} failed: ${err.message}` });
      this.server = null;
    });

    this.server.listen(port, '0.0.0.0', () => {
      store.appendLog({ type: 'admin_server_start', status: 'success', message: `Developer Mobile Server listening on port ${port}` });
    });
  }

  stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.sessions.clear();
  }
}

module.exports = { RemoteAdminServer, getLocalIPv4s, generatePin, DEFAULT_PORT };
