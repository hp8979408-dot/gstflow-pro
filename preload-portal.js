'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Minimal sandboxed bridge exposed ONLY inside the user's assisted official GST Portal window
contextBridge.exposeInMainWorld('gstPortalHost', {
  getContext: () => ipcRenderer.invoke('portal:getContext'),
  requestFill: () => ipcRenderer.invoke('portal:requestFill'),
  submitPageText: (pageUrl, text) => ipcRenderer.invoke('portal:verifyText', { pageUrl, text }),
  openClientFolder: () => ipcRenderer.invoke('portal:openActiveFolder'),
  openTarget: (pageKey) => ipcRenderer.invoke('portal:navigateTarget', pageKey),
  onBanner: (cb) => ipcRenderer.on('portal:banner', (_e, msg) => cb(msg))
});
