const API_BASE = window.location.pathname.startsWith('/wa_blass') ? '/wa_blass/' : '/';

const sidebar = document.getElementById('sidebar');
const mobileMenuBtn = document.getElementById('mobileMenuBtn');
const pageTitle = document.getElementById('pageTitle');
const navItems = Array.from(document.querySelectorAll('.nav-item'));
const tabPanels = Array.from(document.querySelectorAll('.tab-panel'));
const navRiwayat = document.getElementById('navRiwayat');
const navBroadcast = document.getElementById('navBroadcast');
const exportCsvLink = document.getElementById('exportCsvLink');
if (exportCsvLink) exportCsvLink.href = `${API_BASE}api/history/export`;
const downloadBackupLink = document.getElementById('downloadBackupLink');
if (downloadBackupLink) downloadBackupLink.href = `${API_BASE}api/backup/download`;

const statusBadge = document.getElementById('statusBadge');
const pauseBadge = document.getElementById('pauseBadge');
const pauseToggleBtn = document.getElementById('pauseToggleBtn');
const qrBox = document.getElementById('qrBox');
const waAccount = document.getElementById('waAccount');
const repliesCount = document.getElementById('repliesCount');
const uptimeText = document.getElementById('uptimeText');
const groupCount = document.getElementById('groupCount');
const groupList = document.getElementById('groupList');
const logBox = document.getElementById('logBox');
const groupSearchInput = document.getElementById('groupSearchInput');
const targetGroupChecklist = document.getElementById('targetGroupChecklist');
const targetGroupNamesInput = document.getElementById('targetGroupNames');

const broadcastSection = document.getElementById('broadcastSection');
const broadcastForm = document.getElementById('broadcastForm');
const broadcastGroupSearch = document.getElementById('broadcastGroupSearch');
const broadcastGroupChecklist = document.getElementById('broadcastGroupChecklist');
const broadcastContactSearch = document.getElementById('broadcastContactSearch');
const broadcastContactChecklist = document.getElementById('broadcastContactChecklist');
const broadcastManualNumbers = document.getElementById('broadcastManualNumbers');
const broadcastCountBadge = document.getElementById('broadcastCountBadge');
const refreshContactsBtn = document.getElementById('refreshContactsBtn');
const newContactName = document.getElementById('newContactName');
const newContactNumber = document.getElementById('newContactNumber');
const addContactBtn = document.getElementById('addContactBtn');
const broadcastText = document.getElementById('broadcastText');
const broadcastMediaInput = document.getElementById('broadcastMediaInput');
const cancelBroadcastBtn = document.getElementById('cancelBroadcastBtn');
const broadcastAlert = document.getElementById('broadcastAlert');
const broadcastBtn = document.getElementById('broadcastBtn');

const addDmMenuBtn = document.getElementById('addDmMenuBtn');
const dmMenuList = document.getElementById('dmMenuList');

const scheduleNameInput = document.getElementById('scheduleName');
const scheduleAtInput = document.getElementById('scheduleAt');
const scheduleRepeatSelect = document.getElementById('scheduleRepeat');
const saveScheduleBtn = document.getElementById('saveScheduleBtn');
const scheduleList = document.getElementById('scheduleList');

const restoreFileInput = document.getElementById('restoreFileInput');
const restoreBackupBtn = document.getElementById('restoreBackupBtn');
const backupAlert = document.getElementById('backupAlert');
const auditTableBody = document.getElementById('auditTableBody');
const refreshAuditBtn = document.getElementById('refreshAuditBtn');

const historyCard = document.getElementById('historyCard');
const historyTableBody = document.getElementById('historyTableBody');
const historySearchInput = document.getElementById('historySearchInput');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

const addTemplateBtn = document.getElementById('addTemplateBtn');
const groupTemplatesList = document.getElementById('groupTemplatesList');

let latestGroups = [];
let lastGroupsSignature = '';
let latestHistory = [];
let latestContacts = [];
const selectedBroadcastJids = new Set();

const configForm = document.getElementById('configForm');
const configAlert = document.getElementById('configAlert');
const saveConfigBtns = Array.from(document.querySelectorAll('.save-config-btn'));
const reconnectBtn = document.getElementById('reconnectBtn');
const resetBtn = document.getElementById('resetBtn');
const logoutBtn = document.getElementById('logoutBtn');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatUptime(sec) {
  const s = Number(sec) || 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `Uptime ${h}j ${m}m`;
  if (m > 0) return `Uptime ${m}m ${rem}d`;
  return `Uptime ${rem}d`;
}

async function apiFetch(path, options = {}) {
  const url = path.startsWith('/') ? path : `${API_BASE}${path}`;
  const res = await fetch(url, options);
  if (res.status === 401) {
    window.location.href = `${API_BASE}login.html`;
    throw new Error('Unauthorized');
  }
  const rawText = await res.text();
  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error('Server sedang restart atau mengembalikan halaman HTML. Silakan muat ulang halaman.');
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Terjadi kesalahan pada server.');
  }
  return data;
}

function switchTab(tabId) {
  tabPanels.forEach((p) => p.classList.toggle('active', p.id === tabId));
  navItems.forEach((btn) => {
    const isActive = btn.dataset.tab === tabId;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      pageTitle.textContent = btn.textContent.trim();
    }
  });
  sidebar.classList.remove('open');
}

navItems.forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

mobileMenuBtn.addEventListener('click', () => {
  sidebar.classList.toggle('open');
});

function renderStatus(data) {
  const map = {
    connected: { text: 'Terhubung', cls: 'badge badge-success' },
    qr: { text: 'Menunggu Scan QR', cls: 'badge badge-warn' },
    starting: { text: 'Memulai...', cls: 'badge badge-info' },
    disconnected: { text: 'Terputus (Reconnect)', cls: 'badge badge-warn' },
    logged_out: { text: 'Logged Out', cls: 'badge badge-danger' }
  };
  const info = map[data.status] || { text: data.status, cls: 'badge badge-info' };
  statusBadge.textContent = info.text;
  statusBadge.className = info.cls;

  const isPaused = Boolean(data.autoReplyPaused);
  pauseBadge.style.display = isPaused ? 'inline-flex' : 'none';
  pauseToggleBtn.textContent = isPaused ? 'Aktifkan Auto-Balas' : 'Jeda Auto-Balas';
  pauseToggleBtn.className = isPaused ? 'btn btn-primary' : 'btn btn-warn';

  navBroadcast.style.display = data.enableManualBroadcast === false ? 'none' : 'flex';
  navRiwayat.style.display = data.enableTransferHistory === false ? 'none' : 'flex';

  if (data.version) {
    const vText = `v${data.version}`;
    const vBadge = document.getElementById('appVersionBadge');
    const cvBadge = document.getElementById('changelogVersionBadge');
    const ccBadge = document.getElementById('changelogCommitBadge');
    if (vBadge) vBadge.textContent = vText;
    if (cvBadge) cvBadge.textContent = vText;
    if (ccBadge) ccBadge.textContent = `commit: ${data.commit || '-'}`;
  }

  uptimeText.textContent = formatUptime(data.uptimeSeconds);
  repliesCount.textContent = String(data.stats?.repliesSent ?? 0);

  if (data.transferStats) {
    document.getElementById('statToday').textContent = String(data.transferStats.todayCount ?? 0);
    document.getElementById('statUnverified').textContent = String(data.transferStats.unverifiedCount ?? 0);
    document.getElementById('histTotal').textContent = String(data.transferStats.total ?? 0);
    document.getElementById('histWeek').textContent = String(data.transferStats.weekCount ?? 0);
    document.getElementById('histVerified').textContent = String(data.transferStats.verifiedCount ?? 0);
    document.getElementById('histUnverified').textContent = String(data.transferStats.unverifiedCount ?? 0);
  }

  if (data.broadcast && data.broadcast.running) {
    cancelBroadcastBtn.style.display = 'inline-flex';
    broadcastCountBadge.textContent = `Mengirim ${data.broadcast.sent}/${data.broadcast.total}...`;
  } else {
    cancelBroadcastBtn.style.display = 'none';
  }

  if (data.phoneNumber) {
    waAccount.textContent = `${data.userName || 'WhatsApp'} (${data.phoneNumber})`;
  } else {
    waAccount.textContent = '-';
  }

  if (data.status === 'qr' && data.qrDataUrl) {
    qrBox.innerHTML = `
      <img src="${data.qrDataUrl}" alt="QR Code WhatsApp" />
      <p style="margin: 12px 0 4px; font-weight: 600;">Scan QR Code ini di WhatsApp HP</p>
      <p class="brand-sub">Buka WhatsApp &rarr; Titik 3 &rarr; Perangkat Tertaut &rarr; Tautkan Perangkat</p>
    `;
  } else if (data.status === 'connected') {
    qrBox.innerHTML = `
      <span class="badge badge-success" style="font-size: 0.92rem; padding: 8px 14px;">WhatsApp Aktif &amp; Memantau Grup</span>
      <p class="brand-sub" style="margin-top: 10px;">Bot siap membalas otomatis di grup target.</p>
    `;
  } else if (data.status === 'logged_out') {
    qrBox.innerHTML = `
      <span class="badge badge-danger" style="font-size: 0.9rem; padding: 8px 14px;">Sesi Keluar</span>
      <p class="brand-sub" style="margin-top: 10px;">Klik tombol <strong>Reset Sesi QR</strong> di atas untuk memunculkan QR Code baru.</p>
    `;
  } else {
    qrBox.innerHTML = `<p class="brand-sub">Menghubungkan ke server WhatsApp...</p>`;
  }

  const groups = Array.isArray(data.groups) ? data.groups : [];
  latestGroups = groups;
  const sig = groups.map((g) => `${g.jid}:${g.subject}`).join('|');
  if (sig !== lastGroupsSignature) {
    lastGroupsSignature = sig;
    renderTargetGroupChecklist();
    renderBroadcastGroupOptions();
  }

  groupCount.textContent = `${groups.length} grup`;
  if (groups.length === 0) {
    groupList.innerHTML = `<div class="group-row"><span class="brand-sub">Belum ada grup terdeteksi.</span></div>`;
  } else {
    groupList.innerHTML = groups
      .map(
        (g) => `
        <div class="group-row">
          <span>${escapeHtml(g.subject || '(Tanpa Nama)')}</span>
          ${g.isTarget
            ? '<span class="badge badge-success">TARGET AKTIF</span>'
            : '<span class="brand-sub">Bukan target</span>'
          }
        </div>
      `
      )
      .join('');
  }

  const logs = Array.isArray(data.logs) ? data.logs : [];
  if (logs.length === 0) {
    logBox.innerHTML = `<div class="log-line">Belum ada aktivitas.</div>`;
  } else {
    logBox.innerHTML = logs
      .map(
        (l) => `
        <div class="log-line log-${escapeHtml(l.level || 'info')}">
          <span class="log-time">[${escapeHtml(l.time)}]</span>${escapeHtml(l.message)}
        </div>
      `
      )
      .join('');
  }
}

function updateBroadcastCount() {
  const manualList = (broadcastManualNumbers.value || '')
    .split(/[,\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const total = selectedBroadcastJids.size + manualList.length;
  broadcastCountBadge.textContent = `${total} tujuan dipilih`;
}

function renderBroadcastGroupOptions() {
  const q = (broadcastGroupSearch.value || '').trim().toLowerCase();
  if (latestGroups.length === 0) {
    broadcastGroupChecklist.innerHTML = `<div class="group-row"><span class="brand-sub">Belum ada grup terdeteksi.</span></div>`;
    return;
  }
  const filtered = latestGroups.filter((g) => String(g.subject || '').toLowerCase().includes(q));
  if (filtered.length === 0) {
    broadcastGroupChecklist.innerHTML = `<div class="group-row"><span class="brand-sub">Tidak ada grup yang cocok.</span></div>`;
    return;
  }
  broadcastGroupChecklist.innerHTML = filtered
    .map((g) => {
      const checked = selectedBroadcastJids.has(g.jid) ? 'checked' : '';
      return `
        <label class="group-check-item">
          <input type="checkbox" class="bc-target-cb" value="${escapeHtml(g.jid)}" ${checked} />
          <span>${escapeHtml(g.subject || g.jid)}</span>
        </label>
      `;
    })
    .join('');
}

function renderBroadcastContacts() {
  const q = (broadcastContactSearch.value || '').trim().toLowerCase();
  if (latestContacts.length === 0) {
    broadcastContactChecklist.innerHTML = `<div class="group-row"><span class="brand-sub">Belum ada kontak tersinkron. Hubungkan WA atau tambah kontak di bawah.</span></div>`;
    return;
  }
  const filtered = latestContacts.filter(
    (c) =>
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.number || '').toLowerCase().includes(q)
  );
  if (filtered.length === 0) {
    broadcastContactChecklist.innerHTML = `<div class="group-row"><span class="brand-sub">Kontak tidak ditemukan.</span></div>`;
    return;
  }
  broadcastContactChecklist.innerHTML = filtered
    .slice(0, 200)
    .map((c) => {
      const checked = selectedBroadcastJids.has(c.jid) ? 'checked' : '';
      const label = c.name ? `${escapeHtml(c.name)} (${escapeHtml(c.number)})` : escapeHtml(c.number);
      return `
        <label class="group-check-item">
          <input type="checkbox" class="bc-target-cb" value="${escapeHtml(c.jid)}" ${checked} />
          <span>${label}</span>
        </label>
      `;
    })
    .join('');
}

async function fetchContacts() {
  try {
    const data = await apiFetch('api/contacts');
    latestContacts = Array.isArray(data.items) ? data.items : [];
    renderBroadcastContacts();
  } catch {
    // ignore
  }
}

broadcastGroupSearch.addEventListener('input', renderBroadcastGroupOptions);
broadcastContactSearch.addEventListener('input', renderBroadcastContacts);
broadcastManualNumbers.addEventListener('input', updateBroadcastCount);

[broadcastGroupChecklist, broadcastContactChecklist].forEach((container) => {
  container.addEventListener('change', (e) => {
    const cb = e.target;
    if (!cb.classList.contains('bc-target-cb')) return;
    if (cb.checked) selectedBroadcastJids.add(cb.value);
    else selectedBroadcastJids.delete(cb.value);
    updateBroadcastCount();
  });
});

refreshContactsBtn.addEventListener('click', async () => {
  refreshContactsBtn.disabled = true;
  refreshContactsBtn.textContent = 'Menyinkronkan...';
  broadcastAlert.className = 'alert';
  try {
    const res = await apiFetch('api/contacts/sync', { method: 'POST' });
    latestContacts = Array.isArray(res.items) ? res.items : [];
    renderBroadcastContacts();
    broadcastAlert.textContent = res.message || `Tersinkron ${latestContacts.length} kontak.`;
    broadcastAlert.className = 'alert show alert-success';
  } catch (err) {
    broadcastAlert.textContent = err.message;
    broadcastAlert.className = 'alert show alert-error';
  } finally {
    refreshContactsBtn.disabled = false;
    refreshContactsBtn.textContent = 'Muat Ulang Kontak';
  }
});

addContactBtn.addEventListener('click', async () => {
  const name = newContactName.value.trim();
  const number = newContactNumber.value.trim();
  if (!number) return;
  addContactBtn.disabled = true;
  try {
    const res = await apiFetch('api/contacts/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, number })
    });
    newContactName.value = '';
    newContactNumber.value = '';
    latestContacts = Array.isArray(res.items) ? res.items : [];
    renderBroadcastContacts();
  } catch (err) {
    alert(err.message);
  } finally {
    addContactBtn.disabled = false;
  }
});

function renderHistoryTable() {
  const q = (historySearchInput.value || '').trim().toLowerCase();
  const filtered = latestHistory.filter(
    (item) =>
      String(item.groupName || '').toLowerCase().includes(q) ||
      String(item.senderName || '').toLowerCase().includes(q) ||
      String(item.senderNumber || '').toLowerCase().includes(q) ||
      String(item.category || '').toLowerCase().includes(q) ||
      String(item.caption || '').toLowerCase().includes(q)
  );

  if (filtered.length === 0) {
    historyTableBody.innerHTML = `<tr><td colspan="6" class="brand-sub">Belum ada riwayat transfer yang cocok.</td></tr>`;
    return;
  }

  historyTableBody.innerHTML = filtered
    .slice(0, 200)
    .map(
      (item) => `
      <tr>
        <td>${escapeHtml(item.waktu)}</td>
        <td>${escapeHtml(item.groupName)}</td>
        <td><strong>${escapeHtml(item.senderName)}</strong><br><span class="brand-sub">${escapeHtml(item.senderNumber)}</span></td>
        <td><span class="badge badge-info">${escapeHtml(item.category || 'Umum')}</span></td>
        <td>${escapeHtml(item.caption || '-')}</td>
        <td>
          <button type="button" class="btn verify-history-btn ${item.verified ? 'btn-primary' : ''}" data-id="${escapeHtml(item.id)}" style="padding: 4px 9px; font-size: 0.78rem;">
            ${item.verified ? 'Sudah Dicatat' : 'Belum Dicek'}
          </button>
          ${item.verifiedBy ? `<div class="brand-sub">${escapeHtml(item.verifiedBy)}</div>` : ''}
        </td>
      </tr>
    `
    )
    .join('');
}

historyTableBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('.verify-history-btn');
  if (!btn) return;
  const id = btn.getAttribute('data-id');
  btn.disabled = true;
  try {
    await apiFetch('api/history/toggle-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    await fetchHistory();
    fetchStatus();
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
});

async function fetchHistory() {
  try {
    const data = await apiFetch('api/history');
    latestHistory = Array.isArray(data.items) ? data.items : [];
    renderHistoryTable();
  } catch {
    // ignore background fetch errors
  }
}

historySearchInput.addEventListener('input', renderHistoryTable);

function addGroupTemplateRow(groupKeyword = '', replyText = '') {
  const row = document.createElement('div');
  row.className = 'template-row';
  row.innerHTML = `
    <div class="template-row-top">
      <input type="text" class="tpl-keyword" placeholder="Kata kunci nama grup (misal: UPZ)" value="${escapeHtml(groupKeyword)}" />
      <button type="button" class="btn btn-danger tpl-remove">Hapus</button>
    </div>
    <textarea class="tpl-reply" rows="3" placeholder="Pesan balasan khusus untuk grup ini...">${escapeHtml(replyText)}</textarea>
  `;
  row.querySelector('.tpl-remove').addEventListener('click', () => row.remove());
  groupTemplatesList.appendChild(row);
}

addTemplateBtn.addEventListener('click', () => addGroupTemplateRow('', ''));

function addDmMenuRow(keyword = '', reply = '') {
  const row = document.createElement('div');
  row.className = 'template-row';
  row.innerHTML = `
    <div class="template-row-top">
      <input type="text" class="dm-keyword" placeholder="Kata kunci / angka (misal: 1)" value="${escapeHtml(keyword)}" />
      <button type="button" class="btn btn-danger dm-remove">Hapus</button>
    </div>
    <textarea class="dm-reply" rows="3" placeholder="Balasan menu DM...">${escapeHtml(reply)}</textarea>
  `;
  row.querySelector('.dm-remove').addEventListener('click', () => row.remove());
  dmMenuList.appendChild(row);
}

addDmMenuBtn.addEventListener('click', () => addDmMenuRow('', ''));

// --- QRIS & Kalkulator Zakat ---
const qrisPreview = document.getElementById('qrisPreview');
const qrisStatusHint = document.getElementById('qrisStatusHint');
const qrisAlert = document.getElementById('qrisAlert');

function showQrisAlert(message, isError = false) {
  qrisAlert.textContent = message;
  qrisAlert.className = `alert show ${isError ? 'alert-error' : 'alert-success'}`;
}

function refreshQrisPreview(hasImage) {
  if (hasImage) {
    qrisPreview.src = `${API_BASE}api/qris/image?t=${Date.now()}`;
    qrisPreview.style.display = 'block';
    qrisStatusHint.textContent = 'Gambar QRIS aktif dan akan dikirim bersama balasan menu.';
  } else {
    qrisPreview.removeAttribute('src');
    qrisPreview.style.display = 'none';
    qrisStatusHint.textContent = 'Belum ada gambar QRIS. Format PNG/JPG/WEBP, maks 3 MB.';
  }
}

document.getElementById('uploadQrisBtn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const input = document.getElementById('qrisFileInput');
  const file = input.files && input.files[0];
  if (!file) return showQrisAlert('Pilih file gambar QRIS terlebih dahulu.', true);
  if (file.size > 3 * 1024 * 1024) return showQrisAlert('Ukuran gambar QRIS maksimal 3 MB.', true);
  btn.disabled = true;
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const res = await apiFetch('api/qris/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, filename: file.name })
    });
    input.value = '';
    refreshQrisPreview(true);
    showQrisAlert(res.message);
  } catch (err) {
    showQrisAlert(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('deleteQrisBtn').addEventListener('click', async () => {
  if (!confirm('Hapus gambar QRIS?')) return;
  try {
    const res = await apiFetch('api/qris/delete', { method: 'POST' });
    refreshQrisPreview(false);
    showQrisAlert(res.message);
  } catch (err) {
    showQrisAlert(err.message, true);
  }
});

document.getElementById('zakatTestBtn').addEventListener('click', async () => {
  const out = document.getElementById('zakatTestOutput');
  out.style.display = 'block';
  try {
    const res = await apiFetch('api/zakat/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: document.getElementById('zakatTestInput').value })
    });
    out.textContent = res.reply;
  } catch (err) {
    out.textContent = err.message;
  }
});

function syncFeatureVisibility() {
  document.getElementById('groupTemplatesBody').style.display =
    document.getElementById('enablePerGroupTemplates').checked ? 'block' : 'none';
  document.getElementById('workingHoursBody').style.display =
    document.getElementById('enableWorkingHours').checked ? 'block' : 'none';
  document.getElementById('broadcastSafetyBody').style.display =
    document.getElementById('enableManualBroadcast').checked ? 'block' : 'none';
  document.getElementById('dmReplyBody').style.display =
    document.getElementById('enablePersonalDmReply').checked ? 'block' : 'none';
  document.getElementById('logoutEmailBody').style.display =
    document.getElementById('enableLogoutEmail').checked ? 'block' : 'none';
  document.getElementById('logoutAlertBody').style.display =
    document.getElementById('enableLogoutAlert').checked ? 'block' : 'none';
}

['enablePerGroupTemplates', 'enableWorkingHours', 'enableManualBroadcast', 'enablePersonalDmReply', 'enableLogoutEmail', 'enableLogoutAlert'].forEach((id) => {
  document.getElementById(id).addEventListener('change', syncFeatureVisibility);
});

async function fetchStatus() {
  try {
    const data = await apiFetch('api/status');
    renderStatus(data);
    if (data.enableTransferHistory !== false) {
      fetchHistory();
    }
  } catch (err) {
    if (err.message !== 'Unauthorized') {
      console.error(err);
    }
  }
}

function getTextareaTargets() {
  return targetGroupNamesInput.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isGroupChecked(subject, targets) {
  const lower = String(subject || '').toLowerCase();
  if (!lower) return false;
  return targets.some((t) => lower.includes(t.toLowerCase()));
}

function renderTargetGroupChecklist() {
  const query = (groupSearchInput.value || '').trim().toLowerCase();
  const targets = getTextareaTargets();

  if (latestGroups.length === 0) {
    targetGroupChecklist.innerHTML = `<div class="group-row"><span class="brand-sub">Belum ada grup terdeteksi. Hubungkan WhatsApp terlebih dahulu.</span></div>`;
    return;
  }

  const filtered = latestGroups.filter((g) =>
    String(g.subject || '').toLowerCase().includes(query)
  );

  if (filtered.length === 0) {
    targetGroupChecklist.innerHTML = `<div class="group-row"><span class="brand-sub">Tidak ada grup yang cocok dengan "${escapeHtml(groupSearchInput.value)}".</span></div>`;
    return;
  }

  targetGroupChecklist.innerHTML = filtered
    .map((g) => {
      const subject = g.subject || '(Tanpa Nama)';
      const checked = isGroupChecked(subject, targets) ? 'checked' : '';
      return `
        <label class="group-check-item">
          <input type="checkbox" class="group-check-box" data-subject="${escapeHtml(subject)}" ${checked} />
          <span>${escapeHtml(subject)}</span>
        </label>
      `;
    })
    .join('');
}

groupSearchInput.addEventListener('input', renderTargetGroupChecklist);

targetGroupChecklist.addEventListener('change', (e) => {
  const cb = e.target;
  if (!cb.classList.contains('group-check-box')) return;
  const subject = cb.getAttribute('data-subject') || '';
  if (!subject) return;

  let targets = getTextareaTargets();
  const lowerSubj = subject.toLowerCase();

  if (cb.checked) {
    if (!targets.some((t) => t.toLowerCase() === lowerSubj)) {
      targets.push(subject);
    }
  } else {
    targets = targets.filter((t) => !lowerSubj.includes(t.toLowerCase()) && t.toLowerCase() !== lowerSubj);
  }

  targetGroupNamesInput.value = targets.join('\n');
});

targetGroupNamesInput.addEventListener('input', renderTargetGroupChecklist);

async function loadConfigForm() {
  try {
    const { config } = await apiFetch('api/config');
    targetGroupNamesInput.value = (config.targetGroupNames || []).join('\n');
    renderTargetGroupChecklist();
    document.getElementById('kataKunci').value = (config.kataKunci || []).join(', ');
    document.getElementById('cooldownDetik').value = config.cooldownDetik ?? 15;
    document.getElementById('balasGambarTanpaCaption').checked = Boolean(config.balasGambarTanpaCaption);
    document.getElementById('balasTeksDenganKataKunci').checked = Boolean(config.balasTeksDenganKataKunci);
    document.getElementById('pesanBalasan').value = config.pesanBalasan || '';
    document.getElementById('allowedEmails').value = (config.allowedEmails || []).join(', ');
    const reqGoogleEl = document.getElementById('requireGoogleLogin');
    reqGoogleEl.checked = Boolean(config.requireGoogleLogin) || Boolean(config.usingEnvRequireGoogle);
    if (config.usingEnvRequireGoogle) reqGoogleEl.disabled = true;

    document.getElementById('enableDynamicVariables').checked = config.enableDynamicVariables !== false;
    document.getElementById('enablePerGroupTemplates').checked = Boolean(config.enablePerGroupTemplates);
    groupTemplatesList.innerHTML = '';
    for (const tpl of config.groupTemplates || []) {
      addGroupTemplateRow(tpl.groupKeyword, tpl.replyText);
    }

    document.getElementById('enableWorkingHours').checked = Boolean(config.enableWorkingHours);
    document.getElementById('workingHoursStart').value = config.workingHoursStart || '08:00';
    document.getElementById('workingHoursEnd').value = config.workingHoursEnd || '16:00';
    const daysSet = new Set((config.workingDays || [1, 2, 3, 4, 5]).map(Number));
    document.querySelectorAll('#workingDaysGroup input[type="checkbox"]').forEach((cb) => {
      cb.checked = daysSet.has(Number(cb.value));
    });
    document.getElementById('offHoursAction').value = config.offHoursAction || 'custom_reply';
    document.getElementById('offHoursMessage').value = config.offHoursMessage || '';

    document.getElementById('enableTransferHistory').checked = config.enableTransferHistory !== false;
    document.getElementById('enableManualBroadcast').checked = config.enableManualBroadcast !== false;
    document.getElementById('maxBroadcastTargets').value = config.maxBroadcastTargets ?? 50;
    document.getElementById('broadcastDelayMinMs').value = config.broadcastDelayMinMs ?? 3000;
    document.getElementById('broadcastDelayMaxMs').value = config.broadcastDelayMaxMs ?? 7000;

    document.getElementById('enablePersonalDmReply').checked = Boolean(config.enablePersonalDmReply);
    document.getElementById('dmWelcomeMessage').value = config.dmWelcomeMessage || '';
    dmMenuList.innerHTML = '';
    for (const item of config.dmMenuItems || []) {
      addDmMenuRow(item.keyword, item.reply);
    }
    document.getElementById('enableDmQrisImage').checked = config.enableDmQrisImage !== false;
    document.getElementById('dmQrisMenuKeyword').value = config.dmQrisMenuKeyword || '2';
    document.getElementById('enableZakatCalculator').checked = config.enableZakatCalculator !== false;
    document.getElementById('zakatNisabRupiah').value = config.zakatNisabRupiah || 0;
    refreshQrisPreview(Boolean(config.hasQrisImage));
    document.getElementById('enableLogoutEmail').checked = Boolean(config.enableLogoutEmail);
    document.getElementById('logoutAlertEmailTo').value = config.logoutAlertEmailTo || '';
    document.getElementById('smtpHost').value = config.smtpHost || 'mail.baznassumbawa.id';
    document.getElementById('smtpPort').value = config.smtpPort || 465;
    document.getElementById('smtpUser').value = config.smtpUser || '';
    document.getElementById('smtpPass').placeholder = config.hasSmtpPass
      ? 'Sudah tersimpan (isi jika ingin ganti)'
      : 'Masukkan password email SMTP';
    document.getElementById('enableLogoutAlert').checked = Boolean(config.enableLogoutAlert);
    document.getElementById('logoutAlertWebhookUrl').value = config.logoutAlertWebhookUrl || '';

    syncFeatureVisibility();

    const emailsHint = document.getElementById('emailsHint');
    if (config.usingEnvEmails) {
      document.getElementById('allowedEmails').disabled = true;
      emailsHint.textContent = 'Daftar email diatur melalui Environment Variable (ADMIN_EMAILS) di server.';
    } else {
      emailsHint.textContent = 'Hanya email Google di daftar ini yang boleh login ke dashboard.';
    }

    const pwdWrap = document.getElementById('passwordFieldWrap');
    const pwdHint = document.getElementById('passwordHint');
    if (config.usingEnvPassword) {
      document.getElementById('newAdminPassword').disabled = true;
      pwdHint.textContent = 'Password diatur melalui Environment Variable (ADMIN_PASSWORD) di server.';
    } else {
      pwdHint.textContent = 'Password disimpan di config.json (minimal 4 karakter).';
    }
    if (!pwdWrap) return;
  } catch (err) {
    showAlert(err.message, true);
  }
}

function showAlert(message, isError = false) {
  configAlert.textContent = message;
  configAlert.className = `alert show ${isError ? 'alert-error' : 'alert-success'}`;
}

configForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  configAlert.className = 'alert';
  saveConfigBtns.forEach((b) => {
    b.disabled = true;
    b.textContent = 'Menyimpan...';
  });

  try {
    const targetGroupNames = document
      .getElementById('targetGroupNames')
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const kataKunci = document
      .getElementById('kataKunci')
      .value.split(/[,\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const groupTemplates = Array.from(groupTemplatesList.querySelectorAll('.template-row'))
      .map((row) => ({
        groupKeyword: row.querySelector('.tpl-keyword').value.trim(),
        replyText: row.querySelector('.tpl-reply').value.trim()
      }))
      .filter((t) => t.groupKeyword && t.replyText);

    const workingDays = Array.from(document.querySelectorAll('#workingDaysGroup input[type="checkbox"]:checked'))
      .map((cb) => Number(cb.value));

    const dmMenuItems = Array.from(dmMenuList.querySelectorAll('.template-row'))
      .map((row) => ({
        keyword: row.querySelector('.dm-keyword').value.trim(),
        reply: row.querySelector('.dm-reply').value.trim()
      }))
      .filter((m) => m.keyword && m.reply);

    const payload = {
      targetGroupNames,
      kataKunci,
      cooldownDetik: Number(document.getElementById('cooldownDetik').value) || 15,
      balasGambarTanpaCaption: document.getElementById('balasGambarTanpaCaption').checked,
      balasTeksDenganKataKunci: document.getElementById('balasTeksDenganKataKunci').checked,
      pesanBalasan: document.getElementById('pesanBalasan').value,
      enableDynamicVariables: document.getElementById('enableDynamicVariables').checked,
      enablePerGroupTemplates: document.getElementById('enablePerGroupTemplates').checked,
      groupTemplates,
      enableWorkingHours: document.getElementById('enableWorkingHours').checked,
      workingHoursStart: document.getElementById('workingHoursStart').value || '08:00',
      workingHoursEnd: document.getElementById('workingHoursEnd').value || '16:00',
      workingDays,
      offHoursAction: document.getElementById('offHoursAction').value,
      offHoursMessage: document.getElementById('offHoursMessage').value,
      enableTransferHistory: document.getElementById('enableTransferHistory').checked,
      enableManualBroadcast: document.getElementById('enableManualBroadcast').checked,
      maxBroadcastTargets: Number(document.getElementById('maxBroadcastTargets').value) || 0,
      broadcastDelayMinMs: Number(document.getElementById('broadcastDelayMinMs').value) || 3000,
      broadcastDelayMaxMs: Number(document.getElementById('broadcastDelayMaxMs').value) || 7000,
      enablePersonalDmReply: document.getElementById('enablePersonalDmReply').checked,
      dmWelcomeMessage: document.getElementById('dmWelcomeMessage').value,
      dmMenuItems,
      enableDmQrisImage: document.getElementById('enableDmQrisImage').checked,
      dmQrisMenuKeyword: document.getElementById('dmQrisMenuKeyword').value.trim() || '2',
      enableZakatCalculator: document.getElementById('enableZakatCalculator').checked,
      zakatNisabRupiah: Number(document.getElementById('zakatNisabRupiah').value) || 0,
      enableLogoutEmail: document.getElementById('enableLogoutEmail').checked,
      logoutAlertEmailTo: document.getElementById('logoutAlertEmailTo').value.trim(),
      smtpHost: document.getElementById('smtpHost').value.trim() || 'mail.baznassumbawa.id',
      smtpPort: Number(document.getElementById('smtpPort').value) || 465,
      smtpUser: document.getElementById('smtpUser').value.trim(),
      smtpPass: document.getElementById('smtpPass').value,
      enableLogoutAlert: document.getElementById('enableLogoutAlert').checked,
      logoutAlertWebhookUrl: document.getElementById('logoutAlertWebhookUrl').value.trim(),
      requireGoogleLogin: document.getElementById('requireGoogleLogin').checked,
      allowedEmails: document
        .getElementById('allowedEmails')
        .value.split(/[,\r\n]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
      newAdminPassword: document.getElementById('newAdminPassword').value
    };

    const res = await apiFetch('api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    document.getElementById('newAdminPassword').value = '';
    document.getElementById('smtpPass').value = '';
    showAlert(res.message || 'Pengaturan berhasil disimpan.', false);
    fetchStatus();
  } catch (err) {
    showAlert(err.message, true);
  } finally {
    saveConfigBtns.forEach((b) => {
      b.disabled = false;
      b.textContent = 'Simpan Pengaturan';
    });
  }
});

pauseToggleBtn.addEventListener('click', async () => {
  pauseToggleBtn.disabled = true;
  try {
    await apiFetch('api/bot/toggle-pause', { method: 'POST' });
    fetchStatus();
  } catch (err) {
    alert(err.message);
  } finally {
    pauseToggleBtn.disabled = false;
  }
});

broadcastForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  broadcastAlert.className = 'alert';
  const manualList = (broadcastManualNumbers.value || '')
    .split(/[,\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const targets = [...selectedBroadcastJids, ...manualList];
  if (targets.length === 0) {
    broadcastAlert.textContent = 'Pilih minimal 1 grup, kontak, atau masukkan nomor HP.';
    broadcastAlert.className = 'alert show alert-error';
    return;
  }

  broadcastBtn.disabled = true;
  broadcastBtn.textContent = `Mengirim (${targets.length} tujuan)...`;
  try {
    let mediaDataUrl = null;
    let mediaFilename = null;
    const file = broadcastMediaInput.files && broadcastMediaInput.files[0];
    if (file) {
      if (file.size > 3.5 * 1024 * 1024) {
        throw new Error('Ukuran lampiran maksimal 3,5 MB.');
      }
      mediaDataUrl = await readFileAsDataUrl(file);
      mediaFilename = file.name;
    }

    const res = await apiFetch('api/bot/send-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targets,
        text: broadcastText.value,
        mediaDataUrl,
        mediaFilename
      })
    });
    broadcastText.value = '';
    broadcastMediaInput.value = '';
    broadcastAlert.textContent = res.message || 'Pesan terkirim.';
    broadcastAlert.className = 'alert show alert-success';
    fetchStatus();
  } catch (err) {
    broadcastAlert.textContent = err.message;
    broadcastAlert.className = 'alert show alert-error';
  } finally {
    broadcastBtn.disabled = false;
    broadcastBtn.textContent = 'Kirim Pesan Sekarang';
  }
});

cancelBroadcastBtn.addEventListener('click', async () => {
  cancelBroadcastBtn.disabled = true;
  try {
    const res = await apiFetch('api/bot/cancel-broadcast', { method: 'POST' });
    broadcastAlert.textContent = res.message;
    broadcastAlert.className = 'alert show alert-success';
  } catch (err) {
    alert(err.message);
  } finally {
    cancelBroadcastBtn.disabled = false;
  }
});

// --- Jadwal Pesan ---
function renderSchedules(items = []) {
  if (items.length === 0) {
    scheduleList.innerHTML = `<div class="group-row"><span class="brand-sub">Belum ada pesan terjadwal.</span></div>`;
    return;
  }
  scheduleList.innerHTML = items
    .map(
      (s) => `
      <div class="group-row">
        <div>
          <strong>${escapeHtml(s.name)}</strong> (${escapeHtml(s.repeat)}) — <code>${escapeHtml(s.scheduledAt)}</code>
          <div class="brand-sub">${(s.targets || []).length} tujuan ${s.lastRunAt ? `| Terakhir jalan: ${escapeHtml(s.lastRunAt)}` : ''}</div>
        </div>
        <div class="actions">
          <button type="button" class="btn sched-toggle-btn" data-id="${escapeHtml(s.id)}">${s.enabled ? 'Aktif' : 'Nonaktif'}</button>
          <button type="button" class="btn btn-danger sched-del-btn" data-id="${escapeHtml(s.id)}">Hapus</button>
        </div>
      </div>
    `
    )
    .join('');
}

async function fetchSchedules() {
  try {
    const res = await apiFetch('api/schedules');
    renderSchedules(res.items || []);
  } catch {
    // ignore
  }
}

saveScheduleBtn.addEventListener('click', async () => {
  const manualList = (broadcastManualNumbers.value || '').split(/[,\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const targets = [...selectedBroadcastJids, ...manualList];
  try {
    const res = await apiFetch('api/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: scheduleNameInput.value.trim(),
        scheduledAt: scheduleAtInput.value,
        repeat: scheduleRepeatSelect.value,
        targets,
        text: broadcastText.value
      })
    });
    scheduleNameInput.value = '';
    renderSchedules(res.items || []);
    broadcastAlert.textContent = res.message;
    broadcastAlert.className = 'alert show alert-success';
  } catch (err) {
    broadcastAlert.textContent = err.message;
    broadcastAlert.className = 'alert show alert-error';
  }
});

scheduleList.addEventListener('click', async (e) => {
  const tBtn = e.target.closest('.sched-toggle-btn');
  const dBtn = e.target.closest('.sched-del-btn');
  if (tBtn) {
    const res = await apiFetch('api/schedules/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: tBtn.getAttribute('data-id') })
    });
    renderSchedules(res.items || []);
  } else if (dBtn) {
    const res = await apiFetch('api/schedules/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: dBtn.getAttribute('data-id') })
    });
    renderSchedules(res.items || []);
  }
});

// --- Audit & Backup ---
async function fetchAuditLogs() {
  try {
    const res = await apiFetch('api/audit');
    const items = Array.isArray(res.items) ? res.items : [];
    if (items.length === 0) {
      auditTableBody.innerHTML = `<tr><td colspan="5" class="brand-sub">Belum ada aktivitas admin tercatat.</td></tr>`;
      return;
    }
    auditTableBody.innerHTML = items
      .slice(0, 100)
      .map(
        (a) => `
        <tr>
          <td>${escapeHtml(a.waktu)}</td>
          <td>${escapeHtml(a.adminEmail)}</td>
          <td><code>${escapeHtml(a.ip)}</code></td>
          <td><span class="badge badge-info">${escapeHtml(a.action)}</span></td>
          <td>${escapeHtml(a.detail)}</td>
        </tr>
      `
      )
      .join('');
  } catch {
    // ignore
  }
}

refreshAuditBtn.addEventListener('click', fetchAuditLogs);

restoreBackupBtn.addEventListener('click', async () => {
  const file = restoreFileInput.files && restoreFileInput.files[0];
  if (!file) {
    backupAlert.textContent = 'Pilih file backup (.json) terlebih dahulu.';
    backupAlert.className = 'alert show alert-error';
    return;
  }
  if (!confirm('Restore akan menimpa pengaturan, riwayat, kontak, dan jadwal saat ini. Lanjutkan?')) return;
  restoreBackupBtn.disabled = true;
  try {
    const text = await file.text();
    const bundle = JSON.parse(text);
    const res = await apiFetch('api/backup/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle })
    });
    backupAlert.textContent = res.message;
    backupAlert.className = 'alert show alert-success';
    setTimeout(() => window.location.reload(), 1200);
  } catch (err) {
    backupAlert.textContent = err.message;
    backupAlert.className = 'alert show alert-error';
  } finally {
    restoreBackupBtn.disabled = false;
  }
});

clearHistoryBtn.addEventListener('click', async () => {
  if (!confirm('Hapus semua riwayat bukti transfer?')) return;
  clearHistoryBtn.disabled = true;
  try {
    await apiFetch('api/history/clear', { method: 'POST' });
    fetchHistory();
  } catch (err) {
    alert(err.message);
  } finally {
    clearHistoryBtn.disabled = false;
  }
});

reconnectBtn.addEventListener('click', async () => {
  reconnectBtn.disabled = true;
  try {
    await apiFetch('api/bot/reconnect', { method: 'POST' });
    fetchStatus();
  } catch (err) {
    alert(err.message);
  } finally {
    reconnectBtn.disabled = false;
  }
});

resetBtn.addEventListener('click', async () => {
  if (!confirm('Reset sesi WhatsApp? Anda perlu scan QR Code ulang di browser.')) return;
  resetBtn.disabled = true;
  try {
    await apiFetch('api/bot/reset-session', { method: 'POST' });
    fetchStatus();
  } catch (err) {
    alert(err.message);
  } finally {
    resetBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch(`${API_BASE}api/logout`, { method: 'POST' });
  } finally {
    window.location.href = `${API_BASE}login.html`;
  }
});

const testEmailBtn = document.getElementById('testEmailBtn');
const emailAlert = document.getElementById('emailAlert');

testEmailBtn.addEventListener('click', async () => {
  emailAlert.className = 'alert';
  testEmailBtn.disabled = true;
  testEmailBtn.textContent = 'Mengirim...';
  try {
    const res = await apiFetch('api/bot/test-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        logoutAlertEmailTo: document.getElementById('logoutAlertEmailTo').value.trim(),
        smtpHost: document.getElementById('smtpHost').value.trim() || 'mail.baznassumbawa.id',
        smtpPort: Number(document.getElementById('smtpPort').value) || 465,
        smtpUser: document.getElementById('smtpUser').value.trim(),
        smtpPass: document.getElementById('smtpPass').value
      })
    });
    emailAlert.textContent = res.message || 'Email uji coba terkirim.';
    emailAlert.className = 'alert show alert-success';
  } catch (err) {
    emailAlert.textContent = err.message;
    emailAlert.className = 'alert show alert-error';
  } finally {
    testEmailBtn.disabled = false;
    testEmailBtn.textContent = 'Kirim Test Email';
  }
});

const siteFavicon = document.getElementById('siteFavicon');
const sidebarLogo = document.getElementById('sidebarLogo');
const logoFileInput = document.getElementById('logoFileInput');
const faviconFileInput = document.getElementById('faviconFileInput');
const uploadLogoBtn = document.getElementById('uploadLogoBtn');
const uploadFaviconBtn = document.getElementById('uploadFaviconBtn');
const resetBrandingBtn = document.getElementById('resetBrandingBtn');
const brandingAlert = document.getElementById('brandingAlert');

function showBrandingAlert(message, isError = false) {
  if (!brandingAlert) return showAlert(message, isError);
  brandingAlert.textContent = message;
  brandingAlert.className = `alert show ${isError ? 'alert-error' : 'alert-success'}`;
}

function refreshBrandingImages() {
  const bust = `t=${Date.now()}`;
  if (sidebarLogo) sidebarLogo.src = `${API_BASE}branding/logo?${bust}`;
  if (siteFavicon) siteFavicon.href = `${API_BASE}branding/favicon?${bust}`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

async function handleBrandingUpload(type, inputEl, btnEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) {
    showBrandingAlert(`Pilih file ${type === 'logo' ? 'logo' : 'favicon'} terlebih dahulu.`, true);
    return;
  }
  if (file.size > 1.5 * 1024 * 1024) {
    showBrandingAlert('Ukuran file maksimal 1,5 MB.', true);
    return;
  }
  const origText = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = 'Mengupload...';
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const res = await apiFetch('api/branding/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, dataUrl, filename: file.name })
    });
    inputEl.value = '';
    refreshBrandingImages();
    showBrandingAlert(res.message || 'Gambar berhasil disimpan.', false);
  } catch (err) {
    showBrandingAlert(err.message, true);
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = origText;
  }
}

uploadLogoBtn.addEventListener('click', () => handleBrandingUpload('logo', logoFileInput, uploadLogoBtn));
uploadFaviconBtn.addEventListener('click', () => handleBrandingUpload('favicon', faviconFileInput, uploadFaviconBtn));

resetBrandingBtn.addEventListener('click', async () => {
  if (!confirm('Kembalikan logo dan favicon ke gambar default?')) return;
  resetBrandingBtn.disabled = true;
  try {
    const res = await apiFetch('api/branding/reset', { method: 'POST' });
    refreshBrandingImages();
    showBrandingAlert(res.message || 'Logo dan favicon dikembalikan ke default.', false);
  } catch (err) {
    showBrandingAlert(err.message, true);
  } finally {
    resetBrandingBtn.disabled = false;
  }
});

const appVersionBadge = document.getElementById('appVersionBadge');
if (appVersionBadge) {
  appVersionBadge.addEventListener('click', () => switchTab('tab-audit'));
}

async function fetchChangelog() {
  try {
    const res = await apiFetch('api/changelog');
    const box = document.getElementById('changelogBox');
    if (box) box.textContent = res.content || 'Belum ada catatan pembaruan.';
  } catch {
    // ignore
  }
}

loadConfigForm();
fetchStatus();
fetchContacts();
fetchSchedules();
fetchAuditLogs();
fetchChangelog();
setInterval(fetchStatus, 3000);
