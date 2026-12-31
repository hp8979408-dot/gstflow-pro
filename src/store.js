'use strict';

const fs = require('fs');
const path = require('path');

let electronApp = null;
let safeStorage = null;
try {
  const electron = require('electron');
  electronApp = electron.app;
  safeStorage = electron.safeStorage;
} catch {}

function sanitizeName(s) {
  return String(s || 'General').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 64) || 'General';
}

function getDataRoot() {
  const base = electronApp ? electronApp.getPath('documents') : path.join(require('os').homedir(), 'Documents');
  const root = path.join(base, 'GSTFlowPro');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function getVaultRoot() {
  const root = path.join(getDataRoot(), 'Clients');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function getClientFolder(clientName, category) {
  const dir = category
    ? path.join(getVaultRoot(), sanitizeName(clientName), sanitizeName(category))
    : path.join(getVaultRoot(), sanitizeName(clientName));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const files = {
  config: () => path.join(getDataRoot(), 'desktop-config.json'),
  clients: () => path.join(getDataRoot(), 'clients.json'),
  reminders: () => path.join(getDataRoot(), 'reminders.json'),
  firedLog: () => path.join(getDataRoot(), 'reminder-log.json'),
  autoLog: () => path.join(getDataRoot(), 'automation-log.json'),
  seenDownloads: () => path.join(getDataRoot(), 'seen-downloads.json'),
  secrets: () => path.join(getDataRoot(), 'secrets.enc.json'),
  queue: () => path.join(getDataRoot(), 'wa-queue.json'),
  filingStatus: () => path.join(getDataRoot(), 'filing-status.json'),
  portalCreds: () => path.join(getDataRoot(), 'portal-creds.enc.json')
};

function readJSON(fp, fallback) {
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {}
  return fallback;
}

function writeJSON(fp, data) {
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf8');
}

// Encrypt API secrets using OS-native DPAPI / Keychain (safeStorage)
function saveSecrets(obj) {
  const prev = loadSecrets();
  const merged = { ...prev };
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === '__KEEP__') continue;
    merged[k] = String(v || '').trim();
  }
  const json = JSON.stringify(merged);
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(json).toString('base64');
    writeJSON(files.secrets(), { encrypted: true, data: enc });
  } else {
    writeJSON(files.secrets(), { encrypted: false, data: Buffer.from(json, 'utf8').toString('base64') });
  }
  return getMaskedSecrets();
}

function loadSecrets() {
  const raw = readJSON(files.secrets(), null);
  if (!raw || !raw.data) {
    return { gspClientId: '', gspClientSecret: '', gspUsername: '', waPhoneNumberId: '', waAccessToken: '' };
  }
  try {
    const buf = Buffer.from(raw.data, 'base64');
    const txt = raw.encrypted && safeStorage && safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString('utf8');
    return JSON.parse(txt);
  } catch {
    return { gspClientId: '', gspClientSecret: '', gspUsername: '', waPhoneNumberId: '', waAccessToken: '' };
  }
}

function getMaskedSecrets() {
  const s = loadSecrets();
  const mask = (v) => v ? `${v.slice(0, 4)}••••${v.slice(-3)}` : '';
  return {
    gspConfigured: !!(s.gspClientId && s.gspClientSecret),
    waCloudConfigured: !!(s.waPhoneNumberId && s.waAccessToken),
    gspClientIdMasked: mask(s.gspClientId),
    gspUsername: s.gspUsername || '',
    waPhoneNumberIdMasked: mask(s.waPhoneNumberId)
  };
}

function defaultConfig() {
  return {
    autoStart: true,
    remindersEnabled: true,
    unfiledRemindersEnabled: true,
    notifyDaysBefore: 3,
    watchDownloads: true,
    downloadsPath: '',
    gspBaseUrl: '',
    gspAuthTokenEndpoint: '/taxpayerapi/v1.0/authenticate',
    gspGstr2bEndpoint: '/gstr2b/v1.0/returns',
    gspGstr3bEndpoint: '/gstr3b/v1.0/returns',
    gspChallanEndpoint: '/payments/v1.0/challan',
    gspTrackEndpoint: '/returns/v1.0/track',
    waApiVersion: 'v21.0',
    waAutoSendEnabled: true,
    businessName: 'Sharma Tax & Trade Co.',
    gstin: '27AABCU9603R1ZN',
    waNumber: '919820012345',
    invoicePrefix: 'STT/26-27/',
    appUserName: '',
    appUserMobile: '',
    appUserState: '27 - Maharashtra',
    onboardingDone: false,
    activeTab: 'dashboard',
    cloudLoggedOut: false,
    freeAutoOpenWA: true,
    freeAutoRemindUnfiled: true
  };
}

function loadPortalCredsRaw() {
  const raw = readJSON(files.portalCreds(), null);
  if (!raw || !raw.data) return {};
  try {
    const buf = Buffer.from(raw.data, 'base64');
    const txt = raw.encrypted && safeStorage && safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString('utf8');
    const parsed = JSON.parse(txt);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePortalCredsRaw(map) {
  const json = JSON.stringify(map || {});
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(json).toString('base64');
    writeJSON(files.portalCreds(), { encrypted: true, data: enc });
  } else {
    writeJSON(files.portalCreds(), { encrypted: false, data: Buffer.from(json, 'utf8').toString('base64') });
  }
}

// Store client GST Portal ID/Password locally encrypted (NEVER synced to cloud!)
function saveClientPortalCred({ clientId, username, password }) {
  const id = String(clientId || '').trim();
  if (!id) return listPortalCredsMasked();
  const map = loadPortalCredsRaw();
  const prev = map[id] || { username: '', password: '' };
  const nextUser = username !== undefined ? String(username || '').trim() : prev.username;
  const nextPass = password === '__KEEP__' ? prev.password : String(password || '');
  if (!nextUser && !nextPass) {
    delete map[id];
  } else {
    map[id] = { username: nextUser, password: nextPass, updatedAt: new Date().toISOString() };
  }
  writePortalCredsRaw(map);
  return listPortalCredsMasked();
}

function getClientPortalCred(clientId) {
  const id = String(clientId || '').trim();
  if (!id) return null;
  const rec = loadPortalCredsRaw()[id];
  return rec ? { clientId: id, username: rec.username || '', password: rec.password || '' } : null;
}

function deleteClientPortalCred(clientId) {
  const id = String(clientId || '').trim();
  const map = loadPortalCredsRaw();
  delete map[id];
  writePortalCredsRaw(map);
  return listPortalCredsMasked();
}

function listPortalCredsMasked() {
  const map = loadPortalCredsRaw();
  const out = {};
  for (const [id, rec] of Object.entries(map)) {
    out[id] = {
      username: rec.username || '',
      hasPassword: !!rec.password,
      updatedAt: rec.updatedAt || ''
    };
  }
  return out;
}

function getConfig() {
  return { ...defaultConfig(), ...readJSON(files.config(), {}) };
}

function saveConfig(patch) {
  const next = { ...getConfig(), ...patch };
  writeJSON(files.config(), next);
  return next;
}

function setFilingStatus({ clientId, period, form, status = 'Filed', arn = '', filedDate = '', source = 'manual', fileName = '' }) {
  if (!clientId || !period || !form) return null;
  const map = readJSON(files.filingStatus(), {});
  const normForm = String(form).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = `${clientId}::${period}::${normForm}`;
  map[key] = {
    clientId,
    period,
    form: normForm,
    status,
    arn: arn || map[key]?.arn || '',
    filedDate: filedDate || map[key]?.filedDate || new Date().toISOString().slice(0, 10),
    source,
    fileName: fileName || map[key]?.fileName || '',
    updatedAt: new Date().toISOString()
  };
  writeJSON(files.filingStatus(), map);
  return map[key];
}

function getFilingStatusMap() {
  return readJSON(files.filingStatus(), {});
}

function appendLog(entry) {
  const log = readJSON(files.autoLog(), []);
  log.unshift({
    id: `LOG-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    timestamp: new Date().toISOString(),
    ...entry
  });
  writeJSON(files.autoLog(), log.slice(0, 500));
  return log[0];
}

function getLogs() { return readJSON(files.autoLog(), []); }

function enqueueWA(item) {
  const q = readJSON(files.queue(), []);
  const rec = {
    id: `WAQ-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    status: 'pending',
    ...item
  };
  q.unshift(rec);
  writeJSON(files.queue(), q.slice(0, 200));
  return rec;
}

function getQueue() { return readJSON(files.queue(), []); }

module.exports = {
  sanitizeName,
  getDataRoot,
  getVaultRoot,
  getClientFolder,
  files,
  readJSON,
  writeJSON,
  saveSecrets,
  loadSecrets,
  getMaskedSecrets,
  saveClientPortalCred,
  getClientPortalCred,
  deleteClientPortalCred,
  listPortalCredsMasked,
  getConfig,
  saveConfig,
  setFilingStatus,
  getFilingStatusMap,
  appendLog,
  getLogs,
  enqueueWA,
  getQueue
};
