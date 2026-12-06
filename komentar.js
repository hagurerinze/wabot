// komentar.js: dadu bentuk balasan + kalimat cadangan tanpa AI (dipakai !cam, nanti !ss dan !ssweb)
import { getLabelLokasi } from './lokasi.js'

// {l} diganti nama tempat. Bebas diubah atau ditambah.
const KALIMAT = {
  wifi: ['lagi di {l} kayaknya', 'oh lagi di {l} nih', '{l} ya, nih fotonya'],
  jawaban: ['katanya lagi di {l}', 'lagi di {l} ya', 'di {l} toh, nih fotonya'],
  jadwal: ['kayaknya lagi di {l}', 'di {l} kan?', 'lagi di {l} mungkin'],
}

const terakhir = {}
function pilih(daftar, kunci) {
  let i = Math.floor(Math.random() * daftar.length)
  if (daftar.length > 1 && i === terakhir[kunci]) i = (i + 1) % daftar.length
  terakhir[kunci] = i
  return daftar[i]
}

export function teksCadangan(ownerOk) {
  const info = getLabelLokasi(ownerOk)
  if (!info) return { teks: '', sumber: null }
  const daftar = KALIMAT[info.sumber]
  if (!daftar) return { teks: '', sumber: null }
  return { teks: pilih(daftar, info.sumber).replace('{l}', () => info.label), sumber: info.sumber }
}

// CAM_BOBOT=terpisah,caption,polos (default 45,40,15)
function bobot() {
  const [a, b, c] = String(process.env.CAM_BOBOT || '45,40,15').split(',').map(Number)
  const ok = [a, b, c].every((x) => Number.isFinite(x) && x >= 0) && a + b + c > 0
  return ok ? { terpisah: a, caption: b, polos: c } : { terpisah: 45, caption: 40, polos: 15 }
}

// 'terpisah' = foto dulu, komentar menyusul | 'caption' = foto dengan caption | 'polos' = foto saja
export function pilihBentuk(adaTeks) {
  if (!adaTeks) return 'polos'
  const w = bobot()
  let r = Math.random() * (w.terpisah + w.caption + w.polos)
  if ((r -= w.terpisah) < 0) return 'terpisah'
  if ((r -= w.caption) < 0) return 'caption'
  return 'polos'
}
