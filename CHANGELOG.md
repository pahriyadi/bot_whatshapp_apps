# Catatan Pembaruan (Changelog) — Bot WA BAZNAS

## v2.0.0 (2026-12-19)
- **Gambar QRIS Otomatis di Menu DM `2`:** Upload gambar QRIS resmi BAZNAS di dashboard; otomatis dikirim beserta keterangan saat pengirim mengetik `2`.
- **Kalkulator Zakat via Chat:** Pengirim dapat mengetik `zakat 10000000` atau `zakat 10jt` untuk menghitung zakat 2,5% + cek nisab + panduan otomatis di pesan pembuka.
- **Menu `5` Program Unggulan BAZNAS Kabupaten Sumbawa:** Informasi resmi *Sumbawa Cerdas*, *Sumbawa Sehat*, *Sumbawa Makmur*, *Sumbawa Peduli*, dan *Sumbawa Taqwa*.
- **Tracking Versi & Changelog di Dashboard:** Menampilkan nomor versi aktif, hash commit Git, dan daftar pembaruan langsung di dashboard serta `/health`.

## v1.5.0 (2026-12-18)
- **Ketahanan Sistem:** Reconnect *exponential backoff*, pembersihan memori cooldown berkala, batas aman penerima broadcast (`maxBroadcastTargets`), jeda acak anti-spam (3–7 detik), dan tombol **Batalkan Pengiriman**.
- **Auto-Balas Chat Pribadi (DM / Japri) Menu ZIS:** Dukungan JID `@lid` & `@s.whatsapp.net` dengan menu resmi BAZNAS Kabupaten Sumbawa (`1`–`4`).
- **Kategori ZIS & Verifikasi Admin:** Deteksi otomatis kategori (`Zakat`, `Infak`, `Sedekah`, `Umum`) + tombol status *Belum Dicek / Sudah Dicatat* pada Riwayat Transfer.
- **Broadcast Lampiran & Pesan Terjadwal:** Kirim gambar/poster/PDF hingga 3,5 MB dan jadwal kirim otomatis (sekali, harian, mingguan) zona WITA.
- **Audit Log & 1-Klik Backup/Restore:** Catatan aktivitas multi-admin serta download/restore arsip JSON sistem.

## v1.4.0 (2026-12-17)
- **Navigasi Sidebar & Upload Branding:** Tampilan dashboard bertab sidebar, upload logo & favicon sendiri ke `data/`.
- **Kirim ke Banyak Grup & Kontak HP:** Sinkronisasi kontak HP (`resyncAppState`), tambah kontak manual, dan kirim ke banyak nomor personal sekaligus (upgrade `@whiskeysockets/baileys` ke `v7.2.3`).
- **Notifikasi Email SMTP & Keamanan Login:** Peringatan email saat bot logout (`nodemailer`), rate limiting login, dan opsi wajib Login Google.

## v1.3.0 (2026-12-17)
- Rekap riwayat transfer + export CSV, variabel dinamis `{nama}` & `{grup}`, template balasan per grup, tombol jeda cepat, jam operasional WITA, dan notifikasi webhook logout.

## v1.2.0 (2026-12-17)
- Login Google OAuth 2.0 + whitelist `ADMIN_EMAILS`, dukungan subfolder `/wa_blass`, `.cpanel.yml`, dan endpoint webhook auto-deploy GitHub (`/webhook/deploy`).

## v1.1.0 (2026-12-17)
- Konversi menjadi Web App Express.js dengan dashboard scan QR di browser, editor `config.json`, log aktivitas real-time, dan login admin.

## v1.0.0 (2026-12-17)
- Rilis awal bot WhatsApp CLI (`@whiskeysockets/baileys`) untuk auto-balas bukti transfer di grup BAZNAS.
