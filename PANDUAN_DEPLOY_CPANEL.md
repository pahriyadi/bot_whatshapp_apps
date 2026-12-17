# Panduan Jalankan di Localhost & Deploy ke cPanel (Niagahoster)

Aplikasi **Bot WA BAZNAS** sekarang sudah dilengkapi **Web Dashboard** berbasis Express.js sehingga bisa dijalankan di `localhost` maupun di-deploy ke **cPanel -> Setup Node.js App**.

---

## 1. Cara Menjalankan di Localhost (Komputer Lokal)

1. Jalankan file **`Jalankan_Bot_BAZNAS.bat`** (atau jalankan `npm start` di terminal).
2. Buka browser dan akses:
   - `http://localhost:3000`
3. Login dengan password default: **`baznas123`**
   *(Segera ubah password di form Pengaturan Bot setelah masuk).*
4. Scan **QR Code** langsung dari halaman dashboard menggunakan WhatsApp di HP (**Perangkat Tertaut -> Tautkan Perangkat**).

---

## 2. Persiapan Push ke Git (GitHub / GitLab)

File `.gitignore` sudah disiapkan agar `node_modules/`, `auth_info/` (sesi login WA rahasia), dan `node.exe` **tidak ikut ter-upload** ke repository Git.

Jalankan perintah berikut di terminal (di dalam folder `Bot_WA_BAZNAS`):

```bash
git init
git add .
git commit -m "Bot WA BAZNAS dengan web dashboard"
git branch -M main
git remote add origin https://github.com/USERNAME_ANDA/NAMA_REPO.git
git push -u origin main
```

---

## 3. Deploy ke cPanel Niagahoster (Git + Setup Node.js App)

### Langkah A: Buat Subdomain (Disarankan)
1. Login ke **cPanel** -> buka menu **Domains** (atau **Subdomains**).
2. Buat subdomain baru, misalnya: **`bot.baznassumbawa.id`**.

### Langkah B: Tarik Kode dari Git ke cPanel
1. Di cPanel, buka menu **Git™ Version Control**.
2. Klik **Create**.
3. Isi:
   - **Clone URL:** URL repository GitHub/GitLab Anda (jika repo *Private*, gunakan SSH atau ubah sementara menjadi *Public* saat clone).
   - **Repository Path:** `/home/USERNAME_CPANEL/bot-wa-baznas` *(simpan di luar `public_html` agar lebih aman)*.
   - **Repository Name:** `bot-wa-baznas`
4. Klik **Create**.
   - Untuk update kode di kemudian hari, cukup buka **Git™ Version Control -> Manage -> Pull or Deploy -> Update from Remote**.

### Langkah C: Aktifkan di Menu Setup Node.js App
1. Di cPanel, buka menu **Setup Node.js App** -> klik **Create Application**.
2. Isi pengaturan berikut:
   - **Node.js version:** Pilih versi terbaru yang tersedia (disarankan **18.x / 20.x / 22.x**).
   - **Application mode:** `Production`
   - **Application root:** `bot-wa-baznas` *(sesuaikan dengan Repository Path pada Langkah B)*.
   - **Application URL:** Pilih subdomain `bot.baznassumbawa.id`.
   - **Application startup file:** `index.js`
3. *(Opsional tapi disarankan)* Di bagian **Environment variables**, klik **Add Variable**:
   - Name: `ADMIN_PASSWORD` -> Value: password dashboard yang kuat.
   - Name: `SESSION_SECRET` -> Value: string acak panjang (untuk keamanan cookie login).
4. Klik **Create**.
5. Setelah aplikasi dibuat, klik tombol **Run NPM Install** di halaman Setup Node.js App tersebut agar `node_modules` terinstall di server.
6. Klik **Restart** (atau **Start App**).

### Langkah D: Login & Scan QR di Website
1. Buka `https://bot.baznassumbawa.id` di browser.
2. Login menggunakan `ADMIN_PASSWORD` (atau `baznas123` jika tidak mengatur environment variable).
3. Scan **QR Code** yang muncul di dashboard menggunakan WhatsApp HP Anda.

---

## 4. Tips Penting Agar Bot Tetap Aktif di Shared Hosting cPanel

Pada shared hosting cPanel, proses Node.js terkadang ditidurkan oleh server jika lama tidak ada trafik HTTP. Untuk membantu menjaganya tetap aktif:
1. Buka menu **Cron Jobs** di cPanel.
2. Tambahkan jadwal setiap **5 menit** (`*/5 * * * *`) dengan command:
   ```bash
   curl -s https://bot.baznassumbawa.id/health > /dev/null 2>&1
   ```
   Endpoint `/health` ini ringan dan tidak membutuhkan login, berfungsi untuk memberi sinyal ke server bahwa aplikasi sedang aktif.

*(Catatan: Jika di kemudian hari jumlah grup atau pesan semakin ramai dan Anda membutuhkan koneksi 24/7 tanpa batasan shared hosting, aplikasi ini bisa langsung dipindahkan ke VPS dengan cara yang sama menggunakan `pm2 start index.js`.)*
