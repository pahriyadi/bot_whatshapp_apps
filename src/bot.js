const QRCode = require('qrcode');
const pino = require('pino');
const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');

let baileysMod = null;
async function getBaileys() {
  if (!baileysMod) {
    baileysMod = await import('@whiskeysockets/baileys');
  }
  return baileysMod;
}

const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const AUTH_DIR = path.join(ROOT_DIR, 'auth_info');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const CONTACTS_PATH = path.join(DATA_DIR, 'contacts.json');
const SCHEDULES_PATH = path.join(DATA_DIR, 'schedules.json');
const AUDIT_PATH = path.join(DATA_DIR, 'audit.json');

const MAX_LOGS = 100;
const MAX_HISTORY = 1000;
const MAX_AUDIT = 500;
const RECONNECT_BACKOFF_MS = [3000, 10000, 30000, 60000];

const lastReplyPerSender = new Map();
const lastDmReplyPerSender = new Map();
const groupNameCache = new Map();
const contactsCache = new Map();
const startTimeSec = Math.floor(Date.now() / 1000);

let activeSock = null;
let reconnectTimer = null;
let reconnectAttempt = 0;
let isShuttingDown = false;
let broadcastCancelRequested = false;

const botState = {
  status: 'starting',
  qrDataUrl: null,
  lastUpdated: new Date().toISOString(),
  connectedAt: null,
  phoneNumber: null,
  userName: null,
  groups: [],
  logs: [],
  broadcast: {
    running: false,
    total: 0,
    sent: 0,
    failed: 0,
    cancelled: false
  },
  stats: {
    repliesSent: 0,
    startedAt: new Date().toISOString()
  }
};

// Pembersihan berkala Map cooldown agar RAM tetap hemat
setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [k, ts] of lastReplyPerSender.entries()) {
    if (ts < cutoff) lastReplyPerSender.delete(k);
  }
  for (const [k, ts] of lastDmReplyPerSender.entries()) {
    if (ts < cutoff) lastDmReplyPerSender.delete(k);
  }
}, 10 * 60 * 1000).unref();

function addLog(level, message) {
  const entry = {
    time: new Date().toLocaleTimeString('id-ID', { hour12: false, timeZone: 'Asia/Makassar' }),
    iso: new Date().toISOString(),
    level,
    message
  };
  botState.logs.unshift(entry);
  if (botState.logs.length > MAX_LOGS) {
    botState.logs.length = MAX_LOGS;
  }
  botState.lastUpdated = entry.iso;
  console.log(`[${entry.time}] [${level.toUpperCase()}] ${message}`);
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonArray(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonFile(filePath, data) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function withConfigDefaults(raw = {}) {
  return {
    targetGroupNames: Array.isArray(raw.targetGroupNames) ? raw.targetGroupNames : [],
    balasGambarTanpaCaption: raw.balasGambarTanpaCaption !== undefined ? Boolean(raw.balasGambarTanpaCaption) : true,
    balasTeksDenganKataKunci: raw.balasTeksDenganKataKunci !== undefined ? Boolean(raw.balasTeksDenganKataKunci) : false,
    cooldownDetik: Number(raw.cooldownDetik) || 15,
    kataKunci: Array.isArray(raw.kataKunci) ? raw.kataKunci : [],
    pesanBalasan: typeof raw.pesanBalasan === 'string' ? raw.pesanBalasan : '',
    allowedEmails: Array.isArray(raw.allowedEmails) ? raw.allowedEmails : [],
    requireGoogleLogin: Boolean(raw.requireGoogleLogin),
    adminPassword: raw.adminPassword || undefined,
    // Fitur 1: Rekap riwayat transfer
    enableTransferHistory: raw.enableTransferHistory !== undefined ? Boolean(raw.enableTransferHistory) : true,
    // Fitur 2: Variabel dinamis & template per grup
    enableDynamicVariables: raw.enableDynamicVariables !== undefined ? Boolean(raw.enableDynamicVariables) : true,
    enablePerGroupTemplates: Boolean(raw.enablePerGroupTemplates),
    groupTemplates: Array.isArray(raw.groupTemplates) ? raw.groupTemplates : [],
    // Fitur 3: Jeda cepat & jam operasional
    autoReplyPaused: Boolean(raw.autoReplyPaused),
    enableWorkingHours: Boolean(raw.enableWorkingHours),
    workingHoursStart: raw.workingHoursStart || '08:00',
    workingHoursEnd: raw.workingHoursEnd || '16:00',
    workingDays: Array.isArray(raw.workingDays) ? raw.workingDays.map(Number) : [1, 2, 3, 4, 5],
    offHoursAction: raw.offHoursAction === 'ignore' ? 'ignore' : 'custom_reply',
    offHoursMessage:
      typeof raw.offHoursMessage === 'string' && raw.offHoursMessage.trim() !== ''
        ? raw.offHoursMessage
        : 'Terima kasih Bapak/Ibu *{nama}*. Pesan Anda di grup *{grup}* telah kami terima dan akan segera diproses oleh admin pada jam kerja (08.00–16.00 WITA).',
    // Fitur 4: Broadcast aman (random delay & batas batch)
    enableManualBroadcast: raw.enableManualBroadcast !== undefined ? Boolean(raw.enableManualBroadcast) : true,
    maxBroadcastTargets: raw.maxBroadcastTargets !== undefined ? Number(raw.maxBroadcastTargets) : 50,
    broadcastDelayMinMs: Number(raw.broadcastDelayMinMs) || 3000,
    broadcastDelayMaxMs: Number(raw.broadcastDelayMaxMs) || 7000,
    // Fitur 5: Notifikasi logout (Webhook & Email)
    enableLogoutAlert: Boolean(raw.enableLogoutAlert),
    logoutAlertWebhookUrl: typeof raw.logoutAlertWebhookUrl === 'string' ? raw.logoutAlertWebhookUrl.trim() : '',
    enableLogoutEmail: Boolean(raw.enableLogoutEmail),
    logoutAlertEmailTo: typeof raw.logoutAlertEmailTo === 'string' ? raw.logoutAlertEmailTo.trim() : '',
    smtpHost: typeof raw.smtpHost === 'string' && raw.smtpHost.trim() !== '' ? raw.smtpHost.trim() : 'mail.baznassumbawa.id',
    smtpPort: Number(raw.smtpPort) || 465,
    smtpUser: typeof raw.smtpUser === 'string' ? raw.smtpUser.trim() : '',
    smtpPass: typeof raw.smtpPass === 'string' ? raw.smtpPass : '',
    // Fitur Baru: Auto-balas chat pribadi (DM) dengan menu ZIS
    enablePersonalDmReply: Boolean(raw.enablePersonalDmReply),
    enableDmQrisImage: raw.enableDmQrisImage !== undefined ? Boolean(raw.enableDmQrisImage) : true,
    dmQrisMenuKeyword: typeof raw.dmQrisMenuKeyword === 'string' && raw.dmQrisMenuKeyword.trim() !== '' ? raw.dmQrisMenuKeyword.trim() : '2',
    dmQrisImageFile: typeof raw.dmQrisImageFile === 'string' ? raw.dmQrisImageFile : '',
    enableZakatCalculator: raw.enableZakatCalculator !== undefined ? Boolean(raw.enableZakatCalculator) : true,
    zakatNisabRupiah: Math.max(0, Number(raw.zakatNisabRupiah) || 0),
    dmWelcomeMessage:
      typeof raw.dmWelcomeMessage === 'string' && raw.dmWelcomeMessage.trim() !== ''
        ? raw.dmWelcomeMessage
        : "Assalamu'alaikum Warahmatullahi Wabarakatuh *{nama}*,\nSelamat datang di Layanan Informasi Digital *BAZNAS Kabupaten Sumbawa*.\n\nSilakan balas dengan mengetik *angka* di bawah ini:\n*1* - Nomor Rekening Resmi Zakat & Infak\n*2* - Pembayaran QRIS & Konfirmasi Transfer\n*3* - Alamat Kantor, Jam Layanan & Kontak\n*4* - Layanan Online & Website Resmi\n*5* - Program Unggulan BAZNAS Kab. Sumbawa",
    dmMenuItems: Array.isArray(raw.dmMenuItems) && raw.dmMenuItems.length > 0
      ? raw.dmMenuItems
      : [
          {
            keyword: '1',
            reply: "*Nomor Rekening Resmi a.n. BAZNAS Kabupaten Sumbawa:*\n\n*1. Bank NTB Syariah*\n• Zakat: `0042100208006`\n• Infak: `0042220955015`\n\n*2. BSI (Bank Syariah Indonesia)*\n• Zakat: `0497470526`\n• Infak: `0497465947`\n\n*3. Bank BRI*\n• Zakat: `183501000953534`\n\n_Setelah transfer, mohon kirimkan foto bukti transfer agar segera dicatat oleh petugas kami. Terima kasih._"
          },
          {
            keyword: '2',
            reply: "*Pembayaran via QRIS & Konfirmasi Transfer:*\n\nAnda dapat menunaikan Zakat, Infak, dan Sedekah melalui *QRIS resmi BAZNAS Kabupaten Sumbawa* yang tersedia di kantor layanan atau melalui kanal resmi https://baznassumbawa.id.\n\nSetelah bertransaksi, silakan kirimkan bukti transfer/struk ke nomor ini atau ke grup konfirmasi resmi."
          },
          {
            keyword: '3',
            reply: "*Kantor BAZNAS Kabupaten Sumbawa*\n• Alamat: Jl. Hasanuddin No. 01, Kel. Bugis, Kec. Sumbawa (Eks Kantor DPRD Lama)\n• Jam Layanan: Senin–Jumat, 08.00–16.00 WITA\n• WhatsApp Resmi: 082342569646\n• Email: baznaskab.sumbawa@baznas.go.id"
          },
          {
            keyword: '4',
            reply: "*Layanan Online BAZNAS Kabupaten Sumbawa:*\n\nKunjungi website resmi kami di:\nhttps://baznassumbawa.id\n\nUntuk konsultasi perhitungan zakat (maal/profesi/pertanian) atau pengajuan layanan mustahik, silakan tulis pertanyaan Anda di sini agar dibantu oleh admin kami."
          },
          {
            keyword: '5',
            reply: "*5 Program Unggulan BAZNAS Kabupaten Sumbawa:*\n\n*1. Sumbawa Cerdas (Pendidikan)*\nBeasiswa siswa/mahasiswa kurang mampu & bantuan perlengkapan sekolah.\n\n*2. Sumbawa Sehat (Kesehatan)*\nBantuan biaya pengobatan masyarakat prasejahtera & kasus darurat kesehatan.\n\n*3. Sumbawa Makmur (Ekonomi)*\nBantuan modal usaha UMKM, gerobak usaha, dan pemberdayaan ekonomi produktif.\n\n*4. Sumbawa Peduli (Sosial & Kemanusiaan)*\nPaket sembako, santunan masyarakat rentan, dan aksi BAZNAS Tanggap Bencana.\n\n*5. Sumbawa Taqwa (Keagamaan)*\nDukungan pembinaan keagamaan, insentif guru ngaji/marbot, dan sarana ibadah.\n\nInfo lengkap: https://baznassumbawa.id"
          }
        ]
  };
}

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return withConfigDefaults(JSON.parse(raw));
  } catch (err) {
    addLog('error', `Gagal membaca config.json: ${err.message}`);
    return withConfigDefaults({});
  }
}

function saveConfig(nextConfig) {
  const clean = withConfigDefaults(nextConfig);
  if (!clean.adminPassword) delete clean.adminPassword;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(clean, null, 2), 'utf8');
  refreshGroupTargetFlags(clean);
  addLog('info', 'Konfigurasi config.json berhasil diperbarui melalui dashboard.');
}

// --- Riwayat Transfer + Kategori ZIS + Verifikasi ---
function detectZisCategory(text) {
  const lower = String(text || '').toLowerCase();
  if (lower.includes('zakat') || lower.includes('maal') || lower.includes('fitrah') || lower.includes('profesi')) {
    return 'Zakat';
  }
  if (lower.includes('infak') || lower.includes('infaq')) {
    return 'Infak';
  }
  if (lower.includes('sedekah') || lower.includes('shodaqoh') || lower.includes('donasi')) {
    return 'Sedekah';
  }
  return 'Umum';
}

function loadHistory() {
  return readJsonArray(HISTORY_PATH);
}

function appendHistory(record) {
  try {
    const list = loadHistory();
    list.unshift(record);
    if (list.length > MAX_HISTORY) list.length = MAX_HISTORY;
    writeJsonFile(HISTORY_PATH, list);
  } catch (err) {
    addLog('error', `Gagal menyimpan riwayat transfer: ${err.message}`);
  }
}

function toggleHistoryVerify(id, adminEmail = 'Admin') {
  const list = loadHistory();
  const idx = list.findIndex((item) => item && item.id === id);
  if (idx === -1) return null;
  const nextVerified = !Boolean(list[idx].verified);
  list[idx].verified = nextVerified;
  list[idx].verifiedBy = nextVerified ? adminEmail : '';
  list[idx].verifiedAt = nextVerified
    ? new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false })
    : '';
  writeJsonFile(HISTORY_PATH, list);
  return list[idx];
}

function clearHistory() {
  try {
    writeJsonFile(HISTORY_PATH, []);
    addLog('info', 'Riwayat bukti transfer dibersihkan.');
  } catch (err) {
    addLog('error', `Gagal menghapus riwayat: ${err.message}`);
  }
}

function getTransferStats() {
  const items = loadHistory();
  const now = new Date();
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Makassar' });
  const weekAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;

  let todayCount = 0;
  let weekCount = 0;
  let verifiedCount = 0;
  const groupCounts = new Map();
  const categoryCounts = { Zakat: 0, Infak: 0, Sedekah: 0, Umum: 0 };

  for (const item of items) {
    const ts = new Date(item.timestamp || 0).getTime();
    if (!Number.isNaN(ts)) {
      const itemDate = new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Makassar' });
      if (itemDate === todayStr) todayCount += 1;
      if (ts >= weekAgoMs) weekCount += 1;
    }
    if (item.verified) verifiedCount += 1;
    const grp = item.groupName || 'Lainnya';
    groupCounts.set(grp, (groupCounts.get(grp) || 0) + 1);
    const cat = item.category || 'Umum';
    categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
  }

  const topGroups = Array.from(groupCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  return {
    total: items.length,
    todayCount,
    weekCount,
    verifiedCount,
    unverifiedCount: items.length - verifiedCount,
    categoryCounts,
    topGroups
  };
}

// --- Audit Log Multi-Admin ---
function loadAuditLogs() {
  return readJsonArray(AUDIT_PATH);
}

function addAuditLog({ adminEmail = 'system', ip = '-', action = '', detail = '' }) {
  try {
    const list = loadAuditLogs();
    list.unshift({
      waktu: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false }),
      iso: new Date().toISOString(),
      adminEmail,
      ip,
      action,
      detail
    });
    if (list.length > MAX_AUDIT) list.length = MAX_AUDIT;
    writeJsonFile(AUDIT_PATH, list);
  } catch {
    // ignore audit write errors
  }
}

// --- Backup & Restore ---
function exportBackupBundle() {
  const cfg = loadConfig();
  const safeCfg = { ...cfg };
  delete safeCfg.adminPassword;
  delete safeCfg.smtpPass;
  return {
    exportedAt: new Date().toISOString(),
    app: 'bot-wa-baznas',
    config: safeCfg,
    history: loadHistory(),
    contacts: getContactsList(),
    schedules: loadSchedules()
  };
}

function restoreBackupBundle(bundle) {
  if (!bundle || typeof bundle !== 'object' || bundle.app !== 'bot-wa-baznas') {
    throw new Error('File backup tidak valid atau bukan milik Bot WA BAZNAS.');
  }
  const currentCfg = loadConfig();
  if (bundle.config && typeof bundle.config === 'object') {
    const mergedCfg = {
      ...bundle.config,
      adminPassword: currentCfg.adminPassword,
      smtpPass: currentCfg.smtpPass
    };
    saveConfig(mergedCfg);
  }
  if (Array.isArray(bundle.history)) {
    writeJsonFile(HISTORY_PATH, bundle.history.slice(0, MAX_HISTORY));
  }
  if (Array.isArray(bundle.contacts)) {
    writeJsonFile(CONTACTS_PATH, bundle.contacts);
    contactsCache.clear();
    loadSavedContacts();
  }
  if (Array.isArray(bundle.schedules)) {
    writeJsonFile(SCHEDULES_PATH, bundle.schedules);
  }
  addLog('info', 'Backup berhasil dipulihkan (restore) melalui dashboard.');
}

// --- Kontak ---
function loadSavedContacts() {
  const list = readJsonArray(CONTACTS_PATH);
  for (const c of list) {
    if (c && c.jid) contactsCache.set(c.jid, c);
  }
}

function saveContactsToDisk() {
  try {
    const list = Array.from(contactsCache.values()).sort((a, b) =>
      String(a.name || a.number).localeCompare(String(b.name || b.number))
    );
    writeJsonFile(CONTACTS_PATH, list);
  } catch {
    // ignore write error
  }
}

function upsertContacts(contacts = []) {
  let changed = false;
  for (const c of contacts) {
    const candidate = c?.phoneNumber || c?.pnJid || c?.id || c?.jid || '';
    const jid = candidate.endsWith('@s.whatsapp.net')
      ? candidate
      : String(c?.id || '').endsWith('@s.whatsapp.net')
        ? c.id
        : '';
    if (!jid) continue;
    const number = jid.split('@')[0].split(':')[0];
    const existing = contactsCache.get(jid) || {};
    const name = c.name || c.notify || c.verifiedName || c.username || existing.name || '';
    if (existing.name !== name || !existing.jid) {
      contactsCache.set(jid, { jid, number, name });
      changed = true;
    }
  }
  if (changed) saveContactsToDisk();
}

function getContactsList() {
  if (contactsCache.size === 0) loadSavedContacts();
  return Array.from(contactsCache.values()).sort((a, b) =>
    String(a.name || a.number).localeCompare(String(b.name || b.number))
  );
}

function normalizeWhatsAppTarget(raw) {
  const val = String(raw || '').trim();
  if (!val) return null;
  if (val.endsWith('@g.us') || val.endsWith('@s.whatsapp.net') || val.endsWith('@lid')) return val;
  let digits = val.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    digits = '62' + digits;
  }
  if (digits.length < 8) return null;
  return `${digits}@s.whatsapp.net`;
}

loadSavedContacts();

// --- Jadwal Pesan (Scheduled Broadcast) ---
function loadSchedules() {
  return readJsonArray(SCHEDULES_PATH);
}

function saveSchedules(list) {
  writeJsonFile(SCHEDULES_PATH, list);
}

function getMakassarDateTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${map.hour}:${map.minute}`,
    isoMinute: `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`
  };
}

let schedulerRunning = false;
setInterval(async () => {
  if (schedulerRunning || botState.status !== 'connected') return;
  schedulerRunning = true;
  try {
    const schedules = loadSchedules();
    if (schedules.length === 0) return;

    const nowParts = getMakassarDateTimeParts();
    let changed = false;

    for (const item of schedules) {
      if (!item || !item.enabled || !item.scheduledAt) continue;
      const [schedDate, schedTime] = String(item.scheduledAt).split('T');
      if (!schedDate || !schedTime) continue;

      let isDue = false;
      if (item.repeat === 'daily') {
        isDue = nowParts.timeStr === schedTime && item.lastRunKey !== nowParts.isoMinute && nowParts.dateStr >= schedDate;
      } else if (item.repeat === 'weekly') {
        const d1 = new Date(`${schedDate}T00:00:00+08:00`).getDay();
        const d2 = new Date(`${nowParts.dateStr}T00:00:00+08:00`).getDay();
        isDue = d1 === d2 && nowParts.timeStr === schedTime && item.lastRunKey !== nowParts.isoMinute && nowParts.dateStr >= schedDate;
      } else {
        isDue = nowParts.isoMinute >= item.scheduledAt && !item.lastRunKey;
      }

      if (!isDue) continue;

      item.lastRunKey = nowParts.isoMinute;
      item.lastRunAt = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false });
      if (item.repeat === 'once') {
        item.enabled = false;
      }
      changed = true;

      try {
        addLog('info', `Menjalankan pesan terjadwal "${item.name || item.id}"...`);
        await sendBulkMessages(item.targets || [], item.text || '');
      } catch (err) {
        addLog('error', `Gagal menjalankan jadwal "${item.name || item.id}": ${err.message}`);
      }
    }

    if (changed) saveSchedules(schedules);
  } finally {
    schedulerRunning = false;
  }
}, 30 * 1000).unref();

function refreshGroupTargetFlags(config) {
  const targets = Array.isArray(config.targetGroupNames) ? config.targetGroupNames : [];
  botState.groups = botState.groups.map((g) => ({
    ...g,
    isTarget: targets.some((t) => g.subject.toLowerCase().includes(String(t).toLowerCase()))
  }));
}

function containsKeyword(text, keywords) {
  if (!text || !Array.isArray(keywords)) return false;
  const lower = text.toLowerCase();
  return keywords.some((kw) => lower.includes(String(kw).toLowerCase()));
}

function isWithinWorkingHours(config) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Makassar',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  for (const p of parts) map[p.type] = p.value;

  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dayNum = dayMap[map.weekday] ?? now.getDay();
  const allowedDays = Array.isArray(config.workingDays) ? config.workingDays : [1, 2, 3, 4, 5];
  if (!allowedDays.includes(dayNum)) return false;

  const currentMinutes = Number(map.hour) * 60 + Number(map.minute);
  const [sh, sm] = String(config.workingHoursStart || '08:00').split(':').map(Number);
  const [eh, em] = String(config.workingHoursEnd || '16:00').split(':').map(Number);
  return currentMinutes >= (sh || 0) * 60 + (sm || 0) && currentMinutes <= (eh || 0) * 60 + (em || 0);
}

function applyTemplateVariables(text, { senderName, groupName }) {
  return String(text || '')
    .replace(/\{nama\}/gi, senderName || 'Bapak/Ibu')
    .replace(/\{grup\}/gi, groupName || 'Grup');
}

function resolveReplyText(config, groupName, senderName) {
  let template = config.pesanBalasan || '';

  if (config.enableWorkingHours && !isWithinWorkingHours(config)) {
    if (config.offHoursAction === 'ignore') return null;
    template = config.offHoursMessage || template;
  } else if (config.enablePerGroupTemplates && Array.isArray(config.groupTemplates)) {
    const lowerGroup = String(groupName || '').toLowerCase();
    const matched = config.groupTemplates.find(
      (item) =>
        item &&
        item.groupKeyword &&
        item.replyText &&
        lowerGroup.includes(String(item.groupKeyword).toLowerCase())
    );
    if (matched) template = matched.replyText;
  }

  return config.enableDynamicVariables
    ? applyTemplateVariables(template, { senderName, groupName })
    : template;
}

async function sendEmailAlert(config, subject, text) {
  const smtpPass = (process.env.SMTP_PASS || config.smtpPass || '').trim();
  const smtpUser = (process.env.SMTP_USER || config.smtpUser || '').trim();
  const smtpHost = (process.env.SMTP_HOST || config.smtpHost || 'mail.baznassumbawa.id').trim();
  const smtpPort = Number(process.env.SMTP_PORT || config.smtpPort || 465);
  const to = String(config.logoutAlertEmailTo || '').trim();

  if (!to || !smtpHost || !smtpUser || !smtpPass) {
    throw new Error('Pengaturan SMTP Email (Host, User, Password, dan Email Tujuan) belum lengkap.');
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPass }
  });

  await transporter.sendMail({
    from: `"Bot WA BAZNAS" <${smtpUser}>`,
    to,
    subject,
    text
  });
}

async function sendTestEmail(overrideConfig = null) {
  const cfg = overrideConfig ? withConfigDefaults({ ...loadConfig(), ...overrideConfig }) : loadConfig();
  const waktu = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false });
  await sendEmailAlert(
    cfg,
    '[TEST] Notifikasi Email Bot WA BAZNAS',
    `Assalamu'alaikum,\n\nIni adalah email uji coba dari Dashboard Bot WA BAZNAS (${waktu} WITA).\nJika email ini masuk, berarti notifikasi otomatis saat bot logout sudah siap digunakan.`
  );
  addLog('success', `Email uji coba terkirim ke ${cfg.logoutAlertEmailTo}.`);
}

async function sendLogoutAlert(config) {
  if (config.enableLogoutAlert && config.logoutAlertWebhookUrl) {
    try {
      const payload = {
        event: 'logged_out',
        app: 'Bot WA BAZNAS',
        message: 'Sesi WhatsApp Bot BAZNAS keluar (logged out). Segera buka dashboard dan scan QR Code ulang.',
        text: '[PERINGATAN] Sesi WhatsApp Bot BAZNAS terputus (Logged Out). Silakan buka dashboard untuk scan QR ulang.',
        timestamp: new Date().toISOString()
      };
      await fetch(config.logoutAlertWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      addLog('info', 'Notifikasi alert logout terkirim ke Webhook.');
    } catch (err) {
      addLog('error', `Gagal mengirim alert logout ke Webhook: ${err.message}`);
    }
  }

  if (config.enableLogoutEmail && config.logoutAlertEmailTo) {
    try {
      const waktu = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false });
      await sendEmailAlert(
        config,
        '[PERINGATAN] Bot WA BAZNAS Logout - Perlu Scan QR Ulang',
        `Assalamu'alaikum,\n\nSesi WhatsApp Bot WA BAZNAS terputus (Logged Out) pada ${waktu} WITA.\nSilakan buka dashboard (https://baznassumbawa.id/wa_blass/) untuk melakukan scan QR Code ulang.\n\nTerima kasih.`
      );
      addLog('info', `Notifikasi alert logout terkirim ke Email ${config.logoutAlertEmailTo}.`);
    } catch (err) {
      addLog('error', `Gagal mengirim alert logout ke Email: ${err.message}`);
    }
  }
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

async function handlePersonalDmMessage(sock, msg, config, textMsg) {
  const remoteJid = msg.key.remoteJid || '';
  if (!remoteJid.endsWith('@s.whatsapp.net') && !remoteJid.endsWith('@lid')) return;

  const trimmed = String(textMsg || '').trim().toLowerCase();
  if (!trimmed) return;

  const senderName = msg.pushName || 'Bapak/Ibu';
  const menuItems = Array.isArray(config.dmMenuItems) ? config.dmMenuItems : [];
  const matchedItem = menuItems.find(
    (m) => m && m.keyword && trimmed === String(m.keyword).trim().toLowerCase()
  );

  const nowMs = Date.now();
  const prevMs = lastDmReplyPerSender.get(remoteJid) || 0;
  const displayJid = (msg.key.remoteJidAlt || remoteJid).split('@')[0];

  // 1. Kalkulator zakat: "zakat 10000000" / "zakat 10.000.000" / "zakat 10jt"
  const zakatAmount = config.enableZakatCalculator ? parseZakatCommand(trimmed) : null;
  if (zakatAmount !== null) {
    if (nowMs - prevMs < 2000) return;
    lastDmReplyPerSender.set(remoteJid, nowMs);
    await sock.sendMessage(remoteJid, { text: buildZakatReply(zakatAmount, config, senderName) }, { quoted: msg });
    addLog('info', `Kalkulator zakat (${formatRupiah(zakatAmount)}) ke ${senderName} (${displayJid}).`);
    return;
  }

  // Jika cocok menu angka (1/2/3/4/5), jeda minimal hanya 2 detik; jika pesan pembuka, jeda 5 menit
  const minCooldownMs = matchedItem ? 2000 : 5 * 60 * 1000;
  if (nowMs - prevMs < minCooldownMs) return;

  let rawReply = matchedItem ? matchedItem.reply : config.dmWelcomeMessage;
  if (!rawReply) return;
  if (!matchedItem) rawReply = appendWelcomeGuide(rawReply, config);

  const replyText = applyTemplateVariables(rawReply, { senderName, groupName: '' });
  lastDmReplyPerSender.set(remoteJid, nowMs);

  // 2. Gambar QRIS otomatis untuk menu QRIS
  const qrisPath = getQrisImagePath(config);
  const isQrisMenu =
    matchedItem &&
    config.enableDmQrisImage &&
    qrisPath &&
    String(matchedItem.keyword).trim().toLowerCase() === String(config.dmQrisMenuKeyword).trim().toLowerCase();

  if (isQrisMenu) {
    await sock.sendMessage(remoteJid, { image: fs.readFileSync(qrisPath), caption: replyText }, { quoted: msg });
  } else {
    await sock.sendMessage(remoteJid, { text: replyText }, { quoted: msg });
  }
  addLog('info', `Auto-balas DM (${matchedItem ? 'Menu ' + matchedItem.keyword + (isQrisMenu ? ' + QRIS' : '') : 'Pembuka'}) ke ${senderName} (${displayJid}).`);
}

function formatRupiah(n) {
  return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

function parseZakatCommand(text) {
  const m = String(text || '').trim().toLowerCase().match(/^zakat\s+(?:rp\.?\s*)?([\d.,]+)\s*(jt|juta|rb|ribu|k|m|miliar)?$/);
  if (!m) return null;
  const base = Number(m[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(base) || base <= 0) return null;
  const mult = { jt: 1e6, juta: 1e6, rb: 1e3, ribu: 1e3, k: 1e3, m: 1e9, miliar: 1e9 }[m[2]] || 1;
  const amount = base * mult;
  return amount > 0 && amount < 1e15 ? amount : null;
}

function buildZakatReply(amount, config, senderName) {
  const zakat = amount * 0.025;
  const nisab = Number(config.zakatNisabRupiah) || 0;
  const lines = [
    '*Kalkulator Zakat BAZNAS Kabupaten Sumbawa*',
    '',
    `Bapak/Ibu *${senderName}*, berikut perhitungannya:`,
    `• Harta / penghasilan: *${formatRupiah(amount)}*`,
    `• Zakat (2,5%): *${formatRupiah(zakat)}*`
  ];
  if (nisab > 0) {
    lines.push('');
    lines.push(
      amount >= nisab
        ? `Harta Anda telah mencapai nisab (${formatRupiah(nisab)}), sehingga *wajib zakat*.`
        : `Harta Anda belum mencapai nisab (${formatRupiah(nisab)}). Zakat belum wajib, namun Anda tetap dapat berinfak/bersedekah.`
    );
  }
  lines.push('');
  lines.push('_Perhitungan ini bersifat perkiraan (zakat maal/penghasilan 2,5%). Untuk konsultasi lebih lanjut, silakan hubungi admin kami._');
  lines.push('');
  lines.push('Ketik *1* untuk melihat nomor rekening resmi, atau *2* untuk pembayaran via QRIS.');
  return lines.join('\n');
}

function appendWelcomeGuide(text, config) {
  if (!config.enableZakatCalculator) return text;
  if (/zakat\s+10/i.test(text)) return text;
  return `${text}\n\n*Kalkulator Zakat:*\nKetik *zakat* diikuti nominal harta/penghasilan Anda.\nContoh: *zakat 10000000* atau *zakat 10jt*`;
}

function getQrisImagePath(config) {
  const file = path.basename(String(config.dmQrisImageFile || ''));
  if (!file) return null;
  const full = path.join(DATA_DIR, file);
  return fs.existsSync(full) ? full : null;
}

async function startBot() {
  if (isShuttingDown) return;
  clearReconnectTimer();

  botState.status = 'starting';
  botState.lastUpdated = new Date().toISOString();

  try {
    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }

    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      fetchLatestBaileysVersion
    } = await getBaileys();

    const config = loadConfig();
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      syncFullHistory: true,
      browser: ['Bot WA BAZNAS', 'Chrome', '1.0.0']
    });

    activeSock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('contacts.upsert', (contacts) => upsertContacts(contacts));
    sock.ev.on('contacts.update', (updates) => upsertContacts(updates));
    sock.ev.on('messaging-history.set', ({ contacts }) => {
      if (Array.isArray(contacts) && contacts.length > 0) upsertContacts(contacts);
    });

    sock.ev.on('connection.update', async (update) => {
      if (activeSock !== sock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          botState.qrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
          botState.status = 'qr';
          botState.lastUpdated = new Date().toISOString();
          addLog('info', 'QR Code baru tersedia. Silakan scan melalui halaman dashboard.');
        } catch (err) {
          addLog('error', `Gagal membuat QR Code: ${err.message}`);
        }
      }

      if (connection === 'open') {
        reconnectAttempt = 0;
        botState.status = 'connected';
        botState.qrDataUrl = null;
        botState.connectedAt = new Date().toISOString();
        botState.phoneNumber = sock.user?.id ? sock.user.id.split(':')[0] : null;
        botState.userName = sock.user?.name || 'WhatsApp';
        addLog('success', `Bot terhubung sebagai ${botState.userName} (${botState.phoneNumber || '-'}).`);

        try {
          const latestConfig = loadConfig();
          const groups = await sock.groupFetchAllParticipating();
          const groupList = [];
          const groupContacts = [];
          for (const [jid, meta] of Object.entries(groups)) {
            const subject = meta.subject || '';
            groupNameCache.set(jid, subject);
            const isTarget = (latestConfig.targetGroupNames || []).some((t) =>
              subject.toLowerCase().includes(String(t).toLowerCase())
            );
            groupList.push({ jid, subject, isTarget });
            if (Array.isArray(meta.participants)) {
              for (const p of meta.participants) {
                groupContacts.push({ id: p.id, phoneNumber: p.phoneNumber, name: p.name || '' });
              }
            }
          }
          if (groupContacts.length > 0) upsertContacts(groupContacts);
          groupList.sort((a, b) => Number(b.isTarget) - Number(a.isTarget) || a.subject.localeCompare(b.subject));
          botState.groups = groupList;
          addLog('info', `Terdeteksi ${groupList.length} grup WhatsApp & ${contactsCache.size} kontak.`);
        } catch {
          addLog('warn', 'Menunggu pesan masuk untuk mendeteksi daftar grup.');
        }
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut && !isShuttingDown;
        botState.qrDataUrl = null;

        if (shouldReconnect) {
          botState.status = 'disconnected';
          const delayMs = RECONNECT_BACKOFF_MS[Math.min(reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1)];
          reconnectAttempt += 1;
          addLog('warn', `Koneksi terputus (kode: ${statusCode ?? 'unknown'}). Menyambung ulang dalam ${delayMs / 1000} detik...`);
          reconnectTimer = setTimeout(startBot, delayMs);
        } else {
          botState.status = 'logged_out';
          botState.phoneNumber = null;
          botState.userName = null;
          addLog('error', 'Sesi WhatsApp keluar (logged out). Gunakan tombol Reset Sesi di dashboard untuk scan QR ulang.');
          await sendLogoutAlert(loadConfig());
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      const latestConfig = loadConfig();

      if (latestConfig.autoReplyPaused) return;

      for (const msg of messages) {
        try {
          if (!msg.message) continue;
          if (msg.key.fromMe) continue;

          const participantJid = msg.key.participantAlt || msg.key.participant || msg.key.remoteJid || '';
          if (participantJid.endsWith('@s.whatsapp.net') && msg.pushName) {
            upsertContacts([{ id: participantJid, notify: msg.pushName }]);
          }

          const remoteJid = msg.key.remoteJid || '';
          const msgTs = Number(msg.messageTimestamp || 0);
          if (msgTs && msgTs < startTimeSec - 5) continue;

          const content =
            msg.message.ephemeralMessage?.message ||
            msg.message.viewOnceMessage?.message ||
            msg.message.viewOnceMessageV2?.message ||
            msg.message;

          const textMsg = content.conversation || content.extendedTextMessage?.text || '';

          // Chat Pribadi (DM) jika diaktifkan (mendukung @s.whatsapp.net maupun @lid di Baileys v7)
          if (remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid')) {
            if (latestConfig.enablePersonalDmReply) {
              await handlePersonalDmMessage(sock, msg, latestConfig, textMsg);
            }
            continue;
          }

          if (!remoteJid.endsWith('@g.us')) continue;

          let groupName = groupNameCache.get(remoteJid);
          if (!groupName) {
            try {
              const meta = await sock.groupMetadata(remoteJid);
              groupName = meta.subject || '';
              groupNameCache.set(remoteJid, groupName);
            } catch {
              groupName = '';
            }
          }

          const isTargetGroup = (latestConfig.targetGroupNames || []).some((t) =>
            groupName.toLowerCase().includes(String(t).toLowerCase())
          );
          if (!isTargetGroup) continue;

          const imageMsg = content.imageMessage;
          const docMsg = content.documentMessage;
          const caption = imageMsg?.caption || docMsg?.caption || '';
          const isMedia = Boolean(imageMsg || docMsg);

          let shouldReply = false;
          let reason = '';

          if (isMedia) {
            if (caption.trim() === '' && latestConfig.balasGambarTanpaCaption) {
              shouldReply = true;
              reason = 'Gambar/dokumen tanpa caption';
            } else if (containsKeyword(caption, latestConfig.kataKunci)) {
              shouldReply = true;
              reason = 'Gambar/dokumen dengan kata kunci';
            }
          } else if (latestConfig.balasTeksDenganKataKunci && containsKeyword(textMsg, latestConfig.kataKunci)) {
            shouldReply = true;
            reason = 'Pesan teks dengan kata kunci';
          }

          if (!shouldReply) continue;

          const senderJid = msg.key.participant || remoteJid;
          const cooldownKey = `${remoteJid}:${senderJid}`;
          const nowMs = Date.now();
          const prevMs = lastReplyPerSender.get(cooldownKey) || 0;
          const cooldownMs = (Number(latestConfig.cooldownDetik) || 15) * 1000;

          if (nowMs - prevMs < cooldownMs) {
            addLog('info', `Skip cooldown untuk pengirim di grup "${groupName}".`);
            continue;
          }

          const senderName = msg.pushName || 'Bapak/Ibu';
          const replyText = resolveReplyText(latestConfig, groupName, senderName);
          if (!replyText) {
            addLog('info', `Di luar jam operasional (mode abaikan) di grup "${groupName}".`);
            continue;
          }

          lastReplyPerSender.set(cooldownKey, nowMs);

          await sock.sendMessage(remoteJid, { text: replyText }, { quoted: msg });

          botState.stats.repliesSent += 1;
          addLog('success', `Balasan terkirim ke ${senderName} di grup "${groupName}" (${reason}).`);

          if (latestConfig.enableTransferHistory) {
            const senderNumber = (msg.key.participantAlt || senderJid).split('@')[0].split(':')[0];
            const rawText = caption || textMsg || '';
            appendHistory({
              id: `${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
              timestamp: new Date(nowMs).toISOString(),
              waktu: new Date(nowMs).toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false }),
              groupName,
              senderName,
              senderNumber,
              category: detectZisCategory(rawText),
              verified: false,
              verifiedBy: '',
              verifiedAt: '',
              caption: rawText.slice(0, 300),
              reason
            });
          }
        } catch (err) {
          addLog('error', `Gagal memproses pesan: ${err.message}`);
        }
      }
    });
  } catch (err) {
    botState.status = 'disconnected';
    const delayMs = RECONNECT_BACKOFF_MS[Math.min(reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1)];
    reconnectAttempt += 1;
    addLog('error', `Gagal menjalankan bot: ${err.message}. Mencoba ulang dalam ${delayMs / 1000} detik...`);
    reconnectTimer = setTimeout(startBot, delayMs);
  }
}

async function sendManualMessage(jid, text) {
  if (!activeSock || botState.status !== 'connected') {
    throw new Error('Bot belum terhubung ke WhatsApp.');
  }
  const cleanJid = normalizeWhatsAppTarget(jid);
  const cleanText = String(text || '').trim();
  if (!cleanJid || !cleanText) {
    throw new Error('Tujuan dan isi pesan wajib diisi.');
  }
  await activeSock.sendMessage(cleanJid, { text: cleanText });
  const groupName = groupNameCache.get(cleanJid) || cleanJid.split('@')[0];
  addLog('success', `Pesan manual terkirim ke "${groupName}".`);
}

function cancelBroadcast() {
  if (!botState.broadcast.running) return false;
  broadcastCancelRequested = true;
  addLog('warn', 'Permintaan pembatalan broadcast diterima...');
  return true;
}

async function sendBulkMessages(targets, text, media = null) {
  if (!activeSock || botState.status !== 'connected') {
    throw new Error('Bot belum terhubung ke WhatsApp.');
  }
  if (botState.broadcast.running) {
    throw new Error('Pengiriman massal lain sedang berjalan. Tunggu selesai atau batalkan terlebih dahulu.');
  }

  const cleanText = String(text || '').trim();
  if (!cleanText && !media) {
    throw new Error('Isi pesan atau lampiran wajib diisi.');
  }

  const uniqueJids = [];
  const seen = new Set();
  for (const raw of Array.isArray(targets) ? targets : []) {
    const jid = normalizeWhatsAppTarget(raw);
    if (jid && !seen.has(jid)) {
      seen.add(jid);
      uniqueJids.push(jid);
    }
  }

  if (uniqueJids.length === 0) {
    throw new Error('Pilih minimal 1 grup, kontak, atau masukkan nomor HP yang valid.');
  }

  const cfg = loadConfig();
  const maxTargets = Number(cfg.maxBroadcastTargets) || 0;
  if (maxTargets > 0 && uniqueJids.length > maxTargets) {
    throw new Error(`Jumlah penerima (${uniqueJids.length}) melebihi batas aman per sesi (${maxTargets}). Kurangi penerima atau ubah batas di Pengaturan.`);
  }

  const minDelay = Math.max(500, Number(cfg.broadcastDelayMinMs) || 3000);
  const maxDelay = Math.max(minDelay, Number(cfg.broadcastDelayMaxMs) || 7000);

  broadcastCancelRequested = false;
  botState.broadcast = {
    running: true,
    total: uniqueJids.length,
    sent: 0,
    failed: 0,
    cancelled: false
  };

  const errors = [];

  try {
    for (let i = 0; i < uniqueJids.length; i++) {
      if (broadcastCancelRequested) {
        botState.broadcast.cancelled = true;
        addLog('warn', `Broadcast dibatalkan pada pesan ke-${i + 1} dari ${uniqueJids.length}.`);
        break;
      }

      let jid = uniqueJids[i];
      let step = 'init';
      try {
        if (jid.endsWith('@s.whatsapp.net')) {
          step = 'onWhatsApp';
          try {
            const [waCheck] = await activeSock.onWhatsApp(jid);
            if (waCheck && waCheck.exists === false) {
              throw new Error(`Nomor ${jid.split('@')[0]} tidak terdaftar di WhatsApp.`);
            }
            if (waCheck && waCheck.jid) jid = waCheck.jid;
          } catch (checkErr) {
            if (checkErr.message.includes('tidak terdaftar')) throw checkErr;
          }
        }

        step = 'sendMessage';
        const contact = contactsCache.get(jid);
        const targetName = jid.endsWith('@g.us')
          ? groupNameCache.get(jid) || jid
          : contact?.name || jid.split('@')[0];

        const personalized = cleanText
          .replace(/\{nama\}/gi, targetName)
          .replace(/\{grup\}/gi, jid.endsWith('@g.us') ? targetName : '');

        if (media && media.buffer) {
          if (String(media.mime || '').startsWith('image/')) {
            await activeSock.sendMessage(jid, { image: media.buffer, caption: personalized });
          } else {
            await activeSock.sendMessage(jid, {
              document: media.buffer,
              mimetype: media.mime || 'application/octet-stream',
              fileName: media.filename || 'lampiran.pdf',
              caption: personalized
            });
          }
        } else {
          await activeSock.sendMessage(jid, { text: personalized });
        }

        botState.broadcast.sent += 1;
      } catch (err) {
        botState.broadcast.failed += 1;
        const errMsg = `${jid.split('@')[0]}: ${err.message} (step: ${step})`;
        errors.push(errMsg);
        addLog('error', `Gagal kirim ke ${errMsg}`);
      }

      if (uniqueJids.length > 1 && i < uniqueJids.length - 1 && !broadcastCancelRequested) {
        const waitMs = Math.floor(minDelay + Math.random() * (maxDelay - minDelay));
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  } finally {
    botState.broadcast.running = false;
  }

  addLog(
    'success',
    `Kirim pesan massal selesai: ${botState.broadcast.sent} terkirim, ${botState.broadcast.failed} gagal${botState.broadcast.cancelled ? ' (dibatalkan)' : ''}.`
  );
  return { ...botState.broadcast, errors };
}

async function syncContactsFromWhatsApp() {
  if (!activeSock || botState.status !== 'connected') {
    throw new Error('Bot belum terhubung ke WhatsApp.');
  }

  try {
    if (activeSock.authState?.keys?.set) {
      await activeSock.authState.keys.set({
        'app-state-sync-version': { regular_high: null, regular_low: null }
      });
    }
    if (typeof activeSock.resyncAppState === 'function') {
      await activeSock.resyncAppState(['regular_high', 'regular_low'], true);
    }
  } catch (err) {
    addLog('warn', `Resync AppState kontak dilewati: ${err.message}`);
  }

  try {
    const groups = await activeSock.groupFetchAllParticipating();
    const extracted = [];
    for (const meta of Object.values(groups)) {
      if (Array.isArray(meta.participants)) {
        for (const p of meta.participants) {
          extracted.push({ id: p.id, phoneNumber: p.phoneNumber, name: p.name || '' });
        }
      }
    }
    if (extracted.length > 0) upsertContacts(extracted);
  } catch {
    // ignore
  }

  await new Promise((r) => setTimeout(r, 1500));
  const items = getContactsList();
  addLog('info', `Sinkronisasi kontak selesai: ${items.length} kontak tersedia.`);
  return items;
}

async function reconnectBot() {
  clearReconnectTimer();
  reconnectAttempt = 0;
  addLog('info', 'Memulai ulang koneksi WhatsApp...');
  if (activeSock) {
    try {
      activeSock.end(new Error('Manual reconnect'));
    } catch {
      // ignore
    }
    activeSock = null;
  }
  await startBot();
}

async function resetSession() {
  clearReconnectTimer();
  reconnectAttempt = 0;
  addLog('warn', 'Mereset sesi WhatsApp (auth_info) untuk scan QR ulang...');
  if (activeSock) {
    try {
      await activeSock.logout();
    } catch {
      // ignore
    }
    try {
      activeSock.end(new Error('Session reset'));
    } catch {
      // ignore
    }
    activeSock = null;
  }

  if (fs.existsSync(AUTH_DIR)) {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  }
  botState.groups = [];
  botState.phoneNumber = null;
  botState.userName = null;
  botState.connectedAt = null;
  botState.qrDataUrl = null;
  await startBot();
}

function getBotState() {
  return botState;
}

module.exports = {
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
};
