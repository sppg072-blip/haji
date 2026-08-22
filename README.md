# 🕌 IPHI TAMBAKROMO

**Tracking Amanah Mengawal Barisan · Awasi Kendali Rombongan · Optimalisasi Manajemen Operasional**

Sistem pemantauan regu jamaah Haji & Umrah agar **tidak ada jamaah tersesat**: dashboard ketua regu berbasis peta dengan zona ritual, check-in digital, SOS, pelacakan jamaah, dan gelang BLE untuk lansia.

Aplikasi ini punya dua mode:

- 🥾 **Simulasi** — latihan ibadah & fisik *sesuai jarak asli* sebelum berangkat. Zona ritual diletakkan di sekitar posisi peserta dengan proporsi jarak sebenarnya (hotel→masjid 2,5 km, →Mina ±7 km, dst), dilengkapi latihan jalan ber-odometer dan simulator perangkat.
- 🕋 **Tracking** — kendali rombongan di Makkah. Zona memakai koordinat asli; KaRu memantau regunya, check-in/SOS, gelang BLE.

## Peran & akses (ditegakkan di server)

| Peran | Akses |
|---|---|
| **Admin** | penuh + kelola jamaah + manajemen pengguna |
| **KaRom** (Ketua Rombongan) | semua regu |
| **KaRu** (Ketua Regu) | hanya regunya |

Autentikasi token + kata sandi di-hash. Akun awal (segera diganti): `admin`/123 · `karom`/123 · `karu1–karu5`/123456.

## Menjalankan lokal

Database: **`tambakromo`**.

```bash
npm install
npx wrangler d1 execute tambakromo --local --file=schema.sql
npx wrangler dev
# buka http://localhost:8787 — login dengan akun di atas; tabel + contoh (5 zona Makkah + 10 jamaah) dibuat otomatis.
```

### Reset database (mulai bersih)
```bash
# LOCAL :
npx wrangler d1 execute tambakromo --local --file=db-reset.sql
# REMOTE :
npx wrangler d1 execute tambakromo --remote --file=db-reset.sql   # harus `npx wrangler login` dulu
```
`db-reset.sql` = DROP semua tabel lalu CREATE skema baru (9 tabel) + index. Data contoh di-seed lagi oleh `/api/seed` saat login.

## Struktur

- `worker.js` — API JSON + auth token/peran + geofence (haversine) + pemisahan mode/sesi + seed
- `public/index.html` — aplikasi utama: toggle wajah (Simulasi/Tracking), navigasi role-aware (Dashboard, Kelola Jamaah, Pengguna, Setup Simulasi, Kalibrasi)
- `public/app.js` — logika frontend (auth, wajah, navigasi, dashboard, kelola, pengguna, simulasi)
- `public/jamaah.html` — kartu jamaah digital (QR, check-in, SOS, WA live location) — bisa dipakai di kedua mode (`?mode=`)
- `public/latihan.html` — latihan jalan mandiri ber-odometer (dibagikan pra-berangkat)
- `public/sim.html` — simulator perangkat Fase 2 & 3 (wajah Simulasi)
- `public/kartu-semua.html` — cetak kartu massal (100×138 mm)
- `public/admin.html` — pengalihan ke dashboard (manajemen sudah terintegrasi)
- `schema.sql` — skema D1: `jamaah`, `users`, `sesi`, `zona`, `posisi`, `kejadian`, `tahap`, `latihan`, `token`

## API (ringkas)

| Endpoint | Auth | Fungsi |
|---|---|---|
| `POST /api/login` · `POST /api/logout` · `GET /api/me` | — / token | masuk, keluar, info sesi |
| `GET /api/state?mode=&sesi=` | token | status lengkap per wajah/sesi |
| `POST /api/seed` | — | buat tabel + contoh (idempoten) |
| `POST /api/ping` · `POST /api/ble` | — | posisi app jamaah / gelang BLE |
| `POST /api/checkin` · `POST /api/sos` | — | check-in & SOS |
| `GET /api/jamaah/:id` | — | kartu publik per jamaah |
| `POST/PUT/DELETE /api/jamaah…` · `POST /api/jamaah/import` | token | pengelolaan jamaah |
| `POST /api/zone/init` · `POST /api/zone/makkah` · `POST /api/zone/set` | token | zona latihan proporsional / reset Makkah / kalibrasi |
| `GET/POST /api/sesi` | token | daftar & buat sesi latihan |
| `GET/POST /api/latihan` | — | catatan latihan (publik, dibagikan pra-berangkat) |
| `GET/POST/PUT/DELETE /api/users` | admin | manajemen pengguna |
| `POST /api/reset` | admin | bersihkan posisi/kejadian suatu sesi |

## Catatan

- Data **Simulasi** dan **Tracking** terpisah (`mode` + `sesi_id`), sehingga latihan tidak merusak pelacakan nyata.
- Simulator menggantikan perangkat nyata di lingkungan pengembangan; antarmuka server final dipakai aplikasi Android (Flutter) serta app radar BLE saat dibangun.
- Perangkat Fase 3: gelang iBeacon (rekomendasi) atau iTag generik (app iSearching, jangan dipair — cukup dipindai; ID = alamat MAC).
- Privasi: pelacakan bersifat opt-in, data lokasi bersifat sementara (retensi musim haji), selaras UU PDP 27/2022. Akses data pribadi (paspor, posisi) dibatasi oleh peran di server.
