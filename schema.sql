-- SIJAMA — Sistem Informasi & Keselamatan Jamaah (skema D1)
CREATE TABLE IF NOT EXISTS jamaah (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  paspor TEXT, hp TEXT, umur INTEGER, regu TEXT, hotel TEXT,
  punya_hp INTEGER DEFAULT 1,          -- 1 = bawa smartphone aktif (Fase 2), 0 = hanya gelang BLE (Fase 3)
  beacon_id TEXT,                       -- ID gelang iBeacon (mis. FSC-BP107D)
  catatan TEXT,
  foto TEXT                             -- foto jamaah (data-URI JPEG terkompres / URL)
);
CREATE TABLE IF NOT EXISTS zona (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  lat REAL, lng REAL, radius INTEGER,  -- meter (zona lingkaran)
  warna TEXT
);
CREATE TABLE IF NOT EXISTS posisi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jamaah_id TEXT NOT NULL,
  lat REAL, lng REAL, akurasi INTEGER,
  sumber TEXT,                          -- ping (app) | checkin | sos | ble (gelang terlihat radar)
  waktu TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kejadian (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jamaah_id TEXT,
  tipe TEXT,                            -- masuk_zona | keluar_zona | checkin | sos | ble_terlihat
  zona TEXT, keterangan TEXT, waktu TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posisi_j ON posisi(jamaah_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_kejadian_w ON kejadian(id DESC);
