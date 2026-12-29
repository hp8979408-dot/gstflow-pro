'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gstDesktop', {
  isElectron: true,
  version: '3.2.0',
  platform: process.platform,
  // Document vault
  saveClientDoc: (payload) => ipcRenderer.invoke('doc:save', payload),
  openClientVault: (clientName) => ipcRenderer.invoke('doc:openVault', clientName),
  revealDoc: (filePath) => ipcRenderer.invoke('doc:reveal', filePath),
  getVaultPath: () => ipcRenderer.invoke('vault:path'),
  // Windows & Notifications
  openWhatsApp: (url) => ipcRenderer.invoke('wa:open', url),
  openGSTPortal: () => ipcRenderer.invoke('gst:openPortal'),
  notify: (title, body, nav) => ipcRenderer.invoke('notify', { title, body, nav }),
  // Sync & Config
  syncReminders: (list) => ipcRenderer.invoke('reminders:sync', list),
  syncClients: (list) => ipcRenderer.invoke('clients:sync', list),
  getDesktopConfig: () => ipcRenderer.invoke('desktop:getConfig'),
  setDesktopConfig: (patch) => ipcRenderer.invoke('desktop:setConfig', patch),
  saveSecrets: (secObj) => ipcRenderer.invoke('desktop:saveSecrets', secObj),
  pickDownloadsDir: () => ipcRenderer.invoke('desktop:pickDownloadsDir'),
  // Automation engine
  getAutomationStatus: () => ipcRenderer.invoke('automation:getStatus'),
  fetchAndSaveDoc: (payload) => ipcRenderer.invoke('automation:fetchAndSave', payload),
  sendAutoWA: (payload) => ipcRenderer.invoke('automation:sendWA', payload),
  sendViaFreeWA: (id) => ipcRenderer.invoke('automation:sendViaFreeWA', id),
  launchFreeMode: () => ipcRenderer.invoke('automation:launchFreeMode'),
  markQueueSent: (id) => ipcRenderer.invoke('automation:markQueueSent', id),
  runChecksNow: () => ipcRenderer.invoke('automation:runChecksNow'),
  testPipeline: (client) => ipcRenderer.invoke('automation:testPipeline', client),
  // Events from main
  onNavigate: (cb) => ipcRenderer.on('nav:go', (_e, tab) => cb(tab)),
  onAutomationUpdated: (cb) => ipcRenderer.on('automation:updated', (_e, item) => cb(item)),
  onFileAutoFiled: (cb) => ipcRenderer.on('automation:fileFiled', (_e, info) => cb(info))
});
