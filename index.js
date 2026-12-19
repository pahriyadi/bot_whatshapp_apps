const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { exec, execSync } = require('child_process');
const pkg = require('./package.json');

const APP_VERSION = pkg.version || '2.0.0';
const APP_COMMIT = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
  } catch {
    return 'unknown';
  }
})();
const {
  startBot,
  reconnectBot,
  resetSession,
  sendManualMessage,
  sendBulkMessages,
  cancelBroadcast,
  sendTestEmail,
  syncContactsFromWhatsApp,
  getContactsList,
  upsertContacts,
  normalizeWhatsAppTarget,
  loadConfig,
  saveConfig,
  loadHistory,
  toggleHistoryVerify,
  clearHistory,
  getTransferStats,
  loadSchedules,
  saveSchedules,
  loadAuditLogs,
  addAuditLog,
  exportBackupBundle,
  restoreBackupBundle,
  parseZakatCommand,
  buildZakatReply,
  getBotState
} = require('./src/bot');

const app = express();
const PORT = process.env.PORT || 3000;
const COOKIE_NAME = 'baznas_session';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari

app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(
  express.json({
    limit: '6mb',
    verify: (req, res, buf) => {
      req.rawBody = buf;
    }
  })
);

function getAdminPassword() {
  if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== '') {
    return process.env.ADMIN_PASSWORD.trim();
  }
  const cfg = loadConfig();
  return cfg.adminPassword && String(cfg.adminPassword).trim() !== ''
    ? String(cfg.adminPassword).trim()
    : 'baznas123';
}

function getAllowedEmails() {
  const raw =
    process.env.ADMIN_EMAILS && process.env.ADMIN_EMAILS.trim() !== ''
      ? process.env.ADMIN_EMAILS
      : Array.isArray(loadConfig().allowedEmails)
        ? loadConfig().allowedEmails.join(',')
        : '';
  return raw
    .split(/[,\r\n]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function getGoogleConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return {
    enabled: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri: (process.env.GOOGLE_REDIRECT_URI || '').trim()
  };
}

function getBasePath(req) {
  return req.baseUrl || (req.originalUrl.startsWith('/wa_blass') ? '/wa_blass' : '');
}

function getCallbackUrl(req, googleCfg) {
  if (googleCfg.redirectUri) return googleCfg.redirectUri;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  const basePath = getBasePath(req);
  return `${proto}://${host}${basePath}/auth/google/callback`;
}

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim() !== '') {
    return process.env.SESSION_SECRET.trim();
  }
  return crypto
    .createHash('sha256')
    .update(`baznas-wa-bot:${getAdminPassword()}`)
    .digest('hex');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createSessionToken(user = {}) {
  const exp = Date.now() + SESSION_MAX_AGE_MS;
  const payload = Buffer.from(JSON.stringify({ exp, email: user.email || null, name: user.name || null })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function getSessionUser(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof decoded.exp === 'number' && decoded.exp > Date.now()) {
      return { email: decoded.email || 'admin-password', name: decoded.name || 'Admin' };
    }
    return null;
  } catch {
    return null;
  }
}

function verifySessionToken(token) {
  return Boolean(getSessionUser(token));
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

function isAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[COOKIE_NAME]);
}

function setSessionCookie(req, res, user = {}) {
  const token = createSessionToken(user);
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    maxAge: SESSION_MAX_AGE_MS,
    path: '/'
  });
}

function requireAuth(req, res, next) {
  const cookies = parseCookies(req);
  const user = getSessionUser(cookies[COOKIE_NAME]);
  if (user) {
    req.adminUser = user;
    return next();
  }
  return res.status(401).json({ ok: false, error: 'Sesi login berakhir. Silakan login ulang.' });
}

const router = express.Router();

// Pastikan akses tanpa trailing slash pada subfolder (/wa_blass) diarahkan ke /wa_blass/
app.use((req, res, next) => {
  if (req.path === '/wa_blass' && !req.originalUrl.endsWith('/')) {
    return res.redirect(301, '/wa_blass/');
  }
  return next();
});

function getWebhookSecret() {
  if (process.env.WEBHOOK_SECRET && process.env.WEBHOOK_SECRET.trim() !== '') {
    return process.env.WEBHOOK_SECRET.trim();
  }
  return 'BaznasWaBot2026_AutoDeploy_99!';
}

function runAutoDeploy() {
  const configPath = path.join(__dirname, 'config.json');
  const logPath = path.join(__dirname, 'deploy.log');
  let savedConfig = null;

  try {
    if (fs.existsSync(configPath)) {
      savedConfig = fs.readFileSync(configPath, 'utf8');
    }
  } catch {
    savedConfig = null;
  }

  const cmd = 'git fetch origin main && git reset --hard origin/main && git pull origin main';
  exec(cmd, { cwd: __dirname, timeout: 60000 }, (err, stdout, stderr) => {
    const now = new Date().toISOString();
    const output = [stdout, stderr].filter(Boolean).join('\n').trim();

    if (savedConfig !== null) {
      try {
        fs.writeFileSync(configPath, savedConfig, 'utf8');
      } catch {
        // ignore restore error
      }
    }

    const logEntry = `[${now}] ${err ? 'ERROR: ' + err.message : 'SUCCESS'}\n${output}\n---\n`;
    try {
      fs.appendFileSync(logPath, logEntry, 'utf8');
    } catch {
      // ignore log write error
    }

    if (!err) {
      try {
        const tmpDir = path.join(__dirname, 'tmp');
        fs.mkdirSync(tmpDir, { recursive: true });
        fs.writeFileSync(path.join(tmpDir, 'restart.txt'), String(Date.now()), 'utf8');
      } catch {
        // ignore restart.txt error
      }
    }
  });
}

const DATA_DIR = path.join(__dirname, 'data');
const BRANDING_META_PATH = path.join(DATA_DIR, 'branding.json');

function loadBrandingMeta() {
  try {
    if (!fs.existsSync(BRANDING_META_PATH)) return {};
    return JSON.parse(fs.readFileSync(BRANDING_META_PATH, 'utf8')) || {};
  } catch {
    return {};
  }
}

function saveBrandingMeta(meta) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(BRANDING_META_PATH, JSON.stringify(meta, null, 2), 'utf8');
}

// Health check publik (berguna untuk monitoring / Cron Job cPanel)
router.get('/health', (req, res) => {
  const state = getBotState();
  res.json({
    ok: true,
    version: APP_VERSION,
    commit: APP_COMMIT,
    botStatus: state.status,
    uptimeSeconds: Math.floor(process.uptime())
  });
});

router.get('/api/changelog', requireAuth, (req, res) => {
  const changelogPath = path.join(__dirname, 'CHANGELOG.md');
  let content = '';
  try {
    if (fs.existsSync(changelogPath)) {
      content = fs.readFileSync(changelogPath, 'utf8');
    }
  } catch {
    content = '';
  }
  res.json({
    ok: true,
    version: APP_VERSION,
    commit: APP_COMMIT,
    content
  });
});

// Halaman utama & login
router.get('/', (req, res) => {
  if (!isAuthenticated(req)) {
    return res.redirect('login.html');
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

router.get('/index.html', (req, res) => {
  if (!isAuthenticated(req)) {
    return res.redirect('login.html');
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

router.get('/login', (req, res) => {
  if (isAuthenticated(req)) {
    return res.redirect('./');
  }
  return res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

router.use(express.static(path.join(__dirname, 'public'), { index: false }));

// Branding (Logo & Favicon kustom, fallback ke public/favicon.svg)
router.get('/branding/logo', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  const meta = loadBrandingMeta();
  const customPath = meta.logoFile ? path.join(DATA_DIR, path.basename(meta.logoFile)) : null;
  if (customPath && fs.existsSync(customPath)) {
    return res.sendFile(customPath);
  }
  return res.sendFile(path.join(__dirname, 'public', 'favicon.svg'));
});

router.get('/branding/favicon', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  const meta = loadBrandingMeta();
  const customPath = meta.faviconFile ? path.join(DATA_DIR, path.basename(meta.faviconFile)) : null;
  if (customPath && fs.existsSync(customPath)) {
    return res.sendFile(customPath);
  }
  return res.sendFile(path.join(__dirname, 'public', 'favicon.svg'));
});

router.post('/api/branding/upload', requireAuth, (req, res) => {
  try {
    const { type, dataUrl, filename: origName } = req.body || {};
    if (type !== 'logo' && type !== 'favicon') {
      return res.status(400).json({ ok: false, error: 'Tipe branding tidak valid.' });
    }
    const match = String(dataUrl || '').match(/^data:([^;]*);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ ok: false, error: 'Format file gambar tidak valid.' });
    }

    const mime = match[1].toLowerCase().trim();
    const extMap = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/svg+xml': 'svg',
      'image/webp': 'webp',
      'image/x-icon': 'ico',
      'image/vnd.microsoft.icon': 'ico',
      'image/ico': 'ico',
      'image/icon': 'ico'
    };
    let ext = extMap[mime];
    if (!ext && origName) {
      const fileExt = path.extname(String(origName)).toLowerCase().replace('.', '');
      if (['png', 'jpg', 'jpeg', 'svg', 'webp', 'ico'].includes(fileExt)) {
        ext = fileExt === 'jpeg' ? 'jpg' : fileExt;
      }
    }
    if (!ext) {
      return res.status(400).json({ ok: false, error: `Format (${mime || 'unknown'}) tidak didukung. Gunakan PNG, JPG, SVG, WEBP, atau ICO.` });
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 1.5 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'Ukuran gambar maksimal 1,5 MB.' });
    }

    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const filename = `${type}.${ext}`;
    fs.writeFileSync(path.join(DATA_DIR, filename), buffer);

    const meta = loadBrandingMeta();
    if (type === 'logo') meta.logoFile = filename;
    else meta.faviconFile = filename;
    saveBrandingMeta(meta);

    return res.json({ ok: true, message: `${type === 'logo' ? 'Logo' : 'Favicon'} berhasil disimpan.` });
  } catch (err) {
    return res.status(500).json({ ok: false, error: `Gagal mengupload gambar: ${err.message}` });
  }
});

router.post('/api/branding/reset', requireAuth, (req, res) => {
  try {
    saveBrandingMeta({});
    return res.json({ ok: true, message: 'Logo dan favicon dikembalikan ke default.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Gambar QRIS untuk menu DM
router.get('/api/qris/image', requireAuth, (req, res) => {
  const cfg = loadConfig();
  const file = path.basename(String(cfg.dmQrisImageFile || ''));
  const full = file ? path.join(DATA_DIR, file) : null;
  if (!full || !fs.existsSync(full)) {
    return res.status(404).json({ ok: false, error: 'Gambar QRIS belum diupload.' });
  }
  res.setHeader('Cache-Control', 'no-cache');
  return res.sendFile(full);
});

router.post('/api/qris/upload', requireAuth, (req, res) => {
  try {
    const match = String(req.body?.dataUrl || '').match(/^data:([^;]*);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ ok: false, error: 'Format file gambar tidak valid.' });
    }
    const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp' };
    let ext = extMap[match[1].toLowerCase().trim()];
    if (!ext) {
      const fileExt = path.extname(String(req.body?.filename || '')).toLowerCase().replace('.', '');
      if (['png', 'jpg', 'jpeg', 'webp'].includes(fileExt)) ext = fileExt === 'jpeg' ? 'jpg' : fileExt;
    }
    if (!ext) {
      return res.status(400).json({ ok: false, error: 'Gunakan gambar PNG, JPG, atau WEBP untuk QRIS.' });
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 3 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'Ukuran gambar QRIS maksimal 3 MB.' });
    }
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

    const filename = `qris.${ext}`;
    for (const old of ['qris.png', 'qris.jpg', 'qris.webp']) {
      if (old !== filename && fs.existsSync(path.join(DATA_DIR, old))) fs.unlinkSync(path.join(DATA_DIR, old));
    }
    fs.writeFileSync(path.join(DATA_DIR, filename), buffer);
    saveConfig({ ...loadConfig(), dmQrisImageFile: filename });
    addAuditLog({ adminEmail: req.adminUser?.email, ip: getClientIp(req), action: 'UPLOAD_QRIS', detail: 'Mengupload gambar QRIS menu DM' });
    return res.json({ ok: true, message: 'Gambar QRIS berhasil disimpan.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: `Gagal mengupload QRIS: ${err.message}` });
  }
});

router.post('/api/qris/delete', requireAuth, (req, res) => {
  const cfg = loadConfig();
  const file = path.basename(String(cfg.dmQrisImageFile || ''));
  if (file && fs.existsSync(path.join(DATA_DIR, file))) fs.unlinkSync(path.join(DATA_DIR, file));
  saveConfig({ ...cfg, dmQrisImageFile: '' });
  return res.json({ ok: true, message: 'Gambar QRIS dihapus.' });
});

// Uji kalkulator zakat dari dashboard (tanpa WhatsApp)
router.post('/api/zakat/preview', requireAuth, (req, res) => {
  const amount = parseZakatCommand(String(req.body?.text || ''));
  if (amount === null) {
    return res.status(400).json({ ok: false, error: 'Format tidak dikenali. Contoh: zakat 10000000 atau zakat 10jt' });
  }
  return res.json({ ok: true, reply: buildZakatReply(amount, loadConfig(), 'Bapak/Ibu') });
});

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;
const loginAttempts = new Map();

function getClientIp(req) {
  return String(req.ip || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec) return { blocked: false };
  if (now > rec.resetAt) {
    loginAttempts.delete(ip);
    return { blocked: false };
  }
  if (rec.count >= LOGIN_MAX_ATTEMPTS) {
    const mins = Math.max(1, Math.ceil((rec.resetAt - now) / 60000));
    return { blocked: true, mins };
  }
  return { blocked: false };
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

function isPasswordLoginAllowed() {
  const googleCfg = getGoogleConfig();
  const allowedEmails = getAllowedEmails();
  const cfg = loadConfig();
  const requireGoogle =
    process.env.REQUIRE_GOOGLE_LOGIN === 'true' || Boolean(cfg.requireGoogleLogin);
  if (requireGoogle && googleCfg.enabled && allowedEmails.length > 0) {
    return false;
  }
  return true;
}

// Auth API & Google OAuth
router.get('/api/auth-info', (req, res) => {
  const googleCfg = getGoogleConfig();
  res.json({
    ok: true,
    googleEnabled: googleCfg.enabled,
    passwordEnabled: isPasswordLoginAllowed()
  });
});

router.get('/auth/google', (req, res) => {
  const googleCfg = getGoogleConfig();
  if (!googleCfg.enabled) {
    return res.redirect('../login.html?error=' + encodeURIComponent('Login Google belum dikonfigurasi di server.'));
  }

  const state = crypto.randomBytes(16).toString('hex');
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie('baznas_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    maxAge: 10 * 60 * 1000,
    path: '/'
  });

  const params = new URLSearchParams({
    client_id: googleCfg.clientId,
    redirect_uri: getCallbackUrl(req, googleCfg),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  });

  return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

router.get('/auth/google/callback', async (req, res) => {
  const basePath = getBasePath(req);
  const loginFail = (msg) => res.redirect(`${basePath}/login.html?error=${encodeURIComponent(msg)}`);

  try {
    const googleCfg = getGoogleConfig();
    if (!googleCfg.enabled) {
      return loginFail('Login Google belum dikonfigurasi.');
    }

    const { code, state, error } = req.query;
    if (error) {
      return loginFail(`Login Google dibatalkan (${error}).`);
    }

    const cookies = parseCookies(req);
    const savedState = cookies.baznas_oauth_state;
    res.clearCookie('baznas_oauth_state', { path: '/' });

    if (!code || !state || !savedState || !safeEqual(state, savedState)) {
      return loginFail('Sesi OAuth tidak valid. Silakan coba lagi.');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code),
        client_id: googleCfg.clientId,
        client_secret: googleCfg.clientSecret,
        redirect_uri: getCallbackUrl(req, googleCfg),
        grant_type: 'authorization_code'
      })
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      return loginFail('Gagal memverifikasi token Google.');
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    const profile = await userRes.json();

    if (!userRes.ok || !profile.email || !profile.email_verified) {
      return loginFail('Email Google tidak terverifikasi.');
    }

    const email = String(profile.email).toLowerCase();
    const allowedEmails = getAllowedEmails();
    if (allowedEmails.length === 0) {
      return loginFail('Daftar ADMIN_EMAILS belum diatur di server.');
    }
    if (!allowedEmails.includes(email)) {
      return loginFail(`Akun ${email} tidak memiliki izin admin.`);
    }

    setSessionCookie(req, res, { email, name: profile.name || email });
    addAuditLog({ adminEmail: email, ip: getClientIp(req), action: 'LOGIN_GOOGLE', detail: 'Berhasil login via Google' });
    return res.redirect(`${basePath}/`);
  } catch (err) {
    return loginFail(`Terjadi kesalahan saat login Google: ${err.message}`);
  }
});

router.post('/api/login', (req, res) => {
  if (!isPasswordLoginAllowed()) {
    return res.status(403).json({
      ok: false,
      error: 'Login password dinonaktifkan. Silakan masuk menggunakan Google.'
    });
  }

  const ip = getClientIp(req);
  const limit = checkLoginRateLimit(ip);
  if (limit.blocked) {
    return res.status(429).json({
      ok: false,
      error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${limit.mins} menit.`
    });
  }

  const password = req.body?.password || '';
  if (!safeEqual(password, getAdminPassword())) {
    recordLoginFailure(ip);
    return res.status(401).json({ ok: false, error: 'Password salah.' });
  }

  loginAttempts.delete(ip);
  setSessionCookie(req, res);
  addAuditLog({ adminEmail: 'admin-password', ip, action: 'LOGIN_PASSWORD', detail: 'Berhasil login via password' });
  return res.json({ ok: true });
});

router.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  return res.json({ ok: true });
});

// Protected Bot & Config API
router.get('/api/status', requireAuth, (req, res) => {
  const state = getBotState();
  const cfg = loadConfig();
  res.json({
    ok: true,
    version: APP_VERSION,
    commit: APP_COMMIT,
    status: state.status,
    qrDataUrl: state.qrDataUrl,
    lastUpdated: state.lastUpdated,
    connectedAt: state.connectedAt,
    phoneNumber: state.phoneNumber,
    userName: state.userName,
    groups: state.groups,
    logs: state.logs,
    broadcast: state.broadcast,
    stats: state.stats,
    transferStats: getTransferStats(),
    adminEmail: req.adminUser?.email || 'admin',
    autoReplyPaused: Boolean(cfg.autoReplyPaused),
    enableTransferHistory: Boolean(cfg.enableTransferHistory),
    enableManualBroadcast: Boolean(cfg.enableManualBroadcast),
    uptimeSeconds: Math.floor(process.uptime())
  });
});

router.get('/api/config', requireAuth, (req, res) => {
  const cfg = loadConfig();
  res.json({
    ok: true,
    config: {
      targetGroupNames: cfg.targetGroupNames,
      balasGambarTanpaCaption: cfg.balasGambarTanpaCaption,
      balasTeksDenganKataKunci: cfg.balasTeksDenganKataKunci,
      cooldownDetik: cfg.cooldownDetik,
      kataKunci: cfg.kataKunci,
      pesanBalasan: cfg.pesanBalasan,
      allowedEmails: cfg.allowedEmails,
      requireGoogleLogin: cfg.requireGoogleLogin,
      usingEnvRequireGoogle: process.env.REQUIRE_GOOGLE_LOGIN === 'true',
      enableTransferHistory: cfg.enableTransferHistory,
      enableDynamicVariables: cfg.enableDynamicVariables,
      enablePerGroupTemplates: cfg.enablePerGroupTemplates,
      groupTemplates: cfg.groupTemplates,
      autoReplyPaused: cfg.autoReplyPaused,
      enableWorkingHours: cfg.enableWorkingHours,
      workingHoursStart: cfg.workingHoursStart,
      workingHoursEnd: cfg.workingHoursEnd,
      workingDays: cfg.workingDays,
      offHoursAction: cfg.offHoursAction,
      offHoursMessage: cfg.offHoursMessage,
      enableManualBroadcast: cfg.enableManualBroadcast,
      maxBroadcastTargets: cfg.maxBroadcastTargets,
      broadcastDelayMinMs: cfg.broadcastDelayMinMs,
      broadcastDelayMaxMs: cfg.broadcastDelayMaxMs,
      enablePersonalDmReply: cfg.enablePersonalDmReply,
      dmWelcomeMessage: cfg.dmWelcomeMessage,
      dmMenuItems: cfg.dmMenuItems,
      enableDmQrisImage: cfg.enableDmQrisImage,
      dmQrisMenuKeyword: cfg.dmQrisMenuKeyword,
      hasQrisImage: Boolean(cfg.dmQrisImageFile && fs.existsSync(path.join(DATA_DIR, path.basename(cfg.dmQrisImageFile)))),
      enableZakatCalculator: cfg.enableZakatCalculator,
      zakatNisabRupiah: cfg.zakatNisabRupiah,
      enableLogoutAlert: cfg.enableLogoutAlert,
      logoutAlertWebhookUrl: cfg.logoutAlertWebhookUrl,
      enableLogoutEmail: cfg.enableLogoutEmail,
      logoutAlertEmailTo: cfg.logoutAlertEmailTo,
      smtpHost: cfg.smtpHost,
      smtpPort: cfg.smtpPort,
      smtpUser: cfg.smtpUser,
      hasSmtpPass: Boolean(process.env.SMTP_PASS || cfg.smtpPass),
      usingEnvEmails: Boolean(process.env.ADMIN_EMAILS && process.env.ADMIN_EMAILS.trim() !== ''),
      usingEnvPassword: Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== '')
    }
  });
});

router.post('/api/config', requireAuth, (req, res) => {
  try {
    const current = loadConfig();
    const body = req.body || {};

    const targetGroupNames = Array.isArray(body.targetGroupNames)
      ? body.targetGroupNames.map((s) => String(s).trim()).filter(Boolean)
      : current.targetGroupNames;

    const kataKunci = Array.isArray(body.kataKunci)
      ? body.kataKunci.map((s) => String(s).trim()).filter(Boolean)
      : current.kataKunci;

    const allowedEmails = Array.isArray(body.allowedEmails)
      ? body.allowedEmails.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : current.allowedEmails;

    const groupTemplates = Array.isArray(body.groupTemplates)
      ? body.groupTemplates
        .map((t) => ({
          groupKeyword: String(t?.groupKeyword || '').trim(),
          replyText: String(t?.replyText || '').trim()
        }))
        .filter((t) => t.groupKeyword && t.replyText)
      : current.groupTemplates;

    const workingDays = Array.isArray(body.workingDays)
      ? body.workingDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : current.workingDays;

    const cooldownDetik = Math.max(1, Math.min(3600, Number(body.cooldownDetik) || 15));

    const nextConfig = {
      ...current,
      targetGroupNames,
      balasGambarTanpaCaption: Boolean(body.balasGambarTanpaCaption),
      balasTeksDenganKataKunci: Boolean(body.balasTeksDenganKataKunci),
      cooldownDetik,
      kataKunci,
      pesanBalasan: typeof body.pesanBalasan === 'string' ? body.pesanBalasan : current.pesanBalasan,
      allowedEmails,
      requireGoogleLogin: body.requireGoogleLogin !== undefined ? Boolean(body.requireGoogleLogin) : current.requireGoogleLogin,
      enableTransferHistory: body.enableTransferHistory !== undefined ? Boolean(body.enableTransferHistory) : current.enableTransferHistory,
      enableDynamicVariables: body.enableDynamicVariables !== undefined ? Boolean(body.enableDynamicVariables) : current.enableDynamicVariables,
      enablePerGroupTemplates: body.enablePerGroupTemplates !== undefined ? Boolean(body.enablePerGroupTemplates) : current.enablePerGroupTemplates,
      groupTemplates,
      autoReplyPaused: body.autoReplyPaused !== undefined ? Boolean(body.autoReplyPaused) : current.autoReplyPaused,
      enableWorkingHours: body.enableWorkingHours !== undefined ? Boolean(body.enableWorkingHours) : current.enableWorkingHours,
      workingHoursStart: typeof body.workingHoursStart === 'string' ? body.workingHoursStart : current.workingHoursStart,
      workingHoursEnd: typeof body.workingHoursEnd === 'string' ? body.workingHoursEnd : current.workingHoursEnd,
      workingDays,
      offHoursAction: body.offHoursAction === 'ignore' ? 'ignore' : 'custom_reply',
      offHoursMessage: typeof body.offHoursMessage === 'string' ? body.offHoursMessage : current.offHoursMessage,
      enableManualBroadcast: body.enableManualBroadcast !== undefined ? Boolean(body.enableManualBroadcast) : current.enableManualBroadcast,
      maxBroadcastTargets: body.maxBroadcastTargets !== undefined ? Math.max(0, Math.min(500, Number(body.maxBroadcastTargets) || 0)) : current.maxBroadcastTargets,
      broadcastDelayMinMs: body.broadcastDelayMinMs !== undefined ? Math.max(500, Number(body.broadcastDelayMinMs) || 3000) : current.broadcastDelayMinMs,
      broadcastDelayMaxMs: body.broadcastDelayMaxMs !== undefined ? Math.max(1000, Number(body.broadcastDelayMaxMs) || 7000) : current.broadcastDelayMaxMs,
      enablePersonalDmReply: body.enablePersonalDmReply !== undefined ? Boolean(body.enablePersonalDmReply) : current.enablePersonalDmReply,
      dmWelcomeMessage: typeof body.dmWelcomeMessage === 'string' ? body.dmWelcomeMessage : current.dmWelcomeMessage,
      dmMenuItems: Array.isArray(body.dmMenuItems)
        ? body.dmMenuItems
          .map((m) => ({ keyword: String(m?.keyword || '').trim(), reply: String(m?.reply || '').trim() }))
          .filter((m) => m.keyword && m.reply)
        : current.dmMenuItems,
      enableDmQrisImage: body.enableDmQrisImage !== undefined ? Boolean(body.enableDmQrisImage) : current.enableDmQrisImage,
      dmQrisMenuKeyword: typeof body.dmQrisMenuKeyword === 'string' && body.dmQrisMenuKeyword.trim() !== '' ? body.dmQrisMenuKeyword.trim() : current.dmQrisMenuKeyword,
      enableZakatCalculator: body.enableZakatCalculator !== undefined ? Boolean(body.enableZakatCalculator) : current.enableZakatCalculator,
      zakatNisabRupiah: body.zakatNisabRupiah !== undefined ? Math.max(0, Number(body.zakatNisabRupiah) || 0) : current.zakatNisabRupiah,
      enableLogoutAlert: body.enableLogoutAlert !== undefined ? Boolean(body.enableLogoutAlert) : current.enableLogoutAlert,
      logoutAlertWebhookUrl: typeof body.logoutAlertWebhookUrl === 'string' ? body.logoutAlertWebhookUrl.trim() : current.logoutAlertWebhookUrl,
      enableLogoutEmail: body.enableLogoutEmail !== undefined ? Boolean(body.enableLogoutEmail) : current.enableLogoutEmail,
      logoutAlertEmailTo: typeof body.logoutAlertEmailTo === 'string' ? body.logoutAlertEmailTo.trim() : current.logoutAlertEmailTo,
      smtpHost: typeof body.smtpHost === 'string' && body.smtpHost.trim() !== '' ? body.smtpHost.trim() : current.smtpHost,
      smtpPort: Number(body.smtpPort) || current.smtpPort || 465,
      smtpUser: typeof body.smtpUser === 'string' ? body.smtpUser.trim() : current.smtpUser
    };

    if (typeof body.smtpPass === 'string' && body.smtpPass.trim() !== '') {
      nextConfig.smtpPass = body.smtpPass.trim();
    }

    const newAdminPassword = typeof body.newAdminPassword === 'string' ? body.newAdminPassword.trim() : '';
    if (newAdminPassword) {
      if (newAdminPassword.length < 4) {
        return res.status(400).json({ ok: false, error: 'Password admin minimal 4 karakter.' });
      }
      nextConfig.adminPassword = newAdminPassword;
    }

    saveConfig(nextConfig);
    addAuditLog({
      adminEmail: req.adminUser?.email,
      ip: getClientIp(req),
      action: 'UPDATE_CONFIG',
      detail: 'Memperbarui pengaturan bot'
    });

    if (newAdminPassword && !(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== '')) {
      setSessionCookie(req, res);
    }

    return res.json({ ok: true, message: 'Pengaturan berhasil disimpan.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: `Gagal menyimpan pengaturan: ${err.message}` });
  }
});

router.post('/api/bot/test-email', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    await sendTestEmail({
      logoutAlertEmailTo: body.logoutAlertEmailTo,
      smtpHost: body.smtpHost,
      smtpPort: body.smtpPort,
      smtpUser: body.smtpUser,
      smtpPass: body.smtpPass || undefined
    });
    return res.json({ ok: true, message: 'Email uji coba berhasil dikirim! Silakan cek inbox/spam.' });
  } catch (err) {
    return res.status(400).json({ ok: false, error: `Gagal kirim email: ${err.message}` });
  }
});

router.post('/api/bot/toggle-pause', requireAuth, (req, res) => {
  const current = loadConfig();
  const nextPaused = !current.autoReplyPaused;
  saveConfig({ ...current, autoReplyPaused: nextPaused });
  addAuditLog({
    adminEmail: req.adminUser?.email,
    ip: getClientIp(req),
    action: nextPaused ? 'PAUSE_BOT' : 'RESUME_BOT',
    detail: nextPaused ? 'Menjeda auto-balas' : 'Mengaktifkan auto-balas'
  });
  res.json({
    ok: true,
    autoReplyPaused: nextPaused,
    message: nextPaused ? 'Auto-balas dijeda.' : 'Auto-balas diaktifkan kembali.'
  });
});

router.get('/api/contacts', requireAuth, (req, res) => {
  res.json({
    ok: true,
    items: getContactsList()
  });
});

router.post('/api/contacts/sync', requireAuth, async (req, res) => {
  try {
    const items = await syncContactsFromWhatsApp();
    return res.json({
      ok: true,
      items,
      message: `Sinkronisasi selesai: ${items.length} kontak ditemukan.`
    });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/api/contacts/add', requireAuth, (req, res) => {
  const { name, number } = req.body || {};
  const jid = normalizeWhatsAppTarget(number);
  if (!jid || !jid.endsWith('@s.whatsapp.net')) {
    return res.status(400).json({ ok: false, error: 'Nomor WhatsApp tidak valid.' });
  }
  upsertContacts([{ id: jid, name: String(name || '').trim() }]);
  return res.json({ ok: true, message: 'Kontak berhasil disimpan.', items: getContactsList() });
});

router.post('/api/bot/cancel-broadcast', requireAuth, (req, res) => {
  const stopped = cancelBroadcast();
  res.json({
    ok: true,
    stopped,
    message: stopped ? 'Pengiriman massal sedang dibatalkan...' : 'Tidak ada pengiriman massal yang aktif.'
  });
});

router.post('/api/bot/send-message', requireAuth, async (req, res) => {
  try {
    const cfg = loadConfig();
    if (!cfg.enableManualBroadcast) {
      return res.status(403).json({ ok: false, error: 'Fitur kirim pesan manual sedang dinonaktifkan di pengaturan.' });
    }
    const { jid, targets, text, mediaDataUrl, mediaFilename } = req.body || {};

    let media = null;
    if (mediaDataUrl) {
      const m = String(mediaDataUrl).match(/^data:([^;]*);base64,(.+)$/);
      if (!m) {
        return res.status(400).json({ ok: false, error: 'Format lampiran media tidak valid.' });
      }
      const buffer = Buffer.from(m[2], 'base64');
      if (buffer.length > 3.5 * 1024 * 1024) {
        return res.status(400).json({ ok: false, error: 'Ukuran lampiran maksimal 3,5 MB.' });
      }
      media = {
        buffer,
        mime: m[1] || 'application/octet-stream',
        filename: String(mediaFilename || 'lampiran').trim()
      };
    }

    if (Array.isArray(targets)) {
      const result = await sendBulkMessages(targets, text, media);
      addAuditLog({
        adminEmail: req.adminUser?.email,
        ip: getClientIp(req),
        action: 'BROADCAST',
        detail: `Terkirim ${result.sent}/${result.total} tujuan${media ? ' (dengan lampiran)' : ''}`
      });
      const detail = result.errors && result.errors.length > 0 ? ` (${result.errors[0]})` : '';
      return res.json({
        ok: true,
        result,
        message: `Selesai: ${result.sent} pesan terkirim, ${result.failed} gagal.${detail}`
      });
    }
    await sendManualMessage(jid, text);
    return res.json({ ok: true, message: 'Pesan berhasil dikirim.' });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/api/history', requireAuth, (req, res) => {
  const cfg = loadConfig();
  res.json({
    ok: true,
    enabled: cfg.enableTransferHistory,
    items: loadHistory()
  });
});

router.get('/api/history/export', requireAuth, (req, res) => {
  const items = loadHistory();
  const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const header = ['Waktu', 'Nama Grup', 'Nama Pengirim', 'Nomor WA', 'Kategori', 'Status Verifikasi', 'Diverifikasi Oleh', 'Keterangan', 'Caption / Pesan'];
  const rows = items.map((item) =>
    [
      item.waktu,
      item.groupName,
      item.senderName,
      item.senderNumber,
      item.category || 'Umum',
      item.verified ? 'Sudah Dicatat' : 'Belum Dicek',
      item.verifiedBy || '',
      item.reason,
      item.caption
    ]
      .map(csvEscape)
      .join(',')
  );
  const csv = '\uFEFF' + [header.join(','), ...rows].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="riwayat_transfer_baznas.csv"');
  res.send(csv);
});

router.post('/api/history/toggle-verify', requireAuth, (req, res) => {
  const id = String(req.body?.id || '').trim();
  const updated = toggleHistoryVerify(id, req.adminUser?.email || 'Admin');
  if (!updated) {
    return res.status(404).json({ ok: false, error: 'Data riwayat tidak ditemukan.' });
  }
  return res.json({ ok: true, item: updated });
});

router.post('/api/history/clear', requireAuth, (req, res) => {
  clearHistory();
  addAuditLog({
    adminEmail: req.adminUser?.email,
    ip: getClientIp(req),
    action: 'CLEAR_HISTORY',
    detail: 'Menghapus seluruh riwayat bukti transfer'
  });
  res.json({ ok: true, message: 'Riwayat bukti transfer berhasil dihapus.' });
});

// Jadwal Pesan Terjadwal
router.get('/api/schedules', requireAuth, (req, res) => {
  res.json({ ok: true, items: loadSchedules() });
});

router.post('/api/schedules', requireAuth, (req, res) => {
  const { name, targets, text, scheduledAt, repeat } = req.body || {};
  if (!scheduledAt || !String(text || '').trim() || !Array.isArray(targets) || targets.length === 0) {
    return res.status(400).json({ ok: false, error: 'Nama jadwal, waktu kirim, tujuan, dan isi pesan wajib diisi.' });
  }
  const items = loadSchedules();
  const next = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: String(name || 'Pengumuman Terjadwal').trim(),
    targets,
    text: String(text).trim(),
    scheduledAt: String(scheduledAt).trim(),
    repeat: ['once', 'daily', 'weekly'].includes(repeat) ? repeat : 'once',
    enabled: true,
    lastRunKey: null,
    lastRunAt: ''
  };
  items.unshift(next);
  saveSchedules(items);
  addAuditLog({
    adminEmail: req.adminUser?.email,
    ip: getClientIp(req),
    action: 'ADD_SCHEDULE',
    detail: `Menambah jadwal "${next.name}" (${next.scheduledAt})`
  });
  return res.json({ ok: true, items, message: 'Jadwal pesan berhasil ditambahkan.' });
});

router.post('/api/schedules/toggle', requireAuth, (req, res) => {
  const id = String(req.body?.id || '').trim();
  const items = loadSchedules();
  const idx = items.findIndex((s) => s.id === id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'Jadwal tidak ditemukan.' });
  items[idx].enabled = !Boolean(items[idx].enabled);
  saveSchedules(items);
  return res.json({ ok: true, items });
});

router.post('/api/schedules/delete', requireAuth, (req, res) => {
  const id = String(req.body?.id || '').trim();
  const items = loadSchedules().filter((s) => s.id !== id);
  saveSchedules(items);
  return res.json({ ok: true, items, message: 'Jadwal dihapus.' });
});

// Audit Log & Backup/Restore
router.get('/api/audit', requireAuth, (req, res) => {
  res.json({ ok: true, items: loadAuditLogs() });
});

router.get('/api/backup/download', requireAuth, (req, res) => {
  const bundle = exportBackupBundle();
  addAuditLog({
    adminEmail: req.adminUser?.email,
    ip: getClientIp(req),
    action: 'BACKUP_DOWNLOAD',
    detail: 'Mengunduh backup konfigurasi, riwayat, kontak, dan jadwal'
  });
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="backup_bot_wa_baznas.json"');
  res.send(JSON.stringify(bundle, null, 2));
});

router.post('/api/backup/restore', requireAuth, (req, res) => {
  try {
    restoreBackupBundle(req.body?.bundle);
    addAuditLog({
      adminEmail: req.adminUser?.email,
      ip: getClientIp(req),
      action: 'BACKUP_RESTORE',
      detail: 'Memulihkan data dari file backup'
    });
    return res.json({ ok: true, message: 'Backup berhasil dipulihkan! Halaman akan dimuat ulang.' });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/api/bot/reconnect', requireAuth, async (req, res) => {
  addAuditLog({ adminEmail: req.adminUser?.email, ip: getClientIp(req), action: 'RECONNECT', detail: 'Memulai ulang koneksi WhatsApp' });
  await reconnectBot();
  res.json({ ok: true, message: 'Bot sedang menyambung ulang.' });
});

router.post('/api/bot/reset-session', requireAuth, async (req, res) => {
  addAuditLog({ adminEmail: req.adminUser?.email, ip: getClientIp(req), action: 'RESET_SESSION', detail: 'Mereset sesi QR WhatsApp' });
  await resetSession();
  res.json({ ok: true, message: 'Sesi dihapus. Silakan scan QR Code baru.' });
});

// GitHub Webhook Auto-Deploy
router.all('/webhook/deploy', (req, res) => {
  const secret = getWebhookSecret();
  const signature256 = String(req.headers['x-hub-signature-256'] || '');
  const githubEvent = String(req.headers['x-github-event'] || '');
  const manualKey = String(req.query.key || '');

  const isValidManual = manualKey !== '' && safeEqual(secret, manualKey);
  let isValidWebhook = false;

  if (signature256 && req.rawBody) {
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
    isValidWebhook = safeEqual(expected, signature256);
  }

  if (!isValidWebhook && !isValidManual) {
    return res.status(403).json({ status: 'error', message: 'Akses ditolak: Signature GitHub Webhook tidak valid.' });
  }

  if (githubEvent === 'ping') {
    return res.json({ status: 'success', message: 'Pong! Webhook Bot WA BAZNAS berhasil terhubung.' });
  }

  if (isValidWebhook && githubEvent === 'push') {
    const ref = req.body?.ref || '';
    if (ref && ref !== 'refs/heads/main') {
      return res.json({ status: 'ignored', message: `Push ke branch '${ref}' diabaikan (hanya refs/heads/main).` });
    }
  }

  runAutoDeploy();
  return res.json({
    status: 'accepted',
    message: 'Auto-deploy dimulai (git pull + restart aplikasi).'
  });
});

app.use('/wa_blass', router);
app.use('/', router);

app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`  Web Dashboard Bot WA BAZNAS aktif di port ${PORT}`);
  console.log(`  Buka di browser: http://localhost:${PORT}`);
  console.log(`====================================================`);
  startBot();
});
