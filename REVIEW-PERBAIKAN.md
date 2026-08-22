# Kajian & Masukan Perbaikan — IPHI TAMBAKROMO

> Basis: seluruh sumber di repo (worker.js, public/*.html, public/app.js, schema.sql, wrangler.toml, package.json).
> Prioritas: 🔴 Kritis (harus sebelum dipakai nyata) · 🟠 Tinggi · 🟡 Sedang · 🔵 Kosmetik/opsional.

---

## Ringkasan eksekutif

Arsitekturnya sehat dan mudah dipahami: satu Worker (API JSON + geofence) + aset statis + D1. Alur (check-in/SOS → ping HP → BLE → rangkaian 7 tahap → mode latihan → latihan jalan mandiri) sudah runtut dan "mudah didemokan". Yang paling menghambat **pemakaian nyata** bukan fitur, melainkan **tidak adanya proteksi akses di sisi server dan penyimpanan kata sandi polos**. Ada juga satu fitur utama yang benar-benar **rusak** (kalibrasi titik kunci) dan beberapa kebocoran informasi kecil.

---

## 1. Keamanan (🔴 prioritas tertinggi)

### 1.1 Tidak ada otorisasi / autentikasi di sisi server — KRITIS
Semua endpoint (`/api/state`, `/api/jamaah…`, `/api/zone/*`, `/api/users…`, `/api/reset`, `/api/seed`, `/api/ping`, `/api/ble`, `/api/checkin`, `/api/sos`) **bisa dipanggil siapa pun tanpa token**. `worker:74` hanya membedakan `/api/` vs aset; sisanya tidak pernah menegakkan peran.

Konsekuensi nyata:
- **Enumerasi & kebocoran data pribadi** — `GET /api/state` (worker:148–183) mengembalikan nama, paspor, HP, hotel, dan posisi **seluruh** jamaah kepada siapa pun tanpa perlu login.
- **Penghancuran data** — `POST /api/reset` (worker:382) menghapus semua posisi/kejadian/jamaah/zona; `DELETE /api/jamaah/:id` dan `DELETE /api/users/:id` bebas diakses.
- **Membuat admin baru** — `POST /api/users` (worker:354) tidak dicek peran; siapa pun bisa menambah akun `admin`.
- "Gate" di frontend (mis. `admin.html` `SESI.peran==='admin'`, `kartu-semua.html`) **hanya kosmetik** — bisa dilewati/dipalsukan lewat `localStorage`.

> Konsekuensi hukum: data ini termasuk data pribadi (nama, paspor, posisi real-time). Tanpa kontrol akses, ini bertentangan dengan semangat UU PDP 27/2022 yang juga disebut di README.

**Rekomendasi:** tambahkan sesi berbasis token.
1. Saat `POST /api/login`, buat token (mis. `timestamp.userId` + HMAC-SHA256 rahasia via `crypto.subtle`), simpan di tabel `sesi` (atau sebagai token stateless HMAC), kembalikan ke klien.
2. Semua endpoint (kecuali `/api/login` dan aset statis) wajib membaca header `Authorization: Bearer <token>` / cookie `HttpOnly`, lalu `ota()`.
3. **Terapkan peran di server** (jangan di JS frontend): `ketua-regu` hanya boleh melihat/bertindak pada `regu` miliknya; `ketrom` semua regu; `admin` penuh + manajemen pengguna.
4. `admin.html`/`kartu-semua.html` harus divalidasi dari respons server, bukan dari `localStorage`.

Contoh kerangka (ringkas):
```js
// di fetch(): sebelum routing
const sesi = await cekToken(req, DB);        // null bila invalid
if (path !== '/api/login' && !sesi) return j({ ok:false, error:'unauthorized' }, 401);
// lalu masukkan sesi.peran, sesi.regu ke handler.
```

### 1.2 Kata sandi disimpan polos (plaintext) — KRITIS
Tabel `users.sandi TEXT` (worker:78), login membandingkan `WHERE username=? AND sandi=?` (worker:92), dan admin/insert/update menyimpan `sandi` langsung (worker:360, 368–369). Password juga dikirim lewat request body plaintext (di HTTPS Worker domain ini OK, tapi tetap sebaiknya di-hash).

**Rekomendasi:**
- Hash dengan `crypto.subtle.digest('SHA-256', ...)` + salt, atau lebih baik PBKDF2/bcrypt. Simpan `sandi_hash` + `salt`.
- Jangan pernah mengembalikan kolom sandi; `GET /api/users` sudah benar memilih kolom tanpa sandi — pertahankan.
- **Wajibkan ganti sandi akun default** `admin/123`, `karom/123`, `karuN/123456` saat login pertama.

### 1.3 XSS tersimpan (stored XSS) melalui innerHTML — 🟠 tinggi
Nama, catatan, regu, keterangan kejadian, nama zona, dll. dimasukkan ke `innerHTML` tanpa escape, mis. `app.js:91,176–198,74,118,209–210`, `jamaah.html`, `admin.html`, `kartu-semua.html`. Karena data dibuat lewat admin/impor, risiko utamanya: jika akun admin bocor, atau nilai nama/catatan sengaja diset mengandung `<script>`/`<img onerror>`.

**Rekomendasi:** satu helper `esc()` lalu pakai di semua titik render, atau prefer `textContent`.
```js
const esc = s => String(s??'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
```
Terapkan minimal pada `m.nama`, `m.catatan`, `m.regu`, `m.paspor`, `k.keterangan`, `k.nama`, `z.nama`. Nilai dari input jamaah/klien juga harus divalidasi/dipangkas di server.

### 1.4 Kebocoran luas/PII di `/api/state` — 🟠 tinggi
`/api/state` memuat **foto base64** + semua kolom + posisi terakhir (worker:160–164). Ditambah 1.1, ini membocorkan paspor dan foto ke panggilan tanpa autentikasi.

**Rekomendasi:** pisahkan respons per peran. `ketua-regu` → hanya jamaah regunya + minimal kolom (tanpa paspor/foto bila tak perlu). Foto dipisah endpoint (mis. `/api/jamaah/:id/foto`) bila ingin hemat bytes. Jangan kirim `foto` ke poller 3 detik.

### 1.5 Lain-lain keamanan — 🟡
- **Brute force login** — tidak ada rate-limit / lockout. Tambahkan penundaan dan batas percobaan per pengguna/alamat IP.
- **CSRF** — bila memakai cookie sesi, tambahkan token CSRF atau gunakan header kustom (`X-Requested-With`) + `SameSite` cookie.
- **Konstanta zona di module** (worker:59–73 ZONA_MAKKAH) duplikat dengan seed — rawan divergensi. Pindahkan ke satu sumber + jangan hardcode koordinat di kode yang sama berulang.

---

## 2. Bug fungsional yang memutus fitur (🟠 tinggi)

### 2.1 Kalibrasi Titik Kunci RUSAK — dialog `#dlgKal` dan `toast()` tidak ada
Tombol **🎯 Kalibrasi Titik Kunci** memanggil `bukaKal()` (app.js:120–125) yang membaca `dlgKal`, `kalZona`, `kalNama`, `kalRadius` dan memanggil `dlgKal.showModal()`. Semua elemen ini **tidak ada** di `index.html`, dan `toast()` **tidak didefinisikan** di mana pun. Karena itu:
- Klik kalibrasi → `dlgKal.showModal is not a function` (karena `dlgKal` id tak ada → referensi null).
- Setiap `toast(...)` di `kirimKal`, `pilihMode`, `modeLatihan` juga akan melempar `ReferenceError: toast is not defined`.

Ini berarti **seluruh alur "kalibrasi titik kunci ke posisi saya" (fitur inti mode kennyataan) mati**, dan beberapa pesan error mode latihan ikut rusak.

**Perbaikan (tambahkan ke `index.html` sebelum `</body>`):**
```html
<dialog id="dlgKal">
  <h3 style="color:var(--hijau);margin-bottom:10px">🎯 Kalibrasi Titik Kunci</h3>
  <label>Titik kunci</label><select id="kalZona"></select>
  <label>Nama (opsional)</label><input id="kalNama" placeholder="isi nama baru bila perlu">
  <label>Radius (meter, opsional)</label><input id="kalRadius" type="number" placeholder="mis. 300">
  <div class="baris-tombol" style="justify-content:flex-end;margin-top:8px">
    <button class="b-abu" onclick="dlgKal.close()">Batal</button>
    <button class="b1" onclick="kirimKal()">📡 Gunakan Posisi Saya</button>
  </div>
</dialog>
<div id="toast" style="position:fixed;left:50%;transform:translateX(-50%);bottom:80px;background:#1F2A25;color:#fff;padding:10px 16px;border-radius:10px;font-size:12px;font-weight:700;z-index:3000;opacity:0;transition:.25s;pointer-events:none"></div>
```
```js
function toast(msg, tipe='ok'){ const t=document.getElementById('toast');
  t.style.background = tipe==='e' ? '#B4232A' : '#1F2A25'; t.textContent=msg; t.style.opacity='1';
  clearTimeout(toast._t); toast._t=setTimeout(()=>t.style.opacity='0', 2600); }
```

### 2.2 Check-in / SOS mengirim koordinat MAKKAH default saat GPS gagal — 🟠
`jamaah.html` `posisiLalu()`: bila geolocation gagal atau akurasi buruk, `cb(21.4225, 39.8262)` (Masjidil Haram) dipakai **tanpa memperingatkan**. Seorang jamaah yang menekan "Saya di sini" saat GPS gagal akan tampak "di Masjidil Haram", walau sebenarnya di tempat lain — laporan palsu justru merusak tujuan (tidak ada jamaah tersesat). Kontras dengan commit "tombol yang jujur".

**Rekomendasi:** jangan kirim posisi palsu secara diam-diam. Tampilkan pesan ("Lokasi tidak terbaca — coba di ruang terbuka / hubungi ketua regu") dan biarkan pengguna memutuskan; atau kirim `metode:'sos-gps-gagal'` dan tampilkan bendera di dashboard, bukan koordinat Haram.

### 2.3 Class CSS `zona-${m.zona}` tidak valid — 🟡
`app.js:181` menghasilkan `class="... zona-${m.zona}"` dengan nilai seperti `Masjidil Haram`, `di luar zona`, `≈ Mina (+45 m)` — mengandung spasi/karakter khusus sehingga beberapa class muncul sebagai beberapa class terpisah (`zona-Masjidil`, `Haram`). CSS `index.html` mendefinisikan `.jm.zona-Masjidil-Haram`, `.jm.zona-Mina`, dst. — **tidak akan cocok**, sehingga aksen warna kiri (merah/hijau) pada kartu jamaah hampir tidak pernah tampil.

**Perbaikan:** pakai id zona atau kode kanonik, bukan nama:
```js
const zonaCls = (p,zs) => { const z = zs.find(x=>x.id===... ) } // atau buat map nama→class
// mis. class="jm zona-hotel / zona-haram / zona-mina / zona-luar"
```

### 2.4 QR kartu massal memakai `/jamaah?id=` (clean URL) vs `/jamaah.html?id=` — 🟡
`kartu-semua.html` membuat QR `host + '/jamaah?id=' + m.id`, sedangkan seluruh tautan lain memakai `jamaah.html?id=...` (app.js:91, admin.html). Jika Worker+assets tidak memetakan `/jamaah` → `jamaah.html`, QR akan menuju halaman 404 — dan kartu cetak fisik tidak bisa digunakan.

**Rekomendasi:** samakan ke `host + '/jamaah.html?id=' + m.id`. Verifikasi perilaku clean URL di Worker; bila ingin dukungan clean URL, tambahkan pengalihan `/jamaah` → `/jamaah.html` di Worker.

---

## 3. Kualitas & pemeliharaan (🟡)

### 3.1 `schema.sql` tidak sinkron
`schema.sql` hanya berisi `jamaah`, `zona`, `posisi`, `kejadian`. Tabel `users`, `tahap`, `latihan` dibuat on-the-fly di worker (worker:78, 101–106, 317). Ini membuat dokumentasi skema menyesatkan dan menyulitkan `wrangler d1 execute --file=schema.sql` untuk instalasi bersih.

**Rekomendasi:** tambahkan tabel `users`, `tahap`, `latihan` ke `schema.sql` dengan kolom yang sama, plus index:
```sql
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, sandi_hash TEXT, salt TEXT, sandi TEXT, nama TEXT DEFAULT '', peran TEXT NOT NULL, regu TEXT DEFAULT '', aktif INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS tahap (urutan INTEGER PRIMARY KEY, nama TEXT NOT NULL, zona_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS latihan (...);
CREATE INDEX IF NOT EXISTS idx_jamaah_beacon ON jamaah(beacon_id);
```
(Pertahankan kolom `sandi` lama untuk migrasi, tapi jangan lagi menyimpan polos.)

### 3.2 Mode zona bersifat destruktif terhadap posisi jamaah — 🟡
`/api/zone/mode` (worker:280–314) menghapus semua zona lalu **menimpakan seluruh jamaah** ke posisi markas (`catatPosisiKejadian(DB, m.id, lat+…, lng+…, 'checkin', ...)`). Jika admin/kaRu keliru beralih mode, posisi nyata seluruh jamaah tertimpa, dan riwayat kejadian (masuk/keluar zona) jadi kacau.

**Rekomendasi:** jangan pindahkan jamaah secara massal; beri konfirmasi kuat; catat kejadian terpisah; atau set zona mode hanya di variabel/state (bukan kolom posisi jamaah), supaya posisi nyata tetap utuh.

### 3.3 `package.json` kurang beres — 🔵
`"main": "index.js"` (tidak ada file `index.js`), tidak ada script `dev`/`deploy`, `test` berisi stub `echo ... exit 1`. README menyuruh `npx wrangler dev`, jadi terpakai, tapi sebaiknya rapi:
```json
"scripts": { "dev": "wrangler dev", "deploy": "wrangler deploy", "db:init": "wrangler d1 execute tambakromo --local --file=schema.sql" }
```
Dan hilangkan `main` yang menunjuk ke file tak ada.

### 3.4 CSS variable `--text2` / `--text3` tidak terdefinisi — 🔵
`index.html` `:root` tidak mendefinisikannya, tapi `app.js` `renderJarak` memakai `var(--text2)` dan `renderTahap` memakai `var(--text3)` → warna fallback (hitam). Tambahkan ke `:root` (mis. `--text2:#33423B; --text3:#8A9A90`).

### 3.5 Beberapa hal kecil
- `app.js` `renderTahap` menyetel `aktif` yang tak dipakai (baris 108). Bersihkan.
- Marker Leaflet tidak dihapus saat jamaah dihapus dari daftar (kecuali saat filter peran kaRu). Tambah pembersihan.
- `stat.sosAktif` dihitung server atas seluruh data; setelah filter peran kaRu, `renderStat` memakai nilai lama sehingga bisa over-count SOS regu lain. Hitung ulang setelah filter.
- `latihanTot` hanya agregat per `jamaah_id`; latihan mandiri dari `latihan.html` (tanpa id) tersimpan dengan `jamaah_id=''` sehingga tak muncul di dashboard — ini memang intensional, tapi pastikan dokumentasi menjelaskannya.

---

## 4. Ketahanan, UX & performa (🔵/🟡)

- **Polling 3 detik + payload penuh (turut foto base64)** — untuk 10–20 jamaah OK, untuk 100+ menjadi boros bandwidth & biaya. Pertimbangkan: endpoint state ringan (tanpa foto/paspor) dan pengiriman `Last-Modified`/`ETag`, atau WebSocket bila ingin real-time. Simulator/simulasi cukup menjaga scalable.
- **Geolocation butuh secure context** — saat `wrangler dev` diakses via IP LAN (bukan HTTPS), `navigator.geolocation` diblokir browser. Untuk uji HP di lapangan, sediakan sertifikat (mis. `wrangler dev --local` + HTTPS, atau deploy ke domain). Catat ini di README.
- **Validasi input** — banyak `request.json()` tanpa `try/catch` (body rusak → 500), `POST /api/ble` tidak memvalidasi `lat/lng` (bisa `undefined` ke bind), mode latihan kurang memvalidasi `punya_hp`. Tambahkan helper `jsonBody()` yang aman + validate.
- **Aksesibilitas** — dialog tanpa `aria-label`, legenda peta kecil. Perbaikan ringan (label `<dialog>`, kontras, ukuran target sentuh) meningkatkan pemakaian lansia/pendamping.
- **Lokalisasi waktu** — timestamp semua UTC; untuk laporan di Indonesia tampilkan zona `Asia/Jakarta` (`toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})`) di frontend supaya log "menit lalu" konsisten.

---

## 5. Arsitektur & skalabilitas (🟡)

- `worker.js` ±392 baris monolit (routing + ORM-ish + geofence + seed + mode + latihan + users). Untuk fase 2 (app Flutter) & 3 (app BLE radar) yang akan menyusul, sebaiknya **pisah**:
  - `lib/geo.js` (`jarakM`, `zonaTerdekat`, `dLat/dLng`) — agar diuji terpisah dan dipakai kembali.
  - `lib/auth.js` (hash, token, `ota` per peran).
  - `lib/db.js` (prepared statements terpusat).
  - `routes/*.js` per domain (state, jamaah, pemantauan, users, latihan).
- **Geofence + tahap** logic di `catatPosisiKejadian` (worker:27–67) banyak query berurutan per ping. Bisa dioptimalkan: satu query untuk zona terakhir, load zona sekali per request, dan tulis kejadian memakai `DB.batch`.
- **Retensi data** — README menyebut retensi musim haji, tapi tak ada pembersih. Tambah job terjadwal (`cron`) untuk hapus `posisi`/`kejadian`/`latihan` lebih tua dari X hari.
- **Konfigurasi** — `wrangler.toml` tak menetapkan `compatibility_flags` (mis. `nodejs_compat` bila nanti pakai `crypto`/`Buffer`) dan belum ada `observability`/`vars` untuk rahasia (ganti token HMAC via vars, bukan hardcode).

---

## 6. Rekomendasi urutan kerja

| No | Item | Prioritas | Estimasi |
|----|------|-----------|----------|
| 1 | Otorisasi token + peran di server (1.1) | 🔴 | besar |
| 2 | Hash kata sandi (1.2) + ganti sandi default | 🔴 | kecil-sedang |
| 3 | Escape XSS di semua render (1.3) | 🟠 | sedang |
| 4 | Batasi PII / endpoint per peran (1.4) | 🟠 | sedang |
| 5 | **Perbaiki kalibrasi + `toast` (2.1)** | 🟠 | kecil |
| 6 | Jangan kirim posisi palsu saat GPS gagal (2.2) | 🟠 | kecil |
| 7 | Class zona + QR clean-URL (2.3/2.4) | 🟡 | kecil |
| 8 | Sync `schema.sql` + index (3.1) | 🟡 | kecil |
| 9 | Non-destruktif mode zona (3.2) | 🟡 | sedang |
| 10 | Validasi input, cron retensi, optimasi polling (4/5) | 🟡 | sedang |
| 11 | `package.json`, `--text*`, kecil lainnya (3.3–3.5) | 🔵 | kecil |

---

## 7. Yang sudah baik 👏

- **Desain pemisahan peran & mode Latihan/Kenyataan** — konsep bagus dan dipakai untuk demo maupun latihan pra-berangkat.
- **Geofence haversine + toleransi GPS (±200 m)** — pendekatan zona lingkaran yang jujur dan bisa dikalibrasi.
- **Rangkaian 7 tahap otomatis (masuk zona berikutnya → maju)** — logika jelas dan mudah dipahami (worker:54–64).
- **Selalu kompres foto** ke 360px di klien (`pilihFoto`) — efisien untuk D1.
- **`GET /api/users` sudah menyembunyikan sandi** — bagus, pertahankan.
- **Fallback BLE untuk lansia & "last-seen"** — nilai kemanusiaan tinggi, dan phase-2/3 diisolasi dengan jelas.
- **README terstruktur** — fase, tabel endpoint, catatan privasi. Sudah cukup terbaca.

---

*Ditinjau 22 Agustus 2026. Referensi baris mengikuti file saat ini di repo; bila Anda menerapkan sebagian, saya bisa bantu menulis diff/patch atau membangun ulang bagian tertentu.*
