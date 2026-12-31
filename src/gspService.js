'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');

function formatRetPeriod(yyyyMm) {
  const [y, m] = String(yyyyMm || '').split('-');
  if (y && m) return `${m.padStart(2, '0')}${y}`;
  const d = new Date();
  return `${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;
}

function prevMonthPeriod(d = new Date()) {
  const dt = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function buildSummaryHTML({ title, client, period, data, kind }) {
  const rows = typeof data === 'object' && data !== null
    ? Object.entries(data).slice(0, 40).map(([k, v]) => `<tr><td style="padding:6px;border:1px solid #cbd5e1;font-weight:600">${k}</td><td style="padding:6px;border:1px solid #cbd5e1">${typeof v === 'object' ? JSON.stringify(v).slice(0, 220) : v}</td></tr>`).join('')
    : `<tr><td colspan="2" style="padding:6px;border:1px solid #cbd5e1">${String(data)}</td></tr>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:Segoe UI,sans-serif;padding:24px;color:#0f172a">
<h2 style="margin:0 0 6px">${title}</h2>
<p style="color:#475569;margin:0 0 16px">Client: <b>${client.name}</b> | GSTIN: <b>${client.gstin || 'N/A'}</b> | Period: <b>${period}</b> | Type: <b>${kind.toUpperCase()}</b> | Generated: ${new Date().toLocaleString('en-IN')}</p>
<table style="border-collapse:collapse;width:100%;font-size:13px">${rows}</table>
</body></html>`;
}

// Fetch GSTR-2B, GSTR-3B, or Challan via official configured GSP (GST Suvidha Provider) REST API
// No CAPTCHA bypass or scraping — requires user's own legitimate GSP API subscription + client OTP consent.
async function fetchFromGSP({ kind, client, period }) {
  const cfg = store.getConfig();
  const sec = store.loadSecrets();
  const cleanClient = store.sanitizeName(client.name);
  const retPeriod = period || prevMonthPeriod();
  const fp = formatRetPeriod(retPeriod);
  const folder = store.getClientFolder(client.name, kind);

  if (!cfg.gspBaseUrl || !sec.gspClientId || !sec.gspClientSecret) {
    return {
      ok: false,
      needsConfig: true,
      message: 'GSP API not configured. Configure Base URL + Client ID/Secret in Automation Hub, or download from gst.gov.in (Smart Downloads Watcher will auto-file it under Client Name!).'
    };
  }

  const endpointMap = {
    gstr2b: cfg.gspGstr2bEndpoint,
    gstr3b: cfg.gspGstr3bEndpoint,
    challan: cfg.gspChallanEndpoint
  };
  const base = cfg.gspBaseUrl.replace(/\/+$/, '');
  const ep = endpointMap[kind] || endpointMap.gstr2b;
  const url = `${base}${ep}?gstin=${encodeURIComponent(client.gstin || '')}&ret_period=${encodeURIComponent(fp)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
        'client_id': sec.gspClientId,
        'client_secret': sec.gspClientSecret,
        'username': sec.gspUsername || ''
      }
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, message: `GSP API HTTP ${res.status}: ${txt.slice(0, 180)}` };
    }
    const data = await res.json();
    const baseName = `${cleanClient}_${kind.toUpperCase()}_${retPeriod}`;
    const jsonPath = path.join(folder, `${baseName}.json`);
    const htmlPath = path.join(folder, `${baseName}_Summary.html`);

    fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2), 'utf8');
    fs.writeFileSync(htmlPath, buildSummaryHTML({
      title: `${kind.toUpperCase()} Return Document`,
      client, period: retPeriod, data, kind
    }), 'utf8');

    store.appendLog({
      type: `${kind}_fetch`,
      status: 'success',
      clientId: client.id,
      clientName: client.name,
      message: `Auto-downloaded ${kind.toUpperCase()} via GSP API and saved as ${path.basename(jsonPath)}`,
      filePath: jsonPath
    });
    return { ok: true, filePath: jsonPath, summaryPath: htmlPath, fileName: `${baseName}.json`, period: retPeriod, data };
  } catch (err) {
    store.appendLog({
      type: `${kind}_fetch`,
      status: 'error',
      clientId: client.id,
      clientName: client.name,
      message: `GSP fetch failed: ${err.message}`
    });
    return { ok: false, message: err.message };
  }
}

// Create a clean local printable slip (PMT-06 Challan / GSTR-3B / GSTR-2B summary) saved under Client Name
function saveLocalSummarySlip({ kind, client, period, payload }) {
  const cleanClient = store.sanitizeName(client.name);
  const retPeriod = period || prevMonthPeriod();
  const folder = store.getClientFolder(client.name, kind);
  const baseName = `${cleanClient}_${kind.toUpperCase()}_${retPeriod}`;
  const htmlPath = path.join(folder, `${baseName}.html`);
  const jsonPath = path.join(folder, `${baseName}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify({ client: client.name, gstin: client.gstin, period: retPeriod, kind, ...payload }, null, 2), 'utf8');
  fs.writeFileSync(htmlPath, buildSummaryHTML({
    title: `${kind.toUpperCase()} — ${cleanClient}`,
    client, period: retPeriod, data: payload, kind
  }), 'utf8');
  return { ok: true, filePath: htmlPath, jsonPath, fileName: path.basename(htmlPath), period: retPeriod };
}

async function trackFilingStatus({ client, fy = '2026-27' }) {
  const cfg = store.getConfig();
  const sec = store.loadSecrets();
  if (!cfg.gspBaseUrl || !sec.gspClientId || !sec.gspClientSecret) {
    return { ok: false, needsConfig: true, message: 'GSP API not configured. Download acknowledgements to auto-detect status, or click "Verify on GST Portal".' };
  }
  const base = cfg.gspBaseUrl.replace(/\/+$/, '');
  const ep = cfg.gspTrackEndpoint || '/returns/v1.0/track';
  const url = `${base}${ep}?gstin=${encodeURIComponent(client.gstin || '')}&fy=${encodeURIComponent(fy)}`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', client_id: sec.gspClientId, client_secret: sec.gspClientSecret, username: sec.gspUsername || '' }
    });
    if (!res.ok) return { ok: false, message: `GSP track HTTP ${res.status}` };
    const data = await res.json();
    const rows = data.EFiledlist || data.data?.EFiledlist || data.records || [];
    let updated = 0;
    for (const r of rows) {
      const rt = String(r.rtntype || r.form || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (rt !== 'GSTR1' && rt !== 'GSTR3B') continue;
      const fp = String(r.ret_prd || r.period || '');
      const period = fp.length === 6 ? `${fp.slice(2, 6)}-${fp.slice(0, 2)}` : fp;
      if (period && String(r.status || 'Filed').toLowerCase() === 'filed') {
        store.setFilingStatus({ clientId: client.id, period, form: rt, status: 'Filed', arn: r.arn || '', filedDate: r.dof || '', source: 'gsp' });
        updated++;
      }
    }
    store.appendLog({ type: 'filing_track_gsp', status: 'success', clientId: client.id, clientName: client.name, message: `Synced ${updated} filed return record(s) from GSP API for FY ${fy}` });
    return { ok: true, updated };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

function fyPeriodList(fy = '2026-27', { includeFuture = false } = {}) {
  const m = String(fy || '2026-27').match(/^(\d{4})-(\d{2})$/);
  const startYear = m ? Number(m[1]) : new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const now = new Date();
  const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const months = [];
  for (let i = 0; i < 12; i++) {
    const dt = new Date(startYear, 3 + i, 1);
    const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    if (includeFuture || ym <= curYm) {
      months.push({
        period: ym,
        label: dt.toLocaleString('en-IN', { month: 'short', year: '2-digit' })
      });
    }
  }
  return months;
}

// Bulk download all months in a Financial Year (defaults to available months up to current month).
// Uses official configured GSP REST API when available, or returns needsConfig so caller opens Free Assisted Portal Queue.
async function fetchFullYearGSP({ kind = 'gstr3b', client, fy = '2026-27', onProgress }) {
  const cfg = store.getConfig();
  const sec = store.loadSecrets();
  const months = fyPeriodList(fy, { includeFuture: false });
  if (!cfg.gspBaseUrl || !sec.gspClientId || !sec.gspClientSecret) {
    return {
      ok: false,
      needsConfig: true,
      fy,
      months: fyPeriodList(fy, { includeFuture: true }),
      message: 'GSP API not configured — launching Free Assisted 12-Month Portal Download Queue.'
    };
  }
  const results = [];
  let saved = 0;
  let failed = 0;
  for (let i = 0; i < months.length; i++) {
    const m = months[i];
    const r = await fetchFromGSP({ kind, client, period: m.period });
    if (r.ok) saved++;
    else failed++;
    results.push({ period: m.period, label: m.label, ok: !!r.ok, fileName: r.fileName || '', message: r.message || '' });
    if (typeof onProgress === 'function') {
      onProgress({ index: i + 1, total: months.length, period: m.period, ok: !!r.ok, saved, failed });
    }
  }
  store.appendLog({
    type: `fy_${kind}_bulk`,
    status: saved > 0 ? 'success' : 'warning',
    clientId: client?.id || '',
    clientName: client?.name || '',
    message: `Full-Year FY ${fy} ${kind.toUpperCase()} download finished: ${saved} saved, ${failed} failed (${months.length} months)`
  });
  return { ok: saved > 0, fy, kind, total: months.length, saved, failed, results };
}

module.exports = { fetchFromGSP, fetchFullYearGSP, fyPeriodList, saveLocalSummarySlip, trackFilingStatus, formatRetPeriod, prevMonthPeriod };
