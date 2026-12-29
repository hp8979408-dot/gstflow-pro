'use strict';

const store = require('./store');
const gspService = require('./gspService');
const waCloud = require('./whatsappCloud');

function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function localHHMM(d = new Date()) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function diffDays(a, b) {
  return Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);
}

function buildMessage({ kind, client, period, fileName, lang = 'en', bizName }) {
  const cname = client?.name || 'Sir/Madam';
  const gstin = client?.gstin || 'N/A';
  const templates = {
    gstr1_reminder: {
      en: `Dear ${cname},\n\nAutomatic Reminder: Please share your sales invoices for *${period}* (GSTIN: ${gstin}) so we can file your *GSTR-1* on time.\n\nRegards,\n${bizName}`,
      hi: `नमस्ते ${cname},\n\nस्वचालित अनुस्मारक: कृपया *${period}* (GSTIN: ${gstin}) के अपने सेल्स बिल भेज दें ताकि आपका *GSTR-1* समय पर फाइल हो सके।\n\nधन्यवाद,\n${bizName}`
    },
    gstr2b: {
      en: `Dear ${cname},\n\nYour *GSTR-2B* ITC statement for *${period}* (GSTIN: ${gstin}) has been downloaded & saved: *${fileName}*.\n\nPlease review any missing supplier invoices.\n\nRegards,\n${bizName}`,
      hi: `नमस्ते ${cname},\n\nआपका *${period}* का *GSTR-2B* (GSTIN: ${gstin}) डाउनलोड और सेव हो गया है: *${fileName}*।\n\nकृपया मिसिंग इनवॉइस की जांच कर लें।\n\nधन्यवाद,\n${bizName}`
    },
    gstr3b: {
      en: `Dear ${cname},\n\nYour *GSTR-3B* return summary for *${period}* (GSTIN: ${gstin}) is saved: *${fileName}*.\n\nRegards,\n${bizName}`,
      hi: `नमस्ते ${cname},\n\nआपका *${period}* का *GSTR-3B* रिटर्न विवरण (GSTIN: ${gstin}) सेव हो गया है: *${fileName}*।\n\nसादर,\n${bizName}`
    },
    challan: {
      en: `Dear ${cname},\n\nYour *GST Challan (PMT-06)* for *${period}* (GSTIN: ${gstin}) is ready: *${fileName}*.\n\nKindly complete the payment and share receipt.\n\nRegards,\n${bizName}`,
      hi: `नमस्ते ${cname},\n\nआपका *${period}* का *GST चालान (PMT-06)* (GSTIN: ${gstin}) तैयार है: *${fileName}*।\n\nकृपया भुगतान करके रसीद साझा करें।\n\nधन्यवाद,\n${bizName}`
    }
  };
  const set = templates[kind] || templates.gstr1_reminder;
  return set[lang] || set.en;
}

class AutomationScheduler {
  constructor({ notify, onQueueUpdated }) {
    this.notify = notify;
    this.onQueueUpdated = onQueueUpdated;
    this.timer = null;
  }

  start() {
    if (this.timer) clearInterval(this.timer);
    setTimeout(() => this.tick(), 10000);
    this.timer = setInterval(() => this.tick(), 60 * 1000);
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  async dispatchToClient({ kind, client, period, filePath, fileName, lang }) {
    const cfg = store.getConfig();
    const message = buildMessage({ kind, client, period, fileName, lang: lang || client?.autoLang || 'en', bizName: cfg.businessName });

    if (client && client.waOptIn && cfg.waAutoSendEnabled) {
      const sent = await waCloud.sendViaCloudAPI({
        toMobile: client.mobile,
        message,
        filePath,
        clientName: client.name,
        docType: kind
      });
      if (sent.ok) {
        this.notify(`WhatsApp Auto-Sent (${kind.toUpperCase()})`, `Sent directly to ${client.name}${fileName ? ` with ${fileName}` : ''}`, 'whatsapp');
        return { mode: 'cloud_sent', ...sent };
      }
    }

    // Fallback (free mode or opted out): enqueue for 1-click WA Web QR handoff + notify!
    const q = store.enqueueWA({
      clientId: client?.id || '',
      clientName: client?.name || 'Client',
      mobile: client?.mobile || '',
      kind,
      period,
      filePath: filePath || '',
      fileName: fileName || '',
      message,
      waOptIn: !!client?.waOptIn
    });
    if (this.onQueueUpdated) this.onQueueUpdated(q);
    this.notify(
      `${kind.toUpperCase()} Ready — ${client?.name || 'Client'}`,
      client?.waOptIn ? `Message & file queued for WhatsApp Web send.` : `Note: Client not opted in to WhatsApp — click to review.`,
      'automation'
    );
    return { mode: 'queued', queueItem: q };
  }

  async tick() {
    const cfg = store.getConfig();
    if (!cfg.remindersEnabled) return;

    const now = new Date();
    const today = localDateStr(now);
    const dayNum = now.getDate();
    const hhmm = localHHMM(now);
    const period = gspService.prevMonthPeriod(now);
    const fired = store.readJSON(store.files.firedLog(), {});
    let dirty = false;

    // 1. Standard Local GST Reminders
    const reminders = store.readJSON(store.files.reminders(), []);
    for (const r of reminders) {
      if (!r || r.done || !r.dueDate) continue;
      const key = `REM::${r.id}::${today}`;
      if (fired[key]) continue;
      const d = diffDays(today, r.dueDate);
      const t = r.time || '10:00';
      if (d < 0 && hhmm >= '09:00') {
        this.notify(`Overdue GST Task (${Math.abs(d)}d late)`, `${r.title} (${r.form || 'GST'}) — due ${r.dueDate}`, 'reminders');
        fired[key] = now.toISOString(); dirty = true;
      } else if (d === 0 && hhmm >= t) {
        this.notify('GST Reminder Due Today!', `${r.title} (${r.form || 'GST'}) — ${t}`, 'reminders');
        fired[key] = now.toISOString(); dirty = true;
      } else if (d > 0 && d <= (cfg.notifyDaysBefore || 3) && hhmm >= '09:30') {
        this.notify(`Upcoming GST Due (${d}d left)`, `${r.title} (${r.form || 'GST'}) — ${r.dueDate}`, 'reminders');
        fired[key] = now.toISOString(); dirty = true;
      }
    }

    // 2. Per-Client Automatic Schedules (GSTR-1 Reminder, GSTR-2B Fetch+Send, GSTR-3B Fetch+Save, Challan)
    const clients = store.readJSON(store.files.clients(), []);
    const sec = store.loadSecrets();
    const gspReady = !!(cfg.gspBaseUrl && sec.gspClientId && sec.gspClientSecret);

    for (const c of clients) {
      if (!c) continue;
      const a = c.auto || {};

      // A. Automatic Client GSTR-1 Reminder on SELECTED date/day
      if (a.gstr1Enabled) {
        const isDateMatch = (a.gstr1CustomDate && a.gstr1CustomDate === today) || (!a.gstr1CustomDate && Number(a.gstr1Day) === dayNum);
        const key = `GSTR1::${c.id}::${today}`;
        if (isDateMatch && hhmm >= (a.gstr1Time || '10:00') && !fired[key]) {
          fired[key] = now.toISOString(); dirty = true;
          await this.dispatchToClient({ kind: 'gstr1_reminder', client: c, period, lang: a.lang || 'en' });
          store.appendLog({ type: 'gstr1_reminder', status: 'success', clientId: c.id, clientName: c.name, message: `Triggered scheduled GSTR-1 reminder (${a.gstr1CustomDate || 'Day ' + a.gstr1Day} @ ${a.gstr1Time || '10:00'})` });
        }
      }

      // B. Automatic GSTR-2B Download & Send Client on WhatsApp
      if (a.gstr2bEnabled && Number(a.gstr2bDay || 14) === dayNum && hhmm >= (a.gstr2bTime || '11:00')) {
        const key = `GSTR2B::${c.id}::${today}`;
        if (!fired[key]) {
          fired[key] = now.toISOString(); dirty = true;
          if (gspReady) {
            const r = await gspService.fetchFromGSP({ kind: 'gstr2b', client: c, period });
            if (r.ok && a.gstr2bAutoSend) {
              await this.dispatchToClient({ kind: 'gstr2b', client: c, period, filePath: r.summaryPath || r.filePath, fileName: r.fileName, lang: a.lang });
            }
          } else {
            this.notify(`GSTR-2B Check Day — ${c.name}`, `Download GSTR-2B from gst.gov.in; Watcher will auto-save by client name & prepare WhatsApp!`, 'automation');
            store.appendLog({ type: 'gstr2b_prompt', status: 'info', clientId: c.id, clientName: c.name, message: `GSTR-2B scheduled prompt fired (add GSP API for silent auto-download).` });
          }
        }
      }

      // C. Automatic GSTR-3B Download & Save with Client Name
      if (a.gstr3bEnabled && Number(a.gstr3bDay || 18) === dayNum && hhmm >= (a.gstr3bTime || '11:30')) {
        const key = `GSTR3B::${c.id}::${today}`;
        if (!fired[key]) {
          fired[key] = now.toISOString(); dirty = true;
          if (gspReady) {
            const r = await gspService.fetchFromGSP({ kind: 'gstr3b', client: c, period });
            if (r.ok) {
              this.notify(`GSTR-3B Saved — ${c.name}`, `Saved ${r.fileName} inside Client folder.`, 'documents');
              if (a.gstr3bAutoSend) await this.dispatchToClient({ kind: 'gstr3b', client: c, period, filePath: r.summaryPath || r.filePath, fileName: r.fileName, lang: a.lang });
            }
          } else {
            this.notify(`GSTR-3B Check Day — ${c.name}`, `Download GSTR-3B from gst.gov.in; Watcher will auto-rename & save under ${c.name}!`, 'automation');
            store.appendLog({ type: 'gstr3b_prompt', status: 'info', clientId: c.id, clientName: c.name, message: `GSTR-3B scheduled prompt fired.` });
          }
        }
      }

      // D. Automatic Challan (PMT-06) Check / Download & Send Client
      if (a.challanEnabled && Number(a.challanDay || 25) === dayNum && hhmm >= (a.challanTime || '12:00')) {
        const key = `CHALLAN::${c.id}::${today}`;
        if (!fired[key]) {
          fired[key] = now.toISOString(); dirty = true;
          if (gspReady) {
            const r = await gspService.fetchFromGSP({ kind: 'challan', client: c, period });
            if (r.ok && a.challanAutoSend) {
              await this.dispatchToClient({ kind: 'challan', client: c, period, filePath: r.summaryPath || r.filePath, fileName: r.fileName, lang: a.lang });
            }
          } else {
            this.notify(`GST Challan Day — ${c.name}`, `Download PMT-06 Challan from gst.gov.in; Watcher will auto-save by client name & prepare WhatsApp!`, 'automation');
            store.appendLog({ type: 'challan_prompt', status: 'info', clientId: c.id, clientName: c.name, message: `Challan scheduled prompt fired (Day ${a.challanDay || 25}).` });
          }
        }
      }
    }

    if (dirty) store.writeJSON(store.files.firedLog(), fired);
  }
}

module.exports = { AutomationScheduler, buildMessage };
