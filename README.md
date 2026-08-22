# 🕌 SISTEM TAMBAKROMO

**T**racking **A**manah **M**engawal **B**arisan — **A**wasi **K**endali **R**ombongan, **O**ptimalisasi **M**anajemen **O**perasional

Sistem pemantauan regu jamaah Haji & Umrah agar **tidak ada jamaah tersesat**: dashboard ketua regu berbasis peta dengan zona ritual Makkah (Masjidil Haram, Mina, Arafah, Muzdalifah, hotel), check-in digital, SOS, pelacakan jamaah, dan gelang BLE untuk lansia.

## Fase

| Fase | Fitur | Status |
|---|---|---|
| **1 — Dashboard Ketua Regu** | Peta zona ritual, daftar jamaah live, check-in (formulir/impor tempel Excel), kartu jamaah digital ber-QR + tombol "Saya di sini" + SOS, log kejadian, fallback WhatsApp live location | ✅ jalan |
| **2 — Pelacakan jamaah** | API `POST /api/ping` untuk aplikasi Android jamaah + **simulator** pergerakan (bukti alur end-to-end tanpa perangkat) | ✅ API + simulator |
| **3 — Gelang BLE lansia** | API `POST /api/ble` (radar HP mengirim deteksi beacon) + simulator; jamaah tanpa smartphone tetap terpantau (last-seen) | ✅ API + simulator |

## Menjalankan lokal

```bash
npm install
npx wrangler d1 execute tambakromo --local --file=schema.sql
npx wrangler dev
# buka http://localhost:8787 — data contoh (5 zona + 10 jamaah) tersuntik otomatis
```

## Struktur

- `worker.js` — API JSON + geofence (haversine terhadap zona lingkaran) + seed
- `public/index.html` — dashboard ketua regu (peta Leaflet, responsif HP/tablet: tab bawah)
- `public/admin.html` — kelola jamaah (tambah/ubah/hapus/impor tempel dari Excel)
- `public/jamaah.html` — kartu jamaah digital (QR, check-in, SOS, WA live location)
- `public/sim.html` — panel simulator Fase 2 & 3
- `schema.sql` — skema D1: `jamaah`, `zona`, `posisi`, `kejadian`

## API

| Endpoint | Fungsi |
|---|---|
| `POST /api/seed` | suntik data contoh (idempoten) |
| `GET /api/state` | status lengkap (jamaah+posisi terakhir+zona, kejadian, statistik) |
| `POST /api/ping` | posisi dari aplikasi jamaah (Fase 2) |
| `POST /api/ble` | deteksi gelang BLE oleh radar HP (Fase 3) |
| `POST /api/checkin` · `POST /api/sos` | check-in & SOS (Fase 1) |
| `POST/PUT/DELETE /api/jamaah…` · `POST /api/jamaah/import` | pengelolaan jamaah |

## Catatan

- Simulator menggantikan perangkat nyata di lingkungan pengembangan; antarmuka server final dan langsung dipakai aplikasi Android (Flutter) serta app radar BLE saat dibangun.
- Perangkat yang didukung Fase 3: gelang iBeacon (rekomendasi) atau iTag generik (app iSearching, jangan dipair — cukup dipindai; ID = alamat MAC).
- Privasi: pelacakan bersifat opt-in, data lokasi bersifat sementara (retensi musim haji), selaras UU PDP 27/2022.
