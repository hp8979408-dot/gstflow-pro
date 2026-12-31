# GSTFlow Pro v5.0 — Automated India GST 2.0 PC Suite

> **Made by Ankit Patel**

A complete offline-capable **Windows Desktop & Always-On Mobile Admin Suite** for Indian GST compliance, CA practices, and traders — built with **Electron**, **System Tray Automation**, **Smart Downloads Watcher**, **Direct GST Portal Auto-Assistant**, **Full-Year (FY) Bulk 3B/2B Downloader**, **Bulk Client Import + Local Encrypted ID/Pass**, **Bulk WhatsApp Sender**, and **Cloud-Synced Mobile Developer Admin Console (4G/5G & Wi-Fi)**.

## Live Mobile Developer Console (Works on Wi-Fi, 4G & 5G — Zero Setup!)
- **Live Web App (PWA):** https://gstflow-admin-hub-926254607223.asia-southeast1.run.app
- **Android APK:** `GSTFlow-Admin-5.0.0.apk` (auto-connects by default — zero URL or tunnel setup!)
- **Best Android Full-Screen Experience:** Open the live URL in **Chrome → ⋮ → Add to Home Screen** for a native full-screen app icon with built-in Google Sign-In and no browser URL bar (Google blocks OAuth inside embedded Android WebViews).

From your phone you can:
- View every connected Windows PC's **Company Name, GSTIN, App User Name, OS Username, Hostname, Active Tab, Session Duration, Last Action**, and **Filed / Pending / Overdue** metrics.
- Track a live **Activity Feed** (portal logins, FY 3B/2B downloads, client imports, invoices, WA dispatches, admin commands) with filters + **Export CSV**.
- **Edit PC app settings remotely**, force **`Logout PC User`**, lock/unlock the screen, pause/resume automation, send alerts, trigger checks, or close the PC app remotely.

## Download Windows EXE & Android APK
Grab the latest **`GSTFlow-Pro-Setup-5.0.0.exe`**, **`GSTFlow-Pro-Portable-5.0.0.exe`**, and **`GSTFlow-Admin-5.0.0.apk`** from the [**Releases**](../../releases) tab!

> **Note:** Unsigned builds may show Windows SmartScreen or Android "Install unknown apps" prompts on first install. On Windows click **More info → Run anyway**.

## What's New in v5.0.0
1. **First-Launch Onboarding & In-App Sign-In Gate:** Collects basic workspace details (Company Name, GSTIN, App User/Operator Name, Mobile, State) before entering the Dashboard, then opens in-app Google Sign-In.
2. **Always-On Admin Activity Monitoring (Transparent, Managed):** Operator UI contains no Sign Out or Disable Admin switch; live activity pushes automatically to `/api/pc/activity` → Firestore. Only the Developer Admin can remotely sign out a PC session.
3. **Auto-Detect `Filed / Pending` on GST Portal Load:** Debounced `MutationObserver` automatically reads visible filing tables on Returns Dashboard / Track Return Status (no manual button click required; manual button stays as backup).
4. **Full-Year (FY) Bulk GSTR-3B & GSTR-2B Download Manager:** Defaults to Current Period; switch to `FY 2026-27`, `FY 2025-26`, or `FY 2024-25` to bulk-fetch via Official GSP REST API or launch the Assisted 12-Month Portal Queue with a live `Apr..Mar` check-off strip.
5. **Bulk Client Import (+ Local Encrypted Portal ID/Pass):** Upload CSV or paste rows with template download, Mod-36 GSTIN validation, duplicate detection, and masked password preview. Credentials encrypt **strictly locally** via Windows DPAPI (`portal-creds.enc.json`, never cloud or `localStorage`).
6. **Enhanced Bulk WhatsApp Auto-Reminder Sender:** Targets All Opted-In or Overdue Unfiled clients in EN/HI with safe 1-click sequential **`Next Client »`** dispatch (or silent official Meta Cloud API when configured).
7. **Liquid Glass Motion v5.0 Mobile Admin Console:** 5 gliding tabs (`Live PCs`, `Users`, `Activity`, `Controls`, `Prefs`), animated online health gauge, live radar pulse, search/filter pills, batch controls, and Activity CSV export.

## Local Build (Windows 10/11)
```bash
npm install
npm run dist:win
```
Or double-click **`build-windows.bat`**. Automated CI/CD builds run via `.github/workflows/build-windows.yml`.
