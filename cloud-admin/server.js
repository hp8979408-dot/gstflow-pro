'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
if (!fs.existsSync(cfgPath)) {
  console.error('Missing firebase-applet-config.json');
  process.exit(1);
}
const firebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

// Single verified developer admin email matching firestore.rules
const ADMIN_EMAIL = 'ankitdangi8866@gmail.com';

const adminApp = admin.initializeApp({
  projectId: firebaseConfig.projectId
});
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
const authAdmin = admin.auth(adminApp);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

function isVerifiedAdmin(decoded) {
  return !!(
    decoded &&
    decoded.email_verified === true &&
    decoded.email &&
    String(decoded.email).toLowerCase() === ADMIN_EMAIL
  );
}

function cleanStr(val, max = 160) {
  return String(val ?? '').trim().slice(0, max);
}

function cleanDeviceId(raw) {
  const s = String(raw || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(s)) return null;
  return s;
}

async function requireAuth(req, res, next) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ ok: false, error: 'Missing Authorization Bearer token.' });
  }
  try {
    const decoded = await authAdmin.verifyIdToken(token);
    req.user = decoded;
    req.isAdmin = isVerifiedAdmin(decoded);
    next();
  } catch (err) {
    return res.status(401).json({ ok: false, error: 'Invalid or expired sign-in token.' });
  }
}

async function writeAuditLog({ ownerId, deviceId, osUsername, companyName, type, status, message, actorEmail }) {
  const id = `LOG-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  await db.collection('activityLogs').doc(id).set({
    ownerId: cleanStr(ownerId, 128),
    deviceId: cleanStr(deviceId, 80),
    osUsername: cleanStr(osUsername || '', 100),
    companyName: cleanStr(companyName || '', 160),
    type: cleanStr(type, 64),
    status: ['info', 'success', 'warning', 'error'].includes(status) ? status : 'info',
    message: cleanStr(message, 500),
    actorEmail: cleanStr(actorEmail || '', 200),
    timestamp: new Date().toISOString()
  });
}

// Public runtime config (non-secret Firebase Web client identifiers only)
app.get('/api/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    firebaseConfig: {
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId
    },
    adminEmailsConfigured: Boolean(ADMIN_EMAIL),
    version: '5.0.0'
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'gstflow-admin-hub', version: '5.0.0', author: 'Ankit Patel', time: new Date().toISOString() });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({
    ok: true,
    uid: req.user.uid,
    email: req.user.email || '',
    name: req.user.name || '',
    picture: req.user.picture || '',
    isAdmin: req.isAdmin
  });
});

// List PC sessions visible to caller (Admin sees all; user sees their own)
app.get('/api/sessions', requireAuth, async (req, res) => {
  try {
    const col = db.collection('pcSessions');
    const snap = req.isAdmin
      ? await col.limit(100).get()
      : await col.where('ownerId', '==', req.user.uid).limit(50).get();

    const now = Date.now();
    const sessions = snap.docs.map((d) => {
      const data = d.data();
      const lastMs = Date.parse(data.lastSeenAt || '') || 0;
      const isOnline = data.sessionStatus === 'active' && (now - lastMs) < 90_000;
      return { id: d.id, ...data, online: isOnline };
    }).sort((a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));

    res.json({ ok: true, isAdmin: req.isAdmin, sessions });
  } catch (err) {
    console.error('GET /api/sessions error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to load PC sessions.' });
  }
});

// List activity logs visible to caller
app.get('/api/logs', requireAuth, async (req, res) => {
  try {
    const col = db.collection('activityLogs');
    const snap = req.isAdmin
      ? await col.limit(250).get()
      : await col.where('ownerId', '==', req.user.uid).limit(150).get();

    const logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
      .slice(0, 200);

    res.json({ ok: true, logs });
  } catch (err) {
    console.error('GET /api/logs error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to load activity logs.' });
  }
});

// PC Heartbeat & Command Poll (called by Electron desktop bridge with verified Firebase ID token)
app.post('/api/pc/heartbeat', requireAuth, async (req, res) => {
  const b = req.body || {};
  const deviceId = cleanDeviceId(b.deviceId);
  if (!deviceId) {
    return res.status(400).json({ ok: false, error: 'Invalid deviceId format.' });
  }

  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    const existing = snap.exists ? snap.data() : null;

    // Prevent any other user (including admin heartbeat) from overwriting or inheriting another account's deviceId
    if (existing && existing.ownerId !== req.user.uid) {
      return res.status(403).json({ ok: false, error: 'Device ID belongs to another Google account. Remove the old PC card first to re-link.' });
    }

    const nowIso = new Date().toISOString();
    const isFreshLogin = b.event === 'signin' || !existing;

    // Respect remote logout state: don't silently flip back to 'active' unless explicit fresh sign-in
    if (existing && existing.sessionStatus === 'logged_out' && b.event !== 'signin') {
      const cmd = existing.pendingCommand && existing.pendingCommand.action === 'logout'
        ? existing.pendingCommand
        : { id: `CMD-LOGOUT-${Date.now().toString(36)}`, action: 'logout', payload: { reason: existing.appLockMessage || 'Signed out remotely by Developer.' }, issuedAt: nowIso };
      return res.json({
        ok: true,
        sessionStatus: 'logged_out',
        pendingCommand: cmd
      });
    }

    const fsSum = b.filingSummary && typeof b.filingSummary === 'object' ? {
      filed: Math.max(0, Math.min(99999, Math.round(Number(b.filingSummary.filed) || 0))),
      pending: Math.max(0, Math.min(99999, Math.round(Number(b.filingSummary.pending) || 0))),
      overdue: Math.max(0, Math.min(99999, Math.round(Number(b.filingSummary.overdue) || 0)))
    } : (existing?.filingSummary || { filed: 0, pending: 0, overdue: 0 });

    const nextDoc = {
      deviceId,
      ownerId: req.user.uid,
      ownerEmail: cleanStr(req.user.email || '', 200),
      osUsername: cleanStr(b.osUsername || existing?.osUsername || 'Unknown User', 100),
      hostname: cleanStr(b.hostname || existing?.hostname || 'Windows-PC', 120),
      appUserName: cleanStr(b.appUserName || req.user.name || b.osUsername || 'Operator', 120),
      appUserEmail: cleanStr(b.appUserEmail || req.user.email || '', 200),
      appUserMobile: cleanStr(b.appUserMobile || existing?.appUserMobile || '', 24),
      appUserState: cleanStr(b.appUserState || existing?.appUserState || '', 64),
      onboardingDone: typeof b.onboardingDone === 'boolean' ? b.onboardingDone : !!existing?.onboardingDone,
      activeCompanyName: cleanStr(b.activeCompanyName || b.businessName || existing?.activeCompanyName || 'No Company Selected', 160),
      activeCompanyGstin: cleanStr(b.activeCompanyGstin || b.gstin || existing?.activeCompanyGstin || '', 20).toUpperCase(),
      activeTab: cleanStr(b.activeTab || existing?.activeTab || 'dashboard', 48),
      lastAction: cleanStr(b.lastAction || existing?.lastAction || 'Active in dashboard', 240),
      lastActionAt: b.lastAction ? nowIso : (existing?.lastActionAt || nowIso),
      sessionStartedAt: cleanStr(b.sessionStartedAt || (isFreshLogin ? nowIso : existing?.sessionStartedAt || nowIso), 48),
      filingSummary: fsSum,
      appVersion: cleanStr(b.appVersion || '5.0.0', 24),
      platform: cleanStr(b.platform || 'win32', 24),
      sessionStatus: 'active',
      online: true,
      lastSeenAt: nowIso,
      appLocked: typeof b.appLocked === 'boolean' ? b.appLocked : !!existing?.appLocked,
      appLockMessage: cleanStr(b.appLockMessage ?? existing?.appLockMessage ?? '', 300),
      businessName: cleanStr(b.businessName ?? existing?.businessName ?? '', 160),
      gstin: cleanStr(b.gstin ?? existing?.gstin ?? '', 20).toUpperCase(),
      waNumber: cleanStr(b.waNumber ?? existing?.waNumber ?? '', 24),
      invoicePrefix: cleanStr(b.invoicePrefix ?? existing?.invoicePrefix ?? 'INV/26-27/', 24),
      autoStart: typeof b.autoStart === 'boolean' ? b.autoStart : (existing?.autoStart ?? true),
      remindersEnabled: typeof b.remindersEnabled === 'boolean' ? b.remindersEnabled : (existing?.remindersEnabled ?? true),
      unfiledRemindersEnabled: typeof b.unfiledRemindersEnabled === 'boolean' ? b.unfiledRemindersEnabled : (existing?.unfiledRemindersEnabled ?? true),
      watchDownloads: typeof b.watchDownloads === 'boolean' ? b.watchDownloads : (existing?.watchDownloads ?? true),
      notifyDaysBefore: Number.isFinite(Number(b.notifyDaysBefore)) ? Math.max(0, Math.min(30, Math.round(Number(b.notifyDaysBefore)))) : (existing?.notifyDaysBefore ?? 3),
      clientsCount: Math.max(0, Number(b.clientsCount) || 0),
      activeReminders: Math.max(0, Number(b.activeReminders) || 0),
      pendingQueue: Math.max(0, Number(b.pendingQueue) || 0),
      overdueCount: Math.max(0, Number(b.overdueCount) || 0),
      updatedAt: nowIso
    };

    if (isFreshLogin) {
      nextDoc.pendingCommand = null;
      nextDoc.lastCommandAck = null;
    }

    await ref.set(nextDoc, { merge: true });

    if (isFreshLogin) {
      await writeAuditLog({
        ownerId: nextDoc.ownerId,
        deviceId,
        osUsername: nextDoc.osUsername,
        companyName: nextDoc.activeCompanyName,
        type: 'pc_signin',
        status: 'success',
        message: `PC signed in: ${nextDoc.appUserName} / ${nextDoc.osUsername} (${nextDoc.hostname}) using ${nextDoc.activeCompanyName}${nextDoc.activeCompanyGstin ? ` [${nextDoc.activeCompanyGstin}]` : ''}`,
        actorEmail: nextDoc.ownerEmail
      });
    }

    const latest = isFreshLogin ? nextDoc : (existing || nextDoc);
    res.json({
      ok: true,
      sessionStatus: nextDoc.sessionStatus,
      pendingCommand: latest.pendingCommand || null,
      serverTime: nowIso
    });
  } catch (err) {
    console.error('POST /api/pc/heartbeat error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to record heartbeat.' });
  }
});

// Always-on PC Activity Feed endpoint (writes strictly via Admin SDK; firestore.rules stays locked)
app.post('/api/pc/activity', requireAuth, async (req, res) => {
  const b = req.body || {};
  const deviceId = cleanDeviceId(b.deviceId);
  if (!deviceId) {
    return res.status(400).json({ ok: false, error: 'Invalid deviceId format.' });
  }

  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    const existing = snap.exists ? snap.data() : null;
    if (existing && existing.ownerId !== req.user.uid) {
      return res.status(403).json({ ok: false, error: 'Device ID belongs to another Google account.' });
    }

    const rawEvents = Array.isArray(b.events)
      ? b.events.slice(0, 10)
      : [{ type: b.type, status: b.status, message: b.message, companyName: b.companyName, osUsername: b.osUsername }];

    const validEvents = rawEvents
      .filter((e) => e && e.message && String(e.message).trim().length > 0)
      .map((e) => ({
        ownerId: req.user.uid,
        deviceId,
        osUsername: cleanStr(e.osUsername || b.osUsername || existing?.osUsername || 'Unknown User', 100),
        companyName: cleanStr(e.companyName || b.companyName || existing?.activeCompanyName || '', 160),
        type: cleanStr(e.type || 'activity', 64).replace(/[^a-zA-Z0-9_:-]/g, '_'),
        status: ['info', 'success', 'warning', 'error'].includes(e.status) ? e.status : 'info',
        message: cleanStr(e.message, 500),
        actorEmail: cleanStr(req.user.email || '', 200),
        timestamp: new Date().toISOString()
      }));

    if (!validEvents.length) {
      return res.status(400).json({ ok: false, error: 'No valid activity events supplied.' });
    }

    const batch = db.batch();
    for (const ev of validEvents) {
      const id = `LOG-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      batch.set(db.collection('activityLogs').doc(id), ev);
    }
    const lastEv = validEvents[validEvents.length - 1];
    batch.set(ref, {
      lastAction: cleanStr(lastEv.message, 240),
      lastActionAt: lastEv.timestamp,
      updatedAt: lastEv.timestamp
    }, { merge: true });

    await batch.commit();
    res.json({ ok: true, recorded: validEvents.length });
  } catch (err) {
    console.error('POST /api/pc/activity error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to record activity.' });
  }
});

// Acknowledge executed command from PC
app.post('/api/pc/ack', requireAuth, async (req, res) => {
  const b = req.body || {};
  const deviceId = cleanDeviceId(b.deviceId);
  const commandId = cleanStr(b.commandId, 80);
  if (!deviceId || !commandId) {
    return res.status(400).json({ ok: false, error: 'deviceId and commandId are required.' });
  }
  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: 'PC session not found.' });
    const data = snap.data();
    if (data.ownerId !== req.user.uid && !req.isAdmin) {
      return res.status(403).json({ ok: false, error: 'Forbidden.' });
    }
    const nowIso = new Date().toISOString();
    const shouldClear = data.pendingCommand && data.pendingCommand.id === commandId;
    await ref.set({
      ...(shouldClear ? { pendingCommand: null } : {}),
      lastCommandAck: {
        id: commandId,
        action: cleanStr(b.action || '', 40),
        status: cleanStr(b.status || 'ok', 24),
        detail: cleanStr(b.detail || '', 240),
        at: nowIso
      },
      updatedAt: nowIso
    }, { merge: true });

    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/pc/ack error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to acknowledge command.' });
  }
});

// Queue remote control command for a PC (Developer Mobile Console -> PC)
app.post('/api/pc/:deviceId/command', requireAuth, async (req, res) => {
  const deviceId = cleanDeviceId(req.params.deviceId);
  if (!deviceId) return res.status(400).json({ ok: false, error: 'Invalid deviceId.' });

  const b = req.body || {};
  const action = cleanStr(b.action, 40);
  const ALLOWED = new Set([
    'logout',
    'lock',
    'unlock',
    'pause_automation',
    'resume_automation',
    'check_now',
    'notify',
    'quit'
  ]);
  if (!ALLOWED.has(action)) {
    return res.status(400).json({ ok: false, error: `Unsupported action: ${action}` });
  }

  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: 'PC session not found.' });
    const data = snap.data();
    if (data.ownerId !== req.user.uid && !req.isAdmin) {
      return res.status(403).json({ ok: false, error: 'You do not have permission to control this PC.' });
    }

    const nowIso = new Date().toISOString();
    const cmd = {
      id: `CMD-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      action,
      payload: {
        message: cleanStr(b.message || '', 280),
        reason: cleanStr(b.reason || '', 240)
      },
      issuedAt: nowIso,
      issuedBy: cleanStr(req.user.email || req.user.uid, 200)
    };

    const patch = { pendingCommand: cmd, updatedAt: nowIso };
    if (action === 'logout') {
      patch.sessionStatus = 'logged_out';
      patch.online = false;
      patch.appLockMessage = cleanStr(b.reason || 'Signed out remotely by Developer (Ankit Patel).', 240);
    } else if (action === 'lock') {
      patch.appLocked = true;
      patch.appLockMessage = cleanStr(b.message || 'This application has been locked by Developer (Ankit Patel).', 240);
    } else if (action === 'unlock') {
      patch.appLocked = false;
    } else if (action === 'pause_automation') {
      patch.remindersEnabled = false;
      patch.watchDownloads = false;
    } else if (action === 'resume_automation') {
      patch.remindersEnabled = true;
      patch.watchDownloads = true;
    }

    await ref.set(patch, { merge: true });
    await writeAuditLog({
      ownerId: data.ownerId,
      deviceId,
      osUsername: data.osUsername,
      companyName: data.activeCompanyName,
      type: `remote_${action}`,
      status: action === 'logout' || action === 'quit' || action === 'lock' ? 'warning' : 'info',
      message: `Remote command "${action}" sent to ${data.osUsername} (${data.hostname})${cmd.payload.message ? ` — "${cmd.payload.message}"` : ''}`,
      actorEmail: req.user.email || ''
    });

    res.json({ ok: true, command: cmd, sessionStatus: patch.sessionStatus || data.sessionStatus });
  } catch (err) {
    console.error('POST /api/pc/:deviceId/command error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to queue command.' });
  }
});

// Remotely update PC app settings from mobile
app.post('/api/pc/:deviceId/settings', requireAuth, async (req, res) => {
  const deviceId = cleanDeviceId(req.params.deviceId);
  if (!deviceId) return res.status(400).json({ ok: false, error: 'Invalid deviceId.' });

  const b = req.body || {};
  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: 'PC session not found.' });
    const data = snap.data();
    if (data.ownerId !== req.user.uid && !req.isAdmin) {
      return res.status(403).json({ ok: false, error: 'You do not have permission to edit this PC settings.' });
    }

    const settings = {};
    if (typeof b.businessName === 'string') settings.businessName = cleanStr(b.businessName, 160);
    if (typeof b.gstin === 'string') settings.gstin = cleanStr(b.gstin, 20).toUpperCase();
    if (typeof b.waNumber === 'string') settings.waNumber = cleanStr(b.waNumber, 24);
    if (typeof b.invoicePrefix === 'string') settings.invoicePrefix = cleanStr(b.invoicePrefix, 24);
    if (typeof b.appUserName === 'string') settings.appUserName = cleanStr(b.appUserName, 120);
    if (typeof b.appLockMessage === 'string') settings.appLockMessage = cleanStr(b.appLockMessage, 240);
    if (typeof b.autoStart === 'boolean') settings.autoStart = b.autoStart;
    if (typeof b.remindersEnabled === 'boolean') settings.remindersEnabled = b.remindersEnabled;
    if (typeof b.unfiledRemindersEnabled === 'boolean') settings.unfiledRemindersEnabled = b.unfiledRemindersEnabled;
    if (typeof b.watchDownloads === 'boolean') settings.watchDownloads = b.watchDownloads;
    if (b.notifyDaysBefore !== undefined && Number.isFinite(Number(b.notifyDaysBefore))) {
      settings.notifyDaysBefore = Math.max(0, Math.min(30, Math.round(Number(b.notifyDaysBefore))));
    }

    if (Object.keys(settings).length === 0) {
      return res.status(400).json({ ok: false, error: 'No valid settings supplied.' });
    }

    const nowIso = new Date().toISOString();
    const cmd = {
      id: `CMD-SET-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      action: 'update_settings',
      payload: { settings },
      issuedAt: nowIso,
      issuedBy: cleanStr(req.user.email || req.user.uid, 200)
    };

    const nextActiveCo = settings.businessName || data.activeCompanyName;
    const nextActiveGstin = settings.gstin !== undefined ? settings.gstin : data.activeCompanyGstin;

    await ref.set({
      ...settings,
      activeCompanyName: nextActiveCo,
      activeCompanyGstin: nextActiveGstin,
      pendingCommand: cmd,
      updatedAt: nowIso
    }, { merge: true });

    await writeAuditLog({
      ownerId: data.ownerId,
      deviceId,
      osUsername: data.osUsername,
      companyName: nextActiveCo,
      type: 'remote_settings',
      status: 'info',
      message: `Updated PC settings (${Object.keys(settings).join(', ')}) for ${data.osUsername} (${data.hostname})`,
      actorEmail: req.user.email || ''
    });

    res.json({ ok: true, settings, command: cmd });
  } catch (err) {
    console.error('POST /api/pc/:deviceId/settings error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to save PC settings.' });
  }
});

// Self-service PC sign-out notification (called when user signs out from PC itself)
app.post('/api/pc/signout', requireAuth, async (req, res) => {
  const deviceId = cleanDeviceId((req.body || {}).deviceId);
  if (!deviceId) return res.status(400).json({ ok: false, error: 'Invalid deviceId.' });
  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    if (!snap.exists) return res.json({ ok: true });
    const data = snap.data();
    if (data.ownerId !== req.user.uid && !req.isAdmin) {
      return res.status(403).json({ ok: false, error: 'Forbidden.' });
    }
    await ref.set({
      sessionStatus: 'logged_out',
      online: false,
      pendingCommand: null,
      updatedAt: new Date().toISOString()
    }, { merge: true });
    await writeAuditLog({
      ownerId: data.ownerId,
      deviceId,
      osUsername: data.osUsername,
      companyName: data.activeCompanyName,
      type: 'pc_signout',
      status: 'info',
      message: `User signed out locally from ${data.osUsername} (${data.hostname})`,
      actorEmail: req.user.email || ''
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/pc/signout error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to record sign-out.' });
  }
});

// Delete a stale offline PC session record
app.delete('/api/pc/:deviceId', requireAuth, async (req, res) => {
  const deviceId = cleanDeviceId(req.params.deviceId);
  if (!deviceId) return res.status(400).json({ ok: false, error: 'Invalid deviceId.' });
  const ref = db.collection('pcSessions').doc(deviceId);
  try {
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ ok: false, error: 'Not found.' });
    const data = snap.data();
    if (data.ownerId !== req.user.uid && !req.isAdmin) {
      return res.status(403).json({ ok: false, error: 'Forbidden.' });
    }
    await ref.delete();
    await writeAuditLog({
      ownerId: data.ownerId,
      deviceId,
      osUsername: data.osUsername,
      companyName: data.activeCompanyName,
      type: 'pc_removed',
      status: 'warning',
      message: `Removed PC session record for ${data.osUsername} (${data.hostname})`,
      actorEmail: req.user.email || ''
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/pc/:deviceId error:', err.message);
    res.status(500).json({ ok: false, error: 'Failed to remove session.' });
  }
});

app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  maxAge: '10m',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
  }
}));

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`GSTFlow Admin Hub listening on http://localhost:${PORT}`);
});
