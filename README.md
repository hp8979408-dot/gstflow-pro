# GSTFlow Pro v3.6 — Automated India GST 2.0 PC Suite

> **Made by Ankit Patel**

A complete offline-capable **Windows Desktop & Web Suite** for Indian GST compliance, CA practices, and traders — built with **Electron**, **System Tray Automation**, **Smart Downloads Watcher**, **Official GSP API connector**, and **Meta WhatsApp Business Cloud API + WhatsApp Web QR**.

## Download Windows EXE
Grab the latest **`GSTFlow-Pro-Setup-3.6.0.exe`** (Installer) or **`GSTFlow-Pro-Portable-3.6.0.exe`** (No-install) from the [**Releases**](../../releases) tab!

> **Note:** Unsigned builds may show Windows SmartScreen ("Windows protected your PC") on first launch — click **More info → Run anyway**.

## Key Features
- **Android Developer Admin APK (`GSTFlow-Admin-3.6.0.apk`) + 4G/5G Outside-Office HTTPS Mode:** Native signed Android app (`android-admin/`) connects via your PC's Wi-Fi LAN URL **or** free encrypted **Cloudflare Quick Tunnel (`https://*.trycloudflare.com`)** so you can monitor live activity, lock/unlock, pause automation, or close the PC app over Jio/Airtel/Vi 4G & 5G from anywhere!
- **Developer Mobile Remote Control Console (`app/admin-mobile.html` + `src/remoteAdmin.js`):** Enable same-Wi-Fi mobile access inside **Settings → Developer Mobile Remote App** (PIN-protected, rate-limited, timing-safe auth). View live PC activity, lock/unlock the PC app, pause/resume automation, send alerts, or gracefully close the PC app remotely from your phone (installable PWA via Add to Home Screen).
- **Executive Luxury UI & 60fps Animations (v3.6):** Upgraded obsidian-slate & ivory light/dark themes with 67 offline **Lucide** icons (`github.com/lucide-icons/lucide`, MIT), staggered card transitions, animated SVG charts, and KPI count-up animations.
- **Month-wise GSTR-1 & GSTR-3B Filing Status Tracker:** Visual FY client × month matrix (`Filed`, `Overdue`, `Due Soon`, `Pending`, QRMP-aware). Automatically marks returns **Filed** (and extracts ARNs) when downloaded acknowledgements are detected by the Downloads Watcher, uploaded into the Document Center, or synced via official GSP track API — and fires **automatic daily reminders** for any unfiled overdue return.
- **Zero-API Free Auto Mode (₹0, Works Immediately):** Click **Launch Free Auto Mode** to open the official GST Portal + WhatsApp Web QR side-by-side with **Smart Downloads Watcher** active. Every file downloaded is auto-matched, renamed with Client Name, saved to its folder, and each queue row offers **1-click Copy + Open File + Send WA**.
- **Per-Client Automation Hub** (`src/scheduler.js`):
  - **Automatic GSTR-1 Reminders** on a **selected day of month or custom date + time** in **English or Hindi (हिन्दी)**.
  - **GSTR-2B Auto-Download & WhatsApp Send**: Fetches via official **GSP API** (when configured) OR auto-detects downloaded portal files via **Smart Downloads Watcher** (`src/downloadsWatcher.js`), saves under `Documents\GSTFlowPro\Clients\<ClientName>\gstr2b\`, and sends/queues for WhatsApp.
  - **GSTR-3B Auto-Download & Save by Client Name**: Saves as `<ClientName>_GSTR3B_<YYYY-MM>.json/.html` inside `Clients\<ClientName>\gstr3b\`.
  - **GST Challan (PMT-06) Auto-Download & Send**: Saves under `Clients\<ClientName>\challan\` and dispatches to opted-in clients.
- **Official Compliance-Safe Architecture** (Zero CAPTCHA bypass or unofficial scraping):
  - **Smart Downloads Watcher (Free Mode):** Open the official GST Portal via *Assisted Portal Window*, solve login/CAPTCHA yourself safely, and every GSTR-1/2B/3B/Challan/E-Way Bill you download is auto-matched by GSTIN/Name, auto-renamed with Client Name, and auto-filed into the client folder within 4 seconds!
  - **Official GSP REST API (`src/gspService.js`):** Enter your licensed GSP Base URL + Client ID/Secret (encrypted with Windows DPAPI `safeStorage`).
  - **Official Meta WhatsApp Business Cloud API (`src/whatsappCloud.js`):** Real silent PDF/document + text delivery when configured — OR free **Persistent WhatsApp Web QR Window (`persist:whatsapp`)** with 1-click clipboard copy & Explorer file reveal.
- **Complete GST 2.0 Toolkit:** Invoice Builder (A4 Print PDF), Single & Bulk GSTIN Checker (Mod-36), GST 2.0 (`0/5/18/40%`) vs Legacy (`12/28%`) Calculator + Saved History, Interest/Late Fee Calculator, GSTR-1/3B CSV Review, GSTR-2A/2B Reconciliation & Purchase Register Matching, Party Master + WhatsApp Opt-in + Reports, IndexedDB Document Center, Due Date Reference & Local Reminders (`.ics`), and Multi-Sheet Excel Import/Export.

## Local Build (Windows 10/11)
```bash
npm install
npm run dist:win
```
Or double-click **`build-windows.bat`**. Automated CI/CD builds run on `windows-latest` via `.github/workflows/build-windows.yml`.
