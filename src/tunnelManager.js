'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const store = require('./store');

// Official Cloudflare Quick Tunnel (Apache-2.0, zero account, zero port-forwarding, real HTTPS for 4G/5G access!)
const CLOUDFLARED_WIN_URL = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';

function getBinDir() {
  const dir = path.join(store.getDataRoot(), 'bin');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getManagedBinaryPath() {
  const name = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  return path.join(getBinDir(), name);
}

function findCloudflared() {
  const managed = getManagedBinaryPath();
  if (fs.existsSync(managed)) return managed;
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const r = spawnSync(cmd, ['cloudflared'], { encoding: 'utf8', timeout: 3000 });
    if (r.status === 0 && r.stdout) {
      const first = r.stdout.split(/\r?\n/).map(x => x.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  } catch {}
  return null;
}

class TunnelManager {
  constructor({ onUpdate }) {
    this.onUpdate = onUpdate;
    this.proc = null;
    this.publicUrl = '';
    this.status = 'stopped'; // stopped | downloading | starting | online | error
    this.lastError = '';
  }

  getInfo() {
    return {
      status: this.status,
      publicUrl: this.publicUrl,
      lastError: this.lastError,
      binaryInstalled: !!findCloudflared(),
      managedPath: getManagedBinaryPath()
    };
  }

  emit() {
    if (this.onUpdate) this.onUpdate(this.getInfo());
  }

  async ensureBinary() {
    const existing = findCloudflared();
    if (existing) return existing;
    if (process.platform !== 'win32') {
      throw new Error('cloudflared not found on PATH. Install it from developers.cloudflare.com to use 4G/5G HTTPS tunnel.');
    }
    this.status = 'downloading';
    this.lastError = '';
    this.emit();

    const dest = getManagedBinaryPath();
    const tmp = `${dest}.download`;
    const res = await fetch(CLOUDFLARED_WIN_URL, { redirect: 'follow' });
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024 * 1024) throw new Error('Downloaded cloudflared binary looks incomplete.');
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    store.appendLog({ type: 'tunnel_bin_download', status: 'success', message: 'Downloaded official cloudflared.exe for 4G/5G HTTPS access.' });
    return dest;
  }

  async start(localPort = 4877) {
    if (this.proc && this.status === 'online' && this.publicUrl) return this.getInfo();
    this.stop();
    try {
      const bin = await this.ensureBinary();
      this.status = 'starting';
      this.publicUrl = '';
      this.lastError = '';
      this.emit();

      this.proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${Number(localPort) || 4877}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });

      const handleChunk = (chunk) => {
        const text = String(chunk || '');
        const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m && !this.publicUrl) {
          this.publicUrl = m[0];
          this.status = 'online';
          store.appendLog({ type: 'tunnel_online', status: 'success', message: `4G/5G HTTPS tunnel live: ${this.publicUrl}` });
          this.emit();
        }
      };
      this.proc.stdout.on('data', handleChunk);
      this.proc.stderr.on('data', handleChunk);
      this.proc.on('error', (err) => {
        this.status = 'error';
        this.lastError = err.message;
        this.proc = null;
        this.emit();
      });
      this.proc.on('exit', () => {
        if (this.status !== 'stopped') {
          this.status = 'stopped';
          this.publicUrl = '';
          this.proc = null;
          this.emit();
        }
      });

      // Wait up to 15s for URL to appear so UI gets it immediately
      const deadline = Date.now() + 15000;
      while (!this.publicUrl && this.status === 'starting' && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 400));
      }
      return this.getInfo();
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message;
      this.proc = null;
      store.appendLog({ type: 'tunnel_error', status: 'error', message: `4G/5G tunnel error: ${err.message}` });
      this.emit();
      return this.getInfo();
    }
  }

  stop() {
    this.status = 'stopped';
    this.publicUrl = '';
    if (this.proc) {
      try { this.proc.kill('SIGTERM'); } catch {}
      this.proc = null;
    }
    this.emit();
    return this.getInfo();
  }
}

module.exports = { TunnelManager, findCloudflared, CLOUDFLARED_WIN_URL };
