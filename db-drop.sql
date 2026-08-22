-- ============================================================
-- (1) HAPUS SEMUA TABEL  — database: tambakromo
-- Tempel di konsol/editor D1, pilih "tambakromo", lalu jalankan.
-- Ini menghapus semua data (jamaah, users, zona, posisi, kejadian,
-- latihan, sesi, tahap, token). Indeks ikut terhapus otomatis.
-- ============================================================
DROP TABLE IF EXISTS token;
DROP TABLE IF EXISTS kejadian;
DROP TABLE IF EXISTS posisi;
DROP TABLE IF EXISTS zona;
DROP TABLE IF EXISTS latihan;
DROP TABLE IF EXISTS tahap;
DROP TABLE IF EXISTS sesi;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS jamaah;
