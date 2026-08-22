/* IPHI TAMBAKROMO dashboard — polling /api/state tiap 3 detik (realtime ringan tanpa WebSocket) */
let peta, marker = {}, lingkaran = [], state = null, simTimer = null, dlgMode = '';
let SESI = null;
try { SESI = JSON.parse(localStorage.getItem('tbk_sesi') || 'null'); } catch (e) {}

function cekSesi() {
  if (SESI && SESI.peran) return true;
  document.getElementById('loginOv').style.display = 'flex'; return false;
}
async function doLogin() {
  const user = document.getElementById('loginUser').value.trim();
  if (!user) { document.getElementById('loginErr').textContent = 'Isi nama pengguna'; return; }
  const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user, sandi: document.getElementById('loginKode').value }) });
  const d = await r.json();
  if (!d.ok) { document.getElementById('loginErr').textContent = '❌ ' + d.error; return; }
  SESI = { peran: d.peran, regu: d.regu, user: d.user, nama: d.nama };
  localStorage.setItem('tbk_sesi', JSON.stringify(SESI));
  location.reload();
}
function keluar() { localStorage.removeItem('tbk_sesi'); location.reload(); }

function terapkanPeran() {
  if (!SESI) return;
  const linkAdminQ = document.querySelector('a[href="admin.html"]');
  if (linkAdminQ) linkAdminQ.style.display = SESI.peran === 'admin' ? '' : 'none';
  const linkAdmin = document.getElementById('linkAdmin');
  if (linkAdmin) linkAdmin.style.display = SESI.peran === 'admin' ? '' : 'none';
  const stat = document.getElementById('stat');
  const lbl = { 'ketrom': '🧭 Ketua Rombongan', 'ketua-regu': '🚩 ' + (SESI.user || 'KaRu') + ' · ' + (SESI.regu || '-'), 'admin': '🛂 Admin IPHI' }[SESI.peran] || SESI.user || '';
  const sesiInfo = document.getElementById('sesiInfo');
  if (sesiInfo) { sesiInfo.style.display = ''; sesiInfo.textContent = lbl; }
  const btnKeluar = document.getElementById('btnKeluar');
  if (btnKeluar) btnKeluar.style.display = '';
  if (SESI.peran === 'ketua-regu' && state) {
    const ids = new Set(state.jamaah.filter(m => m.regu === SESI.regu).map(m => m.id));
    state.jamaah = state.jamaah.filter(m => ids.has(m.id));
    state.kejadian = state.kejadian.filter(k => !k.jamaah_id || ids.has(k.jamaah_id));
    Object.keys(marker).forEach(id => { if (!ids.has(id)) { peta.removeLayer(marker[id]); delete marker[id]; } });
    state.stat.total = state.jamaah.length;
    state.stat.ble = state.jamaah.filter(m => !m.punya_hp).length;
    state.stat.diZonaBenar = state.jamaah.filter(m => m.posisi && m.zona !== 'di luar zona').length;
  }
}

async function seed() { await fetch('/api/seed', { method: 'POST' }); }

function init() {
  peta = L.map('peta', { zoomControl: true }).setView([21.4190, 39.8550], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(peta);
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  polling(); setInterval(polling, 3000);
}

async function polling() {
  const r = await fetch('/api/state'); state = await r.json();
  terapkanPeran();
  gambarZona(); gambarMarker(); renderDaftar(); renderKejadian(); renderJarak(); renderTahap(); renderStat();
  if (!dlg.open) isiDialog();
}

function gambarZona() {
  /* gambar ulang bila kumpulan zona berubah (mode latihan <-> makkah) */
  const kunci = state.zona.map(z => z.id + z.lat).join('|');
  if (lingkaran.kunci === kunci) return;
  lingkaran.forEach(c => c.remove()); lingkaran = [];
  state.zona.forEach(z => {
    const c = L.circle([z.lat, z.lng], { radius: z.radius, color: z.warna, weight: 2, fillOpacity: 0.08 }).addTo(peta);
    c.bindTooltip(z.nama, { permanent: true, direction: 'center', className: 'lbl-zona' });
    lingkaran.push(c);
  });
  lingkaran.kunci = kunci;
  const leg = document.getElementById('legenda');
  leg.innerHTML = state.zona.map(z => `<div><i style="background:${z.warna}"></i>${z.nama}</div>`).join('') +
    '<div style="margin-top:4px">🟢 ber-HP (Fase 2) · 🟡 gelang BLE (Fase 3)</div>';
}

const ikonPin = (warna, emoji) => L.divIcon({
  html: `<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${warna};border:2.5px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center"><span style="transform:rotate(45deg);font-size:13px">${emoji}</span></div>`,
  className: '', iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28]
});

function gambarMarker() {
  state.jamaah.forEach(m => {
    if (!m.posisi) return;
    const warna = m.punya_hp ? '#12855A' : '#B48A2F';
    const emoji = sumberEmoji(m.posisi.sumber);
    const wa = waDigits(m.hp);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${m.posisi.lat},${m.posisi.lng}`;
    const waUrl = wa ? `https://wa.me/${wa}?text=${encodeURIComponent('Assalamualaikum ' + m.nama + ', kami dari tim regu memantau posisi Anda di IPHI TAMBAKROMO.')}` : '';
    const popup = `${m.foto ? `<img src="${m.foto}" style="width:52px;height:52px;border-radius:9px;object-fit:cover;margin-bottom:4px">` : ''}<b>${m.nama}</b><br><small>${m.punya_hp ? '📱 ber-HP' : '⌚ gelang BLE ' + (m.beacon_id || '')}<br>Sumber: ${m.posisi.sumber} · ${new Date(m.posisi.waktu).toLocaleTimeString('id-ID')}<br>Zona: <b>${m.zona}</b><br><a href="jamaah.html?id=${m.id}" target="_blank">buka kartu 🪪</a></small><br><small>
      <a href="${mapsUrl}" target="_blank" rel="noopener" style="display:inline-flex;gap:4px;align-items:center;margin-top:4px;text-decoration:none;background:#EFF3EF;border:1px solid #D8E2DC;border-radius:8px;padding:4px 9px;font-weight:700">🗺️ Google Maps</a>
      ${waUrl ? `<a href="${waUrl}" target="_blank" rel="noopener" style="display:inline-flex;gap:4px;align-items:center;margin-top:4px;text-decoration:none;background:#E7F6EC;border:1px solid #BEE3CC;border-radius:8px;padding:4px 9px;font-weight:700;color:#196A3D">💬 WhatsApp</a>` : ''}
    </small>`;
    if (marker[m.id]) { marker[m.id].setLatLng([m.posisi.lat, m.posisi.lng]); marker[m.id].setPopupContent(popup); }
    else marker[m.id] = L.marker([m.posisi.lat, m.posisi.lng], { icon: ikonPin(warna, emoji) }).addTo(peta).bindPopup(popup);
  });
}
const sumberEmoji = s => s === 'sos' ? '🆘' : s === 'ble' ? '⌚' : s === 'checkin' ? '✅' : '📱';

function renderTahap() {
  const el = document.getElementById('tahapList'); if (!el || !state.tahapan) return;
  const per = {};
  state.jamaah.forEach(m => { per[m.tahap] = (per[m.tahap] || 0) + 1; });
  const zonaNama = {}; state.zona.forEach(z => zonaNama[z.id] = z.nama);
  el.innerHTML = state.tahapan.map(t => {
    const n = per[t.urutan] || 0;
    const aktif = t.urutan === 1 && !per[2];
    return `<div style="display:flex;gap:7px;align-items:center;padding:4px 0;border-bottom:1px dashed var(--garis)">
      <b style="width:18px;text-align:center;color:${n ? 'var(--hijau)' : 'var(--text3)'}">${t.urutan}</b>
      <div style="flex:1">${t.nama}<br><small style="color:var(--text3)">📍 ${zonaNama[t.zona_id] || t.zona_id}</small></div>
      <span class="chip ${n ? 'c-ok' : 'c-luar'}">${n ? n + ' orang' : '—'}</span>
    </div>`;
  }).join('') + '<div style="font-size:9.5px;color:var(--text3);margin-top:5px">Tahap maju otomatis saat jamaah masuk zona tahap berikutnya.</div>';
}
function renderJarak() {
  const el = document.getElementById('jarakList'); if (!el || !state.zonaJarak) return;
  el.innerHTML = state.zonaJarak.map(z => `<div>📍 ${z.a} ↔ ${z.b} : <b>${z.km} km</b></div>`).join('');
}
function bukaKal() {
  const sel = document.getElementById('kalZona');
  sel.innerHTML = state.zona.map(z => `<option value="${z.id}">${z.nama}</option>`).join('');
  document.getElementById('kalNama').value = '';
  document.getElementById('kalRadius').value = '';
  dlgKal.showModal();
}
async function kirimKal() {
  if (!navigator.geolocation) { toast('Perangkat tidak mendukung lokasi'); return; }
  const btn = event.target; btn.textContent = 'Membaca GPS…'; btn.disabled = true;
  navigator.geolocation.getCurrentPosition(async p => {
    const r = await fetch('/api/zone/set', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: document.getElementById('kalZona').value, nama: document.getElementById('kalNama').value,
        radius: Number(document.getElementById('kalRadius').value) || undefined, lat: p.coords.latitude, lng: p.coords.longitude }) });
    const d = await r.json();
    btn.textContent = 'Gunakan Posisi Saya'; btn.disabled = false;
    dlgKal.close();
    if (d.ok) { polling(); toast('🎯 ' + d.zona + ' dikalibrasi ke posisi Anda'); }
    else toast('Gagal: ' + (d.error || ''), 'e');
  }, () => { btn.textContent = 'Gunakan Posisi Saya'; btn.disabled = false; toast('Tidak bisa membaca lokasi', 'e'); },
  { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
}
function cekMode() {
  const m = localStorage.getItem('tbk_mode');
  perbaruiBadgeMode(m);
  if (!m) document.getElementById('modeOv').style.display = 'flex';
}
function perbaruiBadgeMode(m) {
  const b = document.getElementById('modeBadge');
  if (b) b.textContent = m === 'kenyataan' ? '🕋 Kenyataan' : (m === 'latihan' ? '🥾 Latihan' : 'belum dipilih');
}
async function pilihMode(m) {
  localStorage.setItem('tbk_mode', m);
  document.getElementById('modeOv').style.display = 'none';
  perbaruiBadgeMode(m);
  if (m === 'latihan') {
    if (navigator.geolocation && confirm('Letakkan zona latihan di posisi Anda sekarang?'))
      navigator.geolocation.getCurrentPosition(async p => {
        await fetch('/api/zone/mode', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'nyata', lat: p.coords.latitude, lng: p.coords.longitude }) });
        polling(); peta.flyTo([p.coords.latitude, p.coords.longitude], 15);
      }, () => toast('Izin lokasi ditolak — pakai menu Mode untuk kalibrasi manual', 'e'), { enableHighAccuracy: true, timeout: 8000 });
  } else {
    if (confirm('Gunakan koordinat asli Makkah (Masjidil Haram, Mina, Arafah, Muzdalifah)?\nKalibrasi titik kunci tetap bisa mengubahnya kapan saja.')) modeMakkah();
  }
}
function gantiMode() { document.getElementById('modeOv').style.display = 'flex'; }
function renderStat() {
  const s = state.stat;
  document.getElementById('stat').innerHTML =
    `<span>${s.total} jamaah</span><span>${s.diZonaBenar} di zona</span><span>${s.ble} gelang BLE</span>` +
    (s.sosAktif ? `<span class="sos-on">🆘 ${s.sosAktif} SOS AKTIF</span>` : '');
}

function renderDaftar() {
  const el = document.getElementById('daftar');
  el.innerHTML = state.jamaah.map(m => {
    const sosBaru = state.kejadian.some(k => k.jamaah_id === m.id && k.tipe === 'sos' && Date.now() - new Date(k.waktu) < 15 * 60000);
    const zonaCls = m.zona === 'di luar zona' || !m.posisi ? 'c-luar' : 'c-ok';
    const menit = m.posisi ? Math.max(0, Math.round((Date.now() - new Date(m.posisi.waktu)) / 60000)) : null;
    const lt = (state.latihanTot || {})[m.id];
    return `<div class="jm ${sosBaru ? 'sos' : ''} zona-${m.zona} ${m.punya_hp ? '' : 'ble'}" onclick="fokus('${m.id}')">
      <div class="ava">${inisial(m.nama)}</div>
      <div class="info"><b>${m.nama}</b>
        <small>${m.punya_hp ? '📱' : '⌚ BLE'} · T${m.tahap || 1}/7${lt ? ' · 🥾 ' + (lt.meter / 1000).toFixed(1) + ' km' : ''} · terakhir ${menit != null ? menit + ' mnt lalu (' + sumberEmoji(m.posisi.sumber) + ')' : 'belum ada'}</small></div>
      <span class="chip ${zonaCls}">${m.zona}</span>
    </div>`;
  }).join('');
}
function waDigits(t){const d=String(t||'').replace(/[^0-9]/g,'');if(!d)return '';
  if(d.startsWith('0'))return '62'+d.slice(1);if(d.startsWith('62'))return d;if(d.startsWith('8'))return '62'+d;return d;}
const inisial = n => n.replace(/^(H\.|Hj\.)\s*/, '').split(' ').slice(0, 2).map(x => x[0]).join('').toUpperCase();

function renderKejadian() {
  document.getElementById('kejadian').innerHTML = state.kejadian.slice(0, 25).map(k => {
    const ikon = { sos: '🆘', masuk_zona: '🟢', keluar_zona: '🟠', checkin: '✅', ble_terlihat: '⌚', tahap: '🕋' }[k.tipe] || '•';
    const mJ = k.jamaah_id ? state.jamaah.find(x => x.id === k.jamaah_id) : null;
    const waK = mJ ? waDigits(mJ.hp) : '';
    return `<div class="kj">${ikon} <b>${k.nama || ''}</b> — ${k.keterangan}${(k.tipe === 'sos' && waK) ? ` <a href="https://wa.me/${waK}" target="_blank" rel="noopener" style="display:inline-block;background:#E7F6EC;border:1px solid #BEE3CC;color:#196A3D;font-weight:800;border-radius:8px;padding:4px 10px;text-decoration:none">💬 Hubungi</a>` : ''}<br><small style="color:var(--abu)">${new Date(k.waktu).toLocaleTimeString('id-ID')}</small></div>`;
  }).join('') || '<div style="font-size:11px;color:var(--abu)">Belum ada kejadian.</div>';
}

function fokus(id) {
  const m = state.jamaah.find(x => x.id === id);
  if (m && m.posisi) { peta.flyTo([m.posisi.lat, m.posisi.lng], 16, { duration: 0.8 }); if (marker[id]) marker[id].openPopup(); }
}

/* ---------- dialog check-in / SOS ---------- */
function isiDialog() {
  document.getElementById('dlgJamaah').innerHTML = state.jamaah.map(m => `<option value="${m.id}">${m.nama}</option>`).join('');
  document.getElementById('dlgZona').innerHTML = state.zona.map(z => `<option value="${z.id}">${z.nama}</option>`).join('');
}
function bukaCheckin() { dlgMode = 'checkin'; document.getElementById('dlgJudul').textContent = '✅ Check-in Jamaah (Fase 1)'; document.getElementById('dlgZonaWrap').style.display = ''; document.getElementById('dlgOk').textContent = 'Check-in'; dlg.showModal(); }
function bukaSOS() { dlgMode = 'sos'; document.getElementById('dlgJudul').textContent = '🆘 Simulasi SOS (Fase 1)'; document.getElementById('dlgZonaWrap').style.display = ''; document.getElementById('dlgOk').textContent = 'Kirim SOS'; dlg.showModal(); }
document.getElementById('dlgOk').onclick = async () => {
  const id = document.getElementById('dlgJamaah').value;
  const z = state.zona.find(z => z.id === document.getElementById('dlgZona').value);
  const lat = z.lat + (Math.random() - .5) * z.radius / 60000, lng = z.lng + (Math.random() - .5) * z.radius / 60000;
  await fetch(`/api/${dlgMode}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jamaahId: id, lat, lng, metode: 'manual-ketua' }) });
  dlg.close(); polling();
};

/* ---------- simulator Fase 2 (ping HP) + Fase 3 (gelang BLE) ---------- */
const TUJUAN = {}; const langkah = {};
function tujuanBaru() {
  const z = state.zona[Math.floor(Math.random() * state.zona.length)];
  TUJUAN.z = z; TUJUAN.lat = z.lat + (Math.random() - .5) * z.radius / 70000; TUJUAN.lng = z.lng + (Math.random() - .5) * z.radius / 70000;
}
async function toggleSim() {
  if (simTimer) { clearInterval(simTimer); simTimer = null; document.getElementById('btnSim').textContent = '▶ Jalankan Simulasi'; return; }
  document.getElementById('btnSim').textContent = '⏸ Hentikan Simulasi';
  tujuanBaru();
  simTimer = setInterval(tikSimulasi, 3000); tikSimulasi();
}
async function tikSimulasi() {
  const berHP = state.jamaah.filter(m => m.punya_hp);
  const gelang = state.jamaah.filter(m => !m.punya_hp);
  for (const m of berHP) {
    const p = m.posisi || { lat: 21.4265, lng: 39.8187 };
    if (!langkah[m.id]) langkah[m.id] = { lat: (TUJUAN.lat - p.lat) / 12 + (Math.random() - .5) * 3e-4, lng: (TUJUAN.lng - p.lng) / 12 + (Math.random() - .5) * 3e-4 };
    const lat = p.lat + langkah[m.id].lat, lng = p.lng + langkah[m.id].lng;
    await fetch('/api/ping', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jamaahId: m.id, lat, lng, akurasi: 15 + Math.round(Math.random() * 25) }) });
  }
  // Fase 3: gelang terdeteksi bila radar (HP jamaah pertama) berada <250 m — simulasi jangkauan BLE kerumunan
  if (gelang.length && berHP.length) {
    const radar = berHP[0], rp = radar.posisi;
    if (rp) for (const g of gelang) {
      const d = Math.hypot(rp.lat - (g.posisi || rp).lat, (rp.lng - (g.posisi || rp).lng) * 1.0);
      if (d < 0.0023) await fetch('/api/ble', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ beaconId: g.beacon_id, lat: rp.lat + (Math.random() - .5) * 5e-4, lng: rp.lng + (Math.random() - .5) * 5e-4 }) });
    }
  }
  if (Math.random() < 0.06) tujuanBaru();
  polling();
}

window.addEventListener('DOMContentLoaded', async () => {
  await seed();
  if (!cekSesi()) return;      // tampilkan login, tunggu masuk
  init();
  cekMode();                   // satu kali per sesi: Latihan atau Kenyataan
});

/* ---- navigasi tab bawah (HP) ---- */
function tabPeta(){ document.body.classList.remove('tampil-panel');
  document.getElementById('tabPetaBtn').classList.add('on'); document.getElementById('tabPanelBtn').classList.remove('on');
  setTimeout(()=>{ if (peta) peta.invalidateSize(); }, 60); }
function tabPanel(){ document.body.classList.add('tampil-panel');
  document.getElementById('tabPetaBtn').classList.remove('on'); document.getElementById('tabPanelBtn').classList.add('on'); }

/* ---- MODE LATIHAN: zona dipusatkan di posisi nyata ketua (uji HP) ---- */
async function modeLatihan(){
  if(!navigator.geolocation){ toast('Perangkat tidak mendukung lokasi'); return; }
  if(!confirm('Gunakan POSISI ANDA SEKARANG sebagai pusat zona ritual?\n(Mode GPS Nyata — butuh izin lokasi. Semua jamaah ditempatkan di Markas.)')) return;
  navigator.geolocation.getCurrentPosition(async p=>{
    const r=await fetch('/api/zone/mode',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'latihan',lat:p.coords.latitude,lng:p.coords.longitude})});
    const d=await r.json();
    if(d.ok){ polling(); setTimeout(()=>peta.flyTo([p.coords.latitude,p.coords.longitude],15),400); }
  },()=>toast('Tidak bisa membaca lokasi — izinkan akses lokasi di browser','e'),{enableHighAccuracy:true,timeout:8000});
}
async function modeMakkah(){
  if(!confirm('Beralih ke SIMULASI MAKKAH (zona ritual asli di Makkah)?')) return;
  const r=await fetch('/api/zone/mode',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'makkah'})});
  const d=await r.json();
  if(d.ok){ polling(); setTimeout(()=>peta.flyTo([21.4190,39.8550],12),400); }
}
