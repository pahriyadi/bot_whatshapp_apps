const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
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
app.use(
  express.json({
    limit: '1mb',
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

// Auth API & Google OAuth
router.get('/api/auth-info', (req, res) => {
  const googleCfg = getGoogleConfig();
  res.json({
    ok: true,
    googleEnabled: googleCfg.enabled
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
    return res.redirect(`${basePath}/`);
  } catch (err) {
    return loginFail(`Terjadi kesalahan saat login Google: ${err.message}`);
  }
});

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
      allowedEmails: Array.isArray(cfg.allowedEmails) ? cfg.allowedEmails : [],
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
      : current.targetGroupNames || [];

    const kataKunci = Array.isArray(body.kataKunci)
      ? body.kataKunci.map((s) => String(s).trim()).filter(Boolean)
      : current.kataKunci || [];

    const cooldownDetik = Math.max(1, Math.min(3600, Number(body.cooldownDetik) || 15));

    const allowedEmails = Array.isArray(body.allowedEmails)
      ? body.allowedEmails.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : current.allowedEmails || [];

    const nextConfig = {
      targetGroupNames,
      balasGambarTanpaCaption: Boolean(body.balasGambarTanpaCaption),
      balasTeksDenganKataKunci: Boolean(body.balasTeksDenganKataKunci),
      cooldownDetik,
      kataKunci,
      pesanBalasan: typeof body.pesanBalasan === 'string' ? body.pesanBalasan : current.pesanBalasan || '',
      allowedEmails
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
