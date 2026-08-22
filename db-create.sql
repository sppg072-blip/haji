-- ============================================================
-- (2) BUAT SEMUA TABEL + INDEX  — database: tambakromo
-- Tempel di konsol/editor D1 (setelah (1) dijalankan), lalu jalankan.
-- Data contoh diisi otomatis oleh aplikasi saat login (/api/seed).
-- ============================================================

CREATE TABLE IF NOT EXISTS jamaah (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  paspor TEXT, hp TEXT, umur INTEGER, regu TEXT, hotel TEXT,
  punya_hp INTEGER DEFAULT 1,               -- 1 = bawa smartphone (Fase 2)
  punya_gelang INTEGER DEFAULT 0,           -- 1 = memakai gelang BLE (Fase 3) — boleh bersamaan dengan HP
  beacon_id TEXT,
  catatan TEXT,
  foto TEXT,                                -- data-URI JPEG terkompres / URL
  tahap INTEGER DEFAULT 1,                  -- tahap rangkaian ibadah (1..7)
  latihan_token TEXT                        -- identitas pribadi untuk link latihan mandiri
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  sandi TEXT,                               -- legacy plaintext (migrasi); sandi_hash dipakai utk akun baru
  sandi_hash TEXT,
  salt TEXT,
  nama TEXT DEFAULT '',
  peran TEXT NOT NULL,                      -- admin | ketrom | ketua-regu
  regu TEXT DEFAULT '',
  wa TEXT DEFAULT '',                       -- nomor WA ketua regu (untuk notifikasi check-in/SOS)
  aktif INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sesi (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  mode TEXT NOT NULL,                       -- latihan | nyata
  lokasi TEXT DEFAULT 'makkah',             -- makkah | indonesia (Tracking bisa di kedua lokasi)
  regu TEXT DEFAULT '',
  waktu TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS zona (
  id TEXT NOT NULL,
  sesi_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  nama TEXT NOT NULL,
  lat REAL, lng REAL, radius INTEGER,       -- meter (zona lingkaran)
  warna TEXT,
  PRIMARY KEY (sesi_id, id)                 -- id zona boleh berulang antar sesi/wajah
);

CREATE TABLE IF NOT EXISTS posisi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sesi_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  jamaah_id TEXT NOT NULL,
  lat REAL, lng REAL, akurasi INTEGER,
  sumber TEXT,                              -- ping | checkin | sos | ble
  waktu TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kejadian (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sesi_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  jamaah_id TEXT,
  tipe TEXT,                                -- masuk_zona | keluar_zona | checkin | sos | ble_terlihat | tahap
  zona TEXT, keterangan TEXT, waktu TEXT NOT NULL,
  ditangani INTEGER DEFAULT 0               -- tanda tindak lanjut (utk SOS)
);

CREATE TABLE IF NOT EXISTS tahap (
  urutan INTEGER PRIMARY KEY,
  nama TEXT NOT NULL,
  zona_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS latihan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sesi_id TEXT,
  mode TEXT DEFAULT 'latihan',
  jamaah_id TEXT,
  nama TEXT,
  ritual INTEGER,                           -- indeks ritual (0..8) untuk progres per jenis
  target_m INTEGER, jarak_m REAL, durasi_s INTEGER,
  selesai INTEGER DEFAULT 0,
  waktu TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS token (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  waktu TEXT NOT NULL,
  expires TEXT NOT NULL
);

-- INDEX
CREATE INDEX IF NOT EXISTS idx_posisi ON posisi(jamaah_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_kejadian ON kejadian(id DESC);
CREATE INDEX IF NOT EXISTS idx_zona_mode ON zona(sesi_id, mode);
CREATE INDEX IF NOT EXISTS idx_posisi_mode ON posisi(sesi_id, mode, jamaah_id);
CREATE INDEX IF NOT EXISTS idx_jamaah_beacon ON jamaah(beacon_id);
CREATE INDEX IF NOT EXISTS idx_jamaah_latihan_token ON jamaah(latihan_token);

-- SELESAI. Buka aplikasi & login untuk memicu /api/seed
-- (membuat akun default + 10 jamaah + 5 zona Makkah + sesi 'live').
