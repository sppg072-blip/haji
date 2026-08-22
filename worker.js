/* IPHI TAMBAKROMO — Tracking Amanah Mengawal Barisan
   Worker: API JSON + aset statis. Geofence = jarak haversine terhadap zona lingkaran.
   Fase 1: check-in/SOS/kartu · Fase 2: POST /api/ping (app jamaah) · Fase 3: POST /api/ble (gelang via radar HP) */

const JSON_HDR = { 'content-type': 'application/json; charset=utf-8' };
const j = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HDR });

function jarakM(aLat, aLng, bLat, bLng) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
const nowISO = () => new Date().toISOString();

async function semuaJamaah(DB) {
  const { results } = await DB.prepare('SELECT * FROM jamaah ORDER BY nama').all();
  return results || [];
}
async function zona(DB) {
  const { results } = await DB.prepare('SELECT * FROM zona').all();
  return results || [];
}
function zonaTerdekat(zonas, lat, lng) {
  let terbaik = null;
  for (const z of zonas) {
    const d = jarakM(lat, lng, z.lat, z.lng);
    if (d <= z.radius && (!terbaik || d < terbaik.jarak)) terbaik = { id: z.id, zona: z.nama, jarak: Math.round(d) };
  }
  return terbaik; // null = di luar semua zona
}

async function catatPosisiKejadian(DB, jamaahId, lat, lng, sumber, akurasi) {
  const t = nowISO();
  await DB.prepare('INSERT INTO posisi (jamaah_id, lat, lng, akurasi, sumber, waktu) VALUES (?,?,?,?,?,?)')
    .bind(jamaahId, lat, lng, akurasi || null, sumber, t).run();
  const zonas = await zona(DB);
  const zt = zonaTerdekat(zonas, lat, lng);
  const zonaSekarang = zt ? zt.zona : null;
  // kejadian geofence: bandingkan zona terakhir dari posisi sebelumnya
  const prev = await DB.prepare(
    `SELECT p.lat, p.lng FROM posisi p WHERE p.jamaah_id=? AND p.id < (SELECT MAX(id) FROM posisi WHERE jamaah_id=?) ORDER BY p.id DESC LIMIT 1`
  ).bind(jamaahId, jamaahId).first();
  let zonaSebelum = null;
  if (prev) { const pz = zonaTerdekat(zonas, prev.lat, prev.lng); zonaSebelum = pz ? pz.zona : null; }
  const kejadian = [];
  if (sumber === 'sos') kejadian.push(['sos', zonaSekarang, 'Tombol SOS ditekan jamaah']);
  if (sumber === 'checkin') kejadian.push(['checkin', zonaSekarang, `Check-in${zt ? ' — ' + zonaSekarang : ' (di luar zona)'}`]);
  if (zonaSekarang && zonaSekarang !== zonaSebelum) kejadian.push(['masuk_zona', zonaSekarang, `Masuk zona ${zonaSekarang}`]);
  else if (!zonaSekarang && zonaSebelum) kejadian.push(['keluar_zona', zonaSebelum, `Keluar dari zona ${zonaSebelum}`]);
  if (sumber === 'ble') kejadian.push(['ble_terlihat', zonaSekarang, `Gelang terdeteksi radar HP${zt ? ' — ' + zonaSekarang : ''}`]);
  /* RANGKAIAN IBADAH: baru masuk zona tahap berikutnya -> maju */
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
    await DB.prepare('INSERT INTO kejadian (jamaah_id, tipe, zona, keterangan, waktu) VALUES (?,?,?,?,?)')
      .bind(jamaahId, k[0], k[1], k[2], t).run();
  }
  return { zonaSekarang, kejadian };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const DB = env.DB;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);

    /* ---------- LOGIN PERAN (kode akses, bisa dioverride via wrangler vars) ---------- */
    const BUAT_TABEL_USERS = async () => {
      await DB.prepare("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, sandi TEXT NOT NULL, nama TEXT DEFAULT '', peran TEXT NOT NULL, regu TEXT DEFAULT '', aktif INTEGER DEFAULT 1)").run();
      const uAda = await DB.prepare('SELECT COUNT(*) c FROM users').first();
      if (!uAda || !uAda.c) {
        const akun = [
          ['u_admin', 'admin', '123', 'Admin IPHI', 'admin', ''],
          ['u_karom', 'karom', '123', 'Ketua Rombongan', 'ketrom', ''],
        ];
        for (let n = 1; n <= 5; n++) akun.push([`u_karu${n}`, `karu${n}`, '123456', `Ketua Regu ${n}`, 'ketua-regu', `Regu ${n} – Wisata Iman`]);
        for (const a of akun) await DB.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,1)').bind(...a).run();
      }
    };
    if (path === '/api/login' && request.method === 'POST') {
      const b = await request.json();
      await BUAT_TABEL_USERS(); /* buat tabel + akun default bila belum ada (aman utk DB lama) */
      const u = await DB.prepare('SELECT * FROM users WHERE username=? AND sandi=? AND aktif=1')
        .bind(String((b && b.user) || '').trim(), String((b && b.sandi) || '')).first();
      if (!u) return j({ ok: false, error: 'nama pengguna / kata sandi salah' }, 401);
      return j({ ok: true, peran: u.peran, regu: u.regu || '', nama: u.nama || u.username, user: u.username });
    }

    /* ---------- SEED (idempoten) ---------- */
    if (path === '/api/seed' && request.method === 'POST') {
      try { await DB.prepare('ALTER TABLE jamaah ADD COLUMN foto TEXT').run(); } catch (e) {} /* migrasi otomatis v1.1 */
      try { await DB.prepare('ALTER TABLE jamaah ADD COLUMN tahap INTEGER DEFAULT 1').run(); } catch (e) {} /* v1.2: rangkaian ibadah */
      await DB.prepare('CREATE TABLE IF NOT EXISTS tahap (urutan INTEGER PRIMARY KEY, nama TEXT NOT NULL, zona_id TEXT NOT NULL)').run();
      await DB.prepare("CREATE TABLE IF NOT EXISTS latihan (id INTEGER PRIMARY KEY AUTOINCREMENT, jamaah_id TEXT NOT NULL, target_m INTEGER, jarak_m REAL, durasi_s INTEGER, selesai INTEGER DEFAULT 0, waktu TEXT NOT NULL)").run();
      const tahapSeed = [
        [1, 'Tiba di Makkah - masuk hotel (Tawaf Qudum)', 'z_hotel'],
        [2, 'Umrah Tamattu (Tawaf, Sai, Tahallul)', 'z_haram'],
        [3, 'Hari Tarwiyah - berangkat & mabit di Mina', 'z_mina'],
        [4, 'WUKUF DI ARAFAH (puncak haji)', 'z_arafah'],
        [5, 'Mabit di Muzdalifah & meliki jumrah', 'z_muzd'],
        [6, 'Jumrah Aqabah, Tahallul & Hari Tasyriq', 'z_mina'],
        [7, "Tawaf Ifadah + Sai, Tawaf Wada' - pulang", 'z_haram'],
      ];
      const tahapAda = await DB.prepare('SELECT COUNT(*) c FROM tahap').first();
      if (!tahapAda || !tahapAda.c) for (const t of tahapSeed) await DB.prepare('INSERT INTO tahap VALUES (?,?,?)').bind(...t).run();
      const ada = await DB.prepare('SELECT COUNT(*) c FROM jamaah').first();
      if (ada && ada.c > 0) return j({ ok: true, pesan: 'data sudah ada', jumlah: ada.c });
      const zonaSeed = [
        ['z_haram', 'Masjidil Haram', 21.42251, 39.82616, 450, '#B4232A'],
        ['z_mina', 'Mina (Area Tenda)', 21.41333, 39.89389, 1500, '#12855A'],
        ['z_arafah', 'Padang Arafah', 21.35486, 39.98413, 2200, '#B48A2F'],
        ['z_muzd', 'Muzdalifah', 21.38763, 39.94142, 1500, '#4338CA'],
        ['z_hotel', 'Hotel (Markas Regu)', 21.42650, 39.81870, 250, '#0E7490'],
      ];
      const jamaahSeed = [
        ['jm01', 'H. Ahmad Syaifuddin', 'X1189421', '0812-3100-101', 67, 'Regu 1 – Wisata Iman', 'Hotel Al-Safa', 1, null, 'Ketua Regu (pembimbing pendamping)'],
        ['jm02', 'Hj. Aminah Nurdiyanti', 'X1189422', '0812-3100-102', 63, 'Regu 1 – Wisata Iman', 'Hotel Al-Safa', 0, 'FSC-A172', 'Lansia, tidak bawa smartphone — GELANG BLE'],
        ['jm03', 'H. Bambang Sutrisno', 'X1189423', '0812-3100-103', 58, 'Regu 2 – Wisata Iman', 'Hotel Al-Safa', 1, null, null],
        ['jm04', 'Hj. Chodijah Maulana', 'X1189424', '0812-3100-104', 71, 'Regu 2 – Wisata Iman', 'Hotel Al-Safa', 0, 'FSC-A188', 'Lansia, kursi roda — GELANG BLE'],
        ['jm05', 'H. Daud Rakhman', 'X1189425', '0812-3100-105', 61, 'Regu 3 – Wisata Iman', 'Hotel Al-Safa', 1, null, null],
        ['jm06', 'Hj. Fatimah Az-Zahra', 'X1189426', '0812-3100-106', 66, 'Regu 3 – Wisata Iman', 'Hotel Al-Safa', 1, null, null],
        ['jm07', 'H. Ganjar Prakoso', 'X1189427', '0812-3100-107', 59, 'Regu 4 – Wisata Iman', 'Hotel Al-Safa', 1, null, null],
        ['jm08', 'Hj. Hasanah Budiyarti', 'X1189428', '0812-3100-108', 74, 'Regu 4 – Wisata Iman', 'Hotel Al-Safa', 0, 'FSC-A201', 'Lansia — GELANG BLE'],
        ['jm09', 'H. Irfan Hakim', 'X1189429', '0812-3100-109', 55, 'Regu 5 – Wisata Iman', 'Hotel Al-Safa', 1, null, null],
        ['jm10', 'Hj. Jasmin Rahmawati', 'X1189430', '0812-3100-110', 62, 'Regu 5 – Wisata Iman', 'Hotel Al-Safa', 1, null, null],
      ];
      for (const z of zonaSeed) await DB.prepare('INSERT INTO zona VALUES (?,?,?,?,?,?)').bind(...z).run();
      for (const m of jamaahSeed) await DB.prepare('INSERT INTO jamaah VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(...m, '').run(); /* + kolom foto (kosong) */
      await BUAT_TABEL_USERS(); /* akun default bila belum ada */
      // posisi awal: semua di hotel
      for (const m of jamaahSeed) {
        const lat = 21.4265 + (Math.random() - 0.5) * 0.002, lng = 39.8187 + (Math.random() - 0.5) * 0.002;
        await catatPosisiKejadian(DB, m[0], lat, lng, 'checkin', 15);
      }
      return j({ ok: true, zona: zonaSeed.length, jamaah: jamaahSeed.length });
    }

    /* ---------- STATE (dashboard polling) ---------- */
    if (path === '/api/state') {
      const ms = await semuaJamaah(DB), zs = await zona(DB);
      const posisi = {};
      (await DB.prepare('SELECT p.* FROM posisi p JOIN (SELECT jamaah_id, MAX(id) mid FROM posisi GROUP BY jamaah_id) t ON p.id=t.mid').all()).results
        .forEach(p => { posisi[p.jamaah_id] = p; });
      const kej = (await DB.prepare('SELECT k.*, j.nama FROM kejadian k LEFT JOIN jamaah j ON j.id=k.jamaah_id ORDER BY k.id DESC LIMIT 40').all()).results || [];
      const state = ms.map(m => {
        const p = posisi[m.id] || null;
        const zt = p ? zonaTerdekat(zs, p.lat, p.lng) : null;
        let zonaLabel = zt ? zt.zona : (p ? 'di luar zona' : 'belum ada data');
        if (p && !zt) { /* toleransi GPS: bila hanya sedikit di luar, sebut zona terdekat */
          let best = null;
          zs.forEach(z => { const d = Math.round(jarakM(p.lat, p.lng, z.lat, z.lng) - z.radius); if (d <= 200 && (!best || d < best.d)) best = { nama: z.nama, d }; });
          if (best) zonaLabel = '\u2248 ' + best.nama + ' (+' + best.d + ' m)';
        }
        return {
          ...m, punya_hp: !!m.punya_hp,
          posisi: p ? { lat: p.lat, lng: p.lng, sumber: p.sumber, waktu: p.waktu } : null,
          zona: zonaLabel, tahap: m.tahap || 1,
        };
      });
      /* matriks jarak antar titik kunci (km) */
      const zonaJarak = [];
      for (let i = 0; i < zs.length; i++) for (let j = i + 1; j < zs.length; j++)
        zonaJarak.push({ a: zs[i].nama, b: zs[j].nama, km: +(jarakM(zs[i].lat, zs[i].lng, zs[j].lat, zs[j].lng) / 1000).toFixed(2) });
      const stat = {
        total: ms.length,
        diZonaBenar: state.filter(s => s.posisi && s.zona !== 'di luar zona').length,
        ble: ms.filter(m => !m.punya_hp).length,
        sosAktif: kej.filter(k => k.tipe === 'sos' && Date.now() - new Date(k.waktu) < 15 * 60000).length,
      };
      const tahapan = (await DB.prepare('SELECT * FROM tahap ORDER BY urutan').all()).results || [];
      const latihanTot = {};
      (await DB.prepare('SELECT jamaah_id, SUM(jarak_m) tot, COUNT(*) sesi FROM latihan GROUP BY jamaah_id').all()).results
        .forEach(r => { latihanTot[r.jamaah_id] = { meter: Math.round(r.tot || 0), sesi: r.sesi }; });
      return j({ jamaah: state, zona: zs, kejadian: kej, stat, zonaJarak, tahapan, latihanTot });
    }

    /* ---------- FASE 2: ping lokasi dari aplikasi jamaah ---------- */
    if (path === '/api/ping' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.jamaahId || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'data tidak lengkap' }, 400);
      const r = await catatPosisiKejadian(DB, b.jamaahId, b.lat, b.lng, 'ping', b.akurasi || 20);
      return j({ ok: true, ...r });
    }

    /* ---------- FASE 3: gelang BLE terlihat radar HP ---------- */
    if (path === '/api/ble' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.beaconId) return j({ ok: false }, 400);
      const m = await DB.prepare('SELECT id FROM jamaah WHERE beacon_id=?').bind(b.beaconId).first();
      if (!m) return j({ ok: false, error: 'beacon tidak terdaftar' }, 404);
      const r = await catatPosisiKejadian(DB, m.id, b.lat, b.lng, 'ble', 60);
      return j({ ok: true, jamaahId: m.id, ...r });
    }

    /* ---------- FASE 1: check-in & SOS ---------- */
    if (path === '/api/checkin' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.jamaahId) return j({ ok: false }, 400);
      const lat = Number.isFinite(b.lat) ? b.lat : 21.4265, lng = Number.isFinite(b.lng) ? b.lng : 39.8187;
      const r = await catatPosisiKejadian(DB, b.jamaahId, lat, lng, 'checkin', b.akurasi || 25);
      return j({ ok: true, metode: b.metode || 'manual', ...r });
    }
    if (path === '/api/sos' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.jamaahId) return j({ ok: false }, 400);
      const lat = Number.isFinite(b.lat) ? b.lat : 21.4265, lng = Number.isFinite(b.lng) ? b.lng : 39.8187;
      const r = await catatPosisiKejadian(DB, b.jamaahId, lat, lng, 'sos', 15);
      return j({ ok: true, ...r });
    }

    /* ---------- ADMIN JAMAAH: tambah/ubah/hapus/impor (Fase 1) ---------- */
    if (path === '/api/jamaah' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.nama || !String(b.nama).trim()) return j({ ok: false, error: 'nama wajib diisi' }, 400);
      const id = b.id || ('jm' + Date.now().toString(36));
      await DB.prepare('INSERT INTO jamaah VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, String(b.nama).trim(), b.paspor || '', b.hp || '', Number(b.umur) || null,
              b.regu || 'Regu 1 – Wisata Iman', b.hotel || '', b.punya_hp ? 1 : 0, b.beacon_id || '', b.catatan || '', b.foto || '').run();
      const h = await DB.prepare("SELECT * FROM zona WHERE nama LIKE 'Hotel%'").first();
      if (h) await catatPosisiKejadian(DB, id, h.lat + (Math.random() - .5) * 0.002, h.lng + (Math.random() - .5) * 0.002, 'checkin', 25);
      return j({ ok: true, id });
    }
    if (path.startsWith('/api/jamaah/') && request.method === 'PUT') {
      const id = decodeURIComponent(path.split('/')[3]);
      const b = await request.json();
      const ada = await DB.prepare('SELECT id, foto FROM jamaah WHERE id=?').bind(id).first();
      if (!ada) return j({ ok: false, error: 'jamaah tidak ditemukan' }, 404);
      await DB.prepare('UPDATE jamaah SET nama=?, paspor=?, hp=?, umur=?, regu=?, hotel=?, punya_hp=?, beacon_id=?, catatan=?, foto=? WHERE id=?')
        .bind(String(b.nama || '').trim() || 'Tanpa Nama', b.paspor || '', b.hp || '', Number(b.umur) || null,
              b.regu || '', b.hotel || '', b.punya_hp ? 1 : 0, b.beacon_id || '', b.catatan || '', b.foto === undefined ? (ada.foto || '') : b.foto, id).run();
      return j({ ok: true });
    }
    if (path.startsWith('/api/jamaah/') && request.method === 'DELETE') {
      const id = decodeURIComponent(path.split('/')[3]);
      await DB.batch([
        DB.prepare('DELETE FROM jamaah WHERE id=?').bind(id),
        DB.prepare('DELETE FROM posisi WHERE jamaah_id=?').bind(id),
        DB.prepare('DELETE FROM kejadian WHERE jamaah_id=?').bind(id),
      ]);
      return j({ ok: true });
    }
    if (path === '/api/jamaah/import' && request.method === 'POST') {
      const b = await request.json();
      const baris = (b && b.rows) || [];
      if (!baris.length) return j({ ok: false, error: 'tidak ada baris' }, 400);
      const h = await DB.prepare("SELECT * FROM zona WHERE nama LIKE 'Hotel%'").first();
      let sukses = 0, gagal = [];
      for (let i = 0; i < baris.length; i++) {
        const r = baris[i] || [];
        const nama = String(r[0] || '').trim();
        if (!nama) { gagal.push('baris ' + (i + 1) + ': nama kosong'); continue; }
        const id = 'jm' + Date.now().toString(36) + i;
        const punyaHP = /^(ya|hp|1|true)$/i.test(String(r[4] == null ? 'ya' : r[4]));
        await DB.prepare('INSERT INTO jamaah VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .bind(id, nama, String(r[1] || '').trim(), String(r[2] || '').trim(), Number(r[3]) || null,
                b.regu || 'Regu 1 – Wisata Iman', b.hotel || '', punyaHP ? 1 : 0, String(r[5] || '').trim(), String(r[6] || '').trim(), String(r[7] || '').trim()).run();
        if (h) await catatPosisiKejadian(DB, id, h.lat + (Math.random() - .5) * 0.002, h.lng + (Math.random() - .5) * 0.002, 'checkin', 25);
        sukses++;
      }
      return j({ ok: true, sukses, gagal });
    }

    /* ---------- MODE LATIHAN: pusatkan zona di lokasi nyata (uji HP) / kembali ke Makkah ---------- */
    const ZONA_MAKKAH = [
      ['z_haram', 'Masjidil Haram', 21.42251, 39.82616, 450, '#B4232A'],
      ['z_mina', 'Mina (Area Tenda)', 21.41333, 39.89389, 1500, '#12855A'],
      ['z_arafah', 'Padang Arafah', 21.35486, 39.98413, 2200, '#B48A2F'],
      ['z_muzd', 'Muzdalifah', 21.38763, 39.94142, 1500, '#4338CA'],
      ['z_hotel', 'Hotel (Markas Regu)', 21.42650, 39.81870, 250, '#0E7490'],
    ];
    if (path === '/api/zone/mode' && request.method === 'POST') {
      const b = await request.json();
      if ((b && b.mode === 'latihan' || b && b.mode === 'nyata') && Number.isFinite(b.lat) && Number.isFinite(b.lng)) {
        const lat = b.lat, lng = b.lng;
        const dLat = m => m / 111320, dLng = m => m / (111320 * Math.cos(lat * Math.PI / 180));
        /* MODE GPS NYATA (utama): zona ritual diletakkan di sekitar posisi pengguna */
        const zonaNyata = [
          ['z_hotel', 'Markas / Hotel', lat, lng, 220, '#0E7490'],
          ['z_haram', 'Masjid (250 m utara)', lat + dLat(250), lng, 220, '#B4232A'],
          ['z_mina', 'Mina (700 m timur)', lat, lng + dLng(700), 250, '#12855A'],
          ['z_arafah', 'Arafah (1,2 km selatan)', lat - dLat(1200), lng, 300, '#B48A2F'],
          ['z_muzd', 'Muzdalifah (800 m barat)', lat, lng - dLng(800), 200, '#4338CA'],
        ];
        await DB.prepare('DELETE FROM zona').run();
        for (const z of zonaNyata) await DB.prepare('INSERT INTO zona VALUES (?,?,?,?,?,?)').bind(...z).run();
        const ms = await semuaJamaah(DB);
        for (const m of ms) await catatPosisiKejadian(DB, m.id, lat + (Math.random() - .5) * 0.001, lng + (Math.random() - .5) * 0.001, 'checkin', 20);
        await DB.prepare('INSERT INTO kejadian (jamaah_id,tipe,zona,keterangan,waktu) VALUES (?,?,?,?,?)')
          .bind(null, 'checkin', null, 'MODE GPS NYATA aktif - zona ritual berpusat di posisi Anda', nowISO()).run();
        return j({ ok: true, mode: 'nyata', pusat: { lat, lng } });
      }
      if (b && b.mode === 'makkah') {
        await DB.prepare('DELETE FROM zona').run();
        for (const z of ZONA_MAKKAH) await DB.prepare('INSERT INTO zona VALUES (?,?,?,?,?,?)').bind(...z).run();
        const ms = await semuaJamaah(DB);
        const hotel = ZONA_MAKKAH[4];
        for (const m of ms) await catatPosisiKejadian(DB, m.id, hotel[2] + (Math.random() - .5) * 0.002, hotel[3] + (Math.random() - .5) * 0.002, 'checkin', 25);
        await DB.prepare('INSERT INTO kejadian (jamaah_id,tipe,zona,keterangan,waktu) VALUES (?,?,?,?,?)')
          .bind(null, 'checkin', null, 'MODE SIMULASI MAKKAH aktif', nowISO()).run();
        return j({ ok: true, mode: 'makkah' });
      }
      return j({ ok: false, error: 'mode tidak dikenal' }, 400);
    }

    /* ---------- LATIHAN JALAN MANDIRI ---------- */
    if (path === '/api/latihan' && request.method === 'POST') {
      const b = await request.json();
      await DB.prepare('CREATE TABLE IF NOT EXISTS latihan (id INTEGER PRIMARY KEY AUTOINCREMENT, jamaah_id TEXT NOT NULL, target_m INTEGER, jarak_m REAL, durasi_s INTEGER, selesai INTEGER DEFAULT 0, waktu TEXT NOT NULL)').run();
      try { await DB.prepare('ALTER TABLE latihan ADD COLUMN nama TEXT').run(); } catch (e) {}
      const jid = (b && b.jamaahId) || '';
      const nm = ((b && b.nama) || '').slice(0, 60);
      if (!jid && !nm) return j({ ok: false, error: 'jamaahId atau nama wajib' }, 400);
      await DB.prepare('INSERT INTO latihan (jamaah_id, nama, target_m, jarak_m, durasi_s, selesai, waktu) VALUES (?,?,?,?,?,?,?)')
        .bind(jid, nm, Math.round(b.targetM || 0), Math.round(b.jarakM || 0), Math.round(b.durasiS || 0), b.selesai ? 1 : 0, nowISO()).run();
      const tot = await DB.prepare('SELECT SUM(jarak_m) tot, COUNT(*) sesi FROM latihan WHERE jamaah_id=?').bind(jid).first();
      const totNama = await DB.prepare('SELECT SUM(jarak_m) tot, COUNT(*) sesi FROM latihan WHERE nama=?').bind(nm).first();
      const sumber = jid ? tot : totNama;
      return j({ ok: true, totalMeter: Math.round((sumber && sumber.tot) || 0), sesi: (sumber && sumber.sesi) || 0 });
    }
    if (path === '/api/latihan' && request.method === 'GET') {
      const { results } = await DB.prepare('SELECT l.*, COALESCE(l.nama, j.nama) AS nama FROM latihan l LEFT JOIN jamaah j ON j.id=l.jamaah_id ORDER BY l.id DESC LIMIT 100').all();
      return j({ latihan: results || [] });
    }

    /* ---------- KALIBRASI TITIK KUNCI: pindahkan zona ke koordinat nyata ---------- */
    if (path === '/api/zone/set' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.id || !Number.isFinite(b.lat) || !Number.isFinite(b.lng)) return j({ ok: false, error: 'data tidak lengkap' }, 400);
      const z = await DB.prepare('SELECT * FROM zona WHERE id=?').bind(b.id).first();
      if (!z) return j({ ok: false, error: 'zona tidak ditemukan' }, 404);
      const nama = (b.nama && String(b.nama).trim()) || z.nama;
      const radius = Number.isFinite(Number(b.radius)) && Number(b.radius) > 20 ? Math.round(Number(b.radius)) : z.radius;
      await DB.prepare('UPDATE zona SET nama=?, lat=?, lng=?, radius=? WHERE id=?').bind(nama, b.lat, b.lng, radius, b.id).run();
      await DB.prepare('INSERT INTO kejadian (jamaah_id,tipe,zona,keterangan,waktu) VALUES (?,?,?,?,?)')
        .bind(null, 'checkin', nama, "Titik kunci '" + nama + "' dikalibrasi ke posisi aktual", nowISO()).run();
      return j({ ok: true, zona: nama });
    }

    /* ---------- MANAJEMEN PENGGUNA (dipakai halaman Admin) ---------- */
    if (path === '/api/users' && request.method === 'GET') {
      await BUAT_TABEL_USERS(); /* sekaligus akun default bila kosong */
      const { results } = await DB.prepare('SELECT id, username, nama, peran, regu, aktif FROM users ORDER BY peran, username').all();
      return j({ users: results || [] });
    }
    if (path === '/api/users' && request.method === 'POST') {
      const b = await request.json();
      if (!b || !b.username || !b.sandi || !b.peran) return j({ ok: false, error: 'username, sandi, dan peran wajib' }, 400);
      const ada = await DB.prepare('SELECT id FROM users WHERE username=?').bind(String(b.username).trim()).first();
      if (ada) return j({ ok: false, error: 'username sudah dipakai' }, 400);
      const id = 'u' + Date.now().toString(36);
      await DB.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,1)').bind(id, String(b.username).trim(), String(b.sandi), b.nama || '', b.peran, (b.peran === 'ketua-regu') ? (b.regu || '') : '').run();
      return j({ ok: true, id });
    }
    if (path.startsWith('/api/users/') && request.method === 'PUT') {
      const id = decodeURIComponent(path.split('/')[3]);
      const b = await request.json();
      const u = await DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
      if (!u) return j({ ok: false, error: 'pengguna tidak ditemukan' }, 404);
      await DB.prepare('UPDATE users SET username=?, sandi=?, nama=?, peran=?, regu=?, aktif=? WHERE id=?')
        .bind(String(b.username || u.username).trim(), b.sandi || u.sandi, b.nama !== undefined ? b.nama : u.nama,
              b.peran || u.peran, (b.peran || u.peran) === 'ketua-regu' ? (b.regu !== undefined ? b.regu : u.regu) : '',
              b.aktif === undefined ? u.aktif : (b.aktif ? 1 : 0), id).run();
      return j({ ok: true });
    }
    if (path.startsWith('/api/users/') && request.method === 'DELETE') {
      const id = decodeURIComponent(path.split('/')[3]);
      if (id === 'u_admin') return j({ ok: false, error: 'akun admin utama tidak dapat dihapus' }, 400);
      await DB.prepare('DELETE FROM users WHERE id=?').bind(id).run();
      return j({ ok: true });
    }

    /* ---------- reset (demo) ---------- */
    if (path === '/api/reset' && request.method === 'POST') {
      await DB.batch([
        DB.prepare('DELETE FROM posisi'), DB.prepare('DELETE FROM kejadian'), DB.prepare('DELETE FROM jamaah'), DB.prepare('DELETE FROM zona'),
      ]);
      return j({ ok: true });
    }

    return j({ error: 'tidak dikenal' }, 404);
  },
};
