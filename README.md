# GSTFlow Pro v4.2 — Automated India GST 2.0 PC Suite

> **Made by Ankit Patel**

A complete offline-capable **Windows Desktop & Mobile Cloud Admin Suite** for Indian GST compliance, CA practices, and traders — built with **Electron**, **System Tray Automation**, **Smart Downloads Watcher**, **Official GSP API connector**, **Meta WhatsApp Business Cloud API + WhatsApp Web QR**, and **Default-Connected 4G/5G Mobile Developer Control**.

## Live Mobile Developer Console (Works on Wi-Fi, 4G & 5G — Zero Setup!)
- **Live Web App (PWA):** https://gstflow-admin-hub-926254607223.asia-southeast1.run.app
- **Android APK:** `GSTFlow-Admin-4.2.1.apk` (auto-connects to the live URL by default — zero server URL or tunnel setup!)

From your phone you can:
- View every connected Windows PC's **active OS username**, **operator name**, **active company name & GSTIN**, online status, and pending queues.
- **Edit PC app settings remotely** (Company Name, GSTIN, Operator Name, WhatsApp No., Invoice Prefix, Auto-Start, Reminders, Unfiled Alerts, Downloads Watcher, Notify Days Before, Lock Message).
- **Remotely log out the active PC user** (`Logout PC User`), lock/unlock the screen, pause/resume automation, send popup alerts, trigger checks, or close the PC app remotely.

## Download Windows EXE & Android APK
Grab the latest **`GSTFlow-Pro-Setup-4.2.1.exe`**, **`GSTFlow-Pro-Portable-4.2.1.exe`**, and **`GSTFlow-Admin-4.2.1.apk`** from the [**Releases**](../../releases) tab!

> **Note:** Unsigned builds may show Windows SmartScreen ("Windows protected your PC") or Android "Install unknown apps" prompts on first install. On Windows click **More info → Run anyway**. On Android, use the **Chrome** button inside the APK (or open the live URL directly in Chrome) for Google Sign-In, since Google OAuth requires a full browser window.

## Key Features
- **By-Default Cloud Auto-Connect (`src/cloudSync.js` + `cloud-admin/`):** Pre-configured with the live Developer Mobile Console URL — sign in once with Google inside **Settings → Cloud Hub** on each PC to link it automatically. Survives reboots and works on any Wi-Fi/4G/5G network.
- **Executive Luxury UI & 60fps Animations (v4.2):** Obsidian-slate & ivory light/dark themes with 67 offline **Lucide** icons (MIT), staggered card transitions, animated SVG charts, and KPI count-up animations.
- **Month-wise GSTR-1 & GSTR-3B Filing Status Tracker:** Visual FY client × month matrix (`Filed`, `Overdue`, `Due Soon`, `Pending`, QRMP-aware) with ARN auto-detection and daily unfiled overdue reminders.
- **Zero-API Free Auto Mode (₹0):** Click **Launch Free Auto Mode** to open the official GST Portal + WhatsApp Web QR side-by-side with **Smart Downloads Watcher** active.
- **Per-Client Automation Hub:** Automatic GSTR-1 reminders (English or Hindi), GSTR-2B auto-download & WA send, GSTR-3B auto-save by client name, and GST Challan (PMT-06) automation.
- **Complete GST 2.0 Toolkit:** Invoice Builder (A4 Print PDF), Single & Bulk GSTIN Checker (Mod-36), GST 2.0 (`0/5/18/40%`) vs Legacy (`12/28%`) Calculator + Saved History, Interest/Late Fee Calculator, GSTR-1/3B CSV Review, GSTR-2A/2B Reconciliation & Purchase Register Matching, Party Master + WhatsApp Opt-in + Reports, IndexedDB Document Center, Due Date Reference & Local Reminders (`.ics`), and Multi-Sheet Excel Import/Export.

## Local Build (Windows 10/11)
```bash
npm install
npm run dist:win
```
Or double-click **`build-windows.bat`**. Automated CI/CD builds run via `.github/workflows/build-windows.yml`.
