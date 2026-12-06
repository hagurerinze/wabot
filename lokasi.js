// lokasi.js (v6, ESM): nama WiFi dibaca dari .env, tidak ada di kode
import { execFile } from 'node:child_process'

const KABEL = '@kabel'      // ethernet / USB tethering (tanpa SSID)
const PUTUS = '@putus'      // tidak ada koneksi yang terbaca

const JAM_LUAR = [12, 21]           // 12:00-20:59 WIB
const TTL_JAWABAN = 5 * 3600e3
const JEDA_TANYA = 30 * 60e3
const MAKS_TANYA = 2                // maksimal tanya per jaringan
const POLL_MS = 45e3

const TAG_RE = /\[\[\s*lokasi\s*:\s*([^\]\n]{0,60}?)\s*\]\]/gi
const LABEL_OK = /^[\p{L}\p{N} .'\-]{1,30}$/u
const PETUNJUK = ' Kalau Hagure menyebut lokasinya sendiri, tulis [[lokasi: nama tempat]] di akhir balasan (tag ini dibuang otomatis, jangan dijelaskan, jangan ditulis kalau bukan Hagure yang menyebut lokasi).'

const envVal = (k) => String(process.env[k] || '').trim().replace(/^["']|["']$/g, '')
let _cfg = null
let _peringatan = false
function cfg() {
  if (_cfg) return _cfg
  const kampus = envVal('LOKASI_SSID_KAMPUS')
  const kafe = envVal('LOKASI_SSID_KAFE')
  const hotspot = envVal('LOKASI_SSID_HOTSPOT')
  const peta = new Map()
  if (kampus) peta.set(kampus, 'kampus')
  if (kafe) peta.set(kafe, 'kafe')
  const c = { peta, jadwal: new Set([hotspot, KABEL, PUTUS].filter(Boolean)) }
  if (kampus || kafe || hotspot) _cfg = c      // simpan hanya kalau .env sudah terbaca
  else if (!_peringatan) { _peringatan = true; console.log('lokasi: LOKASI_SSID_* belum diisi di .env') }
  return c
}

const s = { kunci: null, sejak: null, jawaban: null, tanyaTs: 0, tanyaN: 0, kandidat: null, hitungKandidat: 0 }

const jamWIB = () => Number(new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB',
  { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })
const jamLuar = () => { const j = jamWIB(); return j >= JAM_LUAR[0] && j < JAM_LUAR[1] }

const jalan = (cmd, args) => new Promise((res) =>
  execFile(cmd, args, { timeout: 4000 }, (e, out) => res(e ? '' : String(out).trim())))

async function bacaKunci() {
  const ssid = await jalan('iwgetid', ['-r'])
  if (ssid) return ssid
  const dev = await jalan('nmcli', ['-t', '-f', 'TYPE,STATE', 'dev'])
  if (/^ethernet:connected/m.test(dev)) return KABEL
  return PUTUS
}

export function mulaiLokasi() {
  const cek = async () => {
    const k = await bacaKunci()
    if (s.kunci === null) { s.kunci = k; s.sejak = null; return }
    if (k === s.kunci) { s.kandidat = null; s.hitungKandidat = 0; return }
    if (k === s.kandidat) s.hitungKandidat++; else { s.kandidat = k; s.hitungKandidat = 1 }
    if (s.hitungKandidat >= 2) {
      s.kunci = k; s.sejak = Date.now(); s.jawaban = null; s.tanyaTs = 0; s.tanyaN = 0
      s.kandidat = null; s.hitungKandidat = 0
    }
  }
  cek()
  setInterval(cek, POLL_MS).unref()
}

// Panggil pada SETIAP balasan AI sebelum dipecah/dikirim/disimpan.
// ownerOk = hasil cek owner berbasis JID dari index.js.
// Tag selalu dibuang. Disimpan hanya kalau ownerOk dan lokasi belum pasti dari WiFi.
export function prosesBalasan(ownerOk, teks) {
  const asli = String(teks ?? '')
  let terakhir = null
  const tanpa = asli.replace(TAG_RE, (_, isi) => { terakhir = isi.trim(); return '' })
  if (tanpa === asli) return asli                       // tidak ada tag: biarkan apa adanya
  const bersih = tanpa.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (terakhir && ownerOk === true && s.kunci !== null
      && !cfg().peta.has(s.kunci) && LABEL_OK.test(terakhir)) {
    s.jawaban = { label: terakhir, ts: Date.now(), kunci: s.kunci }
    console.log('lokasi dari chat:', terakhir)
  } else {
    console.log('tag lokasi dibuang tanpa disimpan')
  }
  return bersih
}

function hitung() {
  const { peta, jadwal } = cfg()
  if (peta.has(s.kunci)) return { label: peta.get(s.kunci), sumber: 'wifi', ts: s.sejak }
  if (s.jawaban && s.jawaban.kunci === s.kunci && Date.now() - s.jawaban.ts < TTL_JAWABAN)
    return { label: s.jawaban.label, sumber: 'jawaban', ts: s.jawaban.ts }
  if (jadwal.has(s.kunci))
    return jamLuar() ? { label: null, sumber: 'tanya' } : { label: 'rumah', sumber: 'jadwal' }
  return { label: null, sumber: 'tanya', asing: true }   // SSID tidak dikenal
}

export function getKonteksLokasi(ownerOk) {
  if (s.kunci === null || ownerOk !== true) return ''
  const h = hitung()
  if (h.sumber === 'wifi')
    return `Hagure sedang di ${h.label} (dari WiFi${h.ts ? ', sejak ' + hhmm(h.ts) : ''}).`
  if (h.sumber === 'jawaban')
    return `Hagure bilang sedang di ${h.label} (dijawab sendiri jam ${hhmm(h.ts)}).` + PETUNJUK
  if (h.sumber === 'jadwal')
    return `Hagure kemungkinan di ${h.label} (tebakan dari jam, belum pasti).` + PETUNJUK
  if (Date.now() - s.tanyaTs < JEDA_TANYA)
    return 'Lokasi Hagure belum diketahui (sudah ditanyakan, jangan tanya lagi dulu).' + PETUNJUK
  if (s.tanyaN >= MAKS_TANYA)
    return 'Lokasi Hagure belum diketahui (jangan ditanyakan lagi).' + PETUNJUK
  s.tanyaN++
  s.tanyaTs = Date.now()
  return 'Lokasi Hagure belum diketahui' + (h.asing ? ' (jaringan WiFi-nya baru/tidak dikenal)' : '')
    + '. Jawab pesannya seperti biasa, lalu tanyakan sekali dengan santai dia lagi di mana.' + PETUNJUK
}

// Label lokasi tanpa efek samping (tidak memicu pertanyaan lokasi). Dipakai komentar !cam.
export function getLabelLokasi(ownerOk) {
  if (s.kunci === null || ownerOk !== true) return null
  const h = hitung()
  return h.label ? { label: h.label, sumber: h.sumber } : null
}

mulaiLokasi()
