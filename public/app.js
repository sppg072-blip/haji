/* IPHI TAMBAKROMO — Tracking Amanah Mengawal Barisan
   Simulasi (latihan) & Tracking (kenyataan), role-aware, auth token. */
let peta = null, marker = {}, lingkaran = [], state = null, simTimer = null, dlgMode = '';

const LS = { sesi: 'tbk_sesi', tok: 'tbk_tok', wajah: 'tbk_wajah', lokasi: 'tbk_lokasi', sesiLatihan: 'tbk_sesi_latihan' };
const S = {
  get sesi(){ try { return JSON.parse(localStorage.getItem(LS.sesi) || 'null'); } catch(e){ return null; } },
  set sesi(v){ v ? localStorage.setItem(LS.sesi, JSON.stringify(v)) : localStorage.removeItem(LS.sesi); },
  get tok(){ return localStorage.getItem(LS.tok) || ''; },
  get wajah(){ return localStorage.getItem(LS.wajah) || 'nyata'; },
  set wajah(v){ localStorage.setItem(LS.wajah, v); },
  get lokasi(){ return localStorage.getItem(LS.lokasi) || 'makkah'; },
  set lokasi(v){ localStorage.setItem(LS.lokasi, v); },
  get sesiLatihan(){ return localStorage.getItem(LS.sesiLatihan) || ''; },
  set sesiLatihan(v){ v ? localStorage.setItem(LS.sesiLatihan, v) : localStorage.removeItem(LS.sesiLatihan); }
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function api(path, opts = {}) {
  const h = { 'content-type': 'application/json', ...(opts.headers || {}) };
  if (S.tok) h['authorization'] = 'Bearer ' + S.tok;
  const r = await fetch(path, { ...opts, headers: h });
  let body = ''; try { body = await r.text(); } catch(e){}
  let d; try { d = JSON.parse(body); } catch(e){
    // respons bukan JSON (mis. error 500/HTML) — tampilkan status + potongan isi
    const snip = (body||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,120);
    d = { ok:false, error:'Server error ('+r.status+')' + (snip ? ': '+snip : '') };
  }
  if (r.status === 401 || (d && d.ok === false && d.error === 'tidak terautentikasi')) {
    toast('Sesi berakhir / login ulang diperlukan', true); keluar(true); throw new Error('unauthorized');
  }
  if (d && d.ok === false && !d.error) d.error = 'Gagal memproses permintaan';
  return d;
}

function toast(msg, err = false) {
  const t = document.getElementById('toast'); if (!t) return;
  t.textContent = msg; t.classList.toggle('err', err); t.style.opacity = '1';
  clearTimeout(toast._t); toast._t = setTimeout(() => t.style.opacity = '0', 2600);
}

/* ---------- AUTH ---------- */
async function cekSesi() {
  if (!S.tok) { tampilLogin(); return false; }
  try {
    const d = await api('/api/me', { method: 'GET' });
    if (d.ok) { S.sesi = { peran: d.peran, regu: d.regu, nama: d.nama, user: d.user }; return true; }
    tampilLogin(); return false;
  } catch(e){ return false; }
}
function tampilLogin() { document.getElementById('loginOv').style.display = 'flex'; }
async function doLogin() {
  const user = document.getElementById('loginUser').value.trim();
  const sandi = document.getElementById('loginKode').value;
  if (!user) { document.getElementById('loginErr').textContent = 'Isi nama pengguna'; return; }
  const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, sandi }) });
  const d = await r.json();
  if (!d.ok) { document.getElementById('loginErr').textContent = '❌ ' + (d.error || 'gagal'); return; }
  if (!d.token) { document.getElementById('loginErr').textContent = '❌ respons login tidak valid'; return; }
  localStorage.setItem(LS.tok, d.token);
  S.sesi = { peran: d.peran, regu: d.regu, nama: d.nama, user: d.user };
  if (d.sandi_default) toast('⚠️ Sandi masih bawaan — segera ganti oleh Admin', true);
  document.getElementById('loginOv').style.display = 'none';
  initApp();
}
function keluar(bool) { if (bool !== true) api('/api/logout', { method: 'POST' }).catch(()=>{}); S.sesi = null; localStorage.removeItem(LS.tok); location.reload(); }

/* ---------- INIT ---------- */
function initApp() {
  document.getElementById('btnMenu').style.display = 'block';
  document.getElementById('wajahToggle').style.display = '';
  document.getElementById('topbar').style.display = '';
  document.querySelector('#loginOv').style.display = 'none';
  // alur sesuai permintaan: login -> pilih LOKASI (selalu) -> pilih MODE
  document.getElementById('lokasiOv').style.display = 'flex';
}

/* ---------- LOKASI (Makkah / Indonesia) ---------- */
/* Pilih lokasi, lalu pilih mode (Simulasi/Tracking). Set zona Tracking Indonesia dilakukan di pilihWajah. */
function pilihLokasi(l) {
  S.lokasi = l;
  document.getElementById('lokasiOv').style.display = 'none';
  // di Makkah TIDAK ada simulasi -> sembunyikan pilihan Simulasi (overlay & toggle)
  const makkah = (l === 'makkah');
  const mdSim = document.getElementById('mdSimulasi');
  if (mdSim) mdSim.style.display = makkah ? 'none' : '';
  const wSim = document.getElementById('wSim');
  if (wSim) wSim.style.display = makkah ? 'none' : '';
  // Makkah selalu Tracking
  if (makkah && S.wajah !== 'nyata') S.wajah = 'nyata';
  document.getElementById('modeOv').style.display = 'flex';
  // Indonesia: mulai baca GPS sejak sekarang (warm-up) supaya zona bisa dibuat cepat;
  // peta hanya diterbangkan bila GPS BENAR2 dapat posisi (bukan perkiraan)
  if (!makkah) bacaGPS().then(pos => {
    gambarPosisiSaya(pos.lat, pos.lng, pos.akurasi);
    if (peta && !pos.fallback) peta.flyTo([pos.lat, pos.lng], 13);
  });
  renderNav();
}
/* GPS gagal -> zona dipasang di perkiraan, TAPI dicoba lagi otomatis di belakang:
   begitu fix GPS asli diperoleh, zona dipindah ke posisi sebenarnya
   (selama pengguna belum memindahkannya sendiri via seret/kalibrasi). */
let zonaFallbackAktif = null;   // {mode, sesiId, lat, lng}
function jarakKoordinat(aLat, aLng, bLat, bLng) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function jadwalUlangGPS() {
  if (jadwalUlangGPS.jalan) return;
  jadwalUlangGPS.jalan = true;
  let sisa = 8;                                  // ±3 menit pengecekan
  const coba = async () => {
    if (!zonaFallbackAktif || sisa-- <= 0) { jadwalUlangGPS.jalan = false; return; }
    let pos = null;
    try { pos = await bacaGPS(15000, true); } catch(e) {}
    if (pos && !pos.fallback) { await pindahkanZonaKeGPS(zonaFallbackAktif, pos); jadwalUlangGPS.jalan = false; return; }
    setTimeout(coba, 15000);
  };
  setTimeout(coba, 8000);
}
async function pindahkanZonaKeGPS(info, pos) {
  zonaFallbackAktif = null;
  gambarPosisiSaya(pos.lat, pos.lng, pos.akurasi);
  await polling(true);
  if (!state || !state.zona || !state.zona.length) return;
  // hormati penyesuaian manual: bila zona sudah digeser jauh dari titik perkiraan, biarkan
  const pusat = state.zona.find(z => z.id === 'z_hotel') || state.zona[0];
  if (jarakKoordinat(info.lat, info.lng, pusat.lat, pusat.lng) > 500) {
    toast('📍 GPS aktif — zona dibiarkan mengikuti pengaturan manual Anda');
    return;
  }
  const boleh = S.sesi && (S.sesi.peran === 'admin' || S.sesi.peran === 'ketrom');
  if (!boleh) { toast('📍 GPS aktif — minta Admin/KaRom reset zona ke posisi Anda', true); return; }
  let r;
  if (info.mode === 'latihan') {
    r = await api('/api/zone/init', { method:'POST', body: JSON.stringify({ lat: pos.lat, lng: pos.lng, sesiId: info.sesiId, regu: (S.sesi && S.sesi.regu) || '', paksa: true }) });
  } else {
    r = await api('/api/zone/track', { method:'POST', body: JSON.stringify({ lokasi:'indonesia', lat: pos.lat, lng: pos.lng }) });
  }
  if (r.ok) {
    await polling(true);
    if (peta) peta.flyTo([pos.lat, pos.lng], 13);
    toast('📍 GPS aktif — zona otomatis dipindah ke posisi Anda sebenarnya');
  }
}
/* Pasang zona Tracking Indonesia di posisi terbaik yang tersedia (GPS, atau perkiraan bila gagal). */
async function pasangZonaIndonesia(pesanOk) {
  toast('📡 Mencari posisi GPS…');
  const pos = await bacaGPS(15000);
  gambarPosisiSaya(pos.lat, pos.lng, pos.akurasi);
  if (peta && !pos.fallback) peta.flyTo([pos.lat, pos.lng], 13);
  const r = await api('/api/zone/track', { method:'POST', body: JSON.stringify({ lokasi:'indonesia', lat:pos.lat, lng:pos.lng }) });
  if (r.ok) {
    if (pos.fallback) { zonaFallbackAktif = { mode:'nyata', sesiId: r.sesiId, lat: pos.lat, lng: pos.lng }; jadwalUlangGPS(); }
    toast(pos.fallback
      ? '⚠️ GPS belum terbaca — zona sementara di perkiraan (Semarang), akan otomatis pindah ke posisi Anda begitu GPS aktif'
      : pesanOk, !!pos.fallback);
    await polling(true);
  } else toast('Gagal: '+(r.error||''), true);
}
/* Pastikan zona Tracking tersedia untuk lokasi terpilih — HANYA bila belum ada
   (bootstrap pertama kali, tanpa konfirmasi karena tidak menimpa apa pun).
   Mengubah zona yang sudah ada tetap lewat 🔁 Reset Zona / 🎯 Kalibrasi. */
async function pastikanZonaTracking() {
  await polling(true);                                   // state segar utk mode+lokasi ini
  if (state && state.zona && state.zona.length) return;  // zona sudah ada -> jangan sentuh
  if (S.lokasi === 'indonesia') {
    await pasangZonaIndonesia('🇮🇩 Zona Tracking Indonesia ditempatkan di posisi Anda');
  } else {
    const r = await api('/api/zone/track', { method:'POST', body: JSON.stringify({ lokasi:'makkah' }) });
    if (r.ok) { toast('🕋 Zona Tracking = koordinat Makkah'); await polling(true); }
    else toast('Gagal set zona Makkah: '+(r.error||''), true);
  }
}

/* ---------- POSISI SAYA (GPS) ---------- */
/* Baca GPS sekali dengan cache 60 dtk; resolve SELALU (fallback perkiraan Semarang bila GPS tak tersedia/ditolak). */
let posisiSayaCache = null;   // {lat,lng,akurasi,waktu}
let markerSaya = null, lingkarSaya = null;
function bacaGPS(timeoutMs = 10000, fresh = false) {
  if (!fresh && posisiSayaCache && Date.now() - posisiSayaCache.waktu < 60000) return Promise.resolve({ ...posisiSayaCache });
  return new Promise(resolve => {
    const gagal = () => resolve({ lat: -6.9932, lng: 110.4203, akurasi: 3000, fallback: true });
    if (!navigator.geolocation) return gagal();
    navigator.geolocation.getCurrentPosition(
      p => { posisiSayaCache = { lat: p.coords.latitude, lng: p.coords.longitude, akurasi: p.coords.accuracy, waktu: Date.now() }; resolve({ ...posisiSayaCache }); },
      gagal,
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: fresh ? 0 : 20000 }
    );
  });
}
/* Titik biru "Posisi Anda" di peta */
function gambarPosisiSaya(lat, lng, akurasi) {
  if (!peta || typeof L === 'undefined') return;
  if (!markerSaya) {
    markerSaya = L.circleMarker([lat, lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2A6FDB', fillOpacity: 1 }).addTo(peta);
    markerSaya.bindTooltip('📍 Posisi Anda', { permanent: true, direction: 'top' });
    lingkarSaya = L.circle([lat, lng], { radius: Math.min(akurasi || 60, 500), color: '#2A6FDB', weight: 1, fillOpacity: 0.08 }).addTo(peta);
  } else {
    markerSaya.setLatLng([lat, lng]);
    lingkarSaya.setLatLng([lat, lng]); lingkarSaya.setRadius(Math.min(akurasi || 60, 500));
  }
}

/* ---------- WAJAH ---------- */
function pilihWajah(w, silent) {
  // di Makkah TIDAK ada simulasi -> paksa ke Tracking
  if (S.lokasi === 'makkah') w = 'nyata';
  S.wajah = w;
  document.getElementById('modeOv').style.display = 'none';
  // kalau baru pilih mode: pastikan zona tersedia (bootstrap sekali, tidak menimpa)
  if (!silent && w === 'nyata') pastikanZonaTracking();
  // Simulasi di Indonesia: otomatis buat sesi + letakkan zona proporsional di posisi Anda.
  if (!silent && w === 'latihan' && S.lokasi === 'indonesia') initZonaLatihanAuto();
  document.getElementById('wSim').classList.toggle('on', w === 'latihan');
  document.getElementById('wNyata').classList.toggle('on', w === 'nyata');
  // tag wajah di dashboard (lokasi ikut, supaya jelas Indonesia/Makkah)
  const tag = document.getElementById('viewTag');
  if (tag) tag.textContent = w === 'latihan' ? '🥾 Simulasi' : (S.lokasi === 'indonesia' ? '🕋 Tracking · 🇮🇩 Indonesia' : '🕋 Tracking · Makkah');
  // header warna
  document.documentElement.style.setProperty('--wajah-kepala', w === 'latihan'
    ? 'linear-gradient(120deg,#0B4F63,#0E7490)' : 'linear-gradient(120deg,#0B5D3B,#12855A)');
  renderNav();
  polling(true);
}
function cekMode() {
  if (!S.wajah) document.getElementById('modeOv').style.display = 'flex';
}
function gantiLokasi() { document.getElementById('lokasiOv').style.display = 'flex'; }
/* Reset zona sesuai lokasi terpilih (Makkah = koordinat asli; Indonesia = posisi Anda). */
async function resetZona() {
  const l = S.lokasi;
  if (l === 'makkah') {
    if (!confirm('Kembalikan zona Tracking ke koordinat asli Makkah (Hotel, Masjidil Haram, Mina, Arafah, Muzdalifah)?\nIni menghapus hasil kalibrasi sebelumnya di mode Tracking.')) return;
    const r = await api('/api/zone/track', { method:'POST', body: JSON.stringify({ lokasi:'makkah' }) });
    if (r.ok) { toast('🔄 Zona Tracking direset ke koordinat Makkah'); polling(); } else toast('Gagal: '+(r.error||''), true);
    return;
  }
  if (!confirm('Kembalikan zona Tracking Indonesia ke posisi Anda saat ini (proporsi jarak asli)?\nIni menghapus hasil kalibrasi sebelumnya di mode Tracking Indonesia.')) return;
  await pasangZonaIndonesia('🔄 Zona Tracking Indonesia direset ke posisi Anda');
}

/* ---------- SIDEBAR / DRAWER (menu dikelompokkan, bisa ditutup) ---------- */
let aktifV = 'dash';
function bukaDrawer() {
  document.getElementById('drawer').classList.add('on');
  document.getElementById('drawerBek').classList.add('on');
}
function tutupDrawer() {
  document.getElementById('drawer').classList.remove('on');
  document.getElementById('drawerBek').classList.remove('on');
}
/* Menu dikelompokkan per fungsi supaya tidak bertebaran */
function menuGrup() {
  const p = S.sesi && S.sesi.peran;
  const w = S.wajah;
  const isInd = S.lokasi === 'indonesia';          // indonesia: simulasi + tracking; makkah: hanya tracking
  const boleh = (p === 'admin' || p === 'ketrom'); // kalibrasi & reset hanya admin/karom
  const g = [];
  // --- utama ---
  const utama = [{ v: 'dash', l: '🗺️ Dashboard' }];
  if (p === 'admin') utama.push({ v: 'kelola', l: '🛂 Kelola Jamaah' }, { v: 'pengguna', l: '👥 Pengguna' });
  if (isInd && (p === 'admin' || p === 'ketrom' || p === 'ketua-regu')) utama.push({ v: 'progres', l: '📊 Progres Latihan' });
  g.push({ t: 'Utama', items: utama });
  // --- mode terkait ---
  if (w === 'latihan') {
    const it = [];
    if (isInd) it.push({ v: 'simulasi', l: '🥾 Setup Simulasi' });
    if (isInd) it.push({ l: '🥾 Latihan Mandiri', href: 'latihan.html' });
    if (isInd && p === 'admin') it.push({ l: '🧪 Simulator Perangkat', href: 'sim.html' });
    if (it.length) g.push({ t: 'Simulasi', items: it });
  } else {
    const it = [{ l: '✅ Absensi Rombongan', href: 'absensi.html' }, { l: '📡 Radar Gelang (BLE)', href: 'radar.html' }, { l: '🖨️ Kartu Massal', href: 'kartu-semua.html' }];
    g.push({ t: 'Tracking', items: it });
  }
  // --- kalibrasi & zona ---
  if (boleh) {
    const it = [{ l: '🎯 Kalibrasi Titik', act: 'bukaKal()' }, { l: '📋 Riwayat Kalibrasi', act: 'bukaKalLog()' }];
    if (w !== 'latihan') it.push({ l: '🔁 Reset Zona Lokasi', act: 'resetZona()' });
    g.push({ t: 'Zona & Kalibrasi', items: it });
  }
  // --- lokasi & akun ---
  g.push({ t: 'Lainnya', items: [
    { l: '📍 Ganti Lokasi (' + (isInd ? '🇮🇩 Indonesia' : '🕋 Makkah') + ')', act: 'gantiLokasi()' },
    { l: '🚪 Keluar', act: 'keluar()' },
  ]});
  return g;
}
function renderNav() {
  const nav = document.getElementById('nav'); if (!nav) return;
  nav.innerHTML = menuGrup().map(g => `
    <div class="dr-grup">${g.t}</div>
    ${g.items.map(it => it.href
      ? `<a class="dr-item" href="${it.href}" target="_blank" rel="noopener">${it.l}<small>↗</small></a>`
      : `<button class="dr-item ${it.v === aktifV ? 'on' : ''}" onclick="tutupDrawer();${it.act || `tampilView('${it.v}')`}">${it.l}</button>`).join('')}`).join('');
}
function tampilView(v) {
  aktifV = v;
  ['view-dash','view-kelola','view-pengguna','view-simulasi','view-progres'].forEach(id => document.getElementById(id).classList.toggle('on', id === 'view-' + v));
  renderNav();
  tutupDrawer();
  if (v === 'kelola') muatJamaah();
  if (v === 'pengguna') muatUsers();
  if (v === 'simulasi') muatSesi();
  if (v === 'progres') muatProgres();
  if (v === 'dash') setTimeout(() => peta && peta.invalidateSize(), 60);
}

/* ---------- SEED ---------- */
async function seed() { await fetch('/api/seed', { method: 'POST' }).catch(()=>{}); }

/* ---------- POLLING ---------- */
const qs = () => '?mode=' + S.wajah + '&lokasi=' + S.lokasi + (S.wajah === 'latihan' && S.sesiLatihan ? '&sesi=' + S.sesiLatihan : '');
async function polling(fresh) {
  try {
    const d = await api('/api/state' + qs());
    state = d;
    renderSesiInfo();
    gambarZona(); gambarMarker(); renderDaftar(); renderKejadian(); renderJarak(); renderTahap(); renderStat();
    if (!document.getElementById('dlg').open) isiDialog();
  } catch(e){ /* handled */ }
}
function renderSesiInfo() {
  const el = document.getElementById('sesiInfo');
  if (!el) return;
  const peran = S.sesi && S.sesi.peran;
  const lbl = { ketrom: '🧭 KaRom', admin: '🛂 Admin', 'ketua-regu': '🚩 ' + (S.sesi.regu || '') }[peran] || (S.sesi && S.sesi.user) || '';
  // label lokasi mengikuti pilihan pengguna — BUKAN hardcoded Makkah
  const lok = S.lokasi === 'indonesia' ? '🇮🇩 Indonesia' : '🕋 Makkah';
  const w = S.wajah === 'latihan'
    ? ' · 🥾 Simulasi' + (state && state.sesiId ? ' · sesi ' + state.sesiId : ' · tanpa sesi')
    : ' · 🕋 Tracking · ' + lok;
  el.textContent = (lbl || '') + w;
  const dr = document.getElementById('drSesi'); if (dr) dr.textContent = (lbl || '') + w;
}

/* ---------- PETA ---------- */
let petaDasar = {}, petaAktif = null;
function lapisanPeta() {
  petaDasar.jalan = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' });
  petaDasar.satelit = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri World Imagery' });
  petaAktif = (localStorage.getItem('tbk_peta') === 'satelit') ? petaDasar.satelit : petaDasar.jalan;
  petaAktif.addTo(peta);
}
/* Pusatkan peta ke posisi GPS pengguna, zoom level jalan (17) */
async function pusatkanPeta() {
  const pos = await bacaGPS(12000);
  gambarPosisiSaya(pos.lat, pos.lng, pos.akurasi);
  if (peta) peta.flyTo([pos.lat, pos.lng], 17, { duration: .8 });
  toast(pos.fallback ? '⚠️ GPS belum terbaca — menampilkan perkiraan' : '📍 Dipusatkan ke posisi Anda (zoom jalan)', !!pos.fallback);
}
function gantiPeta() {
  if (!peta || !petaDasar.jalan) return;
  peta.removeLayer(petaAktif);
  petaAktif = (petaAktif === petaDasar.jalan) ? petaDasar.satelit : petaDasar.jalan;
  localStorage.setItem('tbk_peta', petaAktif === petaDasar.satelit ? 'satelit' : 'jalan');
  petaAktif.addTo(peta);
  perbaruiLabelPeta();
}
function perbaruiLabelPeta() {
  const b = document.getElementById('btnPeta');
  if (b) b.textContent = (petaAktif === petaDasar.satelit) ? '🗺️ Street' : '🛰️ Satelit';
}
function initPeta() {
  if (typeof L === 'undefined') return; // preview tanpa CDN
  peta = L.map('peta', { zoomControl: true }).setView([21.4190, 39.8550], 12);
  lapisanPeta();
  perbaruiLabelPeta();
  // kalibrasi lewat klik peta
  peta.on('click', e => {
    if (!kalPilih) return;
    const lat = e.latlng.lat, lng = e.latlng.lng;
    kalPilih = null;
    document.getElementById('peta').style.cursor = '';
    kirimKalKe(lat, lng, 'peta');
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { kalPilihBatal(); tutupDrawer(); } });
}
function gambarZona() {
  if (!peta || !state) return;
  const kunci = state.zona.map(z => z.id + z.lat).join('|');
  if (lingkaran.kunci === kunci) return;
  lingkaran.forEach(c => c.remove()); lingkaran = [];
  state.zona.forEach(z => {
    const c = L.circle([z.lat, z.lng], { radius: z.radius, color: z.warna, weight: 2, fillOpacity: 0.08 }).addTo(peta);
    try { const el = c.getElement(); if (el) el.setAttribute('pointer-events', 'visiblePainted'); } catch(e) {}
    c.bindTooltip(z.nama, { permanent: true, direction: 'center', className: 'lbl-zona', interactive: false });
    try { const tt = c.getTooltip && c.getTooltip().getElement(); if (tt) tt.style.pointerEvents = 'none'; } catch(e) {}
    pasangSeretZona(c, z);   // zona bisa diseret utk dipindah (Admin/KaRom)
    lingkaran.push(c);
  });
  lingkaran.kunci = kunci;
  // zona berubah (dibuat/dikalibrasi/di-reset) -> otomatis bingkai ke zona,
  // supaya peta tidak tertinggal di view lama (mis. Makkah) saat zona sudah di Indonesia
  if (lingkaran.length && gambarZona.lastFit !== kunci) {
    gambarZona.lastFit = kunci;
    const bounds = L.latLngBounds(state.zona.map(z => [z.lat, z.lng]));
    peta.fitBounds(bounds.pad(0.3));
  }
}
/* Zona (lingkaran) bisa DISERET di peta lalu diturunkan untuk dipindah.
   Hanya Admin/KaRom (otorisasi server juga mengecek). Semua perpindahan tercatat
   di riwayat kalibrasi dengan sumber 'seret'. */
function pasangSeretZona(c, z) {
  if (!bolehKal()) return;
  try { const el = c.getElement(); el.style.cursor = 'move'; el.setAttribute('pointer-events', 'visiblePainted'); } catch(e) {}
  c.on('mousedown', e => {
    if (kalPilih) return;                       // sedang mode pilih-titik: jangan seret
    L.DomEvent.preventDefault(e.originalEvent);
    peta.dragging.disable();
    const geser = ev => c.setLatLng(ev.latlng);
    const lepas = async ev => {
      peta.off('mousemove', geser); peta.off('mouseup', lepas);
      peta.dragging.enable();
      const lat = ev.latlng.lat, lng = ev.latlng.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat - z.lat) < 1e-7 && Math.abs(lng - z.lng) < 1e-7)) return;
      if (!confirm(`Pindahkan "${z.nama}" ke ${lat.toFixed(5)}, ${lng.toFixed(5)}?`)) {
        c.setLatLng([z.lat, z.lng]);            // batal -> kembalikan posisi semula
        return;
      }
      const r = await api('/api/zone/set', { method:'POST', body: JSON.stringify({ id: z.id, lat, lng, mode:S.wajah, sesiId: state && state.sesiId, sumber:'seret', lokasi:S.lokasi }) });
      if (r.ok) { toast('✋ ' + (r.zona || z.nama) + ' dipindah (seret)'); polling(); }
      else { toast('Gagal: ' + (r.error || ''), true); c.setLatLng([z.lat, z.lng]); }
    };
    peta.on('mousemove', geser); peta.on('mouseup', lepas);
  });
}

const ikonPin = (warna, emoji) => L.divIcon({
  html: `<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${warna};border:2.5px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center"><span style="transform:rotate(45deg);font-size:13px">${emoji}</span></div>`,
  className: '', iconSize: [30,30], iconAnchor: [15,30], popupAnchor: [0,-28]
});
function gambarMarker() {
  if (!peta || !state) return;
  const seen = new Set();
  state.jamaah.forEach(m => {
    if (!m.posisi) return;
    seen.add(m.id);
    const warna = pinWarna(m);
    const emoji = sumberEmoji(m.posisi.sumber);
    const wa = waDigits(m.hp);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${m.posisi.lat},${m.posisi.lng}`;
    const waUrl = wa ? `https://wa.me/${wa}?text=${encodeURIComponent('Assalamualaikum ' + m.nama + ', kami memantau posisi Anda di IPHI TAMBAKROMO.')}` : '';
    const popup = `${m.foto ? `<img src="${esc(m.foto)}" style="width:52px;height:52px;border-radius:9px;object-fit:cover;margin-bottom:4px">` : ''}<b>${esc(m.nama)}</b><br><small>${esc(perangkatLbl(m))}<br>Sumber: ${esc(m.posisi.sumber)} · ${new Date(m.posisi.waktu).toLocaleTimeString('id-ID')}<br>Zona: <b>${esc(m.zona)}</b><br><a href="jamaah.html?id=${encodeURIComponent(m.id)}" target="_blank">buka kartu 🪪</a></small><br><small><a href="${mapsUrl}" target="_blank" rel="noopener" style="display:inline-flex;gap:4px;align-items:center;margin-top:4px;text-decoration:none;background:#EFF3EF;border:1px solid #D8E2DC;border-radius:8px;padding:4px 9px;font-weight:700">🗺️ Peta</a>${waUrl ? `<a href="${waUrl}" target="_blank" rel="noopener" style="display:inline-flex;gap:4px;align-items:center;margin-top:4px;text-decoration:none;background:#E7F6EC;border:1px solid #BEE3CC;border-radius:8px;padding:4px 9px;font-weight:700;color:#196A3D">💬 WA</a>` : ''}</small>`;
    if (marker[m.id]) { marker[m.id].setLatLng([m.posisi.lat, m.posisi.lng]); marker[m.id].setPopupContent(popup); }
    else marker[m.id] = L.marker([m.posisi.lat, m.posisi.lng], { icon: ikonPin(warna, emoji) }).addTo(peta).bindPopup(popup);
  });
  // hapus marker jamaah yang dihapus
  Object.keys(marker).forEach(id => { if (!seen.has(id)) { try { peta.removeLayer(marker[id]); } catch(e){} delete marker[id]; } });
}
const sumberEmoji = s => s === 'sos' ? '🆘' : s === 'ble' ? '⌚' : s === 'checkin' ? '✅' : '📱';

/* ---------- RENDER PANEL ---------- */
function renderTahap() {
  const el = document.getElementById('tahapList'); if (!el || !state) return;
  const per = {};
  state.jamaah.forEach(m => { per[m.tahap] = (per[m.tahap] || 0) + 1; });
  const zonaNama = {}; state.zona.forEach(z => zonaNama[z.id] = z.nama);
  el.innerHTML = state.tahapan.map(t => {
    const n = per[t.urutan] || 0;
    return `<div style="display:flex;gap:7px;align-items:center;padding:4px 0;border-bottom:1px dashed var(--garis)"><b style="width:18px;text-align:center;color:${n ? 'var(--hijau)' : 'var(--text3)'}">${t.urutan}</b><div style="flex:1">${esc(t.nama)}<br><small style="color:var(--text3)">📍 ${esc(zonaNama[t.zona_id] || t.zona_id)}</small></div><span class="chip ${n ? 'c-ok' : 'c-luar'}">${n ? n + ' orang' : '—'}</span></div>`;
  }).join('') + '<div style="font-size:9.5px;color:var(--text3);margin-top:5px">Tahap maju otomatis saat masuk zona tahap berikutnya.</div>';
}
function renderJarak() {
  const el = document.getElementById('jarakList'); if (!el || !state) return;
  el.innerHTML = state.zonaJarak.map(z => `<div>📍 ${esc(z.a)} ↔ ${esc(z.b)} : <b>${z.km} km</b></div>`).join('');
}
function renderStat() {
  if (!state) return;
  const s = state.stat, el = document.getElementById('stat');
  el.innerHTML = `<span>${s.total} jamaah</span><span>${s.diZonaBenar} di zona</span><span>${s.ble} BLE</span>` + (s.sosAktif ? `<span class="sos-on" style="cursor:pointer" title="Klik untuk tindak lanjut" onclick="bukaSosTindak()">🆘 ${s.sosAktif} SOS AKTIF</span>` : '');
}

/* ---------- SOS AKTIF: tindak lanjut ---------- */
function renderSosTindak() {
  const list = (state && state.sosList) || [];
  const el = document.getElementById('sosList');
  if (!list.length) { el.innerHTML = '<div style="font-size:12px;color:var(--abu);padding:8px">Tidak ada SOS aktif.</div>'; return; }
  el.innerHTML = list.map(k => {
    const wa = waDigits(k.hp);
    // posisi tepat bila ada; fallback ke 0,0 bila tidak ada
    const mapsUrl = (Number.isFinite(k.lat) && Number.isFinite(k.lng))
      ? `https://www.google.com/maps/search/?api=1&query=${k.lat},${k.lng}`
      : '';
    const mapsLink = mapsUrl ? `<a class="abtn abtn-kartu" href="${mapsUrl}" target="_blank" rel="noopener">🗺️ Peta</a>` : '';
    return `<div style="border:1px solid var(--garis);border-left:5px solid var(--merah);border-radius:11px;padding:10px;background:#fff">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <b style="font-size:13px">🆘 ${esc(k.nama)}</b>
        <small style="color:var(--abu);font-size:10.5px">${new Date(k.waktu).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta'})}</small>
      </div>
      <small style="color:var(--abu);display:block;margin:3px 0 6px">${esc(k.regu||'—')}${k.zona?' · '+esc(k.zona):''}<br>${(Number.isFinite(k.lat)&&Number.isFinite(k.lng))?`<b style="color:var(--merah)">📍 ${k.lat.toFixed(6)}, ${k.lng.toFixed(6)}</b>${k.sumber?' · via '+esc(k.sumber):''}`:''}</small>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${mapsLink}
        ${wa?`<a class="abtn abtn-kartu" href="https://wa.me/${wa}?text=${encodeURIComponent('Assalamualaikum, kami dari ketua regu melihat SOS dari Anda. Di mana posisi Anda?')}" target="_blank" rel="noopener">💬 WA</a>`:''}
        <button class="abtn abtn-edit" onclick="sosSelesai('${k.id}','${esc(k.nama).replace(/'/g,"\\'")}')">✅ Tandai Selesai</button>
      </div>
    </div>`;
  }).join('');
}
function bukaSosTindak() {
  renderSosTindak();
  requestAnimationFrame(()=>document.getElementById('dlgSos').showModal());
}
async function sosSelesai(id, nama) {
  if (!confirm('Tandai SOS '+nama+' sebagai sudah ditangani?')) return;
  const r = await api('/api/sos/selesai', { method:'POST', body: JSON.stringify({ id }) });
  if (r.ok) {
    toast('✅ SOS '+nama+' ditangani');
    await polling();                 // refresh state (badge & daftar)
    renderSosTindak();               // render ulang daftar dalam dialog (tanpa menutup)
    if (!(state.sosList||[]).length) { document.getElementById('dlgSos').close(); }
  } else toast('Gagal: '+(r.error||''), true);
}
const zonaKelas = t => t === 'di luar zona' ? 'kz-luar' :
  t && t.startsWith('Masjidil') ? 'kz-haram' :
  (t || '').toLowerCase().includes('mina') ? 'kz-mina' :
  (t || '').toLowerCase().includes('arafah') ? 'kz-arafah' :
  (t || '').toLowerCase().includes('muzd') ? 'kz-muzd' : 'kz-hotel';
function renderDaftar() {
  const el = document.getElementById('daftar'); if (!el || !state) return;
  el.innerHTML = state.jamaah.map(m => {
    const sosBaru = state.kejadian.some(k => k.jamaah_id === m.id && k.tipe === 'sos' && Date.now() - new Date(k.waktu) < 15 * 60000);
    const zonaCls = m.zona === 'di luar zona' || !m.posisi ? 'c-luar' : 'c-ok';
    const menit = m.posisi ? Math.max(0, Math.round((Date.now() - new Date(m.posisi.waktu)) / 60000)) : null;
    const lamaTakTerlihat = m.punya_gelang && !m.punya_hp && menit != null && menit > 30;
    const lt = (state.latihanTot || {})[m.id];
    return `<div class="jm ${sosBaru ? 'sos' : ''} ${zonaKelas(m.zona)} ${!m.punya_hp ? 'ble' : ''}" onclick="fokus('${encodeURIComponent(m.id)}')"><div class="ava">${inisial(m.nama)}</div><div class="info"><b>${esc(m.nama)}</b><small>${perangkatIkon(m)} · T${m.tahap || 1}/7${lt ? ' · 🥾 ' + (lt.meter / 1000).toFixed(1) + ' km' : ''} · ${menit != null ? menit + ' mnt lalu (' + sumberEmoji(m.posisi.sumber) + ')' : 'belum ada'}</small></div><span class="chip ${zonaCls}">${esc(m.zona)}</span></div>`;
  }).join('');
}
function renderKejadian() {
  const el = document.getElementById('kejadian'); if (!el || !state) return;
  el.innerHTML = state.kejadian.slice(0, 25).map(k => {
    const ikon = { sos:'🆘', masuk_zona:'🟢', keluar_zona:'🟠', checkin:'✅', ble_terlihat:'⌚', tahap:'🕋' }[k.tipe] || '•';
    const mJ = k.jamaah_id ? state.jamaah.find(x => x.id === k.jamaah_id) : null;
    const waK = mJ ? waDigits(mJ.hp) : '';
    return `<div class="kj">${ikon} <b>${esc(k.nama || '')}</b> — ${esc(k.keterangan)}${(k.tipe === 'sos' && waK) ? ` <a href="https://wa.me/${waK}" target="_blank" rel="noopener" style="display:inline-block;background:#E7F6EC;border:1px solid #BEE3CC;color:#196A3D;font-weight:800;border-radius:8px;padding:4px 10px;text-decoration:none">💬</a>` : ''}<br><small style="color:var(--abu)">${new Date(k.waktu).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta'})}</small></div>`;
  }).join('') || '<div style="font-size:11px;color:var(--abu)">Belum ada kejadian.</div>';
}
function fokus(id) { id = decodeURIComponent(id); const m = state && state.jamaah.find(x => x.id === id); if (m && m.posisi && peta) { peta.flyTo([m.posisi.lat, m.posisi.lng], 16, { duration: 0.8 }); if (marker[id]) marker[id].openPopup(); } }
function waDigits(t){ const d = String(t||'').replace(/[^0-9]/g,''); if(!d) return ''; if(d.startsWith('0')) return '62'+d.slice(1); if(d.startsWith('62')) return d; if(d.startsWith('8')) return '62'+d; return d; }
const inisial = n => n.replace(/^(H\.|Hj\.)\s*/, '').split(' ').slice(0, 2).map(x => x[0]).join('').toUpperCase();
const RITUAL_NAMA = ['Hotel→Haram','Tawaf','Sa\'i','→Mina','→Arafah','→Muzdalifah','→Mina (Jumrah)','→Haram (Ifadah)','Tawaf Wada\''];
/* label & warna perangkat — dukung HP saja, gelang saja, atau keduanya */
const perangkatLbl = m => m.punya_hp && m.punya_gelang ? '📱+⌚ HP & gelang' : (m.punya_hp ? '📱 ber-HP' : '⌚ gelang BLE' + (m.beacon_id?' '+m.beacon_id:''));
const perangkatIkon = m => m.punya_hp && m.punya_gelang ? '📱⌚' : (m.punya_hp ? '📱' : '⌚');
const pinWarna = m => m.punya_hp ? '#12855A' : '#B48A2F';

/* ---------- PROGRES LATIHAN (pembimbing) ---------- */
async function muatProgres(){
  const sesi = S.sesiLatihan;
  const d = await api('/api/latihan/progres' + (sesi ? '?sesi='+sesi : '') );
  if(!d.ok){ const el=document.getElementById('hasilProgres'); if(el) el.textContent='⚠️ '+(d.error||'gagal'); return; }
  const el = document.getElementById('hasilProgres'); if(el) el.textContent = (d.total||0)+' jamaah · sesi '+(d.sesiId||'-')+(d.fallback?' (menampilkan SEMUA sesi — sesi aktif kosong)':'');
  const bolehReset = S.sesi && ['admin','ketrom','ketua-regu'].includes(S.sesi.peran);
  const rows = d.rows || [];
  const tbody = document.querySelector('#tabelProgres tbody');
  tbody.innerHTML = rows.map(m=>{
    const per = m.perRitual||{};
    const list = Object.keys(per).map(k=>{
      const i=Number(k); const nama = (i>=0 && i<RITUAL_NAMA.length)?RITUAL_NAMA[i]:('#'+k);
      return `<span style="display:inline-block;background:#E8F1EC;color:var(--hijau);border-radius:6px;padding:2px 6px;margin:1px 3px 1px 0;font-size:9.5px;font-weight:700">${nama} ${per[k].meter.toLocaleString('id-ID')}m${per[k].sesi>1?' ×'+per[k].sesi:''}</span>`;
    }).join('');
    const nmEsc = esc(m.nama).replace(/'/g,"\\'");
    return `<tr><td><b>${esc(m.nama)}</b><br><small style="color:var(--abu)">${esc(m.regu||'—')} ${m.punya_gelang?' · ⌚':''}</small></td><td><b>${m.meter.toLocaleString('id-ID')} m</b>${m.meter?'':' <small style="color:var(--merah)">belum</small>'}</td><td>${m.sesi}</td><td style="max-width:260px;font-size:10px;line-height:1.7">${list||'—'}</td><td>${bolehReset?`<button class="abtn abtn-hapus" title="Bersihkan histori latihan (mulai dari awal)" onclick="resetLatihan('${encodeURIComponent(m.jamaah_id)}','${nmEsc}')">🔄</button>`:''}</td></tr>`;
  }).join('') || '<tr><td colspan=5 style="text-align:center;color:var(--abu)">Belum ada data latihan pada sesi ini.</td></tr>';
}
/* Bersihkan SEMUA histori latihan seorang jamaah (semua sesi) — mulai dari awal */
async function resetLatihan(id,nama){
  id = decodeURIComponent(id);
  if(!confirm('Bersihkan SEMUA histori latihan '+nama+' (semua sesi) dan mulai dari awal?\nTindakan ini tidak dapat dibatalkan.')) return;
  const r = await api('/api/latihan/reset',{method:'POST',body:JSON.stringify({jamaahId:id})});
  if(r.ok){ toast('🔄 Histori '+nama+' dibersihkan ('+r.terhapus+' catatan)'); muatProgres(); polling(); }
  else toast('Gagal: '+(r.error||''), true);
}

/* ---------- CHECKIN / SOS ---------- */
function isiDialog() {
  if (!state) return;
  document.getElementById('dlgJamaah').innerHTML = state.jamaah.map(m => `<option value="${encodeURIComponent(m.id)}">${esc(m.nama)}</option>`).join('');
  document.getElementById('dlgZona').innerHTML = state.zona.map(z => `<option value="${encodeURIComponent(z.id)}">${esc(z.nama)}</option>`).join('');
}
function bukaCheckin(){ dlgMode='checkin'; document.getElementById('dlgJudul').textContent='✅ Check-in Jamaah'; document.getElementById('dlgZonaWrap').style.display=''; document.getElementById('dlgOk').textContent='Check-in'; document.getElementById('dlg').showModal(); }
function bukaSOS(){ dlgMode='sos'; document.getElementById('dlgJudul').textContent='🆘 Simulasi SOS'; document.getElementById('dlgZonaWrap').style.display=''; document.getElementById('dlgOk').textContent='Kirim SOS'; document.getElementById('dlg').showModal(); }
document.getElementById('dlgOk').onclick = async () => {
  const id = decodeURIComponent(document.getElementById('dlgJamaah').value);
  const zid = decodeURIComponent(document.getElementById('dlgZona').value);
  const z = state.zona.find(z => z.id === zid);
  const lat = z.lat + (Math.random() - .5) * z.radius / 60000, lng = z.lng + (Math.random() - .5) * z.radius / 60000;
  await api('/api/' + dlgMode, { method:'POST', body: JSON.stringify({ jamaahId: id, lat, lng, metode:'manual-ketua', mode:S.wajah, sesiId: state.sesiId }) });
  document.getElementById('dlg').close(); polling();
};

/* ---------- KALIBRASI ---------- */
const bolehKal = () => { const p = S.sesi && S.sesi.peran; return p === 'admin' || p === 'ketrom'; };
async function bukaKal() {
  if (!state) await polling(true);          // pastikan state termuat (dulu: diam-diam return)
  if (!state) { toast('Data belum termuat — tunggu sebentar lalu coba lagi', true); return; }
  // kalau zona belum ada di mode/lokasi ini: buat SEKALI (ditunggu), lalu buka dialog
  if (!state.zona || !state.zona.length) {
    toast('⏳ Zona belum ada — membuat otomatis di posisi Anda…');
    if (S.wajah === 'latihan') await initZonaLatihanAuto();
    else await pastikanZonaTracking();
    await polling(true);
    if (!state || !state.zona || !state.zona.length) {
      toast('Zona masih belum dibuat — periksa koneksi lalu coba lagi, atau reset zona.', true); return;
    }
  }
  const sel = document.getElementById('kalZona');
  sel.innerHTML = state.zona.map(z => `<option value="${encodeURIComponent(z.id)}">${esc(z.nama)}</option>`).join('');
  document.getElementById('kalJudul').textContent = (S.wajah === 'latihan' ? '🎯 Kalibrasi Titik Ritual (Simulasi)' : '🎯 Kalibrasi Titik Nyata (Tracking ' + (S.lokasi === 'indonesia' ? 'Indonesia' : 'Makkah') + ')');
  document.getElementById('kalNama').value = ''; document.getElementById('kalRadius').value = '';
  document.getElementById('kalLat').value = ''; document.getElementById('kalLng').value = '';
  document.getElementById('dlgKal').showModal();
}
/* Kirim kalibrasi ke server — dipakai GPS, klik peta, koordinat manual.
   sumber: 'gps' | 'peta' | 'koordinat' (tercatat di riwayat kalibrasi). */
async function kirimKalKe(lat, lng, sumber) {
  if (!peta) return;
  const id = decodeURIComponent(document.getElementById('kalZona').value);
  if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const r = await api('/api/zone/set', { method:'POST', body: JSON.stringify({ id, nama: document.getElementById('kalNama').value, radius: Number(document.getElementById('kalRadius').value) || undefined, lat, lng, mode:S.wajah, sesiId: state && state.sesiId, sumber, lokasi: S.lokasi }) });
  document.getElementById('dlgKal').close();
  if (r.ok) { polling(); toast('🎯 ' + r.zona + ' dikalibrasi (' + (sumber || 'manual') + ')'); } else toast('Gagal: ' + (r.error || ''), true);
}
/* Kalibrasi dgn koordinat manual (diketik) */
async function pakaiKoordinat() {
  const lat = parseFloat(document.getElementById('kalLat').value);
  const lng = parseFloat(document.getElementById('kalLng').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    toast('Koordinat tidak valid — contoh: -6.9932 , 110.4203', true); return;
  }
  await kirimKalKe(lat, lng, 'koordinat');
}
/* ---------- RIWAYAT KALIBRASI ---------- */
async function muatKalLog() {
  const el = document.getElementById('kalLogList');
  el.innerHTML = '<div style="color:var(--abu)">Memuat…</div>';
  const d = await api('/api/kalibrasi?lokasi=' + S.lokasi);
  if (!d.ok) { el.innerHTML = '<div style="color:var(--merah)">⚠️ ' + esc(d.error || 'gagal') + '</div>'; return; }
  const ikon = { gps: '📡', peta: '📍', seret: '✋', koordinat: '📌', reset: '🔁', auto: '⚙️', manual: '✏️' };
  el.innerHTML = (d.riwayat || []).map(k => `
    <div style="border:1px solid var(--garis);border-left:4px solid var(--hijau);border-radius:9px;padding:7px 10px;background:#fff">
      <b>${ikon[k.sumber] || '✏️'} ${esc(k.zona_nama || k.zona_id || 'zona')} <small style="color:var(--abu)">(${esc(k.sumber)})</small></b>
      <small style="color:var(--abu);display:block;margin-top:2px">
        ${new Date(k.waktu).toLocaleString('id-ID')} · oleh <b>${esc(k.oleh || '—')}</b> · ${k.mode === 'latihan' ? '🥾 Simulasi' : '🕋 Tracking'}<br>
        📌 ${Number.isFinite(k.lat) ? k.lat.toFixed(5) + ', ' + k.lng.toFixed(5) : '—'}${k.radius ? ' · r=' + k.radius + ' m' : ''}
      </small>
    </div>`).join('') || '<div style="color:var(--abu)">Belum ada rekaman kalibrasi untuk lokasi ini.</div>';
}
function bukaKalLog() {
  document.getElementById('kalLogLok').textContent = S.lokasi === 'indonesia' ? '🇮🇩 Indonesia' : '🕋 Makkah';
  muatKalLog();
  try { document.getElementById('dlgKal').close(); } catch(e) {}
  requestAnimationFrame(() => document.getElementById('dlgKalLog').showModal());
}
async function kirimKal() {
  if (!peta) return;
  const btn = document.getElementById('kalBtnGps');
  btn.textContent = '📡 Membaca GPS…'; btn.disabled = true;
  const pos = await bacaGPS(12000, true);   // selalu minta bacaan segar utk kalibrasi
  btn.textContent = '📡 Gunakan Posisi Saya'; btn.disabled = false;
  if (pos.fallback) {
    toast('⚠️ GPS tidak terbaca di perangkat ini — gunakan "📍 Pilih di Peta" untuk kalibrasi manual', true);
    return;
  }
  gambarPosisiSaya(pos.lat, pos.lng, pos.akurasi);
  await kirimKalKe(pos.lat, pos.lng, 'gps');
}
/* Kalibrasi manual: klik lokasi di peta (berguna saat GPS tidak tersedia, mis. di laptop) */
let kalPilih = null;
function kalPilihPeta() {
  const v = document.getElementById('kalZona').value;
  if (!v) { toast('Pilih titiknya dulu', true); return; }
  kalPilih = decodeURIComponent(v);
  document.getElementById('dlgKal').close();
  document.getElementById('peta').style.cursor = 'crosshair';
  toast('📍 Klik lokasi di peta untuk menempatkan titik — tekan Esc untuk batal');
}
function kalPilihBatal() {
  if (!kalPilih) return;
  kalPilih = null;
  document.getElementById('peta').style.cursor = '';
  toast('Pilih-di-peta dibatalkan');
}

/* ---------- SIMULASI ---------- */
async function muatSesi() {
  const d = await api('/api/sesi?mode=latihan');
  const el = document.getElementById('daftarSesi');
  const sesi = d.sesi || [];
  el.innerHTML = sesi.length ? sesi.map(s => `<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px dashed var(--garis)"><span>${esc(s.nama)} <small style="color:var(--abu)">(${s.regu||'semua'} · ${new Date(s.waktu).toLocaleDateString('id-ID')})</small></span>${S.wajah==='latihan' ? `<button class="btn b2" onclick="pakaiSesi('${s.id}')">Pakai</button>` : ''}</div>`).join('') : 'Belum ada sesi latihan.';
  if (sesi.length && !S.sesiLatihan) { S.sesiLatihan = sesi[0].id; }
}
async function buatSesi() {
  const nama = document.getElementById('sesiNama').value.trim() || ('Sesi ' + new Date().toLocaleString('id-ID'));
  const regu = document.getElementById('sesiRegu').value.trim();
  const d = await api('/api/sesi', { method:'POST', body: JSON.stringify({ nama, regu }) });
  if (d.ok) { S.sesiLatihan = d.id; toast('✅ Sesi dibuat: ' + d.nama); document.getElementById('sesiNama').value=''; document.getElementById('sesiRegu').value=''; muatSesi(); polling(); }
  else toast('Gagal: ' + (d.error||''), true);
}
function pakaiSesi(id) { S.sesiLatihan = id; toast('Sesi dipakai: ' + id); polling(); }
function muatSesiLatihan() { muatSesi(); }
/* Buka Simulasi di Indonesia: otomatis buat sesi + letakkan zona proporsional di posisi pengguna.
   Langsung terbang ke posisi begitu GPS jadi; bila GPS gagal -> fallback perkiraan + notifikasi.
   Ada penanda agar tidak dobel-jalan bila dipanggil berkali (mis. tombol + bukaKal). */
let zonaInitJalan = false;
async function initZonaLatihanAuto(paksa) {
  if (zonaInitJalan) return;
  zonaInitJalan = true;
  try {
    // zona sesi sudah ada (kemarin/hasil kalibrasi) -> LANGSUNG pakai tanpa baca GPS
    // (semulus mode Tracking — tidak ada tunggu GPS & tidak ada lompat-lompat)
    if (!paksa) {
      await polling(true);
      if (state && state.zona && state.zona.length && (!S.sesiLatihan || state.sesiId === S.sesiLatihan)) return;
    }
    toast(paksa ? '📡 Mencari posisi GPS… (zona dibuat ulang)' : '📡 Mencari posisi GPS…');
    const pos = await bacaGPS(15000);
    gambarPosisiSaya(pos.lat, pos.lng, pos.akurasi);
    if (peta && !pos.fallback) peta.flyTo([pos.lat, pos.lng], 13);   // umpan balik instan, tak menunggu API
    if (!S.sesiLatihan) await buatSesi();
    const r = await api('/api/zone/init', { method:'POST', body: JSON.stringify({ lat: pos.lat, lng: pos.lng, sesiId: S.sesiLatihan, regu: (S.sesi && S.sesi.regu) || '', paksa: !!paksa }) });
    if (r.ok) {
      S.sesiLatihan = r.sesiId;
      if (pos.fallback && !r.sudahAda) { zonaFallbackAktif = { mode:'latihan', sesiId: r.sesiId, lat: pos.lat, lng: pos.lng }; jadwalUlangGPS(); }
      await polling(true);
      if (r.sudahAda) { /* zona (kalibrasi) dipertahankan, hanya pastikan posisi jamaah terisi */ }
      else toast(pos.fallback
        ? '⚠️ GPS belum terbaca — zona sementara di perkiraan (Semarang), otomatis pindah ke posisi Anda begitu GPS aktif'
        : '✅ Zona simulasi otomatis di sekitar posisi Anda', !!pos.fallback);
    } else {
      toast('Gagal memasang zona simulasi: ' + (r.error || ''), true);
    }
  } finally { zonaInitJalan = false; }
}

/* ---------- KELOLA JAMAAH ---------- */
let JAMAAH = []; let FOTO = ''; let editId = null;
async function muatJamaah() {
  const d = await api('/api/state' + qs());
  JAMAAH = d.jamaah || [];
  document.querySelector('#tabelJamaah tbody').innerHTML = JAMAAH.map(m => `<tr><td style="display:flex;gap:8px;align-items:center">${m.foto?`<img src="${esc(m.foto)}" style="width:34px;height:34px;border-radius:9px;object-fit:cover">`:'<div style="width:34px;height:34px;border-radius:9px;background:#EDF1EF;display:flex;align-items:center;justify-content:center">📷</div>'}<div><b>${esc(m.nama)}</b><br><small>${esc(m.regu||'')}</small></div></td><td>${esc(m.paspor||'—')}</td><td>${m.umur||'—'}</td><td><span class="chip ${m.punya_hp?'c-ok':'c-ble'}">${m.punya_hp&&m.punya_gelang?'📱+⌚':(m.punya_hp?'📱':'⌚')}</span></td><td>${esc(m.beacon_id||'—')}</td><td style="max-width:150px"><small>${esc(m.catatan||'—')}</small></td><td><div class="aksi"><a class="abtn abtn-kartu" href="jamaah.html?id=${encodeURIComponent(m.id)}" target="_blank">🪪 Kartu</a><button class="abtn abtn-latih" onclick="latihLink('${encodeURIComponent(m.id)}','${esc(m.nama).replace(/'/g,"\\'")}')">🥾 Latihan</button><a class="abtn abtn-kartu" href="radar.html?pasang=${encodeURIComponent(m.id)}" target="_blank" title="Pasangkan gelang BLE">⌚ Gelang</a><button class="abtn abtn-edit" onclick="bukaEdit('${encodeURIComponent(m.id)}')">✏️</button><button class="abtn abtn-hapus" onclick="hapusJamaah('${encodeURIComponent(m.id)}','${esc(m.nama).replace(/'/g,"\\'")}')">🗑️</button></div></td></tr>`).join('');
}
const chk = id => document.getElementById(id).checked;
function setChk(id, val){ document.getElementById(id).checked = !!val; }
function refGelang(){ document.getElementById('wrapBeacon').style.display = document.getElementById('fGelang').checked ? '' : 'none'; }
function bukaTambah(){ editId=null; hapusFoto(); document.getElementById('fJudul').textContent='Tambah Jamaah'; ['fNama','fPaspor','fHp','fUmur','fBeacon','fCatatan'].forEach(i=>document.getElementById(i).value=''); document.getElementById('fRegu').value='Regu 1 – Wisata Iman'; document.getElementById('fHotel').value='Hotel Al-Safa'; setChk('fHP',true); setChk('fGelang',false); refGelang(); document.getElementById('dlgForm').showModal(); }
function bukaEdit(id){ id=decodeURIComponent(id); const m=JAMAAH.find(x=>x.id===id); if(!m) return; editId=id; document.getElementById('fJudul').textContent='Ubah: '+m.nama; document.getElementById('fNama').value=m.nama; document.getElementById('fPaspor').value=m.paspor||''; document.getElementById('fHp').value=m.hp||''; document.getElementById('fUmur').value=m.umur||''; document.getElementById('fRegu').value=m.regu||''; document.getElementById('fHotel').value=m.hotel||''; setChk('fHP',!!m.punya_hp); setChk('fGelang',!!m.punya_gelang); document.getElementById('fBeacon').value=m.beacon_id||''; document.getElementById('fCatatan').value=m.catatan||''; FOTO=m.foto||''; const p=document.getElementById('fFotoPrev'); if(FOTO){ p.src=FOTO; p.style.display=''; } else { p.style.display='none'; } document.getElementById('fFotoHapus').style.display=FOTO?'':'none'; refGelang(); document.getElementById('dlgForm').showModal(); }
document.getElementById('fGelang').onchange = refGelang;
function pilihFoto(inp){ const f = inp.files && inp.files[0]; if(!f) return; const img=new Image(); img.onload=()=>{ const maks=360, skala=Math.min(1,maks/Math.max(img.width,img.height)); const c=document.createElement('canvas'); c.width=Math.round(img.width*skala); c.height=Math.round(img.height*skala); c.getContext('2d').drawImage(img,0,0,c.width,c.height); FOTO=c.toDataURL('image/jpeg',0.72); const p=document.getElementById('fFotoPrev'); p.src=FOTO; p.style.display=''; document.getElementById('fFotoHapus').style.display=''; }; img.src=URL.createObjectURL(f); }
function hapusFoto(){ FOTO=''; document.getElementById('fFotoPrev').style.display='none'; document.getElementById('fFoto').value=''; document.getElementById('fFotoHapus').style.display='none'; }
async function simpanForm(){ const b={ nama:document.getElementById('fNama').value, paspor:document.getElementById('fPaspor').value, hp:document.getElementById('fHp').value, umur:document.getElementById('fUmur').value, regu:document.getElementById('fRegu').value, hotel:document.getElementById('fHotel').value, punya_hp:chk('fHP'), punya_gelang:chk('fGelang'), beacon_id:document.getElementById('fBeacon').value, catatan:document.getElementById('fCatatan').value, foto:FOTO, mode:S.wajah, sesiId: state && state.sesiId }; if(!b.nama.trim()){ toast('Nama wajib diisi', true); return; } const r = editId ? await api('/api/jamaah/'+encodeURIComponent(editId),{method:'PUT',body:JSON.stringify(b)}) : await api('/api/jamaah',{method:'POST',body:JSON.stringify(b)}); document.getElementById('hasilKelola').textContent = r.ok ? (editId?'✅ Perubahan disimpan':'✅ Jamaah ditambahkan') : '❌ '+(r.error||'gagal'); document.getElementById('dlgForm').close(); muatJamaah(); }
async function hapusJamaah(id,nama){ id=decodeURIComponent(id); if(!confirm('Hapus '+nama+' beserta riwayat posisinya?')) return; const r=await api('/api/jamaah/'+encodeURIComponent(id),{method:'DELETE'}); document.getElementById('hasilKelola').textContent = r.ok? '🗑️ '+nama+' dihapus' : '❌ '+(r.error||''); muatJamaah(); }
let LL = null;
async function latihLink(id,nama){
  id = decodeURIComponent(id);
  const r = await api('/api/jamaah/'+encodeURIComponent(id)+'/latihan-link',{method:'POST', body: JSON.stringify({ sesiId: S.sesiLatihan || undefined })});
  if(!r.ok){ toast('Gagal: '+(r.error||''), true); return; }
  // sinkronkan sesi aktif dgn sesi di link agar progres latihan jamaah terlihat pembimbing
  if (r.sesiId && !S.sesiLatihan) { S.sesiLatihan = r.sesiId; }
  LL = { id, nama, link: r.url };
  document.getElementById('llJudul').textContent = '🥾 Link Latihan — ' + nama;
  document.getElementById('llNama').textContent = 'Kirim link ini ke '+nama+' agar ia bisa membuka latihan mandiri pribadinya, tanpa perlu login.';
  document.getElementById('llLink').value = r.url;
  document.getElementById('llHasil').textContent = '';
  document.getElementById('dlgLatihLink').showModal();
}
async function salinLatihLink(){
  if(!LL) return;
  try { await navigator.clipboard.writeText(LL.link); document.getElementById('llHasil').textContent = '✅ Link disalin ke papan klip'; }
  catch(e){ const inp=document.getElementById('llLink'); inp.select(); document.execCommand('copy'); document.getElementById('llHasil').textContent='✅ Link disalin'; }
}
function waLatihLink(){
  if(!LL) return;
  const waUrl = 'https://wa.me/?text=' + encodeURIComponent('Assalamualaikum '+LL.nama+', link latihan mandiri Anda untuk mempersiapkan fisik ibadah haji:\n\n'+LL.link+'\n\nBuka link ini, lalu mulai latihan sesuai target jarak. Rutin ya! 🥾');
  window.open(waUrl,'_blank');
  document.getElementById('llHasil').textContent = '💬 WhatsApp dibuka — kirim ke '+LL.nama;
}
function bukaImpor(){ document.getElementById('impHasil').textContent=''; document.getElementById('dlgImpor').showModal(); }
async function jalankanImpor(){ const rows=document.getElementById('impTeks').value.split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#')).map(l=>l.split(/\t|;/).map(c=>c.trim())); if(!rows.length){ document.getElementById('impHasil').textContent='❌ Tidak ada baris'; return; } const r=await api('/api/jamaah/import',{method:'POST',body:JSON.stringify({rows,regu:document.getElementById('impRegu').value,hotel:document.getElementById('impHotel').value,mode:S.wajah,sesiId:state && state.sesiId})}); document.getElementById('impHasil').textContent = r.ok? `✅ ${r.sukses} diimpor${r.gagal.length?' · gagal: '+r.gagal.join('; '):''}` : '❌ '+r.error; muatJamaah(); }

/* ---------- PENGUNA (admin) ---------- */
let USERS=[]; let editUserId=null;
async function muatUsers(){ const d=await api('/api/users'); USERS=d.users||[]; const peranLbl={'ketua-regu':'🚩 KaRu','ketrom':'🧭 KaRom','admin':'🛂 Admin'}; document.querySelector('#tabelUser tbody').innerHTML=USERS.map(u=>`<tr><td><b>${esc(u.username)}</b><br><small>${esc(u.nama||'—')}</small></td><td>${peranLbl[u.peran]||u.peran}</td><td>${esc(u.regu||'—')}</td><td>${esc(u.wa||'—')}</td><td>${u.aktif?'<span class="chip c-ok">aktif</span>':'<span class="chip c-ble">nonaktif</span>'}</td><td><div class="aksi"><button class="abtn abtn-edit" onclick="bukaEditUser('${encodeURIComponent(u.id)}')">✏️</button><button class="abtn abtn-hapus" onclick="hapusUser('${encodeURIComponent(u.id)}','${esc(u.username).replace(/'/g,"\\'")}')">🗑️</button></div></td></tr>`).join(''); }
function bukaUser(){ editUserId=null; document.getElementById('uJudul').textContent='Tambah Pengguna'; ['uUser','uNama','uRegu','uWa','uSandi'].forEach(i=>document.getElementById(i).value=''); document.getElementById('uPeran').value='ketua-regu'; document.getElementById('uWrapRegu').style.display=''; document.getElementById('dlgUser').showModal(); }
function bukaEditUser(id){ id=decodeURIComponent(id); const u=USERS.find(x=>x.id===id); if(!u) return; editUserId=id; document.getElementById('uJudul').textContent='Ubah: '+u.username; document.getElementById('uUser').value=u.username; document.getElementById('uNama').value=u.nama||''; document.getElementById('uPeran').value=u.peran; document.getElementById('uRegu').value=u.regu||''; document.getElementById('uWa').value=u.wa||''; document.getElementById('uSandi').value=''; document.getElementById('uWrapRegu').style.display=u.peran==='ketua-regu'?'':'none'; document.getElementById('dlgUser').showModal(); }
document.getElementById('uPeran').onchange = e => document.getElementById('uWrapRegu').style.display = e.target.value==='ketua-regu'?'':'none';
async function simpanUser(){ const b={ username:document.getElementById('uUser').value.trim(), nama:document.getElementById('uNama').value.trim(), peran:document.getElementById('uPeran').value, regu:document.getElementById('uRegu').value.trim(), wa:document.getElementById('uWa').value.trim(), sandi:document.getElementById('uSandi').value }; if(!b.username){ toast('Username wajib', true); return; } if(!editUserId && !b.sandi){ toast('Kata sandi wajib untuk pengguna baru', true); return; } const r = editUserId ? await api('/api/users/'+encodeURIComponent(editUserId),{method:'PUT',body:JSON.stringify(b)}) : await api('/api/users',{method:'POST',body:JSON.stringify(b)}); document.getElementById('hasilUser').textContent = r.ok? (editUserId?'✅ Perubahan disimpan':'✅ Pengguna ditambahkan') : '❌ '+(r.error||'gagal'); document.getElementById('dlgUser').close(); muatUsers(); }
async function hapusUser(id,uname){ id=decodeURIComponent(id); if(!confirm('Hapus pengguna '+uname+'?')) return; const r=await api('/api/users/'+encodeURIComponent(id),{method:'DELETE'}); document.getElementById('hasilUser').textContent = r.ok? '🗑️ '+uname+' dihapus' : '❌ '+r.error; muatUsers(); }

/* ---------- BOOT ---------- */
window.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('loginUser').onkeydown = e => { if (e.key==='Enter') document.getElementById('loginKode').focus(); };
  document.getElementById('loginKode').onkeydown = e => { if (e.key==='Enter') doLogin(); };
  initPeta();
  await seed();
  const ok = await cekSesi();
  if (!ok) return;
  initApp();
  setInterval(polling, 3000);
});
