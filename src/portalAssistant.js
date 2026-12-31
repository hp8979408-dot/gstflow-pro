'use strict';

const path = require('path');
const store = require('./store');
const { detectDocCategory, detectPeriod, detectARN, matchClient } = require('./downloadsWatcher');

const MONTH_MAP = {
  january: '01', jan: '01', february: '02', feb: '02', march: '03', mar: '03',
  april: '04', apr: '04', may: '05', june: '06', jun: '06', july: '07', jul: '07',
  august: '08', aug: '08', september: '09', sep: '09', sept: '09',
  october: '10', oct: '10', november: '11', nov: '11', december: '12', dec: '12'
};

function isGstPortalUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || ''));
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'gst.gov.in' || h.endsWith('.gst.gov.in');
  } catch {
    return false;
  }
}

function getPortalTargetUrl(pageKey) {
  switch (String(pageKey || 'login')) {
    case 'returns': return 'https://return.gst.gov.in/returns/auth/dashboard';
    case 'track': return 'https://services.gst.gov.in/services/auth/trackreturn';
    case 'searchtp': return 'https://services.gst.gov.in/services/searchtp';
    case 'challan': return 'https://payment.gst.gov.in/payment/auth/challanhistory';
    default: return 'https://services.gst.gov.in/services/login';
  }
}

function detectMonthPeriodFromText(text, fallbackPeriod) {
  const s = String(text || '');
  // Match "April 2026", "Nov 2026", "December-2026", "Nov-26"
  const m1 = s.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[\s\-',]*(202\d|\b2\d\b)/i);
  if (m1) {
    const mm = MONTH_MAP[m1[1].toLowerCase()];
    const yy = m1[2].length === 2 ? `20${m1[2]}` : m1[2];
    if (mm) return `${yy}-${mm}`;
  }
  const m2 = s.match(/\b(202\d)[_-](0[1-9]|1[0-2])\b/);
  if (m2) return `${m2[1]}-${m2[2]}`;
  const m3 = s.match(/\b(0[1-9]|1[0-2])(202\d)\b/);
  if (m3) return `${m3[2]}-${m3[1]}`;
  return fallbackPeriod || detectPeriod('', '');
}

/**
 * Parses visible text from the official GST Portal (Returns Dashboard or Track Return Status)
 * into structured filing status records ({ form: 'GSTR1'|'GSTR3B', period, status: 'Filed'|'Pending', arn }).
 * Runs ONLY on the user's explicit click inside their own authenticated browser window.
 */
function parsePortalStatusText(rawText, fallbackPeriod) {
  const text = String(rawText || '').replace(/\r/g, '\n');
  if (!text.trim()) return [];
  const lines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const globalPeriod = detectMonthPeriodFromText(text, fallbackPeriod);
  const found = new Map();

  for (let i = 0; i < lines.length; i++) {
    const windowTxt = lines.slice(i, Math.min(lines.length, i + 4)).join(' | ');
    const normForm = /GSTR[\s-]*3B/i.test(lines[i]) ? 'GSTR3B'
      : /GSTR[\s-]*1\b/i.test(lines[i]) ? 'GSTR1'
      : null;
    if (!normForm) continue;

    // Avoid matching GSTR-1A as GSTR-1
    if (normForm === 'GSTR1' && /GSTR[\s-]*1A/i.test(lines[i])) continue;

    const isNotFiled = /\b(not\s+filed|to\s+be\s+filed|pending|overdue|draft|not\s+submitted)\b/i.test(windowTxt);
    const isFiled = !isNotFiled && /\b(filed)\b/i.test(windowTxt);
    if (!isFiled && !isNotFiled) continue;

    const period = detectMonthPeriodFromText(windowTxt, globalPeriod);
    const arn = detectARN(windowTxt);
    const status = isFiled ? 'Filed' : 'Pending';
    const key = `${period}::${normForm}`;
    const prev = found.get(key);
    // Prefer a Filed record with ARN over weaker duplicates
    if (!prev || (status === 'Filed' && prev.status !== 'Filed') || (arn && !prev.arn)) {
      found.set(key, { form: normForm, period, status, arn: arn || '' });
    }
  }

  return Array.from(found.values());
}

/**
 * Resolves the destination client folder and renamed filename for an assisted portal download.
 */
function resolveDownloadTarget({ origName, url, activeClient, clients }) {
  const safeOrig = String(origName || 'gst_download.pdf');
  const ext = path.extname(safeOrig).toLowerCase() || (String(url || '').toLowerCase().includes('json') ? '.json' : '.pdf');
  const hint = `${safeOrig} ${url || ''}`;
  let category = detectDocCategory(hint, '');
  if (!category) {
    if (/payment\.gst\.gov\.in|challan|cpin|pmt/i.test(hint)) category = 'challan';
    else if (/2b/i.test(hint)) category = 'gstr2b';
    else if (/3b/i.test(hint)) category = 'gstr3b';
    else if (/gstr1|r1/i.test(hint)) category = 'gstr1';
    else if (/eway|ewb/i.test(hint)) category = 'eway';
    else category = 'other';
  }

  const matched = activeClient || matchClient(clients || [], safeOrig, '') || null;
  const clientName = matched ? matched.name : 'Unassigned_GST_Downloads';
  const period = detectPeriod(hint, '');
  const cleanClient = store.sanitizeName(clientName);
  const folder = store.getClientFolder(clientName, category);
  const baseName = `${cleanClient}_${category.toUpperCase()}_${period}${ext}`;
  const fs = require('fs');
  let targetPath = path.join(folder, baseName);
  if (fs.existsSync(targetPath)) {
    targetPath = path.join(folder, `${cleanClient}_${category.toUpperCase()}_${period}_${Date.now().toString().slice(-4)}${ext}`);
  }
  return {
    client: matched,
    clientName,
    category,
    period,
    fileName: path.basename(targetPath),
    targetPath,
    folder
  };
}

module.exports = {
  isGstPortalUrl,
  getPortalTargetUrl,
  detectMonthPeriodFromText,
  parsePortalStatusText,
  resolveDownloadTarget
};
