/* IPHI TAMBAKROMO — Tracking Amanah Mengawal Barisan
   Simulasi (latihan, sesuai jarak asli, pra-berangkat)
   Tracking (kenyataan / Makkah, KaRu mengawal rombongan)

   Desain:
   - Autentikasi token (Bearer) + hash kata sandi (SHA-256 + salt via Web Crypto).
   - Otorisasi peran DI SERVER (admin | ketrom | ketua-regu).
   - Pemisahan data per WAJAH (mode='latihan'|'nyata') dan per SESI latihan.
   - Geofence = jarak haversine terhadap zona lingkaran. */

const JSON_HDR = { 'content-type': 'application/json; charset=utf-8' };
const j = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HDR });
const nowISO = () => new Date().toISOString();

/* ---------- util geo ---------- */
function jarakM(aLat, aLng, bLat, bLng) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
const mToLat = (m) => m / 111320;
// offset longitude tergantung lintang (koreksi cos)
const mToLng = (m, lat) => m / (111320 * Math.cos(lat * Math.PI / 180));

function zonaTerdekat(zonas, lat, lng) {
  let terbaik = null;
  for (const z of zonas) {
    const d = jarakM(lat, lng, z.lat, z.lng);
    if (d <= z.radius && (!terbaik || d < terbaik.jarak)) terbaik = { id: z.id, zona: z.nama, jarak: Math.round(d) };
  }
  return terbaik;
}

/* ---------- util kripto (Web Crypto) ---------- */
async function sha256Hex(str) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function buatSandi(sandi) {
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
  const hash = await sha256Hex(salt + ':' + sandi);
  return { salt, hash };
}
function tokenAcak() {
  const tok = [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('');
  return 't_' + tok;
}

/* ---------- util data ---------- */
async function semuaJamaah(DB, mode, sesiId) {
  const { results } = await DB.prepare('SELECT * FROM jamaah ORDER BY nama').all();
  return results || [];
}
async function zona(DB, mode, sesiId) {
  const { results } = await DB.prepare('SELECT * FROM zona WHERE mode=? AND sesi_id=? ORDER BY nama').bind(mode, sesiId).all();
  return results || [];
}
async function catatPosisiKejadian(DB, mode, sesiId, jamaahId, lat, lng, sumber, akurasi) {
  const t = nowISO();
  await DB.prepare('INSERT INTO posisi (sesi_id, mode, jamaah_id, lat, lng, akurasi, sumber, waktu) VALUES (?,?,?,?,?,?,?,?)')
    .bind(sesiId, mode, jamaahId, lat, lng, akurasi || null, sumber, t).run();
  const zonas = await zona(DB, mode, sesiId);
  const zt = zonaTerdekat(zonas, lat, lng);
  const zonaSekarang = zt ? zt.zona : null;
  const prev = await DB.prepare(
    `SELECT p.lat, p.lng FROM posisi p WHERE p.sesi_id=? AND p.mode=? AND p.jamaah_id=? AND p.id < (SELECT MAX(id) FROM posisi WHERE sesi_id=? AND mode=? AND jamaah_id=?) ORDER BY p.id DESC LIMIT 1`
  ).bind(sesiId, mode, jamaahId, sesiId, mode, jamaahId).first();
  let zonaSebelum = null;
  if (prev) { const pz = zonaTerdekat(zonas, prev.lat, prev.lng); zonaSebelum = pz ? pz.zona : null; }
  const kejadian = [];
  if (sumber === 'sos') kejadian.push(['sos', zonaSekarang, 'Tombol SOS ditekan jamaah']);
  if (sumber === 'checkin') kejadian.push(['checkin', zonaSekarang, `Check-in${zt ? ' — ' + zonaSekarang : ' (di luar zona)'}`]);
  if (zonaSekarang && zonaSekarang !== zonaSebelum) kejadian.push(['masuk_zona', zonaSekarang, `Masuk zona ${zonaSekarang}`]);
  else if (!zonaSekarang && zonaSebelum) kejadian.push(['keluar_zona', zonaSebelum, `Keluar dari zona ${zonaSebelum}`]);
  if (sumber === 'ble') kejadian.push(['ble_terlihat', zonaSekarang, `Gelang terdeteksi radar HP${zt ? ' — ' + zonaSekarang : ''}`]);
  /* Rangkaian 7 tahap: masuk zona tahap berikutnya -> maju */
  if (zt && zonaSebelum !== zonaSekarang) {
    const jm = await DB.prepare('SELECT tahap FROM jamaah WHERE id=?').bind(jamaahId).first();
    const tahapSkrg = (jm && jm.tahap) || 1;
    const lanjut = await DB.prepare('SELECT * FROM tahap WHERE urutan=?').bind(tahapSkrg + 1).first();
    if (lanjut && lanjut.zona_id === zt.id) {
      await DB.prepare('UPDATE jamaah SET tahap=? WHERE id=?').bind(tahapSkrg + 1, jamaahId).run();
      kejadian.push(['tahap', zonaSekarang, `TAHAP ${lanjut.urutan}/7 TERCAPAI: ${lanjut.nama}`]);
    }
  }
  for (const k of kejadian) {
    await DB.prepare('INSERT INTO kejadian (sesi_id, mode, jamaah_id, tipe, zona, keterangan, waktu) VALUES (?,?,?,?,?,?,?)')
      .bind(sesiId, mode, jamaahId, k[0], k[1], k[2], t).run();
  }
  return { zonaSekarang, kejadian };
}

/* ---------- skema & seed idempoten ---------- */
async function kolomAda(DB, tabel, kolom) {
  const { results } = await DB.prepare(`PRAGMA table_info(${tabel})`).all();
  return (results || []).some(c => c.name === kolom);
}
/* pastikan sebuah kolom ada di tabel (tambah bila skema lama belum punya) */
async function pastikanKolom(DB, tabel, kolom, definisi) {
  if (!(await kolomAda(DB, tabel, kolom))) {
    try { await DB.prepare(`ALTER TABLE ${tabel} ADD COLUMN ${kolom} ${definisi}`).run(); }
    catch (e) { console.error('migrasi gagal:', tabel + '.' + kolom, e && e.message); }
  }
}
/* Migrasi D1 dari skema lama (4 tabel) ke skema baru (9 tabel) tanpa kehilangan data.
   CREATE TABLE IF NOT EXISTS tidak menambah kolom ke tabel yang sudah ada, jadi kita
   tambahkan kolom baru & ubah PRIMARY KEY zona secara eksplisit. */
async function migrasi(DB) {
  // jamaah.tahap
  if (!(await kolomAda(DB, 'jamaah', 'tahap'))) {
    try { await DB.prepare('ALTER TABLE jamaah ADD COLUMN tahap INTEGER DEFAULT 1').run(); } catch (e) {}
  }
  // jamaah.latihan_token (identitas pribadi latihan)
  if (!(await kolomAda(DB, 'jamaah', 'latihan_token'))) {
    try { await DB.prepare('ALTER TABLE jamaah ADD COLUMN latihan_token TEXT').run(); } catch (e) {}
  }
  // latihan.ritual (penanda jenis ritual)
  if (!(await kolomAda(DB, 'latihan', 'ritual'))) {
    try { await DB.prepare('ALTER TABLE latihan ADD COLUMN ritual INTEGER').run(); } catch (e) {}
  }
  // users.wa (nomor WA ketua regu)
  if (!(await kolomAda(DB, 'users', 'wa'))) {
    try { await DB.prepare('ALTER TABLE users ADD COLUMN wa TEXT').run(); } catch (e) {}
  }
  // jamaah.punya_gelang: dukung jamaah ber-HP DAN gelang sekaligus
  if (!(await kolomAda(DB, 'jamaah', 'punya_gelang'))) {
    try { await DB.prepare('ALTER TABLE jamaah ADD COLUMN punya_gelang INTEGER DEFAULT 0').run(); } catch (e) {}
  }
  // backfill: yang tidak ber-HP dianggap memakai gelang; juga yang sudah terdaftar beacon_id
  try { await DB.prepare('UPDATE jamaah SET punya_gelang=1 WHERE punya_hp=0 OR (beacon_id IS NOT NULL AND beacon_id != ?)').bind('').run(); } catch (e) {}
  // kejadian.ditangani (penanda tindak lanjut SOS)
  if (!(await kolomAda(DB, 'kejadian', 'ditangani'))) {
    try { await DB.prepare('ALTER TABLE kejadian ADD COLUMN ditangani INTEGER DEFAULT 0').run(); } catch (e) {}
  }
  // sesi: lokasi (makkah | indonesia) & regu — dipakai /api/zone/init, /api/zone/track, /api/sesi
  await pastikanKolom(DB, 'sesi', 'lokasi', "TEXT DEFAULT 'makkah'");
  await pastikanKolom(DB, 'sesi', 'regu', "TEXT DEFAULT ''");
  await pastikanKolom(DB, 'sesi', 'nama', 'TEXT');
  await pastikanKolom(DB, 'sesi', 'mode', "TEXT DEFAULT 'latihan'");
  await pastikanKolom(DB, 'sesi', 'waktu', 'TEXT');
  // posisi & kejadian: sesi_id, mode
  for (const t of ['posisi', 'kejadian']) {
    if (!(await kolomAda(DB, t, 'sesi_id'))) { try { await DB.prepare(`ALTER TABLE ${t} ADD COLUMN sesi_id TEXT`).run(); } catch (e) {} }
    if (!(await kolomAda(DB, t, 'mode'))) { try { await DB.prepare(`ALTER TABLE ${t} ADD COLUMN mode TEXT`).run(); } catch (e) {} }
  }
  // zona: tambah kolom lalu pastikan PK komposit (sesi_id, id)
  if (!(await kolomAda(DB, 'zona', 'sesi_id'))) { try { await DB.prepare('ALTER TABLE zona ADD COLUMN sesi_id TEXT').run(); } catch (e) {} }
  if (!(await kolomAda(DB, 'zona', 'mode'))) { try { await DB.prepare('ALTER TABLE zona ADD COLUMN mode TEXT').run(); } catch (e) {} }  const zi = (await DB.prepare('PRAGMA table_info(zona)').all()).results || [];
  const pk = zi.filter(c => c.pk > 0).map(c => c.name);
  const komposit = pk.length === 2 && pk.includes('sesi_id');
  if (!komposit) {
    try {
      await DB.prepare('DROP TABLE IF EXISTS zona_lama').run();
      await DB.prepare('ALTER TABLE zona RENAME TO zona_lama').run();
      await DB.prepare('CREATE TABLE zona (id TEXT NOT NULL, sesi_id TEXT NOT NULL, mode TEXT NOT NULL, nama TEXT NOT NULL, lat REAL, lng REAL, radius INTEGER, warna TEXT, PRIMARY KEY (sesi_id, id))').run();
      await DB.prepare('INSERT INTO zona (id, sesi_id, mode, nama, lat, lng, radius, warna) SELECT id, COALESCE(sesi_id, ?), COALESCE(mode, ?), nama, lat, lng, radius, warna FROM zona_lama').bind('live', 'nyata').run();
      await DB.prepare('DROP TABLE zona_lama').run();
    } catch (e) {}
  }
  // backfill data lama ke sesi live/nyata
  for (const t of ['posisi', 'kejadian', 'zona']) {
    try { await DB.prepare(`UPDATE ${t} SET sesi_id=? WHERE sesi_id IS NULL`).bind('live').run(); } catch (e) {}
    try { await DB.prepare(`UPDATE ${t} SET mode=? WHERE mode IS NULL`).bind('nyata').run(); } catch (e) {}
  }
  /* Jaring pengaman terakhir: pastikan SEMUA kolom yang ditulis API ada,
     berapa pun tua skema DB-nya (mis. users tanpa sandi_hash, jamaah tanpa tahap). */
  {
    const perlu = {
      jamaah: [['paspor','TEXT'],['hp','TEXT'],['umur','INTEGER'],['regu','TEXT'],['hotel','TEXT'],['punya_hp','INTEGER DEFAULT 1'],['punya_gelang','INTEGER DEFAULT 0'],['beacon_id','TEXT'],['catatan','TEXT'],['foto','TEXT'],['tahap','INTEGER DEFAULT 1'],['latihan_token','TEXT']],
      users: [['sandi','TEXT'],['sandi_hash','TEXT'],['salt','TEXT'],['nama',"TEXT DEFAULT ''"],['peran','TEXT'],['regu',"TEXT DEFAULT ''"],['wa',"TEXT DEFAULT ''"],['aktif','INTEGER DEFAULT 1']],
      sesi: [['nama','TEXT'],['mode','TEXT'],['lokasi',"TEXT DEFAULT 'makkah'"],['regu',"TEXT DEFAULT ''"],['waktu','TEXT']],
      zona: [['sesi_id','TEXT'],['mode','TEXT'],['nama','TEXT'],['lat','REAL'],['lng','REAL'],['radius','INTEGER'],['warna','TEXT']],
      posisi: [['sesi_id','TEXT'],['mode','TEXT'],['jamaah_id','TEXT'],['lat','REAL'],['lng','REAL'],['akurasi','INTEGER'],['sumber','TEXT'],['waktu','TEXT']],
      kejadian: [['sesi_id','TEXT'],['mode','TEXT'],['jamaah_id','TEXT'],['tipe','TEXT'],['zona','TEXT'],['keterangan','TEXT'],['waktu','TEXT'],['ditangani','INTEGER DEFAULT 0']],
      latihan: [['sesi_id','TEXT'],['mode',"TEXT DEFAULT 'latihan'"],['jamaah_id','TEXT'],['nama','TEXT'],['ritual','INTEGER'],['target_m','INTEGER'],['jarak_m','REAL'],['durasi_s','INTEGER'],['selesai','INTEGER DEFAULT 0'],['waktu','TEXT']],
      token: [['token','TEXT'],['user_id','TEXT'],['waktu','TEXT'],['expires','TEXT']],
    };
    for (const [tabel, koloms] of Object.entries(perlu)) {
      for (const [kolom, def] of koloms) await pastikanKolom(DB, tabel, kolom, def);
    }
  }
}

async function skema(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS jamaah (id TEXT PRIMARY KEY, nama TEXT NOT NULL, paspor TEXT, hp TEXT, umur INTEGER, regu TEXT, hotel TEXT, punya_hp INTEGER DEFAULT 1, punya_gelang INTEGER DEFAULT 0, beacon_id TEXT, catatan TEXT, foto TEXT, tahap INTEGER DEFAULT 1, latihan_token TEXT)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, sandi TEXT, sandi_hash TEXT, salt TEXT, nama TEXT DEFAULT '', peran TEXT NOT NULL, regu TEXT DEFAULT '', wa TEXT DEFAULT '', aktif INTEGER DEFAULT 1)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS sesi (id TEXT PRIMARY KEY, nama TEXT NOT NULL, mode TEXT NOT NULL, lokasi TEXT DEFAULT 'makkah', regu TEXT DEFAULT '', waktu TEXT NOT NULL)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS zona (id TEXT NOT NULL, sesi_id TEXT NOT NULL, mode TEXT NOT NULL, nama TEXT NOT NULL, lat REAL, lng REAL, radius INTEGER, warna TEXT, PRIMARY KEY (sesi_id, id))`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS posisi (id INTEGER PRIMARY KEY AUTOINCREMENT, sesi_id TEXT NOT NULL, mode TEXT NOT NULL, jamaah_id TEXT NOT NULL, lat REAL, lng REAL, akurasi INTEGER, sumber TEXT, waktu TEXT NOT NULL)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS kejadian (id INTEGER PRIMARY KEY AUTOINCREMENT, sesi_id TEXT NOT NULL, mode TEXT NOT NULL, jamaah_id TEXT, tipe TEXT, zona TEXT, keterangan TEXT, waktu TEXT NOT NULL, ditangani INTEGER DEFAULT 0)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS tahap (urutan INTEGER PRIMARY KEY, nama TEXT NOT NULL, zona_id TEXT NOT NULL)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS latihan (id INTEGER PRIMARY KEY AUTOINCREMENT, sesi_id TEXT, mode TEXT DEFAULT 'latihan', jamaah_id TEXT, nama TEXT, ritual INTEGER, target_m INTEGER, jarak_m REAL, durasi_s INTEGER, selesai INTEGER DEFAULT 0, waktu TEXT NOT NULL)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS token (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, waktu TEXT NOT NULL, expires TEXT NOT NULL)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS kalibrasi (id INTEGER PRIMARY KEY AUTOINCREMENT, waktu TEXT NOT NULL, lokasi TEXT, mode TEXT, sesi_id TEXT, zona_id TEXT, zona_nama TEXT, lat REAL, lng REAL, radius INTEGER, sumber TEXT, oleh TEXT)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS absensi_event (id TEXT PRIMARY KEY, nama TEXT NOT NULL, regu TEXT DEFAULT '', mode TEXT DEFAULT 'nyata', lokasi TEXT DEFAULT 'makkah', waktu TEXT NOT NULL, ditutup INTEGER DEFAULT 0, oleh TEXT DEFAULT '')`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS absensi (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL, jamaah_id TEXT NOT NULL, status TEXT DEFAULT 'hadir', sumber TEXT DEFAULT 'radar', waktu TEXT NOT NULL, lat REAL, lng REAL, oleh TEXT DEFAULT '', UNIQUE(event_id, jamaah_id))`).run();
  await DB.prepare('CREATE INDEX IF NOT EXISTS idx_posisi ON posisi(jamaah_id, id DESC)').run();
  await DB.prepare('CREATE INDEX IF NOT EXISTS idx_kejadian ON kejadian(id DESC)').run();
  await DB.prepare('CREATE INDEX IF NOT EXISTS idx_zona_mode ON zona(sesi_id, mode)').run();
  await DB.prepare('CREATE INDEX IF NOT EXISTS idx_posisi_mode ON posisi(sesi_id, mode, jamaah_id)').run();
  await DB.prepare('CREATE INDEX IF NOT EXISTS idx_jamaah_latihan_token ON jamaah(latihan_token)').run();
}

/* Beri posisi awal semua jamaah di sekitar titik (check-in di Markas/Hotel)
   supaya dashboard/peta langsung terisi saat pindah lokasi atau buat sesi baru.
   paksa=false -> lewati bila sesi sudah punya posisi (jangan dobel/random ulang). */
async function posisiAwalJamaah(DB, mode, sesiId, lat, lng, radiusM, paksa) {
  if (!paksa) {
    const ada = await DB.prepare('SELECT COUNT(*) c FROM posisi WHERE sesi_id=? AND mode=?').bind(sesiId, mode).first();
    if (ada && ada.c) return 0;
  }
  const { results } = await DB.prepare('SELECT id FROM jamaah').all();
  const rDeg = Math.max(Number(radiusM) || 60, 40) / 111320;
  for (const m of (results || [])) {
    await catatPosisiKejadian(DB, mode, sesiId, m.id,
      lat + (Math.random() - .5) * 2 * rDeg, lng + (Math.random() - .5) * 2 * rDeg, 'checkin', 15);
  }
  return (results || []).length;
}

/* Catat riwayat kalibrasi/penempatan zona (rekaman audit utk Makkah & Indonesia). */
async function catatKalibrasi(DB, o) {
  try {
    await DB.prepare('INSERT INTO kalibrasi (waktu, lokasi, mode, sesi_id, zona_id, zona_nama, lat, lng, radius, sumber, oleh) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(nowISO(), o.lokasi || 'makkah', o.mode || 'nyata', o.sesiId || '', o.zonaId || null, o.zonaNama || '', Number.isFinite(o.lat) ? o.lat : null, Number.isFinite(o.lng) ? o.lng : null, o.radius || null, o.sumber || 'manual', o.oleh || '').run();
  } catch (e) { console.error('catat kalibrasi gagal:', e && e.message); }
}

const ZONA_MAKKAH = [
  ['z_haram', 'Masjidil Haram', 21.42251, 39.82616, 450, '#B4232A'],
  ['z_mina', 'Mina (Area Tenda)', 21.41333, 39.89389, 1500, '#12855A'],
  ['z_arafah', 'Padang Arafah', 21.35486, 39.98413, 2200, '#B48A2F'],
  ['z_muzd', 'Muzdalifah', 21.38763, 39.94142, 1500, '#4338CA'],
  ['z_hotel', 'Hotel (Markas Regu)', 21.42650, 39.81870, 250, '#0E7490'],
];
async function seed(DB) {
  // migrasi dulu: pada DB lama ia menambah kolom/ubah PK; pada DB baru ia no-op (semua dibungkus try/catch).
  await migrasi(DB);
  await skema(DB);
  // akun default (dibuat sekali)
  const uAda = await DB.prepare('SELECT COUNT(*) c FROM users').first();
  if (!uAda || !uAda.c) {
    const akun = [
      ['u_admin', 'admin', '123', 'Admin IPHI', 'admin', ''],
      ['u_karom', 'karom', '123', 'Ketua Rombongan', 'ketrom', ''],
    ];
    for (let n = 1; n <= 5; n++) akun.push([`u_karu${n}`, `karu${n}`, '123456', `Ketua Regu ${n}`, 'ketua-regu', `Regu ${n} – Wisata Iman`]);
    for (const a of akun) {
      const s = await buatSandi(a[2]); // sandi awal di-hash; kolom legacy sandi dibiarkan kosong
      await DB.prepare('INSERT INTO users (id, username, sandi, sandi_hash, salt, nama, peran, regu, wa, aktif) VALUES (?,?,?,?,?,?,?,?,?,1)')
        .bind(a[0], a[1], '', s.hash, s.salt, a[3], a[4], a[5], '').run();
    }
  }
  // tahap 7
  const tahapSeed = [
    [1, 'Tiba di Makkah - masuk hotel (Tawaf Qudum)', 'z_hotel'],
    [2, 'Umrah Tamattu (Tawaf, Sai, Tahallul)', 'z_haram'],
    [3, 'Hari Tarwiyah - berangkat & mabit di Mina', 'z_mina'],
    [4, 'WUKUF DI ARAFAH (puncak haji)', 'z_arafah'],
    [5, 'Mabit di Muzdalifah & meliki jumrah', 'z_muzd'],
    [6, 'Jumrah Aqabah, Tahallul & Hari Tasyriq', 'z_mina'],
    [7, "Tawaf Ifadah + Sai, Tawaf Wada' - pulang", 'z_haram'],
  ];
  const tAda = await DB.prepare('SELECT COUNT(*) c FROM tahap').first();
  if (!tAda || !tAda.c) for (const t of tahapSeed) await DB.prepare('INSERT INTO tahap VALUES (?,?,?)').bind(...t).run();

  // sesi tracking default ("live") — selalu pastikan ada
  const sesiAda = await DB.prepare('SELECT COUNT(*) c FROM sesi WHERE mode=? ').bind('nyata').first();
  if (!sesiAda || !sesiAda.c) {
    await DB.prepare('INSERT INTO sesi (id, nama, mode, regu, waktu) VALUES (?,?,?,?,?)')
      .bind('live', 'Pelacakan Nyata (Makkah)', 'nyata', '', nowISO()).run();
  }

  // Jika sudah ada jamaah (DB lama/diisi manual), JANGAN menyuntik data contoh lagi.
  const jAda = await DB.prepare('SELECT COUNT(*) c FROM jamaah').first();
  if (jAda && jAda.c > 0) return;

  // zona asli Makkah untuk sesi live/nyata — hapus dulu agar idempoten
  // (DB lama bisa sudah punya zona 'live' hasil migrasi -> tanpa ini: UNIQUE constraint)
  await DB.prepare('DELETE FROM zona WHERE sesi_id=? AND mode=?').bind('live', 'nyata').run();
  for (let i = 0; i < ZONA_MAKKAH.length; i++) {
    await DB.prepare('INSERT INTO zona (id, sesi_id, mode, nama, lat, lng, radius, warna) VALUES (?,?,?,?,?,?,?,?)')
      .bind(ZONA_MAKKAH[i][0], 'live', 'nyata', ZONA_MAKKAH[i][1], ZONA_MAKKAH[i][2], ZONA_MAKKAH[i][3], ZONA_MAKKAH[i][4], ZONA_MAKKAH[i][5]).run();
  }
  // contoh jamaah
  const jjm = [
    ['jm01', 'H. Ahmad Syaifuddin', 'X1189421', '0812-3100-101', 67, 'Regu 1 – Wisata Iman', 'Hotel Al-Safa', 1, 0, null, 'Ketua Regu (pembimbing pendamping)', 1],
    ['jm02', 'Hj. Aminah Nurdiyanti', 'X1189422', '0812-3100-102', 63, 'Regu 1 – Wisata Iman', 'Hotel Al-Safa', 0, 1, 'FSC-A172', 'Lansia, tidak bawa smartphone — GELANG BLE', 1],
    ['jm03', 'H. Bambang Sutrisno', 'X1189423', '0812-3100-103', 58, 'Regu 2 – Wisata Iman', 'Hotel Al-Safa', 1, 0, null, null, 1],
    ['jm04', 'Hj. Chodijah Maulana', 'X1189424', '0812-3100-104', 71, 'Regu 2 – Wisata Iman', 'Hotel Al-Safa', 0, 1, 'FSC-A188', 'Lansia, kursi roda — GELANG BLE', 1],
    ['jm05', 'H. Daud Rakhman', 'X1189425', '0812-3100-105', 61, 'Regu 3 – Wisata Iman', 'Hotel Al-Safa', 1, 0, null, null, 1],
    ['jm06', 'Hj. Fatimah Az-Zahra', 'X1189426', '0812-3100-106', 66, 'Regu 3 – Wisata Iman', 'Hotel Al-Safa', 1, 1, 'FSC-B107D', 'Bawa HP & gelang BLE', 1],
    ['jm07', 'H. Ganjar Prakoso', 'X1189427', '0812-3100-107', 59, 'Regu 4 – Wisata Iman', 'Hotel Al-Safa', 1, 0, null, null, 1],
    ['jm08', 'Hj. Hasanah Budiyarti', 'X1189428', '0812-3100-108', 74, 'Regu 4 – Wisata Iman', 'Hotel Al-Safa', 0, 1, 'FSC-A201', 'Lansia — GELANG BLE', 1],
    ['jm09', 'H. Irfan Hakim', 'X1189429', '0812-3100-109', 55, 'Regu 5 – Wisata Iman', 'Hotel Al-Safa', 1, 0, null, null, 1],
    ['jm10', 'Hj. Jasmin Rahmawati', 'X1189430', '0812-3100-110', 62, 'Regu 5 – Wisata Iman', 'Hotel Al-Safa', 1, 0, null, null, 1],
  ];
  for (const m of jjm) {
    await DB.prepare('INSERT INTO jamaah (id, nama, paspor, hp, umur, regu, hotel, punya_hp, punya_gelang, beacon_id, catatan, foto, tahap) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], '', m[11]).run();
  }
  // posisi awal di hotel
  for (const m of jjm) {
    await catatPosisiKejadian(DB, 'nyata', 'live', m[0], 21.4265 + (Math.random() - .5) * 0.002, 39.8187 + (Math.random() - .5) * 0.002, 'checkin', 15);
  }
}

/* cari nomor WA ketua regu (kaRu) dari regu jamaah; fallback ke nomor KaRom/admin */
async function waKetuaRegu(DB, regu) {
  const reguT = String(regu || '').trim();
  let r = null;
  if (reguT) {
    r = await DB.prepare("SELECT wa, nama FROM users WHERE peran='ketua-regu' AND regu=? AND wa IS NOT NULL AND wa != '' LIMIT 1").bind(reguT).first();
  }
  if (!r || !r.wa) {
    r = await DB.prepare("SELECT wa, nama FROM users WHERE peran='ketrom' AND wa IS NOT NULL AND wa != '' LIMIT 1").first();
  }
  if (!r || !r.wa) {
    r = await DB.prepare("SELECT wa, nama FROM users WHERE peran='admin' AND wa IS NOT NULL AND wa != '' LIMIT 1").first();
  }
  return r ? { wa: r.wa, nama: r.nama } : null;
}

/* ---------- otorisasi ---------- */
async function auth(req, DB) {
  const h = req.headers.get('authorization') || '';
  const token = h.replace(/^Bearer\s+/i, '').trim() || req.headers.get('x-auth-token') || '';
  if (!token) return null;
  const row = await DB.prepare('SELECT * FROM token WHERE token=?').bind(token).first();
  if (!row) return null;
  if (row.expires && new Date(row.expires) < new Date()) { await DB.prepare('DELETE FROM token WHERE token=?').bind(token).run(); return null; }
  const u = await DB.prepare('SELECT * FROM users WHERE id=? AND aktif=1').bind(row.user_id).first();
  if (!u) return null;
  return u;
}
// filter cakupan peran: ketua-regu hanya regunya
function scopeJamaah(rows, user) {
  if (user.peran === 'ketua-regu') {
    const regu = (user.regu || '').trim();
    return regu ? rows.filter(m => String(m.regu || '').trim() === regu) : [];
  }
  return rows;
}
function scopeKejadian(rows, user, jamaahIds) {
  if (user.peran === 'ketua-regu') return rows.filter(k => !k.jamaah_id || jamaahIds.has(k.jamaah_id));
  return rows;
}

/* ---------- endpoint helper: ambil mode + sesi dari request ---------- */
function modeDari(req) {
  const u = new URL(req.url);
  return (u.searchParams.get('mode') || req.headers.get('x-mode') || 'nyata');
}
function lokasiDari(req) {
  const u = new URL(req.url);
  const l = (u.searchParams.get('lokasi') || req.headers.get('x-lokasi') || 'makkah').toLowerCase();
  return (l === 'indonesia') ? 'indonesia' : 'makkah';
}
/* Pilih sesi berdasarkan mode + lokasi (Tracking bisa berjalan di Makkah & Indonesia). */
async function sesiIdDari(DB, req, mode, lokasi) {
  const u = new URL(req.url);
  const sid = u.searchParams.get('sesi') || '';
  if (sid) return sid;
  const lk = (lokasi || lokasiDari(req)) === 'indonesia' ? 'indonesia' : 'makkah';
  if (mode === 'nyata') {
    if (lk === 'makkah') return 'live';                      // zona koordinat asli Makkah
    // Tracking di Indonesia: sesi nyata terbaru ber-lokasi indonesia, atau 'live-ind' default
    const r = await DB.prepare("SELECT id FROM sesi WHERE mode=? AND lokasi=? ORDER BY waktu DESC LIMIT 1").bind('nyata', 'indonesia').first();
    return r ? r.id : 'live-ind';
  }
  // latihan: sesi terbaru
  const r = await DB.prepare('SELECT id FROM sesi WHERE mode=? ORDER BY waktu DESC LIMIT 1').bind('latihan').first();
  return r ? r.id : '';
}

async function tangani(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const DB = env.DB;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);

    /* ---------- SEED (idempoten; dipanggil aplikasi saat boot) ---------- */
    if (path === '/api/seed' && method === 'POST') {
      await seed(DB);
      return j({ ok: true });
    }

    /* ---------- LOGIN ---------- */
    if (path === '/api/login' && method === 'POST') {
      await skema(DB);
      const b = await request.json().catch(() => ({}));
      const username = String((b && b.user) || '').trim();
      const sandi = String((b && b.sandi) || '');
      const u = await DB.prepare('SELECT * FROM users WHERE username=? AND aktif=1').bind(username).first();
      if (!u) return j({ ok: false, error: 'nama pengguna / kata sandi salah' }, 401);
      const hashLama = String(u.sandi || ''); // legacy plaintext
      const verif = u.sandi_hash
        ? (await sha256Hex(u.salt + ':' + sandi)) === u.sandi_hash
        : hashLama === sandi;
      if (!verif) return j({ ok: false, error: 'nama pengguna / kata sandi salah' }, 401);
      // jika akun lama (tanpa hash): migrasikan ke hash
      if (!u.sandi_hash) {
        const s = await buatSandi(sandi);
        await DB.prepare('UPDATE users SET sandi_hash=?, salt=?, sandi=? WHERE id=?').bind(s.hash, s.salt, sandi, u.id).run();
      }
      const token = tokenAcak();
      const expires = new Date(Date.now() + 7 * 86400000).toISOString();
      await DB.prepare('DELETE FROM token WHERE user_id=?').bind(u.id).run();
      await DB.prepare('INSERT INTO token (token, user_id, waktu, expires) VALUES (?,?,?,?)').bind(token, u.id, nowISO(), expires).run();
      return j({ ok: true, token, peran: u.peran, regu: u.regu || '', nama: u.nama || u.username, user: u.username, sandi_default: /^(123|123456)$/.test(sandi) });
    }
    if (path === '/api/logout' && method === 'POST') {
      const h = request.headers.get('authorization') || '';
      const token = h.replace(/^Bearer\s+/i, '').trim();
      if (token) await DB.prepare('DELETE FROM token WHERE token=?').bind(token).run();
      return j({ ok: true });
    }

    /* ---------- autentikasi (opsional; ditegakkan per-rute di bawah) ---------- */
    const USER = await auth(request, DB);
    const perluAuth = () => USER ? USER : null;
    const tolak = () => j({ ok: false, error: 'tidak terautentikasi' }, 401);
    /* ---------- kartu publik: baca 1 jamaah (tanpa login) ---------- */
    if (path.endsWith('/latihan-link') && method === 'POST') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin' && USER.peran !== 'ketrom') return j({ ok: false, error: 'khusus admin / KaRom' }, 403);
      const id = decodeURIComponent(path.split('/')[3]);
      const m = await DB.prepare('SELECT * FROM jamaah WHERE id=?').bind(id).first();
      if (!m) return j({ ok: false, error: 'jamaah tidak ditemukan' }, 404);
      const token = m.latihan_token || ('lt_' + [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''));
      if (!m.latihan_token) { try { await DB.prepare('UPDATE jamaah SET latihan_token=? WHERE id=?').bind(token, id).run(); } catch (e) {} }
      const base = new URL(request.url).origin;
      // sesi yang dipakai link: utamakan SESI AKTIF pembimbing (dikirim frontend) supaya
      // latihan jamaah tercatat pada sesi yang sama dengan yang dipantau pembimbing
      const b = await request.json().catch(() => ({}));
      let sesiId = (b && b.sesiId && String(b.sesiId).trim()) || '';
      if (sesiId) {
        const sAda = await DB.prepare("SELECT id FROM sesi WHERE id=? AND mode='latihan'").bind(sesiId).first();
        if (!sAda) sesiId = '';   // sesi tak dikenal -> fallback ke terbaru
      }
      if (!sesiId) sesiId = await sesiIdDari(DB, request, 'latihan');
      if (!sesiId) {
        sesiId = 's' + Date.now().toString(36);
        try { await DB.prepare('INSERT INTO sesi (id, nama, mode, regu, waktu) VALUES (?,?,?,?,?)').bind(sesiId, 'Latihan Mandiri', 'latihan', '', nowISO()).run(); } catch (e) {}
      }
      return j({ ok: true, token, sesiId, url: base + '/latihan.html?tid=' + encodeURIComponent(token) + '&sesi=' + encodeURIComponent(sesiId) });
    }

    if (path.startsWith('/api/jamaah/') && method === 'GET') {
      const id = decodeURIComponent(path.split('/')[3]);
      const m = await DB.prepare('SELECT * FROM jamaah WHERE id=?').bind(id).first();
      if (!m) return j({ ok: false, error: 'jamaah tidak ditemukan' }, 404);
      const p = await DB.prepare('SELECT * FROM posisi WHERE jamaah_id=? ORDER BY id DESC LIMIT 1').bind(id).first();
      const zonas = p ? await zona(DB, p.mode, p.sesi_id) : [];
      const zt = p ? zonaTerdekat(zonas, p.lat, p.lng) : null;
      const waK = await waKetuaRegu(DB, m.regu);
      return j({ ok: true, jamaah: { id: m.id, nama: m.nama, paspor: m.paspor, hp: m.hp, umur: m.umur, regu: m.regu, hotel: m.hotel, punya_hp: !!m.punya_hp, punya_gelang: !!m.punya_gelang, beacon_id: m.beacon_id, catatan: m.catatan, foto: m.foto, zona: zt ? zt.zona : null, waKetua: waK ? waK.wa : '', waKetuaNama: waK ? waK.nama : '' } });
    }

    /* ---------- /api/me ---------- */
    if (path === '/api/me') {
      if (!USER) return tolak();
      return j({ ok: true, peran: USER.peran, regu: USER.regu || '', nama: USER.nama || USER.username, user: USER.username });
    }

    /* ---------- STATE (dashboard — sesuai mode & sesi) ---------- */
    if (path === '/api/state' && method === 'GET') {
      if (!USER) return tolak();
      const mode = modeDari(request);
      const lokasi = lokasiDari(request);
      const sesiId = await sesiIdDari(DB, request, mode, lokasi);
      const all = await semuaJamaah(DB, mode, sesiId);
      const ms = scopeJamaah(all, USER);
      const ids = new Set(ms.map(m => m.id));
      const zs = await zona(DB, mode, sesiId);
      const posisi = {};
      if (sesiId) {
        (await DB.prepare(`SELECT p.* FROM posisi p JOIN (SELECT jamaah_id, MAX(id) mid FROM posisi WHERE sesi_id=? AND mode=? GROUP BY jamaah_id) t ON p.id=t.mid`).bind(sesiId, mode).all()).results
          .forEach(p => { if (ids.has(p.jamaah_id)) posisi[p.jamaah_id] = p; });
      }
      const kejRaw = sesiId ? (await DB.prepare('SELECT k.*, j.nama FROM kejadian k LEFT JOIN jamaah j ON j.id=k.jamaah_id WHERE k.sesi_id=? AND k.mode=? ORDER BY k.id DESC LIMIT 40').bind(sesiId, mode).all()).results || [] : [];
      const kej = scopeKejadian(kejRaw, USER, ids);
      const state = ms.map(m => {
        const p = posisi[m.id] || null;
        const zt = p ? zonaTerdekat(zs, p.lat, p.lng) : null;
        let zonaLabel = zt ? zt.zona : (p ? 'di luar zona' : 'belum ada data');
        if (p && !zt) {
          let best = null;
          zs.forEach(z => { const d = Math.round(jarakM(p.lat, p.lng, z.lat, z.lng) - z.radius); if (d <= 200 && (!best || d < best.d)) best = { nama: z.nama, d }; });
          if (best) zonaLabel = '≈ ' + best.nama + ' (+' + best.d + ' m)';
        }
        return {
          ...m, punya_hp: !!m.punya_hp, punya_gelang: !!m.punya_gelang,
          posisi: p ? { lat: p.lat, lng: p.lng, sumber: p.sumber, waktu: p.waktu } : null,
          zona: zonaLabel, tahap: m.tahap || 1,
        };
      });
      const zonaJarak = [];
      for (let i = 0; i < zs.length; i++) for (let qi = i + 1; qi < zs.length; qi++)
        zonaJarak.push({ a: zs[i].nama, b: zs[qi].nama, km: +(jarakM(zs[i].lat, zs[i].lng, zs[qi].lat, zs[qi].lng) / 1000).toFixed(2) });
      const statSos = kej.filter(k => k.tipe === 'sos' && !k.ditangani);   // SOS masih aktif (belum ditangani)
      const stat = {
        total: ms.length,
        diZonaBenar: state.filter(s => s.posisi && s.zona !== 'di luar zona').length,
        ble: ms.filter(m => m.punya_gelang).length,
        sosAktif: statSos.length,
      };
      const _jam = id => { const k = kej.find(x => x.id === id); return k ? k.waktu : null; };
      const sosList = statSos.map(k => {
        const m = state.find(x => x.id === k.jamaah_id);   // state punya .posisi (lat/lng)
        const p = m && m.posisi;
        return { id: k.id, jamaah_id: k.jamaah_id, nama: m ? m.nama : (k.nama || ''), hp: m ? m.hp : '', regu: m ? m.regu : '', waktu: k.waktu, zona: k.zona || '', keterangan: k.keterangan || '', lat: p ? p.lat : null, lng: p ? p.lng : null, sumber: p ? p.sumber : '' };
      });
      const tahapan = (await DB.prepare('SELECT * FROM tahap ORDER BY urutan').all()).results || [];
      const latihanTot = {};
      (await DB.prepare('SELECT jamaah_id, SUM(jarak_m) tot, COUNT(*) sesi FROM latihan WHERE sesi_id=? GROUP BY jamaah_id').bind(sesiId).all()).results
        .forEach(r => { latihanTot[r.jamaah_id] = { meter: Math.round(r.tot || 0), sesi: r.sesi }; });
      return j({ ok: true, mode, lokasi, sesiId, jamaah: state, zona: zs, kejadian: kej, stat, sosList, zonaJarak, tahapan, latihanTot, anda: { peran: USER.peran, regu: USER.regu || '', nama: USER.nama || USER.username } });
    }

    /* ---------- Sesi latihan (list + buat) ---------- */
    if (path === '/api/sesi' && method === 'GET') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin' && USER.peran !== 'ketrom') {
        if (USER.peran === 'ketua-regu') {
          const { results } = await DB.prepare('SELECT * FROM sesi WHERE mode=? AND (regu=? OR regu=?) ORDER BY waktu DESC').bind('latihan', USER.regu || '', 'Semua').all();
          return j({ ok: true, sesi: results || [] });
        }
        return j({ ok: true, sesi: [] });
      }
      const { results } = await DB.prepare('SELECT * FROM sesi ORDER BY waktu DESC').all();
      return j({ ok: true, sesi: results || [] });
    }
    if (path === '/api/sesi' && method === 'POST') {
      if (!USER) return tolak();
      const b = await request.json().catch(() => ({}));
      const nama = String((b && b.nama) || 'Sesi Latihan').slice(0, 80);
      const regu = String((b && b.regu) || '').slice(0, 60);
      const id = 's' + Date.now().toString(36);
      await DB.prepare('INSERT INTO sesi (id, nama, mode, regu, waktu) VALUES (?,?,?,?,?)')
        .bind(id, nama, 'latihan', regu, nowISO()).run();
      return j({ ok: true, id, nama, regu });
    }

    /* ---------- Mode Simulasi: letakkan zona di sekitar titik (proporsi jarak asli) ---------- */
    if (path === '/api/zone/init' && method === 'POST') {
      if (!USER) return tolak();
      const b = await request.json().catch(() => ({}));
      if (!Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'butuh koordinat' }, 400);
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, 'latihan')) || ('s' + Date.now().toString(36));
      // pastikan sesi ada
      const sAda = await DB.prepare('SELECT id FROM sesi WHERE id=?').bind(sesiId).first();
      if (!sAda) {
        await DB.prepare('INSERT INTO sesi (id, nama, mode, regu, waktu) VALUES (?,?,?,?,?)')
          .bind(sesiId, 'Sesi Latihan', 'latihan', b.regu || '', nowISO()).run();
      }
      // bila zona sudah ada (mis. hasil kalibrasi) & bukan paksa -> PERTAHANKAN,
      // cukup pastikan jamaah punya posisi awal (dulu: tiap ganti mode, zona kalibrasi ter-reset ulang)
      if (!b.paksa) {
        const zonAda = await DB.prepare('SELECT COUNT(*) c FROM zona WHERE sesi_id=? AND mode=?').bind(sesiId, 'latihan').first();
        if (zonAda && zonAda.c) {
          const h = await DB.prepare("SELECT lat, lng, radius FROM zona WHERE sesi_id=? AND mode=? AND id='z_hotel'").bind(sesiId, 'latihan').first();
          if (h) await posisiAwalJamaah(DB, 'latihan', sesiId, h.lat, h.lng, h.radius);
          return j({ ok: true, mode: 'latihan', sesiId, sudahAda: true });
        }
      }
      // hapus zona latihan utk sesi ini, lalu buat ulang proporsional
      await DB.prepare('DELETE FROM zona WHERE sesi_id=? AND mode=?').bind(sesiId, 'latihan').run();
      const lat = b.lat, lng = b.lng;
      /* Letakkan titik kunci proporsional dengan jarak asli, berpusat di posisi peserta.
         Arah: hotel di pusat; haram sedikit utara; lalu mina/arafah/muzd meluas ke timur-tenggara,
         dengan perbandingan jarak nyata (hotel->haram 2,5 km; hotel->mina ~7 km; dst). */
      const zonaLatihan = [
        ['z_hotel', 'Markas / Hotel', lat, lng, 60, '#0E7490'],
        ['z_haram', 'Masjid (hotel + 2,5 km)', lat + mToLat(2500), lng, 80, '#B4232A'],
        ['z_mina', 'Mina (hotel + 7 km)', lat + mToLat(7000), lng, 120, '#12855A'],
        ['z_arafah', 'Arafah (hotel + 9 km)', lat + mToLat(9000), lng + mToLng(2000, lat), 160, '#B48A2F'],
        ['z_muzd', 'Muzdalifah (hotel + 8 km)', lat + mToLat(8000), lng + mToLng(1500, lat), 130, '#4338CA'],
      ];
      for (const z of zonaLatihan) await DB.prepare('INSERT INTO zona (id, sesi_id, mode, nama, lat, lng, radius, warna) VALUES (?,?,?,?,?,?,?,?)')
        .bind(z[0], sesiId, 'latihan', z[1], z[2], z[3], z[4], z[5]).run();
      // posisi awal jamaah: check-in di Markas/Hotel agar dashboard & peta tidak kosong
      await posisiAwalJamaah(DB, 'latihan', sesiId, lat, lng, 60);
      await catatKalibrasi(DB, { lokasi: b.lokasi === 'makkah' ? 'makkah' : 'indonesia', mode: 'latihan', sesiId, zonaNama: 'SEMUA ZONA SIMULASI — proporsional di posisi', lat, lng, sumber: 'auto', oleh: USER.username });
      return j({ ok: true, mode: 'latihan', sesiId, pusat: { lat, lng } });
    }

    /* ---------- Mode Kenyataan: kembalikan zona ke koordinat asli Makkah ---------- */
    if (path === '/api/zone/makkah' && method === 'POST') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin' && USER.peran !== 'ketrom') return j({ ok: false, error: 'khusus Admin / KaRom' }, 403);
      const sesiId = 'live';
      await DB.prepare('DELETE FROM zona WHERE sesi_id=? AND mode=?').bind(sesiId, 'nyata').run();
      for (const z of ZONA_MAKKAH) await DB.prepare('INSERT INTO zona (id, sesi_id, mode, nama, lat, lng, radius, warna) VALUES (?,?,?,?,?,?,?,?)')
        .bind(z[0], sesiId, 'nyata', z[1], z[2], z[3], z[4], z[5]).run();
      await DB.prepare('INSERT INTO kejadian (sesi_id, mode, jamaah_id, tipe, zona, keterangan, waktu) VALUES (?,?,?,?,?,?,?)')
        .bind(sesiId, 'nyata', null, 'checkin', null, 'Zona direset ke koordinat asli Makkah', nowISO()).run();
      await catatKalibrasi(DB, { lokasi: 'makkah', mode: 'nyata', sesiId, zonaNama: 'SEMUA ZONA — koordinat asli Makkah', lat: 21.42251, lng: 39.82616, sumber: 'reset', oleh: USER.username });
      // pastikan jamaah punya posisi awal (diisi hanya bila belum ada)
      await posisiAwalJamaah(DB, 'nyata', 'live', 21.4265, 39.8187, 250);
      return j({ ok: true, mode: 'nyata', sesiId });
    }

    /* ---------- Tracking: set zona di lokasi (Indonesia = proporsional, Makkah = koordinat asli) ---------- */
    if (path === '/api/zone/track' && method === 'POST') {
      if (!USER) return tolak();
      const b = await request.json().catch(() => ({}));
      const lokasi = (b.lokasi === 'indonesia') ? 'indonesia' : 'makkah';
      /* Bootstrap: bila zona lokasi ini BELUM ada, peran mana pun boleh membuatnya
         (agar KaRu yang login lebih dulu tidak melihat layar kosong).
         Mengubah zona yang SUDAH ada tetap khusus Admin/KaRom. */
      const sesiTujuan = lokasi === 'indonesia' ? 'live-ind' : 'live';
      const zonAda = await DB.prepare('SELECT COUNT(*) c FROM zona WHERE sesi_id=? AND mode=?').bind(sesiTujuan, 'nyata').first();
      const hanyaUntukBoleh = () => {
        if (zonAda && zonAda.c && USER.peran !== 'admin' && USER.peran !== 'ketrom') return true;
        return false;
      };
      if (hanyaUntukBoleh()) return j({ ok: false, error: 'zona sudah diatur — khusus Admin / KaRom yang dapat mengubahnya ( gunakan 🔁 Reset Zona / 🎯 Kalibrasi )' }, 403);
      // Bila minta Indonesia tapi koordinat tidak lengkap -> error jelas (bukan diam-diam reset ke Makkah)
      if (lokasi === 'indonesia') {
        if (!Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'butuh koordinat (posisi Anda) bila lokasi=Indonesia' }, 400);
      }
      if (lokasi === 'makkah') {
        // reset ke koordinat asli Makkah (sesi live)
        await DB.prepare('DELETE FROM zona WHERE sesi_id=? AND mode=?').bind('live', 'nyata').run();
        for (const z of ZONA_MAKKAH) await DB.prepare('INSERT INTO zona (id, sesi_id, mode, nama, lat, lng, radius, warna) VALUES (?,?,?,?,?,?,?,?)')
          .bind(z[0], 'live', 'nyata', z[1], z[2], z[3], z[4], z[5]).run();
        // pastikan jamaah punya posisi awal di Hotel Makkah (diisi hanya bila belum ada)
        await posisiAwalJamaah(DB, 'nyata', 'live', 21.4265, 39.8187, 250);
        await catatKalibrasi(DB, { lokasi: 'makkah', mode: 'nyata', sesiId: 'live', zonaNama: 'SEMUA ZONA — koordinat asli Makkah', lat: 21.42251, lng: 39.82616, sumber: 'reset', oleh: USER.username });
        return j({ ok: true, mode: 'nyata', lokasi, sesiId: 'live', pusat: { lat: 21.42251, lng: 39.82616 } });
      }
      // Tracking di Indonesia: sesi nyata 'live-ind' + zona proporsional di posisi
      if (!Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'butuh koordinat (posisi Anda) bila lokasi=Indonesia' }, 400);
      const sesiId = 'live-ind';
      const sAda = await DB.prepare('SELECT id FROM sesi WHERE id=?').bind(sesiId).first();
      if (!sAda) await DB.prepare('INSERT INTO sesi (id, nama, mode, lokasi, regu, waktu) VALUES (?,?,?,?,?,?)').bind(sesiId, 'Tracking Indonesia', 'nyata', 'indonesia', '', nowISO()).run();
      else await DB.prepare('UPDATE sesi SET lokasi=?, waktu=? WHERE id=?').bind('indonesia', nowISO(), sesiId).run();
      await DB.prepare('DELETE FROM zona WHERE sesi_id=? AND mode=?').bind(sesiId, 'nyata').run();
      const lat = b.lat, lng = b.lng;
      const zonaTrack = [
        ['z_hotel', 'Markas / Hotel', lat, lng, 80, '#0E7490'],
        ['z_haram', 'Masjid (hotel + 2,5 km)', lat + mToLat(2500), lng, 100, '#B4232A'],
        ['z_mina', 'Mina (hotel + 7 km)', lat + mToLat(7000), lng, 140, '#12855A'],
        ['z_arafah', 'Arafah (hotel + 9 km)', lat + mToLat(9000), lng + mToLng(2000, lat), 180, '#B48A2F'],
        ['z_muzd', 'Muzdalifah (hotel + 8 km)', lat + mToLat(8000), lng + mToLng(1500, lat), 150, '#4338CA'],
      ];
      for (const z of zonaTrack) await DB.prepare('INSERT INTO zona (id, sesi_id, mode, nama, lat, lng, radius, warna) VALUES (?,?,?,?,?,?,?,?)')
        .bind(z[0], sesiId, 'nyata', z[1], z[2], z[3], z[4], z[5]).run();
      // posisi awal jamaah: check-in di Markas/Hotel (paksa -> ikut lokasi baru)
      await posisiAwalJamaah(DB, 'nyata', sesiId, lat, lng, 80, true);
      await catatKalibrasi(DB, { lokasi: 'indonesia', mode: 'nyata', sesiId, zonaNama: 'SEMUA ZONA — proporsional di posisi baru', lat, lng, sumber: 'reset', oleh: USER.username });
      return j({ ok: true, mode: 'nyata', lokasi, sesiId, pusat: { lat, lng } });
    }

    /* ---------- RIWAYAT KALIBRASI (rekaman titik Makkah & Indonesia) ---------- */
    if (path === '/api/kalibrasi' && method === 'GET') {
      if (!USER) return tolak();
      if (!['admin', 'ketrom', 'ketua-regu'].includes(USER.peran)) return j({ ok: false, error: 'tidak diizinkan' }, 403);
      const lk = lokasiDari(request);
      const u = new URL(request.url);
      const limit = Math.min(Number(u.searchParams.get('limit')) || 60, 200);
      const { results } = await DB.prepare('SELECT * FROM kalibrasi WHERE lokasi=? ORDER BY id DESC LIMIT ?').bind(lk, limit).all();
      return j({ ok: true, lokasi: lk, riwayat: results || [] });
    }

    /* ---------- Kalibrasi titik kunci (pindahkan zona ke koordinat nyata) ---------- */
    if (path === '/api/zone/set' && method === 'POST') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin' && USER.peran !== 'ketrom') return j({ ok: false, error: 'khusus Admin / KaRom' }, 403);
      const b = await request.json().catch(() => ({}));
      const mode = b.mode || modeDari(request);
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, mode));
      if (!b.id || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'data tidak lengkap' }, 400);
      const z = await DB.prepare('SELECT * FROM zona WHERE id=? AND sesi_id=? AND mode=?').bind(b.id, sesiId, mode).first();
      if (!z) return j({ ok: false, error: 'zona tidak ditemukan' }, 404);
      const nama = (b.nama && String(b.nama).trim()) || z.nama;
      const radius = Number.isFinite(Number(b.radius)) && Number(b.radius) > 20 ? Math.round(Number(b.radius)) : z.radius;
      await DB.prepare('UPDATE zona SET nama=?, lat=?, lng=?, radius=? WHERE id=?').bind(nama, b.lat, b.lng, radius, b.id).run();
      await DB.prepare('INSERT INTO kejadian (sesi_id, mode, jamaah_id, tipe, zona, keterangan, waktu) VALUES (?,?,?,?,?,?,?)')
        .bind(sesiId, mode, null, 'checkin', nama, `Titik kunci '${nama}' dikalibrasi ke posisi aktual`, nowISO()).run();
      // rekaman kalibrasi (audit): siapa, kapan, ke mana, dengan cara apa (GPS/peta/seret/koordinat)
      await catatKalibrasi(DB, { lokasi: b.lokasi || lokasiDari(request), mode, sesiId, zonaId: z.id, zonaNama: nama, lat: b.lat, lng: b.lng, radius, sumber: b.sumber || 'manual', oleh: USER.username });
      return j({ ok: true, zona: nama });
    }


    /* ---------- ABSENSI RADAR ---------- */
    /* acara absensi terbuka (publik: radar & kartu jamaah perlu tahu) */
    if (path === '/api/absensi/aktif' && method === 'GET') {
      const lk = lokasiDari(request);
      const ev = await DB.prepare('SELECT id, nama, regu, waktu, ditutup FROM absensi_event WHERE ditutup=0 AND lokasi=? ORDER BY waktu DESC LIMIT 1').bind(lk).first();
      return j({ ok: true, event: ev || null });
    }
    /* mulai acara absensi (KaRu utk regunya; Admin/KaRom utk semua) */
    if (path === '/api/absensi/event' && method === 'POST') {
      if (!USER) return tolak();
      if (!['admin', 'ketrom', 'ketua-regu'].includes(USER.peran)) return j({ ok: false, error: 'tidak diizinkan' }, 403);
      const b = await request.json().catch(() => ({}));
      const regu = USER.peran === 'ketua-regu' ? (USER.regu || '') : String(b.regu || '');
      const id = 'ab' + Date.now().toString(36);
      const nama = String(b.nama || ('Absensi ' + new Date().toLocaleString('id-ID'))).slice(0, 80);
      await DB.prepare('INSERT INTO absensi_event (id, nama, regu, mode, lokasi, waktu, ditutup, oleh) VALUES (?,?,?,?,?,?,0,?)')
        .bind(id, nama, regu, 'nyata', lokasiDari(request), nowISO(), USER.username).run();
      return j({ ok: true, id, nama, regu });
    }
    /* daftar acara (KaRu: regunya / semua-regu) */
    if (path === '/api/absensi/event' && method === 'GET') {
      if (!USER) return tolak();
      const lk = lokasiDari(request);
      let rows = (await DB.prepare('SELECT * FROM absensi_event WHERE lokasi=? ORDER BY id DESC LIMIT 30').bind(lk).all()).results || [];
      if (USER.peran === 'ketua-regu') {
        const r = (USER.regu || '').trim();
        rows = rows.filter(e => !e.regu || e.regu === r);
      }
      const out = [];
      for (const e of rows) {
        const c = await DB.prepare("SELECT COUNT(*) n FROM absensi WHERE event_id=? AND status='hadir'").bind(e.id).first();
        out.push({ ...e, hadir: c.n });
      }
      return j({ ok: true, events: out });
    }
    /* tutup acara */
    if (path === '/api/absensi/tutup' && method === 'POST') {
      if (!USER) return tolak();
      if (!['admin', 'ketrom', 'ketua-regu'].includes(USER.peran)) return j({ ok: false, error: 'tidak diizinkan' }, 403);
      const b = await request.json().catch(() => ({}));
      const ev = await DB.prepare('SELECT * FROM absensi_event WHERE id=?').bind(String(b.id || '')).first();
      if (!ev) return j({ ok: false, error: 'acara tidak ditemukan' }, 404);
      if (USER.peran === 'ketua-regu' && ev.regu && ev.regu !== USER.regu) return j({ ok: false, error: 'bukan acara regu Anda' }, 403);
      await DB.prepare('UPDATE absensi_event SET ditutup=1 WHERE id=?').bind(ev.id).run();
      return j({ ok: true });
    }
    /* catat hadir — publik via beaconId (radar) / jamaahId (check-in kartu);
       status non-hadir (izin/alfa) hanya utk ketua (token) */
    if (path === '/api/absensi/hadir' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const ev = await DB.prepare('SELECT * FROM absensi_event WHERE id=? AND ditutup=0').bind(String(b.eventId || '')).first();
      if (!ev) return j({ ok: false, error: 'tidak ada acara absensi yang aktif' }, 404);
      let m = null;
      if (b.beaconId) m = await DB.prepare('SELECT * FROM jamaah WHERE beacon_id=?').bind(String(b.beaconId)).first();
      else if (b.jamaahId) m = await DB.prepare('SELECT * FROM jamaah WHERE id=?').bind(String(b.jamaahId)).first();
      if (!m) return j({ ok: false, error: 'jamaah tidak dikenali' }, 404);
      if (ev.regu && String(m.regu || '').trim() !== ev.regu) return j({ ok: false, error: 'di luar regu acara ini' }, 403);
      const status = String(b.status || 'hadir');
      if (status !== 'hadir') {
        if (!USER || !['admin', 'ketrom', 'ketua-regu'].includes(USER.peran)) return j({ ok: false, error: 'penandaan status hanya oleh ketua' }, 403);
        if (USER.peran === 'ketua-regu' && String(m.regu || '').trim() !== String(USER.regu || '').trim()) return j({ ok: false, error: 'di luar regu Anda' }, 403);
      }
      // hadir tercatat SEKALI (yang pertama menang); status manual boleh menimpa
      if (status === 'hadir') {
        await DB.prepare('INSERT OR IGNORE INTO absensi (event_id, jamaah_id, status, sumber, waktu, lat, lng, oleh) VALUES (?,?,?,?,?,?,?,?)')
          .bind(ev.id, m.id, 'hadir', String(b.sumber || 'radar'), nowISO(), Number.isFinite(b.lat) ? b.lat : null, Number.isFinite(b.lng) ? b.lng : null, String(b.oleh || '').slice(0, 60)).run();
      } else {
        await DB.prepare('INSERT INTO absensi (event_id, jamaah_id, status, sumber, waktu, lat, lng, oleh) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(event_id, jamaah_id) DO UPDATE SET status=excluded.status, sumber=excluded.sumber, waktu=excluded.waktu, oleh=excluded.oleh')
          .bind(ev.id, m.id, status, 'manual', nowISO(), null, null, USER.username).run();
      }
      const n = (await DB.prepare("SELECT COUNT(*) n FROM absensi WHERE event_id=? AND status='hadir'").bind(ev.id).first()).n;
      return j({ ok: true, jamaah: m.nama, status, hadir: n });
    }
    /* rekap acara: daftar hadir/belum per jamaah (KaRu scoped regunya) */
    if (path === '/api/absensi/rekap' && method === 'GET') {
      if (!USER) return tolak();
      const u = new URL(request.url);
      const ev = await DB.prepare('SELECT * FROM absensi_event WHERE id=?').bind(String(u.searchParams.get('event') || '')).first();
      if (!ev) return j({ ok: false, error: 'acara tidak ditemukan' }, 404);
      const semua = (await DB.prepare('SELECT * FROM jamaah ORDER BY nama').all()).results || [];
      let ms = ev.regu ? semua.filter(m => String(m.regu || '').trim() === ev.regu) : semua;
      if (USER.peran === 'ketua-regu') {
        const r = (USER.regu || '').trim();
        ms = ms.filter(m => String(m.regu || '').trim() === r);
      }
      const rec = {};
      (await DB.prepare('SELECT * FROM absensi WHERE event_id=?').bind(ev.id).all()).results.forEach(x => rec[x.jamaah_id] = x);
      const rows = ms.map(m => ({ id: m.id, nama: m.nama, regu: m.regu, punya_hp: !!m.punya_hp, punya_gelang: !!m.punya_gelang,
        status: rec[m.id] ? rec[m.id].status : null, sumber: rec[m.id] ? rec[m.id].sumber : null,
        waktu: rec[m.id] ? rec[m.id].waktu : null, oleh: rec[m.id] ? rec[m.id].oleh : null }));
      return j({ ok: true, event: ev, rows, total: rows.length, hadir: rows.filter(r => r.status === 'hadir').length });
    }
    /* ---------- PING / BLE / CHECKIN / SOS ---------- */
    if (path === '/api/ping' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!b.jamaahId || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'data tidak lengkap' }, 400);
      const mode = b.mode || 'nyata';
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, mode));
      const id = b.jamaahId;
      const jm = await DB.prepare('SELECT * FROM jamaah WHERE id=?').bind(id).first();
      if (!jm) return j({ ok: false, error: 'jamaah tidak ditemukan' }, 404);
      if (USER && USER.peran === 'ketua-regu' && String(jm.regu || '').trim() !== String(USER.regu || '').trim()) return j({ ok: false, error: 'di luar regu Anda' }, 403);
      const r = await catatPosisiKejadian(DB, mode, sesiId, id, b.lat, b.lng, 'ping', b.akurasi || 20);
      return j({ ok: true, ...r });
    }
    if (path === '/api/ble' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!b.beaconId) return j({ ok: false }, 400);
      const mode = b.mode || 'nyata';
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, mode));
      const m = await DB.prepare('SELECT * FROM jamaah WHERE beacon_id=?').bind(b.beaconId).first();
      if (!m) return j({ ok: false, error: 'beacon tidak terdaftar' }, 404);
      // koordinat pelapor (radar HP); bila tidak ada -> pakai pusat zona hotel sesi ini
      let lat = b.lat, lng = b.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        const h = await DB.prepare("SELECT lat, lng FROM zona WHERE sesi_id=? AND mode=? AND id='z_hotel'").bind(sesiId, mode).first();
        if (h) { lat = h.lat; lng = h.lng; }
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return j({ ok: false, error: 'koordinat radar belum ada (aktifkan GPS)' }, 400);
      const oleh = String(b.oleh || 'radar').slice(0, 60);
      const ket = b.jarakLabel ? `Gelang terlihat radar HP (${ oleh }) · ${b.jarakLabel}` : `Gelang terlihat radar HP (${oleh})`;
      const r = await catatPosisiKejadian(DB, mode, sesiId, m.id, lat, lng, 'ble', 60);
      return j({ ok: true, jamaahId: m.id, jamaah: m.nama, oleh, ...r });
    }
    if (path === '/api/checkin' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!b.jamaahId) return j({ ok: false }, 400);
      const mode = b.mode || 'nyata';
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, mode));
      const lat = Number.isFinite(b.lat) ? b.lat : 21.4265, lng = Number.isFinite(b.lng) ? b.lng : 39.8187;
      const r = await catatPosisiKejadian(DB, mode, sesiId, b.jamaahId, lat, lng, 'checkin', b.akurasi || 25);
      const jm = await DB.prepare('SELECT nama, regu, hp FROM jamaah WHERE id=?').bind(b.jamaahId).first();
      const waK = await waKetuaRegu(DB, jm ? jm.regu : '');
      return j({ ok: true, metode: b.metode || 'manual', ...r, jamaah: jm ? jm.nama : '', regu: jm ? jm.regu : '', hpJamaah: jm ? jm.hp : '', waKetua: waK ? waK.wa : '', waKetuaNama: waK ? waK.nama : '' });
    }
    if (path === '/api/sos' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!b.jamaahId) return j({ ok: false }, 400);
      const mode = b.mode || 'nyata';
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, mode));
      const lat = Number.isFinite(b.lat) ? b.lat : 21.4265, lng = Number.isFinite(b.lng) ? b.lng : 39.8187;
      const r = await catatPosisiKejadian(DB, mode, sesiId, b.jamaahId, lat, lng, 'sos', 15);
      const jm = await DB.prepare('SELECT nama, regu, hp FROM jamaah WHERE id=?').bind(b.jamaahId).first();
      const waK = await waKetuaRegu(DB, jm ? jm.regu : '');
      return j({ ok: true, ...r, jamaah: jm ? jm.nama : '', regu: jm ? jm.regu : '', hpJamaah: jm ? jm.hp : '', waKetua: waK ? waK.wa : '', waKetuaNama: waK ? waK.nama : '' });
    }
    if (path === '/api/sos/selesai' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      if (!b.id) return j({ ok: false, error: 'id kejadian wajib' }, 400);
      const k = await DB.prepare('SELECT * FROM kejadian WHERE id=? AND tipe=?').bind(b.id, 'sos').first();
      if (!k) return j({ ok: false, error: 'kejadian tidak ditemukan' }, 404);
      await DB.prepare('UPDATE kejadian SET ditangani=1 WHERE id=?').bind(b.id).run();
      return j({ ok: true });
    }

    /* ---------- JAMAAH (tambah/ubah/hapus/impor) ---------- */
    if (path === '/api/jamaah' && method === 'POST') {
      if (!USER) return tolak();
      const b = await request.json().catch(() => ({}));
      if (!b || !b.nama || !String(b.nama).trim()) return j({ ok: false, error: 'nama wajib diisi' }, 400);
      const id = b.id || ('jm' + Date.now().toString(36));
      await DB.prepare('INSERT INTO jamaah (id, nama, paspor, hp, umur, regu, hotel, punya_hp, punya_gelang, beacon_id, catatan, foto) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, String(b.nama).trim(), b.paspor || '', b.hp || '', Number(b.umur) || null,
              b.regu || 'Regu 1 – Wisata Iman', b.hotel || '', b.punya_hp ? 1 : 0, b.punya_gelang ? 1 : 0, b.beacon_id || '', b.catatan || '', b.foto || '').run();
      const mode = b.mode || 'nyata', sesiId = b.sesiId || 'live';
      const h = await DB.prepare('SELECT * FROM zona WHERE sesi_id=? AND mode=? AND nama LIKE ?').bind(sesiId, mode, 'Hotel%').first();
      if (h) await catatPosisiKejadian(DB, mode, sesiId, id, h.lat + (Math.random() - .5) * 0.002, h.lng + (Math.random() - .5) * 0.002, 'checkin', 25);
      return j({ ok: true, id });
    }
    if (path.startsWith('/api/jamaah/') && method === 'PUT') {
      if (!USER) return tolak();
      const id = decodeURIComponent(path.split('/')[3]);
      const b = await request.json().catch(() => ({}));
      const ada = await DB.prepare('SELECT * FROM jamaah WHERE id=?').bind(id).first();
      if (!ada) return j({ ok: false, error: 'jamaah tidak ditemukan' }, 404);
      /* MERGE: hanya kolom yang dikirim yang diubah — kolom lain dipertahankan.
         (dulu: PUT parsial menimpa seluruh field -> nama/regu jadi kosong saat pasangkan gelang) */
      const val = (k, def = '') => b[k] === undefined ? ((ada[k] ?? def)) : b[k];
      const nama = String(val('nama') || 'Tanpa Nama').trim();
      await DB.prepare('UPDATE jamaah SET nama=?, paspor=?, hp=?, umur=?, regu=?, hotel=?, punya_hp=?, punya_gelang=?, beacon_id=?, catatan=?, foto=? WHERE id=?')
        .bind(nama,
              val('paspor'), val('hp'),
              b.umur === undefined ? (ada.umur ?? null) : (Number(b.umur) || null),
              val('regu'), val('hotel'),
              b.punya_hp === undefined ? (ada.punya_hp ?? 1) : (b.punya_hp ? 1 : 0),
              b.punya_gelang === undefined ? (ada.punya_gelang ?? 0) : (b.punya_gelang ? 1 : 0),
              val('beacon_id'), val('catatan'),
              b.foto === undefined ? (ada.foto || '') : b.foto, id).run();
      return j({ ok: true });
    }
    if (path.startsWith('/api/jamaah/') && method === 'DELETE') {
      if (!USER) return tolak();
      const id = decodeURIComponent(path.split('/')[3]);
      await DB.batch([
        DB.prepare('DELETE FROM jamaah WHERE id=?').bind(id),
        DB.prepare('DELETE FROM posisi WHERE jamaah_id=?').bind(id),
        DB.prepare('DELETE FROM kejadian WHERE jamaah_id=?').bind(id),
      ]);
      return j({ ok: true });
    }
    if (path === '/api/jamaah/import' && method === 'POST') {
      if (!USER) return tolak();
      const b = await request.json().catch(() => ({}));
      const baris = (b && b.rows) || [];
      if (!baris.length) return j({ ok: false, error: 'tidak ada baris' }, 400);
      const mode = b.mode || 'nyata', sesiId = b.sesiId || 'live';
      const h = await DB.prepare('SELECT * FROM zona WHERE sesi_id=? AND mode=? AND nama LIKE ?').bind(sesiId, mode, 'Hotel%').first();
      let sukses = 0, gagal = [];
      for (let i = 0; i < baris.length; i++) {
        const r = baris[i] || [];
        const nama = String(r[0] || '').trim();
        if (!nama) { gagal.push('baris ' + (i + 1) + ': nama kosong'); continue; }
        const id = 'jm' + Date.now().toString(36) + i;
        const punyaHP = /^(ya|hp|1|true)$/i.test(String(r[4] == null ? 'ya' : r[4]));
        const beacon = String(r[5] || '').trim();
        const punyaGelang = beacon ? 1 : 0;
        await DB.prepare('INSERT INTO jamaah (id, nama, paspor, hp, umur, regu, hotel, punya_hp, punya_gelang, beacon_id, catatan) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .bind(id, nama, String(r[1] || '').trim(), String(r[2] || '').trim(), Number(r[3]) || null,
                b.regu || 'Regu 1 – Wisata Iman', b.hotel || '', punyaHP ? 1 : 0, punyaGelang, beacon, String(r[6] || '').trim()).run();
        if (h) await catatPosisiKejadian(DB, mode, sesiId, id, h.lat + (Math.random() - .5) * 0.002, h.lng + (Math.random() - .5) * 0.002, 'checkin', 25);
        sukses++;
      }
      return j({ ok: true, sukses, gagal });
    }

    /* ---------- LATIHAN (odometer, wajah Simulasi) ---------- */
    /* ---------- RESET HISTORI LATIHAN (mulai dari awal) ----------
       Dua jalur: jamaah sendiri via tautan pribadi (tid), atau pembimbing
       (admin/KaRom/KaRu — KaRu hanya regunya). Menghapus semua sesi. */
    if (path === '/api/latihan/reset' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      let jamaahId = '', nm = '';
      if (b.tid) {
        const m = await DB.prepare('SELECT id, nama FROM jamaah WHERE latihan_token=?').bind(String(b.tid)).first();
        if (!m) return j({ ok: false, error: 'tautan latihan tidak valid' }, 404);
        jamaahId = m.id; nm = m.nama;
      } else {
        if (!USER) return tolak();
        if (!['admin', 'ketrom', 'ketua-regu'].includes(USER.peran)) return j({ ok: false, error: 'tidak diizinkan' }, 403);
        jamaahId = String(b.jamaahId || '');
        const m = jamaahId ? await DB.prepare('SELECT id, nama, regu FROM jamaah WHERE id=?').bind(jamaahId).first() : null;
        if (!m) return j({ ok: false, error: 'jamaah tidak ditemukan' }, 404);
        nm = m.nama;
        if (USER.peran === 'ketua-regu' && String(m.regu || '').trim() !== String(USER.regu || '').trim())
          return j({ ok: false, error: 'di luar regu Anda' }, 403);
      }
      // hapus seluruh riwayat latihan jamaah ini (semua sesi); catatan anonim (tanpa
      // jamaah_id) dihapus bila namanya sama persis
      const r = await DB.prepare('DELETE FROM latihan WHERE jamaah_id=? OR (jamaah_id IS NULL AND nama=?)').bind(jamaahId, nm).run();
      const terhapus = (r && r.meta && r.meta.changes) || 0;
      return j({ ok: true, terhapus, jamaah: nm });
    }

    if (path === '/api/latihan/progres' && method === 'GET') {
      if (!USER) return tolak();
      const sesiId = (await sesiIdDari(DB, request, 'latihan')) || '';
      const all = await semuaJamaah(DB, 'latihan', sesiId);
      const ms = scopeJamaah(all, USER);
      const agg = {};
      const loadSesi = async (s) => (await DB.prepare('SELECT jamaah_id, ritual, SUM(jarak_m) meter, COUNT(*) sesi FROM latihan WHERE sesi_id=? AND mode=? AND jamaah_id IS NOT NULL AND jamaah_id != ? GROUP BY jamaah_id, ritual').bind(s, 'latihan', '').all()).results || [];
      // muat sesuai sesi yang diminta
      if (sesiId) (await loadSesi(sesiId)).forEach(r => { if (!agg[r.jamaah_id]) agg[r.jamaah_id] = {}; agg[r.jamaah_id][r.ritual] = { meter: Math.round(r.meter || 0), sesi: r.sesi }; });
      // fallback: bila sesi diminta kosong & tidak ada data, tampilkan seluruh data latihan (agar tidak kosong karena salah sesi)
      let pakaiFallback = !sesiId;
      if (sesiId && !Object.keys(agg).length) {
        const semua = (await DB.prepare('SELECT DISTINCT jamaah_id FROM latihan WHERE mode=? AND jamaah_id IS NOT NULL AND jamaah_id != ?').bind('latihan', '').all()).results || [];
        if (semua.length) {
          pakaiFallback = true;
          for (const jm of semua) {
            const r = await DB.prepare('SELECT jamaah_id, ritual, SUM(jarak_m) meter, COUNT(*) sesi FROM latihan WHERE mode=? AND jamaah_id=? AND jamaah_id != ? GROUP BY jamaah_id, ritual').bind('latihan', jm.jamaah_id, '').all();
            (r.results || []).forEach(x => { if (!agg[x.jamaah_id]) agg[x.jamaah_id] = {}; agg[x.jamaah_id][x.ritual] = { meter: Math.round(x.meter || 0), sesi: x.sesi }; });
          }
        }
      }
      const rows = ms.map(m => {
        const a = agg[m.id] || {};
        const meter = Object.values(a).reduce((s, x) => s + x.meter, 0);
        const sesi = Object.values(a).reduce((s, x) => s + x.sesi, 0);
        return { jamaah_id: m.id, nama: m.nama, regu: m.regu, punya_hp: !!m.punya_hp, punya_gelang: !!m.punya_gelang, meter, sesi, perRitual: a };
      });
      const byRegu = {};
      rows.forEach(r => { (byRegu[r.regu || 'Tanpa Regu'] = byRegu[r.regu || 'Tanpa Regu'] || []).push(r); });
      return j({ ok: true, sesiId: sesiId || (pakaiFallback ? 'semua' : ''), fallback: pakaiFallback, rows, byRegu, total: rows.length });
    }
    if (path === '/api/latihan/me' && method === 'GET') {
      const tid = new URL(request.url).searchParams.get('tid') || '';
      if (!tid) return j({ ok: false, error: 'tid wajib' }, 400);
      const m = await DB.prepare('SELECT id, nama, regu, hotel, umur, foto, latihan_token FROM jamaah WHERE latihan_token=?').bind(tid).first();
      if (!m) return j({ ok: false, error: 'tautan latihan tidak valid' }, 404);
      const { results } = await DB.prepare('SELECT ritual, target_m, jarak_m, durasi_s, selesai, waktu FROM latihan WHERE jamaah_id=? ORDER BY id DESC LIMIT 200').bind(m.id).all();
      return j({ ok: true, jamaah: { id: m.id, nama: m.nama, regu: m.regu, hotel: m.hotel, umur: m.umur, foto: m.foto }, latihan: results || [] });
    }
    if (path === '/api/latihan' && method === 'POST') {
      /* publik: latihan mandiri pra-berangkat. Identitas via tid (link pribadi) atau nama. */
      const b = await request.json().catch(() => ({}));
      const sesiId = b.sesiId || (await sesiIdDari(DB, request, 'latihan')) || '';
      const tid = (b && b.tid) || '';
      let jid = (b && b.jamaahId) || '';
      let nm = ((b && b.nama) || '').slice(0, 60);
      const ritual = Number.isFinite(Number(b.ritual)) ? Math.round(Number(b.ritual)) : null;
      // bila memakai link pribadi, resolusi jamaah_id dari token
      if (tid) {
        const m = await DB.prepare('SELECT id, nama FROM jamaah WHERE latihan_token=?').bind(tid).first();
        if (!m) return j({ ok: false, error: 'tautan latihan tidak valid' }, 404);
        jid = m.id; nm = m.nama;
      }
      if (!jid && !nm) return j({ ok: false, error: 'jamaahId atau nama wajib' }, 400);
      await DB.prepare('INSERT INTO latihan (sesi_id, mode, jamaah_id, nama, ritual, target_m, jarak_m, durasi_s, selesai, waktu) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(sesiId, 'latihan', jid, nm, ritual, Math.round(b.targetM || 0), Math.round(b.jarakM || 0), Math.round(b.durasiS || 0), b.selesai ? 1 : 0, nowISO()).run();
      const tot = await DB.prepare('SELECT SUM(jarak_m) tot, COUNT(*) sesi FROM latihan WHERE jamaah_id=? AND sesi_id=?').bind(jid, sesiId).first();
      const totNama = await DB.prepare('SELECT SUM(jarak_m) tot, COUNT(*) sesi FROM latihan WHERE nama=? AND sesi_id=?').bind(nm, sesiId).first();
      const sumber = jid ? tot : totNama;
      return j({ ok: true, totalMeter: Math.round((sumber && sumber.tot) || 0), sesi: (sumber && sumber.sesi) || 0 });
    }
    if (path === '/api/latihan' && method === 'GET') {
      const sesiId = (await sesiIdDari(DB, request, 'latihan')) || '';
      const { results } = sesiId
        ? await DB.prepare('SELECT l.*, COALESCE(l.nama, j.nama) AS nama FROM latihan l LEFT JOIN jamaah j ON j.id=l.jamaah_id WHERE l.sesi_id=? ORDER BY l.id DESC LIMIT 100').bind(sesiId).all()
        : { results: [] };
      return j({ latihan: results || [] });
    }

    /* ---------- USERS (admin only) ---------- */
    if (path === '/api/users' && method === 'GET') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin') return j({ ok: false, error: 'khusus admin' }, 403);
      const { results } = await DB.prepare('SELECT id, username, nama, peran, regu, wa, aktif, (sandi_hash IS NOT NULL) AS has_hash FROM users ORDER BY peran, username').all();
      return j({ users: results || [] });
    }
    if (path === '/api/users' && method === 'POST') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin') return j({ ok: false, error: 'khusus admin' }, 403);
      const b = await request.json().catch(() => ({}));
      if (!b.username || !b.sandi || !b.peran) return j({ ok: false, error: 'username, sandi, dan peran wajib' }, 400);
      const ada = await DB.prepare('SELECT id FROM users WHERE username=?').bind(String(b.username).trim()).first();
      if (ada) return j({ ok: false, error: 'username sudah dipakai' }, 400);
      const id = 'u' + Date.now().toString(36);
      const s = await buatSandi(String(b.sandi));
      await DB.prepare('INSERT INTO users (id, username, sandi_hash, salt, nama, peran, regu, wa, aktif) VALUES (?,?,?,?,?,?,?,?,1)')
        .bind(id, String(b.username).trim(), s.hash, s.salt, b.nama || '', b.peran, (b.peran === 'ketua-regu') ? (b.regu || '') : '', b.wa || '').run();
      return j({ ok: true, id });
    }
    if (path.startsWith('/api/users/') && method === 'PUT') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin') return j({ ok: false, error: 'khusus admin' }, 403);
      const id = decodeURIComponent(path.split('/')[3]);
      const b = await request.json().catch(() => ({}));
      const u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
      if (!u) return j({ ok: false, error: 'pengguna tidak ditemukan' }, 404);
      const sandi = b.sandi ? String(b.sandi) : '';
      if (sandi) { const s = await buatSandi(sandi); await DB.prepare('UPDATE users SET sandi_hash=?, salt=? WHERE id=?').bind(s.hash, s.salt, id).run(); }
      await DB.prepare('UPDATE users SET username=?, nama=?, peran=?, regu=?, wa=?, aktif=? WHERE id=?')
        .bind(String(b.username || u.username).trim(), b.nama !== undefined ? b.nama : u.nama,
              b.peran || u.peran, (b.peran || u.peran) === 'ketua-regu' ? (b.regu !== undefined ? b.regu : u.regu) : '',
              b.wa !== undefined ? b.wa : u.wa,
              b.aktif === undefined ? u.aktif : (b.aktif ? 1 : 0), id).run();
      return j({ ok: true });
    }
    if (path.startsWith('/api/users/') && method === 'DELETE') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin') return j({ ok: false, error: 'khusus admin' }, 403);
      const id = decodeURIComponent(path.split('/')[3]);
      if (id === 'u_admin') return j({ ok: false, error: 'akun admin utama tidak dapat dihapus' }, 400);
      await DB.batch([DB.prepare('DELETE FROM users WHERE id=?').bind(id), DB.prepare('DELETE FROM token WHERE user_id=?').bind(id)]);
      return j({ ok: true });
    }

    /* ---------- RESET (demo — admin only, wajah Simulasi default) ---------- */
    if (path === '/api/reset' && method === 'POST') {
      if (!USER) return tolak();
      if (USER.peran !== 'admin') return j({ ok: false, error: 'khusus admin' }, 403);
      const mode = (await request.json().catch(() => ({}))).mode || 'latihan';
      const sesiId = (await sesiIdDari(DB, request, mode)) || 'live';
      await DB.batch([
        DB.prepare('DELETE FROM posisi WHERE sesi_id=? AND mode=?').bind(sesiId, mode),
        DB.prepare('DELETE FROM kejadian WHERE sesi_id=? AND mode=?').bind(sesiId, mode),
      ]);
      return j({ ok: true });
    }

    return j({ error: 'tidak dikenal' }, 404);
}

/* Error handler global: error D1/SQL dikembalikan sebagai JSON (bukan HTML 500 polos),
   sehingga toast di aplikasi menampilkan penyebab aslinya dan mudah didiagnosis. */
export default {
  async fetch(request, env) {
    try {
      return await tangani(request, env);
    } catch (e) {
      const pesan = (e && (e.message || String(e))) || 'kesalahan tak diketahui';
      console.error('API error:', request.method, new URL(request.url).pathname, pesan, e && e.stack);
      return j({ ok: false, error: 'server: ' + pesan }, 500);
    }
  },
};
