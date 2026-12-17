# Panduan Deploy Bot WA BAZNAS ke cPanel (`wa_blass`)

Referensi server cPanel:
- **Repository GitHub:** `https://github.com/pahriyadi/bot_whatshapp_apps.git`
- **Folder di cPanel:** `/home/n1579664/public_html/wa_blass`
- **URL Website:** `https://baznassumbawa.id/wa_blass/`

---

## 1. Jalankan di Localhost
1. Jalankan **`Jalankan_Bot_BAZNAS.bat`** (atau `npm start`).
2. Buka `http://localhost:3000`.
3. Login dengan password default **`baznas123`**.

---

## 2. Deploy di cPanel Niagahoster (Sesuai Setup `sopodata`)

### Langkah A: Pull Repository lewat Git™ Version Control
1. Login ke **cPanel** -> buka **Git™ Version Control** -> klik **Create**.
2. Isi:
   - **Clone URL:** `https://github.com/pahriyadi/bot_whatshapp_apps.git`
   - **Repository Path:** `/home/n1579664/repositories/bot_whatshapp_apps` *(folder repo sumber)*
   - **Repository Name:** `bot_whatshapp_apps`
3. Klik **Create**, lalu klik **Manage** -> tab **Pull or Deploy** -> klik **Deploy HEAD Commit**.
   - File `.cpanel.yml` akan otomatis menyalin file ke `/home/n1579664/public_html/wa_blass/` dan memicu restart.

*(Alternatif lewat **Terminal cPanel**, sekali saja untuk clone langsung ke `/home/n1579664/public_html/wa_blass`:)*
```bash
cd /home/n1579664/public_html
rm -rf wa_blass
git clone https://github.com/pahriyadi/bot_whatshapp_apps.git wa_blass
```

### Langkah B: Aktifkan di Menu Setup Node.js App
1. Di cPanel, buka menu **Setup Node.js App** -> klik **Create Application**.
2. Isi pengaturan berikut:
   - **Node.js version:** Pilih versi terbaru (**18.x / 20.x / 22.x**).
   - **Application mode:** `Production`
   - **Application root:** `public_html/wa_blass`
   - **Application URL:** `baznassumbawa.id/wa_blass`
   - **Application startup file:** `index.js`
3. Di bagian **Environment variables**, klik **Add Variable**:
   - `ADMIN_PASSWORD` = password dashboard yang kuat
   - `SESSION_SECRET` = string acak panjang
4. Klik **Create**.
5. Klik tombol **Run NPM Install** agar `node_modules` terinstall di server.
6. Klik **Restart**.

### Langkah C: Login & Scan QR di Browser
1. Buka `https://baznassumbawa.id/wa_blass/`
2. Login dengan `ADMIN_PASSWORD` (atau `baznas123` jika belum diset).
3. Scan **QR Code** yang muncul di halaman dashboard lewat WhatsApp HP Anda.

---

## 3. Cron Job Keep-Alive (Disarankan untuk Shared Hosting)
Di menu **Cron Jobs** cPanel, tambahkan jadwal setiap **5 menit** (`*/5 * * * *`):
```bash
curl -s https://baznassumbawa.id/wa_blass/health > /dev/null 2>&1
```

---

## 4. Setup Login dengan Google (Google OAuth 2.0)

Agar dashboard lebih aman, Anda bisa mengaktifkan tombol **Masuk dengan Google** dan membatasi akses hanya untuk email admin tertentu:

1. Buka [Google Cloud Console](https://console.cloud.google.com/) -> **APIs & Services** -> **Credentials**.
2. Klik **Create Credentials** -> **OAuth client ID** -> pilih **Web application**.
3. Pada **Authorized redirect URIs**, tambahkan:
   - Produksi (cPanel): `https://baznassumbawa.id/wa_blass/auth/google/callback`
   - Lokal (opsional): `http://localhost:3000/auth/google/callback`
4. Salin **Client ID** dan **Client Secret**.
5. Di cPanel -> **Setup Node.js App** -> **Edit** aplikasi `wa_blass` -> tambahkan **Environment variables**:
   - `GOOGLE_CLIENT_ID` = *(Client ID dari Google)*
   - `GOOGLE_CLIENT_SECRET` = *(Client Secret dari Google)*
   - `ADMIN_EMAILS` = email Google yang diizinkan masuk (pisahkan koma jika lebih dari satu, misal `admin@baznassumbawa.id, emailanda@gmail.com`)
6. Klik **Save** lalu **Restart**.
7. Buka `https://baznassumbawa.id/wa_blass/`, tombol **"Masuk dengan Google"** akan otomatis muncul di halaman login.

---

## 5. Pasang Webhook Auto-Deploy di GitHub

Agar setiap `git push` ke branch `main` otomatis menarik pembaruan ke `/home/n1579664/public_html/wa_blass` dan me-restart aplikasi:

1. Buka repository `https://github.com/pahriyadi/bot_whatshapp_apps` -> **Settings** -> **Webhooks** -> **Add webhook**.
2. Isi konfigurasi berikut:
   - **Payload URL**: `https://baznassumbawa.id/wa_blass/webhook/deploy`
   - **Content type**: `application/json`
   - **Secret**: `BaznasWaBot2026_AutoDeploy_99!` *(atau sesuai env `WEBHOOK_SECRET` jika Anda mengubahnya di cPanel)*
   - **Which events**: `Just the push event`
   - Centang **Active**, lalu klik **Add webhook**.
3. **Pemicu Manual (jika diperlukan)** lewat browser:
   `https://baznassumbawa.id/wa_blass/webhook/deploy?key=BaznasWaBot2026_AutoDeploy_99!`


