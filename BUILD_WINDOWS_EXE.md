# GSTFlow Pro — Windows EXE Build Guide

This folder contains the complete **Electron + `electron-builder`** wrapper to compile **GSTFlow Pro** into both a **Windows Installer (`.exe`)** and a **Portable `.exe`**.

## Prerequisites (Windows 10 / 11)
- [Node.js 20+ LTS](https://nodejs.org/)
- Internet access during `npm install` (once built, the `.exe` runs offline for billing, GST calculations, Excel import/export, and Document Center).

## Quick Build (1 Click)
Double-click **`build-windows.bat`**, or run in PowerShell/Command Prompt:

```powershell
cd gstflow-pro-desktop
npm install
npm run dist:win
```

Output inside `dist/`:
- `GSTFlow Pro-2.0.0-x64.exe` — NSIS installer (Start Menu + Desktop shortcut)
- `GSTFlow Pro-Portable-2.0.0.exe` — Single standalone portable `.exe`

## Native Desktop Capabilities
1. **Persistent WhatsApp Web QR Window** — Uses `partition: "persist:whatsapp"` so you scan the official WhatsApp Web QR code **once** with your existing WhatsApp / Green Business number and stay logged in.
2. **Native Client-wise File Storage** — Uploaded documents are saved directly on disk under:
   `Documents\GSTFlowPro\Clients\<ClientName>\<Category>\`
3. **Windows Desktop Notifications** — Native toast notifications for Local GST Reminders.
4. **Offline Theme Fallback** — Includes `app/theme.css` so UI tokens render cleanly even without internet.
