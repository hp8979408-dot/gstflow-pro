'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gstDesktop', {
  isElectron: true,
  version: '5.0.0',
  platform: process.platform,
  // Document vault
  saveClientDoc: (payload) => ipcRenderer.invoke('doc:save', payload),
  openClientVault: (clientName) => ipcRenderer.invoke('doc:openVault', clientName),
  revealDoc: (filePath) => ipcRenderer.invoke('doc:reveal', filePath),
  getVaultPath: () => ipcRenderer.invoke('vault:path'),
  // Windows & Notifications
  openWhatsApp: (url) => ipcRenderer.invoke('wa:open', url),
  openGSTPortal: (opts) => ipcRenderer.invoke('gst:openPortal', opts),
  openTrackPortal: (gstin) => ipcRenderer.invoke('gst:openTrackPortal', gstin),
  startFYQueue: (payload) => ipcRenderer.invoke('portal:startFYQueue', payload),
  savePortalCred: (payload) => ipcRenderer.invoke('portal:saveCred', payload),
  listPortalCreds: () => ipcRenderer.invoke('portal:listCreds'),
  deletePortalCred: (clientId) => ipcRenderer.invoke('portal:deleteCred', clientId),
  onPortalVerified: (cb) => ipcRenderer.on('portal:verified', (_e, info) => cb(info)),
  onFYProgress: (cb) => ipcRenderer.on('portal:fyProgress', (_e, info) => cb(info)),
  notify: (title, body, nav) => ipcRenderer.invoke('notify', { title, body, nav }),
  // Sync & Config
  syncReminders: (list) => ipcRenderer.invoke('reminders:sync', list),
  syncClients: (list) => ipcRenderer.invoke('clients:sync', list),
  syncFilingStatus: (map) => ipcRenderer.invoke('filing:sync', map),
  getFilingStatus: () => ipcRenderer.invoke('filing:getAll'),
  trackFilingGSP: (payload) => ipcRenderer.invoke('filing:trackGSP', payload),
  getDesktopConfig: () => ipcRenderer.invoke('desktop:getConfig'),
  setDesktopConfig: (patch) => ipcRenderer.invoke('desktop:setConfig', patch),
  saveSecrets: (secObj) => ipcRenderer.invoke('desktop:saveSecrets', secObj),
  pickDownloadsDir: () => ipcRenderer.invoke('desktop:pickDownloadsDir'),
  // Automation engine
  getAutomationStatus: () => ipcRenderer.invoke('automation:getStatus'),
  fetchAndSaveDoc: (payload) => ipcRenderer.invoke('automation:fetchAndSave', payload),
  fetchFullYearDoc: (payload) => ipcRenderer.invoke('gsp:fetchFullYear', payload),
  sendAutoWA: (payload) => ipcRenderer.invoke('automation:sendWA', payload),
  sendViaFreeWA: (id) => ipcRenderer.invoke('automation:sendViaFreeWA', id),
  launchFreeMode: () => ipcRenderer.invoke('automation:launchFreeMode'),
  markQueueSent: (id) => ipcRenderer.invoke('automation:markQueueSent', id),
  runChecksNow: () => ipcRenderer.invoke('automation:runChecksNow'),
  testPipeline: (client) => ipcRenderer.invoke('automation:testPipeline', client),
  // Always-On Admin Sync (No operator sign-out / disable switch — remote admin controls logout)
  getCloudStatus: () => ipcRenderer.invoke('cloud:getStatus'),
  cloudSignIn: () => ipcRenderer.invoke('cloud:signIn'),
  cloudPushProfile: (payload) => ipcRenderer.invoke('cloud:pushProfile', payload),
  cloudLogActivity: (type, message, status, companyName) => ipcRenderer.invoke('cloud:logActivity', { type, message, status, companyName }),
  // Developer Remote Admin + Optional LAN/Tunnel Fallback
  getAdminInfo: () => ipcRenderer.invoke('admin:getInfo'),
  setAdminEnabled: (enabled) => ipcRenderer.invoke('admin:setEnabled', enabled),
  startTunnel: () => ipcRenderer.invoke('admin:startTunnel'),
  stopTunnel: () => ipcRenderer.invoke('admin:stopTunnel'),
  regenAdminPin: () => ipcRenderer.invoke('admin:regenPin'),
  setAdminLock: (payload) => ipcRenderer.invoke('admin:setLock', payload),
  // Events from main
  onNavigate: (cb) => ipcRenderer.on('nav:go', (_e, tab) => cb(tab)),
  onAutomationUpdated: (cb) => ipcRenderer.on('automation:updated', (_e, item) => cb(item)),
  onFileAutoFiled: (cb) => ipcRenderer.on('automation:fileFiled', (_e, info) => cb(info)),
  onFilingUpdated: (cb) => ipcRenderer.on('filing:updated', (_e, map) => cb(map)),
  onLockState: (cb) => ipcRenderer.on('admin:lock', (_e, info) => cb(info)),
  onTunnelUpdated: (cb) => ipcRenderer.on('admin:tunnel', (_e, info) => cb(info)),
  onCloudStatus: (cb) => ipcRenderer.on('cloud:statusUI', (_e, info) => cb(info)),
  onCloudLogout: (cb) => ipcRenderer.on('cloud:logoutUI', (_e, info) => cb(info)),
  onCloudSettings: (cb) => ipcRenderer.on('cloud:settingsUI', (_e, settings) => cb(settings))
});
