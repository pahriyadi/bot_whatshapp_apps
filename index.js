const express = require('express');
const crypto = require('crypto');
const path = require('path');
const {
  startBot,
  reconnectBot,
  resetSession,
  loadConfig,
  saveConfig,
  getBotState
} = require('./src/bot');

const app = express();
const PORT = process.env.PORT || 3000;
const COOKIE_NAME = 'baznas_session';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari

app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

function getAdminPassword() {
  if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== '') {
    return process.env.ADMIN_PASSWORD.trim();
  }
  const cfg = loadConfig();
  return cfg.adminPassword && String(cfg.adminPassword).trim() !== ''
    ? String(cfg.adminPassword).trim()
    : 'baznas123';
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

function createSessionToken() {
  const exp = Date.now() + SESSION_MAX_AGE_MS;
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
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

function setSessionCookie(req, res) {
  const token = createSessionToken();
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
  if (isAuthenticated(req)) return next();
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

// Health check publik (berguna untuk monitoring / Cron Job cPanel)
router.get('/health', (req, res) => {
  const state = getBotState();
  res.json({
    ok: true,
    botStatus: state.status,
    uptimeSeconds: Math.floor(process.uptime())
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

// Auth API
router.post('/api/login', (req, res) => {
  const password = req.body?.password || '';
  if (!safeEqual(password, getAdminPassword())) {
    return res.status(401).json({ ok: false, error: 'Password salah.' });
  }
  setSessionCookie(req, res);
  return res.json({ ok: true });
});

router.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  return res.json({ ok: true });
});

// Protected Bot & Config API
router.get('/api/status', requireAuth, (req, res) => {
  const state = getBotState();
  res.json({
    ok: true,
    status: state.status,
    qrDataUrl: state.qrDataUrl,
    lastUpdated: state.lastUpdated,
    connectedAt: state.connectedAt,
    phoneNumber: state.phoneNumber,
    userName: state.userName,
    groups: state.groups,
    logs: state.logs,
    stats: state.stats,
    uptimeSeconds: Math.floor(process.uptime())
  });
});

router.get('/api/config', requireAuth, (req, res) => {
  const cfg = loadConfig();
  res.json({
    ok: true,
    config: {
      targetGroupNames: Array.isArray(cfg.targetGroupNames) ? cfg.targetGroupNames : [],
      balasGambarTanpaCaption: Boolean(cfg.balasGambarTanpaCaption),
      balasTeksDenganKataKunci: Boolean(cfg.balasTeksDenganKataKunci),
      cooldownDetik: Number(cfg.cooldownDetik) || 15,
      kataKunci: Array.isArray(cfg.kataKunci) ? cfg.kataKunci : [],
      pesanBalasan: cfg.pesanBalasan || '',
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
      : current.targetGroupNames || [];

    const kataKunci = Array.isArray(body.kataKunci)
      ? body.kataKunci.map((s) => String(s).trim()).filter(Boolean)
      : current.kataKunci || [];

    const cooldownDetik = Math.max(1, Math.min(3600, Number(body.cooldownDetik) || 15));

    const nextConfig = {
      targetGroupNames,
      balasGambarTanpaCaption: Boolean(body.balasGambarTanpaCaption),
      balasTeksDenganKataKunci: Boolean(body.balasTeksDenganKataKunci),
      cooldownDetik,
      kataKunci,
      pesanBalasan: typeof body.pesanBalasan === 'string' ? body.pesanBalasan : current.pesanBalasan || ''
    };

    const newAdminPassword = typeof body.newAdminPassword === 'string' ? body.newAdminPassword.trim() : '';
    if (newAdminPassword) {
      if (newAdminPassword.length < 4) {
        return res.status(400).json({ ok: false, error: 'Password admin minimal 4 karakter.' });
      }
      nextConfig.adminPassword = newAdminPassword;
    } else if (current.adminPassword) {
      nextConfig.adminPassword = current.adminPassword;
    }

    saveConfig(nextConfig);

    if (newAdminPassword && !(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== '')) {
      setSessionCookie(req, res);
    }

    return res.json({ ok: true, message: 'Pengaturan berhasil disimpan.' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: `Gagal menyimpan pengaturan: ${err.message}` });
  }
});

router.post('/api/bot/reconnect', requireAuth, async (req, res) => {
  await reconnectBot();
  res.json({ ok: true, message: 'Bot sedang menyambung ulang.' });
});

router.post('/api/bot/reset-session', requireAuth, async (req, res) => {
  await resetSession();
  res.json({ ok: true, message: 'Sesi dihapus. Silakan scan QR Code baru.' });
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
