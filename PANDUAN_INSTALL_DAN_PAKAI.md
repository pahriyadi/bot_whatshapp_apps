# Panduan Install & Pemakaian Bot WhatsApp BAZNAS

Folder ini berisi bot WhatsApp otomatis untuk membalas pesan **bukti transfer zakat/infak/sedekah** di grup WhatsApp BAZNAS dengan **Salam, Doa, Kalimat Terima Kasih, dan Penutup**.

---

## 1. Persiapan Awal (Sekali Saja)
1. **Siapkan Nomor WA Khusus Admin/Bot:**  
   Sangat disarankan memakai **nomor WhatsApp operasional/admin khusus** (bukan nomor pribadi utama) dan pastikan nomor tersebut sudah menjadi anggota di Grup WhatsApp BAZNAS.
2. **Atur Nama Grup & Pesan Balasan (`config.json`):**  
   Klik kanan file `config.json` → **Open with → Notepad**:
   - **`targetGroupNames`:** Isi dengan kata yang ada pada nama grup WA BAZNAS Anda (misalnya `["BAZNAS"]` atau nama persis grupnya `["BAZNAS Kota ..."]`).
   - **`balasGambarTanpaCaption`:**  
     - `true` = Jika ada anggota kirim **foto/PDF tanpa tulisan** di grup target, bot langsung membalas.  
     - `false` = Bot hanya membalas jika foto/PDF disertai kata kunci pada caption (seperti `transfer`, `zakat`, `bukti`, `tf`, `bsi`, dll).
   - **`pesanBalasan`:** Ubah teks salam, doa, terima kasih, dan penutup sesuai keinginan Anda (gunakan `\n` untuk ganti baris).
   - Simpan file (`Ctrl + S`).

---

## 2. Cara Menjalankan Bot (1-Klik)
1. Klik dua kali file **`Jalankan_Bot_BAZNAS.bat`**.
2. Pada saat pertama kali dijalankan, jendela terminal akan otomatis mengunduh paket pendukung jika belum ada, lalu memunculkan **QR Code** di layar.
3. Di **HP WhatsApp Bot**:
   - Buka **WhatsApp** → ketuk **Titik 3 (pojok kanan atas)** → **Perangkat Tertaut (Linked Devices)** → **Tautkan Perangkat (Link a Device)**.
   - Arahkan kamera HP ke **QR Code** di layar laptop.
4. Jika berhasil, terminal akan menampilkan `[TERHUBUNG] Bot WA BAZNAS aktif dan siap memantau grup!` beserta daftar grup yang terdeteksi dan bertanda `[TARGET AKTIF]`.

---

## 3. Cara Kerja & Uji Coba
- **Uji Coba Aman:** Sebelum dipakai di grup utama, buat 1 grup kecil (misal bernama `Uji Coba BAZNAS`), masukkan kata `"Uji Coba BAZNAS"` ke `targetGroupNames` di `config.json`, lalu coba kirim foto struk ke grup itu.
- **Anti-Spam (`cooldownDetik: 15`):** Jika satu pengirim mengirim 2–3 foto bukti transfer sekaligus dalam waktu kurang dari 15 detik, bot hanya membalas **1 kali** agar grup tetap rapi.
- **Quote Reply:** Bot membalas langsung pesan bukti transfer pengirimnya agar jelas ditujukan untuk transaksi tersebut.
- **Biarkan Jendela Terminal Terbuka:** Selama bot ingin aktif di laptop ini, jangan tutup jendela terminalnya (boleh di-*minimize*).

---

## 4. Jika Ingin Dipindah ke PC Kantor / VPS (24 Jam Nonstop)
1. Cukup salin seluruh folder `Bot_WA_BAZNAS` ini ke PC kantor atau server VPS yang sudah terpasang **Node.js**.
2. Hapus folder `auth_info` jika ingin login ulang dengan QR baru, atau salin sekalian agar langsung terhubung tanpa scan ulang.
3. Jalankan `node index.js` (atau gunakan `pm2 start index.js --name bot-baznas` di VPS agar otomatis hidup terus di latar belakang).
