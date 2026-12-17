const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const AUTH_DIR = path.join(ROOT_DIR, 'auth_info');

const MAX_LOGS = 100;
const lastReplyPerSender = new Map();
const groupNameCache = new Map();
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
    time: new Date().toLocaleTimeString('id-ID', { hour12: false }),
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

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    addLog('error', `Gagal membaca config.json: ${err.message}`);
    return {
      targetGroupNames: [],
      balasGambarTanpaCaption: true,
      balasTeksDenganKataKunci: false,
      cooldownDetik: 15,
      kataKunci: [],
      pesanBalasan: ''
    };
  }
}

function saveConfig(nextConfig) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(nextConfig, null, 2), 'utf8');
  refreshGroupTargetFlags(nextConfig);
  addLog('info', 'Konfigurasi config.json berhasil diperbarui melalui dashboard.');
}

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

    const config = loadConfig();
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['Bot WA BAZNAS', 'Chrome', '1.0.0']
    });

    activeSock = sock;

    sock.ev.on('creds.update', saveCreds);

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
          for (const [jid, meta] of Object.entries(groups)) {
            const subject = meta.subject || '';
            groupNameCache.set(jid, subject);
            const isTarget = (latestConfig.targetGroupNames || []).some((t) =>
              subject.toLowerCase().includes(String(t).toLowerCase())
            );
            groupList.push({ jid, subject, isTarget });
          }
          groupList.sort((a, b) => Number(b.isTarget) - Number(a.isTarget) || a.subject.localeCompare(b.subject));
          botState.groups = groupList;
          addLog('info', `Terdeteksi ${groupList.length} grup WhatsApp.`);
        } catch (e) {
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
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      const latestConfig = loadConfig();

      for (const msg of messages) {
        try {
          if (!msg.message) continue;
          if (msg.key.fromMe) continue;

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

          const sender = msg.key.participant || remoteJid;
          const cooldownKey = `${remoteJid}:${sender}`;
          const nowMs = Date.now();
          const prevMs = lastReplyPerSender.get(cooldownKey) || 0;
          const cooldownMs = (Number(latestConfig.cooldownDetik) || 15) * 1000;

          if (nowMs - prevMs < cooldownMs) {
            addLog('info', `Skip cooldown untuk pengirim di grup "${groupName}".`);
            continue;
          }

          lastReplyPerSender.set(cooldownKey, nowMs);

          await sock.sendMessage(
            remoteJid,
            { text: latestConfig.pesanBalasan },
            { quoted: msg }
          );

          botState.stats.repliesSent += 1;
          addLog('success', `Balasan terkirim di grup "${groupName}" (${reason}).`);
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

module.exports = {
  startBot,
  reconnectBot,
  resetSession,
  loadConfig,
  saveConfig,
  getBotState
};
