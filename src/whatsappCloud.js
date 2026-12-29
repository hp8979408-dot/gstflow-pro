'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');

function normalizePhone(mobile) {
  const d = String(mobile || '').replace(/\D/g, '');
  if (!d) return '';
  return d.length === 10 ? `91${d}` : d;
}

function guessMime(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  return ({
    '.pdf': 'application/pdf',
    '.json': 'application/json',
    '.csv': 'text/csv',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel',
    '.html': 'text/html',
    '.txt': 'text/plain',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg'
  })[ext] || 'application/octet-stream';
}

// Official Meta WhatsApp Business Cloud API sender (ban-safe, supports real PDF/doc auto-send!)
async function sendViaCloudAPI({ toMobile, message, filePath, clientName, docType }) {
  const cfg = store.getConfig();
  const sec = store.loadSecrets();
  const to = normalizePhone(toMobile);

  if (!to) return { ok: false, message: 'Missing valid client mobile number' };
  if (!sec.waPhoneNumberId || !sec.waAccessToken) {
    return {
      ok: false,
      needsConfig: true,
      message: 'WhatsApp Cloud API not configured — queued for one-click WhatsApp Web QR handoff instead.'
    };
  }

  const ver = cfg.waApiVersion || 'v21.0';
  const baseUrl = `https://graph.facebook.com/${ver}/${encodeURIComponent(sec.waPhoneNumberId)}`;
  const authHeader = { Authorization: `Bearer ${sec.waAccessToken}` };

  try {
    let mediaId = null;
    if (filePath && fs.existsSync(filePath)) {
      const form = new FormData();
      const buf = fs.readFileSync(filePath);
      const blob = new Blob([buf], { type: guessMime(filePath) });
      form.append('messaging_product', 'whatsapp');
      form.append('file', blob, path.basename(filePath));
      const upRes = await fetch(`${baseUrl}/media`, { method: 'POST', headers: authHeader, body: form });
      const upData = await upRes.json();
      if (!upRes.ok || !upData.id) {
        return { ok: false, message: `Media upload failed: ${JSON.stringify(upData).slice(0, 180)}` };
      }
      mediaId = upData.id;
    }

    const body = mediaId
      ? {
          messaging_product: 'whatsapp',
          to,
          type: 'document',
          document: { id: mediaId, filename: path.basename(filePath), caption: message }
        }
      : {
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { preview_url: false, body: message }
        };

    const msgRes = await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const msgData = await msgRes.json();
    if (!msgRes.ok) {
      return { ok: false, message: `WhatsApp send failed: ${JSON.stringify(msgData).slice(0, 180)}` };
    }

    store.appendLog({
      type: `wa_sent_${docType || 'msg'}`,
      status: 'success',
      clientName,
      filePath: filePath || '',
      message: `Auto-sent on WhatsApp Cloud API to +${to}${filePath ? ` with ${path.basename(filePath)}` : ''}`
    });
    return { ok: true, id: msgData.messages?.[0]?.id || '', to };
  } catch (err) {
    store.appendLog({
      type: 'wa_error',
      status: 'error',
      clientName,
      message: `WhatsApp Cloud API error: ${err.message}`
    });
    return { ok: false, message: err.message };
  }
}

module.exports = { sendViaCloudAPI, normalizePhone };
