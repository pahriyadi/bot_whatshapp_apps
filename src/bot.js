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

const MAX_LOGS = 100;
const MAX_HISTORY = 1000;
const lastReplyPerSender = new Map();
const groupNameCache = new Map();
const contactsCache = new Map();
const startTimeSec = Math.floor(Date.now() / 1000);

let activeSock = null;
let reconnectTimer = null;
let isShuttingDown = false;

const botState = {
  status: 'starting',
  qrDataUrl: null,
  lastUpdated: new Date().toISOString(),
  connectedAt: null,
  phoneNumber: null,
  userName: null,
  groups: [],
  logs: [],
  stats: {
    repliesSent: 0,
    startedAt: new Date().toISOString()
  }
};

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
    // Fitur 4: Kirim pesan manual dari dashboard
    enableManualBroadcast: raw.enableManualBroadcast !== undefined ? Boolean(raw.enableManualBroadcast) : true,
    // Fitur 5: Notifikasi logout (Webhook & Email)
    enableLogoutAlert: Boolean(raw.enableLogoutAlert),
    logoutAlertWebhookUrl: typeof raw.logoutAlertWebhookUrl === 'string' ? raw.logoutAlertWebhookUrl.trim() : '',
    enableLogoutEmail: Boolean(raw.enableLogoutEmail),
    logoutAlertEmailTo: typeof raw.logoutAlertEmailTo === 'string' ? raw.logoutAlertEmailTo.trim() : '',
    smtpHost: typeof raw.smtpHost === 'string' && raw.smtpHost.trim() !== '' ? raw.smtpHost.trim() : 'mail.baznassumbawa.id',
    smtpPort: Number(raw.smtpPort) || 465,
    smtpUser: typeof raw.smtpUser === 'string' ? raw.smtpUser.trim() : '',
    smtpPass: typeof raw.smtpPass === 'string' ? raw.smtpPass : ''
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

function loadHistory() {
  try {
    if (!fs.existsSync(HISTORY_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendHistory(record) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const list = loadHistory();
    list.unshift(record);
    if (list.length > MAX_HISTORY) {
      list.length = MAX_HISTORY;
    }
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(list, null, 2), 'utf8');
  } catch (err) {
    addLog('error', `Gagal menyimpan riwayat transfer: ${err.message}`);
  }
}

function clearHistory() {
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      fs.writeFileSync(HISTORY_PATH, '[]', 'utf8');
    }
    addLog('info', 'Riwayat bukti transfer dibersihkan.');
  } catch (err) {
    addLog('error', `Gagal menghapus riwayat: ${err.message}`);
  }
}

function loadSavedContacts() {
  try {
    if (!fs.existsSync(CONTACTS_PATH)) return;
    const list = JSON.parse(fs.readFileSync(CONTACTS_PATH, 'utf8'));
    if (Array.isArray(list)) {
      for (const c of list) {
        if (c && c.jid) contactsCache.set(c.jid, c);
      }
    }
  } catch {
    // ignore corrupt contacts file
  }
}

function saveContactsToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const list = Array.from(contactsCache.values()).sort((a, b) =>
      String(a.name || a.number).localeCompare(String(b.name || b.number))
    );
    fs.writeFileSync(CONTACTS_PATH, JSON.stringify(list, null, 2), 'utf8');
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
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dayNum = dayMap[map.weekday] ?? now.getDay();
  const allowedDays = Array.isArray(config.workingDays) ? config.workingDays : [1, 2, 3, 4, 5];
  if (!allowedDays.includes(dayNum)) return false;

  const currentMinutes = Number(map.hour) * 60 + Number(map.minute);
  const [sh, sm] = String(config.workingHoursStart || '08:00').split(':').map(Number);
  const [eh, em] = String(config.workingHoursEnd || '16:00').split(':').map(Number);
  const startMinutes = (sh || 0) * 60 + (sm || 0);
  const endMinutes = (eh || 0) * 60 + (em || 0);

  return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
}

function applyTemplateVariables(text, { senderName, groupName }) {
  return String(text || '')
    .replace(/\{nama\}/gi, senderName || 'Bapak/Ibu')
    .replace(/\{grup\}/gi, groupName || 'Grup');
}

function resolveReplyText(config, groupName, senderName) {
  let template = config.pesanBalasan || '';

  if (config.enableWorkingHours && !isWithinWorkingHours(config)) {
    if (config.offHoursAction === 'ignore') {
      return null;
    }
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
    if (matched) {
      template = matched.replyText;
    }
  }

  if (config.enableDynamicVariables) {
    return applyTemplateVariables(template, { senderName, groupName });
  }
  return template;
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
    auth: {
      user: smtpUser,
      pass: smtpPass
    }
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
      if (Array.isArray(contacts) && contacts.length > 0) {
        upsertContacts(contacts);
      }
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
          addLog('warn', `Koneksi terputus (kode: ${statusCode ?? 'unknown'}). Menyambung ulang dalam 3 detik...`);
          reconnectTimer = setTimeout(startBot, 3000);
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

      if (latestConfig.autoReplyPaused) {
        return;
      }

      for (const msg of messages) {
        try {
          if (!msg.message) continue;
          if (msg.key.fromMe) continue;

          const participantJid = msg.key.participantAlt || msg.key.participant || msg.key.remoteJid || '';
          if (participantJid.endsWith('@s.whatsapp.net') && msg.pushName) {
            upsertContacts([{ id: participantJid, notify: msg.pushName }]);
          }

          const remoteJid = msg.key.remoteJid || '';
          if (!remoteJid.endsWith('@g.us')) continue;

          const msgTs = Number(msg.messageTimestamp || 0);
          if (msgTs && msgTs < startTimeSec - 5) continue;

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

          const content =
            msg.message.ephemeralMessage?.message ||
            msg.message.viewOnceMessage?.message ||
            msg.message.viewOnceMessageV2?.message ||
            msg.message;

          const imageMsg = content.imageMessage;
          const docMsg = content.documentMessage;
          const textMsg = content.conversation || content.extendedTextMessage?.text || '';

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

          await sock.sendMessage(
            remoteJid,
            { text: replyText },
            { quoted: msg }
          );

          botState.stats.repliesSent += 1;
          addLog('success', `Balasan terkirim ke ${senderName} di grup "${groupName}" (${reason}).`);

          if (latestConfig.enableTransferHistory) {
            const senderNumber = senderJid.split('@')[0].split(':')[0];
            appendHistory({
              id: `${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
              timestamp: new Date(nowMs).toISOString(),
              waktu: new Date(nowMs).toLocaleString('id-ID', { timeZone: 'Asia/Makassar', hour12: false }),
              groupName,
              senderName,
              senderNumber,
              caption: (caption || textMsg || '').slice(0, 300),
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
    addLog('error', `Gagal menjalankan bot: ${err.message}. Mencoba ulang dalam 5 detik...`);
    reconnectTimer = setTimeout(startBot, 5000);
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

async function sendBulkMessages(targets, text) {
  if (!activeSock || botState.status !== 'connected') {
    throw new Error('Bot belum terhubung ke WhatsApp.');
  }
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('Isi pesan wajib diisi.');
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

  let sent = 0;
  let failed = 0;
  const errors = [];
  const delayMs = uniqueJids.length > 1 ? 1500 : 0;

  for (let i = 0; i < uniqueJids.length; i++) {
    let jid = uniqueJids[i];
    let step = 'init';
    try {
      let checkInfo = 'skipped';
      if (jid.endsWith('@s.whatsapp.net')) {
        step = 'onWhatsApp';
        try {
          const [waCheck] = await activeSock.onWhatsApp(jid);
          checkInfo = JSON.stringify(waCheck || null);
          if (waCheck && waCheck.exists === false) {
            throw new Error(`Nomor ${jid.split('@')[0]} tidak terdaftar di WhatsApp.`);
          }
          if (waCheck && waCheck.jid) {
            jid = waCheck.jid;
          }
        } catch (checkErr) {
          if (checkErr.message.includes('tidak terdaftar')) {
            throw checkErr;
          }
          checkInfo = `checkErr:${checkErr.message}`;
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

      await activeSock.sendMessage(jid, { text: personalized });
      sent += 1;
    } catch (err) {
      failed += 1;
      const pkgVer = (() => {
        try {
          return require('@whiskeysockets/baileys/package.json').version;
        } catch {
          return 'unknown';
        }
      })();
      const extra = JSON.stringify({
        step,
        jid,
        baileys: pkgVer,
        status: err?.output?.statusCode || null,
        data: err?.data || null,
        stack: String(err?.stack || '').split('\n').slice(0, 3).map((s) => s.trim())
      });
      const errMsg = `${jid.split('@')[0]}: ${err.message} | ${extra}`;
      errors.push(errMsg);
      addLog('error', `Gagal kirim ke ${errMsg}`);
    }
    if (delayMs > 0 && i < uniqueJids.length - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  addLog('success', `Kirim pesan massal selesai: ${sent} terkirim, ${failed} gagal.`);
  return { sent, failed, total: uniqueJids.length, errors };
}

async function reconnectBot() {
  clearReconnectTimer();
  addLog('info', 'Memulai ulang koneksi WhatsApp...');
  if (activeSock) {
    try {
      activeSock.end(new Error('Manual reconnect'));
    } catch {
      // ignore close errors
    }
    activeSock = null;
  }
  await startBot();
}

async function resetSession() {
  clearReconnectTimer();
  addLog('warn', 'Mereset sesi WhatsApp (auth_info) untuk scan QR ulang...');
  if (activeSock) {
    try {
      await activeSock.logout();
    } catch {
      // ignore if already disconnected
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

async function syncContactsFromWhatsApp() {
  if (!activeSock || botState.status !== 'connected') {
    throw new Error('Bot belum terhubung ke WhatsApp.');
  }

  // 1. Reset versi sync regular_high & regular_low agar WhatsApp mengirim ulang snapshot nama kontak HP
  try {
    if (activeSock.authState?.keys?.set) {
      await activeSock.authState.keys.set({
        'app-state-sync-version': {
          regular_high: null,
          regular_low: null
        }
      });
    }
    if (typeof activeSock.resyncAppState === 'function') {
      await activeSock.resyncAppState(['regular_high', 'regular_low'], true);
    }
  } catch (err) {
    addLog('warn', `Resync AppState kontak dilewati: ${err.message}`);
  }

  // 2. Ekstrak nomor anggota dari seluruh grup yang diikuti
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
    // ignore group fetch error
  }

  // Beri jeda singkat agar event contacts.upsert dari resync sempat diproses
  await new Promise((r) => setTimeout(r, 1500));
  const items = getContactsList();
  addLog('info', `Sinkronisasi kontak selesai: ${items.length} kontak tersedia.`);
  return items;
}

module.exports = {
  startBot,
  reconnectBot,
  resetSession,
  sendManualMessage,
  sendBulkMessages,
  sendTestEmail,
  syncContactsFromWhatsApp,
  getContactsList,
  upsertContacts,
  normalizeWhatsAppTarget,
  loadConfig,
  saveConfig,
  loadHistory,
  clearHistory,
  getBotState
};
