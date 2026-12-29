'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const store = require('./store');

const SUPPORTED_EXT = new Set(['.pdf', '.json', '.csv', '.xlsx', '.xls', '.txt', '.html']);

function detectDocCategory(fileName, contentSample) {
  const txt = `${fileName} ${contentSample}`.toLowerCase();
  if (/gstr[\s_-]*2b/.test(txt) || /"2b"/.test(txt)) return 'gstr2b';
  if (/gstr[\s_-]*3b/.test(txt) || /"3b"/.test(txt)) return 'gstr3b';
  if (/gstr[\s_-]*2a/.test(txt)) return 'gstr2b';
  if (/gstr[\s_-]*1/.test(txt) || /"b2b"/.test(txt)) return 'gstr1';
  if (/challan|pmt[\s_-]*0?6|pmt[\s_-]*0?9|cpin/.test(txt)) return 'challan';
  if (/e[\s_-]*way|ewb/.test(txt)) return 'eway';
  return null;
}

function detectPeriod(fileName, contentSample) {
  const combined = `${fileName} ${contentSample}`;
  // Match YYYY-MM
  let m = combined.match(/(202\d)[_-](0[1-9]|1[0-2])/);
  if (m) return `${m[1]}-${m[2]}`;
  // Match MMYYYY (standard GSTN portal format like 112026)
  m = combined.match(/(?:^|[^0-9])(0[1-9]|1[0-2])(202\d)(?:[^0-9]|$)/);
  if (m) return `${m[2]}-${m[1]}`;
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function matchClient(clients, fileName, contentSample) {
  const upper = `${fileName} ${contentSample}`.toUpperCase();
  // 1. Exact GSTIN match inside filename or JSON/text
  for (const c of clients) {
    if (c.gstin && c.gstin.length === 15 && upper.includes(c.gstin.toUpperCase())) return c;
  }
  // 2. Scored fuzzy client name match in filename (ignores legal suffixes)
  const stop = new Set(['pvt', 'ltd', 'llp', 'inc', 'co', 'company', 'private', 'limited', 'solutions', 'enterprises', 'services', 'and', 'the']);
  const lowerName = fileName.toLowerCase().replace(/[_.\-]+/g, ' ');
  let best = null, bestScore = 0;
  for (const c of clients) {
    const words = String(c.name || '').toLowerCase().split(/\s+/).filter(w => w.length >= 4 && !stop.has(w));
    if (!words.length) continue;
    const hits = words.filter(w => lowerName.includes(w)).length;
    const ratio = hits / words.length;
    if (hits > 0 && ratio >= 0.5 && (hits > bestScore || (hits === bestScore && ratio > (best?.ratio || 0)))) {
      best = { client: c, ratio };
      bestScore = hits;
    }
  }
  return best ? best.client : null;
}

// Smart Downloads Watcher: whenever user downloads GSTR-1/2B/3B/Challan/EWB from gst.gov.in,
// it automatically detects, renames with Client Name, files into Documents\GSTFlowPro\Clients\<Name>\<Type>\,
// and triggers auto-send / WhatsApp notification!
function detectARN(contentSample) {
  const m = String(contentSample || '').match(/\b(AA\d{13}|[A-Z]{2}\d{13})\b/);
  return m ? m[1] : '';
}

class DownloadsWatcher {
  constructor(onFileAutoFiled) {
    this.onFileAutoFiled = onFileAutoFiled;
    this.timer = null;
  }

  getWatchDir() {
    const cfg = store.getConfig();
    if (cfg.downloadsPath && fs.existsSync(cfg.downloadsPath)) return cfg.downloadsPath;
    return path.join(os.homedir(), 'Downloads');
  }

  start() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.scan(), 4000);
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  scan() {
    const cfg = store.getConfig();
    if (!cfg.watchDownloads) return;
    const dir = this.getWatchDir();
    if (!fs.existsSync(dir)) return;

    const seen = store.readJSON(store.files.seenDownloads(), {});
    const clients = store.readJSON(store.files.clients(), []);
    let changed = false;

    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { return; }

    for (const entry of entries) {
      if (entry.endsWith('.crdownload') || entry.endsWith('.tmp') || entry.endsWith('.part')) continue;
      const ext = path.extname(entry).toLowerCase();
      if (!SUPPORTED_EXT.has(ext)) continue;

      const fullPath = path.join(dir, entry);
      let stat;
      try { stat = fs.statSync(fullPath); } catch { continue; }
      if (!stat.isFile() || stat.size === 0 || stat.size > 25 * 1024 * 1024) continue;
      // Ignore very old files on first run (> 7 days old)
      if (Date.now() - stat.mtimeMs > 7 * 86400 * 1000) continue;

      const sig = `${entry}::${stat.size}::${Math.floor(stat.mtimeMs)}`;
      if (seen[sig]) continue;

      let sample = '';
      if (['.json', '.csv', '.txt', '.html'].includes(ext)) {
        try { sample = fs.readFileSync(fullPath, 'utf8').slice(0, 8192); } catch {}
      }

      const category = detectDocCategory(entry, sample);
      if (!category) continue;

      const client = matchClient(clients, entry, sample);
      const clientName = client ? client.name : 'Unassigned_GST_Downloads';
      const period = detectPeriod(entry, sample);
      const arn = detectARN(sample);
      const cleanClient = store.sanitizeName(clientName);
      const destFolder = store.getClientFolder(clientName, category);
      const newFileName = `${cleanClient}_${category.toUpperCase()}_${period}${ext}`;
      let destPath = path.join(destFolder, newFileName);
      if (fs.existsSync(destPath)) {
        destPath = path.join(destFolder, `${cleanClient}_${category.toUpperCase()}_${period}_${Date.now().toString().slice(-4)}${ext}`);
      }

      try {
        fs.copyFileSync(fullPath, destPath);
        seen[sig] = destPath;
        changed = true;

        if (client && (category === 'gstr1' || category === 'gstr3b')) {
          store.setFilingStatus({
            clientId: client.id, period,
            form: category === 'gstr1' ? 'GSTR1' : 'GSTR3B',
            status: 'Filed', arn, filedDate: new Date().toISOString().slice(0, 10),
            source: 'watcher', fileName: path.basename(destPath)
          });
        }

        store.appendLog({
          type: `auto_file_${category}`,
          status: 'success',
          clientId: client?.id || '',
          clientName,
          filePath: destPath,
          message: `Auto-detected "${entry}" → saved as ${path.basename(destPath)}${arn ? ` (ARN ${arn})` : ''}`
        });

        if (this.onFileAutoFiled) {
          this.onFileAutoFiled({ category, client, clientName, period, arn, destPath, fileName: path.basename(destPath), origName: entry });
        }
      } catch (err) {
        store.appendLog({ type: 'watcher_error', status: 'error', clientName, message: err.message });
      }
    }

    if (changed) store.writeJSON(store.files.seenDownloads(), seen);
  }
}

module.exports = { DownloadsWatcher, detectDocCategory, detectPeriod, detectARN, matchClient };
