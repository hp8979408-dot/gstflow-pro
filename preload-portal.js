'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Minimal sandboxed bridge exposed ONLY inside the user's assisted official GST Portal window
contextBridge.exposeInMainWorld('gstPortalHost', {
  getContext: () => ipcRenderer.invoke('portal:getContext'),
  requestFill: () => ipcRenderer.invoke('portal:requestFill'),
  submitPageText: (pageUrl, text) => ipcRenderer.invoke('portal:verifyText', { pageUrl, text }),
  openClientFolder: () => ipcRenderer.invoke('portal:openActiveFolder'),
  openTarget: (pageKey) => ipcRenderer.invoke('portal:navigateTarget', pageKey),
  getFYQueue: () => ipcRenderer.invoke('portal:getFYQueue'),
  clearFYQueue: () => ipcRenderer.invoke('portal:clearFYQueue'),
  onBanner: (cb) => ipcRenderer.on('portal:banner', (_e, msg) => cb(msg)),
  onFYQueue: (cb) => ipcRenderer.on('portal:fyQueue', (_e, q) => cb(q))
});
